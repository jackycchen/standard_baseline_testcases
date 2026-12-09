import assert from "node:assert/strict";
import test from "node:test";

import type { FastifyInstance } from "fastify";

import type { Api, ApiVersion, Baseline, Project, TestCase } from "../src/domain/index.js";
import { buildServer, type ApiErrorBody } from "../src/server.js";

interface Seed {
  project: Project;
  api: Api;
  version: ApiVersion;
  baselinesUrl: string;
  casesUrl: string;
}

interface CaseDetail extends TestCase {
  currentVersion: { id: string; versionNo: number; content: { name: string } };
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

  const versionUrl = `/api/v1/projects/${project.id}/apis/${api.id}/versions/${version.id}`;
  return {
    project,
    api,
    version,
    casesUrl: `${versionUrl}/cases`,
    baselinesUrl: `${versionUrl}/baselines`,
  };
}

function casePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "正常创建订单",
    request: { method: "POST", path: "/order/create" },
    expectedResponse: { statusCode: 200 },
    provenance: { source: "manual", createdBy: "alice" },
    ...overrides,
  };
}

function errorOf(response: { json: () => unknown }): ApiErrorBody["error"] {
  return (response.json() as ApiErrorBody).error;
}

async function invoke(
  app: FastifyInstance,
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  payload?: Record<string, unknown>,
) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
}

async function createCase(
  app: FastifyInstance,
  seedValue: Seed,
  overrides: Record<string, unknown> = {},
): Promise<CaseDetail> {
  const response = await invoke(app, "POST", seedValue.casesUrl, casePayload(overrides));
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as CaseDetail;
}

async function createAdoptedCase(
  app: FastifyInstance,
  seedValue: Seed,
  name = "正常创建订单",
): Promise<CaseDetail> {
  const created = await createCase(app, seedValue, { name });
  const review = await invoke(
    app,
    "POST",
    `${seedValue.casesUrl}/${created.id}/submit-for-review`,
  );
  assert.equal(review.statusCode, 200, review.body);
  const accepted = await invoke(app, "POST", `${seedValue.casesUrl}/${created.id}/accept`);
  assert.equal(accepted.statusCode, 200, accepted.body);
  return accepted.json() as CaseDetail;
}

function publishPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "首版基线",
    note: "初始基线",
    publishedBy: "alice",
    ...overrides,
  };
}

test("基线 REST：发布、列表、详情与设置当前生效基线", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const adopted = await createAdoptedCase(app, seedValue, "已采纳用例");
    await createCase(app, seedValue, { name: "草稿用例" });

    const published = await invoke(app, "POST", seedValue.baselinesUrl, publishPayload());
    assert.equal(published.statusCode, 201, published.body);
    const first = published.json() as Baseline;

    assert.equal(first.versionNo, 1);
    assert.equal(first.apiVersionId, seedValue.version.id);
    assert.equal(first.note, "初始基线");
    assert.equal(first.publishedBy, "alice");
    assert.equal(first.publishedAt.length > 0, true);
    assert.equal(first.status, "ACTIVE");
    assert.equal(first.isCurrent, false);
    assert.equal(first.itemCount, 1);
    assert.equal(first.items[0]?.caseId, adopted.id);
    assert.equal(first.items[0]?.content.name, "已采纳用例");
    assert.match(first.contentHash, /^[0-9a-f]{64}$/);

    const list = await invoke(app, "GET", seedValue.baselinesUrl);
    assert.equal(list.statusCode, 200);
    const listBody = list.json() as { items: Baseline[] };
    assert.deepEqual(
      listBody.items.map((baseline) => baseline.versionNo),
      [1],
    );

    const detail = await invoke(
      app,
      "GET",
      `${seedValue.baselinesUrl}/${first.baselineId}`,
    );
    assert.equal(detail.statusCode, 200);
    assert.deepEqual(detail.json(), first);

    const secondResponse = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ name: "第二版基线", note: "第二次发布" }),
    );
    assert.equal(secondResponse.statusCode, 201, secondResponse.body);
    const second = secondResponse.json() as Baseline;
    assert.equal(second.versionNo, 2);

    const setCurrent = await invoke(
      app,
      "PUT",
      `${seedValue.baselinesUrl}/${first.baselineId}/current`,
    );
    assert.equal(setCurrent.statusCode, 200, setCurrent.body);
    assert.equal((setCurrent.json() as Baseline).isCurrent, true);

    const afterSwitch = await invoke(
      app,
      "PUT",
      `${seedValue.baselinesUrl}/${second.baselineId}/current`,
    );
    assert.equal(afterSwitch.statusCode, 200, afterSwitch.body);
    assert.equal((afterSwitch.json() as Baseline).isCurrent, true);

    const listAfter = await invoke(app, "GET", seedValue.baselinesUrl);
    const items = (listAfter.json() as { items: Baseline[] }).items;
    assert.deepEqual(
      items.map((baseline) => [baseline.versionNo, baseline.isCurrent]),
      [
        [1, false],
        [2, true],
      ],
    );
    assert.equal(items.filter((baseline) => baseline.isCurrent).length, 1);
  } finally {
    await app.close();
  }
});

