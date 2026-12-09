/**
 * TestCase 领域策略（PRD 9.4 F-050 / F-053 / F-055 / F-059）。
 *
 * 负责用例字段校验、provenance 校验、更新内容合并与废弃原因校验。
 * 状态机迁移见 test-case-status.ts；版本不可变与唯一性由仓储/应用层负责。
 */
import { API_METHODS, type ApiMethod } from "./api.js";
import type {
  CreateTestCaseInput,
  HttpRequestSpec,
  HttpResponseSpec,
  TestCase,
  TestCaseAssertion,
  TestCaseAssertionOperator,
  TestCaseContent,
  TestCaseMatchRule,
  TestCaseMatchRuleKind,
  TestCasePriority,
  TestCaseProvenance,
  TestCaseProvenanceSource,
  UpdateTestCaseInput,
} from "./test-case.js";
import {
  DEFAULT_TEST_CASE_PRIORITY,
  TEST_CASE_ASSERTION_OPERATORS,
  TEST_CASE_MATCH_RULES,
  TEST_CASE_PRIORITIES,
  TEST_CASE_PROVENANCE_SOURCES,
} from "./test-case.js";
import { DomainValidationError } from "./errors.js";

export const CASE_NAME_MAX_LENGTH = 128;
export const CASE_DESCRIPTION_MAX_LENGTH = 1000;
export const CASE_OWNER_MAX_LENGTH = 64;
export const CASE_TAG_MAX_LENGTH = 32;
export const CASE_TAGS_MAX_COUNT = 20;
export const CASE_PRECONDITIONS_MAX_COUNT = 50;
export const CASE_PRECONDITION_MAX_LENGTH = 512;
export const CASE_ASSERTIONS_MAX_COUNT = 100;
export const CASE_MATCH_RULES_MAX_COUNT = 100;
export const CASE_RULE_PATH_MAX_LENGTH = 512;
export const CASE_REQUEST_PATH_MAX_LENGTH = 2048;
export const CASE_HEADER_NAME_MAX_LENGTH = 128;
export const CASE_HEADER_VALUE_MAX_LENGTH = 4096;
export const CASE_CHANGE_REASON_MAX_LENGTH = 500;
export const CASE_DEPRECATION_REASON_MAX_LENGTH = 500;
export const CASE_CREATED_BY_MAX_LENGTH = 64;
export const CASE_PROVENANCE_FIELD_MAX_LENGTH = 128;

const HTTP_TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** 创建用例：校验并返回完整内容（apiVersionId 由应用层按作用域绑定）。 */
export function validateCreateTestCaseInput(input: CreateTestCaseInput): TestCaseContent {
  const issues: string[] = [];

  const content = normalizeContent(
    {
      name: input.name,
      description: input.description ?? null,
      request: input.request,
      preconditions: input.preconditions,
      expectedResponse: input.expectedResponse,
      assertions: input.assertions,
      matchRules: input.matchRules,
      priority: input.priority,
      tags: input.tags,
      owner: input.owner ?? null,
      provenance: input.provenance,
    },
    issues,
  );

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return content;
}

/**
 * 把更新补丁合并到既有内容上并重新校验。
 *
 * `undefined` 表示保留原值，`null` 只用于 description / owner 的清空语义。
 * 返回值是完整内容，应用层据此追加新的不可变版本。
 */
export function mergeTestCaseContent(
  existing: TestCase,
  input: UpdateTestCaseInput,
): TestCaseContent {
  const issues: string[] = [];

  const content = normalizeContent(
    {
      name: input.name ?? existing.name,
      description:
        input.description !== undefined ? input.description : existing.description ?? null,
      request: input.request ?? existing.request,
      preconditions: input.preconditions ?? existing.preconditions,
      expectedResponse: input.expectedResponse ?? existing.expectedResponse,
      assertions: input.assertions ?? existing.assertions,
      matchRules: input.matchRules ?? existing.matchRules,
      priority: input.priority ?? existing.priority,
      tags: input.tags ?? existing.tags,
      owner: input.owner !== undefined ? input.owner : existing.owner ?? null,
      provenance: input.provenance ?? existing.provenance,
    },
    issues,
  );

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return content;
}

