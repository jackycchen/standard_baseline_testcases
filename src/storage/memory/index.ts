/**
 * 内存仓储实现。
 *
 * 仅用于本切片与测试；通过 app/repositories.ts 的端口暴露，
 * 后续替换为 PostgreSQL/Redis 实现时应用层无需改动。
 */
import type { Api, ApiMethod } from "../../domain/api.js";
import { apiIdentityKey } from "../../domain/api.js";
import type { ApiVersion } from "../../domain/api-version.js";
import type { Baseline, NewBaseline } from "../../domain/baseline.js";
import type { ISODateString } from "../../domain/common.js";
import type { Project } from "../../domain/project.js";
import type { TestCase } from "../../domain/test-case.js";
import type { NewTestCaseVersion, TestCaseVersion } from "../../domain/test-case-version.js";
import { normalizeVersionLabel } from "../../domain/version-rule.js";
import type {
  ApiRepository,
  ApiVersionRepository,
  AppendBaselineResult,
  AppendTestCaseVersionInput,
  AppendTestCaseVersionResult,
  BaselineRepository,
  CreateIfAbsentResult,
  CreatedTestCaseWithVersion,
  ProjectRepository,
  Repositories,
  TestCaseRepository,
  TestCaseVersionRepository,
} from "../../app/repositories.js";

export class MemoryProjectRepository implements ProjectRepository {
  private readonly store = new Map<string, Project>();

  async create(project: Project): Promise<Project> {
    if (this.store.has(project.id)) {
      throw new Error(`Project ${project.id} already exists`);
    }
    this.store.set(project.id, clone(project));
    return clone(project);
  }

  async findById(id: string): Promise<Project | null> {
    const project = this.store.get(id);
    return project === undefined ? null : clone(project);
  }

  async list(): Promise<Project[]> {
    return [...this.store.values()].map((project) => clone(project));
  }

  async update(project: Project): Promise<Project> {
    if (!this.store.has(project.id)) {
      throw new Error(`Project ${project.id} does not exist`);
    }
    this.store.set(project.id, clone(project));
    return clone(project);
  }
}

export class MemoryApiRepository implements ApiRepository {
  private readonly store = new Map<string, Api>();

  async create(api: Api): Promise<Api> {
    if (this.store.has(api.id)) {
      throw new Error(`Api ${api.id} already exists`);
    }
    this.store.set(api.id, clone(api));
    return clone(api);
  }

  /**
   * 原子创建：查重与写入之间没有 await，因此同一事件循环 tick 内不会被
   * 其它并发调用插入，避免「先查后写」的竞态。
   */
  async createIfAbsent(api: Api): Promise<CreateIfAbsentResult<Api>> {
    const key = apiIdentityKey(api.service, api.method, api.pathPattern);
    for (const existing of this.store.values()) {
      if (
        existing.projectId === api.projectId &&
        apiIdentityKey(existing.service, existing.method, existing.pathPattern) === key
      ) {
        return { ok: false, reason: "DUPLICATE", existing: clone(existing) };
      }
    }

    if (this.store.has(api.id)) {
      throw new Error(`Api ${api.id} already exists`);
    }
    this.store.set(api.id, clone(api));
    return { ok: true, value: clone(api) };
  }

  async findById(id: string): Promise<Api | null> {
    const api = this.store.get(id);
    return api === undefined ? null : clone(api);
  }

  async findByProjectAndIdentity(
    projectId: string,
    service: string,
    method: ApiMethod,
    pathPattern: string,
  ): Promise<Api | null> {
    const key = apiIdentityKey(service, method, pathPattern);
    for (const api of this.store.values()) {
      if (api.projectId === projectId && apiIdentityKey(api.service, api.method, api.pathPattern) === key) {
        return clone(api);
      }
    }
    return null;
  }

  async listByProject(projectId: string): Promise<Api[]> {
    return [...this.store.values()]
      .filter((api) => api.projectId === projectId)
      .map((api) => clone(api));
  }

  async update(api: Api): Promise<Api> {
    if (!this.store.has(api.id)) {
      throw new Error(`Api ${api.id} does not exist`);
    }
    this.store.set(api.id, clone(api));
    return clone(api);
  }

  async delete(id: string): Promise<boolean> {
    return this.store.delete(id);
  }
}

export class MemoryApiVersionRepository implements ApiVersionRepository {
  private readonly store = new Map<string, ApiVersion>();

  constructor(private readonly now: () => ISODateString = () => new Date().toISOString()) {}

