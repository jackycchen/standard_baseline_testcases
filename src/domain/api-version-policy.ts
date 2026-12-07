/**
 * ApiVersion 领域策略（PRD 7.3 / 9.2 F-015~F-019）。
 *
 * 负责版本登记的字段校验、识别规则配置校验，以及
 * 「兼容性非 UNKNOWN 时必须声明 previousVersion」这一不变量。
 * 状态机迁移由 api-version-status.ts 负责，仓库唯一性由应用层负责。
 */
import type { ApiVersion, ApiVersionCompatibility, ApiVersionSource } from "./api-version.js";
import { API_VERSION_COMPATIBILITIES, API_VERSION_SOURCES } from "./api-version.js";
import { ApiVersionStatus } from "./api-version-status.js";
import { DomainValidationError } from "./errors.js";

export const VERSION_LABEL_MAX_LENGTH = 32;
export const VERSION_PATH_PATTERN_MAX_LENGTH = 512;
export const VERSION_REGEX_MAX_LENGTH = 128;
export const VERSION_KEY_MAX_LENGTH = 64;
export const VERSION_MEDIA_TYPE_MAX_LENGTH = 128;

const VERSION_LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const HTTP_TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** 创建版本的入参；status 仅允许缺省或 DRAFT（迁移必须走专用接口）。 */
export interface CreateApiVersionInput {
  versionLabel: string;
  versionSource: ApiVersionSource;
  compatibility?: ApiVersionCompatibility;
  previousVersionId?: string | null;
  isDefault?: boolean;
  status?: ApiVersionStatus;
  pathPattern?: string | null;
  versionRegex?: string | null;
  headerKey?: string | null;
  queryKey?: string | null;
  mediaType?: string | null;
}

/** 更新版本的入参；null 表示清空可选字段。 */
export interface UpdateApiVersionInput {
  versionLabel?: string;
  versionSource?: ApiVersionSource;
  compatibility?: ApiVersionCompatibility;
  previousVersionId?: string | null;
  isDefault?: boolean;
  pathPattern?: string | null;
  versionRegex?: string | null;
  headerKey?: string | null;
  queryKey?: string | null;
  mediaType?: string | null;
}

/** 校验前的原始配置候选；null 与 undefined 都表示未配置。 */
export interface VersionConfigCandidate {
  versionLabel: string;
  versionSource: ApiVersionSource;
  compatibility: ApiVersionCompatibility;
  pathPattern?: string | null;
  versionRegex?: string | null;
  headerKey?: string | null;
  queryKey?: string | null;
  mediaType?: string | null;
  previousVersionId?: string | null;
}

/** 通过校验后的规范配置。 */
export interface ValidatedVersionConfig {
  versionLabel: string;
  versionSource: ApiVersionSource;
  compatibility: ApiVersionCompatibility;
  pathPattern?: string;
  versionRegex?: string;
  headerKey?: string;
  queryKey?: string;
  mediaType?: string;
  previousVersionId?: string;
}

export interface ValidatedCreateApiVersion {
  config: ValidatedVersionConfig;
  isDefault: boolean;
}

export function validateCreateApiVersionInput(
  input: CreateApiVersionInput,
): ValidatedCreateApiVersion {
  const issues: string[] = [];

  if (input.status !== undefined && input.status !== ApiVersionStatus.DRAFT) {
    issues.push("a new ApiVersion must start in DRAFT status");
  }
  if (input.isDefault !== undefined && typeof input.isDefault !== "boolean") {
    issues.push("isDefault must be a boolean");
  }

  const config = validateVersionConfig(
    {
      versionLabel: input.versionLabel,
      versionSource: input.versionSource,
      compatibility: input.compatibility ?? "UNKNOWN",
      pathPattern: input.pathPattern,
      versionRegex: input.versionRegex,
      headerKey: input.headerKey,
      queryKey: input.queryKey,
      mediaType: input.mediaType,
      previousVersionId: input.previousVersionId,
    },
    issues,
  );

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return { config, isDefault: input.isDefault === true };
}

/**
 * 把更新补丁合并到现有版本上并校验最终配置。
 *
 * 返回值是完整配置，调用方应整体覆盖实体上的对应字段，
 * 以便把 `previousVersionId: null` 之类的清空语义表达出来。
 */
export function mergeApiVersionUpdate(
  existing: ApiVersion,
  input: UpdateApiVersionInput,
): ValidatedVersionConfig {
  const issues: string[] = [];

  const candidate: VersionConfigCandidate = {
    versionLabel: input.versionLabel ?? existing.versionLabel,
    versionSource: input.versionSource ?? existing.versionSource,
    compatibility: input.compatibility ?? existing.compatibility,
    pathPattern: input.pathPattern !== undefined ? input.pathPattern : existing.pathPattern ?? null,
    versionRegex: input.versionRegex !== undefined ? input.versionRegex : existing.versionRegex ?? null,
    headerKey: input.headerKey !== undefined ? input.headerKey : existing.headerKey ?? null,
    queryKey: input.queryKey !== undefined ? input.queryKey : existing.queryKey ?? null,
    mediaType: input.mediaType !== undefined ? input.mediaType : existing.mediaType ?? null,
    previousVersionId:
      input.previousVersionId !== undefined
        ? input.previousVersionId
        : existing.previousVersionId ?? null,
  };

  const config = validateVersionConfig(candidate, issues);

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return config;
}

