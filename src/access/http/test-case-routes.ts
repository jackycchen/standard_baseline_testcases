/**
 * 标准测试用例 REST 路由（/api/v1）。
 *
 * 挂载在接口版本下：`/projects/:projectId/apis/:apiId/versions/:versionId/cases`。
 * 请求体先由 Fastify JSON Schema 校验，业务错误交给统一错误处理器；
 * 非法状态迁移、锁定编辑等语义错误由 TestCaseService 映射为稳定错误码。
 */
import type { FastifyInstance } from "fastify";

import type { TestCaseScope } from "../../app/testcase.js";
import { TestCaseService } from "../../app/testcase.js";
import { API_METHODS } from "../../domain/api.js";
import {
  TEST_CASE_ASSERTION_OPERATORS,
  TEST_CASE_MATCH_RULES,
  TEST_CASE_PRIORITIES,
  TEST_CASE_PROVENANCE_SOURCES,
  type CreateTestCaseInput,
  type UpdateTestCaseInput,
} from "../../domain/test-case.js";
import { TestCaseStatus } from "../../domain/test-case-status.js";

const caseScopeParams = {
  type: "object",
  required: ["projectId", "apiId", "versionId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
    versionId: { type: "string", minLength: 1 },
  },
} as const;

const caseParams = {
  type: "object",
  required: ["projectId", "apiId", "versionId", "caseId"],
  additionalProperties: false,
  properties: {
    projectId: { type: "string", minLength: 1 },
    apiId: { type: "string", minLength: 1 },
    versionId: { type: "string", minLength: 1 },
    caseId: { type: "string", minLength: 1 },
  },
} as const;

const nullableString = { type: ["string", "null"] } as const;

const stringRecord = {
  type: "object",
  additionalProperties: { type: "string" },
} as const;

/** 任意 JSON 值（请求/响应 Body），不做结构约束。 */
const jsonValue = {} as const;

const requestSchema = {
  type: "object",
  required: ["method", "path"],
  additionalProperties: false,
  properties: {
    method: { type: "string", enum: [...API_METHODS] },
    path: { type: "string", minLength: 1, maxLength: 2048 },
    headers: stringRecord,
    query: stringRecord,
    body: jsonValue,
  },
} as const;

const responseSchema = {
  type: "object",
  required: ["statusCode"],
  additionalProperties: false,
  properties: {
    statusCode: { type: "integer", minimum: 100, maximum: 599 },
    headers: stringRecord,
    body: jsonValue,
    maxLatencyMs: { type: "integer", minimum: 1, maximum: 600000 },
  },
} as const;

