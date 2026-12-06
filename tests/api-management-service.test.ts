import assert from "node:assert/strict";
import test from "node:test";

import { ApiManagementService, AppError } from "../src/app/index.js";
import {
  DomainValidationError,
  type Api,
  type CreateApiInput,
  type CreateApiVersionInput,
  type Project,
} from "../src/domain/index.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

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

async function seedProject(service: ApiManagementService, name = "演示项目"): Promise<Project> {
  return service.createProject({ name });
}

async function seedApi(
  service: ApiManagementService,
  projectId: string,
  overrides: Partial<CreateApiInput> = {},
): Promise<Api> {
  return service.createApi(projectId, {
    name: "创建订单",
    service: "order-service",
    method: "POST",
    pathPattern: "/order/create",
    ...overrides,
  });
}

function manualVersion(
  versionLabel: string,
  overrides: Partial<CreateApiVersionInput> = {},
): CreateApiVersionInput {
  return { versionLabel, versionSource: "MANUAL", ...overrides };
}

function isAppError(code: string) {
  return (error: unknown): boolean => error instanceof AppError && error.code === code;
}

test("项目 CRUD：创建/读取/列表/更新/归档", async () => {
  const { service } = createHarness();

  const created = await service.createProject({ name: " 支付 ", description: "支付域" });
  assert.equal(created.name, "支付");
  assert.equal(created.description, "支付域");
  assert.equal(created.status, "ACTIVE");
  assert.equal((await service.getProject(created.id)).id, created.id);
  assert.equal((await service.listProjects()).length, 1);

  const updated = await service.updateProject(created.id, { name: "支付平台", description: null });
  assert.equal(updated.name, "支付平台");
  assert.equal(updated.description, undefined);

  const archived = await service.archiveProject(created.id);
  assert.equal(archived.status, "ARCHIVED");
  assert.equal(archived.archivedAt, TIMESTAMP);

  const archivedAgain = await service.archiveProject(created.id);
  assert.equal(archivedAgain.archivedAt, TIMESTAMP, "重复归档应为幂等");

  await assert.rejects(
    () => service.updateProject(created.id, { name: "x" }),
    isAppError("PROJECT_ARCHIVED"),
  );
  await assert.rejects(() => service.getProject("prj_missing"), isAppError("PROJECT_NOT_FOUND"));
});

test("Api 唯一标识：同一项目下 service+method+pathPattern 重复即冲突", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  assert.equal(api.projectId, project.id);
  assert.equal((await service.listApis(project.id)).length, 1);
  assert.equal((await service.getApi(project.id, api.id)).id, api.id);

  await assert.rejects(
    () => seedApi(service, project.id, { service: "ORDER-SERVICE" }),
    isAppError("DUPLICATE_API"),
  );

  // 不同项目允许相同业务标识。
  const otherProject = await seedProject(service, "另一个项目");
  await assert.doesNotReject(() => seedApi(service, otherProject.id));
});

test("Api 更新与删除：更新元信息，删除时级联删除版本", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  await service.createVersion(project.id, api.id, manualVersion("v1"));

  const updated = await service.updateApi(project.id, api.id, {
    name: "创建订单 V2",
    owner: "alice",
    tags: ["smoke", "smoke", "p0"],
  });
  assert.equal(updated.name, "创建订单 V2");
  assert.equal(updated.owner, "alice");
  assert.deepEqual(updated.tags, ["smoke", "p0"]);

  await service.deleteApi(project.id, api.id);
  assert.deepEqual(await service.listApis(project.id), []);
  await assert.rejects(() => service.listVersions(project.id, api.id), isAppError("API_NOT_FOUND"));
});

test("版本标签按归一化去重：v1、V1、1 视为同一标签", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  await service.createVersion(project.id, api.id, manualVersion("v1"));

  for (const label of ["V1", "1"]) {
    await assert.rejects(
      () => service.createVersion(project.id, api.id, manualVersion(label)),
      isAppError("DUPLICATE_VERSION"),
      label,
    );
  }

  await assert.doesNotReject(() =>
    service.createVersion(project.id, api.id, manualVersion("v2")),
  );
});