/** 校验版本识别/兼容性配置；`issues` 允许调用方追加额外问题后一次性抛出。 */
export function validateVersionConfig(
  candidate: VersionConfigCandidate,
  issues: string[] = [],
): ValidatedVersionConfig {
  const versionLabel = requireVersionLabel(candidate.versionLabel, issues);
  const versionSource = requireVersionSource(candidate.versionSource, issues);
  const compatibility = requireCompatibility(candidate.compatibility, issues);

  const pathPattern = optionalTrimmed(
    candidate.pathPattern,
    "pathPattern",
    VERSION_PATH_PATTERN_MAX_LENGTH,
    issues,
  );
  if (pathPattern !== undefined && !pathPattern.startsWith("/")) {
    issues.push("pathPattern must start with '/'");
  }

  const versionRegex = optionalTrimmed(
    candidate.versionRegex,
    "versionRegex",
    VERSION_REGEX_MAX_LENGTH,
    issues,
  );
  if (versionRegex !== undefined) {
    try {
      new RegExp(versionRegex);
    } catch {
      issues.push("versionRegex must be a valid regular expression");
    }
  }

  const headerKey = optionalTrimmed(candidate.headerKey, "headerKey", VERSION_KEY_MAX_LENGTH, issues);
  if (headerKey !== undefined && !HTTP_TOKEN_PATTERN.test(headerKey)) {
    issues.push("headerKey must be a valid HTTP header token");
  }

  const queryKey = optionalTrimmed(candidate.queryKey, "queryKey", VERSION_KEY_MAX_LENGTH, issues);
  const mediaType = optionalTrimmed(
    candidate.mediaType,
    "mediaType",
    VERSION_MEDIA_TYPE_MAX_LENGTH,
    issues,
  );
  if (mediaType !== undefined && !mediaType.includes("/")) {
    issues.push("mediaType must look like type/subtype");
  }

  const previousVersionId = optionalTrimmed(
    candidate.previousVersionId,
    "previousVersionId",
    128,
    issues,
  );

  switch (versionSource) {
    case "PATH":
      if (versionRegex === undefined) {
        issues.push("versionRegex is required when versionSource is PATH");
      }
      break;
    case "HEADER":
      if (headerKey === undefined) {
        issues.push("headerKey is required when versionSource is HEADER");
      }
      break;
    case "QUERY":
      if (queryKey === undefined) {
        issues.push("queryKey is required when versionSource is QUERY");
      }
      break;
    case "MEDIA_TYPE":
      if (mediaType === undefined) {
        issues.push("mediaType is required when versionSource is MEDIA_TYPE");
      }
      break;
    case "MANUAL":
      break;
  }

  if (compatibility !== "UNKNOWN" && previousVersionId === undefined) {
    issues.push("previousVersionId is required when compatibility is COMPATIBLE or BREAKING");
  }

  return {
    versionLabel,
    versionSource,
    compatibility,
    ...(pathPattern === undefined ? {} : { pathPattern }),
    ...(versionRegex === undefined ? {} : { versionRegex }),
    ...(headerKey === undefined ? {} : { headerKey }),
    ...(queryKey === undefined ? {} : { queryKey }),
    ...(mediaType === undefined ? {} : { mediaType }),
    ...(previousVersionId === undefined ? {} : { previousVersionId }),
  };
}

/** RETIRED 版本不可再被设为默认版本。 */
export function isDefaultEligible(status: ApiVersionStatus): boolean {
  return status !== ApiVersionStatus.RETIRED;
}

export function requireVersionLabel(raw: unknown, issues: string[]): string {
  if (typeof raw !== "string") {
    issues.push("versionLabel is required");
    return "";
  }

  const value = raw.trim();
  if (value.length === 0) {
    issues.push("versionLabel must not be empty");
  } else if (value.length > VERSION_LABEL_MAX_LENGTH) {
    issues.push(`versionLabel must be at most ${VERSION_LABEL_MAX_LENGTH} characters`);
  } else if (!VERSION_LABEL_PATTERN.test(value)) {
    issues.push("versionLabel may only contain letters, digits, '.', '_' and '-'");
  }

  return value;
}

function requireVersionSource(raw: unknown, issues: string[]): ApiVersionSource {
  if (typeof raw !== "string" || !(API_VERSION_SOURCES as readonly string[]).includes(raw)) {
    issues.push(`versionSource must be one of ${API_VERSION_SOURCES.join(", ")}`);
    return "MANUAL";
  }

  return raw as ApiVersionSource;
}

function requireCompatibility(raw: unknown, issues: string[]): ApiVersionCompatibility {
  if (typeof raw !== "string" || !(API_VERSION_COMPATIBILITIES as readonly string[]).includes(raw)) {
    issues.push(`compatibility must be one of ${API_VERSION_COMPATIBILITIES.join(", ")}`);
    return "UNKNOWN";
  }

  return raw as ApiVersionCompatibility;
}

function optionalTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string") {
    issues.push(`${field} must be a string`);
    return undefined;
  }

  const value = raw.trim();
  if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value.length === 0 ? undefined : value;
}