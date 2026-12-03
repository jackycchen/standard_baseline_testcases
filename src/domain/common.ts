/**
 * 领域层通用类型。
 *
 * 领域层不得依赖接入层、应用层、能力层与存储层，保持纯类型与纯函数。
 */

export type ISODateString = string;

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

/** 通用实体标识。 */
export interface EntityRef {
  id: string;
}

/** 所有持久化实体共有的审计字段。 */
export interface AuditFields {
  createdAt: ISODateString;
  updatedAt: ISODateString;
}