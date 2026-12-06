/**
 * 统一 JSON 错误 envelope。
 *
 * 形状：`{ error: { code, numericCode?, message, path, details? } }`
 * - code 为稳定机器码（如 VERSION_AMBIGUOUS）；
 * - numericCode 对齐 prd.md 9.10.6（PRD 未定义的项目级错误省略）；
 * - details 仅携带可安全外泄的上下文（字段名、候选版本等）。
 */
import type { FastifyInstance } from "fastify";

import { AppError, isAppError, type AppErrorCode } from "../../app/errors.js";
import { DomainError, DomainValidationError } from "../../domain/errors.js";

export interface ApiErrorBody {
  error: {
    code: string;
    numericCode?: number;
    message: string;
    path: string;
    details?: Record<string, unknown>;
  };
}

interface NormalizedError {
  httpStatus: number;
  body: ApiErrorBody;
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const normalized = normalizeError(error, request.url);

    if (normalized.httpStatus >= 500) {
      request.log.error({ err: error }, "unhandled request error");
    }

    return reply.status(normalized.httpStatus).send(normalized.body);
  });
}

export function buildErrorBody(
  code: string,
  message: string,
  path: string,
  options: { numericCode?: number; details?: Record<string, unknown> } = {},
): ApiErrorBody {
  return {
    error: {
      code,
      ...(options.numericCode === undefined ? {} : { numericCode: options.numericCode }),
      message,
      path,
      ...(options.details === undefined ? {} : { details: options.details }),
    },
  };
}

function normalizeError(error: unknown, path: string): NormalizedError {
  if (isAppError(error)) {
    return fromAppError(error, path);
  }

  if (error instanceof DomainValidationError) {
    return fromAppError(
      new AppError("VALIDATION_ERROR", error.message, { issues: [...error.issues] }),
      path,
    );
  }

  if (error instanceof DomainError) {
    return fromAppError(new AppError("VALIDATION_ERROR", error.message, error.details), path);
  }

  const fastifyError = error as {
    validation?: Array<{ instancePath?: string; message?: string }>;
    statusCode?: number;
    message?: string;
  };

  if (Array.isArray(fastifyError.validation)) {
    return fromAppError(
      new AppError("VALIDATION_ERROR", "Request validation failed", {
        issues: fastifyError.validation.map((issue) => {
          const location = issue.instancePath === undefined || issue.instancePath === ""
            ? "(body)"
            : issue.instancePath;
          return `${location}: ${issue.message ?? "invalid value"}`;
        }),
      }),
      path,
    );
  }

  if (
    typeof fastifyError.statusCode === "number" &&
    fastifyError.statusCode >= 400 &&
    fastifyError.statusCode < 500
  ) {
    return fromAppError(
      new AppError("VALIDATION_ERROR", fastifyError.message ?? "Invalid request"),
      path,
    );
  }

  return fromAppError(new AppError("INTERNAL_ERROR"), path);
}

function fromAppError(error: AppError, path: string): NormalizedError {
  return {
    httpStatus: error.httpStatus,
    body: buildErrorBody(error.code as AppErrorCode, error.message, path, {
      ...(error.numericCode === undefined ? {} : { numericCode: error.numericCode }),
      ...(error.details === undefined ? {} : { details: error.details }),
    }),
  };
}

