/**
 * 接口与版本管理应用服务（PRD 7.3 / 9.1 F-001 / 9.2 F-010~F-021）。
 *
 * 职责：编排领域规则与仓储端口，处理项目归属校验、唯一性、默认版本与
 * 状态迁移；不直接接触 HTTP 与数据库。
 */
import type { Api, CreateApiInput, UpdateApiInput } from "../domain/api.js";
import { validateCreateApiInput, validateUpdateApiInput } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import {
  mergeApiVersionUpdate,
  validateCreateApiVersionInput,
  type CreateApiVersionInput,
  type UpdateApiVersionInput,
} from "../domain/api-version-policy.js";
import {
  ApiVersionStatus,
  InvalidApiVersionTransitionError,
  assertTransition,
  nextStatuses,
} from "../domain/api-version-status.js";
import type { Project, CreateProjectInput, UpdateProjectInput } from "../domain/project.js";
import {
  PROJECT_STATUS,
  isProjectArchived,
  validateCreateProjectInput,
  validateUpdateProjectInput,
} from "../domain/project.js";
import { DomainValidationError } from "../domain/errors.js";
import { normalizeVersionLabel, type VersionIdentificationRequest } from "../domain/version-rule.js";
import { resolveApiVersion } from "../capability/version-resolver/index.js";
import { AppError } from "./errors.js";
import { systemClock, systemIdGenerator, type Clock, type IdGenerator } from "./ports.js";
import type { Repositories } from "./repositories.js";

export interface ApiManagementDependencies extends Repositories {
  clock?: Clock;
  ids?: IdGenerator;
}

export interface ResolveVersionResult {
  apiId: string;
  version: ApiVersion;
  matchedBy: "PATH" | "HEADER" | "QUERY" | "DEFAULT";
  extractedLabel?: string;
}

export class ApiManagementService {
  private readonly projects: Repositories["projects"];
  private readonly apis: Repositories["apis"];
  private readonly versions: Repositories["versions"];
  private readonly clock: Clock;
  private readonly ids: IdGenerator;

  constructor(dependencies: ApiManagementDependencies) {
    this.projects = dependencies.projects;
    this.apis = dependencies.apis;
    this.versions = dependencies.versions;
    this.clock = dependencies.clock ?? systemClock;
    this.ids = dependencies.ids ?? systemIdGenerator;
  }

  // ---------------------------------------------------------------------------
  // Project
  // ---------------------------------------------------------------------------

  async createProject(input: CreateProjectInput): Promise<Project> {
    const normalized = validateCreateProjectInput(input);
    const now = this.clock.now();

    return this.projects.create({
      id: this.ids.next("prj"),
      name: normalized.name,
      status: PROJECT_STATUS.ACTIVE,
      createdAt: now,
      updatedAt: now,
      ...(normalized.description === undefined ? {} : { description: normalized.description }),
    });
  }

  async getProject(projectId: string): Promise<Project> {
    return this.requireProject(projectId);
  }

  async listProjects(): Promise<Project[]> {
    return this.projects.list();
  }

  async updateProject(projectId: string, input: UpdateProjectInput): Promise<Project> {
    const project = await this.requireActiveProject(projectId);
    const normalized = validateUpdateProjectInput(input);

    const next: Project = { ...project, updatedAt: this.clock.now() };
    if (normalized.name !== undefined) {
      next.name = normalized.name;
    }
    if (normalized.description !== undefined) {
      if (normalized.description === null) {
        delete next.description;
      } else {
        next.description = normalized.description;
      }
    }

    return this.projects.update(next);
  }

  /** 归档项目；重复归档是幂等操作。归档后所有写操作被拒绝。 */
  async archiveProject(projectId: string): Promise<Project> {
    const project = await this.requireProject(projectId);
    if (isProjectArchived(project)) {
      return project;
    }

    const now = this.clock.now();
    return this.projects.update({
      ...project,
      status: PROJECT_STATUS.ARCHIVED,
      archivedAt: now,
      updatedAt: now,
    });
  }

  // ---------------------------------------------------------------------------
  // Api
  // ---------------------------------------------------------------------------

