/**
 * ApiVersion 状态机。
 *
 * PRD 7.3 规定的唯一合法路径：
 *   DRAFT → ACTIVE → DEPRECATED → RETIRED
 *
 * 状态迁移只允许相邻的下一步，禁止跳转（如 DRAFT → RETIRED）与回退。
 */

export const ApiVersionStatus = {
  DRAFT: "DRAFT",
  ACTIVE: "ACTIVE",
  DEPRECATED: "DEPRECATED",
  RETIRED: "RETIRED",
} as const;

export type ApiVersionStatus = (typeof ApiVersionStatus)[keyof typeof ApiVersionStatus];

/**
 * 每个状态允许到达的下一状态。
 *
 * 迁移表在运行时深冻结：调用方即使拿到引用也无法 push/改写，避免全局状态机被篡改。
 */
const TRANSITIONS: Record<ApiVersionStatus, readonly ApiVersionStatus[]> = {
  [ApiVersionStatus.DRAFT]: [ApiVersionStatus.ACTIVE],
  [ApiVersionStatus.ACTIVE]: [ApiVersionStatus.DEPRECATED],
  [ApiVersionStatus.DEPRECATED]: [ApiVersionStatus.RETIRED],
  [ApiVersionStatus.RETIRED]: [],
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

export const API_VERSION_TRANSITIONS: Readonly<
  Record<ApiVersionStatus, readonly ApiVersionStatus[]>
> = deepFreeze(TRANSITIONS);

export class InvalidApiVersionTransitionError extends Error {
  readonly code = "INVALID_API_VERSION_TRANSITION" as const;

  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Invalid ApiVersion transition: ${from} -> ${to}`);
    this.name = "InvalidApiVersionTransitionError";
  }
}

/** 判断 from → to 是否为合法迁移；对未知状态值同样返回 false。 */
export function canTransition(from: ApiVersionStatus, to: ApiVersionStatus): boolean {
  const allowed = (API_VERSION_TRANSITIONS as Readonly<Record<string, readonly ApiVersionStatus[]>>)[
    from
  ];

  return Array.isArray(allowed) && allowed.includes(to);
}

/** 合法性校验：非法迁移抛出 InvalidApiVersionTransitionError。 */
export function assertTransition(from: ApiVersionStatus, to: ApiVersionStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidApiVersionTransitionError(from, to);
  }
}

/**
 * 返回该状态允许的下一状态列表；终态 RETIRED 返回空数组。
 *
 * 对未知状态值（包括原型链键如 "toString"）返回空数组，不抛 TypeError；
 * 始终返回冻结副本，调用方无法通过返回值反向修改内部迁移表。
 */
export function nextStatuses(from: ApiVersionStatus): readonly ApiVersionStatus[] {
  const allowed = (API_VERSION_TRANSITIONS as Readonly<Record<string, readonly ApiVersionStatus[]>>)[
    from
  ];

  // 原型链键会取到函数而非数组，因此必须显式用 Array.isArray 收窄。
  return Object.freeze(Array.isArray(allowed) ? [...allowed] : []);
}