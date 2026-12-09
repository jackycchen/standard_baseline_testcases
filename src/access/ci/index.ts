/**
 * CI API 接入入口占位。
 * 后续 Work 在此实现门禁触发、幂等键与执行结果查询，本 Work 不实现。
 */
import type { AccessPlaceholder } from "../types.js";

export const ciAccess: AccessPlaceholder = {
  channel: "CI",
  implemented: false,
  description: "CI API 接入层占位：触发回归执行、查询通过/失败/警告结果。",
};