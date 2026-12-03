import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildServer } from "../src/server.js";
import type { ApiErrorBody, HealthResponse } from "../src/server.js";
import { FALLBACK_VERSION } from "../src/version.js";

/** 直接从根 package.json 读取的期望版本，避免与 APP_VERSION 同源导致回退不可见。 */
const PACKAGE_VERSION = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

test("GET /healthz 返回 200 与 status=ok/version", async () => {
  const app = buildServer();

  try {
    const response = await app.inject({ method: "GET", url: "/healthz" });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /^application\/json/);

    const body = response.json() as HealthResponse;
    assert.equal(body.status, "ok");
    assert.equal(typeof body.version, "string");
    assert.match(body.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "version 应为语义化版本");
    assert.equal(body.version, PACKAGE_VERSION, "version 应与根 package.json 一致");
    assert.notEqual(body.version, FALLBACK_VERSION, "version 不应降级为回退值");
  } finally {
    await app.close();
  }
});

test("未知路径返回统一 404 JSON", async () => {
  const app = buildServer();

  try {
    const response = await app.inject({ method: "GET", url: "/definitely-not-a-route" });

    assert.equal(response.statusCode, 404);
    assert.match(response.headers["content-type"] ?? "", /^application\/json/);

    const body = response.json() as ApiErrorBody;
    assert.equal(body.error.code, "NOT_FOUND");
    assert.equal(body.error.message, "Route not found");
    assert.equal(body.error.path, "/definitely-not-a-route");
  } finally {
    await app.close();
  }
});