/**
 * 仓储端口（repository seam）。
 *
 * 应用服务只依赖这些接口；当前由 storage/memory 提供内存实现，
 * 后续接入 PostgreSQL 时替换实现即可，无需改动领域与应用逻辑。
 */
import type { Api, ApiMethod } from "../domain/api.js";
import type { ApiVersion } from "../domain/api-version.js";
import type { Project } from "../domain/project.js";

export interface ProjectRepository {
  create(project: Project): Promise<Project>;
  findById(id: string): Promise<Project | null>;
  list(): Promise<Project[]>;
  update(project: Project): Promise<Project>;
}

export interface ApiRepository {
  create(api: Api): Promise<Api>;
  findById(id: string): Promise<Api | null>;
  findByProjectAndIdentity(
    projectId: string,
    service: string,
    method: ApiMethod,
    pathPattern: string,
  ): Promise<Api | null>;
  listByProject(projectId: string): Promise<Api[]>;
  update(api: Api): Promise<Api>;
  delete(id: string): Promise<boolean>;
}

export interface ApiVersionRepository {
  create(version: ApiVersion): Promise<ApiVersion>;
  findById(id: string): Promise<ApiVersion | null>;
  findByApiAndLabel(apiId: string, versionLabel: string): Promise<ApiVersion | null>;
  listByApi(apiId: string): Promise<ApiVersion[]>;
  update(version: ApiVersion): Promise<ApiVersion>;
  delete(id: string): Promise<boolean>;
  findDefault(apiId: string): Promise<ApiVersion | null>;
  /** 把 apiId 下的默认版本切换为 versionId；传 null 表示清除默认版本。 */
  setDefaultForApi(apiId: string, versionId: string | null): Promise<void>;
}

export interface Repositories {
  projects: ProjectRepository;
  apis: ApiRepository;
  versions: ApiVersionRepository;
}