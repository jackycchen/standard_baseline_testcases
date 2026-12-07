import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiManagementService,
  AppError,
  TestCaseService,
  type TestCaseScope,
} from "../src/app/index.js";
import type { Api, ApiVersion, CreateTestCaseInput, Project } from "../src/domain/index.js";
import { DomainValidationError } from "../src/domain/index.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

interface Harness {
  apiManagement: ApiManagementService;
  testCases: TestCaseService;
}

interface Seeded {
  project: Project;
  api: Api;
  version: ApiVersion;
  scope: TestCaseScope;
}

function createHarness(): Harness {
  const repositories = createMemoryRepositories(() => TIMESTAMP);
  let counter = 0;
  const clock = { now: () => TIMESTAMP };
  const ids = { next: (prefix: string) => `${prefix}_${++counter}` };

  return {
    apiManagement: new ApiManagementService({ ...repositories, clock, ids }),
    testCases: new TestCaseService({ ...repositories, clock, ids }),
  };
}

async function seed(
  harness: Harness,
  overrides: { projectName?: string; service?: string; pathPattern?: string } = {},
): Promise<Seeded> {
  const project = await harness.apiManagement.createProject({
    name: overrides.projectName ?? "演示项目",
  });
  const api = await harness.apiManagement.createApi(project.id, {
    name: "创建订单",
    service: overrides.service ?? "order-service",
    method: "POST",
    pathPattern: overrides.pathPattern ?? "/order/create",
  });
  const version = await harness.apiManagement.createVersion(project.id, api.id, {
    versionLabel: "v1",
    versionSource: "MANUAL",
  });

  return {
    project,
    api,
    version,
    scope: { projectId: project.id, apiId: api.id, apiVersionId: version.id },
  };
}

function validInput(overrides: Partial<CreateTestCaseInput> = {}): CreateTestCaseInput {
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

function expectAppError(code: string) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  };
}

async function adopt(harness: Harness, scope: TestCaseScope, caseId: string): Promise<void> {
  await harness.testCases.submitForReview(scope, caseId);
  await harness.testCases.accept(scope, caseId);
}

test("TestCase 服务：创建草稿、读取详情与列表", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);

  const created = await harness.testCases.createCase(scope, validInput());

  assert.equal(created.status, "DRAFT");
  assert.equal(created.apiVersionId, scope.apiVersionId);
  assert.equal(created.currentVersion.versionNo, 1);
  assert.equal(created.currentVersion.caseId, created.id);
  assert.equal(created.currentVersion.content.name, "正常创建订单");
  assert.match(created.currentVersion.contentHash, /^[0-9a-f]{64}$/);
  assert.equal(created.currentVersion.frozenAt, TIMESTAMP);
  assert.equal(created.provenance.source, "manual");
  assert.equal(created.provenance.createdBy, "alice");

  const detail = await harness.testCases.getCase(scope, created.id);
  assert.deepEqual(detail.currentVersion, created.currentVersion);

  assert.equal((await harness.testCases.listCases(scope)).length, 1);
  assert.equal((await harness.testCases.listCases(scope, { status: "DRAFT" })).length, 1);
  assert.equal((await harness.testCases.listCases(scope, { status: "ADOPTED" })).length, 0);
  assert.equal((await harness.testCases.listVersions(scope, created.id)).length, 1);
});

test("TestCase 服务：apiVersionId 必须指向同一 Api 下存在的版本", async () => {
  const harness = createHarness();
  const first = await seed(harness);
  const second = await seed(harness, {
    projectName: "另一个项目",
    service: "payment-service",
    pathPattern: "/pay",
  });

  await assert.rejects(
    () =>
      harness.testCases.createCase(
        { ...first.scope, apiVersionId: "ver_missing" },
        validInput(),
      ),
    expectAppError("API_VERSION_NOT_FOUND"),
  );

  // 版本存在，但不属于 URL 中的 Api。
  await assert.rejects(
    () =>
      harness.testCases.createCase(
        { ...first.scope, apiVersionId: second.version.id },
        validInput(),
      ),
    expectAppError("API_VERSION_NOT_FOUND"),
  );

  await assert.rejects(
    () => harness.testCases.listCases({ ...first.scope, projectId: "prj_missing" }),
    expectAppError("PROJECT_NOT_FOUND"),
  );
  await assert.rejects(
    () => harness.testCases.listCases({ ...first.scope, apiId: "api_missing" }),
    expectAppError("API_NOT_FOUND"),
  );
});

test("TestCase 服务：跨 apiVersion 访问返回 CASE_NOT_FOUND", async () => {
  const harness = createHarness();
  const { project, api, version, scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  const otherVersion = await harness.apiManagement.createVersion(project.id, api.id, {
    versionLabel: "v2",
    versionSource: "MANUAL",
  });

  await assert.rejects(
    () =>
      harness.testCases.getCase(
        { projectId: project.id, apiId: api.id, apiVersionId: otherVersion.id },
        created.id,
      ),
    expectAppError("CASE_NOT_FOUND"),
  );

  // 原作用域仍可访问。
  assert.equal((await harness.testCases.getCase(scope, created.id)).id, created.id);
  assert.equal(version.id, scope.apiVersionId);
});

test("TestCase 服务：归档项目拒绝写操作，读操作仍可用", async () => {
  const harness = createHarness();
  const { project, scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  await harness.apiManagement.archiveProject(project.id);

  await assert.rejects(
    () => harness.testCases.createCase(scope, validInput({ name: "新用例" })),
    expectAppError("PROJECT_ARCHIVED"),
  );
  await assert.rejects(
    () => harness.testCases.updateCase(scope, created.id, { name: "改名" }),
    expectAppError("PROJECT_ARCHIVED"),
  );
  assert.equal((await harness.testCases.listCases(scope)).length, 1);
  assert.equal((await harness.testCases.getCase(scope, created.id)).id, created.id);
});

test("TestCase 服务：provenance 必填且 createdBy 非空", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);

  await assert.rejects(
    () =>
      harness.testCases.createCase(
        scope,
        validInput({ provenance: undefined as never }),
      ),
    DomainValidationError,
  );
  await assert.rejects(
    () =>
      harness.testCases.createCase(
        scope,
        validInput({ provenance: { source: "manual", createdBy: "  " } }),
      ),
    DomainValidationError,
  );

  const agentCase = await harness.testCases.createCase(
    scope,
    validInput({
      provenance: {
        source: "agent",
        createdBy: "t09-agent",
        agentId: "case-writer",
        model: "claude",
        confidence: 0.8,
      },
    }),
  );
  assert.equal(agentCase.provenance.source, "agent");
  assert.equal(agentCase.provenance.agentId, "case-writer");
});

