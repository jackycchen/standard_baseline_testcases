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

/** 每个状态允许到达的下一状态（只读，避免调用方篡改）。 */
export const API_VERSION_TRANSITIONS: Readonly<
  Record<ApiVersionStatus, readonly ApiVersionStatus[]>
> = {
  [ApiVersionStatus.DRAFT]: [ApiVersionStatus.ACTIVE],
  [ApiVersionStatus.ACTIVE]: [ApiVersionStatus.DEPRECATED],
  [ApiVersionStatus.DEPRECATED]: [ApiVersionStatus.RETIRED],
  [ApiVersionStatus.RETIRED]: [],
};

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

/** 返回该状态允许的下一状态列表；终态 RETIRED 返回空数组。 */
export function nextStatuses(from: ApiVersionStatus): readonly ApiVersionStatus[] {
  const allowed = (API_VERSION_TRANSITIONS as Readonly<Record<string, readonly ApiVersionStatus[]>>)[
    from
  ];

  return allowed ?? [];
}