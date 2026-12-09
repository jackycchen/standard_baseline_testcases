/**
 * 仓储端口（repository seam）。
 *
 * 应用服务只依赖这些接口；当前由 storage/memory 提供内存实现，
 * 后续接入 PostgreSQL 时替换实现即可，无需改动领域与应用逻辑。
 */
import type { Api, ApiMethod } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import type { Project } from "../domain/project.js";
import type { TestCase } from "../domain/test-case.js";
import type { NewTestCaseVersion, TestCaseVersion } from "../domain/test-case-version.js";

/**
 * 原子创建结果。
 *
 * 仓储实现必须在同一个同步执行段内完成「查重 + 写入」，调用方据此把
 * `DUPLICATE` 映射为业务冲突；不要把业务唯一性留在应用层做「先查后写」，
 * 那会在并发下产生竞态窗口。
 */
export type CreateIfAbsentResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: "DUPLICATE"; readonly existing: T };

export interface ProjectRepository {
  create(project: Project): Promise<Project>;
  findById(id: string): Promise<Project | null>;
  list(): Promise<Project[]>;
  update(project: Project): Promise<Project>;
}

export interface ApiRepository {
  create(api: Api): Promise<Api>;
  /**
   * 原子创建 Api：唯一键为 projectId + service（忽略大小写）+ method + pathPattern。
   * 已存在同键实体时返回 `DUPLICATE`，不写入。
   */
  createIfAbsent(api: Api): Promise<CreateIfAbsentResult<Api>>;
  findById(id: string): Promise<Api | null>;
  findByProjectAndIdentity(
    projectId: string,
    service: string,
    method: ApiMethod,
    pathPattern: string,
  ): Promise<Api | null>;
  listByProject(projectId: string): Promise<Api[]>;
  update(api: Api): Promise<Api>;
  delete(id: string): Promise<boolean>;
}

export interface ApiVersionRepository {
  create(version: ApiVersion): Promise<ApiVersion>;
  /**
   * 原子创建 ApiVersion：唯一键为 apiId + normalizeVersionLabel(versionLabel)。
   * `v1`、`V1`、`1` 归一化为同一键；冲突时返回 `DUPLICATE`，不写入。
   */
  createIfAbsent(version: ApiVersion): Promise<CreateIfAbsentResult<ApiVersion>>;
  findById(id: string): Promise<ApiVersion | null>;
  findByApiAndLabel(apiId: string, versionLabel: string): Promise<ApiVersion | null>;
  listByApi(apiId: string): Promise<ApiVersion[]>;
  update(version: ApiVersion): Promise<ApiVersion>;
  delete(id: string): Promise<boolean>;
  findDefault(apiId: string): Promise<ApiVersion | null>;
  /** 把 apiId 下的默认版本切换为 versionId；传 null 表示清除默认版本。 */
  setDefaultForApi(apiId: string, versionId: string | null): Promise<void>;
}

/** 原子创建「用例 + 首个版本」的结果。 */
export interface CreatedTestCaseWithVersion {
  readonly testCase: TestCase;
  readonly version: TestCaseVersion;
}

/** CAS 式「追加版本 + 推进 currentVersionId」的输入。 */
export interface AppendTestCaseVersionInput {
  /** 完整的下一投影；其 currentVersionId 必须等于 version.id。 */
  readonly testCase: TestCase;
  readonly version: NewTestCaseVersion;
  /** 调用方读取到的 currentVersionId；仓储发现已变化时返回冲突而不写入。 */
  readonly expectedCurrentVersionId: string;
}

/** CAS 结果：冲突时返回当前值，调用方可重新读取后重试。 */
export type AppendTestCaseVersionResult =
  | { readonly ok: true; readonly testCase: TestCase; readonly version: TestCaseVersion }
  | {
      readonly ok: false;
      readonly reason: "VERSION_CONFLICT";
      readonly currentVersionId: string | null;
    };

export interface TestCaseRepository {
  create(testCase: TestCase): Promise<TestCase>;
  /**
   * 原子创建用例及其首个不可变版本。
   *
   * 端口语义：要么用例与版本同时可见，要么都不写入——失败（如用例 ID
   * 重复、版本 ID 冲突）不得留下孤儿 TestCaseVersion。
   * 内存实现把「查重 + 版本号分配 + 两处写入」放在同一个同步执行段；
   * PostgreSQL 实现必须使用单事务，并依赖 (case_id, version_no) 唯一约束。
   */
  createWithInitialVersion(
    testCase: TestCase,
    version: NewTestCaseVersion,
  ): Promise<CreatedTestCaseWithVersion>;
  findById(id: string): Promise<TestCase | null>;
  listByApiVersion(apiVersionId: string): Promise<TestCase[]>;
  update(testCase: TestCase): Promise<TestCase>;
  /**
   * CAS 原子写入：仅当仓储中的 currentVersionId 仍等于 expectedCurrentVersionId
   * 时才追加版本并更新用例投影，否则返回 VERSION_CONFLICT 且不产生任何写入。
   * 这样并发修改不会覆盖他人的 currentVersionId，也不会产生断链版本。
   */
  appendVersionAndUpdate(
    input: AppendTestCaseVersionInput,
  ): Promise<AppendTestCaseVersionResult>;
}

/**
 * 不可变用例版本仓储：只允许追加，不提供 update / delete。
 *
 * `appendNext` 必须在同一个同步执行段内完成「求最大 versionNo + 写入」，
 * 从而原子分配版本号；PostgreSQL 实现应依赖 (case_id, version_no) 唯一约束。
 */
export interface TestCaseVersionRepository {
  appendNext(version: NewTestCaseVersion): Promise<TestCaseVersion>;
  findById(id: string): Promise<TestCaseVersion | null>;
  findByCaseAndVersionNo(caseId: string, versionNo: number): Promise<TestCaseVersion | null>;
  listByCase(caseId: string): Promise<TestCaseVersion[]>;
  latestByCase(caseId: string): Promise<TestCaseVersion | null>;
}

export interface Repositories {
  projects: ProjectRepository;
  apis: ApiRepository;
  versions: ApiVersionRepository;
  testCases: TestCaseRepository;
  testCaseVersions: TestCaseVersionRepository;
}