test("基线 REST：非 ADOPTED、空快照、note 缺失与不存在的基线返回稳定错误码", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const draft = await createCase(app, seedValue, { name: "草稿用例" });

    const notAdopted = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ caseIds: [draft.id] }),
    );
    assert.equal(notAdopted.statusCode, 409);
    assert.equal(errorOf(notAdopted).code, "BASELINE_CASE_NOT_ADOPTED");
    assert.equal(errorOf(notAdopted).numericCode, 40901);
    assert.deepEqual(errorOf(notAdopted).details?.caseIds, [draft.id]);

    // 默认快照只取 ADOPTED：仅草稿时为空。
    const empty = await invoke(app, "POST", seedValue.baselinesUrl, publishPayload());
    assert.equal(empty.statusCode, 400);
    assert.equal(errorOf(empty).code, "BASELINE_EMPTY");
    assert.equal(errorOf(empty).numericCode, 40001);
    assert.equal(errorOf(empty).path, seedValue.baselinesUrl);

    const missingNote = await invoke(app, "POST", seedValue.baselinesUrl, {
      publishedBy: "alice",
    });
    assert.equal(missingNote.statusCode, 400);
    assert.equal(errorOf(missingNote).code, "VALIDATION_ERROR");
    assert.equal(errorOf(missingNote).numericCode, 40001);

    const blankNote = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ note: "   " }),
    );
    assert.equal(blankNote.statusCode, 400);
    assert.equal(errorOf(blankNote).code, "BASELINE_NOTE_REQUIRED");
    assert.equal(errorOf(blankNote).numericCode, 40001);

    const missing = await invoke(
      app,
      "GET",
      `${seedValue.baselinesUrl}/baseline_missing`,
    );
    assert.equal(missing.statusCode, 404);
    assert.equal(errorOf(missing).code, "BASELINE_NOT_FOUND");
    assert.equal(errorOf(missing).numericCode, 40402);

    const setMissing = await invoke(
      app,
      "PUT",
      `${seedValue.baselinesUrl}/baseline_missing/current`,
    );
    assert.equal(setMissing.statusCode, 404);
    assert.equal(errorOf(setMissing).code, "BASELINE_NOT_FOUND");

    // 失败路径不得留下任何基线。
    const list = await invoke(app, "GET", seedValue.baselinesUrl);
    assert.deepEqual((list.json() as { items: Baseline[] }).items, []);
  } finally {
    await app.close();
  }
});

