/**
 * ApiVersion 生命周期守卫（issue #5 默认版本状态 / issue #6 可变性）。
 *
 * #5 默认版本只能是 ACTIVE 或 DEPRECATED：
 *   - createVersion({ isDefault: true }) 一律 409 VERSION_NOT_DEFAULTABLE，且不落库；
 *   - PUT /default 与 PATCH { isDefault: true } 对 DRAFT 返回 VERSION_NOT_DEFAULTABLE，
 *     对 RETIRED 保留既有 VERSION_RETIRED；
 *   - ACTIVE/DEPRECATED → RETIRED 时自动清除默认版本。
 *
 * #6 只有 DRAFT 允许 PATCH/DELETE：
 *   - ACTIVE/DEPRECATED/RETIRED 的 PATCH、DELETE 一律 409 VERSION_NOT_EDITABLE；
 *   - 状态迁移、setDefaultVersion/clearDefaultVersion 不受可变性限制。
 */
import assert from "node:assert/strict";
import test from "node:test";

import type { FastifyInstance } from "fastify";

import { ApiManagementService, AppError } from "../src/app/index.js";
import {
  type Api,
  type ApiVersion,
  type CreateApiInput,
  type CreateApiVersionInput,
  type Project,
} from "../src/domain/index.js";
import { buildServer, type ApiErrorBody } from "../src/server.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

// ---------------------------------------------------------------------------
// 应用服务 harness
// ---------------------------------------------------------------------------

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

async function seedApi(service: ApiManagementService, projectId: string): Promise<Api> {
  return service.createApi(projectId, {
    name: "创建订单",
    service: "order-service",
    method: "POST",
    pathPattern: "/order/create",
  });
}

function manualVersion(
  versionLabel: string,
  overrides: Partial<CreateApiVersionInput> = {},
): CreateApiVersionInput {
  return { versionLabel, versionSource: "MANUAL", ...overrides };
}

function isAppError(code: string, httpStatus = 409, numericCode = 40901) {
  return (error: unknown): boolean =>
    error instanceof AppError &&
    error.code === code &&
    error.httpStatus === httpStatus &&
    error.numericCode === numericCode;
}

/** 从版本当前状态出发，沿合法路径推进到目标状态。 */
async function advanceTo(
  service: ApiManagementService,
  projectId: string,
  apiId: string,
  versionId: string,
  target: "ACTIVE" | "DEPRECATED" | "RETIRED",
): Promise<ApiVersion> {
  const path = ["DRAFT", "ACTIVE", "DEPRECATED", "RETIRED"] as const;
  const current = await service.getVersion(projectId, apiId, versionId);
  const start = path.indexOf(current.status as (typeof path)[number]);

  for (const status of path.slice(start + 1)) {
    if (status === target) {
      return service.transitionVersion(projectId, apiId, versionId, status);
    }
    await service.transitionVersion(projectId, apiId, versionId, status);
  }

  throw new Error(`unreachable target: ${target}`);
}

// ---------------------------------------------------------------------------
// #5 默认版本状态（服务层）
// ---------------------------------------------------------------------------

test("#5 创建版本声明 isDefault:true 一律返回 VERSION_NOT_DEFAULTABLE 且不产生半成品", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  await assert.rejects(
    () => service.createVersion(project.id, api.id, manualVersion("v1", { isDefault: true })),
    isAppError("VERSION_NOT_DEFAULTABLE"),
  );
  assert.equal((await service.listVersions(project.id, api.id)).length, 0);

  // 同一标签随后可正常创建，说明失败请求没有留下任何记录。
  const created = await service.createVersion(project.id, api.id, manualVersion("v1"));
  assert.equal(created.status, "DRAFT");
  assert.equal(created.isDefault, false);
  assert.equal((await service.listVersions(project.id, api.id)).length, 1);
});

test("#5 DRAFT 不能设默认，ACTIVE/DEPRECATED 可以", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const version = await service.createVersion(project.id, api.id, manualVersion("v1"));

  await assert.rejects(
    () => service.setDefaultVersion(project.id, api.id, version.id),
    isAppError("VERSION_NOT_DEFAULTABLE"),
  );

  await service.transitionVersion(project.id, api.id, version.id, "ACTIVE");
  const active = await service.setDefaultVersion(project.id, api.id, version.id);
  assert.equal(active.isDefault, true);

  await service.transitionVersion(project.id, api.id, version.id, "DEPRECATED");
  const deprecated = await service.setDefaultVersion(project.id, api.id, version.id);
  assert.equal(deprecated.isDefault, true);
  assert.equal(deprecated.status, "DEPRECATED");
});

test("#5 ACTIVE 默认版本迁移到 RETIRED 后默认被自动清除", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const version = await service.createVersion(project.id, api.id, manualVersion("v1"));

  await advanceTo(service, project.id, api.id, version.id, "ACTIVE");
  await service.setDefaultVersion(project.id, api.id, version.id);

  const retired = await advanceTo(service, project.id, api.id, version.id, "RETIRED");
  assert.equal(retired.status, "RETIRED");
  assert.equal(retired.isDefault, false);
  assert.equal((await service.listVersions(project.id, api.id)).some((v) => v.isDefault), false);
});

