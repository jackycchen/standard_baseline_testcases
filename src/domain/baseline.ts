/**
 * Baseline：某一 ApiVersion 下已采纳用例的发布快照（PRD 9.6 F-080~F-083 / F-086 / F-088）。
 *
 * 设计要点：
 * - 基线按 ApiVersion 发布，versionNo 由仓储在原子写入段内自动分配（从 1 递增）。
 * - 快照是「采纳版本内容」的深拷贝，而不是对 TestCase.currentVersionId 的活引用：
 *   发布后即使用例继续演进，历史基线读取结果保持不变（PRD 14.5 #35）。
 * - 除 `isCurrent` 指针外，已发布基线的元数据与快照全部只读；仓储不提供 update。
 */
import { createHash } from "node:crypto";

import type { ISODateString } from "./common.js";
import { DomainError, DomainValidationError } from "./errors.js";
import type { TestCase, TestCaseContent } from "./test-case.js";
import { TestCaseStatus } from "./test-case-status.js";
import type { TestCaseVersion } from "./test-case-version.js";
import { canonicalJsonStringify } from "./test-case-version.js";

/**
 * 基线生命周期状态。
 *
 * 本切片只支持「发布」，因此发布即 ACTIVE；ARCHIVED 预留给后续的
 * 回滚 / 跨版本继承（F-084 / F-089），当前不会有迁移路径。
 */
export const BASELINE_STATUS = {
  ACTIVE: "ACTIVE",
  ARCHIVED: "ARCHIVED",
} as const;

export type BaselineStatus = (typeof BASELINE_STATUS)[keyof typeof BASELINE_STATUS];

/** 基线快照条目：用例标识 + 发布时刻采纳版本的完整内容。 */
export interface BaselineItem {
  /** 稳定用例标识（TestCase.id）。 */
  caseId: string;
  /** 发布时采纳的不可变版本标识（TestCaseVersion.id）。 */
  caseVersionId: string;
  /** 该版本的版本序号，便于展示与跨版本对比。 */
  caseVersionNo: number;
  /** 采纳版本内容哈希。 */
  contentHash: string;
  /** 冻结的用例内容深拷贝。 */
  content: TestCaseContent;
}

export interface Baseline {
  baselineId: string;
  apiVersionId: string;
  /** 同一 ApiVersion 下从 1 单调递增的唯一版本号。 */
  versionNo: number;
  name?: string;
  /** 变更说明（F-086，发布必填）。 */
  note: string;
  /** 发布人（F-082）。 */
  publishedBy: string;
  /** 发布时间（F-082）。 */
  publishedAt: ISODateString;
  status: BaselineStatus;
  /** 当前生效基线指针；同一 ApiVersion 至多一个为 true（F-083）。 */
  isCurrent: boolean;
  itemCount: number;
  /** 快照内容哈希，可作为 ETag。 */
  contentHash: string;
  items: BaselineItem[];
}

/** 待发布基线；versionNo 由仓储原子分配。 */
export type NewBaseline = Omit<Baseline, "versionNo">;

export interface PublishBaselineInput {
  /** 可选的基线名称。 */
  name?: string | null;
  /** 变更说明，发布必填。 */
  note: string;
  /** 发布人。 */
  publishedBy: string;
  /**
   * 可选：显式指定纳入快照的用例。
   *
   * 省略时快照该 ApiVersion 下全部 ADOPTED 用例；显式指定时逐条校验状态，
   * 任何非 ADOPTED 用例都会被拒绝（BASELINE_CASE_NOT_ADOPTED）。
   */
  caseIds?: readonly string[];
}

export interface NormalizedBaselineMetadata {
  name?: string;
  note: string;
  publishedBy: string;
}

/** 已读取「用例投影 + 当前版本」的待快照输入。 */
export interface BaselineCaseSnapshot {
  readonly testCase: TestCase;
  readonly version: TestCaseVersion;
}

export const BASELINE_NAME_MAX_LENGTH = 128;
export const BASELINE_NOTE_MAX_LENGTH = 1000;
export const BASELINE_PUBLISHED_BY_MAX_LENGTH = 64;
export const BASELINE_CASE_IDS_MAX_COUNT = 1000;

/** 空基线：没有任何可纳入的 ADOPTED 用例。 */
export class BaselineEmptyError extends DomainError {
  constructor() {
    super("BASELINE_EMPTY", "A baseline requires at least one ADOPTED test case");
  }
}

