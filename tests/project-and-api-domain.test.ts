import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainValidationError,
  apiIdentityKey,
  validateCreateApiInput,
  validateCreateProjectInput,
  validateUpdateProjectInput,
} from "../src/domain/index.js";

test("项目校验：名称去空白、空描述被省略", () => {
  const normalized = validateCreateProjectInput({ name: "  支付平台  ", description: "   " });

  assert.deepEqual(normalized, { name: "支付平台" });
});

test("项目校验：拒绝缺失/空白/超长名称与超长描述", () => {
  const cases = [
    { name: "" },
    { name: "   " },
    { name: "x".repeat(129) },
    { name: "p", description: "x".repeat(1001) },
  ];

  for (const input of cases) {
    assert.throws(
      () => validateCreateProjectInput(input),
      (error: unknown) => {
        assert.ok(error instanceof DomainValidationError);
        assert.equal(error.code, "VALIDATION_ERROR");
        assert.ok(error.issues.length > 0);
        return true;
      },
      JSON.stringify(input),
    );
  }
});

test("项目校验：更新补丁支持清空描述且拒绝空补丁", () => {
  assert.deepEqual(validateUpdateProjectInput({ description: null }), { description: null });
  assert.deepEqual(validateUpdateProjectInput({ name: " 新名字 " }), { name: "新名字" });

  assert.throws(
    () => validateUpdateProjectInput({}),
    (error: unknown) => error instanceof DomainValidationError,
  );
});

test("接口校验：标签去重并保留顺序，服务名归一化为唯一键", () => {
  const normalized = validateCreateApiInput({
    name: "创建订单",
    service: "order-service",
    method: "POST",
    pathPattern: "/order/create",
    tags: [" smoke ", "smoke", "p0"],
  });

  assert.deepEqual(normalized.tags, ["smoke", "p0"]);
  assert.equal(normalized.service, "order-service");
  assert.equal(
    apiIdentityKey("Order-Service", "POST", "/order/create"),
    apiIdentityKey("order-service", "POST", "/order/create"),
  );
});

test("接口校验：拒绝非法方法、非斜杠开头路径、空白服务名", () => {
  const invalid = [
    { name: "a", service: "s", method: "FETCH", pathPattern: "/x" },
    { name: "a", service: "s", method: "GET", pathPattern: "x" },
    { name: "a", service: "  ", method: "GET", pathPattern: "/x" },
    { name: "", service: "s", method: "GET", pathPattern: "/x" },
  ];

  for (const input of invalid) {
    assert.throws(
      () => validateCreateApiInput(input as never),
      (error: unknown) => error instanceof DomainValidationError,
      JSON.stringify(input),
    );
  }
});

test("接口校验：标签必须是字符串数组且不允许空值", () => {
  assert.throws(
    () =>
      validateCreateApiInput({
        name: "a",
        service: "s",
        method: "GET",
        pathPattern: "/x",
        tags: ["ok", "  "],
      }),
    (error: unknown) => error instanceof DomainValidationError,
  );

  assert.throws(
    () =>
      validateCreateApiInput({
        name: "a",
        service: "s",
        method: "GET",
        pathPattern: "/x",
        tags: "not-an-array" as never,
      }),
    (error: unknown) => error instanceof DomainValidationError,
  );
});