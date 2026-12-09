/**
 * 存储层占位类型。
 *
 * 存储层负责 PostgreSQL / Redis / 内容寻址本地盘的物理实现；
 * 骨架阶段不建立任何连接（connected 恒为 false）。
 */

export type StorageKind = "pg" | "redis" | "blob";

export interface StoragePlaceholder {
  readonly kind: StorageKind;
  readonly connected: false;
  readonly description: string;
}