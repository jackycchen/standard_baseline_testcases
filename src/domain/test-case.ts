/**
 * TestCase：归属 ApiVersion 的标准测试用例。
 * 请求/响应规格保持与具体执行引擎解耦，仅描述报文本身。
 */
import type { AuditFields, JsonValue } from "./common.js";
import type { TestCaseVersion } from "./test-case-version.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS" | "TRACE";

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

/** 用例草稿状态，取自 PRD 8.1 / 用例管理章节的骨架期占位。 */
export const TEST_CASE_DRAFT_STATUS = {
  DRAFT: "DRAFT",
  PENDING_REVIEW: "PENDING_REVIEW",
  ADOPTED: "ADOPTED",
  DEPRECATED: "DEPRECATED",
} as const;

export type TestCaseDraftStatus =
  (typeof TEST_CASE_DRAFT_STATUS)[keyof typeof TEST_CASE_DRAFT_STATUS];

export interface TestCase extends AuditFields {
  id: string;
  apiVersionId: string;
  name: string;
  description?: string;
  request: HttpRequestSpec;
  expectedResponse: HttpResponseSpec;
  status: TestCaseDraftStatus;
  enabled: boolean;
  tags: string[];
  /** 指向 TestCaseVersion 的当前版本。 */
  currentVersionId?: TestCaseVersion["id"];
}