/**
 * 差异引擎能力占位。
 * 后续 Work 实现兼容/破坏性/未知的差异分类与 DiffItem 生成，本 Work 不写算法。
 */
import type { CapabilityPlaceholder } from "../types.js";

export const diffEngine: CapabilityPlaceholder = {
  name: "diff",
  implemented: false,
  description: "契约与执行差异引擎占位（COMPATIBLE / BREAKING / UNKNOWN）。",
};