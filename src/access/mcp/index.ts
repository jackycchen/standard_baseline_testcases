/**
 * Canon MCP 接入入口占位。
 * 后续 Work 在此实现 Streamable HTTP/SSE 传输、OAuth2/API Key/mTLS 与工具协议，本 Work 不实现。
 */
import type { AccessPlaceholder } from "../types.js";

export const mcpAccess: AccessPlaceholder = {
  channel: "MCP",
  implemented: false,
  description: "Canon MCP 接入层占位：只读工具、执行工具、Agent 任务与批量写工具。",
};