test("TestCase 服务：草稿可编辑，每次修改追加不可变版本", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  const updated = await harness.testCases.updateCase(scope, created.id, {
    name: "正常创建订单（改）",
    changeReason: "补充名称",
  });

  assert.equal(updated.status, "DRAFT");
  assert.equal(updated.name, "正常创建订单（改）");
  assert.equal(updated.currentVersion.versionNo, 2);
  assert.equal(updated.currentVersion.changeReason, "补充名称");
  assert.notEqual(updated.currentVersion.contentHash, created.currentVersion.contentHash);

  const versions = await harness.testCases.listVersions(scope, created.id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0]?.versionNo, 1);
  assert.equal(versions[0]?.content.name, "正常创建订单");
  assert.notEqual(versions[0]?.contentHash, versions[1]?.contentHash);

  // 历史版本对外只读：修改返回值不会影响仓储中的快照。
  const v1 = versions[0]!;
  v1.content.name = "被篡改";
  const reread = await harness.testCases.listVersions(scope, created.id);
  assert.equal(reread[0]?.content.name, "正常创建订单");
});

test("TestCase 服务：待评审锁定，非法迁移返回 INVALID_CASE_TRANSITION", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);

  const draft = await harness.testCases.createCase(scope, validInput());
  await assert.rejects(
    () => harness.testCases.accept(scope, draft.id),
    expectAppError("INVALID_CASE_TRANSITION"),
  );

  const pending = await harness.testCases.submitForReview(scope, draft.id);
  assert.equal(pending.status, "PENDING_REVIEW");

  await assert.rejects(
    () => harness.testCases.updateCase(scope, draft.id, { name: "评审中改名" }),
    expectAppError("CASE_NOT_EDITABLE"),
  );
  await assert.rejects(
    () => harness.testCases.submitForReview(scope, draft.id),
    expectAppError("INVALID_CASE_TRANSITION"),
  );

  const adopted = await harness.testCases.accept(scope, draft.id);
  assert.equal(adopted.status, "ADOPTED");
  await assert.rejects(
    () => harness.testCases.accept(scope, draft.id),
    expectAppError("INVALID_CASE_TRANSITION"),
  );
});

test("TestCase 服务：已采纳用例的修改生成新版本且历史不被覆盖", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());
  await adopt(harness, scope, created.id);

  const updated = await harness.testCases.updateCase(scope, created.id, {
    name: "正常创建订单 v2",
    expectedResponse: { statusCode: 201, body: { status: "CREATED" } },
    changeReason: "接口返回码调整",
  });

  assert.equal(updated.status, "ADOPTED", "修改已采纳用例不应回退状态");
  assert.equal(updated.currentVersion.versionNo, 2);
  assert.equal(updated.currentVersion.content.name, "正常创建订单 v2");
  assert.equal(updated.currentVersion.content.expectedResponse.statusCode, 201);

  const versions = await harness.testCases.listVersions(scope, created.id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0]?.content.name, "正常创建订单");
  assert.equal(versions[0]?.content.expectedResponse.statusCode, 200);
  assert.equal(versions[0]?.contentHash, created.currentVersion.contentHash);
  assert.equal(versions[1]?.contentHash, updated.currentVersion.contentHash);
});

test("TestCase 服务：废弃必须填写原因，废弃后不可编辑且为终态", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());
  await adopt(harness, scope, created.id);

  await assert.rejects(
    () => harness.testCases.deprecate(scope, created.id, undefined),
    expectAppError("CASE_DEPRECATION_REASON_REQUIRED"),
  );
  await assert.rejects(
    () => harness.testCases.deprecate(scope, created.id, "   "),
    expectAppError("CASE_DEPRECATION_REASON_REQUIRED"),
  );
  assert.equal((await harness.testCases.getCase(scope, created.id)).status, "ADOPTED");

  const deprecated = await harness.testCases.deprecate(scope, created.id, "  接口下线  ");
  assert.equal(deprecated.status, "DEPRECATED");
  assert.equal(deprecated.deprecationReason, "接口下线");
  assert.equal(deprecated.deprecatedAt, TIMESTAMP);

  await assert.rejects(
    () => harness.testCases.updateCase(scope, created.id, { name: "废弃后改名" }),
    expectAppError("CASE_NOT_EDITABLE"),
  );
  await assert.rejects(
    () => harness.testCases.deprecate(scope, created.id, "再次废弃"),
    expectAppError("INVALID_CASE_TRANSITION"),
  );

  // 草稿不能直接废弃（必须经过评审与采纳）。
  const draft = await harness.testCases.createCase(scope, validInput({ name: "草稿用例" }));
  await assert.rejects(
    () => harness.testCases.deprecate(scope, draft.id, "直接废弃"),
    expectAppError("INVALID_CASE_TRANSITION"),
  );
});
