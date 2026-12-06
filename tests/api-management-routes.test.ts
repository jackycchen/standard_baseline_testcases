import assert from "node:assert/strict";
import test from "node:test";

import type { FastifyInstance } from "fastify";

import type { Api, ApiVersion, Project } from "../src/domain/index.js";
import { buildServer, type ApiErrorBody } from "../src/server.js";

interface ErrorEnvelopeDetails {
  error: {
    code: string;
    numericCode?: number;
    message: string;
    path: string;
    details?: Record<string, unknown>;
  };
}

async function createProject(app: FastifyInstance, name = "演示项目"): Promise<Project> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/projects",
    payload: { name },
  });
  assert.equal(response.statusCode, 201);
  return response.json() as Project;
}

async function createApi(app: FastifyInstance, projectId: string): Promise<Api> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${projectId}/apis`,
    payload: {
      name: "创建订单",
      service: "order-service",
      method: "POST",
      pathPattern: "/order/create",
      tags: ["smoke"],
    },
  });
  assert.equal(response.statusCode, 201);
  return response.json() as Api;
}

async function createVersion(
  app: FastifyInstance,
  projectId: string,
  apiId: string,
  payload: Record<string, unknown>,
): Promise<ApiVersion> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${projectId}/apis/${apiId}/versions`,
    payload,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as ApiVersion;
}

function errorOf(response: { json: () => unknown }): ErrorEnvelopeDetails["error"] {
  return (response.json() as ApiErrorBody).error;
}

