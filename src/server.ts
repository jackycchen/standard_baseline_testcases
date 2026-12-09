/**
 * Fastify 组装根 / 组合根（composition root）。
 *
 * 默认装配内存仓储与 ApiManagementService；测试可注入自定义 deps，
 * 后续也可在此替换为 PostgreSQL/Redis 适配器。
 * 测试通过 `app.inject()` 直接调用，不需要监听真实端口。
 */
import fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";

import {
  registerApiManagementRoutes,
  registerBaselineRoutes,
  registerErrorHandling,
  registerTestCaseRoutes,
} from "./access/http/index.js";
import type { ApiErrorBody } from "./access/http/errors.js";
import { ApiManagementService } from "./app/api-management.js";
import { BaselineService } from "./app/baseline.js";
import { TestCaseService } from "./app/testcase.js";
import { buildErrorBody } from "./access/http/errors.js";
import { createMemoryRepositories } from "./storage/memory/index.js";
import { APP_VERSION } from "./version.js";

export type { ApiErrorBody };

export interface HealthResponse {
  status: "ok";
  version: string;
}

export interface ServerDependencies {
  apiManagement?: ApiManagementService;
  testCase?: TestCaseService;
  baseline?: BaselineService;
}

export interface BuildServerOptions {
  /** Fastify 日志配置；默认关闭日志，便于测试与嵌入。 */
  logger?: FastifyServerOptions["logger"];
  /** 可选的依赖覆盖；默认装配内存仓储。 */
  deps?: ServerDependencies;
}

/** 使用内存仓储构建默认应用服务（每次调用都是独立状态，便于测试）。 */
export function createInMemoryApiManagementService(): ApiManagementService {
  return new ApiManagementService(createMemoryRepositories());
}

export function buildServer(options: BuildServerOptions = {}): FastifyInstance {
  const app = fastify({ logger: options.logger ?? false });

  // 默认共享同一组内存仓储，使通过接口管理路由创建的 ApiVersion
  // 可以被用例路由直接引用。
  const repositories = createMemoryRepositories();
  const apiManagement = options.deps?.apiManagement ?? new ApiManagementService(repositories);
  const testCase = options.deps?.testCase ?? new TestCaseService(repositories);
  const baseline = options.deps?.baseline ?? new BaselineService(repositories);

  registerErrorHandling(app);

  app.get("/healthz", async (): Promise<HealthResponse> => {
    return { status: "ok", version: APP_VERSION };
  });

  registerApiManagementRoutes(app, apiManagement);
  registerTestCaseRoutes(app, testCase);
  registerBaselineRoutes(app, baseline);

  app.setNotFoundHandler((request, reply) => {
    const body: ApiErrorBody = buildErrorBody("NOT_FOUND", "Route not found", request.url);
    return reply.status(404).send(body);
  });

  return app;
}