/**
 * TestCaseVersion：用例的不可变版本快照。
 *
 * PRD 11.2：TestCase.current_version_id → TestCaseVersion.id；
 * TestCaseVersion.content_hash → ContentBlob.hash；
 * BaselineItem.case_version_id → TestCaseVersion.id（引用式快照）。
 * PRD 11.3 规定 TestCaseVersion 只允许追加，禁止 UPDATE/DELETE。
 */
import type { AuditFields, ISODateString } from "./common.js";

export interface TestCaseVersion extends AuditFields {
  id: string;
  testCaseId: string;
  /** 同一用例下单调递增的版本序号。 */
  versionNo: number;
  /** 用例内容哈希（SHA-256 十六进制），指向 ContentBlob。 */
  contentHash: string;
  /** 冻结时间；用例版本一旦冻结不可再修改。 */
  frozenAt?: ISODateString;
  /** 冻结说明/变更备注。 */
  note?: string;
}