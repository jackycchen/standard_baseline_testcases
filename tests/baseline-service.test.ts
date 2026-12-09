import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiManagementService,
  AppError,
  BaselineService,
  ERROR_CATALOG,
  TestCaseService,
  type AppendBaselineResult,
  type BaselineScope,
} from "../src/app/index.js";
import type {
  Api,
  ApiVersion,
  CreateTestCaseInput,
  Project,
  TestCase,
  TestCaseVersion,
} from "../src/domain/index.js";
import { createMemoryRepositories } from "../src/storage/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

interface Harness {
  apiManagement: ApiManagementService;
  testCases: TestCaseService;
  baselines: BaselineService;
  repositories: ReturnType<typeof createMemoryRepositories>;
}

interface Seeded {
  project: Project;
  api: Api;
  version: ApiVersion;
  scope: BaselineScope;
}

interface CaseDetail extends TestCase {
  currentVersion: TestCaseVersion;
}

function createHarness(): Harness {
  const repositories = createMemoryRepositories(() => TIMESTAMP);
  let counter = 0;
  const clock = { now: () => TIMESTAMP };
  const ids = { next: (prefix: string) => `${prefix}_${++counter}` };

  return {
    apiManagement: new ApiManagementService({ ...repositories, clock, ids }),
    testCases: new TestCaseService({ ...repositories, clock, ids }),
    baselines: new BaselineService({ ...repositories, clock, ids }),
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
    request: { method: "POST", path: "/order/create" },
    expectedResponse: { statusCode: 200 },
    provenance: { source: "manual", createdBy: "alice" },
    ...overrides,
  };
}

async function createAdoptedCase(
  harness: Harness,
  scope: BaselineScope,
  name = "正常创建订单",
): Promise<CaseDetail> {
  const created = await harness.testCases.createCase(scope, validInput({ name }));
  await harness.testCases.submitForReview(scope, created.id);
  return (await harness.testCases.accept(scope, created.id)) as CaseDetail;
}

async function publish(
  harness: Harness,
  scope: BaselineScope,
  overrides: Partial<{
    name: string;
    note: string;
    publishedBy: string;
    caseIds: string[];
  }> = {},
) {
  return harness.baselines.publishBaseline(scope, {
    note: "首次发布",
    publishedBy: "alice",
    ...overrides,
  });
}

function expectAppError(code: string, numericCode?: number) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (numericCode !== undefined) {
      assert.equal(error.numericCode, numericCode);
    }
    return true;
  };
}

test("基线服务：只快照 ADOPTED 用例并记录发布人/时间/说明", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const adopted = await createAdoptedCase(harness, scope, "已采纳用例");
  const draft = await harness.testCases.createCase(scope, validInput({ name: "草稿用例" }));

  const baseline = await publish(harness, scope, {
    name: "首版基线",
    note: "初始基线",
    publishedBy: "alice",
  });

  assert.equal(baseline.versionNo, 1);
  assert.equal(baseline.apiVersionId, scope.apiVersionId);
  assert.equal(baseline.name, "首版基线");
  assert.equal(baseline.note, "初始基线");
  assert.equal(baseline.publishedBy, "alice");
  assert.equal(baseline.publishedAt, TIMESTAMP);
  assert.equal(baseline.status, "ACTIVE");
  assert.equal(baseline.isCurrent, false);
  assert.equal(baseline.itemCount, 1);
  assert.deepEqual(
    baseline.items.map((item) => item.caseId),
    [adopted.id],
  );
  assert.equal(baseline.items[0]?.caseVersionId, adopted.currentVersion.id);
  assert.equal(baseline.items[0]?.content.name, "已采纳用例");

  // 草稿不进入快照。
  assert.ok(!baseline.items.some((item) => item.caseId === draft.id));

  const list = await harness.baselines.listBaselines(scope);
  assert.equal(list.length, 1);
  assert.equal(list[0]?.baselineId, baseline.baselineId);

  const detail = await harness.baselines.getBaseline(scope, baseline.baselineId);
  assert.deepEqual(detail, baseline);
});

test("基线服务：非 ADOPTED 用例被拒绝，且不产生基线", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const draft = await harness.testCases.createCase(scope, validInput());

  await assert.rejects(
    () => publish(harness, scope, { caseIds: [draft.id] }),
    (error: unknown): boolean => {
      expectAppError("BASELINE_CASE_NOT_ADOPTED", 40901)(error);
      assert.equal((error as AppError).httpStatus, 409);
      assert.deepEqual((error as AppError).details?.caseIds, [draft.id]);
      return true;
    },
  );

  // 默认快照只取 ADOPTED：只有草稿时为空，返回 BASELINE_EMPTY。
  await assert.rejects(
    () => publish(harness, scope),
    (error: unknown): boolean => {
      expectAppError("BASELINE_EMPTY", 40001)(error);
      assert.equal((error as AppError).httpStatus, 400);
      return true;
    },
  );

  assert.deepEqual(await harness.baselines.listBaselines(scope), []);
});

