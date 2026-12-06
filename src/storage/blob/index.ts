/**
 * 内容寻址存储占位（本地盘 / NFS / S3）。
 * BlobStore 接口定义在 capability/storage，本目录留待后续 Work 落地物理实现。
 */
import type { StoragePlaceholder } from "../types.js";

export const blobStorage: StoragePlaceholder = {
  kind: "blob",
  connected: false,
  description: "内容寻址 Blob 存储占位：大报文、执行明细与报表文件。",
};