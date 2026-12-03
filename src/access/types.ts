/**
 * 接入层占位类型。
 *
 * 接入层负责协议适配（Web UI / Canon MCP / CI API），
 * 骨架阶段只声明入口，不实现任何协议、鉴权或路由。
 */

export type AccessChannel = "WEB" | "MCP" | "CI";

export interface AccessPlaceholder {
  readonly channel: AccessChannel;
  readonly implemented: false;
  readonly description: string;
}