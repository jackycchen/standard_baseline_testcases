/**
 * TestCase 状态机（PRD 9.4 F-051 / F-052）。
 *
 * PRD 规定的唯一合法路径：
 *   DRAFT → PENDING_REVIEW → ADOPTED → DEPRECATED
 *
 * 草稿可编辑；待评审锁定；已采纳修改生成新版本而不是迁移状态；
 * 已废弃是终态，不参与后续执行。
 */

export const TestCaseStatus = {
  DRAFT: "DRAFT",
  PENDING_REVIEW: "PENDING_REVIEW",
  ADOPTED: "ADOPTED",
  DEPRECATED: "DEPRECATED",
} as const;

export type TestCaseStatus = (typeof TestCaseStatus)[keyof typeof TestCaseStatus];

/**
 * 每个状态允许到达的下一状态。
 *
 * 迁移表在运行时深冻结，调用方即使拿到引用也无法改写全局状态机。
 */
const TRANSITIONS: Record<TestCaseStatus, readonly TestCaseStatus[]> = {
  [TestCaseStatus.DRAFT]: [TestCaseStatus.PENDING_REVIEW],
  [TestCaseStatus.PENDING_REVIEW]: [TestCaseStatus.ADOPTED],
  [TestCaseStatus.ADOPTED]: [TestCaseStatus.DEPRECATED],
  [TestCaseStatus.DEPRECATED]: [],
};

function deepFreeze<T extends object>(value: T): T {
  for (const key of Object.keys(value)) {
    const child = (value as Record<string, unknown>)[key];
    if (typeof child === "object" && child !== null) {
      deepFreeze(child);
    }
  }

  return Object.freeze(value);
}

export const TEST_CASE_TRANSITIONS: Readonly<
  Record<TestCaseStatus, readonly TestCaseStatus[]>
> = deepFreeze(TRANSITIONS);

export class InvalidTestCaseTransitionError extends Error {
  readonly code = "INVALID_TEST_CASE_TRANSITION" as const;

  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Invalid TestCase transition: ${from} -> ${to}`);
    this.name = "InvalidTestCaseTransitionError";
  }
}

/** 判断 from → to 是否为合法迁移；对未知状态值同样返回 false。 */
export function canTransitionCase(from: TestCaseStatus, to: TestCaseStatus): boolean {
  const allowed = (TEST_CASE_TRANSITIONS as Readonly<Record<string, readonly TestCaseStatus[]>>)[
    from
  ];

  return Array.isArray(allowed) && allowed.includes(to);
}

/** 合法性校验：非法迁移抛出 InvalidTestCaseTransitionError。 */
export function assertCaseTransition(from: TestCaseStatus, to: TestCaseStatus): void {
  if (!canTransitionCase(from, to)) {
    throw new InvalidTestCaseTransitionError(from, to);
  }
}

/**
 * 返回该状态允许的下一状态列表；终态 DEPRECATED 返回空数组。
 *
 * 对未知状态值（包括原型链键）返回空数组，不抛 TypeError；
 * 始终返回冻结副本，调用方无法通过返回值反向修改内部迁移表。
 */
export function nextCaseStatuses(from: TestCaseStatus): readonly TestCaseStatus[] {
  const allowed = (TEST_CASE_TRANSITIONS as Readonly<Record<string, readonly TestCaseStatus[]>>)[
    from
  ];

  return Object.freeze(Array.isArray(allowed) ? [...allowed] : []);
}

/**
 * 只有已采纳（ADOPTED）用例参与后续执行；草稿/待评审尚未进入标准集，
 * 已废弃用例明确排除（PRD 9.4「已废弃不参与执行」）。
 */
export function isCaseExecutable(status: TestCaseStatus): boolean {
  return status === TestCaseStatus.ADOPTED;
}
