/**
 * 能力层占位类型。
 *
 * 能力层提供可复用的领域能力（版本解析、匹配、差异、权限、审计、存储抽象），
 * 不感知具体接入协议；骨架阶段只声明边界。
 */

export type CapabilityName = "version-resolver" | "match" | "diff" | "authz" | "audit" | "storage";

export interface CapabilityPlaceholder {
  readonly name: CapabilityName;
  readonly implemented: false;
  readonly description: string;
}