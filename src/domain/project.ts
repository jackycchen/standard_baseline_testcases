/**
 * Project：项目，是接口、环境与成员权限的顶层归属。
 * 对应 prd.md 9.1 F-001「项目创建、编辑、归档」。
 *
 * 本切片的 Project 字段由 F-001 与 11.1 核心实体推断：PRD 未给出项目表结构，
 * 因此只保留 name/description/status/archivedAt 这些最小必需信息。
 */
import type { AuditFields, ISODateString } from "./common.js";
import { DomainValidationError } from "./errors.js";

export const PROJECT_STATUS = {
  ACTIVE: "ACTIVE",
  ARCHIVED: "ARCHIVED",
} as const;

export type ProjectStatus = (typeof PROJECT_STATUS)[keyof typeof PROJECT_STATUS];

export const PROJECT_NAME_MAX_LENGTH = 128;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 1000;

export interface Project extends AuditFields {
  id: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  archivedAt?: ISODateString;
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  /** null 表示清空描述。 */
  description?: string | null;
}

export interface NormalizedCreateProject {
  name: string;
  description?: string;
}

export interface NormalizedUpdateProject {
  name?: string;
  description?: string | null;
}

/** 去掉首尾空白；非字符串类型统一按「缺少必需字段」处理。 */
export function normalizeProjectName(raw: unknown): string {
  const issues: string[] = [];
  const name = requireTrimmed(raw, "name", PROJECT_NAME_MAX_LENGTH, issues);
  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return name;
}

export function validateCreateProjectInput(input: CreateProjectInput): NormalizedCreateProject {
  const issues: string[] = [];
  const name = requireTrimmed(input.name, "name", PROJECT_NAME_MAX_LENGTH, issues);
  const description = optionalTrimmed(
    input.description,
    "description",
    PROJECT_DESCRIPTION_MAX_LENGTH,
    issues,
  );

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return description === undefined ? { name } : { name, description };
}

export function validateUpdateProjectInput(input: UpdateProjectInput): NormalizedUpdateProject {
  const issues: string[] = [];
  const normalized: NormalizedUpdateProject = {};

  if (input.name !== undefined) {
    normalized.name = requireTrimmed(input.name, "name", PROJECT_NAME_MAX_LENGTH, issues);
  }

  if (input.description !== undefined) {
    if (input.description === null) {
      normalized.description = null;
    } else {
      normalized.description = optionalTrimmed(
        input.description,
        "description",
        PROJECT_DESCRIPTION_MAX_LENGTH,
        issues,
      ) as string;
    }
  }

  if (
    normalized.name === undefined &&
    normalized.description === undefined &&
    input.description !== null
  ) {
    issues.push("at least one field must be provided");
  }

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return normalized;
}

export function isProjectArchived(project: Project): boolean {
  return project.status === PROJECT_STATUS.ARCHIVED;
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