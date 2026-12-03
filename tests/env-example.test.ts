import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * 回归守卫：.env.example 必须存在，且键集合仅为 PORT 与 LOG_LEVEL。
 *
 * r2 曾因该文件缺失导致「快速开始」中的 `cp .env.example .env` 无法执行，
 * 这里把交付物本身纳入测试，避免再次回归。
 */
const ENV_EXAMPLE_URL = new URL("../.env.example", import.meta.url);

test(".env.example 存在且仅声明 PORT 与 LOG_LEVEL", () => {
  const raw = readFileSync(ENV_EXAMPLE_URL, "utf8");

  const keys = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => {
      const separator = line.indexOf("=");
      assert.notEqual(separator, -1, `无效的 .env.example 行：${line}`);
      return line.slice(0, separator).trim();
    });

  assert.deepEqual(keys.sort(), ["LOG_LEVEL", "PORT"]);
});