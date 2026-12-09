/**
 * 标准测试用例应用服务（PRD 9.4 F-050~F-055 / F-059）。
 *
 * 职责：编排 TestCase 领域规则与仓储端口——校验 project→api→apiVersion
 * 归属、强制状态机、以不可变 TestCaseVersion 记录每次内容变更，并保证
 * 已采纳用例的修改生成新版本而不是覆盖历史。
 */
import type { Api } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import { ApiVersionStatus } from "../domain/api-version-status.js";
import { DomainValidationError } from "../domain/errors.js";
import type { Project } from "../domain/project.js";
import { isProjectArchived } from "../domain/project.js";
import {
  normalizeCaseChangeReason,
  normalizeTestCaseProvenance,
  mergeTestCaseContent,
  requireCaseDeprecationReason,
  testCaseProvenanceEquals,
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
import type { NewTestCaseVersion, TestCaseVersion } from "../domain/test-case-version.js";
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

/**
 * 标准测试集导出格式版本（PRD 9.4 F-057）。
 *
 * 仅在导出载荷结构发生不兼容变化时递增；消费者应以此判断解析方式。
 */
export const STANDARD_TEST_SET_FORMAT_VERSION = "1.0";

/** 导出中的单条已采纳用例：稳定标识 + 冻结版本快照。 */
export interface StandardTestCaseExportItem {
  /** 稳定用例标识，多次修改不变。 */
  caseId: string;
  /** 当前不可变版本 TestCaseVersion.id。 */
  caseVersionId: string;
  /** 当前版本序号，从 1 开始单调递增。 */
  versionNo: number;
  /** 冻结内容的规范化 SHA-256 摘要。 */
  contentHash: string;
  /** 冻结的用例内容（不可变版本快照）。 */
  content: TestCaseContent;
}

/**
 * 标准测试集只读导出载荷（PRD 9.4 F-052 / F-057）。
 *
 * 只包含 ADOPTED 用例，按 caseId 码元升序稳定排列；不携带导出时间，
 * 状态不变时重复读取的 JSON 字节序一致，便于消费者做内容哈希与缓存。
 */
export interface StandardTestSetExport {
  formatVersion: typeof STANDARD_TEST_SET_FORMAT_VERSION;
  scope: TestCaseScope;
  cases: StandardTestCaseExportItem[];
}

export interface TestCaseServiceDependencies extends Repositories {
  clock?: Clock;
  ids?: IdGenerator;
}

/**
 * 并发更新 CAS 冲突后的有限重试次数。
 *
 * 每次冲突都会重新读取最新用例（含状态与 currentVersionId）并重新合并补丁，
 * 因此最终写入始终基于最新内容；超过次数后返回 CASE_UPDATE_CONFLICT。
 */
const CASE_UPDATE_MAX_ATTEMPTS = 3;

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
    const version = this.buildVersion(caseId, content, { now });

    const testCase: TestCase = {
      ...content,
      id: caseId,
      apiVersionId: scope.apiVersionId,
      status: TestCaseStatus.DRAFT,
      currentVersionId: version.id,
      createdAt: now,
      updatedAt: now,
    };

    // 用例与首个版本必须原子落库：失败时不得留下孤儿 TestCaseVersion。
    const created = await this.testCases.createWithInitialVersion(testCase, version);
    return { ...created.testCase, currentVersion: created.version };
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
   * 只读导出该接口版本的标准测试集（PRD 9.4 F-052 / F-057）。
   *
   * 语义：
   * - 仅 ADOPTED 用例进入标准集，DRAFT / PENDING_REVIEW / DEPRECATED 一律排除；
   * - 每条用例取 currentVersionId 指向的不可变版本，导出其版本快照而非当前投影，
   *   因此用例再次修改后导出会指向新版本，旧版本仍保留在版本链中；
   * - 按 caseId 码元升序稳定排序，空集合返回 `cases: []`，载荷不含导出时间；
   * - 读路径沿用 TestCase 只读语义：已归档项目与 RETIRED 版本仍允许导出。
   */
  async exportStandardTestSet(scope: TestCaseScope): Promise<StandardTestSetExport> {
    await this.requireScope(scope, { write: false });

    const adopted = (await this.testCases.listByApiVersion(scope.apiVersionId)).filter(
      (testCase) => testCase.status === TestCaseStatus.ADOPTED,
    );
    // 稳定排序：与仓储的 createdAt 返回顺序解耦，使用码元比较避免 locale 差异。
    adopted.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

    const cases: StandardTestCaseExportItem[] = [];
    for (const testCase of adopted) {
      const version = await this.testCaseVersions.findById(testCase.currentVersionId);
      if (version === null) {
        throw new AppError(
          "INTERNAL_ERROR",
          `Current version ${testCase.currentVersionId} of test case ${testCase.id} was not found`,
          { caseId: testCase.id, versionId: testCase.currentVersionId },
        );
      }
      cases.push({
        caseId: testCase.id,
        caseVersionId: version.id,
        versionNo: version.versionNo,
        contentHash: version.contentHash,
        content: version.content,
      });
    }

    return {
      formatVersion: STANDARD_TEST_SET_FORMAT_VERSION,
      scope: {
        projectId: scope.projectId,
        apiId: scope.apiId,
        apiVersionId: scope.apiVersionId,
      },
      cases,
    };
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

    // 读-合并-写跨越用例与版本两个仓储，必须用 CAS 推进 currentVersionId；
    // 冲突时重新读取最新投影后重试，避免并发写覆盖版本链尾。
    for (let attempt = 0; attempt < CASE_UPDATE_MAX_ATTEMPTS; attempt++) {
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

      // provenance 创建后只读（F-059）：允许原样带回，任何改写都拒绝。
      this.assertProvenanceUnchanged(existing, input);

      const content = mergeTestCaseContent(existing, input);
      const changeReason = normalizeCaseChangeReason(input.changeReason);
      const now = this.clock.now();
      const version = this.buildVersion(existing.id, content, { now, changeReason });

      const next: TestCase = {
        ...content,
        id: existing.id,
        apiVersionId: existing.apiVersionId,
        status: existing.status,
        currentVersionId: version.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };

      const result = await this.testCases.appendVersionAndUpdate({
        testCase: next,
        version,
        expectedCurrentVersionId: existing.currentVersionId,
      });

      if (result.ok) {
        return { ...result.testCase, currentVersion: result.version };
      }
      // VERSION_CONFLICT：其它写者已推进版本链，重新读取后重试。
    }

    throw new AppError(
      "CASE_UPDATE_CONFLICT",
      `Test case ${caseId} was modified concurrently; please retry`,
      { caseId },
    );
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

  /** 构造待写入的不可变版本；versionNo 由仓储在原子写入段内分配。 */
  private buildVersion(
    caseId: string,
    content: TestCaseContent,
    options: { now: string; changeReason?: string },
  ): NewTestCaseVersion {
    return {
      id: this.ids.next("casever"),
      caseId,
      contentHash: hashTestCaseContent(content),
      content,
      provenance: content.provenance,
      createdBy: content.provenance.createdBy,
      createdAt: options.now,
      frozenAt: options.now,
      ...(options.changeReason === undefined ? {} : { changeReason: options.changeReason }),
    };
  }

  /**
   * provenance 创建后不可变（PRD F-059 审计可信度）。
   *
   * 先将传入值规范化（复用 F-059/F-060 条件必填校验），再与既有 provenance
   * 做键顺序无关的深比较；完全相同才允许原样带回，否则返回稳定错误码。
   */
  private assertProvenanceUnchanged(existing: TestCase, input: UpdateTestCaseInput): void {
    if (input.provenance === undefined) {
      return;
    }

    const incoming = normalizeTestCaseProvenance(input.provenance);
    if (testCaseProvenanceEquals(incoming, existing.provenance)) {
      return;
    }

    throw new AppError(
      "CASE_PROVENANCE_IMMUTABLE",
      `Provenance of test case ${existing.id} is immutable after creation`,
      { caseId: existing.id },
    );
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

    // PRD 7.3：RETIRED 版本的标准集归档只读。写路径（新建/修改/评审/采纳/废弃）
    // 统一在此拒绝，读路径（get/list）不受影响；40405 与版本解析保持同码。
    if (options.write && apiVersion.status === ApiVersionStatus.RETIRED) {
      throw new AppError(
        "VERSION_RETIRED",
        `Api version ${scope.apiVersionId} is RETIRED; its test case set is read-only`,
        {
          projectId: scope.projectId,
          apiId: scope.apiId,
          apiVersionId: scope.apiVersionId,
          status: apiVersion.status,
        },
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