  async createApi(projectId: string, input: CreateApiInput): Promise<Api> {
    await this.requireActiveProject(projectId);
    const normalized = validateCreateApiInput(input);

    const now = this.clock.now();
    const result = await this.apis.createIfAbsent({
      id: this.ids.next("api"),
      projectId,
      name: normalized.name,
      service: normalized.service,
      method: normalized.method,
      pathPattern: normalized.pathPattern,
      tags: normalized.tags,
      createdAt: now,
      updatedAt: now,
      ...(normalized.description === undefined ? {} : { description: normalized.description }),
      ...(normalized.owner === undefined ? {} : { owner: normalized.owner }),
      ...(normalized.module === undefined ? {} : { module: normalized.module }),
    });

    if (!result.ok) {
      throw new AppError(
        "DUPLICATE_API",
        `Api with the same service/method/pathPattern already exists: ${result.existing.id}`,
        { projectId, apiId: result.existing.id },
      );
    }

    return result.value;
  }

  async getApi(projectId: string, apiId: string): Promise<Api> {
    await this.requireProject(projectId);
    return this.requireApi(projectId, apiId);
  }

  async listApis(projectId: string): Promise<Api[]> {
    await this.requireProject(projectId);
    return this.apis.listByProject(projectId);
  }

  async updateApi(projectId: string, apiId: string, input: UpdateApiInput): Promise<Api> {
    await this.requireActiveProject(projectId);
    const api = await this.requireApi(projectId, apiId);
    const normalized = validateUpdateApiInput(input);

    const next: Api = { ...api, updatedAt: this.clock.now() };
    if (normalized.name !== undefined) {
      next.name = normalized.name;
    }
    if (normalized.tags !== undefined) {
      next.tags = normalized.tags;
    }
    applyNullableField(next, "description", normalized.description);
    applyNullableField(next, "owner", normalized.owner);
    applyNullableField(next, "module", normalized.module);

    return this.apis.update(next);
  }

