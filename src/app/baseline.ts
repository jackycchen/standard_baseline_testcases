/**
 * 基线应用服务占位。
 * 后续 Work 实现基线创建、BaselineItem 引用式快照、ETag 与不跨版本约束。
 */
import type { ApplicationServicePlaceholder } from "./types.js";

export const baselineService: ApplicationServicePlaceholder = {
  name: "baseline",
  implemented: false,
  description: "基线与基线条目管理服务占位。",
};