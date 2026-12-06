/**
 * Api / ApiVersion 唯一性的并发回归（issue #4）。
 *
 * 应用层的「先查后写」在并发下会产生竞态窗口；这里用 Promise.all 同时发起
 * 10 个相同请求，断言仓储的 createIfAbsent 保证恰好 1 个成功、其余全部映射
 * 为 40901 冲突。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { ApiManagementService, AppError } from "../src/app/index.js";
import {
  ApiVersionStatus,
  type Api,
  type ApiVersion,
  type CreateApiInput,
  type CreateApiVersionInput,
  type Project,
} from "../src/domain/index.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";
const CONCURRENCY = 10;

interface Harness {
  service: ApiManagementService;
}

function createHarness(): Harness {
  const repositories = createMemoryRepositories(() => TIMESTAMP);
  let counter = 0;

  const service = new ApiManagementService({
    ...repositories,
    clock: { now: () => TIMESTAMP },
    ids: { next: (prefix: string) => `${prefix}_${++counter}` },
  });

  return { service };
}

async function seedProject(service: ApiManagementService): Promise<Project> {
  return service.createProject({ name: "演示项目" });
}

async function seedApi(service: ApiManagementService, projectId: string): Promise<Api> {
  return service.createApi(projectId, {
    name: "创建订单",
    service: "order-service",
    method: "POST",
    pathPattern: "/order/create",
  });
}

function duplicateApiInputs(count: number): CreateApiInput[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `创建订单 ${index}`,
    // 大小写故意抖动，验证唯一键对 service 大小写不敏感。
    service: index % 2 === 0 ? "order-service" : "ORDER-SERVICE",
    method: "POST",
    pathPattern: "/order/create",
  }));
}

function duplicateVersionInputs(count: number): CreateApiVersionInput[] {
  // v1 / V1 / 1 归一化后是同一把键。
  const labels = ["v1", "V1", "1"];
  return Array.from({ length: count }, (_, index) => ({
    versionLabel: labels[index % labels.length] ?? "v1",
    versionSource: "MANUAL",
  }));
}

function expectExactlyOneSuccess<T>(outcomes: PromiseSettledResult<T>[]): void {
  const fulfilled = outcomes.filter(
    (outcome): outcome is PromiseFulfilledResult<T> => outcome.status === "fulfilled",
  );
  const rejected = outcomes.filter(
    (outcome): outcome is PromiseRejectedResult => outcome.status === "rejected",
  );

  assert.equal(fulfilled.length, 1, "并发创建必须恰好有 1 个成功");
  assert.equal(rejected.length, outcomes.length - 1, "其余请求必须全部冲突");
}

function assertDuplicateAppError(outcome: PromiseRejectedResult, code: string): void {
  const error: unknown = outcome.reason;
  assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
  assert.equal(error.code, code);
  assert.equal(error.httpStatus, 409);
  assert.equal(error.numericCode, 40901);
}

test("并发 10 个相同 createApi：恰好 1 个成功，其余 DUPLICATE_API", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);

  const outcomes = await Promise.allSettled(
    duplicateApiInputs(CONCURRENCY).map((input) => service.createApi(project.id, input)),
  );

  expectExactlyOneSuccess(outcomes);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      assertDuplicateAppError(outcome, "DUPLICATE_API");
    }
  }

  // 存储中只留下一个 Api，不能出现并发写入的重复数据。
  assert.equal((await service.listApis(project.id)).length, 1);
});

test("并发 10 个 createVersion（v1 与 1 碰撞）：恰好 1 个成功，其余 DUPLICATE_VERSION", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  const outcomes = await Promise.allSettled(
    duplicateVersionInputs(CONCURRENCY).map((input) =>
      service.createVersion(project.id, api.id, input),
    ),
  );

  expectExactlyOneSuccess(outcomes);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      assertDuplicateAppError(outcome, "DUPLICATE_VERSION");
    }
  }

  assert.equal((await service.listVersions(project.id, api.id)).length, 1);
});

test("仓储端口 createIfAbsent：冲突返回 DUPLICATE 且不写入", async () => {
  const repositories = createMemoryRepositories(() => TIMESTAMP);

  const api: Api = {
    id: "api_1",
    projectId: "prj_1",
    name: "创建订单",
    service: "order-service",
    method: "POST",
    pathPattern: "/order/create",
    tags: [],
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };

  const apiCreated = await repositories.apis.createIfAbsent(api);
  assert.equal(apiCreated.ok, true);

  const apiConflict = await repositories.apis.createIfAbsent({
    ...api,
    id: "api_2",
    service: "ORDER-SERVICE",
  });
  assert.equal(apiConflict.ok, false);
  if (!apiConflict.ok) {
    assert.equal(apiConflict.reason, "DUPLICATE");
    assert.equal(apiConflict.existing.id, api.id);
  }
  assert.equal((await repositories.apis.listByProject("prj_1")).length, 1);

  const version: ApiVersion = {
    id: "ver_1",
    apiId: api.id,
    versionLabel: "v1",
    versionSource: "MANUAL",
    status: ApiVersionStatus.DRAFT,
    isDefault: false,
    compatibility: "UNKNOWN",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };

  const versionCreated = await repositories.versions.createIfAbsent(version);
  assert.equal(versionCreated.ok, true);

  const versionConflict = await repositories.versions.createIfAbsent({
    ...version,
    id: "ver_2",
    versionLabel: "1",
  });
  assert.equal(versionConflict.ok, false);
  if (!versionConflict.ok) {
    assert.equal(versionConflict.reason, "DUPLICATE");
    assert.equal(versionConflict.existing.id, version.id);
  }
  assert.equal((await repositories.versions.listByApi(api.id)).length, 1);
});