  /** 删除 Api 及其全部版本（当前切片没有基线/用例引用，级联安全）。 */
  async deleteApi(projectId: string, apiId: string): Promise<void> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);

    const versions = await this.versions.listByApi(apiId);
    for (const version of versions) {
      await this.versions.delete(version.id);
    }
    await this.apis.delete(apiId);
  }

  // ---------------------------------------------------------------------------
  // ApiVersion
  // ---------------------------------------------------------------------------

  async createVersion(
    projectId: string,
    apiId: string,
    input: CreateApiVersionInput,
  ): Promise<ApiVersion> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);

    const validated = validateCreateApiVersionInput(input);
    const { config } = validated;

    // 新版本固定为 DRAFT，而默认版本只能是 ACTIVE/DEPRECATED，
    // 因此创建时声明 isDefault 一律拒绝，且必须在落库前失败，避免留下半成品版本。
    if (validated.isDefault) {
      throw new AppError(
        "VERSION_NOT_DEFAULTABLE",
        "A newly created Api version is always DRAFT and cannot be the default version",
        { apiId },
      );
    }

    if (config.previousVersionId !== undefined) {
      await this.assertPreviousVersion(apiId, config.previousVersionId, null);
    }

    const now = this.clock.now();
    const version: ApiVersion = {
      id: this.ids.next("ver"),
      apiId,
      versionLabel: config.versionLabel,
      versionSource: config.versionSource,
      status: ApiVersionStatus.DRAFT,
      isDefault: false,
      compatibility: config.compatibility,
      createdAt: now,
      updatedAt: now,
      ...(config.pathPattern === undefined ? {} : { pathPattern: config.pathPattern }),
      ...(config.versionRegex === undefined ? {} : { versionRegex: config.versionRegex }),
      ...(config.headerKey === undefined ? {} : { headerKey: config.headerKey }),
      ...(config.queryKey === undefined ? {} : { queryKey: config.queryKey }),
      ...(config.mediaType === undefined ? {} : { mediaType: config.mediaType }),
      ...(config.previousVersionId === undefined
        ? {}
        : { previousVersionId: config.previousVersionId }),
    };

    const result = await this.versions.createIfAbsent(version);
    if (!result.ok) {
      throw new AppError(
        "DUPLICATE_VERSION",
        `Api version label "${config.versionLabel}" is already used by ${result.existing.id}`,
        { apiId, versionLabel: config.versionLabel, existingVersionId: result.existing.id },
      );
    }

    return result.value;
  }

  async getVersion(projectId: string, apiId: string, versionId: string): Promise<ApiVersion> {
    await this.requireProject(projectId);
    await this.requireApi(projectId, apiId);
    return this.requireVersion(apiId, versionId);
  }

  async listVersions(projectId: string, apiId: string): Promise<ApiVersion[]> {
    await this.requireProject(projectId);
    await this.requireApi(projectId, apiId);
    return this.versions.listByApi(apiId);
  }

  async updateVersion(
    projectId: string,
    apiId: string,
    versionId: string,
    input: UpdateApiVersionInput,
  ): Promise<ApiVersion> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);
    const version = await this.requireVersion(apiId, versionId);

    if (Object.keys(input).length === 0) {
      throw new DomainValidationError(["at least one field must be provided"]);
    }

    // 默认版本守卫：只有 ACTIVE/DEPRECATED 能成为默认；RETIRED 优先返回既有错误，
    // DRAFT 则明确不可设默认（默认版本变更本身不算「编辑」）。
    if (input.isDefault !== undefined && version.status === ApiVersionStatus.RETIRED) {
      throw new AppError("VERSION_RETIRED", "A RETIRED version cannot be the default version", {
        versionId: version.id,
      });
    }
    if (input.isDefault === true && version.status === ApiVersionStatus.DRAFT) {
      throw new AppError(
        "VERSION_NOT_DEFAULTABLE",
        "A DRAFT version cannot be the default version",
        { versionId: version.id, status: version.status },
      );
    }

    // 可变性守卫：除 isDefault 外的字段只有 DRAFT 允许修改。
    if (
      version.status !== ApiVersionStatus.DRAFT &&
      Object.keys(input).some((key) => key !== "isDefault")
    ) {
      throw new AppError(
        "VERSION_NOT_EDITABLE",
        `Api version ${version.id} is ${version.status} and cannot be modified`,
        { versionId: version.id, status: version.status },
      );
    }

    const config = mergeApiVersionUpdate(version, input);
    await this.assertLabelAvailable(apiId, config.versionLabel, version.id);

    if (config.previousVersionId !== undefined) {
      await this.assertPreviousVersion(apiId, config.previousVersionId, version.id);
    }

    const next: ApiVersion = {
      ...version,
      versionLabel: config.versionLabel,
      versionSource: config.versionSource,
      compatibility: config.compatibility,
      updatedAt: this.clock.now(),
    };

    applyVersionConfig(next, config);

    const updated = await this.versions.update(next);

    if (input.isDefault === true) {
      await this.versions.setDefaultForApi(apiId, version.id);
      return (await this.versions.findById(version.id)) ?? updated;
    }
    if (input.isDefault === false && version.isDefault) {
      await this.versions.setDefaultForApi(apiId, null);
      return (await this.versions.findById(version.id)) ?? updated;
    }

    return updated;
  }

  async deleteVersion(projectId: string, apiId: string, versionId: string): Promise<void> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);
    const version = await this.requireVersion(apiId, versionId);

    // 只有 DRAFT 版本可以被删除；已激活/下线版本必须保留审计链。
    if (version.status !== ApiVersionStatus.DRAFT) {
      throw new AppError(
        "VERSION_NOT_EDITABLE",
        `Api version ${version.id} is ${version.status} and cannot be deleted`,
        { versionId: version.id, status: version.status },
      );
    }

    if (version.isDefault) {
      await this.versions.setDefaultForApi(apiId, null);
    }
    await this.versions.delete(version.id);
  }

  /** 状态迁移：DRAFT → ACTIVE → DEPRECATED → RETIRED，非法迁移返回 40901。 */
  async transitionVersion(
    projectId: string,
    apiId: string,
    versionId: string,
    to: ApiVersionStatus,
  ): Promise<ApiVersion> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);
    const version = await this.requireVersion(apiId, versionId);

    try {
      assertTransition(version.status, to);
    } catch (error) {
      if (error instanceof InvalidApiVersionTransitionError) {
        throw new AppError(
          "INVALID_STATUS_TRANSITION",
          `Invalid ApiVersion transition: ${error.from} -> ${error.to}`,
          { from: error.from, to: error.to, allowed: [...nextStatuses(version.status)] },
        );
      }
      throw error;
    }

    const now = this.clock.now();
    const next: ApiVersion = {
      ...version,
      status: to,
      updatedAt: now,
      ...(to === ApiVersionStatus.ACTIVE ? { activatedAt: now } : {}),
      ...(to === ApiVersionStatus.DEPRECATED ? { deprecatedAt: now } : {}),
      ...(to === ApiVersionStatus.RETIRED ? { retiredAt: now } : {}),
    };

    // RETIRED 版本自动失去默认版本资格，避免默认解析指向已下线契约。
    if (to === ApiVersionStatus.RETIRED) {
      next.isDefault = false;
    }

    const updated = await this.versions.update(next);

    if (to === ApiVersionStatus.RETIRED && version.isDefault) {
      await this.versions.setDefaultForApi(apiId, null);
    }

    return updated;
  }

  async setDefaultVersion(
    projectId: string,
    apiId: string,
    versionId: string,
  ): Promise<ApiVersion> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);
    const version = await this.requireVersion(apiId, versionId);

    if (version.status === ApiVersionStatus.RETIRED) {
      throw new AppError("VERSION_RETIRED", "A RETIRED version cannot be the default version", {
        versionId,
      });
    }
    if (version.status === ApiVersionStatus.DRAFT) {
      throw new AppError(
        "VERSION_NOT_DEFAULTABLE",
        "A DRAFT version cannot be the default version",
        { versionId, status: version.status },
      );
    }

    await this.versions.setDefaultForApi(apiId, versionId);
    return (await this.versions.findById(versionId)) ?? version;
  }

  async clearDefaultVersion(
    projectId: string,
    apiId: string,
    versionId: string,
  ): Promise<ApiVersion> {
    await this.requireActiveProject(projectId);
    await this.requireApi(projectId, apiId);
    const version = await this.requireVersion(apiId, versionId);

    if (version.isDefault) {
      await this.versions.setDefaultForApi(apiId, null);
      return (await this.versions.findById(versionId)) ?? version;
    }

    return version;
  }

  /** 版本识别：PATH/HEADER/QUERY，歧义返回 VERSION_AMBIGUOUS（F-016/F-021）。 */
  async resolveVersion(
    projectId: string,
    apiId: string,
    request: VersionIdentificationRequest,
  ): Promise<ResolveVersionResult> {
    await this.requireProject(projectId);
    await this.requireApi(projectId, apiId);

    const candidates = await this.versions.listByApi(apiId);
    const defaultVersion = candidates.find((version) => version.isDefault) ?? null;
    const resolution = resolveApiVersion(request, candidates, defaultVersion);

    switch (resolution.kind) {
      case "RESOLVED":
        return {
          apiId,
          version: resolution.version,
          matchedBy: resolution.source as ResolveVersionResult["matchedBy"],
          extractedLabel: resolution.extractedLabel,
        };
      case "DEFAULTED":
        return { apiId, version: resolution.version, matchedBy: "DEFAULT" };
      case "RETIRED":
        throw new AppError(
          "VERSION_RETIRED",
          `Api version ${resolution.version.versionLabel} is retired`,
          { versionId: resolution.version.id, versionLabel: resolution.version.versionLabel },
        );
      case "AMBIGUOUS":
        throw new AppError(
          "VERSION_AMBIGUOUS",
          "Multiple Api versions match the request; please specify the version explicitly",
          {
            candidates: resolution.candidates.map((version) => ({
              versionId: version.id,
              versionLabel: version.versionLabel,
              versionSource: version.versionSource,
            })),
          },
        );
      case "NOT_IDENTIFIED":
        throw new AppError(
          "VERSION_NOT_IDENTIFIED",
          "The request carries a version marker that does not match any Api version",
          { observed: resolution.observed },
        );
      case "NO_DEFAULT":
        throw new AppError(
          "VERSION_NOT_IDENTIFIED",
          "No version marker was provided and no default version is configured",
        );
      case "INVALID_REQUEST":
        throw new AppError("VALIDATION_ERROR", resolution.reason);
      default:
        throw new AppError("INTERNAL_ERROR", "Unhandled version resolution result");
    }
  }

  // ---------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------

  private async requireProject(projectId: string): Promise<Project> {
    const project = await this.projects.findById(projectId);
    if (project === null) {
      throw new AppError("PROJECT_NOT_FOUND", `Project ${projectId} was not found`, { projectId });
    }
    return project;
  }

  private async requireActiveProject(projectId: string): Promise<Project> {
    const project = await this.requireProject(projectId);
    if (isProjectArchived(project)) {
      throw new AppError("PROJECT_ARCHIVED", `Project ${projectId} is archived`, { projectId });
    }
    return project;
  }

  private async requireApi(projectId: string, apiId: string): Promise<Api> {
    const api = await this.apis.findById(apiId);
    if (api === null || api.projectId !== projectId) {
      throw new AppError("API_NOT_FOUND", `Api ${apiId} was not found in project ${projectId}`, {
        projectId,
        apiId,
      });
    }
    return api;
  }

  private async requireVersion(apiId: string, versionId: string): Promise<ApiVersion> {
    const version = await this.versions.findById(versionId);
    if (version === null || version.apiId !== apiId) {
      throw new AppError("API_VERSION_NOT_FOUND", `Api version ${versionId} was not found`, {
        apiId,
        versionId,
      });
    }
    return version;
  }

  private async assertLabelAvailable(
    apiId: string,
    versionLabel: string,
    excludeId: string | null,
  ): Promise<void> {
    const versions = await this.versions.listByApi(apiId);
    const normalized = normalizeVersionLabel(versionLabel);
    const clash = versions.find(
      (version) =>
        version.id !== excludeId && normalizeVersionLabel(version.versionLabel) === normalized,
    );
    if (clash !== undefined) {
      throw new AppError(
        "DUPLICATE_VERSION",
        `Api version label "${versionLabel}" is already used by ${clash.id}`,
        { apiId, versionLabel, existingVersionId: clash.id },
      );
    }
  }

  private async assertPreviousVersion(
    apiId: string,
    previousVersionId: string,
    currentVersionId: string | null,
  ): Promise<void> {
    if (currentVersionId !== null && previousVersionId === currentVersionId) {
      throw new DomainValidationError(["previousVersionId must not reference the version itself"]);
    }

    const previous = await this.versions.findById(previousVersionId);
    if (previous === null) {
      throw new AppError(
        "API_VERSION_NOT_FOUND",
        `previousVersionId ${previousVersionId} was not found`,
        { apiId, previousVersionId },
      );
    }
    if (previous.apiId !== apiId) {
      throw new DomainValidationError([
        "previousVersionId must reference a version of the same Api",
      ]);
    }
  }
}

function applyNullableField<K extends "description" | "owner" | "module">(
  target: Api,
  key: K,
  value: string | null | undefined,
): void {
  if (value === undefined) {
    return;
  }
  if (value === null) {
    delete target[key];
  } else {
    target[key] = value;
  }
}

function applyVersionConfig(
  target: ApiVersion,
  config: {
    pathPattern?: string;
    versionRegex?: string;
    headerKey?: string;
    queryKey?: string;
    mediaType?: string;
    previousVersionId?: string;
  },
): void {
  delete target.pathPattern;
  delete target.versionRegex;
  delete target.headerKey;
  delete target.queryKey;
  delete target.mediaType;
  delete target.previousVersionId;

  if (config.pathPattern !== undefined) target.pathPattern = config.pathPattern;
  if (config.versionRegex !== undefined) target.versionRegex = config.versionRegex;
  if (config.headerKey !== undefined) target.headerKey = config.headerKey;
  if (config.queryKey !== undefined) target.queryKey = config.queryKey;
  if (config.mediaType !== undefined) target.mediaType = config.mediaType;
  if (config.previousVersionId !== undefined) target.previousVersionId = config.previousVersionId;
}