test("#5 PATCH isDefault：DRAFT → VERSION_NOT_DEFAULTABLE，RETIRED → VERSION_RETIRED", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  const draft = await service.createVersion(project.id, api.id, manualVersion("v1"));
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, draft.id, { isDefault: true }),
    isAppError("VERSION_NOT_DEFAULTABLE"),
  );

  const retiring = await service.createVersion(project.id, api.id, manualVersion("v2"));
  await advanceTo(service, project.id, api.id, retiring.id, "RETIRED");

  // RETIRED 的 isDefault 变更优先返回既有 VERSION_RETIRED（HTTP 404）。
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, retiring.id, { isDefault: true }),
    isAppError("VERSION_RETIRED", 404, 40405),
  );
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, retiring.id, { isDefault: false }),
    isAppError("VERSION_RETIRED", 404, 40405),
  );
});

// ---------------------------------------------------------------------------
// #6 可变性（服务层）
// ---------------------------------------------------------------------------

test("#6 DRAFT 允许 PATCH 与 DELETE", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  const kept = await service.createVersion(project.id, api.id, manualVersion("v1"));
  const updated = await service.updateVersion(project.id, api.id, kept.id, {
    versionLabel: "v1.1",
  });
  assert.equal(updated.versionLabel, "v1.1");

  const deletable = await service.createVersion(project.id, api.id, manualVersion("v2"));
  await service.deleteVersion(project.id, api.id, deletable.id);
  assert.deepEqual(
    (await service.listVersions(project.id, api.id)).map((version) => version.id),
    [kept.id],
  );
});

test("#6 ACTIVE/DEPRECATED/RETIRED 的 PATCH 与 DELETE 均返回 VERSION_NOT_EDITABLE", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);

  const statuses = ["ACTIVE", "DEPRECATED", "RETIRED"] as const;
  for (const [index, target] of statuses.entries()) {
    const version = await service.createVersion(
      project.id,
      api.id,
      manualVersion(`v${index + 1}`),
    );
    await advanceTo(service, project.id, api.id, version.id, target);

    await assert.rejects(
      () => service.updateVersion(project.id, api.id, version.id, { versionLabel: "renamed" }),
      isAppError("VERSION_NOT_EDITABLE"),
      `${target} 的 PATCH 应被拒绝`,
    );
    await assert.rejects(
      () => service.deleteVersion(project.id, api.id, version.id),
      isAppError("VERSION_NOT_EDITABLE"),
      `${target} 的 DELETE 应被拒绝`,
    );
  }
});

test("#6 ACTIVE 仍可 set/clear default 与 POST /transitions，DRAFT→ACTIVE 后 PATCH 立即被拒", async () => {
  const { service } = createHarness();
  const project = await seedProject(service);
  const api = await seedApi(service, project.id);
  const version = await service.createVersion(project.id, api.id, manualVersion("v1"));

  // DRAFT 阶段可编辑。
  await service.updateVersion(project.id, api.id, version.id, { versionLabel: "v1.0" });

  await service.transitionVersion(project.id, api.id, version.id, "ACTIVE");
  await assert.rejects(
    () => service.updateVersion(project.id, api.id, version.id, { versionLabel: "v1.1" }),
    isAppError("VERSION_NOT_EDITABLE"),
  );

  // 默认版本与状态迁移不受可变性守卫影响。
  const defaulted = await service.setDefaultVersion(project.id, api.id, version.id);
  assert.equal(defaulted.isDefault, true);
  const cleared = await service.clearDefaultVersion(project.id, api.id, version.id);
  assert.equal(cleared.isDefault, false);

  const deprecated = await service.transitionVersion(
    project.id,
    api.id,
    version.id,
    "DEPRECATED",
  );
  assert.equal(deprecated.status, "DEPRECATED");
});

// ---------------------------------------------------------------------------
// REST 层
// ---------------------------------------------------------------------------

interface RestHarness {
  app: FastifyInstance;
  project: Project;
  api: Api;
}

