/**
 * 标准测试用例应用服务（PRD 9.4 F-050~F-055 / F-059）。
 *
 * 职责：编排 TestCase 领域规则与仓储端口——校验 project→api→apiVersion
 * 归属、强制状态机、以不可变 TestCaseVersion 记录每次内容变更，并保证
 * 已采纳用例的修改生成新版本而不是覆盖历史。
 */
import type { Api } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import { DomainValidationError } from "../domain/errors.js";
import type { Project } from "../domain/project.js";
import { isProjectArchived } from "../domain/project.js";
import {
  normalizeCaseChangeReason,
  mergeTestCaseContent,
  requireCaseDeprecationReason,
  validateCreateTestCaseInput,
} from "../domain/test-case-policy.js";
import type {
  CreateTestCaseInput,
  TestCase,
  TestCaseContent,
  UpdateTestCaseInput,
} from "../domain/test-case.js";
import {
  TestCaseStatus,
  InvalidTestCaseTransitionError,
  assertCaseTransition,
  nextCaseStatuses,
} from "../domain/test-case-status.js";
import type { TestCaseVersion } from "../domain/test-case-version.js";
import { hashTestCaseContent } from "../domain/test-case-version.js";
import { AppError } from "./errors.js";
import { systemClock, systemIdGenerator, type Clock, type IdGenerator } from "./ports.js";
import type { Repositories } from "./repositories.js";

/** 用例所属作用域：项目 → 接口 → 接口版本。 */
export interface TestCaseScope {
  projectId: string;
  apiId: string;
  apiVersionId: string;
}

export interface ListTestCaseFilter {
  status?: TestCaseStatus;
}

/** 用例详情：当前投影 + 当前版本快照。 */
export interface TestCaseDetail extends TestCase {
  currentVersion: TestCaseVersion;
}

export interface TestCaseServiceDependencies extends Repositories {
  clock?: Clock;
  ids?: IdGenerator;
}

export class TestCaseService {
  private readonly projects: Repositories["projects"];
  private readonly apis: Repositories["apis"];
  private readonly apiVersions: Repositories["versions"];
  private readonly testCases: Repositories["testCases"];
  private readonly testCaseVersions: Repositories["testCaseVersions"];
  private readonly clock: Clock;
  private readonly ids: IdGenerator;

  constructor(dependencies: TestCaseServiceDependencies) {
    this.projects = dependencies.projects;
    this.apis = dependencies.apis;
    this.apiVersions = dependencies.versions;
    this.testCases = dependencies.testCases;
    this.testCaseVersions = dependencies.testCaseVersions;
    this.clock = dependencies.clock ?? systemClock;
    this.ids = dependencies.ids ?? systemIdGenerator;
  }

  // ---------------------------------------------------------------------------
  // CRUD
  // ---------------------------------------------------------------------------

  async createCase(scope: TestCaseScope, input: CreateTestCaseInput): Promise<TestCaseDetail> {
    await this.requireScope(scope, { write: true });
    const content = validateCreateTestCaseInput(input);
    const now = this.clock.now();
    const caseId = this.ids.next("case");

    const version = await this.appendVersion(caseId, content, {
      now,
      changeReason: undefined,
    });

    const testCase: TestCase = {
      id: caseId,
      apiVersionId: scope.apiVersionId,
      status: TestCaseStatus.DRAFT,
      currentVersionId: version.id,
      createdAt: now,
      updatedAt: now,
      ...content,
    };

    const created = await this.testCases.create(testCase);
    return { ...created, currentVersion: version };
  }

  async getCase(scope: TestCaseScope, caseId: string): Promise<TestCaseDetail> {
    await this.requireScope(scope, { write: false });
    return this.toDetail(await this.requireCase(scope, caseId));
  }

  async listCases(scope: TestCaseScope, filter: ListTestCaseFilter = {}): Promise<TestCase[]> {
    await this.requireScope(scope, { write: false });
    const cases = await this.testCases.listByApiVersion(scope.apiVersionId);
    if (filter.status === undefined) {
      return cases;
    }
    return cases.filter((testCase) => testCase.status === filter.status);
  }

