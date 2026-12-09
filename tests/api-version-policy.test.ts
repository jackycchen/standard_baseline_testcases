import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainValidationError,
  mergeApiVersionUpdate,
  validateCreateApiVersionInput,
  type ApiVersion,
} from "../src/domain/index.js";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

function existingVersion(overrides: Partial<ApiVersion> = {}): ApiVersion {
  return {
    id: "ver_1",
    apiId: "api_1",
    versionLabel: "v1",
    versionSource: "PATH",
    status: "DRAFT",
    isDefault: false,
    compatibility: "UNKNOWN",
    versionRegex: "v(\\d+)",
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function issuesOf(action: () => unknown): readonly string[] {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof DomainValidationError);
    assert.equal(error.code, "VALIDATION_ERROR");
    return error.issues;
  }
  assert.fail("expected DomainValidationError");
}

test("创建版本：默认 DRAFT、默认非默认版本、标签归一化可识别", () => {
  const result = validateCreateApiVersionInput({
    versionLabel: " v2 ",
    versionSource: "PATH",
    versionRegex: "v(\\d+)",
  });

  assert.equal(result.config.versionLabel, "v2");
  assert.equal(result.config.compatibility, "UNKNOWN");
  assert.equal(result.isDefault, false);
});

test("创建版本：非 DRAFT 初始状态被拒绝", () => {
  const issues = issuesOf(() =>
    validateCreateApiVersionInput({
      versionLabel: "v2",
      versionSource: "MANUAL",
      status: "ACTIVE" as never,
    }),
  );

  assert.ok(issues.some((issue) => issue.includes("DRAFT")));
});

test("创建版本：PATH/HEADER/QUERY 必须配置对应识别字段", () => {
  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({ versionLabel: "v2", versionSource: "PATH" }),
    ).some((issue) => issue.includes("versionRegex")),
  );

  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({ versionLabel: "v2", versionSource: "HEADER" }),
    ).some((issue) => issue.includes("headerKey")),
  );

  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({ versionLabel: "v2", versionSource: "QUERY" }),
    ).some((issue) => issue.includes("queryKey")),
  );
});

test("创建版本：非法正则、非法 Header 键与非法媒体类型被拒绝", () => {
  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({
        versionLabel: "v2",
        versionSource: "PATH",
        versionRegex: "([",
      }),
    ).some((issue) => issue.includes("valid regular expression")),
  );

  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({
        versionLabel: "v2",
        versionSource: "HEADER",
        headerKey: "bad header",
      }),
    ).some((issue) => issue.includes("HTTP header token")),
  );

  assert.ok(
    issuesOf(() =>
      validateCreateApiVersionInput({
        versionLabel: "v2",
        versionSource: "MEDIA_TYPE",
        mediaType: "not-a-media-type",
      }),
    ).some((issue) => issue.includes("type/subtype")),
  );
});

test("创建版本：非 UNKNOWN 兼容性必须声明 previousVersionId", () => {
  const issues = issuesOf(() =>
    validateCreateApiVersionInput({
      versionLabel: "v2",
      versionSource: "MANUAL",
      compatibility: "BREAKING",
    }),
  );

  assert.ok(issues.some((issue) => issue.includes("previousVersionId")));

  const ok = validateCreateApiVersionInput({
    versionLabel: "v2",
    versionSource: "MANUAL",
    compatibility: "BREAKING",
    previousVersionId: "ver_1",
  });
  assert.equal(ok.config.compatibility, "BREAKING");
  assert.equal(ok.config.previousVersionId, "ver_1");
});

test("创建版本：非法标签字符被拒绝", () => {
  for (const versionLabel of ["", "v 1", "-v1", "v1/beta"]) {
    assert.throws(
      () =>
        validateCreateApiVersionInput({
          versionLabel,
          versionSource: "MANUAL",
        }),
      (error: unknown) => error instanceof DomainValidationError,
      versionLabel,
    );
  }
});

test("更新版本：合并配置后可切换识别策略与清空 previousVersionId", () => {
  const updated = mergeApiVersionUpdate(existingVersion(), {
    versionSource: "HEADER",
    headerKey: "X-API-Version",
    versionRegex: null,
    previousVersionId: null,
  });

  assert.equal(updated.versionSource, "HEADER");
  assert.equal(updated.headerKey, "X-API-Version");
  assert.equal(updated.versionRegex, undefined);
  assert.equal(updated.previousVersionId, undefined);
});

test("更新版本：保留兼容性时必须保留 previousVersionId", () => {
  const breaking = existingVersion({
    compatibility: "BREAKING",
    previousVersionId: "ver_0",
  });

  assert.throws(
    () => mergeApiVersionUpdate(breaking, { previousVersionId: null }),
    (error: unknown) =>
      error instanceof DomainValidationError &&
      error.issues.some((issue) => issue.includes("previousVersionId")),
  );
});