  async create(version: ApiVersion): Promise<ApiVersion> {
    if (this.store.has(version.id)) {
      throw new Error(`ApiVersion ${version.id} already exists`);
    }

    if (version.isDefault) {
      this.clearDefaults(version.apiId, null);
    }

    this.store.set(version.id, clone(version));
    return clone(version);
  }

  /**
   * 原子创建：查重与写入之间没有 await；`v1`、`V1`、`1` 归一化为同一键。
   */
  async createIfAbsent(version: ApiVersion): Promise<CreateIfAbsentResult<ApiVersion>> {
    const normalized = normalizeVersionLabel(version.versionLabel);
    for (const existing of this.store.values()) {
      if (
        existing.apiId === version.apiId &&
        normalizeVersionLabel(existing.versionLabel) === normalized
      ) {
        return { ok: false, reason: "DUPLICATE", existing: clone(existing) };
      }
    }

    if (this.store.has(version.id)) {
      throw new Error(`ApiVersion ${version.id} already exists`);
    }

    if (version.isDefault) {
      this.clearDefaults(version.apiId, null);
    }

    this.store.set(version.id, clone(version));
    return { ok: true, value: clone(version) };
  }

  async findById(id: string): Promise<ApiVersion | null> {
    const version = this.store.get(id);
    return version === undefined ? null : clone(version);
  }

  async findByApiAndLabel(apiId: string, versionLabel: string): Promise<ApiVersion | null> {
    const normalized = normalizeVersionLabel(versionLabel);
    for (const version of this.store.values()) {
      if (
        version.apiId === apiId &&
        normalizeVersionLabel(version.versionLabel) === normalized
      ) {
        return clone(version);
      }
    }
    return null;
  }

  async listByApi(apiId: string): Promise<ApiVersion[]> {
    return [...this.store.values()]
      .filter((version) => version.apiId === apiId)
      .map((version) => clone(version));
  }

  async update(version: ApiVersion): Promise<ApiVersion> {
    if (!this.store.has(version.id)) {
      throw new Error(`ApiVersion ${version.id} does not exist`);
    }

    if (version.isDefault) {
      this.clearDefaults(version.apiId, version.id);
    }

    this.store.set(version.id, clone(version));
    return clone(version);
  }

  async delete(id: string): Promise<boolean> {
    return this.store.delete(id);
  }

  async findDefault(apiId: string): Promise<ApiVersion | null> {
    for (const version of this.store.values()) {
      if (version.apiId === apiId && version.isDefault) {
        return clone(version);
      }
    }
    return null;
  }

  async setDefaultForApi(apiId: string, versionId: string | null): Promise<void> {
    const versions = [...this.store.values()].filter((version) => version.apiId === apiId);

    if (versionId !== null && !versions.some((version) => version.id === versionId)) {
      throw new Error(`ApiVersion ${versionId} does not belong to Api ${apiId}`);
    }

    for (const version of versions) {
      const shouldBeDefault = version.id === versionId;
      if (version.isDefault === shouldBeDefault) {
        continue;
      }
      version.isDefault = shouldBeDefault;
      version.updatedAt = this.now();
    }
  }

  /** 清除同一 Api 下除 keepVersionId 之外的默认标记（原地修改存储中的对象）。 */
  private clearDefaults(apiId: string, keepVersionId: string | null): void {
    for (const version of this.store.values()) {
      if (version.apiId !== apiId || version.id === keepVersionId || !version.isDefault) {
        continue;
      }
      version.isDefault = false;
      version.updatedAt = this.now();
    }
  }
}

export class MemoryTestCaseRepository implements TestCaseRepository {
  private readonly store = new Map<string, TestCase>();

  constructor(private readonly versions: MemoryTestCaseVersionRepository) {}

  async create(testCase: TestCase): Promise<TestCase> {
    if (this.store.has(testCase.id)) {
      throw new Error(`TestCase ${testCase.id} already exists`);
    }
    this.store.set(testCase.id, clone(testCase));
    return clone(testCase);
  }