test("基线服务：note 必填，缺失返回 400 校验错误", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  for (const note of ["", "   ", undefined as unknown as string]) {
    await assert.rejects(
      () => harness.baselines.publishBaseline(scope, { note, publishedBy: "alice" }),
      (error: unknown): boolean => {
        expectAppError("BASELINE_NOTE_REQUIRED", 40001)(error);
        assert.equal((error as AppError).httpStatus, 400);
        return true;
      },
    );
  }

  await assert.rejects(
    () => harness.baselines.publishBaseline(scope, { note: "ok", publishedBy: "  " }),
    expectAppError("VALIDATION_ERROR", 40001),
  );

  assert.deepEqual(await harness.baselines.listBaselines(scope), []);
});

test("基线服务：同一 ApiVersion 的 versionNo 从 1 递增且唯一", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  const first = await publish(harness, scope, { note: "第一次" });
  const second = await publish(harness, scope, { note: "第二次" });
  const third = await publish(harness, scope, { note: "第三次" });

  assert.deepEqual(
    [first.versionNo, second.versionNo, third.versionNo],
    [1, 2, 3],
  );
  assert.equal(new Set([first.baselineId, second.baselineId, third.baselineId]).size, 3);

  const list = await harness.baselines.listBaselines(scope);
  assert.deepEqual(
    list.map((baseline) => baseline.versionNo),
    [1, 2, 3],
  );
  assert.equal(
    await harness.repositories.baselines.findByApiVersionAndVersionNo(scope.apiVersionId, 2) !==
      null,
    true,
  );
});

test("基线服务：并发发布不重复、不丢号", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  const results = await Promise.all([
    publish(harness, scope, { note: "并发 A" }),
    publish(harness, scope, { note: "并发 B" }),
    publish(harness, scope, { note: "并发 C" }),
  ]);

  assert.deepEqual(
    results.map((baseline) => baseline.versionNo).sort((a, b) => a - b),
    [1, 2, 3],
  );
  assert.equal(new Set(results.map((baseline) => baseline.baselineId)).size, 3);

  const list = await harness.baselines.listBaselines(scope);
  assert.deepEqual(
    list.map((baseline) => baseline.versionNo),
    [1, 2, 3],
  );
});

test("基线服务：发布后快照与元数据只读，用例继续演进不影响历史基线", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  const adopted = await createAdoptedCase(harness, scope, "已采纳 v1");

  const baseline = await publish(harness, scope, { note: "冻结" });
  const frozenHash = baseline.contentHash;
  assert.equal(baseline.items[0]?.content.name, "已采纳 v1");

  // 已采纳用例允许修改（生成新版本），但历史基线仍指向发布时的内容。
  const updated = await harness.testCases.updateCase(scope, adopted.id, {
    name: "已采纳 v2",
  });
  assert.equal(updated.currentVersion.versionNo, 2);

  const reread = await harness.baselines.getBaseline(scope, baseline.baselineId);
  assert.equal(reread.items[0]?.content.name, "已采纳 v1");
  assert.equal(reread.items[0]?.caseVersionId, adopted.currentVersion.id);
  assert.equal(reread.contentHash, frozenHash);
  assert.equal(reread.note, "冻结");
  assert.equal(reread.publishedBy, "alice");

  // 调用方修改返回值不得影响仓储中的快照。
  reread.items[0]!.content.name = "篡改";
  reread.note = "篡改说明";
  const again = await harness.baselines.getBaseline(scope, baseline.baselineId);
  assert.equal(again.items[0]?.content.name, "已采纳 v1");
  assert.equal(again.note, "冻结");

  // 再次发布会快照最新采纳版本。
  const next = await publish(harness, scope, { note: "第二次" });
  assert.equal(next.items[0]?.content.name, "已采纳 v2");
  assert.equal(next.items[0]?.caseVersionNo, 2);
});

test("基线服务：设置当前生效基线，同一 ApiVersion 至多一个 current", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  const first = await publish(harness, scope, { note: "第一版" });
  const second = await publish(harness, scope, { note: "第二版" });
  assert.equal(first.isCurrent, false);
  assert.equal(second.isCurrent, false);

  const current = await harness.baselines.setCurrentBaseline(scope, first.baselineId);
  assert.equal(current.isCurrent, true);

  let list = await harness.baselines.listBaselines(scope);
  assert.deepEqual(
    list.map((baseline) => [baseline.versionNo, baseline.isCurrent]),
    [
      [1, true],
      [2, false],
    ],
  );

  const switched = await harness.baselines.setCurrentBaseline(scope, second.baselineId);
  assert.equal(switched.isCurrent, true);

  list = await harness.baselines.listBaselines(scope);
  assert.equal(list.filter((baseline) => baseline.isCurrent).length, 1);
  assert.equal(list.find((baseline) => baseline.isCurrent)?.baselineId, second.baselineId);

  const stored = await harness.repositories.baselines.findCurrent(scope.apiVersionId);
  assert.equal(stored?.baselineId, second.baselineId);
});

