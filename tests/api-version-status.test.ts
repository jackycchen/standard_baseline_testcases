import assert from "node:assert/strict";
import test from "node:test";

import {
  API_VERSION_TRANSITIONS,
  ApiVersionStatus,
  InvalidApiVersionTransitionError,
  assertTransition,
  canTransition,
  nextStatuses,
} from "../src/domain/index.js";

test("状态机允许相邻正向迁移 DRAFT→ACTIVE→DEPRECATED→RETIRED", () => {
  const legalTransitions = [
    [ApiVersionStatus.DRAFT, ApiVersionStatus.ACTIVE],
    [ApiVersionStatus.ACTIVE, ApiVersionStatus.DEPRECATED],
    [ApiVersionStatus.DEPRECATED, ApiVersionStatus.RETIRED],
  ] as const;

  for (const [from, to] of legalTransitions) {
    assert.equal(canTransition(from, to), true, `${from} -> ${to} 应合法`);
    assert.doesNotThrow(() => assertTransition(from, to), `${from} -> ${to} 不应抛错`);
    assert.ok(nextStatuses(from).includes(to), `${from} 的下一状态应包含 ${to}`);
  }
});

test("状态机拒绝非法跳转与回退", () => {
  const illegalTransitions = [
    [ApiVersionStatus.DRAFT, ApiVersionStatus.RETIRED],
    [ApiVersionStatus.DRAFT, ApiVersionStatus.DEPRECATED],
    [ApiVersionStatus.ACTIVE, ApiVersionStatus.RETIRED],
    [ApiVersionStatus.ACTIVE, ApiVersionStatus.DRAFT],
    [ApiVersionStatus.DEPRECATED, ApiVersionStatus.ACTIVE],
    [ApiVersionStatus.DEPRECATED, ApiVersionStatus.DRAFT],
    [ApiVersionStatus.RETIRED, ApiVersionStatus.DRAFT],
    [ApiVersionStatus.RETIRED, ApiVersionStatus.ACTIVE],
    [ApiVersionStatus.RETIRED, ApiVersionStatus.DEPRECATED],
  ] as const;

  for (const [from, to] of illegalTransitions) {
    assert.equal(canTransition(from, to), false, `${from} -> ${to} 应非法`);
    assert.throws(
      () => assertTransition(from, to),
      (error: unknown) => {
        assert.ok(error instanceof InvalidApiVersionTransitionError);
        assert.equal(error.code, "INVALID_API_VERSION_TRANSITION");
        assert.equal(error.from, from);
        assert.equal(error.to, to);
        return true;
      },
    );
  }
});

test("状态机拒绝全部自环（含 DRAFT/ACTIVE/DEPRECATED）", () => {
  for (const status of Object.values(ApiVersionStatus)) {
    assert.equal(canTransition(status, status), false, `${status} -> ${status} 应非法`);
    assert.throws(
      () => assertTransition(status, status),
      (error: unknown) => error instanceof InvalidApiVersionTransitionError,
      `${status} -> ${status} 应抛错`,
    );
    assert.ok(
      !nextStatuses(status).includes(status),
      `${status} 的下一状态不应包含自身`,
    );
  }
});

test("RETIRED 为终态，迁移表覆盖全部状态", () => {
  assert.deepEqual(nextStatuses(ApiVersionStatus.RETIRED), []);
  assert.equal(canTransition(ApiVersionStatus.RETIRED, ApiVersionStatus.RETIRED), false);

  const states = Object.values(ApiVersionStatus).sort();
  assert.deepEqual(Object.keys(API_VERSION_TRANSITIONS).sort(), states);
});

test("nextStatuses 对未知状态值返回空数组而非抛错", () => {
  for (const unknown of ["toString", "__proto__", "UNKNOWN_STATUS"]) {
    assert.deepEqual(
      nextStatuses(unknown as ApiVersionStatus),
      [],
      `${unknown} 应返回空数组`,
    );
  }
});

test("迁移表运行时深冻结，nextStatuses 返回独立副本", () => {
  assert.ok(Object.isFrozen(API_VERSION_TRANSITIONS), "迁移表应被冻结");
  for (const status of Object.values(ApiVersionStatus)) {
    assert.ok(
      Object.isFrozen(API_VERSION_TRANSITIONS[status]),
      `${status} 的下一状态数组应被冻结`,
    );
  }

  assert.throws(() => {
    (API_VERSION_TRANSITIONS[ApiVersionStatus.DRAFT] as ApiVersionStatus[]).push(
      ApiVersionStatus.RETIRED,
    );
  }, TypeError);

  const first = nextStatuses(ApiVersionStatus.DRAFT);
  const second = nextStatuses(ApiVersionStatus.DRAFT);
  assert.notEqual(first, second, "每次调用应返回新副本");
  assert.deepEqual(first, second);
  assert.throws(() => {
    (first as ApiVersionStatus[]).push(ApiVersionStatus.RETIRED);
  }, TypeError);
  assert.deepEqual(nextStatuses(ApiVersionStatus.DRAFT), [ApiVersionStatus.ACTIVE]);
});