async function createRestHarness(): Promise<RestHarness> {
  const app = buildServer();
  const projectResponse = await app.inject({
    method: "POST",
    url: "/api/v1/projects",
    payload: { name: "演示项目" },
  });
  assert.equal(projectResponse.statusCode, 201);
  const project = projectResponse.json() as Project;

  const apiResponse = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${project.id}/apis`,
    payload: {
      name: "创建订单",
      service: "order-service",
      method: "POST",
      pathPattern: "/order/create",
    },
  });
  assert.equal(apiResponse.statusCode, 201);
  const api = apiResponse.json() as Api;

  return { app, project, api };
}

function versionUrl(rest: RestHarness, versionId: string): string {
  return `/api/v1/projects/${rest.project.id}/apis/${rest.api.id}/versions/${versionId}`;
}

async function createDraft(rest: RestHarness, versionLabel: string): Promise<ApiVersion> {
  const response = await rest.app.inject({
    method: "POST",
    url: `/api/v1/projects/${rest.project.id}/apis/${rest.api.id}/versions`,
    payload: { versionLabel, versionSource: "MANUAL" },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as ApiVersion;
}

async function transition(rest: RestHarness, versionId: string, to: string): Promise<void> {
  const response = await rest.app.inject({
    method: "POST",
    url: `${versionUrl(rest, versionId)}/transitions`,
    payload: { to },
  });
  assert.equal(response.statusCode, 200, response.body);
}

function errorOf(response: { json: () => unknown }): ApiErrorBody["error"] {
  return (response.json() as ApiErrorBody).error;
}

test("REST #5：创建时 isDefault:true 返回 409 VERSION_NOT_DEFAULTABLE 且不落库", async () => {
  const rest = await createRestHarness();
  try {
    const rejected = await rest.app.inject({
      method: "POST",
      url: `/api/v1/projects/${rest.project.id}/apis/${rest.api.id}/versions`,
      payload: { versionLabel: "v1", versionSource: "MANUAL", isDefault: true },
    });
    assert.equal(rejected.statusCode, 409);
    assert.equal(errorOf(rejected).code, "VERSION_NOT_DEFAULTABLE");
    assert.equal(errorOf(rejected).numericCode, 40901);

    const list = await rest.app.inject({
      method: "GET",
      url: `/api/v1/projects/${rest.project.id}/apis/${rest.api.id}/versions`,
    });
    assert.equal((list.json() as { items: ApiVersion[] }).items.length, 0);
  } finally {
    await rest.app.close();
  }
});

test("REST #5：PUT /default 对 DRAFT 409、ACTIVE 200；DEPRECATED 也可设默认", async () => {
  const rest = await createRestHarness();
  try {
    const version = await createDraft(rest, "v1");

    const draftDefault = await rest.app.inject({
      method: "PUT",
      url: `${versionUrl(rest, version.id)}/default`,
    });
    assert.equal(draftDefault.statusCode, 409);
    assert.equal(errorOf(draftDefault).code, "VERSION_NOT_DEFAULTABLE");
    assert.equal(errorOf(draftDefault).numericCode, 40901);

    await transition(rest, version.id, "ACTIVE");
    const activeDefault = await rest.app.inject({
      method: "PUT",
      url: `${versionUrl(rest, version.id)}/default`,
    });
    assert.equal(activeDefault.statusCode, 200, activeDefault.body);
    assert.equal((activeDefault.json() as ApiVersion).isDefault, true);

    await transition(rest, version.id, "DEPRECATED");
    const deprecatedDefault = await rest.app.inject({
      method: "PUT",
      url: `${versionUrl(rest, version.id)}/default`,
    });
    assert.equal(deprecatedDefault.statusCode, 200, deprecatedDefault.body);
    assert.equal((deprecatedDefault.json() as ApiVersion).status, "DEPRECATED");
    assert.equal((deprecatedDefault.json() as ApiVersion).isDefault, true);
  } finally {
    await rest.app.close();
  }
});

test("REST #5：PATCH isDefault 对 DRAFT 返回 VERSION_NOT_DEFAULTABLE", async () => {
  const rest = await createRestHarness();
  try {
    const version = await createDraft(rest, "v1");

    const response = await rest.app.inject({
      method: "PATCH",
      url: versionUrl(rest, version.id),
      payload: { isDefault: true },
    });
    assert.equal(response.statusCode, 409);
    assert.equal(errorOf(response).code, "VERSION_NOT_DEFAULTABLE");
    assert.equal(errorOf(response).numericCode, 40901);
  } finally {
    await rest.app.close();
  }
});

test("REST #6：DRAFT PATCH 200 / DELETE 204；ACTIVE PATCH 409 / DELETE 409", async () => {
  const rest = await createRestHarness();
  try {
    const draft = await createDraft(rest, "v1");
    const patched = await rest.app.inject({
      method: "PATCH",
      url: versionUrl(rest, draft.id),
      payload: { versionLabel: "v1.1" },
    });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.equal((patched.json() as ApiVersion).versionLabel, "v1.1");

    const deletable = await createDraft(rest, "v2");
    const deleted = await rest.app.inject({
      method: "DELETE",
      url: versionUrl(rest, deletable.id),
    });
    assert.equal(deleted.statusCode, 204);

    await transition(rest, draft.id, "ACTIVE");

    const blockedPatch = await rest.app.inject({
      method: "PATCH",
      url: versionUrl(rest, draft.id),
      payload: { versionLabel: "v1.2" },
    });
    assert.equal(blockedPatch.statusCode, 409);
    assert.equal(errorOf(blockedPatch).code, "VERSION_NOT_EDITABLE");
    assert.equal(errorOf(blockedPatch).numericCode, 40901);

    const blockedDelete = await rest.app.inject({
      method: "DELETE",
      url: versionUrl(rest, draft.id),
    });
    assert.equal(blockedDelete.statusCode, 409);
    assert.equal(errorOf(blockedDelete).code, "VERSION_NOT_EDITABLE");
    assert.equal(errorOf(blockedDelete).numericCode, 40901);
  } finally {
    await rest.app.close();
  }
});
