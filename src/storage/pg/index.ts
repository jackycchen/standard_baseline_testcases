/**
 * PostgreSQL 存储占位。
 * 后续 Work 在此接入连接池与 DDL 迁移；本 Work 不连接数据库、不写 SQL。
 */
import type { StoragePlaceholder } from "../types.js";

export const pgStorage: StoragePlaceholder = {
  kind: "pg",
  connected: false,
  description: "PostgreSQL 存储占位：Api/ApiVersion/TestCase/Baseline/Execution 等关系数据。",
};