import assert from "node:assert/strict";
import test from "node:test";

import {
  BaselineCaseNotAdoptedError,
  BaselineEmptyError,
  BASELINE_NAME_MAX_LENGTH,
  buildBaselineItems,
  hashBaselineItems,
  normalizeBaselineCaseIds,
  normalizeBaselineMetadata,
  type BaselineCaseSnapshot,
} from "../src/domain/baseline.js";
import { DomainValidationError } from "../src/domain/errors.js";
import type { TestCase, TestCaseContent } from "../src/domain/test-case.js";
import type { TestCaseVersion } from "../src/domain/test-case-version.js";
import { TestCaseStatus } from "../src/domain/test-case-status.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

function content(overrides: Partial<TestCaseContent> = {}): TestCaseContent {
  return {
    name: "正常创建订单",
    request: { method: "POST", path: "/order/create" },
    preconditions: [],
    expectedResponse: { statusCode: 200 },
    assertions: [],
    matchRules: [],
    priority: "P2",
    tags: [],
    provenance: { source: "manual", createdBy: "alice" },
    ...overrides,
  };
}

function testCase(overrides: Partial<TestCase> = {}): TestCase {
  return {
    ...content(),
    id: "case_1",
    apiVersionId: "ver_1",
    status: TestCaseStatus.ADOPTED,
    currentVersionId: "casever_1",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function version(overrides: Partial<TestCaseVersion> = {}): TestCaseVersion {
  return {
    id: "casever_1",
    caseId: "case_1",
    versionNo: 1,
    contentHash: "a".repeat(64),
    content: content(),
    provenance: { source: "manual", createdBy: "alice" },
    createdBy: "alice",
    frozenAt: TIMESTAMP,
    createdAt: TIMESTAMP,
    ...overrides,
  };
}

function snapshot(overrides: {
  testCase?: Partial<TestCase>;
  version?: Partial<TestCaseVersion>;
} = {}): BaselineCaseSnapshot {
  return {
    testCase: testCase(overrides.testCase),
    version: version(overrides.version),
  };
}

test("基线领域：只有 ADOPTED 用例可以进入快照", () => {
  const items = buildBaselineItems([snapshot()]);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.caseId, "case_1");
  assert.equal(items[0]?.caseVersionId, "casever_1");
  assert.equal(items[0]?.caseVersionNo, 1);

  for (const status of [
    TestCaseStatus.DRAFT,
    TestCaseStatus.PENDING_REVIEW,
    TestCaseStatus.DEPRECATED,
  ]) {
    assert.throws(
      () => buildBaselineItems([snapshot({ testCase: { status } })]),
      (error: unknown): boolean => {
        assert.ok(error instanceof BaselineCaseNotAdoptedError);
        assert.equal(error.code, "BASELINE_CASE_NOT_ADOPTED");
        assert.deepEqual(error.details?.caseIds, ["case_1"]);
        return true;
      },
    );
  }
});

test("基线领域：空快照被拒绝", () => {
  assert.throws(
    () => buildBaselineItems([]),
    (error: unknown): boolean => {
      assert.ok(error instanceof BaselineEmptyError);
      assert.equal(error.code, "BASELINE_EMPTY");
      return true;
    },
  );
});

test("基线领域：快照内容与源版本解耦且按 caseId 稳定排序", () => {
  const sourceContent = content({ name: "源内容" });
  const first = snapshot({
    testCase: { id: "case_b" },
    version: { id: "casever_b", caseId: "case_b", content: sourceContent },
  });
  const second = snapshot({
    testCase: { id: "case_a" },
    version: { id: "casever_a", caseId: "case_a" },
  });

  const items = buildBaselineItems([first, second]);
  assert.deepEqual(
    items.map((item) => item.caseId),
    ["case_a", "case_b"],
  );

  // 修改源对象不影响快照。
  sourceContent.name = "发布后被修改";
  assert.equal(items[1]?.content.name, "源内容");

  // 修改快照不影响源对象。
  items[1]!.content.name = "篡改快照";
  assert.equal(sourceContent.name, "发布后被修改");
});

test("基线领域：note 与 publishedBy 必填，name 可选且归一化", () => {
  const normalized = normalizeBaselineMetadata({
    note: "  首次发布  ",
    publishedBy: "  alice  ",
    name: "  支付基线  ",
  });
  assert.deepEqual(normalized, {
    note: "首次发布",
    publishedBy: "alice",
    name: "支付基线",
  });

  // 省略 name 时不出现在结果中。
  assert.deepEqual(
    normalizeBaselineMetadata({ note: "n", publishedBy: "alice" }),
    { note: "n", publishedBy: "alice" },
  );

  const expectIssues = (input: {
    note?: unknown;
    publishedBy?: unknown;
    name?: unknown;
  }, pattern: RegExp): void => {
    assert.throws(
      () => normalizeBaselineMetadata(input),
      (error: unknown): boolean => {
        assert.ok(error instanceof DomainValidationError);
        assert.match(error.issues.join("\n"), pattern);
        return true;
      },
    );
  };

  expectIssues({ publishedBy: "alice" }, /note is required/);
  expectIssues({ note: "   ", publishedBy: "alice" }, /note must not be empty/);
  expectIssues({ note: "n" }, /publishedBy is required/);
  expectIssues(
    { note: "n", publishedBy: "alice", name: "x".repeat(BASELINE_NAME_MAX_LENGTH + 1) },
    /name must be at most/,
  );
});

test("基线领域：caseIds 归一化去重、去空白并校验非法输入", () => {
  assert.deepEqual(normalizeBaselineCaseIds(undefined), undefined);
  assert.deepEqual(normalizeBaselineCaseIds([" case_b ", "case_a", "case_b"]), [
    "case_b",
    "case_a",
  ]);

  assert.throws(
    () => normalizeBaselineCaseIds("case_a" as never),
    DomainValidationError,
  );
  assert.throws(
    () => normalizeBaselineCaseIds(["ok", "  "]),
    DomainValidationError,
  );
});

test("基线领域：内容哈希稳定且随快照内容变化", () => {
  const items = buildBaselineItems([snapshot()]);
  const hash = hashBaselineItems(items);

  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashBaselineItems(buildBaselineItems([snapshot()])), hash);

  const changed = buildBaselineItems([
    snapshot({ version: { content: content({ name: "Changed" }) } }),
  ]);
  assert.notEqual(hashBaselineItems(changed), hash);
});
