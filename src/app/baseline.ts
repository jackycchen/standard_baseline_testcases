/**
 * 基线应用服务（PRD 9.6 F-080~F-083 / F-086 / F-088）。
 *
 * 职责：编排 ApiVersion 归属校验、ADOPTED 用例快照、版本号自动分配与
 * 当前生效基线切换。发布前完成全部校验并在内存中构造完整快照，
 * 之后只做一次原子写入，因此任一环节失败都不会留下半成品基线/条目。
 */
import type { Api } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import { ApiVersionStatus } from "../domain/api-version-status.js";
import {
  BASELINE_STATUS,
  BaselineCaseNotAdoptedError,
  BaselineEmptyError,
  buildBaselineItems,
  hashBaselineItems,
  normalizeBaselineCaseIds,
  normalizeBaselineMetadata,
  type Baseline,
  type BaselineCaseSnapshot,
  type BaselineItem,
  type NewBaseline,
  type NormalizedBaselineMetadata,
  type PublishBaselineInput,
} from "../domain/baseline.js";
import { DomainValidationError } from "../domain/errors.js";
import type { Project } from "../domain/project.js";
import { isProjectArchived } from "../domain/project.js";
import { TestCaseStatus } from "../domain/test-case-status.js";
import type { TestCase } from "../domain/test-case.js";
import { AppError } from "./errors.js";
import { systemClock, systemIdGenerator, type Clock, type IdGenerator } from "./ports.js";
import type { Repositories } from "./repositories.js";

/** 基线所属作用域：项目 → 接口 → 接口版本。 */
export interface BaselineScope {
  projectId: string;
  apiId: string;
  apiVersionId: string;
}

export interface BaselineServiceDependencies extends Repositories {
  clock?: Clock;
  ids?: IdGenerator;
}

/**
 * 并发发布在版本号冲突后的有限重试次数。
 *
 * 快照在进入重试前已固定，重试只会重新分配 versionNo，不会混入新的用例。
 */
const BASELINE_PUBLISH_MAX_ATTEMPTS = 3;

export class BaselineService {
  private readonly projects: Repositories["projects"];
  private readonly apis: Repositories["apis"];
  private readonly apiVersions: Repositories["versions"];
  private readonly testCases: Repositories["testCases"];
  private readonly testCaseVersions: Repositories["testCaseVersions"];
  private readonly baselines: Repositories["baselines"];
  private readonly clock: Clock;
  private readonly ids: IdGenerator;

  constructor(dependencies: BaselineServiceDependencies) {
    this.projects = dependencies.projects;
    this.apis = dependencies.apis;
    this.apiVersions = dependencies.versions;
    this.testCases = dependencies.testCases;
    this.testCaseVersions = dependencies.testCaseVersions;
    this.baselines = dependencies.baselines;
    this.clock = dependencies.clock ?? systemClock;
    this.ids = dependencies.ids ?? systemIdGenerator;
  }

  /**
   * 发布基线。
   *
   * - 显式 `caseIds`：逐条加载并校验归属，任何非 ADOPTED 用例都会被拒绝；
   * - 省略 `caseIds`：快照该 ApiVersion 下全部 ADOPTED 用例；
   * - 快照为空返回 BASELINE_EMPTY，note 缺失返回 BASELINE_NOTE_REQUIRED。
   */
  async publishBaseline(
    scope: BaselineScope,
    input: PublishBaselineInput,
  ): Promise<Baseline> {
    await this.requireScope(scope, { write: true });

    const metadata = this.normalizeMetadata(input);
    const snapshots = await this.collectSnapshots(scope, input.caseIds);
    const items = this.buildItems(snapshots);
    const now = this.clock.now();

    const baseline: NewBaseline = {
      baselineId: this.ids.next("baseline"),
      apiVersionId: scope.apiVersionId,
      note: metadata.note,
      publishedBy: metadata.publishedBy,
      publishedAt: now,
      status: BASELINE_STATUS.ACTIVE,
      isCurrent: false,
      itemCount: items.length,
      contentHash: hashBaselineItems(items),
      items,
      ...(metadata.name === undefined ? {} : { name: metadata.name }),
    };

    for (let attempt = 0; attempt < BASELINE_PUBLISH_MAX_ATTEMPTS; attempt++) {
      const result = await this.baselines.appendNext(baseline);
      if (result.ok) {
        return result.baseline;
      }
      // VERSION_CONFLICT：其它发布者已占用下一个版本号，重新分配后重试。
    }

    throw new AppError(
      "BASELINE_CONFLICT",
      `Baseline version allocation for api version ${scope.apiVersionId} conflicted; please retry`,
      { apiVersionId: scope.apiVersionId, attempts: BASELINE_PUBLISH_MAX_ATTEMPTS },
    );
  }

