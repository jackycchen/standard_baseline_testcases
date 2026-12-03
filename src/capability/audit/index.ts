/**
 * 审计能力占位。
 * 后续 Work 实现操作审计、MCP 调用审计与 Agent 产物追溯。
 */
import type { CapabilityPlaceholder } from "../types.js";

export const audit: CapabilityPlaceholder = {
  name: "audit",
  implemented: false,
  description: "审计能力占位（操作记录、MCP 调用、版本变更）。",
};