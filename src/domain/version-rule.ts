/**
 * 版本识别纯函数（PRD 9.2 / F-016 / F-021）。
 *
 * 本模块只负责「从请求中提取版本标记」与「比较标签」，不做任何 I/O；
 * 候选版本的遍历与歧义判定在 capability/version-resolver 中完成。
 */
import type { ApiVersionSource } from "./api-version.js";

export interface VersionIdentificationRequest {
  /** 可选：仅用于记录，不参与当前识别规则。 */
  method?: string;
  path: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}

/**
 * 归一化版本标签：去空白、去掉数字前的单个 v/V 前缀、转小写。
 *
 * 这样 `v2`、`V2`、`2` 视为同一版本，`2026-11` 保持原样。
 */
export function normalizeVersionLabel(label: string): string {
  return label.trim().replace(/^[vV](?=\d)/, "").toLowerCase();
}

/**
 * 用 versionRegex 从请求路径中提取版本标记。
 *
 * 优先取第一个捕获组；没有捕获组时取完整匹配。正则非法或未命中返回 null。
 */
export function extractPathVersion(path: string, versionRegex: string | undefined): string | null {
  if (!versionRegex) {
    return null;
  }

  let regex: RegExp;
  try {
    regex = new RegExp(versionRegex, "i");
  } catch {
    return null;
  }

  const match = regex.exec(path);
  if (!match) {
    return null;
  }

  const value = (match[1] ?? match[0] ?? "").trim();
  return value.length === 0 ? null : value;
}

/** 大小写不敏感地读取请求头；数组值取第一个非空项。 */
export function lookupHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  key: string,
): string | null {
  if (!headers) {
    return null;
  }

  const target = key.trim().toLowerCase();
  for (const [name, rawValue] of Object.entries(headers)) {
    if (name.toLowerCase() !== target) {
      continue;
    }

    const value = firstValue(rawValue);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

/** 读取查询参数；数组值取第一个非空项。 */
export function lookupQuery(
  query: Record<string, string | string[] | undefined> | undefined,
  key: string,
): string | null {
  if (!query) {
    return null;
  }

  return firstValue(query[key]);
}

/** 判断某个版本的识别规则是否配置完整；未配置的版本不会参与自动识别。 */
export function isAutoIdentifiable(source: ApiVersionSource): boolean {
  return source === "PATH" || source === "HEADER" || source === "QUERY";
}

function firstValue(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}