test("同一 Api 最多一个默认版本；设置新默认会清除旧默认", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  const v1 = await service.createVersion(project.id, api.id, manualVersion("v1"));
  const v2 = await service.createVersion(project.id, api.id, manualVersion("v2"));

  // 只有 ACTIVE/DEPRECATED 能成为默认版本，先把两个版本迁移到 ACTIVE。
  await service.transitionVersion(project.id, api.id, v1.id, "ACTIVE");
  await service.transitionVersion(project.id, api.id, v2.id, "ACTIVE");

  const first = await service.setDefaultVersion(project.id, api.id, v1.id);
  assert.equal(first.isDefault, true);

  const switched = await service.setDefaultVersion(project.id, api.id, v2.id);
  assert.equal(switched.isDefault, true);

  let versions = await service.listVersions(project.id, api.id);
  assert.deepEqual(
    versions.filter((version) => version.isDefault).map((version) => version.id),
    [v2.id],
  );

  const cleared = await service.clearDefaultVersion(project.id, api.id, v2.id);
  assert.equal(cleared.isDefault, false);
  assert.equal((await service.listVersions(project.id, api.id)).some((v) => v.isDefault), false);
});

test("状态机：只允许相邻迁移，非法迁移返回 INVALID_STATUS_TRANSITION", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const version = await service.createVersion(project.id, api.id, manualVersion("v1"));

  await assert.rejects(
    () => service.transitionVersion(project.id, api.id, version.id, "RETIRED"),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === "INVALID_STATUS_TRANSITION" &&
      error.numericCode === 40901,
  );

  const active = await service.transitionVersion(project.id, api.id, version.id, "ACTIVE");
  assert.equal(active.status, "ACTIVE");
  assert.equal(active.activatedAt, TIMESTAMP);

  const deprecated = await service.transitionVersion(project.id, api.id, version.id, "DEPRECATED");
  assert.equal(deprecated.status, "DEPRECATED");

  const retired = await service.transitionVersion(project.id, api.id, version.id, "RETIRED");
  assert.equal(retired.status, "RETIRED");
  assert.equal(retired.retiredAt, TIMESTAMP);

  await assert.rejects(
    () => service.transitionVersion(project.id, api.id, version.id, "ACTIVE"),
    isAppError("INVALID_STATUS_TRANSITION"),
  );
});

test("RETIRED 自动清除默认版本，且不可再被设为默认", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const version = await service.createVersion(project.id, api.id, manualVersion("v1"));

  await service.transitionVersion(project.id, api.id, version.id, "ACTIVE");
  await service.setDefaultVersion(project.id, api.id, version.id);
  await service.transitionVersion(project.id, api.id, version.id, "DEPRECATED");
  const retired = await service.transitionVersion(project.id, api.id, version.id, "RETIRED");

  assert.equal(retired.isDefault, false);
  assert.equal((await service.listVersions(project.id, api.id)).some((v) => v.isDefault), false);

  await assert.rejects(
    () => service.setDefaultVersion(project.id, api.id, version.id),
    isAppError("VERSION_RETIRED"),
  );
});

test("兼容性：非 UNKNOWN 必须提供同 Api 的 previousVersion", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const otherApi = await seedApi(service, project.id, {
    service: "user-service",
    method: "GET",
    pathPattern: "/user/:id",
  });

  const v1 = await service.createVersion(project.id, api.id, manualVersion("v1"));
  const foreign = await service.createVersion(project.id, otherApi.id, manualVersion("v1"));

  const v2 = await service.createVersion(
    project.id,
    api.id,
    manualVersion("v2", { compatibility: "BREAKING", previousVersionId: v1.id }),
  );
  assert.equal(v2.compatibility, "BREAKING");
  assert.equal(v2.previousVersionId, v1.id);

  await assert.rejects(
    () =>
      service.createVersion(
        project.id,
        api.id,
        manualVersion("v3", { compatibility: "COMPATIBLE", previousVersionId: "ver_missing" }),
      ),
    isAppError("API_VERSION_NOT_FOUND"),
  );

  await assert.rejects(
    () =>
      service.createVersion(
        project.id,
        api.id,
        manualVersion("v4", { compatibility: "BREAKING", previousVersionId: foreign.id }),
      ),
    (error: unknown) =>
      error instanceof DomainValidationError &&
      error.issues.some((issue) => issue.includes("same Api")),
  );

  await assert.rejects(
    () =>
      service.createVersion(
        project.id,
        api.id,
        manualVersion("v5", { compatibility: "BREAKING" }),
      ),
    (error: unknown) => error instanceof DomainValidationError,
  );
});

