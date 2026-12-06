/**
 * 应用层端口：时间与 ID 生成。
 *
 * 让应用服务不直接依赖 `Date.now()` / `randomUUID()`，测试可以注入确定性实现。
 */
import { randomUUID } from "node:crypto";

import type { ISODateString } from "../domain/common.js";

export interface Clock {
  now(): ISODateString;
}

export interface IdGenerator {
  next(prefix: string): string;
}

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
};

export const systemIdGenerator: IdGenerator = {
  next: (prefix: string) => `${prefix}_${randomUUID()}`,
};