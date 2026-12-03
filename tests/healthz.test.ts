import assert from "node:assert/strict";
import test from "node:test";

import { buildServer } from "../src/server.js";
import type { ApiErrorBody, HealthResponse } from "../src/server.js";
import { APP_VERSION } from "../src/version.js";

test("GET /healthz 返回 200 与 status=ok/version", async () => {
  const app = buildServer();

  try {
    const response = await app.inject({ method: "GET", url: "/healthz" });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /^application\/json/);

    const body = response.json() as HealthResponse;
    assert.equal(body.status, "ok");
    assert.equal(typeof body.version, "string");
    assert.ok(body.version.length > 0);
    assert.equal(body.version, APP_VERSION);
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