  /**
   * 原子创建用例与首个版本。
   *
   * 内存边界：整个方法体在同一个同步段内完成「用例查重 → 版本写入 → 用例写入」，
   * 任一步失败前都不会产生对外可见的部分写入，因此不存在孤儿版本。
   * PostgreSQL 实现应在单个事务中先 INSERT test_case_version 再 INSERT test_case，
   * 依赖 (case_id, version_no) 唯一约束兜底并发。
   */
  async createWithInitialVersion(
    testCase: TestCase,
    version: NewTestCaseVersion,
  ): Promise<CreatedTestCaseWithVersion> {
    if (this.store.has(testCase.id)) {
      throw new Error(`TestCase ${testCase.id} already exists`);
    }
    if (testCase.currentVersionId !== version.id || version.caseId !== testCase.id) {
      throw new Error(
        `TestCase ${testCase.id} initial version ${version.id} does not match currentVersionId`,
      );
    }

    // 版本写入先于用例写入，但两者之间没有 await；后续用例写入的 key 已校验，
    // 不会失败，因此外部永远看不到「有版本、无用例」的中间态。
    const storedVersion = this.versions.appendNextInTransaction(version);
    this.store.set(testCase.id, clone(testCase));
    return { testCase: clone(testCase), version: clone(storedVersion) };
  }

  /**
   * CAS 原子追加版本并推进 currentVersionId。
   *
   * 内存边界：CAS 校验、版本号分配、两处写入在同一同步段完成。并发调用中
   * 只有一个能把 expectedCurrentVersionId 匹配成功；其余返回 VERSION_CONFLICT，
   * 由应用层重新读取后重试，最终 currentVersionId 始终指向链尾。
   */
  async appendVersionAndUpdate(
    input: AppendTestCaseVersionInput,
  ): Promise<AppendTestCaseVersionResult> {
    const current = this.store.get(input.testCase.id);
    if (current === undefined) {
      throw new Error(`TestCase ${input.testCase.id} does not exist`);
    }
    if (current.currentVersionId !== input.expectedCurrentVersionId) {
      return {
        ok: false,
        reason: "VERSION_CONFLICT",
        currentVersionId: current.currentVersionId ?? null,
      };
    }
    if (
      input.testCase.currentVersionId !== input.version.id ||
      input.version.caseId !== input.testCase.id
    ) {
      throw new Error(
        `TestCase ${input.testCase.id} next version ${input.version.id} does not match currentVersionId`,
      );
    }

    const storedVersion = this.versions.appendNextInTransaction(input.version);
    this.store.set(input.testCase.id, clone(input.testCase));
    return {
      ok: true,
      testCase: clone(input.testCase),
      version: clone(storedVersion),
    };
  }

  async findById(id: string): Promise<TestCase | null> {
    const testCase = this.store.get(id);
    return testCase === undefined ? null : clone(testCase);
  }

  async listByApiVersion(apiVersionId: string): Promise<TestCase[]> {
    return [...this.store.values()]
      .filter((testCase) => testCase.apiVersionId === apiVersionId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map((testCase) => clone(testCase));
  }

  async update(testCase: TestCase): Promise<TestCase> {
    if (!this.store.has(testCase.id)) {
      throw new Error(`TestCase ${testCase.id} does not exist`);
    }
    this.store.set(testCase.id, clone(testCase));
    return clone(testCase);
  }
}

export class MemoryTestCaseVersionRepository implements TestCaseVersionRepository {
  private readonly store = new Map<string, TestCaseVersion>();

  /**
   * 原子追加：求最大 versionNo 与写入之间没有 await，因此同一事件循环
   * tick 内不会被其它并发调用插入；版本一旦写入不再提供修改入口。
   */
  async appendNext(version: NewTestCaseVersion): Promise<TestCaseVersion> {
    return clone(this.appendNextInTransaction(version));
  }

  /**
   * 同步追加，仅供 MemoryTestCaseRepository 的原子写方法在同一个同步段内
   * 组合「校验 currentVersionId / 分配版本号 / 写版本 / 写用例」。
   *
   * 这是内存实现的边界方案：单进程、单事件循环 tick 内不会被打断。
   * PostgreSQL 实现应改为单事务 + `SELECT ... FOR UPDATE`（或唯一约束冲突
   * 重试），语义等价但跨进程安全。
   */
  appendNextInTransaction(version: NewTestCaseVersion): TestCaseVersion {
    if (this.store.has(version.id)) {
      throw new Error(`TestCaseVersion ${version.id} already exists`);
    }

    let maxVersionNo = 0;
    for (const existing of this.store.values()) {
      if (existing.caseId === version.caseId && existing.versionNo > maxVersionNo) {
        maxVersionNo = existing.versionNo;
      }
    }

    const stored: TestCaseVersion = { ...clone(version), versionNo: maxVersionNo + 1 };
    this.store.set(stored.id, stored);
    return clone(stored);
  }

  async findById(id: string): Promise<TestCaseVersion | null> {
    const version = this.store.get(id);
    return version === undefined ? null : clone(version);
  }

