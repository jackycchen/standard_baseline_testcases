import assert from "node:assert/strict";
import test from "node:test";

import { resolveApiVersion } from "../src/capability/version-resolver/index.js";
import type { ApiVersion } from "../src/domain/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

function version(overrides: Partial<ApiVersion> & Pick<ApiVersion, "id" | "versionLabel">): ApiVersion {
  return {
    apiId: "api_1",
    versionSource: "PATH",
    status: "ACTIVE",
    isDefault: false,
    compatibility: "UNKNOWN",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

const pathV1 = version({ id: "ver_1", versionLabel: "v1", versionRegex: "v(\\d+)" });
const pathV2 = version({ id: "ver_2", versionLabel: "v2", versionRegex: "v(\\d+)" });

const headerV2 = version({
  id: "ver_2",
  versionLabel: "v2",
  versionSource: "HEADER",
  headerKey: "X-API-Version",
});

test("PATH 策略命中对应版本，提取标记为原样", () => {
  const result = resolveApiVersion(
    { path: "/api/v2/order/create" },
    [pathV1, pathV2],
    null,
  );

  assert.equal(result.kind, "RESOLVED");
  if (result.kind !== "RESOLVED") return;
  assert.equal(result.version.id, "ver_2");
  assert.equal(result.source, "PATH");
  assert.equal(result.extractedLabel, "2");
});

test("标签归一化：v2 与 2 视为同一版本", () => {
  const bareLabel = version({ id: "ver_2", versionLabel: "2", versionRegex: "v(\\d+)" });

  const result = resolveApiVersion({ path: "/api/v2/order" }, [pathV1, bareLabel], null);

  assert.equal(result.kind, "RESOLVED");
  if (result.kind !== "RESOLVED") return;
  assert.equal(result.version.id, "ver_2");
});

test("HEADER 策略大小写不敏感匹配", () => {
  const headerV2 = version({
    id: "ver_2",
    versionLabel: "v2",
    versionSource: "HEADER",
    headerKey: "X-API-Version",
  });

  const result = resolveApiVersion(
    { path: "/order", headers: { "x-api-version": "V2" } },
    [headerV2],
    null,
  );

  assert.equal(result.kind, "RESOLVED");
  if (result.kind !== "RESOLVED") return;
  assert.equal(result.version.id, "ver_2");
  assert.equal(result.source, "HEADER");
});

test("QUERY 策略命中对应版本", () => {
  const queryV3 = version({
    id: "ver_3",
    versionLabel: "2026-11",
    versionSource: "QUERY",
    queryKey: "version",
  });

  const result = resolveApiVersion({ path: "/order", query: { version: "2026-11" } }, [queryV3], null);

  assert.equal(result.kind, "RESOLVED");
  if (result.kind !== "RESOLVED") return;
  assert.equal(result.version.id, "ver_3");
});

test("多个版本同时命中返回 AMBIGUOUS（F-021）", () => {
  const headerV1 = version({
    id: "ver_1",
    versionLabel: "v1",
    versionSource: "HEADER",
    headerKey: "X-API-Version",
  });
  const queryV2 = version({
    id: "ver_2",
    versionLabel: "v2",
    versionSource: "QUERY",
    queryKey: "version",
  });

  const result = resolveApiVersion(
    { path: "/order", headers: { "X-API-Version": "v1" }, query: { version: "v2" } },
    [headerV1, queryV2],
    null,
  );

  assert.equal(result.kind, "AMBIGUOUS");
  if (result.kind !== "AMBIGUOUS") return;
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.id),
    ["ver_1", "ver_2"],
  );
});

test("显式标记但无匹配版本返回 NOT_IDENTIFIED，而不是静默回退默认版本", () => {
  const result = resolveApiVersion({ path: "/api/v9/order" }, [pathV1, pathV2], pathV1);

  assert.equal(result.kind, "NOT_IDENTIFIED");
  if (result.kind !== "NOT_IDENTIFIED") return;
  assert.deepEqual(result.observed, [{ source: "PATH", value: "9" }]);
});

test("请求没有任何版本标记时回退默认版本", () => {
  const result = resolveApiVersion({ path: "/order" }, [pathV1], pathV1);

  assert.equal(result.kind, "DEFAULTED");
  if (result.kind !== "DEFAULTED") return;
  assert.equal(result.version.id, "ver_1");
});

test("没有版本标记且无默认版本返回 NO_DEFAULT", () => {
  const result = resolveApiVersion({ path: "/order" }, [pathV1], null);

  assert.equal(result.kind, "NO_DEFAULT");
});

