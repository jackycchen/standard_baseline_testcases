/**
 * 差异应用服务占位。
 * 实际差异算法属于能力层 diff，本服务后续只做编排与结果持久化。
 */
import type { ApplicationServicePlaceholder } from "./types.js";

export const diffService: ApplicationServicePlaceholder = {
  name: "diff",
  implemented: false,
  description: "执行差异查询与确认服务占位。",
};