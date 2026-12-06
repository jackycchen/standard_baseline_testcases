/**
 * 匹配引擎能力占位。
 * 后续 Work 实现字段忽略规则、动态字段识别与响应比对匹配策略。
 */
import type { CapabilityPlaceholder } from "../types.js";

export const matchEngine: CapabilityPlaceholder = {
  name: "match",
  implemented: false,
  description: "响应匹配引擎占位（字段忽略、动态字段、结构化匹配）。",
};