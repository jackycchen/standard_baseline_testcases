/**
 * 权限能力占位。
 * 后续 Work 实现角色、scope、项目级数据隔离与 MCP 客户端授权。
 */
import type { CapabilityPlaceholder } from "../types.js";

export const authz: CapabilityPlaceholder = {
  name: "authz",
  implemented: false,
  description: "权限校验能力占位（角色、scope、项目隔离）。",
};