  /** 按 versionNo 升序返回该 ApiVersion 下的全部基线。 */
  async listBaselines(scope: BaselineScope): Promise<Baseline[]> {
    await this.requireScope(scope, { write: false });
    return this.baselines.listByApiVersion(scope.apiVersionId);
  }

  /** 读取基线详情；跨 ApiVersion 访问按不存在处理。 */
  async getBaseline(scope: BaselineScope, baselineId: string): Promise<Baseline> {
    await this.requireScope(scope, { write: false });
    return this.requireBaseline(scope, baselineId);
  }

  /** 设置当前生效基线；同一 ApiVersion 至多一个 current。 */
  async setCurrentBaseline(scope: BaselineScope, baselineId: string): Promise<Baseline> {
    await this.requireScope(scope, { write: true });
    await this.requireBaseline(scope, baselineId);

    await this.baselines.setCurrent(scope.apiVersionId, baselineId);

    // 重新读取以返回切换后的 isCurrent 指针。
    return this.requireBaseline(scope, baselineId);
  }

  // ---------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------

  private normalizeMetadata(input: PublishBaselineInput): NormalizedBaselineMetadata {
    try {
      return normalizeBaselineMetadata({
        name: input.name,
        note: input.note,
        publishedBy: input.publishedBy,
      });
    } catch (error) {
      if (error instanceof DomainValidationError) {
        const onlyNoteIssues = error.issues.every((issue) => issue.startsWith("note"));
        throw new AppError(
          onlyNoteIssues ? "BASELINE_NOTE_REQUIRED" : "VALIDATION_ERROR",
          onlyNoteIssues
            ? "A non-empty change note is required to publish a baseline"
            : "Invalid baseline publication input",
          { issues: [...error.issues] },
        );
      }
      throw error;
    }
  }

  /** 读取待快照的「用例 + 当前版本」；显式列表会校验作用域归属。 */
  private async collectSnapshots(
    scope: BaselineScope,
    requestedCaseIds: readonly string[] | undefined,
  ): Promise<BaselineCaseSnapshot[]> {
    const cases =
      requestedCaseIds === undefined
        ? (await this.testCases.listByApiVersion(scope.apiVersionId)).filter(
            (testCase) => testCase.status === TestCaseStatus.ADOPTED,
          )
        : await this.loadRequestedCases(scope, requestedCaseIds);

    const snapshots: BaselineCaseSnapshot[] = [];
    for (const testCase of cases) {
      const version = await this.testCaseVersions.findById(testCase.currentVersionId);
      if (version === null) {
        throw new AppError(
          "INTERNAL_ERROR",
          `Current version ${testCase.currentVersionId} of test case ${testCase.id} was not found`,
          { caseId: testCase.id, versionId: testCase.currentVersionId },
        );
      }
      snapshots.push({ testCase, version });
    }

    return snapshots;
  }

  private async loadRequestedCases(
    scope: BaselineScope,
    requestedCaseIds: readonly string[],
  ): Promise<TestCase[]> {
    let normalized: string[] | undefined;
    try {
      normalized = normalizeBaselineCaseIds(requestedCaseIds);
    } catch (error) {
      if (error instanceof DomainValidationError) {
        throw new AppError("VALIDATION_ERROR", "Invalid baseline publication input", {
          issues: [...error.issues],
        });
      }
      throw error;
    }

    if (normalized === undefined) {
      return [];
    }

    const cases: TestCase[] = [];
    for (const caseId of normalized) {
      cases.push(await this.requireCase(scope, caseId));
    }
    return cases;
  }

  private buildItems(snapshots: readonly BaselineCaseSnapshot[]): BaselineItem[] {
    try {
      return buildBaselineItems(snapshots);
    } catch (error) {
      if (error instanceof BaselineEmptyError) {
        throw new AppError("BASELINE_EMPTY", error.message);
      }
      if (error instanceof BaselineCaseNotAdoptedError) {
        throw new AppError(
          "BASELINE_CASE_NOT_ADOPTED",
          error.message,
          error.details,
        );
      }
      throw error;
    }
  }

  private async requireBaseline(
    scope: BaselineScope,
    baselineId: string,
  ): Promise<Baseline> {
    const baseline = await this.baselines.findById(baselineId);
    if (baseline === null || baseline.apiVersionId !== scope.apiVersionId) {
      throw new AppError(
        "BASELINE_NOT_FOUND",
        `Baseline ${baselineId} was not found in api version ${scope.apiVersionId}`,
        { baselineId, apiVersionId: scope.apiVersionId },
      );
    }
    return baseline;
  }

  private async requireCase(scope: BaselineScope, caseId: string): Promise<TestCase> {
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

  /** 校验作用域存在且归属一致；写操作额外拒绝已归档项目与 RETIRED 版本。 */
  private async requireScope(
    scope: BaselineScope,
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

    // PRD 7.3：RETIRED 版本的标准集归档只读；基线发布属于写操作，统一拒绝。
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
}
