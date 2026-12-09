import assert from "node:assert/strict";
import test from "node:test";

import type { FastifyInstance } from "fastify";

import {
  ApiManagementService,
  TestCaseService,
  systemIdGenerator,
  type StandardTestCaseExportItem,
  type StandardTestSetExport,
} from "../src/app/index.js";
import type { Api, ApiVersion, Project, TestCase, TestCaseVersion } from "../src/domain/index.js";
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
  exportUrl: string;
}

async function seed(app: FastifyInstance, projectName = "导出项目"): Promise<Seed> {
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

  const casesUrl = `/api/v1/projects/${project.id}/apis/${api.id}/versions/${version.id}/cases`;
  return { project, api, version, casesUrl, exportUrl: `${casesUrl}/export` };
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
    expectedResponse: { statusCode: 200, body: { status: "CREATED" } },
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

async function post(app: FastifyInstance, url: string, payload?: Record<string, unknown>) {
  return app.inject({ method: "POST", url, ...(payload === undefined ? {} : { payload }) });
}

async function adopt(app: FastifyInstance, seedValue: Seed, caseId: string): Promise<void> {
  const review = await post(app, `${seedValue.casesUrl}/${caseId}/submit-for-review`);
  assert.equal(review.statusCode, 200, review.body);
  const accepted = await post(app, `${seedValue.casesUrl}/${caseId}/accept`);
  assert.equal(accepted.statusCode, 200, accepted.body);
}

async function exportSet(app: FastifyInstance, seedValue: Seed) {
  return app.inject({ method: "GET", url: seedValue.exportUrl });
}

function errorOf(response: { json: () => unknown }): ApiErrorBody["error"] {
  return (response.json() as ApiErrorBody).error;
}

function byCaseId(items: StandardTestCaseExportItem[]): string[] {
  return items.map((item) => item.caseId);
}

test("标准集导出：正常导出已采纳用例，含冻结版本字段且无导出时间", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const first = await createCase(app, seedValue, { name: "用例一" });
    const second = await createCase(app, seedValue, { name: "用例二", priority: "P1" });
    await adopt(app, seedValue, first.id);
    await adopt(app, seedValue, second.id);

    const response = await exportSet(app, seedValue);
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["content-type"] ?? "", /^application\/json\b/);
    const body = response.json() as StandardTestSetExport;

    assert.equal(body.formatVersion, "1.0");
    assert.deepEqual(body.scope, {
      projectId: seedValue.project.id,
      apiId: seedValue.api.id,
      apiVersionId: seedValue.version.id,
    });
    assert.equal(Object.hasOwn(body, "exportedAt"), false);
    assert.equal(Object.hasOwn(body, "generatedAt"), false);

    const expected = [first, second].sort((left, right) =>
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
    );
    assert.deepEqual(byCaseId(body.cases), expected.map((testCase) => testCase.id));

    for (const [index, testCase] of expected.entries()) {
      const item = body.cases[index]!;
      assert.equal(item.caseId, testCase.id);
      assert.equal(item.caseVersionId, testCase.currentVersion.id);
      assert.equal(item.versionNo, 1);
      assert.equal(item.contentHash, testCase.currentVersion.contentHash);
      assert.match(item.contentHash, /^[0-9a-f]{64}$/);
      assert.deepEqual(item.content, testCase.currentVersion.content);
      assert.equal(Object.hasOwn(item, "status"), false);
    }
  } finally {
    await app.close();
  }
});

test("标准集导出：混合状态仅保留 ADOPTED，其余状态不进入标准集", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);

    const adopted = await createCase(app, seedValue, { name: "已采纳" });
    await adopt(app, seedValue, adopted.id);

    const draft = await createCase(app, seedValue, { name: "草稿" });

    const pending = await createCase(app, seedValue, { name: "待评审" });
    const review = await post(app, `${seedValue.casesUrl}/${pending.id}/submit-for-review`);
    assert.equal(review.statusCode, 200, review.body);
    assert.equal((review.json() as CaseDetail).status, "PENDING_REVIEW");

    const deprecated = await createCase(app, seedValue, { name: "已废弃" });
    await adopt(app, seedValue, deprecated.id);
    const deprecatedResponse = await post(
      app,
      `${seedValue.casesUrl}/${deprecated.id}/deprecate`,
      { reason: "接口下线" },
    );
    assert.equal(deprecatedResponse.statusCode, 200, deprecatedResponse.body);
    assert.equal((deprecatedResponse.json() as CaseDetail).status, "DEPRECATED");

    // 既有列表路由不受导出影响，仍返回全部 4 条。
    const list = await app.inject({ method: "GET", url: seedValue.casesUrl });
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { items: TestCase[] }).items.length, 4);

    const response = await exportSet(app, seedValue);
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as StandardTestSetExport;
    assert.deepEqual(
      byCaseId(body.cases),
      [adopted.id],
      `draft=${draft.id} pending=${pending.id} deprecated=${deprecated.id}`,
    );
  } finally {
    await app.close();
  }
});

