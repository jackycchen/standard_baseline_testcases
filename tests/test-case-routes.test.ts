import assert from "node:assert/strict";
import test from "node:test";

import type { FastifyInstance } from "fastify";

import { ApiManagementService, TestCaseService } from "../src/app/index.js";
import type { Api, ApiVersion, Project } from "../src/domain/index.js";
import type { TestCase, TestCaseVersion } from "../src/domain/index.js";
import { buildServer, type ApiErrorBody } from "../src/server.js";
import { createMemoryRepositories } from "../src/storage/index.js";

interface CaseDetail extends TestCase {
  currentVersion: TestCaseVersion;
}

interface Seed {
  project: Project;
  api: Api;
  version: ApiVersion;
  casesUrl: string;
}

async function seed(app: FastifyInstance, projectName = "演示项目"): Promise<Seed> {
  const projectResponse = await app.inject({
    method: "POST",
    url: "/api/v1/projects",
    payload: { name: projectName },
  });
  assert.equal(projectResponse.statusCode, 201, projectResponse.body);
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
  assert.equal(apiResponse.statusCode, 201, apiResponse.body);
  const api = apiResponse.json() as Api;

  const versionResponse = await app.inject({
    method: "POST",
    url: `/api/v1/projects/${project.id}/apis/${api.id}/versions`,
    payload: { versionLabel: "v1", versionSource: "MANUAL" },
  });
  assert.equal(versionResponse.statusCode, 201, versionResponse.body);
  const version = versionResponse.json() as ApiVersion;

  return {
    project,
    api,
    version,
    casesUrl: `/api/v1/projects/${project.id}/apis/${api.id}/versions/${version.id}/cases`,
  };
}

function casePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "正常创建订单",
    description: "最小成功路径",
    request: {
      method: "POST",
      path: "/order/create",
      headers: { "Content-Type": "application/json" },
      body: { skuId: "S001", count: 1 },
    },
    preconditions: ["用户已登录"],
    expectedResponse: {
      statusCode: 200,
      body: { orderId: "${IGNORE}", status: "CREATED" },
    },
    assertions: [{ path: "$.status", operator: "equals", expected: "CREATED" }],
    matchRules: [{ path: "$.data.orderId", rule: "ignore" }],
    priority: "P0",
    tags: ["smoke"],
    owner: "alice",
    provenance: { source: "manual", createdBy: "alice" },
    ...overrides,
  };
}

async function createCase(
  app: FastifyInstance,
  seedValue: Seed,
  overrides: Record<string, unknown> = {},
): Promise<CaseDetail> {
  const response = await app.inject({
    method: "POST",
    url: seedValue.casesUrl,
    payload: casePayload(overrides),
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as CaseDetail;
}

async function invoke(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH",
  url: string,
  payload?: Record<string, unknown>,
) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}

function errorOf(response: { json: () => unknown }): ApiErrorBody["error"] {
  return (response.json() as ApiErrorBody).error;
}

test("用例 REST：创建、读取、列表、版本列表与草稿更新", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);

    const created = await createCase(app, seedValue);
    assert.equal(created.status, "DRAFT");
    assert.equal(created.apiVersionId, seedValue.version.id);
    assert.equal(created.currentVersion.versionNo, 1);
    assert.match(created.currentVersion.contentHash, /^[0-9a-f]{64}$/);

    const detail = await invoke(app, "GET", `${seedValue.casesUrl}/${created.id}`);
    assert.equal(detail.statusCode, 200);
    assert.equal((detail.json() as CaseDetail).currentVersion.id, created.currentVersion.id);

    const list = await invoke(app, "GET", seedValue.casesUrl);
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { items: TestCase[] }).items.length, 1);

    const filtered = await invoke(app, "GET", `${seedValue.casesUrl}?status=ADOPTED`);
    assert.equal((filtered.json() as { items: TestCase[] }).items.length, 0);

    const versions = await invoke(app, "GET", `${seedValue.casesUrl}/${created.id}/versions`);
    assert.equal((versions.json() as { items: TestCaseVersion[] }).items.length, 1);

    const patched = await invoke(app, "PATCH", `${seedValue.casesUrl}/${created.id}`, {
      name: "正常创建订单（改）",
      changeReason: "补充名称",
    });
    assert.equal(patched.statusCode, 200, patched.body);
    const patchedBody = patched.json() as CaseDetail;
    assert.equal(patchedBody.name, "正常创建订单（改）");
    assert.equal(patchedBody.status, "DRAFT");
    assert.equal(patchedBody.currentVersion.versionNo, 2);

    const versionsAfter = await invoke(
      app,
      "GET",
      `${seedValue.casesUrl}/${created.id}/versions`,
    );
    const history = (versionsAfter.json() as { items: TestCaseVersion[] }).items;
    assert.equal(history.length, 2);
    assert.equal(history[0]?.content.name, "正常创建订单");
    assert.equal(history[1]?.content.name, "正常创建订单（改）");
  } finally {
    await app.close();
  }
});

