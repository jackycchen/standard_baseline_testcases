import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_LOG_LEVEL,
  DEFAULT_PORT,
  LOG_LEVELS,
  resolveLogLevel,
  resolvePort,
} from "../src/config.js";

test("resolvePort：未设置或空串回落到默认端口 3000", () => {
  assert.equal(DEFAULT_PORT, 3000);
  assert.equal(resolvePort(undefined), 3000);
  assert.equal(resolvePort(""), 3000);
  assert.equal(resolvePort("   "), 3000);
});

test("resolvePort：接受合法端口并去除空白", () => {
  assert.equal(resolvePort("3010"), 3010);
  assert.equal(resolvePort(" 8080 "), 8080);
  assert.equal(resolvePort("1"), 1);
  assert.equal(resolvePort("65535"), 65535);
});

test("resolvePort：非法值启动即抛错", () => {
  for (const raw of ["abc", "0", "65536", "-1", "3000.5", "1e3", "12abc"]) {
    assert.throws(() => resolvePort(raw), /Invalid PORT/, `PORT=${raw} 应被拒绝`);
  }
});

test("resolveLogLevel：未设置或空串回落到 info", () => {
  assert.equal(DEFAULT_LOG_LEVEL, "info");
  assert.equal(resolveLogLevel(undefined), "info");
  assert.equal(resolveLogLevel(""), "info");
  assert.equal(resolveLogLevel("  "), "info");
});

test("resolveLogLevel：大小写不敏感且接受全部白名单级别", () => {
  for (const level of LOG_LEVELS) {
    assert.equal(resolveLogLevel(level), level);
    assert.equal(resolveLogLevel(level.toUpperCase()), level);
  }
  assert.equal(resolveLogLevel(" DEBUG "), "debug");
});

test("resolveLogLevel：非法值启动即抛错", () => {
  for (const raw of ["verbose", "warning", "tracee", "0"]) {
    assert.throws(() => resolveLogLevel(raw), /Invalid LOG_LEVEL/, `LOG_LEVEL=${raw} 应被拒绝`);
  }
});