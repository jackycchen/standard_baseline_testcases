/**
 * 应用服务层占位类型。
 *
 * 应用层编排领域对象与能力层，承载业务用例；骨架阶段只声明服务边界。
 */

export type ApplicationServiceName =
  | "api-management"
  | "testcase"
  | "baseline"
  | "execution"
  | "diff"
  | "report";

export interface ApplicationServicePlaceholder {
  readonly name: ApplicationServiceName;
  readonly implemented: false;
  readonly description: string;
}