/**
 * TestCase：归属 ApiVersion 的标准测试用例（PRD 9.4 F-050 / F-053）。
 *
 * 请求/响应规格保持与具体执行引擎解耦，仅描述报文本身。TestCase 上的
 * 内容字段是当前版本的投影，历史内容只保存在不可变的 TestCaseVersion 中。
 */
import type { AuditFields, ISODateString, JsonValue } from "./common.js";
import type { ApiMethod } from "./api.js";
import type { TestCaseStatus } from "./test-case-status.js";

export type HttpMethod = ApiMethod;

export interface HttpRequestSpec {
  method: HttpMethod;
  path: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: JsonValue;
}

export interface HttpResponseSpec {
  statusCode: number;
  headers?: Record<string, string>;
  body?: JsonValue;
  /** 允许的最大耗时（毫秒），用于后续性能断言。 */
  maxLatencyMs?: number;
}

/** 用例优先级；PRD 未定义枚举，采用 P0–P3（默认 P2）。 */
export const TEST_CASE_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;

export type TestCasePriority = (typeof TEST_CASE_PRIORITIES)[number];

export const DEFAULT_TEST_CASE_PRIORITY: TestCasePriority = "P2";

/** provenance 来源：人工创建、Agent 生成、跨版本克隆（F-059 / F-060）。 */
export const TEST_CASE_PROVENANCE_SOURCES = ["manual", "agent", "clone"] as const;

export type TestCaseProvenanceSource = (typeof TEST_CASE_PROVENANCE_SOURCES)[number];

export interface TestCaseProvenance {
  source: TestCaseProvenanceSource;
  createdBy: string;
  agentId?: string;
  model?: string;
  promptVersion?: string;
  /** Agent 生成置信度，取值 0–1。 */
  confidence?: number;
  generatedAt?: ISODateString;
  clonedFrom?: {
    caseId: string;
    versionId: string;
  };
}

/** 断言运算符。 */
export const TEST_CASE_ASSERTION_OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "exists",
  "notExists",
  "regex",
  "ignore",
] as const;

export type TestCaseAssertionOperator = (typeof TEST_CASE_ASSERTION_OPERATORS)[number];

export interface TestCaseAssertion {
  /** JSONPath 风格路径，例如 $.data.status。 */
  path: string;
  operator: TestCaseAssertionOperator;
  expected?: JsonValue;
  /** operator=regex 时使用的正则表达式。 */
  pattern?: string;
}

/** 匹配规则运算符，对齐 PRD 8.1 的忽略/正则等规则。 */
export const TEST_CASE_MATCH_RULES = [
  "ignore",
  "equals",
  "notEquals",
  "contains",
  "regex",
  "type",
] as const;

export type TestCaseMatchRuleKind = (typeof TEST_CASE_MATCH_RULES)[number];

export interface TestCaseMatchRule {
  path: string;
  rule: TestCaseMatchRuleKind;
  value?: JsonValue;
  /** rule=regex 时使用的正则表达式。 */
  pattern?: string;
}

/** 可编辑的用例内容；版本快照与 TestCase 当前投影共用该结构。 */
export interface TestCaseContent {
  name: string;
  description?: string;
  request: HttpRequestSpec;
  /** 前置条件，按执行顺序排列的文本描述。 */
  preconditions: string[];
  expectedResponse: HttpResponseSpec;
  assertions: TestCaseAssertion[];
  matchRules: TestCaseMatchRule[];
  priority: TestCasePriority;
  tags: string[];
  owner?: string;
  provenance: TestCaseProvenance;
}

export interface TestCase extends TestCaseContent, AuditFields {
  /** 稳定用例标识；多次修改不会改变。 */
  id: string;
  apiVersionId: string;
  status: TestCaseStatus;
  /** 当前版本 TestCaseVersion.id。 */
  currentVersionId: string;
  /** 废弃原因与时间（仅 DEPRECATED 状态存在）。 */
  deprecationReason?: string;
  deprecatedAt?: ISODateString;
}

export interface CreateTestCaseInput {
  name: string;
  description?: string | null;
  request: HttpRequestSpec;
  preconditions?: string[];
  expectedResponse: HttpResponseSpec;
  assertions?: TestCaseAssertion[];
  matchRules?: TestCaseMatchRule[];
  priority?: TestCasePriority;
  tags?: string[];
  owner?: string | null;
  provenance: TestCaseProvenance;
}

/** 更新补丁；null 用于清空 description / owner。 */
export interface UpdateTestCaseInput {
  name?: string;
  description?: string | null;
  request?: HttpRequestSpec;
  preconditions?: string[];
  expectedResponse?: HttpResponseSpec;
  assertions?: TestCaseAssertion[];
  matchRules?: TestCaseMatchRule[];
  priority?: TestCasePriority;
  tags?: string[];
  owner?: string | null;
  provenance?: TestCaseProvenance;
  /** 版本变更备注。 */
  changeReason?: string | null;
}

/** 一次修改产生的版本信息，由应用层写入 TestCaseVersion。 */
export interface TestCaseChange {
  content: TestCaseContent;
  changeReason?: string;
}
