/**
 * TestCaseVersion：用例的不可变版本快照（PRD 9.4 F-054 / 11.3）。
 *
 * TestCase.current_version_id → TestCaseVersion.id；
 * BaselineItem.case_version_id → TestCaseVersion.id（引用式快照）。
 *
 * PRD 11.3 约束：TestCaseVersion 只允许追加，禁止 UPDATE/DELETE，
 * 因此该实体没有 updatedAt，内容与哈希在冻结后不再变化。
 */
import { createHash } from "node:crypto";

import type { ISODateString } from "./common.js";
import type { TestCaseContent, TestCaseProvenance } from "./test-case.js";

export interface TestCaseVersion {
  id: string;
  /** 稳定的用例标识，对应 TestCase.id。 */
  caseId: string;
  /** 同一用例下单调递增的版本序号，从 1 开始。 */
  versionNo: number;
  /** 规范化内容的 SHA-256 十六进制摘要。 */
  contentHash: string;
  /** 冻结的用例内容快照。 */
  content: TestCaseContent;
  provenance: TestCaseProvenance;
  createdBy: string;
  changeReason?: string;
  /** 版本冻结时间；与 createdAt 一致，但语义上标记不可变起点。 */
  frozenAt: ISODateString;
  createdAt: ISODateString;
}

/** 追加新版本时的输入；versionNo 由仓储原子分配。 */
export type NewTestCaseVersion = Omit<TestCaseVersion, "versionNo">;

/**
 * 规范化序列化：递归按键名排序并丢弃 undefined 字段。
 *
 * 相同内容无论对象键顺序如何都得到同一字符串，从而保证 contentHash 稳定；
 * 可选的 undefined 字段不参与哈希，避免「缺省」与「显式 undefined」产生不同版本。
 *
 * 键名为 `__proto__` 的普通数据键同样参与序列化：`canonicalize` 使用
 * `Object.create(null)` + `defineProperty` 写入，避免普通对象赋值触发
 * `Object.prototype.__proto__` setter 而静默丢键（以及潜在的原型污染）。
 */
export function canonicalTestCaseContent(content: TestCaseContent): string {
  return canonicalJsonStringify(content);
}

/** 规范化 JSON 序列化；供领域内其他深比较复用（如 provenance 不可变校验）。 */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/** 计算用例内容的 SHA-256 摘要（十六进制小写）。 */
export function hashTestCaseContent(content: TestCaseContent): string {
  return createHash("sha256").update(canonicalTestCaseContent(content), "utf8").digest("hex");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }

  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    // 无原型对象没有 __proto__ setter；再配合 defineProperty，
    // 键名 "__proto__" 会作为普通自有可枚举属性保留并参与 JSON 序列化。
    const normalized = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(source).sort()) {
      const child = source[key];
      if (child === undefined) {
        continue;
      }
      Object.defineProperty(normalized, key, {
        value: canonicalize(child),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return normalized;
  }

  return value;
}