test("项目 REST：CRUD、归档与统一错误 envelope", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app, " 支付 ");
    assert.equal(project.name, "支付");
    assert.equal(project.status, "ACTIVE");
    assert.equal(project.createdAt.length > 0, true);

    const list = await app.inject({ method: "GET", url: "/api/v1/projects" });
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { items: Project[] }).items.length, 1);

    const detail = await app.inject({ method: "GET", url: `/api/v1/projects/${project.id}` });
    assert.equal(detail.statusCode, 200);
    assert.equal((detail.json() as Project).id, project.id);

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}`,
      payload: { name: "支付平台", description: "支付域" },
    });
    assert.equal(patched.statusCode, 200);
    assert.equal((patched.json() as Project).description, "支付域");

    const archived = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/archive`,
    });
    assert.equal(archived.statusCode, 200);
    assert.equal((archived.json() as Project).status, "ARCHIVED");

    const blocked = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}`,
      payload: { name: "x" },
    });
    assert.equal(blocked.statusCode, 409);
    assert.equal(errorOf(blocked).code, "PROJECT_ARCHIVED");

    const missing = await app.inject({ method: "GET", url: "/api/v1/projects/prj_missing" });
    assert.equal(missing.statusCode, 404);
    assert.equal(errorOf(missing).code, "PROJECT_NOT_FOUND");
    assert.equal(errorOf(missing).numericCode, undefined);
    assert.equal(errorOf(missing).path, "/api/v1/projects/prj_missing");
  } finally {
    await app.close();
  }
});

test("项目 REST：Schema 校验失败返回 40001 与 issues", async () => {
  const app = buildServer();
  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      payload: { name: "" },
    });

    assert.equal(response.statusCode, 400);
    assert.match(response.headers["content-type"] ?? "", /^application\/json/);
    const error = errorOf(response);
    assert.equal(error.code, "VALIDATION_ERROR");
    assert.equal(error.numericCode, 40001);
    assert.ok(Array.isArray(error.details?.issues));
  } finally {
    await app.close();
  }
});

test("Api REST：创建、重复冲突、更新、删除与跨项目 404", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);
    assert.equal(api.projectId, project.id);
    assert.equal(api.method, "POST");

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis`,
      payload: {
        name: "重复接口",
        service: "ORDER-SERVICE",
        method: "POST",
        pathPattern: "/order/create",
      },
    });
    assert.equal(duplicate.statusCode, 409);
    assert.equal(errorOf(duplicate).code, "DUPLICATE_API");
    assert.equal(errorOf(duplicate).numericCode, 40901);

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}/apis/${api.id}`,
      payload: { name: "创建订单 v2", owner: "alice" },
    });
    assert.equal(patched.statusCode, 200);
    assert.equal((patched.json() as Api).owner, "alice");

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${project.id}/apis`,
    });
    assert.equal((list.json() as { items: Api[] }).items.length, 1);

    const otherProject = await createProject(app, "另一个项目");
    const crossProject = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${otherProject.id}/apis/${api.id}`,
    });
    assert.equal(crossProject.statusCode, 404);
    assert.equal(errorOf(crossProject).code, "API_NOT_FOUND");
    assert.equal(errorOf(crossProject).numericCode, 40401);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${project.id}/apis/${api.id}`,
    });
    assert.equal(deleted.statusCode, 204);

    const gone = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${project.id}/apis/${api.id}`,
    });
    assert.equal(gone.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("ApiVersion REST：DRAFT 可变、默认版本仅 ACTIVE/DEPRECATED、非法迁移", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);

    const v1 = await createVersion(app, project.id, api.id, {
      versionLabel: "v1",
      versionSource: "MANUAL",
    });
    assert.equal(v1.status, "DRAFT");
    assert.equal(v1.isDefault, false);
    assert.equal(v1.compatibility, "UNKNOWN");

    const v2 = await createVersion(app, project.id, api.id, {
      versionLabel: "v2",
      versionSource: "MANUAL",
    });

    const versions = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions`,
    });
    assert.equal((versions.json() as { items: ApiVersion[] }).items.length, 2);

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v1.id}`,
    });
    assert.equal(detail.statusCode, 200);

    // DRAFT 允许修改配置，但不允许成为默认版本。
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}`,
      payload: { versionLabel: "v2.1" },
    });
    assert.equal(patched.statusCode, 200);
    assert.equal((patched.json() as ApiVersion).versionLabel, "v2.1");

    const draftDefault = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}`,
      payload: { isDefault: true },
    });
    assert.equal(draftDefault.statusCode, 409);
    assert.equal(errorOf(draftDefault).code, "VERSION_NOT_DEFAULTABLE");
    assert.equal(errorOf(draftDefault).numericCode, 40901);

    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/transitions`,
      payload: { to: "ACTIVE" },
    });
    assert.equal(activated.statusCode, 200);
    assert.equal((activated.json() as ApiVersion).status, "ACTIVE");

    // ACTIVE 后配置字段不可修改，但默认版本路径仍可用。
    const nonEditable = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}`,
      payload: { versionLabel: "v2.2" },
    });
    assert.equal(nonEditable.statusCode, 409);
    assert.equal(errorOf(nonEditable).code, "VERSION_NOT_EDITABLE");
    assert.equal(errorOf(nonEditable).numericCode, 40901);

    const putDefault = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/default`,
    });
    assert.equal(putDefault.statusCode, 200, putDefault.body);
    assert.equal((putDefault.json() as ApiVersion).isDefault, true);

    const v1After = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v1.id}`,
    });
    assert.equal((v1After.json() as ApiVersion).isDefault, false);

    // ACTIVE 仍允许通过 PATCH 清除默认标记（仅 isDefault 的补丁不算编辑）。
    const unsetDefault = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}`,
      payload: { isDefault: false },
    });
    assert.equal(unsetDefault.statusCode, 200, unsetDefault.body);
    assert.equal((unsetDefault.json() as ApiVersion).isDefault, false);

    const illegal = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/transitions`,
      payload: { to: "RETIRED" },
    });
    assert.equal(illegal.statusCode, 409);
    const error = errorOf(illegal);
    assert.equal(error.code, "INVALID_STATUS_TRANSITION");
    assert.equal(error.numericCode, 40901);
    assert.deepEqual(error.details?.from, "ACTIVE");
    assert.deepEqual(error.details?.to, "RETIRED");

    const removeDefault = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/default`,
    });
    assert.equal(removeDefault.statusCode, 200);
    assert.equal((removeDefault.json() as ApiVersion).isDefault, false);

    // ACTIVE 版本不可删除，DRAFT 版本可删除。
    const blockedDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}`,
    });
    assert.equal(blockedDelete.statusCode, 409);
    assert.equal(errorOf(blockedDelete).code, "VERSION_NOT_EDITABLE");

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v1.id}`,
    });
    assert.equal(deleted.statusCode, 204);
  } finally {
    await app.close();
  }
});

test("ApiVersion REST：非法初始状态与缺失识别配置返回 40001", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);

    const active = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions`,
      payload: { versionLabel: "v1", versionSource: "MANUAL", status: "ACTIVE" },
    });
    assert.equal(active.statusCode, 400);
    assert.equal(errorOf(active).code, "VALIDATION_ERROR");

    const headerWithoutKey = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions`,
      payload: { versionLabel: "v1", versionSource: "HEADER" },
    });
    assert.equal(headerWithoutKey.statusCode, 400);
    const error = errorOf(headerWithoutKey);
    assert.equal(error.code, "VALIDATION_ERROR");
    assert.ok(
      (error.details?.issues as string[]).some((issue) => issue.includes("headerKey")),
      JSON.stringify(error.details),
    );
  } finally {
    await app.close();
  }
});

