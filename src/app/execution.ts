/**
 * 执行应用服务占位。
 * 后续 Work 实现执行调度、结果落盘与状态流转；本 Work 不做任何真实调用。
 */
import type { ApplicationServicePlaceholder } from "./types.js";

export const executionService: ApplicationServicePlaceholder = {
  name: "execution",
  implemented: false,
  description: "回归执行编排服务占位。",
};