/** 非 ADOPTED 用例不得进入基线（F-081）。 */
export class BaselineCaseNotAdoptedError extends DomainError {
  constructor(readonly caseIds: readonly string[]) {
    super(
      "BASELINE_CASE_NOT_ADOPTED",
      "Only ADOPTED test cases can be included in a baseline",
      { caseIds: [...caseIds] },
    );
    this.name = "BaselineCaseNotAdoptedError";
  }
}

/** 校验并规范化发布元数据：note 必填，publishedBy 必填，name 可选。 */
export function normalizeBaselineMetadata(input: {
  name?: unknown;
  note?: unknown;
  publishedBy?: unknown;
}): NormalizedBaselineMetadata {
  const issues: string[] = [];

  const note = requireTrimmed(
    input.note,
    "note",
    BASELINE_NOTE_MAX_LENGTH,
    issues,
  );
  const publishedBy = requireTrimmed(
    input.publishedBy,
    "publishedBy",
    BASELINE_PUBLISHED_BY_MAX_LENGTH,
    issues,
  );
  const name = optionalTrimmed(input.name, "name", BASELINE_NAME_MAX_LENGTH, issues);

  if (issues.length > 0) {
    throw new DomainValidationError(issues);
  }

  return {
    note,
    publishedBy,
    ...(name === undefined ? {} : { name }),
  };
}

/** 规范化显式用例列表：非数组 / 非字符串 / 超长时抛出校验错误。 */
export function normalizeBaselineCaseIds(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  const issues: string[] = [];
  if (!Array.isArray(raw)) {
    issues.push("caseIds must be an array of strings");
  } else {
    if (raw.length > BASELINE_CASE_IDS_MAX_COUNT) {
      issues.push(`caseIds must contain at most ${BASELINE_CASE_IDS_MAX_COUNT} items`);
    }
    const normalized: string[] = [];
    const seen = new Set<string>();
    for (const [index, item] of raw.entries()) {
      if (typeof item !== "string" || item.trim().length === 0) {
        issues.push(`caseIds[${index}] must be a non-empty string`);
        continue;
      }
      const caseId = item.trim();
      if (seen.has(caseId)) {
        continue;
      }
      seen.add(caseId);
      normalized.push(caseId);
    }

    if (issues.length > 0) {
      throw new DomainValidationError(issues);
    }

    return normalized;
  }

  throw new DomainValidationError(issues);
}

/**
 * 由「用例 + 采纳版本」构造深拷贝快照。
 *
 * 规则：
 * - 至少一条用例，否则 BaselineEmptyError；
 * - 所有用例必须为 ADOPTED，否则 BaselineCaseNotAdoptedError（返回全部违规 caseId）；
 * - 内容与用例版本解耦：即使调用方之后修改了源对象，快照也不受影响。
 */
export function buildBaselineItems(
  snapshots: readonly BaselineCaseSnapshot[],
): BaselineItem[] {
  if (snapshots.length === 0) {
    throw new BaselineEmptyError();
  }

  const notAdopted = snapshots
    .filter((snapshot) => snapshot.testCase.status !== TestCaseStatus.ADOPTED)
    .map((snapshot) => snapshot.testCase.id);
  if (notAdopted.length > 0) {
    throw new BaselineCaseNotAdoptedError(notAdopted);
  }

  return snapshots
    .map(({ testCase, version }) => ({
      caseId: testCase.id,
      caseVersionId: version.id,
      caseVersionNo: version.versionNo,
      contentHash: version.contentHash,
      // structuredClone 保留 __proto__ 等自有数据键，同时切断与仓储对象的引用。
      content: structuredClone(version.content),
    }))
    .sort((left, right) => left.caseId.localeCompare(right.caseId));
}

/** 计算基线快照的内容哈希（键顺序无关，SHA-256 十六进制）。 */
export function hashBaselineItems(items: readonly BaselineItem[]): string {
  return createHash("sha256")
    .update(canonicalJsonStringify(items), "utf8")
    .digest("hex");
}

function requireTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string {
  if (typeof raw !== "string") {
    issues.push(`${field} is required`);
    return "";
  }

  const value = raw.trim();
  if (value.length === 0) {
    issues.push(`${field} must not be empty`);
  } else if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value;
}

function optionalTrimmed(
  raw: unknown,
  field: string,
  maxLength: number,
  issues: string[],
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string") {
    issues.push(`${field} must be a string`);
    return undefined;
  }

  const value = raw.trim();
  if (value.length > maxLength) {
    issues.push(`${field} must be at most ${maxLength} characters`);
  }

  return value.length === 0 ? undefined : value;
}