test("标准集导出：无采纳用例时返回空列表，不包含同接口其他版本的用例", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const scope = {
      projectId: seedValue.project.id,
      apiId: seedValue.api.id,
      apiVersionId: seedValue.version.id,
    };
    const expected = { formatVersion: "1.0", scope, cases: [] };

    const empty = await exportSet(app, seedValue);
    assert.equal(empty.statusCode, 200, empty.body);
    assert.deepEqual(empty.json(), expected);

    const versionsUrl = `/api/v1/projects/${scope.projectId}/apis/${scope.apiId}/versions`;
    const siblingResponse = await post(app, versionsUrl, { versionLabel: "v2", versionSource: "MANUAL" });
    assert.equal(siblingResponse.statusCode, 201, siblingResponse.body);
    const siblingVersion = siblingResponse.json() as ApiVersion;
    const casesUrl = `${versionsUrl}/${siblingVersion.id}/cases`;
    const sibling = { ...seedValue, version: siblingVersion, casesUrl, exportUrl: `${casesUrl}/export` };
    const siblingCase = await createCase(app, sibling);
    await adopt(app, sibling, siblingCase.id);

    await createCase(app, seedValue);
    const stillEmpty = await exportSet(app, seedValue);
    assert.equal(stillEmpty.statusCode, 200, stillEmpty.body);
    assert.deepEqual(stillEmpty.json(), expected);

    const siblingExport = await exportSet(app, sibling);
    assert.equal(siblingExport.statusCode, 200, siblingExport.body);
    assert.deepEqual(byCaseId((siblingExport.json() as StandardTestSetExport).cases), [siblingCase.id]);
  } finally {
    await app.close();
  }
});

