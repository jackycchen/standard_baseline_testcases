/**
 * 应用层错误目录与 AppError。
 *
 * 错误码对齐 prd.md 9.10.6 的数字码：`code` 是稳定的机器可读名称，
 * `numericCode` 是 PRD 定义的对外数值码（PRD 未定义的项目级错误没有数值码）。
 */

export interface ErrorDefinition {
  readonly httpStatus: number;
  readonly numericCode?: number;
  readonly message: string;
}

export const ERROR_CATALOG = {
  VALIDATION_ERROR: { httpStatus: 400, numericCode: 40001, message: "Invalid request parameters" },
  NOT_FOUND: { httpStatus: 404, message: "Route not found" },
  PROJECT_NOT_FOUND: { httpStatus: 404, message: "Project not found" },
  PROJECT_ARCHIVED: { httpStatus: 409, message: "Project is archived and cannot be modified" },
  API_NOT_FOUND: { httpStatus: 404, numericCode: 40401, message: "Api not found" },
  API_VERSION_NOT_FOUND: {
    httpStatus: 404,
    numericCode: 40404,
    message: "Api version not found",
  },
  VERSION_RETIRED: {
    httpStatus: 404,
    numericCode: 40405,
    message: "Api version is retired",
  },
  VERSION_NOT_IDENTIFIED: {
    httpStatus: 404,
    numericCode: 40404,
    message: "Api version could not be identified from the request",
  },
  DUPLICATE_API: { httpStatus: 409, numericCode: 40901, message: "Api already exists" },
  DUPLICATE_VERSION: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Api version already exists",
  },
  INVALID_STATUS_TRANSITION: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Invalid ApiVersion status transition",
  },
  VERSION_NOT_DEFAULTABLE: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Only ACTIVE or DEPRECATED Api versions can be the default version",
  },
  VERSION_NOT_EDITABLE: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Only DRAFT Api versions can be modified or deleted",
  },
  VERSION_AMBIGUOUS: {
    httpStatus: 409,
    numericCode: 40902,
    message: "Api version is ambiguous; please specify the version explicitly",
  },
  CASE_NOT_FOUND: {
    httpStatus: 404,
    numericCode: 40403,
    message: "Test case not found",
  },
  CASE_NOT_EDITABLE: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Only DRAFT or ADOPTED test cases can be modified",
  },
  INVALID_CASE_TRANSITION: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Invalid TestCase status transition",
  },
  CASE_DEPRECATION_REASON_REQUIRED: {
    httpStatus: 400,
    numericCode: 40001,
    message: "A reason is required to deprecate a test case",
  },
  /**
   * provenance 在创建后只读（PRD 9.4 F-059 审计可信度）：
   * 改写 source/createdBy/clonedFrom/agentId 会破坏来源追溯，因此显式拒绝。
   */
  CASE_PROVENANCE_IMMUTABLE: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Test case provenance is immutable after creation",
  },
  /** 并发更新在有限重试后仍然冲突；客户端应以最新版本重试。 */
  CASE_UPDATE_CONFLICT: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Test case was modified concurrently; please retry",
  },
  /** 基线不存在；PRD 9.10.6 中 40402 表示「无生效基线」。 */
  BASELINE_NOT_FOUND: {
    httpStatus: 404,
    numericCode: 40402,
    message: "Baseline not found",
  },
  /** 基线至少要包含一条 ADOPTED 用例。 */
  BASELINE_EMPTY: {
    httpStatus: 400,
    numericCode: 40001,
    message: "A baseline requires at least one ADOPTED test case",
  },
  /** 发布基线必须填写变更说明（F-086）。 */
  BASELINE_NOTE_REQUIRED: {
    httpStatus: 400,
    numericCode: 40001,
    message: "A non-empty change note is required to publish a baseline",
  },
  /** 只有 ADOPTED 用例可以进入基线（F-081）。 */
  BASELINE_CASE_NOT_ADOPTED: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Only ADOPTED test cases can be included in a baseline",
  },
  /** 基线发布后冻结，任何内容/元数据修改都被拒绝。 */
  BASELINE_NOT_EDITABLE: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Published baselines are immutable",
  },
  /** 并发发布在有限重试后仍然版本号冲突。 */
  BASELINE_CONFLICT: {
    httpStatus: 409,
    numericCode: 40901,
    message: "Baseline version conflict; please retry",
  },
  INTERNAL_ERROR: { httpStatus: 500, numericCode: 50001, message: "Internal server error" },
} as const satisfies Record<string, ErrorDefinition>;

export type AppErrorCode = keyof typeof ERROR_CATALOG;

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly httpStatus: number;
  readonly numericCode: number | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: AppErrorCode, message?: string, details?: Record<string, unknown>) {
    const definition = ERROR_CATALOG[code];
    super(message ?? definition.message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = definition.httpStatus;
    this.numericCode = "numericCode" in definition ? definition.numericCode : undefined;
    this.details = details;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}