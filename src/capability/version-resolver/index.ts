/**
 * 版本解析能力占位。
 * 后续 Work 实现「未指定版本时解析 Api 默认版本」等策略。
 */
import type { CapabilityPlaceholder } from "../types.js";

export const versionResolver: CapabilityPlaceholder = {
  name: "version-resolver",
  implemented: false,
  description: "ApiVersion 解析策略占位（默认版本、显式版本、环境覆盖）。",
};