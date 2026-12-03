/**
 * Baseline：某一 ApiVersion 下的用例基线快照。
 * PRD 11.2：BaselineItem 通过 case_version_id 引用 TestCaseVersion（引用式快照），
 * Baseline.content_hash 作为 ETag。
 *
 * 注意：PRD 未定义 Baseline 状态枚举，此处为骨架期暂定值，后续需确认。
 */
import type { AuditFields, JsonValue } from "./common.js";
import type { TestCaseVersion } from "./test-case-version.js";

export const BASELINE_STATUS = {
  DRAFT: "DRAFT",
  ACTIVE: "ACTIVE",
  ARCHIVED: "ARCHIVED",
} as const;

export type BaselineStatus = (typeof BASELINE_STATUS)[keyof typeof BASELINE_STATUS];

export interface BaselineItem {
  id: string;
  baselineId: string;
  testCaseId: string;
  caseVersionId: TestCaseVersion["id"];
  /** 是否为门禁必过项。 */
  required: boolean;
  /** 该项的匹配/忽略规则快照，骨架期保留原始 JSON。 */
  rules?: JsonValue;
}

export interface Baseline extends AuditFields {
  id: string;
  apiVersionId: string;
  name: string;
  status: BaselineStatus;
  isDefault: boolean;
  /** 基线内容哈希，用作 ETag。 */
  contentHash: string;
  items: BaselineItem[];
}