test("基线 REST：发布后的快照与元数据只读", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    const adopted = await createAdoptedCase(app, seedValue, "已采纳 v1");

    const published = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ note: "冻结" }),
    );
    assert.equal(published.statusCode, 201, published.body);
    const baseline = published.json() as Baseline;
    const frozenHash = baseline.contentHash;

    // 已采纳用例继续演进。
    const updated = await invoke(app, "PATCH", `${seedValue.casesUrl}/${adopted.id}`, {
      name: "已采纳 v2",
    });
    assert.equal(updated.statusCode, 200, updated.body);

    const detail = await invoke(
      app,
      "GET",
      `${seedValue.baselinesUrl}/${baseline.baselineId}`,
    );
    assert.equal(detail.statusCode, 200);
    const frozen = detail.json() as Baseline;
    assert.equal(frozen.items[0]?.content.name, "已采纳 v1");
    assert.equal(frozen.items[0]?.caseVersionNo, 1);
    assert.equal(frozen.contentHash, frozenHash);
    assert.equal(frozen.note, "冻结");
  } finally {
    await app.close();
  }
});

test("基线 REST：跨版本访问与 RETIRED 版本发布", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    await createAdoptedCase(app, seedValue);

    const published = await invoke(app, "POST", seedValue.baselinesUrl, publishPayload());
    assert.equal(published.statusCode, 201, published.body);
    const baseline = published.json() as Baseline;

    const v2Response = await invoke(
      app,
      "POST",
      `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions`,
      { versionLabel: "v2", versionSource: "MANUAL" },
    );
    assert.equal(v2Response.statusCode, 201, v2Response.body);
    const v2 = v2Response.json() as ApiVersion;
    const v2BaselinesUrl = `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${v2.id}/baselines`;

    const crossVersion = await invoke(
      app,
      "GET",
      `${v2BaselinesUrl}/${baseline.baselineId}`,
    );
    assert.equal(crossVersion.statusCode, 404);
    assert.equal(errorOf(crossVersion).code, "BASELINE_NOT_FOUND");

    // RETIRED 版本的标准集只读：发布返回 40405，列表仍可用。
    const transitionsUrl = `/api/v1/projects/${seedValue.project.id}/apis/${seedValue.api.id}/versions/${seedValue.version.id}/transitions`;
    for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"] as const) {
      const response = await invoke(app, "POST", transitionsUrl, { to });
      assert.equal(response.statusCode, 200, response.body);
    }

    const retired = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ note: "下线后发布" }),
    );
    assert.equal(retired.statusCode, 404);
    assert.equal(errorOf(retired).code, "VERSION_RETIRED");
    assert.equal(errorOf(retired).numericCode, 40405);

    const list = await invoke(app, "GET", seedValue.baselinesUrl);
    assert.equal(list.statusCode, 200);
    assert.equal((list.json() as { items: Baseline[] }).items.length, 1);
  } finally {
    await app.close();
  }
});

test("基线 REST：请求 Schema 拒绝非法参数", async () => {
  const app = buildServer();
  try {
    const seedValue = await seed(app);
    await createAdoptedCase(app, seedValue);

    const badCaseIds = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ caseIds: [{ not: "a string" }] }),
    );
    assert.equal(badCaseIds.statusCode, 400);
    assert.equal(errorOf(badCaseIds).code, "VALIDATION_ERROR");
    assert.equal(errorOf(badCaseIds).numericCode, 40001);

    const emptyNote = await invoke(
      app,
      "POST",
      seedValue.baselinesUrl,
      publishPayload({ note: "" }),
    );
    assert.equal(emptyNote.statusCode, 400);
    assert.equal(errorOf(emptyNote).code, "VALIDATION_ERROR");

    const missingPublishedBy = await invoke(app, "POST", seedValue.baselinesUrl, {
      note: "缺少发布人",
    });
    assert.equal(missingPublishedBy.statusCode, 400);
    assert.equal(errorOf(missingPublishedBy).code, "VALIDATION_ERROR");
  } finally {
    await app.close();
  }
});
