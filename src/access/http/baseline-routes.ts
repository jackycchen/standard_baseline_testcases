/**
 * 基线 REST 路由（/api/v1）。
 *
 * 挂载在接口版本下：
 *   /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/baselines
 *
 * 请求体先由 Fastify JSON Schema 校验；领域/应用错误交给统一 JSON 错误信封。
 */
import type { FastifyInstance } from "fastify";

import type { BaselineScope } from "../../app/baseline.js";
import { BaselineService } from "../../app/baseline.js";
import type { PublishBaselineInput } from "../../domain/baseline.js";

type PublishBaselineBody = PublishBaselineInput;

const baselineScopeParams = {
  type: "object",
  required: ["projectId", "apiId", "versionId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
    versionId: { type: "string", minLength: 1 },
  },
} as const;

const baselineParams = {
  type: "object",
  required: ["projectId", "apiId", "versionId", "baselineId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
    versionId: { type: "string", minLength: 1 },
    baselineId: { type: "string", minLength: 1 },
  },
} as const;

const publishBaselineBody = {
  type: "object",
  required: ["note", "publishedBy"],
  additionalProperties: false,
  properties: {
    name: { type: ["string", "null"], maxLength: 128 },
    note: { type: "string", minLength: 1, maxLength: 1000 },
    publishedBy: { type: "string", minLength: 1, maxLength: 64 },
    caseIds: {
      type: "array",
      maxItems: 1000,
      items: { type: "string", minLength: 1 },
    },
  },
} as const;

function scopeOf(params: {
  projectId: string;
  apiId: string;
  versionId: string;
}): BaselineScope {
  return {
    projectId: params.projectId,
    apiId: params.apiId,
    apiVersionId: params.versionId,
  };
}

export function registerBaselineRoutes(
  app: FastifyInstance,
  service: BaselineService,
): void {
  const baselinesUrl =
    "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId/baselines";

  app.post<{
    Params: { projectId: string; apiId: string; versionId: string };
    Body: PublishBaselineBody;
  }>(
    baselinesUrl,
    { schema: { params: baselineScopeParams, body: publishBaselineBody } },
    async (request, reply) => {
      const baseline = await service.publishBaseline(scopeOf(request.params), request.body);
      return reply.code(201).send(baseline);
    },
  );

  app.get<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    baselinesUrl,
    { schema: { params: baselineScopeParams } },
    async (request) => ({
      items: await service.listBaselines(scopeOf(request.params)),
    }),
  );

  app.get<{
    Params: { projectId: string; apiId: string; versionId: string; baselineId: string };
  }>(
    `${baselinesUrl}/:baselineId`,
    { schema: { params: baselineParams } },
    async (request) =>
      service.getBaseline(scopeOf(request.params), request.params.baselineId),
  );

  app.put<{
    Params: { projectId: string; apiId: string; versionId: string; baselineId: string };
  }>(
    `${baselinesUrl}/:baselineId/current`,
    { schema: { params: baselineParams } },
    async (request) =>
      service.setCurrentBaseline(scopeOf(request.params), request.params.baselineId),
  );
}