test("用例 REST：评审→采纳→修改生成新版本→废弃完整流转", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue);

    const accepted = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/accept`,
    );
    assert.equal(accepted.statusCode, 409);
    assert.equal(errorOf(accepted).code, "INVALID_CASE_TRANSITION");
    assert.equal(errorOf(accepted).numericCode, 40901);
    assert.deepEqual(errorOf(accepted).details?.allowed, ["PENDING_REVIEW"]);

    const review = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/submit-for-review`,
    );
    assert.equal(review.statusCode, 200);
    assert.equal((review.json() as CaseDetail).status, "PENDING_REVIEW");

    const locked = await invoke(app, "PATCH", `${seedValue.casesUrl}/${created.id}`, {
      name: "评审中改名",
    });
    assert.equal(locked.statusCode, 409);
    assert.equal(errorOf(locked).code, "CASE_NOT_EDITABLE");
    assert.equal(errorOf(locked).numericCode, 40901);
    assert.equal(errorOf(locked).details?.status, "PENDING_REVIEW");

    const adopt = await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/accept`);
    assert.equal(adopt.statusCode, 200);
    assert.equal((adopt.json() as CaseDetail).status, "ADOPTED");

    const modified = await invoke(app, "PATCH", `${seedValue.casesUrl}/${created.id}`, {
      expectedResponse: { statusCode: 201, body: { status: "CREATED" } },
    });
    assert.equal(modified.statusCode, 200, modified.body);
    const modifiedBody = modified.json() as CaseDetail;
    assert.equal(modifiedBody.status, "ADOPTED");
    assert.equal(modifiedBody.currentVersion.versionNo, 2);

    const historyResponse = await invoke(
      app,
      "GET",
      `${seedValue.casesUrl}/${created.id}/versions`,
    );
    const history = (historyResponse.json() as { items: TestCaseVersion[] }).items;
    assert.equal(history.length, 2);
    assert.equal(history[0]?.content.expectedResponse.statusCode, 200);
    assert.equal(history[1]?.content.expectedResponse.statusCode, 201);

    // 废弃原因必填：空白原因走领域错误码。
    const blankReason = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/deprecate`,
      { reason: "   " },
    );
    assert.equal(blankReason.statusCode, 400);
    assert.equal(errorOf(blankReason).code, "CASE_DEPRECATION_REASON_REQUIRED");
    assert.equal(errorOf(blankReason).numericCode, 40001);

    const deprecated = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/deprecate`,
      { reason: "接口下线" },
    );
    assert.equal(deprecated.statusCode, 200, deprecated.body);
    const deprecatedBody = deprecated.json() as CaseDetail;
    assert.equal(deprecatedBody.status, "DEPRECATED");
    assert.equal(deprecatedBody.deprecationReason, "接口下线");

    const afterDeprecate = await invoke(
      app,
      "PATCH",
      `${seedValue.casesUrl}/${created.id}`,
      { name: "废弃后改名" },
    );
    assert.equal(afterDeprecate.statusCode, 409);
    assert.equal(errorOf(afterDeprecate).code, "CASE_NOT_EDITABLE");

    const again = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/deprecate`,
      { reason: "再次废弃" },
    );
    assert.equal(again.statusCode, 409);
    assert.equal(errorOf(again).code, "INVALID_CASE_TRANSITION");
    assert.equal(errorOf(again).details?.from, "DEPRECATED");
  } finally {
    await app.close();
  }
});

