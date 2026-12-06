/**
 * 版本识别能力（PRD 9.2 / F-016 / F-021）。
 *
 * 输入：一次请求的 path/headers/query，以及某 Api 下的全部候选版本与默认版本。
 * 输出：可判别的联合类型，由应用层映射为 RESOLVED / VERSION_AMBIGUOUS 等错误。
 *
 * 规则（严格冲突语义）：
 * - 先从请求中收集全部 observed 显式标记（PATH/HEADER/QUERY 按各候选版本的识别配置提取），
 *   并记录命中版本集合；
 * - 命中多个版本 → AMBIGUOUS（F-021）；
 * - 恰好命中一个版本：仅当所有 observed 标记都命中该版本时才 RESOLVED；
 *   否则仍返回 NOT_IDENTIFIED（显式标记未命中优先于「部分命中」）；
 * - 没有任何版本命中：存在 observed 标记 → NOT_IDENTIFIED；无 observed → 回退默认版本，
 *   没有默认版本 → NO_DEFAULT。
 *
 * 说明：标记值是对版本的一次显式声明，因此按归一化后的标签匹配任意候选版本，
 * 而不局限于「提供该标记 key 的版本」；同一版本被多个标记（如 path=v1 + header=1）
 * 命中时仍视为单一命中，不会误判为冲突。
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

  const observed = collectObservedMarkers(request, candidates);
  const matched = matchVersions(observed, candidates);

  if (matched.length > 1) {
    return { kind: "AMBIGUOUS", candidates: matched.map((entry) => entry.version) };
  }

  const single = matched[0];
  if (single !== undefined) {
    // 严格语义：只要存在任何未命中该版本的显式标记，就报 NOT_IDENTIFIED，
    // 即使另一个标记已经命中了唯一版本。
    if (!observed.every((marker) => markerHitsVersion(marker, single.version))) {
      return { kind: "NOT_IDENTIFIED", observed };
    }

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

/**
 * 收集请求中实际出现的显式版本标记。
 *
 * 每个可自动识别的候选版本按自身识别策略决定从哪里读取标记；请求中不存在该字段
 * （未配置 key、字段缺失或值为空）时不会产生 observed，避免把「没有的标记」当成冲突。
 */
function collectObservedMarkers(
  request: VersionIdentificationRequest,
  candidates: readonly ApiVersion[],
): ObservedVersionMarker[] {
  const observed: ObservedVersionMarker[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!isAutoIdentifiable(candidate.versionSource)) {
      continue;
    }

    const extracted = extractMarker(candidate, request);
    if (extracted === null) {
      continue;
    }

    const key = `${candidate.versionSource}\u0000${extracted}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    observed.push({ source: candidate.versionSource, value: extracted });
  }

  return observed;
}

/**
 * 把 observed 标记解析为命中版本集合。
 *
 * 标记值是调用方对版本的一次显式声明，按归一化标签匹配全部可自动识别的候选版本；
 * 同一版本被多个标记命中只记录一次（matchedVersionIds 以版本 id 去重）。
 */
function matchVersions(
  observed: readonly ObservedVersionMarker[],
  candidates: readonly ApiVersion[],
): Match[] {
  const autoCandidates = candidates.filter((candidate) =>
    isAutoIdentifiable(candidate.versionSource),
  );
  const matches = new Map<string, Match>();

  for (const marker of observed) {
    const markerLabel = normalizeVersionLabel(marker.value);
    for (const candidate of autoCandidates) {
      if (normalizeVersionLabel(candidate.versionLabel) !== markerLabel) {
        continue;
      }
      if (matches.has(candidate.id)) {
        continue;
      }
      matches.set(candidate.id, {
        version: candidate,
        source: marker.source,
        extractedLabel: marker.value,
      });
    }
  }

  return [...matches.values()];
}

function markerHitsVersion(marker: ObservedVersionMarker, version: ApiVersion): boolean {
  return normalizeVersionLabel(marker.value) === normalizeVersionLabel(version.versionLabel);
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