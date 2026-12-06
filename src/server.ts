/**
 * Fastify 组装根。
 *
 * 骨架阶段只注册健康检查与统一 404，不含鉴权、CORS、限流与业务路由。
 * 测试通过 `app.inject()` 直接调用，不需要监听真实端口。
 */
import fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";

import { APP_VERSION } from "./version.js";

export interface HealthResponse {
  status: "ok";
  version: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    path: string;
  };
}

export interface BuildServerOptions {
  /** Fastify 日志配置；默认关闭日志，便于测试与嵌入。 */
  logger?: FastifyServerOptions["logger"];
}

export function buildServer(options: BuildServerOptions = {}): FastifyInstance {
  const app = fastify({ logger: options.logger ?? false });

  app.get("/healthz", async (): Promise<HealthResponse> => {
    return { status: "ok", version: APP_VERSION };
  });

  app.setNotFoundHandler((request, reply) => {
    const body: ApiErrorBody = {
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
        path: request.url,
      },
    };

    return reply.status(404).send(body);
  });

  return app;
}