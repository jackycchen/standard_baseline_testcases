/**
 * Api：逻辑接口，业务身份跨版本稳定。
 * 对应 prd.md 7.3「两级模型」中的逻辑接口层，以及 9.2 F-010 的唯一标识
 * 「服务 + 方法 + 路径模式」。
 */
import type { AuditFields } from "./common.js";
import { DomainValidationError } from "./errors.js";

/** PRD 9.2 版本识别与用例请求共用的一组 HTTP 方法。 */
export const API_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
] as const;

export type ApiMethod = (typeof API_METHODS)[number];

export const API_NAME_MAX_LENGTH = 128;
export const API_SERVICE_MAX_LENGTH = 64;
export const API_PATH_PATTERN_MAX_LENGTH = 512;
export const API_DESCRIPTION_MAX_LENGTH = 1000;
export const API_OWNER_MAX_LENGTH = 64;
export const API_MODULE_MAX_LENGTH = 64;
export const API_TAG_MAX_LENGTH = 32;
export const API_TAGS_MAX_COUNT = 20;

export interface Api extends AuditFields {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  /** 负责人。 */
  owner?: string;
  /** 所属模块。 */
  module?: string;
  tags: string[];
  /** 业务身份的一部分：服务名。 */
  service: string;
  /** 业务身份的一部分：HTTP 方法。 */
  method: ApiMethod;
  /** 业务身份的一部分：路径模式，例如 /order/create。 */
  pathPattern: string;
}

export interface CreateApiInput {
  name: string;
  service: string;
  method: ApiMethod;
  pathPattern: string;
  description?: string | null;
  owner?: string | null;
  module?: string | null;
  tags?: string[];
}

export interface UpdateApiInput {
  name?: string;
  description?: string | null;
  owner?: string | null;
  module?: string | null;
  tags?: string[];
}

export interface NormalizedCreateApi {
  name: string;
  service: string;
  method: ApiMethod;
  pathPattern: string;
  description?: string;
  owner?: string;
  module?: string;
  tags: string[];
}

export interface NormalizedUpdateApi {
  name?: string;
  description?: string | null;
  owner?: string | null;
  module?: string | null;
  tags?: string[];
}

export function validateCreateApiInput(input: CreateApiInput): NormalizedCreateApi {
  const issues: string[] = [];

  const name = requireTrimmed(input.name, "name", API_NAME_MAX_LENGTH, issues);
  const service = requireTrimmed(input.service, "service", API_SERVICE_MAX_LENGTH, issues);
  const method = requireMethod(input.method, issues);
  const pathPattern = requirePathPattern(input.pathPattern, issues);
  const description = optionalTrimmed(
    input.description,
    "description",
    API_DESCRIPTION_MAX_LENGTH,
    issues,
  );
  const owner = optionalTrimmed(input.owner, "owner", API_OWNER_MAX_LENGTH, issues);
  const module = optionalTrimmed(input.module, "module", API_MODULE_MAX_LENGTH, issues);
  const tags = normalizeTags(input.tags, issues);

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return {
    name,
    service,
    method,
    pathPattern,
    tags,
    ...(description === undefined ? {} : { description }),
    ...(owner === undefined ? {} : { owner }),
    ...(module === undefined ? {} : { module }),
  };
}

export function validateUpdateApiInput(input: UpdateApiInput): NormalizedUpdateApi {
  const issues: string[] = [];
  const normalized: NormalizedUpdateApi = {};

  if (input.name !== undefined) {
    normalized.name = requireTrimmed(input.name, "name", API_NAME_MAX_LENGTH, issues);
  }
  if (input.description !== undefined) {
    normalized.description =
      input.description === null
        ? null
        : optionalTrimmed(input.description, "description", API_DESCRIPTION_MAX_LENGTH, issues) ??
          null;
  }
  if (input.owner !== undefined) {
    normalized.owner =
      input.owner === null ? null : optionalTrimmed(input.owner, "owner", API_OWNER_MAX_LENGTH, issues) ?? null;
  }
  if (input.module !== undefined) {
    normalized.module =
      input.module === null ? null : optionalTrimmed(input.module, "module", API_MODULE_MAX_LENGTH, issues) ?? null;
  }
  if (input.tags !== undefined) {
    normalized.tags = normalizeTags(input.tags, issues);
  }

  if (Object.keys(normalized).length === 0) {
    issues.push("at least one field must be provided");
  }

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return normalized;
}

/** 业务唯一标识：服务 + 方法 + 路径模式（F-010）。 */
export function apiIdentityKey(service: string, method: ApiMethod, pathPattern: string): string {
  return `${service.trim().toLowerCase()}|${method}|${pathPattern.trim()}`;
}

function requireMethod(raw: unknown, issues: string[]): ApiMethod {
  if (typeof raw !== "string" || !(API_METHODS as readonly string[]).includes(raw)) {
    issues.push(`method must be one of ${API_METHODS.join(", ")}`);
    return "GET";
  }

  return raw as ApiMethod;
}

function requirePathPattern(raw: unknown, issues: string[]): string {
  const value = requireTrimmed(raw, "pathPattern", API_PATH_PATTERN_MAX_LENGTH, issues);
  if (value.length > 0 && !value.startsWith("/")) {
    issues.push("pathPattern must start with '/'");
  }
  return value;
}

function normalizeTags(raw: unknown, issues: string[]): string[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    issues.push("tags must be an array of strings");
    return [];
  }
  if (raw.length > API_TAGS_MAX_COUNT) {
    issues.push(`tags must contain at most ${API_TAGS_MAX_COUNT} items`);
  }

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      issues.push("tags must be an array of strings");
      continue;
    }
    const tag = item.trim();
    if (tag.length === 0) {
      issues.push("tags must not contain empty values");
      continue;
    }
    if (tag.length > API_TAG_MAX_LENGTH) {
      issues.push(`each tag must be at most ${API_TAG_MAX_LENGTH} characters`);
      continue;
    }
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }

  return tags;
}

function requireTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string {
  if (typeof raw !== "string") {
    issues.push(`${field} is required`);
    return "";
  }

  const value = raw.trim();
  if (value.length === 0) {
    issues.push(`${field} must not be empty`);
  } else if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value;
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