test("用例 REST：废弃缺少 reason 由 Schema 拒绝并返回 40001", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue);
    await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/submit-for-review`);
    await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/accept`);

    const missing = await invoke(
      app,
      "POST",
      `${seedValue.casesUrl}/${created.id}/deprecate`,
      {},
    );
    assert.equal(missing.statusCode, 400);
    assert.equal(errorOf(missing).code, "VALIDATION_ERROR");
    assert.equal(errorOf(missing).numericCode, 40001);
  } finally {
    await app.close();
  }
});

test("用例 REST：apiVersionId 校验与跨版本 CASE_NOT_FOUND", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue);

    const missingVersion = await invoke(
      app,
      "POST",
      `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/ver_missing/cases`,
      casePayload(),
    );
    assert.equal(missingVersion.statusCode, 404);
    assert.equal(errorOf(missingVersion).code, "API_VERSION_NOT_FOUND");
    assert.equal(errorOf(missingVersion).numericCode, 40404);

    const missingCase = await invoke(
      app,
      "GET",
      `${seedValue.casesUrl}/case_missing`,
    );
    assert.equal(missingCase.statusCode, 404);
    assert.equal(errorOf(missingCase).code, "CASE_NOT_FOUND");
    assert.equal(errorOf(missingCase).numericCode, 40403);

    const v2Response = await invoke(
      app,
      "POST",
      `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions`,
      { versionLabel: "v2", versionSource: "MANUAL" },
    );
    assert.equal(v2Response.statusCode, 201, v2Response.body);
    const v2 = v2Response.json() as ApiVersion;

    const crossVersion = await invoke(
      app,
      "GET",
      `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${v2.id}/cases/${created.id}`,
    );
    assert.equal(crossVersion.statusCode, 404);
    assert.equal(errorOf(crossVersion).code, "CASE_NOT_FOUND");
  } finally {
    await app.close();
  }
});

