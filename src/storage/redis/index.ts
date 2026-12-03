/**
 * Redis 存储占位。
 * 后续 Work 在此接入缓存、限流与查询结果缓存；本 Work 不建立连接。
 */
import type { StoragePlaceholder } from "../types.js";

export const redisStorage: StoragePlaceholder = {
  kind: "redis",
  connected: false,
  description: "Redis 存储占位：两级缓存与限流所需的键值存储。",
};