const provenanceSchema = {
  type: "object",
  required: ["source", "createdBy"],
  additionalProperties: false,
  properties: {
    source: { type: "string", enum: [...TEST_CASE_PROVENANCE_SOURCES] },
    createdBy: { type: "string", minLength: 1, maxLength: 64 },
    agentId: { type: "string", minLength: 1, maxLength: 128 },
    model: { type: "string", minLength: 1, maxLength: 128 },
    promptVersion: { type: "string", minLength: 1, maxLength: 128 },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    generatedAt: { type: "string", minLength: 1, maxLength: 128 },
    clonedFrom: {
      type: "object",
      required: ["caseId", "versionId"],
      additionalProperties: false,
      properties: {
        caseId: { type: "string", minLength: 1, maxLength: 128 },
        versionId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
} as const;

const assertionSchema = {
  type: "object",
  required: ["path", "operator"],
  additionalProperties: false,
  properties: {
    path: { type: "string", minLength: 1, maxLength: 512 },
    operator: { type: "string", enum: [...TEST_CASE_ASSERTION_OPERATORS] },
    expected: jsonValue,
    pattern: { type: "string", minLength: 1, maxLength: 512 },
  },
} as const;

const matchRuleSchema = {
  type: "object",
  required: ["path", "rule"],
  additionalProperties: false,
  properties: {
    path: { type: "string", minLength: 1, maxLength: 512 },
    rule: { type: "string", enum: [...TEST_CASE_MATCH_RULES] },
    value: jsonValue,
    pattern: { type: "string", minLength: 1, maxLength: 512 },
  },
} as const;

const caseContentProperties = {
  name: { type: "string", minLength: 1, maxLength: 128 },
  description: nullableString,
  request: requestSchema,
  preconditions: {
    type: "array",
    maxItems: 50,
    items: { type: "string", minLength: 1, maxLength: 512 },
  },
  expectedResponse: responseSchema,
  assertions: { type: "array", maxItems: 100, items: assertionSchema },
  matchRules: { type: "array", maxItems: 100, items: matchRuleSchema },
  priority: { type: "string", enum: [...TEST_CASE_PRIORITIES] },
  tags: {
    type: "array",
    maxItems: 20,
    items: { type: "string", minLength: 1, maxLength: 32 },
  },
  owner: nullableString,
  provenance: provenanceSchema,
} as const;

const createCaseBody = {
  type: "object",
  required: ["name", "request", "expectedResponse", "provenance"],
  additionalProperties: false,
  properties: caseContentProperties,
} as const;

const updateCaseBody = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: {
    ...caseContentProperties,
    changeReason: nullableString,
  },
} as const;

const deprecateBody = {
  type: "object",
  required: ["reason"],
  additionalProperties: false,
  properties: {
    reason: { type: "string", minLength: 1, maxLength: 500 },
  },
} as const;

const listQuery = {
  type: "object",
  additionalProperties: false,
  properties: {
    status: { type: "string", enum: Object.values(TestCaseStatus) },
  },
} as const;

function scopeOf(params: {
  projectId: string;
  apiId: string;
  versionId: string;
}): TestCaseScope {
  return {
    projectId: params.projectId,
    apiId: params.apiId,
    apiVersionId: params.versionId,
  };
}

export function registerTestCaseRoutes(app: FastifyInstance, service: TestCaseService): void {
  const casesUrl = "/api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases";

  app.post<{ Params: { projectId: string; apiId: string; versionId: string }; Body: CreateTestCaseInput }>(
    casesUrl,
    { schema: { params: caseScopeParams, body: createCaseBody } },
    async (request, reply) => {
      const testCase = await service.createCase(scopeOf(request.params), request.body);
      return reply.code(201).send(testCase);
    },
  );

  app.get<{ Params: { projectId: string; apiId: string; versionId: string }; Querystring: { status?: TestCaseStatus } }>(
    casesUrl,
    { schema: { params: caseScopeParams, querystring: listQuery } },
    async (request) => {
      const filter =
        request.query.status === undefined ? {} : { status: request.query.status };
      return { items: await service.listCases(scopeOf(request.params), filter) };
    },
  );

  // 只读标准测试集导出（PRD 9.4 F-052 / F-057）。
  // 静态段 `export` 必须在 `/:caseId` 之前注册并视为保留路径段：find-my-way
  // 优先匹配静态路由，因此 id 恰为 `export` 的用例详情将不可达（当前生成
  // 的 caseId 带 `case_` 前缀，实际不会冲突）。
  app.get<{ Params: { projectId: string; apiId: string; versionId: string } }>(
    `${casesUrl}/export`,
    { schema: { params: caseScopeParams } },
    async (request) => service.exportStandardTestSet(scopeOf(request.params)),
  );

  app.get<{ Params: { projectId: string; apiId: string; versionId: string; caseId: string } }>(
    `${casesUrl}/:caseId`,
    { schema: { params: caseParams } },
    async (request) => service.getCase(scopeOf(request.params), request.params.caseId),
  );

  app.patch<{
    Params: { projectId: string; apiId: string; versionId: string; caseId: string };
    Body: UpdateTestCaseInput;
  }>(
    `${casesUrl}/:caseId`,
    { schema: { params: caseParams, body: updateCaseBody } },
    async (request) =>
      service.updateCase(scopeOf(request.params), request.params.caseId, request.body),
  );

  app.get<{ Params: { projectId: string; apiId: string; versionId: string; caseId: string } }>(
    `${casesUrl}/:caseId/versions`,
    { schema: { params: caseParams } },
    async (request) => ({
      items: await service.listVersions(scopeOf(request.params), request.params.caseId),
    }),
  );

  app.post<{ Params: { projectId: string; apiId: string; versionId: string; caseId: string } }>(
    `${casesUrl}/:caseId/submit-for-review`,
    { schema: { params: caseParams } },
    async (request) =>
      service.submitForReview(scopeOf(request.params), request.params.caseId),
  );

  app.post<{ Params: { projectId: string; apiId: string; versionId: string; caseId: string } }>(
    `${casesUrl}/:caseId/accept`,
    { schema: { params: caseParams } },
    async (request) => service.accept(scopeOf(request.params), request.params.caseId),
  );

  app.post<{
    Params: { projectId: string; apiId: string; versionId: string; caseId: string };
    Body: { reason: string };
  }>(
    `${casesUrl}/:caseId/deprecate`,
    { schema: { params: caseParams, body: deprecateBody } },
    async (request) =>
      service.deprecate(scopeOf(request.params), request.params.caseId, request.body.reason),
  );
}
