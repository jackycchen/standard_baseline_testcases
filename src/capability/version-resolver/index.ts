/**
 * 版本识别能力（PRD 9.2 / F-016 / F-021）。
 *
 * 输入：一次请求的 path/headers/query，以及某 Api 下的全部候选版本与默认版本。
 * 输出：可判别的联合类型，由应用层映射为 RESOLVED / VERSION_AMBIGUOUS 等错误。
 *
 * 规则：
 * - PATH/HEADER/QUERY 三种策略提取出的标记与版本标签（归一化后）比较；
 * - 命中多个版本 → AMBIGUOUS（F-021）；
 * - 请求显式携带了标记但无版本匹配 → NOT_IDENTIFIED（明确错误，不静默回退）；
 * - 请求完全未携带版本标记 → 回退默认版本；没有默认版本 → NO_DEFAULT。
 */
import type { ApiVersion, ApiVersionSource } from "../../domain/api-version.js";
import {
  extractPathVersion,
  isAutoIdentifiable,
  lookupHeader,
  lookupQuery,
  normalizeVersionLabel,
  type VersionIdentificationRequest,
} from "../../domain/version-rule.js";

export interface ObservedVersionMarker {
  source: ApiVersionSource;
  value: string;
}

export type VersionResolution =
  | {
      kind: "RESOLVED";
      version: ApiVersion;
      source: ApiVersionSource;
      extractedLabel: string;
    }
  | { kind: "DEFAULTED"; version: ApiVersion }
  | {
      kind: "RETIRED";
      version: ApiVersion;
      source: ApiVersionSource | null;
      extractedLabel: string | null;
    }
  | { kind: "AMBIGUOUS"; candidates: ApiVersion[] }
  | { kind: "NOT_IDENTIFIED"; observed: ObservedVersionMarker[] }
  | { kind: "NO_DEFAULT" }
  | { kind: "INVALID_REQUEST"; reason: string };

interface Match {
  version: ApiVersion;
  source: ApiVersionSource;
  extractedLabel: string;
}

export function resolveApiVersion(
  request: VersionIdentificationRequest,
  candidates: readonly ApiVersion[],
  defaultVersion: ApiVersion | null | undefined,
): VersionResolution {
  if (typeof request.path !== "string" || request.path.trim().length === 0) {
    return { kind: "INVALID_REQUEST", reason: "path is required for version identification" };
  }

  const observed: ObservedVersionMarker[] = [];
  const matches = new Map<string, Match>();

  for (const candidate of candidates) {
    if (!isAutoIdentifiable(candidate.versionSource)) {
      continue;
    }

    const extracted = extractMarker(candidate, request);
    if (extracted === null) {
      continue;
    }

    const alreadyObserved = observed.some(
      (marker) => marker.source === candidate.versionSource && marker.value === extracted,
    );
    if (!alreadyObserved) {
      observed.push({ source: candidate.versionSource, value: extracted });
    }
    if (normalizeVersionLabel(extracted) !== normalizeVersionLabel(candidate.versionLabel)) {
      continue;
    }

    if (!matches.has(candidate.id)) {
      matches.set(candidate.id, {
        version: candidate,
        source: candidate.versionSource,
        extractedLabel: extracted,
      });
    }
  }

  const matched = [...matches.values()];
  if (matched.length > 1) {
    return { kind: "AMBIGUOUS", candidates: matched.map((entry) => entry.version) };
  }

  const single = matched[0];
  if (single !== undefined) {
    if (single.version.status === "RETIRED") {
      return {
        kind: "RETIRED",
        version: single.version,
        source: single.source,
        extractedLabel: single.extractedLabel,
      };
    }

    return {
      kind: "RESOLVED",
      version: single.version,
      source: single.source,
      extractedLabel: single.extractedLabel,
    };
  }

  if (observed.length > 0) {
    return { kind: "NOT_IDENTIFIED", observed };
  }

  if (defaultVersion === null || defaultVersion === undefined) {
    return { kind: "NO_DEFAULT" };
  }

  if (defaultVersion.status === "RETIRED") {
    return { kind: "RETIRED", version: defaultVersion, source: null, extractedLabel: null };
  }

  return { kind: "DEFAULTED", version: defaultVersion };
}

function extractMarker(
  candidate: ApiVersion,
  request: VersionIdentificationRequest,
): string | null {
  switch (candidate.versionSource) {
    case "PATH":
      return extractPathVersion(request.path, candidate.versionRegex);
    case "HEADER":
      return candidate.headerKey === undefined
        ? null
        : lookupHeader(request.headers, candidate.headerKey);
    case "QUERY":
      return candidate.queryKey === undefined
        ? null
        : lookupQuery(request.query, candidate.queryKey);
    default:
      return null;
  }
}