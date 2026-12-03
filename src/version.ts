/**
 * 运行时版本号。
 *
 * 构建产物位于 dist/，源码位于 src/，两者相对根目录的层级一致，
 * 因此 `../package.json` 在 `node dist/index.js` 与 `tsx src/...` 下都成立。
 * 读取失败时降级为 0.0.0，避免健康检查因打包方式差异而不可用。
 */
import { readFileSync } from "node:fs";

export const FALLBACK_VERSION = "0.0.0";

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.version === "string" && parsed.version.length > 0) {
      return parsed.version;
    }
  } catch {
    // 忽略：版本号不是启动的前置条件。
  }

  return FALLBACK_VERSION;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const APP_VERSION: string = readPackageVersion();