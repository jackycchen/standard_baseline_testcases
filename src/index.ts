/**
 * 进程入口：解析环境变量 → 组装 Fastify → 监听 → 优雅退出。
 */
import { resolveLogLevel, resolvePort } from "./config.js";
import { buildServer } from "./server.js";

const port = resolvePort(process.env.PORT);
const level = resolveLogLevel(process.env.LOG_LEVEL);

const app = buildServer({ logger: { level } });

let shuttingDown = false;

/** 优雅退出上限：超时后强制退出，避免 keep-alive 连接无限阻塞。 */
const SHUTDOWN_TIMEOUT_MS = 10_000;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  app.log.info({ signal }, "shutting down");

  const forceExit = setTimeout(() => {
    app.log.error({ signal, timeoutMs: SHUTDOWN_TIMEOUT_MS }, "graceful shutdown timed out");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    await app.close();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    app.log.error({ err: error }, "failed to close server");
    process.exit(1);
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await app.listen({ port, host: "0.0.0.0" });
} catch (error) {
  app.log.error({ err: error }, "failed to start server");
  process.exit(1);
}