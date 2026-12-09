import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiManagementService,
  AppError,
  TestCaseService,
  type TestCaseScope,
} from "../src/app/index.js";
import type { Api, ApiVersion, CreateTestCaseInput, Project } from "../src/domain/index.js";
import { DomainValidationError, canonicalTestCaseContent } from "../src/domain/index.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

interface Harness {
  apiManagement: ApiManagementService;
  testCases: TestCaseService;
  repositories: ReturnType<typeof createMemoryRepositories>;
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
    repositories,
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

test("TestCase 服务：RETIRED 版本标准集只读，所有写路径返回 VERSION_RETIRED", async () => {
  const harness = createHarness();
  const { project, api, version, scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  // DRAFT → ACTIVE → DEPRECATED → RETIRED（PRD 7.3）。
  for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"] as const) {
    await harness.apiManagement.transitionVersion(project.id, api.id, version.id, to);
  }

  const expectRetired = (error: unknown): boolean => {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, "VERSION_RETIRED");
    assert.equal(error.numericCode, 40405);
    assert.equal(error.httpStatus, 404);
    return true;
  };

  await assert.rejects(
    () => harness.testCases.createCase(scope, validInput({ name: "下线后新建" })),
    expectRetired,
  );
  await assert.rejects(
    () => harness.testCases.updateCase(scope, created.id, { name: "下线后修改" }),
    expectRetired,
  );
  await assert.rejects(
    () => harness.testCases.submitForReview(scope, created.id),
    expectRetired,
  );
  await assert.rejects(() => harness.testCases.accept(scope, created.id), expectRetired);
  await assert.rejects(
    () => harness.testCases.deprecate(scope, created.id, "下线后废弃"),
    expectRetired,
  );

  // 只读路径不受影响：归档标准集仍可查询。
  const detail = await harness.testCases.getCase(scope, created.id);
  assert.equal(detail.status, "DRAFT");
  assert.equal((await harness.testCases.listCases(scope)).length, 1);
  assert.equal((await harness.testCases.listVersions(scope, created.id)).length, 1);
});

test("TestCase 服务：provenance 创建后只读，原样带回允许、改写被拒", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  const expectImmutable = (error: unknown): boolean => {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, "CASE_PROVENANCE_IMMUTABLE");
    assert.equal(error.numericCode, 40901);
    assert.equal(error.httpStatus, 409);
    return true;
  };

  // 键顺序不同但语义相同：允许原样带回。
  const unchanged = await harness.testCases.updateCase(scope, created.id, {
    name: "正常创建订单（改）",
    provenance: { createdBy: "alice", source: "manual" },
  });
  assert.equal(unchanged.currentVersion.versionNo, 2);
  assert.equal(unchanged.provenance.createdBy, "alice");

  // 改写 createdBy / source / clonedFrom 均被拒绝，且不追加版本。
  await assert.rejects(
    () =>
      harness.testCases.updateCase(scope, created.id, {
        name: "篡改审计",
        provenance: { source: "manual", createdBy: "mallory" },
      }),
    expectImmutable,
  );
  await assert.rejects(
    () =>
      harness.testCases.updateCase(scope, created.id, {
        provenance: { source: "agent", createdBy: "alice", agentId: "evil-agent" },
      }),
    expectImmutable,
  );

  const cloned = await harness.testCases.createCase(
    scope,
    validInput({
      name: "跨版本克隆",
      provenance: {
        source: "clone",
        createdBy: "alice",
        clonedFrom: { caseId: "case_source", versionId: "casever_source" },
      },
    }),
  );
  await assert.rejects(
    () =>
      harness.testCases.updateCase(scope, cloned.id, {
        name: "改写来源",
        provenance: {
          source: "clone",
          createdBy: "alice",
          clonedFrom: { caseId: "case_source", versionId: "casever_other" },
        },
      }),
    expectImmutable,
  );

  // 非法 provenance 仍按校验错误返回（先校验、后比较）。
  await assert.rejects(
    () =>
      harness.testCases.updateCase(scope, created.id, {
        provenance: { source: "agent", createdBy: "alice" },
      }),
    DomainValidationError,
  );

  const after = await harness.testCases.getCase(scope, created.id);
  assert.equal(after.provenance.createdBy, "alice");
  assert.equal(after.provenance.source, "manual");
  assert.equal(after.currentVersion.versionNo, 2);
  assert.equal((await harness.testCases.listVersions(scope, created.id)).length, 2);
  assert.equal(after.name, "正常创建订单（改）");
});

test("TestCase 服务：创建失败不留下孤儿 TestCaseVersion", async () => {
  const repositories = createMemoryRepositories(() => TIMESTAMP);
  let counter = 0;
  let duplicateCaseId: string | null = null;
  const clock = { now: () => TIMESTAMP };
  const ids = {
    next: (prefix: string) => {
      if (prefix === "case" && duplicateCaseId !== null) {
        return duplicateCaseId;
      }
      return `${prefix}_${++counter}`;
    },
  };
  const apiManagement = new ApiManagementService({ ...repositories, clock, ids });
  const testCases = new TestCaseService({ ...repositories, clock, ids });
  const harness: Harness = { apiManagement, testCases, repositories };
  const { scope } = await seed(harness);

  const first = await testCases.createCase(scope, validInput());
  duplicateCaseId = first.id;

  await assert.rejects(
    () => testCases.createCase(scope, validInput({ name: "重复用例 ID" })),
    /already exists/,
  );

  // 原子创建在用例查重失败时不应追加版本。
  const versions = await repositories.testCaseVersions.listByCase(first.id);
  assert.equal(versions.length, 1);
  assert.equal(versions[0]?.versionNo, 1);
  assert.equal((await testCases.listCases(scope)).length, 1);
});