test("标准集导出：作用域归属错误沿用现有错误契约", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);

    const missingProject = await app.inject({
      method: "GET",
      url: `/api/v1/projects/proj_missing/apis/${seedValue.api.id}/versions/${seedValue.version.id}/cases/export`,
    });
    assert.equal(missingProject.statusCode, 404);
    assert.equal(errorOf(missingProject).code, "PROJECT_NOT_FOUND");

    const missingApi = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${seedValue.project.id}/apis/api_missing/versions/${seedValue.version.id}/cases/export`,
    });
    assert.equal(missingApi.statusCode, 404);
    assert.equal(errorOf(missingApi).code, "API_NOT_FOUND");
    assert.equal(errorOf(missingApi).numericCode, 40401);

    const missingVersion = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/ver_missing/cases/export`,
    });
    assert.equal(missingVersion.statusCode, 404);
    assert.equal(errorOf(missingVersion).code, "API_VERSION_NOT_FOUND");
    assert.equal(errorOf(missingVersion).numericCode, 40404);

    // 跨项目 Api：api 存在但不属于该项目。
    const otherSeed = await seed(app, "另一个项目");
    const crossProjectApi = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${seedValue.project.id}/apis/${otherSeed.api.id}/versions/${otherSeed.version.id}/cases/export`,
    });
    assert.equal(crossProjectApi.statusCode, 404);
    assert.equal(errorOf(crossProjectApi).code, "API_NOT_FOUND");

    // 跨 Api 版本：版本不属于请求作用域中的 api。
    const otherApiVersion = await app.inject({
      method: "GET",
      url: `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${otherSeed.version.id}/cases/export`,
    });
    assert.equal(otherApiVersion.statusCode, 404);
    assert.equal(errorOf(otherApiVersion).code, "API_VERSION_NOT_FOUND");
    assert.equal(errorOf(otherApiVersion).numericCode, 40404);
  } finally {
    await app.close();
  }
});

test("标准集导出：修改已采纳用例后版本钉住，历史版本不丢", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const created = await createCase(app, seedValue, { name: "版本前" });
    await adopt(app, seedValue, created.id);

    const before = await exportSet(app, seedValue);
    assert.equal(before.statusCode, 200, before.body);
    const beforeItem = (before.json() as StandardTestSetExport).cases[0]!;
    assert.equal(beforeItem.caseId, created.id);
    assert.equal(beforeItem.caseVersionId, created.currentVersion.id);
    assert.equal(beforeItem.versionNo, 1);
    assert.equal(beforeItem.content.name, "版本前");

    const patched = await app.inject({
      method: "PATCH",
      url: `${seedValue.casesUrl}/${created.id}`,
      payload: { name: "版本后", changeReason: "标准集修订" },
    });
    assert.equal(patched.statusCode, 200, patched.body);
    const patchedBody = patched.json() as CaseDetail;
    assert.equal(patchedBody.status, "ADOPTED");
    assert.equal(patchedBody.currentVersion.versionNo, 2);

    const after = await exportSet(app, seedValue);
    assert.equal(after.statusCode, 200, after.body);
    const afterItem = (after.json() as StandardTestSetExport).cases[0]!;
    assert.equal(afterItem.caseId, created.id);
    assert.equal(afterItem.caseVersionId, patchedBody.currentVersion.id);
    assert.equal(afterItem.versionNo, 2);
    assert.notEqual(afterItem.caseVersionId, beforeItem.caseVersionId);
    assert.notEqual(afterItem.contentHash, beforeItem.contentHash);
    assert.equal(afterItem.contentHash, patchedBody.currentVersion.contentHash);
    assert.deepEqual(afterItem.content, patchedBody.currentVersion.content);
    assert.equal(afterItem.content.name, "版本后");

    // 历史版本仍完整保留，导出的旧版本内容依旧可读取。
    const versionsResponse = await app.inject({
      method: "GET",
      url: `${seedValue.casesUrl}/${created.id}/versions`,
    });
    assert.equal(versionsResponse.statusCode, 200);
    const versions = (versionsResponse.json() as { items: TestCaseVersion[] }).items;
    assert.deepEqual(versions.map((version) => version.id), [beforeItem.caseVersionId, afterItem.caseVersionId]);
    assert.deepEqual(versions[0]?.content, beforeItem.content);
    assert.equal(versions[0]?.contentHash, beforeItem.contentHash);
    assert.deepEqual(versions[1]?.content, afterItem.content);
  } finally {
    await app.close();
  }
});

test("标准集导出：按 caseId 码元排序，不依赖创建顺序，重复读取一致", async () => {
  const repositories = createMemoryRepositories();
  const ids = ["case_z", "case_a", "case_Z"];
  const remainingIds = ids.values();
  const testCase = new TestCaseService({
    ...repositories,
    ids: {
      next(prefix) {
        if (prefix !== "case") return systemIdGenerator.next(prefix);
        const id = remainingIds.next().value;
        assert.ok(id, "unexpected case ID request");
        return id;
      },
    },
  });
  const app = buildServer({ deps: { apiManagement: new ApiManagementService(repositories), testCase } });
  try {
    const seedValue = await seed(app);
    for (const [index, id] of ids.entries()) {
      const created = await createCase(app, seedValue, { name: `批量用例 ${index}` });
      assert.equal(created.id, id);
      await adopt(app, seedValue, id);
    }

    const first = await exportSet(app, seedValue);
    const second = await exportSet(app, seedValue);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(first.body, second.body);
    assert.deepEqual(byCaseId((first.json() as StandardTestSetExport).cases), ["case_Z", "case_a", "case_z"]);
  } finally {
    await app.close();
  }
});

test("标准集导出：只读取冻结版本，拒绝缺失或属于其他用例的版本引用", async () => {
  const repositories = createMemoryRepositories();
  const app = buildServer({
    deps: {
      apiManagement: new ApiManagementService(repositories),
      testCase: new TestCaseService(repositories),
    },
  });
  try {
    const seedValue = await seed(app);
    const adopted = await createCase(app, seedValue, { name: "冻结内容" });
    await adopt(app, seedValue, adopted.id);
    const other = await createCase(app, seedValue, { name: "其他用例内容" });

    // 模拟投影与快照不一致，确保导出不会改写投影或从投影构造内容。
    const testCase = await repositories.testCases.findById(adopted.id);
    assert.ok(testCase);
    const projection = { ...testCase, name: "投影内容" };
    await repositories.testCases.update(projection);
    const response = await exportSet(app, seedValue);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual((response.json() as StandardTestSetExport).cases[0]?.content, adopted.currentVersion.content);
    assert.deepEqual(await repositories.testCases.findById(adopted.id), projection);

    for (const currentVersionId of ["casever_missing", other.currentVersion.id]) {
      await repositories.testCases.update({ ...projection, currentVersionId });
      const broken = await exportSet(app, seedValue);
      assert.equal(broken.statusCode, 500, broken.body);
      assert.equal(errorOf(broken).code, "INTERNAL_ERROR");
      assert.equal(errorOf(broken).numericCode, 50001);
    }
  } finally {
    await app.close();
  }
});

test("标准集导出：归档项目与 RETIRED 版本沿用只读语义可导出", async () => {
  const archivedApp = buildServer();
  try {
    const seedValue = await seed(archivedApp);
    const created = await createCase(archivedApp, seedValue, { name: "归档前采纳" });
    await adopt(archivedApp, seedValue, created.id);

    const archived = await post(archivedApp, `/api/v1/projects/${seedValue.project.id}/archive`);
    assert.equal(archived.statusCode, 200, archived.body);

    const response = await exportSet(archivedApp, seedValue);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(byCaseId((response.json() as StandardTestSetExport).cases), [created.id]);
  } finally {
    await archivedApp.close();
  }

  const retiredApp = buildServer();
  try {
    const seedValue = await seed(retiredApp);
    const created = await createCase(retiredApp, seedValue, { name: "下线前采纳" });
    await adopt(retiredApp, seedValue, created.id);

    const transitionsUrl = `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${seedValue.version.id}/transitions`;
    for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"] as const) {
      const transition = await post(retiredApp, transitionsUrl, { to });
      assert.equal(transition.statusCode, 200, transition.body);
    }

    const response = await exportSet(retiredApp, seedValue);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(byCaseId((response.json() as StandardTestSetExport).cases), [created.id]);
  } finally {
    await retiredApp.close();
  }
});

test("标准集导出：静态 export 段优先于 :caseId，既有用例路由不回归", async () => {
  const repositories = createMemoryRepositories();
  const apiManagement = new ApiManagementService(repositories);
  // 强制生成 id 为 "export" 的用例，验证保留路径段的匹配优先级。
  const testCases = new TestCaseService({
    ...repositories,
    ids: {
      next: (prefix: string) => (prefix === "case" ? "export" : `${prefix}_seeded`),
    },
  });
  const app = buildServer({ deps: { apiManagement, testCase: testCases } });
  try {
    const project = await apiManagement.createProject({ name: "保留段项目" });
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
    const scope = { projectId: project.id, apiId: api.id, apiVersionId: version.id };
    const casesUrl = `/api/v1/projects/${project.id}/apis/${api.id}/versions/${version.id}/cases`;

    const created = await testCases.createCase(scope, {
      name: "id 为 export 的用例",
      request: { method: "POST", path: "/order/create" },
      expectedResponse: { statusCode: 200 },
      provenance: { source: "manual", createdBy: "alice" },
    });
    assert.equal(created.id, "export");
    await adopt(app, { project, api, version, casesUrl, exportUrl: `${casesUrl}/export` }, created.id);

    // GET /cases/export 命中静态导出路由，而不是 id 为 export 的用例详情。
    const exported = await app.inject({ method: "GET", url: `${casesUrl}/export` });
    assert.equal(exported.statusCode, 200, exported.body);
    const body = exported.json() as StandardTestSetExport;
    assert.equal(body.formatVersion, "1.0");
    assert.deepEqual(byCaseId(body.cases), ["export"]);

    // 普通用例详情路由仍按 :caseId 匹配；不存在时返回既有 CASE_NOT_FOUND。
    const missing = await app.inject({ method: "GET", url: `${casesUrl}/case_missing` });
    assert.equal(missing.statusCode, 404);
    assert.equal(errorOf(missing).code, "CASE_NOT_FOUND");
    assert.equal(errorOf(missing).numericCode, 40403);
  } finally {
    await app.close();
  }
});
