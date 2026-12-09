import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainValidationError,
  canonicalTestCaseContent,
  hashTestCaseContent,
  mergeTestCaseContent,
  normalizeTestCaseProvenance,
  requireCaseDeprecationReason,
  testCaseProvenanceEquals,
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

test("provenance 条件必填：clone 必须有 clonedFrom，agent 必须有 agentId", () => {
  assert.throws(
    () =>
      validateCreateTestCaseInput(
        validInput({ provenance: { source: "clone", createdBy: "alice" } }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof DomainValidationError);
      assert.match(
        error.issues.join("\n"),
        /provenance\.clonedFrom is required when provenance\.source is clone/,
      );
      return true;
    },
  );

  assert.throws(
    () =>
      validateCreateTestCaseInput(
        validInput({
          provenance: {
            source: "clone",
            createdBy: "alice",
            clonedFrom: { caseId: "  ", versionId: "" },
          },
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof DomainValidationError);
      const issues = error.issues.join("\n");
      assert.match(issues, /provenance\.clonedFrom\.caseId must not be empty/);
      assert.match(issues, /provenance\.clonedFrom\.versionId must not be empty/);
      return true;
    },
  );

  assert.throws(
    () => validateCreateTestCaseInput(validInput({ provenance: { source: "agent", createdBy: "bot" } })),
    (error: unknown) => {
      assert.ok(error instanceof DomainValidationError);
      assert.match(
        error.issues.join("\n"),
        /provenance\.agentId is required when provenance\.source is agent/,
      );
      return true;
    },
  );

  const clone = validateCreateTestCaseInput(
    validInput({
      provenance: {
        source: "clone",
        createdBy: "alice",
        clonedFrom: { caseId: "case_source", versionId: "casever_source" },
      },
    }),
  );
  assert.equal(clone.provenance.source, "clone");
  assert.deepEqual(clone.provenance.clonedFrom, {
    caseId: "case_source",
    versionId: "casever_source",
  });

  const agent = validateCreateTestCaseInput(
    validInput({
      provenance: { source: "agent", createdBy: "bot", agentId: "case-writer" },
    }),
  );
  assert.equal(agent.provenance.agentId, "case-writer");
});

test("provenance 深比较：键顺序无关，任何字段差异都不相等", () => {
  const left = normalizeTestCaseProvenance({
    source: "clone",
    createdBy: "alice",
    clonedFrom: { caseId: "case_1", versionId: "casever_1" },
  });
  const reordered = normalizeTestCaseProvenance({
    clonedFrom: { versionId: "casever_1", caseId: "case_1" },
    createdBy: " alice ",
    source: "clone",
  });

  assert.ok(testCaseProvenanceEquals(left, reordered));
  assert.ok(
    !testCaseProvenanceEquals(left, { ...left, createdBy: "mallory" }),
  );
  assert.ok(
    !testCaseProvenanceEquals(left, {
      ...left,
      clonedFrom: { caseId: "case_1", versionId: "casever_2" },
    }),
  );

  assert.throws(
    () => normalizeTestCaseProvenance({ source: "agent", createdBy: "bot" }),
    DomainValidationError,
  );
});

test("更新合并：provenance 始终沿用既有值（创建后只读的领域兜底）", () => {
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
    provenance: { source: "agent", createdBy: "mallory", agentId: "evil" },
  });

  assert.deepEqual(merged.provenance, existing.provenance);
  assert.equal(merged.provenance.source, "manual");
  assert.equal(merged.provenance.createdBy, "alice");
});

test("canonicalize 保留 __proto__ 自有键，且不改变原型链", () => {
  const bodyA = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
  const bodyB = JSON.parse('{"ok":1,"__proto__":{"polluted":true}}');
  const headersA = JSON.parse('{"__proto__":"proto-value","Content-Type":"application/json"}');
  const headersB = JSON.parse('{"Content-Type":"application/json","__proto__":"proto-value"}');
  const queryA = JSON.parse('{"__proto__":"q"}');
  // response.headers 走同一条 normalizeStringRecord 路径，也必须保留该键。
  const responseHeadersA = JSON.parse(
    '{"__proto__":"resp-proto","Content-Type":"application/json"}',
  );
  const responseHeadersB = JSON.parse(
    '{"Content-Type":"application/json","__proto__":"resp-proto"}',
  );

  const first = validateCreateTestCaseInput(
    validInput({
      request: { method: "POST", path: "/order/create", headers: headersA, query: queryA, body: bodyA },
      expectedResponse: {
        statusCode: 200,
        headers: responseHeadersA,
        body: { orderId: "${IGNORE}", status: "CREATED" },
        maxLatencyMs: 800,
      },
    }),
  );
  const second = validateCreateTestCaseInput(
    validInput({
      request: {
        method: "POST",
        path: "/order/create",
        headers: headersB,
        query: JSON.parse('{"__proto__":"q"}'),
        body: bodyB,
      },
      expectedResponse: {
        statusCode: 200,
        headers: responseHeadersB,
        body: { orderId: "${IGNORE}", status: "CREATED" },
        maxLatencyMs: 800,
      },
    }),
  );

  // __proto__ 作为普通自有可枚举属性保留，而不是被 setter 静默吞掉。
  assert.ok(Object.hasOwn(first.request.headers!, "__proto__"));
  assert.equal(first.request.headers!["__proto__"], "proto-value");
  assert.ok(Object.hasOwn(first.request.query!, "__proto__"));
  assert.equal(first.request.query!["__proto__"], "q");
  assert.ok(Object.hasOwn(first.expectedResponse.headers!, "__proto__"));
  assert.equal(first.expectedResponse.headers!["__proto__"], "resp-proto");
  assert.equal(Object.getPrototypeOf(first.request.headers), null);
  assert.equal(Object.getPrototypeOf(first.expectedResponse.headers), null);

  // 规范化输出参与哈希与序列化，__proto__ 键不会丢失。
  const canonical = canonicalTestCaseContent(first);
  assert.ok(canonical.includes('"__proto__"'));
  const roundTripped = JSON.parse(canonical) as {
    request: { headers: Record<string, unknown>; body: Record<string, unknown> };
    expectedResponse: { headers: Record<string, unknown> };
  };
  assert.ok(Object.hasOwn(roundTripped.request.headers, "__proto__"));
  assert.ok(Object.hasOwn(roundTripped.request.body, "__proto__"));
  assert.ok(Object.hasOwn(roundTripped.expectedResponse.headers, "__proto__"));
  assert.equal(roundTripped.expectedResponse.headers["__proto__"], "resp-proto");
  assert.equal(Object.getPrototypeOf(roundTripped.request.headers), Object.prototype);
  assert.equal(Object.getPrototypeOf(roundTripped.expectedResponse.headers), Object.prototype);

  // 键顺序不影响 canonical hash。
  assert.equal(canonicalTestCaseContent(first), canonicalTestCaseContent(second));
  assert.equal(hashTestCaseContent(first), hashTestCaseContent(second));

  // 未发生原型污染。
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});