/** 废弃原因必填（F-055）；空白字符串与缺失同样处理。 */
export function requireCaseDeprecationReason(raw: unknown): string {
  const issues: string[] = [];
  const reason = requireTrimmed(
    raw,
    "reason",
    CASE_DEPRECATION_REASON_MAX_LENGTH,
    issues,
  );

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return reason;
}

/** 校验可选的版本变更备注。 */
export function normalizeCaseChangeReason(raw: unknown): string | undefined {
  const issues: string[] = [];
  const reason = optionalTrimmed(raw, "changeReason", CASE_CHANGE_REASON_MAX_LENGTH, issues);

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return reason;
}

interface ContentCandidate {
  name: unknown;
  description: unknown;
  request: unknown;
  preconditions: unknown;
  expectedResponse: unknown;
  assertions: unknown;
  matchRules: unknown;
  priority: unknown;
  tags: unknown;
  owner: unknown;
  provenance: unknown;
}

function normalizeContent(candidate: ContentCandidate, issues: string[]): TestCaseContent {
  const name = requireTrimmed(candidate.name, "name", CASE_NAME_MAX_LENGTH, issues);
  const description = optionalTrimmed(
    candidate.description,
    "description",
    CASE_DESCRIPTION_MAX_LENGTH,
    issues,
  );
  const request = normalizeRequest(candidate.request, issues);
  const preconditions = normalizePreconditions(candidate.preconditions, issues);
  const expectedResponse = normalizeResponse(candidate.expectedResponse, issues);
  const assertions = normalizeAssertions(candidate.assertions, issues);
  const matchRules = normalizeMatchRules(candidate.matchRules, issues);
  const priority = normalizePriority(candidate.priority, issues);
  const tags = normalizeTags(candidate.tags, issues);
  const owner = optionalTrimmed(candidate.owner, "owner", CASE_OWNER_MAX_LENGTH, issues);
  const provenance = normalizeProvenance(candidate.provenance, issues);

  return {
    name,
    request,
    preconditions,
    expectedResponse,
    assertions,
    matchRules,
    priority,
    tags,
    provenance,
    ...(description === undefined ? {} : { description }),
    ...(owner === undefined ? {} : { owner }),
  };
}

function normalizeRequest(raw: unknown, issues: string[]): HttpRequestSpec {
  if (!isPlainObject(raw)) {
    issues.push("request must be an object");
    return { method: "GET", path: "" };
  }

  const method = normalizeMethod(raw.method, issues);
  const path = requireTrimmed(raw.path, "request.path", CASE_REQUEST_PATH_MAX_LENGTH, issues);
  if (path.length > 0 && !path.startsWith("/")) {
    issues.push("request.path must start with '/'");
  }

  const headers = normalizeStringRecord(raw.headers, "request.headers", issues);
  const query = normalizeStringRecord(raw.query, "request.query", issues, {
    requireTokenNames: false,
  });

  if (raw.body !== undefined) {
    assertJsonValue(raw.body, "request.body", issues);
  }

  return {
    method,
    path,
    ...(headers === undefined ? {} : { headers }),
    ...(query === undefined ? {} : { query }),
    ...(raw.body === undefined ? {} : { body: raw.body as HttpRequestSpec["body"] }),
  };
}

function normalizeResponse(raw: unknown, issues: string[]): HttpResponseSpec {
  if (!isPlainObject(raw)) {
    issues.push("expectedResponse must be an object");
    return { statusCode: 200 };
  }

  const statusCode = normalizeStatusCode(raw.statusCode, issues);
  const headers = normalizeStringRecord(raw.headers, "expectedResponse.headers", issues);

  if (raw.body !== undefined) {
    assertJsonValue(raw.body, "expectedResponse.body", issues);
  }

  let maxLatencyMs: number | undefined;
  if (raw.maxLatencyMs !== undefined) {
    if (
      typeof raw.maxLatencyMs !== "number" ||
      !Number.isInteger(raw.maxLatencyMs) ||
      raw.maxLatencyMs <= 0 ||
      raw.maxLatencyMs > 600_000
    ) {
      issues.push("expectedResponse.maxLatencyMs must be an integer between 1 and 600000");
    } else {
      maxLatencyMs = raw.maxLatencyMs;
    }
  }

  return {
    statusCode,
    ...(headers === undefined ? {} : { headers }),
    ...(raw.body === undefined ? {} : { body: raw.body as HttpResponseSpec["body"] }),
    ...(maxLatencyMs === undefined ? {} : { maxLatencyMs }),
  };
}

