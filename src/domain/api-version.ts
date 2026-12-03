/**
 * ApiVersion：接口的具体契约版本。
 * 对应 prd.md 7.3「两级模型」中的接口版本层。
 */
import type { AuditFields, ISODateString } from "./common.js";
import type { ApiVersionStatus } from "./api-version-status.js";

export interface ApiVersion extends AuditFields {
  id: string;
  apiId: string;
  /** 版本号，如 v1、2026-01。 */
  version: string;
  status: ApiVersionStatus;
  /** 同一 Api 下最多一个默认版本（PRD 7.3 约束）。 */
  isDefault: boolean;
  /** 契约签名/指纹，骨架阶段仅占位。 */
  signature?: string;
  schemaHash?: string;
  activatedAt?: ISODateString;
  deprecatedAt?: ISODateString;
  retiredAt?: ISODateString;
}