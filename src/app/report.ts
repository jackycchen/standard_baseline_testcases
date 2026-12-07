/**
 * 报表应用服务占位。
 * 后续 Work 实现通过率、趋势与导出；本 Work 不生成任何报表。
 */
import type { ApplicationServicePlaceholder } from "./types.js";

export const reportService: ApplicationServicePlaceholder = {
  name: "report",
  implemented: false,
  description: "报表与指标聚合服务占位。",
};