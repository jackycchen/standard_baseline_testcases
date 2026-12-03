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
    [ApiVersionStatus.RETIRED, ApiVersionStatus.DRAFT],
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

test("RETIRED 为终态，迁移表覆盖全部状态", () => {
  assert.deepEqual(nextStatuses(ApiVersionStatus.RETIRED), []);
  assert.equal(canTransition(ApiVersionStatus.RETIRED, ApiVersionStatus.RETIRED), false);

  const states = Object.values(ApiVersionStatus).sort();
  assert.deepEqual(Object.keys(API_VERSION_TRANSITIONS).sort(), states);
});