test("版本识别 REST：PATH 命中、默认回退、歧义 40902、未识别 40404、已下线 40405", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);

    await createVersion(app, project.id, api.id, {
      versionLabel: "v1",
      versionSource: "PATH",
      versionRegex: "v(\\d+)",
    });
    const v2 = await createVersion(app, project.id, api.id, {
      versionLabel: "v2",
      versionSource: "PATH",
      versionRegex: "v(\\d+)",
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/transitions`,
      payload: { to: "ACTIVE" },
    });
    await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${v2.id}/default`,
    });

    const resolved = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/api/v2/order/create" },
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    const resolvedBody = resolved.json() as { matchedBy: string; version: ApiVersion };
    assert.equal(resolvedBody.matchedBy, "PATH");
    assert.equal(resolvedBody.version.id, v2.id);

    const defaulted = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/order/create" },
    });
    assert.equal(defaulted.statusCode, 200);
    assert.equal((defaulted.json() as { matchedBy: string }).matchedBy, "DEFAULT");

    const unknown = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/api/v9/order/create" },
    });
    assert.equal(unknown.statusCode, 404);
    assert.equal(errorOf(unknown).code, "VERSION_NOT_IDENTIFIED");
    assert.equal(errorOf(unknown).numericCode, 40404);

    // 追加 HEADER 策略版本，构造一次请求同时命中两个版本的歧义场景。
    await createVersion(app, project.id, api.id, {
      versionLabel: "v1-beta",
      versionSource: "HEADER",
      headerKey: "X-API-Version",
    });
    const ambiguous = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: {
        path: "/api/v1/order/create",
        headers: { "X-API-Version": "v1-beta" },
      },
    });
    assert.equal(ambiguous.statusCode, 409);
    assert.equal(errorOf(ambiguous).code, "VERSION_AMBIGUOUS");
    assert.equal(errorOf(ambiguous).numericCode, 40902);
    assert.equal((errorOf(ambiguous).details?.candidates as unknown[]).length, 2);

    const retiredVersion = await createVersion(app, project.id, api.id, {
      versionLabel: "v3",
      versionSource: "PATH",
      versionRegex: "v(\\d+)",
    });
    for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"]) {
      const transition = await app.inject({
        method: "POST",
        url: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${retiredVersion.id}/transitions`,
        payload: { to },
      });
      assert.equal(transition.statusCode, 200, transition.body);
    }

    const retired = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/api/v3/order/create" },
    });
    assert.equal(retired.statusCode, 404);
    assert.equal(errorOf(retired).code, "VERSION_RETIRED");
    assert.equal(errorOf(retired).numericCode, 40405);
  } finally {
    await app.close();
  }
});

test("版本识别 REST：严格语义——部分标记未命中返回 40404 并带出 observed", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);

    const v1 = await createVersion(app, project.id, api.id, {
      versionLabel: "v1",
      versionSource: "PATH",
      versionRegex: "v(\\d+)",
    });
    await createVersion(app, project.id, api.id, {
      versionLabel: "v2",
      versionSource: "HEADER",
      headerKey: "X-API-Version",
    });

    const partial = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/v1/orders", headers: { "X-API-Version": "v9" } },
    });
    assert.equal(partial.statusCode, 404);
    const partialError = errorOf(partial);
    assert.equal(partialError.code, "VERSION_NOT_IDENTIFIED");
    assert.equal(partialError.numericCode, 40404);
    assert.deepEqual(partialError.details?.observed, [
      { source: "PATH", value: "1" },
      { source: "HEADER", value: "v9" },
    ]);

    // 两个标记命中同一版本 → 成功，不得判为冲突。
    const sameVersion = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: { path: "/v1/orders", headers: { "X-API-Version": "1" } },
    });
    assert.equal(sameVersion.statusCode, 200, sameVersion.body);
    const sameVersionBody = sameVersion.json() as { matchedBy: string; version: ApiVersion };
    assert.equal(sameVersionBody.matchedBy, "PATH");
    assert.equal(sameVersionBody.version.id, v1.id);
  } finally {
    await app.close();
  }
});

test("版本识别 REST：缺少 path 的请求被 Schema 拒绝并返回 40001", async () => {
  const app = buildServer();
  try {
    const project = await createProject(app);
    const api = await createApi(app, project.id);

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/apis/${api.id}/resolve-version`,
      payload: {},
    });

    assert.equal(response.statusCode, 400);
    assert.equal(errorOf(response).code, "VALIDATION_ERROR");
    assert.equal(errorOf(response).numericCode, 40001);
  } finally {
    await app.close();
  }
});