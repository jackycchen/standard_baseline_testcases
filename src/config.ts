/**
 * 运行时配置解析。
 *
 * 本模块只做环境变量的解析与校验，不读取 process.env 之外的任何来源，
 * 便于在测试中直接对纯函数做断言。
 */

export const DEFAULT_PORT = 3000;
export const DEFAULT_LOG_LEVEL = "info";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";

export const LOG_LEVELS: readonly LogLevel[] = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
];

/** 解析 PORT：未设置或空串时回落到 3000，非法值直接抛错（启动即失败）。 */
export function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_PORT;
  }

  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid PORT "${raw}": expected an integer between 1 and 65535`);
  }

  const port = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${raw}": expected an integer between 1 and 65535`);
  }

  return port;
}

/** 解析 LOG_LEVEL：未设置或空串时回落到 info，非法值直接抛错。 */
export function resolveLogLevel(raw: string | undefined): LogLevel {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_LOG_LEVEL;
  }

  const normalized = raw.trim().toLowerCase();
  if (!isLogLevel(normalized)) {
    throw new Error(`Invalid LOG_LEVEL "${raw}": expected one of ${LOG_LEVELS.join(", ")}`);
  }

  return normalized;
}

function isLogLevel(value: string): value is LogLevel {
  return (LOG_LEVELS as readonly string[]).includes(value);
}