test("命中 RETIRED 版本返回 RETIRED（对应 40405）", () => {
  const retired = version({
    id: "ver_1",
    versionLabel: "v1",
    versionRegex: "v(\\d+)",
    status: "RETIRED",
  });

  const result = resolveApiVersion({ path: "/api/v1/order" }, [retired], null);

  assert.equal(result.kind, "RETIRED");
  if (result.kind !== "RETIRED") return;
  assert.equal(result.version.id, "ver_1");
});

test("MANUAL/MEDIA_TYPE 版本不参与自动识别", () => {
  const manual = version({
    id: "ver_1",
    versionLabel: "v1",
    versionSource: "MANUAL",
    isDefault: true,
  });

  const result = resolveApiVersion({ path: "/api/v1/order" }, [manual], manual);

  assert.equal(result.kind, "DEFAULTED");
});

test("空路径返回 INVALID_REQUEST", () => {
  const result = resolveApiVersion({ path: "   " }, [pathV1], null);

  assert.equal(result.kind, "INVALID_REQUEST");
});

// ---------------------------------------------------------------------------
// 严格冲突语义（issue #7）
// ---------------------------------------------------------------------------

test("严格语义：PATH 命中 v1 但 HEADER 标记未命中任何版本 → NOT_IDENTIFIED", () => {
  const result = resolveApiVersion(
    { path: "/v1/orders", headers: { "X-API-Version": "v9" } },
    [pathV1, headerV2],
    pathV1,
  );

  assert.equal(result.kind, "NOT_IDENTIFIED");
  if (result.kind !== "NOT_IDENTIFIED") return;
  assert.deepEqual(result.observed, [
    { source: "PATH", value: "1" },
    { source: "HEADER", value: "v9" },
  ]);
});

test("严格语义：多个标记命中同一版本 → RESOLVED，不得误判为冲突", () => {
  const result = resolveApiVersion(
    { path: "/v1/orders", headers: { "X-API-Version": "1" } },
    [pathV1, headerV2],
    null,
  );

  assert.equal(result.kind, "RESOLVED");
  if (result.kind !== "RESOLVED") return;
  assert.equal(result.version.id, "ver_1");
  assert.equal(result.source, "PATH");
  assert.equal(result.extractedLabel, "1");
});

test("严格语义：多个标记命中不同版本 → AMBIGUOUS", () => {
  const result = resolveApiVersion(
    { path: "/v1/orders", headers: { "X-API-Version": "2" } },
    [pathV1, headerV2],
    null,
  );

  assert.equal(result.kind, "AMBIGUOUS");
  if (result.kind !== "AMBIGUOUS") return;
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.id),
    ["ver_1", "ver_2"],
  );
});

test("严格语义：完全无标记且有默认版本 → DEFAULTED", () => {
  const result = resolveApiVersion({ path: "/orders" }, [pathV1, headerV2], pathV1);

  assert.equal(result.kind, "DEFAULTED");
  if (result.kind !== "DEFAULTED") return;
  assert.equal(result.version.id, "ver_1");
});

test("严格语义：完全无标记且无默认版本 → NO_DEFAULT", () => {
  const result = resolveApiVersion({ path: "/orders" }, [pathV1, headerV2], null);

  assert.equal(result.kind, "NO_DEFAULT");
});

test("严格语义：只有未命中的 HEADER 标记、无 PATH 标记 → NOT_IDENTIFIED", () => {
  const result = resolveApiVersion(
    { path: "/orders", headers: { "X-API-Version": "v9" } },
    [pathV1, headerV2],
    pathV1,
  );

  assert.equal(result.kind, "NOT_IDENTIFIED");
  if (result.kind !== "NOT_IDENTIFIED") return;
  assert.deepEqual(result.observed, [{ source: "HEADER", value: "v9" }]);
});

test("严格语义：另一版本的 source 字段请求中不存在时不计入 observed", () => {
  const queryV3 = version({
    id: "ver_3",
    versionLabel: "v3",
    versionSource: "QUERY",
    queryKey: "version",
  });

  const noMarkers = resolveApiVersion({ path: "/orders" }, [pathV1, queryV3], null);
  assert.equal(noMarkers.kind, "NO_DEFAULT");

  const resolved = resolveApiVersion({ path: "/v1/orders" }, [pathV1, queryV3], null);
  assert.equal(resolved.kind, "RESOLVED");
  if (resolved.kind !== "RESOLVED") return;
  assert.equal(resolved.version.id, "ver_1");
});