function normalizeStatusCode(raw: unknown, issues: string[]): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 100 ||
    raw > 599
  ) {
    issues.push("expectedResponse.statusCode must be an integer between 100 and 599");
    return 200;
  }

  return raw;
}

function normalizeMethod(raw: unknown, issues: string[]): ApiMethod {
  if (typeof raw !== "string" || !(API_METHODS as readonly string[]).includes(raw)) {
    issues.push(`request.method must be one of ${API_METHODS.join(", ")}`);
    return "GET";
  }

  return raw as ApiMethod;
}

function normalizeStringRecord(
  raw: unknown,
  field: string,
  issues: string[],
  options: { requireTokenNames?: boolean } = {},
): Record<string, string> | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    issues.push(`${field} must be an object of string values`);
    return undefined;
  }

  const requireTokenNames = options.requireTokenNames ?? true;
  const normalized: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key.length === 0) {
      issues.push(`${field} must not contain empty keys`);
      continue;
    }
    if (key.length > CASE_HEADER_NAME_MAX_LENGTH) {
      issues.push(`${field} keys must be at most ${CASE_HEADER_NAME_MAX_LENGTH} characters`);
      continue;
    }
    if (requireTokenNames && !HTTP_TOKEN_PATTERN.test(key)) {
      issues.push(`${field} key "${key}" must be a valid HTTP header token`);
      continue;
    }
    if (typeof rawValue !== "string") {
      issues.push(`${field} values must be strings`);
      continue;
    }
    if (rawValue.length > CASE_HEADER_VALUE_MAX_LENGTH) {
      issues.push(`${field} values must be at most ${CASE_HEADER_VALUE_MAX_LENGTH} characters`);
      continue;
    }
    normalized[key] = rawValue;
  }

  return normalized;
}

function normalizePreconditions(raw: unknown, issues: string[]): string[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    issues.push("preconditions must be an array of strings");
    return [];
  }
  if (raw.length > CASE_PRECONDITIONS_MAX_COUNT) {
    issues.push(`preconditions must contain at most ${CASE_PRECONDITIONS_MAX_COUNT} items`);
  }

  const preconditions: string[] = [];
  for (const item of raw) {
    const value = requireTrimmed(item, "preconditions item", CASE_PRECONDITION_MAX_LENGTH, issues);
    if (value.length > 0) {
      preconditions.push(value);
    }
  }

  return preconditions;
}

