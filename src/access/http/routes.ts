/**
 * REST 路由（/api/v1）。
 *
 * 仅依赖 ApiManagementService，不直接访问仓储；请求体/参数先由
 * Fastify JSON Schema 校验，业务错误交给统一错误处理器。
 */
import type { FastifyInstance } from "fastify";

import type { CreateApiVersionInput, UpdateApiVersionInput } from "../../domain/api-version-policy.js";
import { API_VERSION_COMPATIBILITIES, API_VERSION_SOURCES } from "../../domain/api-version.js";
import { ApiVersionStatus } from "../../domain/api-version-status.js";
import { API_METHODS, type CreateApiInput, type UpdateApiInput } from "../../domain/api.js";
import type { CreateProjectInput, UpdateProjectInput } from "../../domain/project.js";
import type { VersionIdentificationRequest } from "../../domain/version-rule.js";
import type { ApiManagementService } from "../../app/api-management.js";

const projectIdParams = {
  type: "object",
  required: ["projectId"],
  additionalProperties: false,
  properties: { projectId: { type: "string", minLength: 1 } },
} as const;

const apiParams = {
  type: "object",
  required: ["projectId", "apiId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
  },
} as const;

const versionParams = {
  type: "object",
  required: ["projectId", "apiId", "versionId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
    versionId: { type: "string", minLength: 1 },
  },
} as const;

const nullableString = { type: ["string", "null"] } as const;

const createProjectBody = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 128 },
    description: { type: ["string", "null"], maxLength: 1000 },
  },
} as const;

const updateProjectBody = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 128 },
    description: { type: ["string", "null"], maxLength: 1000 },
  },
} as const;

const createApiBody = {
  type: "object",
  required: ["name", "service", "method", "pathPattern"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 128 },
    service: { type: "string", minLength: 1, maxLength: 64 },
    method: { type: "string", enum: [...API_METHODS] },
    pathPattern: { type: "string", minLength: 1, maxLength: 512 },
    description: { type: ["string", "null"], maxLength: 1000 },
    owner: { type: ["string", "null"], maxLength: 64 },
    module: { type: ["string", "null"], maxLength: 64 },
    tags: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 32 } },
  },
} as const;

const updateApiBody = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 128 },
    description: { type: ["string", "null"], maxLength: 1000 },
    owner: { type: ["string", "null"], maxLength: 64 },
    module: { type: ["string", "null"], maxLength: 64 },
    tags: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 32 } },
  },
} as const;

const versionConfigProperties = {
  versionLabel: { type: "string", minLength: 1, maxLength: 32 },
  versionSource: { type: "string", enum: [...API_VERSION_SOURCES] },
  compatibility: { type: "string", enum: [...API_VERSION_COMPATIBILITIES] },
  previousVersionId: nullableString,
  pathPattern: nullableString,
  versionRegex: nullableString,
  headerKey: nullableString,
  queryKey: nullableString,
  mediaType: nullableString,
} as const;

const createVersionBody = {
  type: "object",
  required: ["versionLabel", "versionSource"],
  additionalProperties: false,
  properties: {
    ...versionConfigProperties,
    isDefault: { type: "boolean" },
    status: { type: "string", enum: [ApiVersionStatus.DRAFT] },
  },
} as const;

const updateVersionBody = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: {
    ...versionConfigProperties,
    isDefault: { type: "boolean" },
  },
} as const;

const transitionBody = {
  type: "object",
  required: ["to"],
  additionalProperties: false,
  properties: {
    to: { type: "string", enum: Object.values(ApiVersionStatus) },
  },
} as const;

const resolveVersionBody = {
  type: "object",
  required: ["path"],
  additionalProperties: false,
  properties: {
    method: { type: "string" },
    path: { type: "string", minLength: 1 },
    headers: {
      type: "object",
      additionalProperties: { type: "string" },
    },
    query: {
      type: "object",
      additionalProperties: { type: "string" },
    },
  },
} as const;

