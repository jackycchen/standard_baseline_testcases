import assert from "node:assert/strict";
import test from "node:test";

import {
  InvalidTestCaseTransitionError,
  TEST_CASE_TRANSITIONS,
  TestCaseStatus,
  assertCaseTransition,
  canTransitionCase,
  isCaseExecutable,
  nextCaseStatuses,
} from "../src/domain/index.js";

const LEGAL_TRANSITIONS: Array<[TestCaseStatus, TestCaseStatus]> = [
  [TestCaseStatus.DRAFT, TestCaseStatus.PENDING_REVIEW],
  [TestCaseStatus.PENDING_REVIEW, TestCaseStatus.ADOPTED],
  [TestCaseStatus.ADOPTED, TestCaseStatus.DEPRECATED],
];

const ILLEGAL_TRANSITIONS: Array<[TestCaseStatus, TestCaseStatus]> = [
  [TestCaseStatus.DRAFT, TestCaseStatus.ADOPTED],
  [TestCaseStatus.DRAFT, TestCaseStatus.DEPRECATED],
  [TestCaseStatus.PENDING_REVIEW, TestCaseStatus.DRAFT],
  [TestCaseStatus.PENDING_REVIEW, TestCaseStatus.DEPRECATED],
  [TestCaseStatus.ADOPTED, TestCaseStatus.DRAFT],
  [TestCaseStatus.ADOPTED, TestCaseStatus.PENDING_REVIEW],
  [TestCaseStatus.DEPRECATED, TestCaseStatus.DRAFT],
  [TestCaseStatus.DEPRECATED, TestCaseStatus.PENDING_REVIEW],
  [TestCaseStatus.DEPRECATED, TestCaseStatus.ADOPTED],
];

test("用例状态机：草稿→待评审→已采纳→已废弃均合法", () => {
  for (const [from, to] of LEGAL_TRANSITIONS) {
    assert.equal(canTransitionCase(from, to), true, `${from} -> ${to} 应为合法迁移`);
    assert.doesNotThrow(() => assertCaseTransition(from, to));
  }
});

test("用例状态机：跳转、回退与终态再迁移均非法", () => {
  for (const [from, to] of ILLEGAL_TRANSITIONS) {
    assert.equal(canTransitionCase(from, to), false, `${from} -> ${to} 应为非法迁移`);
    assert.throws(
      () => assertCaseTransition(from, to),
      (error: unknown) =>
        error instanceof InvalidTestCaseTransitionError &&
        error.from === from &&
        error.to === to,
    );
  }
});

test("用例状态机：未知状态值不抛 TypeError，统一按非法处理", () => {
  assert.equal(canTransitionCase("UNKNOWN" as TestCaseStatus, TestCaseStatus.ADOPTED), false);
  assert.deepEqual(nextCaseStatuses("UNKNOWN" as TestCaseStatus), []);
  // 原型链键（如 toString）不得被当成迁移表条目。
  assert.equal(canTransitionCase("toString" as TestCaseStatus, TestCaseStatus.ADOPTED), false);
});

test("用例状态机：nextCaseStatuses 返回冻结副本，DEPRECATED 为终态", () => {
  assert.deepEqual(nextCaseStatuses(TestCaseStatus.DRAFT), [TestCaseStatus.PENDING_REVIEW]);
  assert.deepEqual(nextCaseStatuses(TestCaseStatus.PENDING_REVIEW), [TestCaseStatus.ADOPTED]);
  assert.deepEqual(nextCaseStatuses(TestCaseStatus.ADOPTED), [TestCaseStatus.DEPRECATED]);
  assert.deepEqual(nextCaseStatuses(TestCaseStatus.DEPRECATED), []);

  const next = nextCaseStatuses(TestCaseStatus.DRAFT);
  assert.equal(Object.isFrozen(next), true);
  assert.throws(() => (next as TestCaseStatus[]).push(TestCaseStatus.ADOPTED));
});

test("用例状态机：迁移表在运行时不可篡改", () => {
  assert.equal(Object.isFrozen(TEST_CASE_TRANSITIONS), true);
  assert.equal(Object.isFrozen(TEST_CASE_TRANSITIONS.DRAFT), true);
  assert.throws(() =>
    (TEST_CASE_TRANSITIONS[TestCaseStatus.DRAFT] as TestCaseStatus[]).push(
      TestCaseStatus.ADOPTED,
    ),
  );
});

test("用例执行资格：仅已采纳用例参与后续执行，已废弃明确排除", () => {
  assert.equal(isCaseExecutable(TestCaseStatus.ADOPTED), true);
  assert.equal(isCaseExecutable(TestCaseStatus.DRAFT), false);
  assert.equal(isCaseExecutable(TestCaseStatus.PENDING_REVIEW), false);
  assert.equal(isCaseExecutable(TestCaseStatus.DEPRECATED), false);
});
