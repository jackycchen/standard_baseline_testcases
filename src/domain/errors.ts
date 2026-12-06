/**
 * 领域层错误。
 *
 * 领域层只关心「规则被违反」，不感知 HTTP 状态码；应用层负责把
 * `DomainError.code` 映射为统一的 REST 错误码与状态码。
 */

export type DomainErrorDetails = Record<string, unknown>;

export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: DomainErrorDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** 输入未通过领域不变量校验；`issues` 收集全部问题，便于一次性反馈。 */
export class DomainValidationError extends DomainError {
  readonly issues: readonly string[];

  constructor(issues: readonly string[], message = "Validation failed") {
    super("VALIDATION_ERROR", message, { issues: [...issues] });
    this.issues = Object.freeze([...issues]);
  }
}

/** 同一作用域内出现重复业务标识（如同名版本标签、同标识接口）。 */
export class DomainConflictError extends DomainError {
  constructor(
    override readonly code: string,
    message: string,
    details?: DomainErrorDetails,
  ) {
    super(code, message, details);
  }
}