export function registerApiManagementRoutes(
  app: FastifyInstance,
  service: ApiManagementService,
): void {
  // ----- Projects -----------------------------------------------------------

  app.post<{ Body: CreateProjectInput }>(
    "/api/v1/projects",
    { schema: { body: createProjectBody } },
    async (request, reply) => {
      const project = await service.createProject(request.body);
      return reply.code(201).send(project);
    },
  );

  app.get("/api/v1/projects", async () => {
    return { items: await service.listProjects() };
  });

  app.get<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId",
    { schema: { params: projectIdParams } },
    async (request) => service.getProject(request.params.projectId),
  );

  app.patch<{ Params: { projectId: string }; Body: UpdateProjectInput }>(
    "/api/v1/projects/:projectId",
    { schema: { params: projectIdParams, body: updateProjectBody } },
    async (request) => service.updateProject(request.params.projectId, request.body),
  );

  app.post<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId/archive",
    { schema: { params: projectIdParams } },
    async (request) => service.archiveProject(request.params.projectId),
  );

  // ----- Apis ---------------------------------------------------------------

  app.post<{ Params: { projectId: string }; Body: CreateApiInput }>(
    "/api/v1/projects/:projectId/apis",
    { schema: { params: projectIdParams, body: createApiBody } },
    async (request, reply) => {
      const api = await service.createApi(request.params.projectId, request.body);
      return reply.code(201).send(api);
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId/apis",
    { schema: { params: projectIdParams } },
    async (request) => ({ items: await service.listApis(request.params.projectId) }),
  );

  app.get<{ Params: { projectId: string; apiId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId",
    { schema: { params: apiParams } },
    async (request) => service.getApi(request.params.projectId, request.params.apiId),
  );

  app.patch<{ Params: { projectId: string; apiId: string }; Body: UpdateApiInput }>(
    "/api/v1/projects/:projectId/apis/:apiId",
    { schema: { params: apiParams, body: updateApiBody } },
    async (request) => service.updateApi(request.params.projectId, request.params.apiId, request.body),
  );

  app.delete<{ Params: { projectId: string; apiId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId",
    { schema: { params: apiParams } },
    async (request, reply) => {
      await service.deleteApi(request.params.projectId, request.params.apiId);
      return reply.code(204).send();
    },
  );

  // ----- ApiVersions --------------------------------------------------------

  app.post<{ Params: { projectId: string; apiId: string }; Body: CreateApiVersionInput }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions",
    { schema: { params: apiParams, body: createVersionBody } },
    async (request, reply) => {
      const version = await service.createVersion(
        request.params.projectId,
        request.params.apiId,
        request.body,
      );
      return reply.code(201).send(version);
    },
  );

  app.get<{ Params: { projectId: string; apiId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions",
    { schema: { params: apiParams } },
    async (request) => ({
      items: await service.listVersions(request.params.projectId, request.params.apiId),
    }),
  );

  app.get<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId",
    { schema: { params: versionParams } },
    async (request) =>
      service.getVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
      ),
  );

  app.patch<{
    Params: { projectId: string; apiId: string; versionId: string };
    Body: UpdateApiVersionInput;
  }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId",
    { schema: { params: versionParams, body: updateVersionBody } },
    async (request) =>
      service.updateVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
        request.body,
      ),
  );

  app.delete<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId",
    { schema: { params: versionParams } },
    async (request, reply) => {
      await service.deleteVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
      );
      return reply.code(204).send();
    },
  );

  app.post<{
    Params: { projectId: string; apiId: string; versionId: string };
    Body: { to: ApiVersionStatus };
  }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId/transitions",
    { schema: { params: versionParams, body: transitionBody } },
    async (request) =>
      service.transitionVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
        request.body.to,
      ),
  );

  app.put<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId/default",
    { schema: { params: versionParams } },
    async (request) =>
      service.setDefaultVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
      ),
  );

  app.delete<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId/default",
    { schema: { params: versionParams } },
    async (request) =>
      service.clearDefaultVersion(
        request.params.projectId,
        request.params.apiId,
        request.params.versionId,
      ),
  );

  // ----- Version resolution (F-016 / F-021) ---------------------------------

  app.post<{
    Params: { projectId: string; apiId: string };
    Body: VersionIdentificationRequest;
  }>(
    "/api/v1/projects/:projectId/apis/:apiId/resolve-version",
    { schema: { params: apiParams, body: resolveVersionBody } },
    async (request) =>
      service.resolveVersion(request.params.projectId, request.params.apiId, request.body),
  );
}