  async findByCaseAndVersionNo(
    caseId: string,
    versionNo: number,
  ): Promise<TestCaseVersion | null> {
    for (const version of this.store.values()) {
      if (version.caseId === caseId && version.versionNo === versionNo) {
        return clone(version);
      }
    }
    return null;
  }

  async listByCase(caseId: string): Promise<TestCaseVersion[]> {
    return [...this.store.values()]
      .filter((version) => version.caseId === caseId)
      .sort((left, right) => left.versionNo - right.versionNo)
      .map((version) => clone(version));
  }

  async latestByCase(caseId: string): Promise<TestCaseVersion | null> {
    let latest: TestCaseVersion | null = null;
    for (const version of this.store.values()) {
      if (version.caseId === caseId && (latest === null || version.versionNo > latest.versionNo)) {
        latest = version;
      }
    }
    return latest === null ? null : clone(latest);
  }
}

/**
 * 基线仓储（内存实现）。
 *
 * 快照条目直接内嵌在 Baseline 中，因此「基线 + 条目」天然是单次写入；
 * `appendNext` 的「求最大版本号 + 写入」之间没有 await，同一事件循环 tick
 * 内不会被其它并发发布插入，从而保证版本号从 1 递增且唯一。
 * PostgreSQL 实现应在单事务内写 baseline + baseline_item，并依赖
 * (api_version_id, version_no) 唯一约束。
 */
export class MemoryBaselineRepository implements BaselineRepository {
  private readonly store = new Map<string, Baseline>();

  async appendNext(baseline: NewBaseline): Promise<AppendBaselineResult> {
    if (this.store.has(baseline.baselineId)) {
      throw new Error(`Baseline ${baseline.baselineId} already exists`);
    }

    let maxVersionNo = 0;
    for (const existing of this.store.values()) {
      if (
        existing.apiVersionId === baseline.apiVersionId &&
        existing.versionNo > maxVersionNo
      ) {
        maxVersionNo = existing.versionNo;
      }
    }

    const stored: Baseline = { ...clone(baseline), versionNo: maxVersionNo + 1 };
    this.store.set(stored.baselineId, stored);
    return { ok: true, baseline: clone(stored) };
  }

  async findById(baselineId: string): Promise<Baseline | null> {
    const baseline = this.store.get(baselineId);
    return baseline === undefined ? null : clone(baseline);
  }

  async findByApiVersionAndVersionNo(
    apiVersionId: string,
    versionNo: number,
  ): Promise<Baseline | null> {
    for (const baseline of this.store.values()) {
      if (baseline.apiVersionId === apiVersionId && baseline.versionNo === versionNo) {
        return clone(baseline);
      }
    }
    return null;
  }

  async listByApiVersion(apiVersionId: string): Promise<Baseline[]> {
    return [...this.store.values()]
      .filter((baseline) => baseline.apiVersionId === apiVersionId)
      .sort((left, right) => left.versionNo - right.versionNo)
      .map((baseline) => clone(baseline));
  }

  async findCurrent(apiVersionId: string): Promise<Baseline | null> {
    for (const baseline of this.store.values()) {
      if (baseline.apiVersionId === apiVersionId && baseline.isCurrent) {
        return clone(baseline);
      }
    }
    return null;
  }

  /**
   * 原子切换生效基线：校验归属、清除旧指针、设置新指针都在同一同步段内完成。
   * 只修改 `isCurrent`，快照与其它元数据保持冻结。
   */
  async setCurrent(apiVersionId: string, baselineId: string | null): Promise<void> {
    if (baselineId !== null) {
      const target = this.store.get(baselineId);
      if (target === undefined || target.apiVersionId !== apiVersionId) {
        throw new Error(
          `Baseline ${baselineId} does not belong to ApiVersion ${apiVersionId}`,
        );
      }
    }

    for (const baseline of this.store.values()) {
      if (baseline.apiVersionId !== apiVersionId) {
        continue;
      }
      baseline.isCurrent = baseline.baselineId === baselineId;
    }
  }
}

export function createMemoryRepositories(
  now: () => ISODateString = () => new Date().toISOString(),
): Repositories {
  // 用例仓储的原子写方法需要在同一同步段内组合版本存储，
  // 因此两个仓储共享同一个版本实例（对应 PostgreSQL 中的同一事务）。
  const testCaseVersions = new MemoryTestCaseVersionRepository();
  return {
    projects: new MemoryProjectRepository(),
    apis: new MemoryApiRepository(),
    versions: new MemoryApiVersionRepository(now),
    testCases: new MemoryTestCaseRepository(testCaseVersions),
    testCaseVersions,
    baselines: new MemoryBaselineRepository(),
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}