test("TestCase 服务：并发更新不丢 currentVersionId，版本链保持完整", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const created = await harness.testCases.createCase(scope, validInput());

  const [left, right] = await Promise.all([
    harness.testCases.updateCase(scope, created.id, { name: "并发写入 A" }),
    harness.testCases.updateCase(scope, created.id, { name: "并发写入 B" }),
  ]);

  const detail = await harness.testCases.getCase(scope, created.id);
  const versions = await harness.testCases.listVersions(scope, created.id);

  // 两个写者都完成（CAS 冲突由服务层重试消化），版本链 1→2→3 连续。
  assert.deepEqual(
    versions.map((version) => version.versionNo),
    [1, 2, 3],
  );
  assert.deepEqual(
    [left.currentVersion.versionNo, right.currentVersion.versionNo].sort(),
    [2, 3],
  );

  // currentVersionId 必须指向链尾，且投影内容与链尾一致。
  const tail = versions.at(-1)!;
  assert.equal(detail.currentVersionId, tail.id);
  assert.equal(detail.currentVersion.id, tail.id);
  assert.equal(detail.name, tail.content.name);
  assert.equal(detail.currentVersion.contentHash, tail.contentHash);
});

test("TestCase 服务：__proto__ 键经内存仓储克隆后仍是自有可枚举键且无原型污染", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);

  // 用 JSON.parse 构造真实的自有 __proto__ 数据键（对象字面量会触发 setter）。
  const requestHeaders = JSON.parse('{"__proto__":"req-proto","X-Trace":"req"}');
  const query = JSON.parse('{"__proto__":"q-proto"}');
  const requestBody = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
  const responseHeaders = JSON.parse('{"__proto__":"resp-proto","X-Trace":"resp"}');
  const responseBody = JSON.parse('{"__proto__":{"polluted":true},"ok":true}');

  const created = await harness.testCases.createCase(
    scope,
    validInput({
      request: {
        method: "POST",
        path: "/order/create",
        headers: requestHeaders,
        query,
        body: requestBody,
      },
      expectedResponse: { statusCode: 200, headers: responseHeaders, body: responseBody },
    }),
  );

  // 创建返回值与再次读取都经过 structuredClone，键不得被静默丢弃。
  for (const detail of [created, await harness.testCases.getCase(scope, created.id)]) {
    assert.ok(Object.hasOwn(detail.request.headers!, "__proto__"));
    assert.equal(detail.request.headers!["__proto__"], "req-proto");
    assert.ok(Object.hasOwn(detail.request.query!, "__proto__"));
    assert.equal(detail.request.query!["__proto__"], "q-proto");
    assert.ok(Object.hasOwn(detail.request.body as object, "__proto__"));
    assert.ok(Object.hasOwn(detail.expectedResponse.headers!, "__proto__"));
    assert.equal(detail.expectedResponse.headers!["__proto__"], "resp-proto");
    assert.ok(Object.hasOwn(detail.expectedResponse.body as object, "__proto__"));
  }

  // structuredClone 返回普通对象，但自有 __proto__ 数据键不会触发原型 setter。
  assert.equal(Object.getPrototypeOf(created.expectedResponse.headers), Object.prototype);
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);

  // 版本快照的 canonical 内容同样保留该键。
  const [version] = await harness.testCases.listVersions(scope, created.id);
  assert.ok(version !== undefined);
  assert.ok(canonicalTestCaseContent(version.content).includes('"__proto__"'));
  assert.equal(Object.hasOwn(version.content.expectedResponse.headers!, "__proto__"), true);
});

test("TestCase 服务：CAS 重试耗尽返回稳定的 CASE_UPDATE_CONFLICT", async () => {
  const repositories = createMemoryRepositories(() => TIMESTAMP);
  let counter = 0;
  const clock = { now: () => TIMESTAMP };
  const ids = { next: (prefix: string) => `${prefix}_${++counter}` };
  const apiManagement = new ApiManagementService({ ...repositories, clock, ids });
  const testCases = new TestCaseService({ ...repositories, clock, ids });
  const { scope } = await seed({ apiManagement, testCases, repositories });

  const created = await testCases.createCase(scope, validInput());

  // 桩仓储始终报告版本冲突：服务层应有限重试后返回稳定错误，而不是死循环。
  let attempts = 0;
  repositories.testCases.appendVersionAndUpdate = async () => {
    attempts += 1;
    return {
      ok: false,
      reason: "VERSION_CONFLICT",
      currentVersionId: created.currentVersionId,
    };
  };

  await assert.rejects(
    () => testCases.updateCase(scope, created.id, { name: "永远冲突" }),
    (error: unknown): boolean => {
      assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
      assert.equal(error.code, "CASE_UPDATE_CONFLICT");
      assert.equal(error.numericCode, 40901);
      assert.equal(error.httpStatus, 409);
      return true;
    },
  );

  assert.equal(attempts, 3);
  // 冲突期间不得追加任何版本，版本链保持 1。
  const versions = await testCases.listVersions(scope, created.id);
  assert.deepEqual(
    versions.map((version) => version.versionNo),
    [1],
  );
});
