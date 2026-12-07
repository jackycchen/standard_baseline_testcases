import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainValidationError,
  canonicalTestCaseContent,
  hashTestCaseContent,
  mergeTestCaseContent,
  requireCaseDeprecationReason,
  validateCreateTestCaseInput,
  type CreateTestCaseInput,
  type TestCase,
  type TestCaseContent,
} from "../src/domain/index.js";

function validInput(overrides: Partial<CreateTestCaseInput> = {}): CreateTestCaseInput {
  return {
    name: "正常创建订单",
    description: "最小成功路径",
    request: {
      method: "POST",
      path: "/order/create",
      headers: { "Content-Type": "application/json" },
      query: {},
      body: { skuId: "S001", count: 1 },
    },
    preconditions: ["用户已登录"],
    expectedResponse: {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: { orderId: "${IGNORE}", status: "CREATED" },
      maxLatencyMs: 800,
    },
    assertions: [{ path: "$.status", operator: "equals", expected: "CREATED" }],
    matchRules: [{ path: "$.data.orderId", rule: "ignore" }],
    priority: "P0",
    tags: ["smoke", " smoke ", "order"],
    owner: "alice",
    provenance: { source: "manual", createdBy: "alice" },
    ...overrides,
  };
}

test("用例内容规范化：键顺序无关、可选 undefined 被忽略、数组顺序敏感", () => {
  const first = validateCreateTestCaseInput(validInput());
  const second = validateCreateTestCaseInput(
    validInput({
      request: {
        method: "POST",
        path: "/order/create",
        query: {},
        headers: { "Content-Type": "application/json" },
        body: { count: 1, skuId: "S001" },
      },
    }),
  );

  assert.equal(canonicalTestCaseContent(first), canonicalTestCaseContent(second));
  assert.equal(hashTestCaseContent(first), hashTestCaseContent(second));
  assert.match(hashTestCaseContent(first), /^[0-9a-f]{64}$/);

  const reorderedTags: TestCaseContent = { ...first, tags: ["order", "smoke"] };
  assert.notEqual(hashTestCaseContent(first), hashTestCaseContent(reorderedTags));
});

test("创建校验：默认值与标签去重", () => {
  const content = validateCreateTestCaseInput(
    validInput({ priority: undefined, tags: ["smoke", " smoke ", "p0"] }),
  );

  assert.equal(content.priority, "P2");
  assert.deepEqual(content.tags, ["smoke", "p0"]);
  assert.deepEqual(content.preconditions, ["用户已登录"]);
  assert.equal(content.provenance.createdBy, "alice");
});

test("创建校验：一次性收集字段问题", () => {
  assert.throws(
    () =>
      validateCreateTestCaseInput(
        validInput({
          name: "  ",
          request: { method: "FETCH" as never, path: "order/create" },
          expectedResponse: { statusCode: 99 },
          priority: "P9" as never,
          tags: ["", "x".repeat(33)],
          provenance: { source: "robot" as never, createdBy: " " },
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof DomainValidationError);
      const issues = error.issues.join("\n");
      assert.match(issues, /name must not be empty/);
      assert.match(issues, /request\.method must be one of/);
      assert.match(issues, /request\.path must start with/);
      assert.match(issues, /statusCode must be an integer between 100 and 599/);
      assert.match(issues, /priority must be one of/);
      assert.match(issues, /tags must not contain empty values/);
      assert.match(issues, /provenance\.source must be one of/);
      assert.match(issues, /provenance\.createdBy must not be empty/);
      return true;
    },
  );
});

test("创建校验：断言与匹配规则的操作符约束", () => {
  assert.throws(
    () =>
      validateCreateTestCaseInput(
        validInput({
          assertions: [
            { path: "status", operator: "equals" },
            { path: "$.status", operator: "regex", pattern: "[" },
          ],
          matchRules: [{ path: "$.data.id", rule: "equals" }],
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof DomainValidationError);
      const issues = error.issues.join("\n");
      assert.match(issues, /assertions\[0\]\.path must be a JSONPath/);
      assert.match(issues, /assertions\[0\]\.expected is required/);
      assert.match(issues, /assertions\[1\]\.pattern must be a valid regular expression/);
      assert.match(issues, /matchRules\[0\]\.value is required/);
      return true;
    },
  );
});

test("更新合并：只修改提供的字段，null 清空可选字段", () => {
  const existing: TestCase = {
    ...validateCreateTestCaseInput(validInput()),
    id: "case_1",
    apiVersionId: "ver_1",
    status: "DRAFT",
    currentVersionId: "casever_1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const merged = mergeTestCaseContent(existing, {
    name: "创建订单（改）",
    description: null,
    owner: null,
    tags: ["regression"],
  });

  assert.equal(merged.name, "创建订单（改）");
  assert.equal(merged.description, undefined);
  assert.equal(merged.owner, undefined);
  assert.deepEqual(merged.tags, ["regression"]);
  assert.deepEqual(merged.request, existing.request);
  assert.deepEqual(merged.assertions, existing.assertions);
  assert.deepEqual(merged.provenance, existing.provenance);
});

test("废弃原因：缺失、空白与超长均被拒绝", () => {
  assert.throws(() => requireCaseDeprecationReason(undefined), DomainValidationError);
  assert.throws(() => requireCaseDeprecationReason("   "), DomainValidationError);
  assert.throws(
    () => requireCaseDeprecationReason("x".repeat(501)),
    DomainValidationError,
  );
  assert.equal(requireCaseDeprecationReason("  业务下线  "), "业务下线");
});