function normalizeAssertions(raw: unknown, issues: string[]): TestCaseAssertion[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    issues.push("assertions must be an array");
    return [];
  }
  if (raw.length > CASE_ASSERTIONS_MAX_COUNT) {
    issues.push(`assertions must contain at most ${CASE_ASSERTIONS_MAX_COUNT} items`);
  }

  const assertions: TestCaseAssertion[] = [];
  for (const [index, item] of raw.entries()) {
    const field = `assertions[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(`${field} must be an object`);
      continue;
    }

    const path = requireRulePath(item.path, `${field}.path`, issues);
    const operator = normalizeAssertionOperator(item.operator, `${field}.operator`, issues);

    if (
      (operator === "equals" || operator === "notEquals" || operator === "contains") &&
      item.expected === undefined
    ) {
      issues.push(`${field}.expected is required for operator ${operator}`);
    }
    if (item.expected !== undefined) {
      assertJsonValue(item.expected, `${field}.expected`, issues);
    }

    let pattern: string | undefined;
    if (operator === "regex") {
      pattern = requireRegex(item.pattern, `${field}.pattern`, issues);
    }

    assertions.push({
      path,
      operator,
      ...(item.expected === undefined
        ? {}
        : { expected: item.expected as TestCaseAssertion["expected"] }),
      ...(pattern === undefined ? {} : { pattern }),
    });
  }

  return assertions;
}

function normalizeMatchRules(raw: unknown, issues: string[]): TestCaseMatchRule[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    issues.push("matchRules must be an array");
    return [];
  }
  if (raw.length > CASE_MATCH_RULES_MAX_COUNT) {
    issues.push(`matchRules must contain at most ${CASE_MATCH_RULES_MAX_COUNT} items`);
  }

  const rules: TestCaseMatchRule[] = [];
  for (const [index, item] of raw.entries()) {
    const field = `matchRules[${index}]`;
    if (!isPlainObject(item)) {
      issues.push(`${field} must be an object`);
      continue;
    }

    const path = requireRulePath(item.path, `${field}.path`, issues);
    const rule = normalizeMatchRule(item.rule, `${field}.rule`, issues);

    if (
      (rule === "equals" || rule === "notEquals" || rule === "contains") &&
      item.value === undefined
    ) {
      issues.push(`${field}.value is required for rule ${rule}`);
    }
    if (item.value !== undefined) {
      assertJsonValue(item.value, `${field}.value`, issues);
    }

    let pattern: string | undefined;
    if (rule === "regex") {
      pattern = requireRegex(item.pattern, `${field}.pattern`, issues);
    }

    rules.push({
      path,
      rule,
      ...(item.value === undefined
        ? {}
        : { value: item.value as TestCaseMatchRule["value"] }),
      ...(pattern === undefined ? {} : { pattern }),
    });
  }

  return rules;
}

function requireRulePath(raw: unknown, field: string, issues: string[]): string {
  const path = requireTrimmed(raw, field, CASE_RULE_PATH_MAX_LENGTH, issues);
  if (path.length > 0 && !path.startsWith("$")) {
    issues.push(`${field} must be a JSONPath starting with '$'`);
  }
  return path;
}

function normalizeAssertionOperator(
  raw: unknown,
  field: string,
  issues: string[],
): TestCaseAssertionOperator {
  if (
    typeof raw !== "string" ||
    !(TEST_CASE_ASSERTION_OPERATORS as readonly string[]).includes(raw)
  ) {
    issues.push(`${field} must be one of ${TEST_CASE_ASSERTION_OPERATORS.join(", ")}`);
    return "equals";
  }
  return raw as TestCaseAssertionOperator;
}

function normalizeMatchRule(
  raw: unknown,
  field: string,
  issues: string[],
): TestCaseMatchRuleKind {
  if (typeof raw !== "string" || !(TEST_CASE_MATCH_RULES as readonly string[]).includes(raw)) {
    issues.push(`${field} must be one of ${TEST_CASE_MATCH_RULES.join(", ")}`);
    return "equals";
  }
  return raw as TestCaseMatchRuleKind;
}

function requireRegex(raw: unknown, field: string, issues: string[]): string {
  const pattern = requireTrimmed(raw, field, CASE_RULE_PATH_MAX_LENGTH, issues);
  if (pattern.length > 0) {
    try {
      new RegExp(pattern);
    } catch {
      issues.push(`${field} must be a valid regular expression`);
    }
  }
  return pattern;
}

function normalizePriority(raw: unknown, issues: string[]): TestCasePriority {
  if (raw === undefined || raw === null) {
    return DEFAULT_TEST_CASE_PRIORITY;
  }
  if (typeof raw !== "string" || !(TEST_CASE_PRIORITIES as readonly string[]).includes(raw)) {
    issues.push(`priority must be one of ${TEST_CASE_PRIORITIES.join(", ")}`);
    return DEFAULT_TEST_CASE_PRIORITY;
  }
  return raw as TestCasePriority;
}

function normalizeTags(raw: unknown, issues: string[]): string[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    issues.push("tags must be an array of strings");
    return [];
  }
  if (raw.length > CASE_TAGS_MAX_COUNT) {
    issues.push(`tags must contain at most ${CASE_TAGS_MAX_COUNT} items`);
  }

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      issues.push("tags must be an array of strings");
      continue;
    }
    const tag = item.trim();
    if (tag.length === 0) {
      issues.push("tags must not contain empty values");
      continue;
    }
    if (tag.length > CASE_TAG_MAX_LENGTH) {
      issues.push(`each tag must be at most ${CASE_TAG_MAX_LENGTH} characters`);
      continue;
    }
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }

  return tags;
}

function normalizeProvenance(raw: unknown, issues: string[]): TestCaseProvenance {
  if (!isPlainObject(raw)) {
    issues.push("provenance is required and must be an object");
    return { source: "manual", createdBy: "" };
  }

  const source = normalizeProvenanceSource(raw.source, issues);
  const createdBy = requireTrimmed(
    raw.createdBy,
    "provenance.createdBy",
    CASE_CREATED_BY_MAX_LENGTH,
    issues,
  );

  const agentId = optionalTrimmed(
    raw.agentId,
    "provenance.agentId",
    CASE_PROVENANCE_FIELD_MAX_LENGTH,
    issues,
  );
  const model = optionalTrimmed(
    raw.model,
    "provenance.model",
    CASE_PROVENANCE_FIELD_MAX_LENGTH,
    issues,
  );
  const promptVersion = optionalTrimmed(
    raw.promptVersion,
    "provenance.promptVersion",
    CASE_PROVENANCE_FIELD_MAX_LENGTH,
    issues,
  );

  let confidence: number | undefined;
  if (raw.confidence !== undefined) {
    if (
      typeof raw.confidence !== "number" ||
      !Number.isFinite(raw.confidence) ||
      raw.confidence < 0 ||
      raw.confidence > 1
    ) {
      issues.push("provenance.confidence must be a number between 0 and 1");
    } else {
      confidence = raw.confidence;
    }
  }

  const generatedAt = optionalTrimmed(
    raw.generatedAt,
    "provenance.generatedAt",
    CASE_PROVENANCE_FIELD_MAX_LENGTH,
    issues,
  );

  let clonedFrom: TestCaseProvenance["clonedFrom"];
  if (raw.clonedFrom !== undefined) {
    if (!isPlainObject(raw.clonedFrom)) {
      issues.push("provenance.clonedFrom must be an object");
    } else {
      const caseId = requireTrimmed(
        raw.clonedFrom.caseId,
        "provenance.clonedFrom.caseId",
        CASE_PROVENANCE_FIELD_MAX_LENGTH,
        issues,
      );
      const versionId = requireTrimmed(
        raw.clonedFrom.versionId,
        "provenance.clonedFrom.versionId",
        CASE_PROVENANCE_FIELD_MAX_LENGTH,
        issues,
      );
      clonedFrom = { caseId, versionId };
    }
  }

  return {
    source,
    createdBy,
    ...(agentId === undefined ? {} : { agentId }),
    ...(model === undefined ? {} : { model }),
    ...(promptVersion === undefined ? {} : { promptVersion }),
    ...(confidence === undefined ? {} : { confidence }),
    ...(generatedAt === undefined ? {} : { generatedAt }),
    ...(clonedFrom === undefined ? {} : { clonedFrom }),
  };
}

function normalizeProvenanceSource(raw: unknown, issues: string[]): TestCaseProvenanceSource {
  if (
    typeof raw !== "string" ||
    !(TEST_CASE_PROVENANCE_SOURCES as readonly string[]).includes(raw)
  ) {
    issues.push(`provenance.source must be one of ${TEST_CASE_PROVENANCE_SOURCES.join(", ")}`);
    return "manual";
  }
  return raw as TestCaseProvenanceSource;
}

/** 递归校验 JSON 值（不含 undefined / 函数 / 循环引用）。 */
function assertJsonValue(raw: unknown, field: string, issues: string[], depth = 0): void {
  if (depth > 64) {
    issues.push(`${field} must not be nested more than 64 levels`);
    return;
  }

  if (
    raw === null ||
    typeof raw === "string" ||
    typeof raw === "boolean" ||
    (typeof raw === "number" && Number.isFinite(raw))
  ) {
    return;
  }

  if (Array.isArray(raw)) {
    for (const item of raw) {
      assertJsonValue(item, field, issues, depth + 1);
    }
    return;
  }

  if (isPlainObject(raw)) {
    for (const value of Object.values(raw)) {
      assertJsonValue(value, field, issues, depth + 1);
    }
    return;
  }

  issues.push(`${field} must be a JSON value`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string {
  if (typeof raw !== "string") {
    issues.push(`${field} is required`);
    return "";
  }

  const value = raw.trim();
  if (value.length === 0) {
    issues.push(`${field} must not be empty`);
  } else if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value;
}

function optionalTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string") {
    issues.push(`${field} must be a string`);
    return undefined;
  }

  const value = raw.trim();
  if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value.length === 0 ? undefined : value;
}
