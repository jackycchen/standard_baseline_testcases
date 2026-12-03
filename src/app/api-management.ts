/**
 * 接口与版本管理应用服务占位（PRD 7.3 两级模型）。
 * 后续 Work 实现 Api/ApiVersion 的增删改查、默认版本约束与状态机流转编排。
 */
import type { ApplicationServicePlaceholder } from "./types.js";

export const apiManagementService: ApplicationServicePlaceholder = {
  name: "api-management",
  implemented: false,
  description: "接口（Api）与接口版本（ApiVersion）管理服务占位。",
};