/**
 * Api：逻辑接口，业务身份跨版本稳定。
 * 对应 prd.md 7.3「两级模型」中的逻辑接口层。
 */
import type { AuditFields } from "./common.js";

export interface Api extends AuditFields {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  /** 负责人。 */
  owner?: string;
  /** 所属模块。 */
  module?: string;
  tags: string[];
}