test("基线服务：跨 ApiVersion 读取/设置返回 BASELINE_NOT_FOUND", async () => {
  const harness = createHarness();
  const { project, api, scope } = await seed(harness);
  await createAdoptedCase(harness, scope);
  const baseline = await publish(harness, scope);

  const otherVersion = await harness.apiManagement.createVersion(project.id, api.id, {
    versionLabel: "v2",
    versionSource: "MANUAL",
  });
  const otherScope: BaselineScope = {
    projectId: project.id,
    apiId: api.id,
    apiVersionId: otherVersion.id,
  };

  await assert.rejects(
    () => harness.baselines.getBaseline(otherScope, baseline.baselineId),
    (error: unknown): boolean => {
      expectAppError("BASELINE_NOT_FOUND", 40402)(error);
      assert.equal((error as AppError).httpStatus, 404);
      return true;
    },
  );
  await assert.rejects(
    () => harness.baselines.setCurrentBaseline(otherScope, baseline.baselineId),
    expectAppError("BASELINE_NOT_FOUND", 40402),
  );

  assert.deepEqual(await harness.baselines.listBaselines(otherScope), []);
});

test("基线服务：发布失败注入不留下半成品基线或快照", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  const originalAppend = harness.repositories.baselines.appendNext.bind(
    harness.repositories.baselines,
  );

  // 原子写入失败：服务层不得留下任何基线；仓储中也不应有孤立快照。
  harness.repositories.baselines.appendNext = async () => {
    throw new Error("injected append failure");
  };

  await assert.rejects(() => publish(harness, scope), /injected append failure/);
  assert.deepEqual(await harness.baselines.listBaselines(scope), []);

  // 恢复真实实现后可以正常发布，且快照只包含采纳用例。
  harness.repositories.baselines.appendNext = originalAppend;
  const created = await publish(harness, scope, { note: "恢复后发布" });
  assert.equal(created.items.length, 1);
  assert.equal(created.versionNo, 1);
});

test("基线服务：持续版本冲突返回 BASELINE_CONFLICT 且不写入", async () => {
  const harness = createHarness();
  const { scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  let attempts = 0;
  harness.repositories.baselines.appendNext = async (): Promise<AppendBaselineResult> => {
    attempts += 1;
    return { ok: false, reason: "VERSION_CONFLICT" };
  };

  await assert.rejects(
    () => publish(harness, scope),
    (error: unknown): boolean => {
      expectAppError("BASELINE_CONFLICT", 40901)(error);
      assert.equal((error as AppError).httpStatus, 409);
      return true;
    },
  );

  assert.equal(attempts, 3);
  assert.deepEqual(await harness.baselines.listBaselines(scope), []);
});

test("基线服务：RETIRED 版本拒绝发布，读路径仍可用", async () => {
  const harness = createHarness();
  const { project, api, version, scope } = await seed(harness);
  await createAdoptedCase(harness, scope);

  for (const to of ["ACTIVE", "DEPRECATED", "RETIRED"] as const) {
    await harness.apiManagement.transitionVersion(project.id, api.id, version.id, to);
  }

  await assert.rejects(
    () => publish(harness, scope),
    (error: unknown): boolean => {
      expectAppError("VERSION_RETIRED", 40405)(error);
      assert.equal((error as AppError).httpStatus, 404);
      return true;
    },
  );

  const list = await harness.baselines.listBaselines(scope);
  assert.deepEqual(list, []);
});

test("基线服务：错误码目录提供 httpStatus/numericCode/message", async () => {
  for (const code of [
    "BASELINE_NOT_FOUND",
    "BASELINE_EMPTY",
    "BASELINE_NOTE_REQUIRED",
    "BASELINE_CASE_NOT_ADOPTED",
    "BASELINE_NOT_EDITABLE",
    "BASELINE_CONFLICT",
  ] as const) {
    const definition = ERROR_CATALOG[code];
    assert.equal(typeof definition.httpStatus, "number");
    assert.equal(typeof definition.message, "string");
    assert.ok(definition.message.length > 0);
    assert.equal(typeof definition.numericCode, "number");
  }

  assert.equal(ERROR_CATALOG.BASELINE_NOT_EDITABLE.httpStatus, 409);
  assert.equal(ERROR_CATALOG.BASELINE_NOT_EDITABLE.numericCode, 40901);
});