test("用例 REST：RETIRED 版本拒绝写操作，读操作仍可用（40405）", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue);
    const transitionsUrl = `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${seedValue.version.id}/transitions`;

    for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"] as const) {
      const response = await invoke(app, "POST", transitionsUrl, { to });
      assert.equal(response.statusCode, 200, response.body);
    }

    const expectRetired = (response: { statusCode: number; json: () => unknown }): void => {
      assert.equal(response.statusCode, 404);
      assert.equal(errorOf(response).code, "VERSION_RETIRED");
      assert.equal(errorOf(response).numericCode, 40405);
    };

    expectRetired(await invoke(app, "POST", seedValue.casesUrl, casePayload()));
    expectRetired(
      await invoke(app, "PATCH", `${seedValue.casesUrl}/${created.id}`, { name: "下线后改名" }),
    );
    expectRetired(
      await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/submit-for-review`),
    );
    expectRetired(await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/accept`));
    expectRetired(
      await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/deprecate`, {
        reason: "版本下线",
      }),
    );

    const list = await invoke(app, "GET", seedValue.casesUrl);
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { items: TestCase[] }).items.length, 1);

    const detail = await invoke(app, "GET", `${seedValue.casesUrl}/${created.id}`);
    assert.equal(detail.statusCode, 200);
    assert.equal((detail.json() as CaseDetail).status, "DRAFT");
  } finally {
    await app.close();
  }
});

test("用例 REST：PATCH provenance 只允许原样带回，改写返回 40901", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue);
    const caseUrl = `${seedValue.casesUrl}/${created.id}`;

    const unchanged = await invoke(app, "PATCH", caseUrl, {
      name: "正常创建订单（改）",
      provenance: { createdBy: "alice", source: "manual" },
    });
    assert.equal(unchanged.statusCode, 200, unchanged.body);
    const unchangedBody = unchanged.json() as CaseDetail;
    assert.equal(unchangedBody.currentVersion.versionNo, 2);
    assert.equal(unchangedBody.provenance.createdBy, "alice");

    const changedBy = await invoke(app, "PATCH", caseUrl, {
      provenance: { source: "manual", createdBy: "mallory" },
    });
    assert.equal(changedBy.statusCode, 409);
    assert.equal(errorOf(changedBy).code, "CASE_PROVENANCE_IMMUTABLE");
    assert.equal(errorOf(changedBy).numericCode, 40901);

    const changedSource = await invoke(app, "PATCH", caseUrl, {
      provenance: { source: "agent", createdBy: "alice", agentId: "evil-agent" },
    });
    assert.equal(changedSource.statusCode, 409);
    assert.equal(errorOf(changedSource).code, "CASE_PROVENANCE_IMMUTABLE");
    assert.equal(errorOf(changedSource).numericCode, 40901);

    const after = await invoke(app, "GET", caseUrl);
    assert.equal((after.json() as CaseDetail).provenance.createdBy, "alice");
    assert.equal((after.json() as CaseDetail).provenance.source, "manual");

    const versions = await invoke(app, "GET", `${caseUrl}/versions`);
    assert.equal((versions.json() as { items: TestCaseVersion[] }).items.length, 2);
  } finally {
    await app.close();
  }
});

test("用例 REST：clone/agent provenance 条件必填", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);

    const cloneMissing = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: { source: "clone", createdBy: "alice" },
    });
    assert.equal(cloneMissing.statusCode, 400);
    assert.equal(errorOf(cloneMissing).code, "VALIDATION_ERROR");
    assert.equal(errorOf(cloneMissing).numericCode, 40001);
    assert.match(
      (errorOf(cloneMissing).details?.issues as string[]).join("\n"),
      /provenance\.clonedFrom is required when provenance\.source is clone/,
    );

    const agentMissing = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: { source: "agent", createdBy: "t09-agent" },
    });
    assert.equal(agentMissing.statusCode, 400);
    assert.equal(errorOf(agentMissing).code, "VALIDATION_ERROR");
    assert.match(
      (errorOf(agentMissing).details?.issues as string[]).join("\n"),
      /provenance\.agentId is required when provenance\.source is agent/,
    );

    const cloneOk = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: {
        source: "clone",
        createdBy: "alice",
        clonedFrom: { caseId: "case_source", versionId: "casever_source" },
      },
    });
    assert.equal(cloneOk.statusCode, 201, cloneOk.body);
    assert.deepEqual((cloneOk.json() as CaseDetail).provenance.clonedFrom, {
      caseId: "case_source",
      versionId: "casever_source",
    });

    const agentOk = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: { source: "agent", createdBy: "t09-agent", agentId: "case-writer" },
    });
    assert.equal(agentOk.statusCode, 201, agentOk.body);
    assert.equal((agentOk.json() as CaseDetail).provenance.agentId, "case-writer");
  } finally {
    await app.close();
  }
});

test("用例 REST：请求 Schema 校验与归档项目拒绝写操作", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);

    const missingProvenance = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: undefined,
    });
    assert.equal(missingProvenance.statusCode, 400);
    assert.equal(errorOf(missingProvenance).code, "VALIDATION_ERROR");
    assert.equal(errorOf(missingProvenance).numericCode, 40001);

    const badMethod = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      request: { method: "FETCH", path: "/order/create" },
    });
    assert.equal(badMethod.statusCode, 400);
    assert.equal(errorOf(badMethod).code, "VALIDATION_ERROR");

    const badProvenance = await invoke(app, "POST", seedValue.casesUrl, {
      ...casePayload(),
      provenance: { source: "robot", createdBy: "alice" },
    });
    assert.equal(badProvenance.statusCode, 400);
    assert.equal(errorOf(badProvenance).code, "VALIDATION_ERROR");

    const archived = await invoke(
      app,
      "POST",
      `/api/v1/projects/${seedValue.project.id}/archive`,
    );
    assert.equal(archived.statusCode, 200);

    const blocked = await invoke(app, "POST", seedValue.casesUrl, casePayload());
    assert.equal(blocked.statusCode, 409);
    assert.equal(errorOf(blocked).code, "PROJECT_ARCHIVED");

    const readable = await invoke(app, "GET", seedValue.casesUrl);
    assert.equal(readable.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("用例 REST：入参 __proto__ 被拒绝，出参 __proto__ 键保留且无原型污染", async () => {
  // 注入共享仓储的应用服务：用服务层直接构造含 __proto__ 自有键的用例，
  // 再经 REST 读取，验证响应 JSON 序列化不会丢键；同时验证入参 JSON
  // 解析器（secure-json-parse）会拒绝 __proto__，构成第一道防线。
  const repositories = createMemoryRepositories();
  const apiManagement = new ApiManagementService(repositories);
  const testCases = new TestCaseService(repositories);
  const app = buildServer({ deps: { apiManagement, testCase: testCases } });
  try {
    const project = await apiManagement.createProject({ name: "原型测试" });
    const api = await apiManagement.createApi(project.id, {
      name: "创建订单",
      service: "order-service",
      method: "POST",
      pathPattern: "/order/create",
    });
    const version = await apiManagement.createVersion(project.id, api.id, {
      versionLabel: "v1",
      versionSource: "MANUAL",
    });
    const casesUrl = `/api/v1/projects/${project.id}/apis/${api.id}/versions/${version.id}/cases`;

    // HTTP 入参是 JSON，JSON.parse 会创建真正的自有 __proto__ 数据键。
    const rejected = await invoke(app, "POST", casesUrl, {
      ...casePayload(),
      request: {
        method: "POST",
        path: "/order/create",
        headers: JSON.parse('{"__proto__":"evil"}'),
      },
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(errorOf(rejected).code, "VALIDATION_ERROR");

    // 服务层写入（等价于内部来源）保留 __proto__ 自有键，REST 读取须原样返回。
    const created = await testCases.createCase(
      { projectId: project.id, apiId: api.id, apiVersionId: version.id },
      {
        name: "正常创建订单",
        request: {
          method: "POST",
          path: "/order/create",
          headers: JSON.parse('{"__proto__":"req-proto","X-Trace":"req"}'),
          query: JSON.parse('{"__proto__":"q-proto"}'),
          body: JSON.parse('{"__proto__":{"polluted":true},"ok":1}'),
        },
        expectedResponse: {
          statusCode: 200,
          headers: JSON.parse('{"__proto__":"resp-proto","X-Trace":"resp"}'),
          body: JSON.parse('{"__proto__":{"polluted":true},"ok":true}'),
        },
        provenance: { source: "manual", createdBy: "alice" },
      },
    );

    const detailResponse = await invoke(app, "GET", `${casesUrl}/${created.id}`);
    assert.equal(detailResponse.statusCode, 200, detailResponse.body);
    const detail = detailResponse.json() as CaseDetail;

    assert.ok(Object.hasOwn(detail.request.headers!, "__proto__"));
    assert.equal(detail.request.headers!["__proto__"], "req-proto");
    assert.ok(Object.hasOwn(detail.request.query!, "__proto__"));
    assert.equal(detail.request.query!["__proto__"], "q-proto");
    assert.ok(Object.hasOwn(detail.request.body as object, "__proto__"));
    assert.ok(Object.hasOwn(detail.expectedResponse.headers!, "__proto__"));
    assert.equal(detail.expectedResponse.headers!["__proto__"], "resp-proto");
    assert.ok(Object.hasOwn(detail.expectedResponse.body as object, "__proto__"));
    assert.equal(Object.getPrototypeOf(detail.expectedResponse.headers), Object.prototype);

    // 响应 JSON 解析后不得污染全局原型。
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
    assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
  } finally {
    await app.close();
  }
});
