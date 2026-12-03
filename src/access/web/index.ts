/**
 * Web UI 接入入口占位。
 * 后续 Work 在此实现页面路由、会话与权限跳转，本 Work 不实现。
 */
import type { AccessPlaceholder } from "../types.js";

export const webAccess: AccessPlaceholder = {
  channel: "WEB",
  implemented: false,
  description: "Web UI 接入层占位：接口/版本管理、用例、基线、执行、差异与报表页面。",
};