test("版本更新：DRAFT 可改配置，ACTIVE 后仅默认标记可变更", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const v1 = await service.createVersion(project.id, api.id, manualVersion("v1"));
  const v2 = await service.createVersion(project.id, api.id, manualVersion("v2"));

  await assert.rejects(
    () => service.updateVersion(project.id, api.id, v2.id, { versionLabel: "v1" }),
    isAppError("DUPLICATE_VERSION"),
  );

  // DRAFT 状态下允许修改版本配置。
  const updated = await service.updateVersion(project.id, api.id, v2.id, {
    versionLabel: "v2.1",
    compatibility: "COMPATIBLE",
    previousVersionId: v1.id,
  });
  assert.equal(updated.versionLabel, "v2.1");
  assert.equal(updated.compatibility, "COMPATIBLE");
  assert.equal(updated.previousVersionId, v1.id);

  // DRAFT 不能成为默认版本（默认版本只能是 ACTIVE/DEPRECATED）。
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, v2.id, { isDefault: true }),
    isAppError("VERSION_NOT_DEFAULTABLE"),
  );

  await service.transitionVersion(project.id, api.id, v2.id, "ACTIVE");

  // ACTIVE 后配置字段不可再修改，但默认标记仍可设置/清除。
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, v2.id, { versionLabel: "v2.2" }),
    isAppError("VERSION_NOT_EDITABLE"),
  );

  const defaulted = await service.updateVersion(project.id, api.id, v2.id, { isDefault: true });
  assert.equal(defaulted.isDefault, true);
  assert.equal((await service.getVersion(project.id, api.id, v1.id)).isDefault, false);

  const unset = await service.updateVersion(project.id, api.id, v2.id, { isDefault: false });
  assert.equal(unset.isDefault, false);
});

test("版本识别（应用层）：PATH 命中、默认回退、歧义、未识别", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  await service.createVersion(project.id, api.id, {
    versionLabel: "v1",
    versionSource: "PATH",
    versionRegex: "v(\\d+)",
  });
  const v2 = await service.createVersion(project.id, api.id, {
    versionLabel: "v2",
    versionSource: "PATH",
    versionRegex: "v(\\d+)",
  });
  await service.transitionVersion(project.id, api.id, v2.id, "ACTIVE");
  await service.setDefaultVersion(project.id, api.id, v2.id);

  const resolved = await service.resolveVersion(project.id, api.id, {
    path: "/api/v2/order/create",
  });
  assert.equal(resolved.version.id, v2.id);
  assert.equal(resolved.matchedBy, "PATH");
  assert.equal(resolved.extractedLabel, "2");

  const defaulted = await service.resolveVersion(project.id, api.id, { path: "/order/create" });
  assert.equal(defaulted.version.id, v2.id);
  assert.equal(defaulted.matchedBy, "DEFAULT");

  await assert.rejects(
    () => service.resolveVersion(project.id, api.id, { path: "/api/v9/order/create" }),
    isAppError("VERSION_NOT_IDENTIFIED"),
  );

  // 再加一个 HEADER 策略版本，一次请求同时携带两个标记 → 歧义。
  await service.createVersion(project.id, api.id, {
    versionLabel: "v1-beta",
    versionSource: "HEADER",
    headerKey: "X-API-Version",
  });
  await assert.rejects(
    () =>
      service.resolveVersion(project.id, api.id, {
        path: "/api/v1/order/create",
        headers: { "X-API-Version": "v1-beta" },
      }),
    isAppError("VERSION_AMBIGUOUS"),
  );
});

test("版本识别：无标记且无默认版本返回 VERSION_NOT_IDENTIFIED", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  await service.createVersion(project.id, api.id, manualVersion("v1"));

  await assert.rejects(
    () => service.resolveVersion(project.id, api.id, { path: "/order/create" }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === "VERSION_NOT_IDENTIFIED" &&
      error.numericCode === 40404,
  );
});

test("归档项目拒绝写操作，但仍可读", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  await service.archiveProject(project.id);

  assert.equal((await service.getProject(project.id)).status, "ARCHIVED");
  assert.equal((await service.getApi(project.id, api.id)).id, api.id);

  await assert.rejects(
    () => seedApi(service, project.id, { service: "other", pathPattern: "/other" }),
    isAppError("PROJECT_ARCHIVED"),
  );
});

test("跨项目访问 Api 返回 API_NOT_FOUND", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const other = await seedProject(service, "另一个项目");
  const api = await seedApi(service, project.id);

  await assert.rejects(() => service.getApi(other.id, api.id), isAppError("API_NOT_FOUND"));
});