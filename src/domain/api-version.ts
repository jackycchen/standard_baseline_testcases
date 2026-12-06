/**
 * ApiVersion：接口的具体契约版本。
 * 对应 prd.md 7.3「两级模型」中的接口版本层，字段对齐 prd.md 11.3 api_version 表。
 */
import type { AuditFields, ISODateString } from "./common.js";
import type { ApiVersionStatus } from "./api-version-status.js";

/** 版本识别策略，对齐 PRD F-015 / 11.3 version_source。 */
export const API_VERSION_SOURCES = ["PATH", "HEADER", "QUERY", "MEDIA_TYPE", "MANUAL"] as const;

export type ApiVersionSource = (typeof API_VERSION_SOURCES)[number];

/** 兼容性声明，对齐 PRD F-019 / 11.3 compatibility。 */
export const API_VERSION_COMPATIBILITIES = ["COMPATIBLE", "BREAKING", "UNKNOWN"] as const;

export type ApiVersionCompatibility = (typeof API_VERSION_COMPATIBILITIES)[number];

export interface ApiVersion extends AuditFields {
  id: string;
  apiId: string;
  /** 版本号标签，如 v1、2026-11。 */
  versionLabel: string;
  /** 版本识别策略；决定后续 pathPattern/header/query/mediaType 哪个字段生效。 */
  versionSource: ApiVersionSource;
  status: ApiVersionStatus;
  /** 同一 Api 下最多一个默认版本（PRD 7.3 约束）。 */
  isDefault: boolean;
  /** PATH 识别策略使用的路径模式。 */
  pathPattern?: string;
  /** PATH 识别策略使用的版本正则，例如 v(\d+)。 */
  versionRegex?: string;
  /** HEADER 识别策略使用的请求头名。 */
  headerKey?: string;
  /** QUERY 识别策略使用的查询参数名。 */
  queryKey?: string;
  /** MEDIA_TYPE 识别策略使用的媒体类型。 */
  mediaType?: string;
  /** 相对上一版本的兼容性声明（PRD F-019）。 */
  compatibility: ApiVersionCompatibility;
  /** 上一版本 ApiVersion.id，首个版本为空。 */
  previousVersionId?: string;
  /** 契约签名/指纹（SHA-256 十六进制），本切片仅占位。 */
  signatureHash?: string;
  schemaHash?: string;
  activatedAt?: ISODateString;
  deprecatedAt?: ISODateString;
  retiredAt?: ISODateString;
}