  /**
   * 修改用例内容。
   *
   * - DRAFT：原地更新投影并追加版本；
   * - PENDING_REVIEW：锁定，返回 CASE_NOT_EDITABLE；
   * - ADOPTED：允许修改，但以新版本记录，历史版本保持不变；
   * - DEPRECATED：终态，返回 CASE_NOT_EDITABLE。
   */
  async updateCase(
    scope: TestCaseScope,
    caseId: string,
    input: UpdateTestCaseInput,
  ): Promise<TestCaseDetail> {
    await this.requireScope(scope, { write: true });
    const existing = await this.requireCase(scope, caseId);

    if (
      existing.status === TestCaseStatus.PENDING_REVIEW ||
      existing.status === TestCaseStatus.DEPRECATED
    ) {
      throw new AppError(
        "CASE_NOT_EDITABLE",
        `Test case ${existing.id} is ${existing.status} and cannot be modified`,
        { caseId: existing.id, status: existing.status },
      );
    }

    const content = mergeTestCaseContent(existing, input);
    const changeReason = normalizeCaseChangeReason(input.changeReason);
    const now = this.clock.now();

    const version = await this.appendVersion(existing.id, content, { now, changeReason });

    const next: TestCase = {
      ...content,
      id: existing.id,
      apiVersionId: existing.apiVersionId,
      status: existing.status,
      currentVersionId: version.id,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    const updated = await this.testCases.update(next);
    return { ...updated, currentVersion: version };
  }

  async listVersions(scope: TestCaseScope, caseId: string): Promise<TestCaseVersion[]> {
    await this.requireScope(scope, { write: false });
    await this.requireCase(scope, caseId);
    return this.testCaseVersions.listByCase(caseId);
  }

  // ---------------------------------------------------------------------------
  // 状态迁移
  // ---------------------------------------------------------------------------

  async submitForReview(scope: TestCaseScope, caseId: string): Promise<TestCaseDetail> {
    return this.transition(scope, caseId, TestCaseStatus.PENDING_REVIEW);
  }

  async accept(scope: TestCaseScope, caseId: string): Promise<TestCaseDetail> {
    return this.transition(scope, caseId, TestCaseStatus.ADOPTED);
  }

  /** 废弃用例：原因必填（F-055），原因与时间写入用例投影。 */
  async deprecate(
    scope: TestCaseScope,
    caseId: string,
    reason: unknown,
  ): Promise<TestCaseDetail> {
    await this.requireScope(scope, { write: true });
    const existing = await this.requireCase(scope, caseId);

    let normalizedReason: string;
    try {
      normalizedReason = requireCaseDeprecationReason(reason);
    } catch (error) {
      if (error instanceof DomainValidationError) {
        throw new AppError(
          "CASE_DEPRECATION_REASON_REQUIRED",
          "A non-empty reason is required to deprecate a test case",
          { caseId: existing.id, issues: [...error.issues] },
        );
      }
      throw error;
    }

    this.assertTransition(existing, TestCaseStatus.DEPRECATED);

    const now = this.clock.now();
    const updated = await this.testCases.update({
      ...existing,
      status: TestCaseStatus.DEPRECATED,
      deprecationReason: normalizedReason,
      deprecatedAt: now,
      updatedAt: now,
    });

    return this.toDetail(updated);
  }

  // ---------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------

  private async transition(
    scope: TestCaseScope,
    caseId: string,
    to: TestCaseStatus,
  ): Promise<TestCaseDetail> {
    await this.requireScope(scope, { write: true });
    const existing = await this.requireCase(scope, caseId);

    this.assertTransition(existing, to);

    const updated = await this.testCases.update({
      ...existing,
      status: to,
      updatedAt: this.clock.now(),
    });

    return this.toDetail(updated);
  }

  private assertTransition(existing: TestCase, to: TestCaseStatus): void {
    try {
      assertCaseTransition(existing.status, to);
    } catch (error) {
      if (error instanceof InvalidTestCaseTransitionError) {
        throw new AppError(
          "INVALID_CASE_TRANSITION",
          `Invalid TestCase transition: ${error.from} -> ${error.to}`,
          {
            caseId: existing.id,
            from: error.from,
            to: error.to,
            allowed: [...nextCaseStatuses(existing.status)],
          },
        );
      }
      throw error;
    }
  }

  private async appendVersion(
    caseId: string,
    content: TestCaseContent,
    options: { now: string; changeReason?: string },
  ): Promise<TestCaseVersion> {
    return this.testCaseVersions.appendNext({
      id: this.ids.next("casever"),
      caseId,
      contentHash: hashTestCaseContent(content),
      content,
      provenance: content.provenance,
      createdBy: content.provenance.createdBy,
      createdAt: options.now,
      frozenAt: options.now,
      ...(options.changeReason === undefined ? {} : { changeReason: options.changeReason }),
    });
  }

  private async toDetail(testCase: TestCase): Promise<TestCaseDetail> {
    const currentVersion = await this.testCaseVersions.findById(testCase.currentVersionId);
    if (currentVersion === null) {
      throw new AppError(
        "INTERNAL_ERROR",
        `Current version ${testCase.currentVersionId} of test case ${testCase.id} was not found`,
        { caseId: testCase.id, versionId: testCase.currentVersionId },
      );
    }
    return { ...testCase, currentVersion };
  }

  /** 校验作用域存在且归属一致；写操作额外拒绝已归档项目。 */
  private async requireScope(
    scope: TestCaseScope,
    options: { write: boolean },
  ): Promise<{ project: Project; api: Api; apiVersion: ApiVersion }> {
    const project = await this.projects.findById(scope.projectId);
    if (project === null) {
      throw new AppError(
        "PROJECT_NOT_FOUND",
        `Project ${scope.projectId} was not found`,
        { projectId: scope.projectId },
      );
    }
    if (options.write && isProjectArchived(project)) {
      throw new AppError("PROJECT_ARCHIVED", `Project ${scope.projectId} is archived`, {
        projectId: scope.projectId,
      });
    }

    const api = await this.apis.findById(scope.apiId);
    if (api === null || api.projectId !== scope.projectId) {
      throw new AppError(
        "API_NOT_FOUND",
        `Api ${scope.apiId} was not found in project ${scope.projectId}`,
        { projectId: scope.projectId, apiId: scope.apiId },
      );
    }

    const apiVersion = await this.apiVersions.findById(scope.apiVersionId);
    if (apiVersion === null || apiVersion.apiId !== scope.apiId) {
      throw new AppError(
        "API_VERSION_NOT_FOUND",
        `Api version ${scope.apiVersionId} was not found for api ${scope.apiId}`,
        { apiId: scope.apiId, apiVersionId: scope.apiVersionId },
      );
    }

    return { project, api, apiVersion };
  }

  private async requireCase(scope: TestCaseScope, caseId: string): Promise<TestCase> {
    const testCase = await this.testCases.findById(caseId);
    if (testCase === null || testCase.apiVersionId !== scope.apiVersionId) {
      throw new AppError(
        "CASE_NOT_FOUND",
        `Test case ${caseId} was not found in api version ${scope.apiVersionId}`,
        { caseId, apiVersionId: scope.apiVersionId },
      );
    }
    return testCase;
  }
}
