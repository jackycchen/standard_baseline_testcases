/**
 * 进程入口：解析环境变量 → 组装 Fastify → 监听 → 优雅退出。
 */
import { resolveLogLevel, resolvePort } from "./config.js";
import { buildServer } from "./server.js";

const port = resolvePort(process.env.PORT);
const level = resolveLogLevel(process.env.LOG_LEVEL);

const app = buildServer({ logger: { level } });

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  app.log.info({ signal }, "shutting down");
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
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