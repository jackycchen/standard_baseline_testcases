/**
 * Execution：一次回归执行及其结果。
 *
 * 注意：PRD 未定义 Execution 状态枚举，此处为骨架期暂定值，后续需确认。
 */
import type { AuditFields, ISODateString, JsonValue } from "./common.js";

export const EXECUTION_STATUS = {
  PENDING: "PENDING",
  RUNNING: "RUNNING",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  ERROR: "ERROR",
  CANCELLED: "CANCELLED",
} as const;

export type ExecutionStatus = (typeof EXECUTION_STATUS)[keyof typeof EXECUTION_STATUS];

export const EXECUTION_RESULT_STATUS = {
  PASSED: "PASSED",
  FAILED: "FAILED",
  ERROR: "ERROR",
  SKIPPED: "SKIPPED",
} as const;

export type ExecutionResultStatus =
  (typeof EXECUTION_RESULT_STATUS)[keyof typeof EXECUTION_RESULT_STATUS];

export type ExecutionTrigger = "WEB" | "MCP" | "CI";

export interface ExecutionResult {
  id: string;
  executionId: string;
  testCaseId: string;
  status: ExecutionResultStatus;
  durationMs?: number;
  diffCount: number;
  errorMessage?: string;
  /** 执行明细内容，后续落本地盘；骨架期为内联占位。 */
  detail?: JsonValue;
}

export interface Execution extends AuditFields {
  id: string;
  apiVersionId: string;
  baselineId: string;
  environmentId: string;
  status: ExecutionStatus;
  trigger: ExecutionTrigger;
  startedAt?: ISODateString;
  finishedAt?: ISODateString;
  results: ExecutionResult[];
}