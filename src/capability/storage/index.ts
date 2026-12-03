/**
 * 存储抽象：BlobStore。
 *
 * 内容寻址存储接口，PRD 13.9 定义的 Java 版接口在本骨架中映射为 TypeScript。
 * 骨架阶段只提供内存实现 InMemoryBlobStore；PG/Redis/本地盘/NFS/S3 实现留给后续 Work。
 */
import { createHash } from "node:crypto";

import type { CapabilityPlaceholder } from "../types.js";

export type StorageType = "MEMORY" | "PG" | "REDIS" | "FS" | "NFS" | "S3";

export interface BlobPutResult {
  /** 内容寻址哈希（SHA-256 十六进制）。 */
  hash: string;
  /** 字节数。 */
  size: number;
  storageType: StorageType;
}

export interface BlobStore {
  readonly type: StorageType;
  put(content: string | Uint8Array): Promise<BlobPutResult>;
  get(hash: string): Promise<Uint8Array | null>;
  exists(hash: string): Promise<boolean>;
  delete(hash: string): Promise<boolean>;
}

/** 内存实现：Map + SHA-256，仅用于开发与测试，不持久化。 */
export class InMemoryBlobStore implements BlobStore {
  readonly type: StorageType = "MEMORY";

  private readonly blobs = new Map<string, Uint8Array>();

  async put(content: string | Uint8Array): Promise<BlobPutResult> {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : copyBytes(content);
    const hash = createHash("sha256").update(bytes).digest("hex");

    this.blobs.set(hash, bytes);

    return { hash, size: bytes.byteLength, storageType: this.type };
  }

  async get(hash: string): Promise<Uint8Array | null> {
    const stored = this.blobs.get(hash);
    return stored === undefined ? null : copyBytes(stored);
  }

  async exists(hash: string): Promise<boolean> {
    return this.blobs.has(hash);
  }

  async delete(hash: string): Promise<boolean> {
    return this.blobs.delete(hash);
  }

  /** 当前缓存的内容条目数，便于测试与观测。 */
  get size(): number {
    return this.blobs.size;
  }
}

/** 能力层存储占位的元数据，供 README 与后续装配使用。 */
export const storageCapability: CapabilityPlaceholder = {
  name: "storage",
  implemented: false,
  description: "内容寻址存储抽象（BlobStore 接口 + 内存实现）。",
};

function copyBytes(bytes: Uint8Array): Uint8Array {
  return Uint8Array.from(bytes);
}