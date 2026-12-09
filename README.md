# 圭臬 CanonAPI · 接口标准测试集与基线回归平台

**圭臬 CanonAPI** 是一个面向接口标准测试集与基线回归的平台：按「逻辑接口 + 接口版本」维护标准用例，以已采纳用例形成基线，在接口改动后执行回归并与基线做字段级差异对比，同时通过 Canon MCP 向外部系统提供标准集获取、托管执行与 Agent 辅助录入能力。

> 以标准为尺，以基线为锚。

## 当前仓库状态

本仓库目前仅包含以下文件：

- `prd.md` — 产品需求文档（PRD）
- `LICENSE` — 开源许可证

尚未包含任何实现代码、构建脚本或部署配置。

## 后续实现说明

后续的设计与实现**以 `prd.md` 为准**，包括但不限于：

- 产品目标、范围与 MVP 边界
- 接口版本模型（Api + ApiVersion）、版本识别与兼容性声明
- 标准用例、评审采纳、基线与跨版本迁移
- 执行回放、差异对比与差异处理闭环
- Canon MCP 工具清单与鉴权、审计、限流要求
- Agent 任务、置信度分级与人工复核流程
- 数据模型与混合存储方案 D（PostgreSQL + 本地盘内容寻址）

如实现与本 README 存在出入，以 `prd.md` 为最终依据。

## 许可

本项目采用仓库根目录 `LICENSE` 中所列的许可条款。
# 圭臬 CanonAPI 接口标准测试集与基线回归平台

> **当前状态：第二个 P0 垂直切片。** 已实现项目、接口（Api）、接口版本（ApiVersion）
> 与标准测试用例（TestCase）的最小管理能力：领域校验、状态机、单默认版本、兼容性声明、
> PATH/HEADER/QUERY 版本识别、不可变用例版本与评审/采纳/废弃流转，以及基于内存仓储的
> REST API。录制导入、基线、执行、差异、MCP、前端与数据库迁移仍由后续 Work 实现。

## 技术栈

| 项 | 选型 |
|---|---|
| 运行时 | Node.js 22 LTS（`engines.node >= 22`） |
| 语言 | TypeScript（ESM、`strict`、`module: NodeNext`） |
| Web 框架 | Fastify 4.x |
| 包管理 | npm |
| 构建 | `tsc -p tsconfig.build.json`，产物输出到 `dist/` |
| 测试 | Node 内置 test runner（`node --import tsx --test`） |

运行时依赖仅有 `fastify`；开发依赖仅有 `typescript`、`@types/node`、`tsx`。

## 快速开始

前置条件：Node.js >= 22、npm。

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
```

启动后：

```bash
curl -s http://127.0.0.1:3000/healthz
# {"status":"ok","version":"0.1.0"}

curl -s -i http://127.0.0.1:3000/not-found
# HTTP/1.1 404 Not Found
# {"error":{"code":"NOT_FOUND","message":"Route not found","path":"/not-found"}}
```

端口与日志级别通过环境变量控制（模板见根目录 `.env.example`，键仅 `PORT` 与 `LOG_LEVEL`）：

```bash
cp .env.example .env

npm start                            # 等价 node dist/index.js，不会自动加载 .env
node --env-file=.env dist/index.js   # 需要 .env 生效时使用
```

> `npm start` **不会**自动读取 `.env`。若希望模板中的值生效，请使用 `node --env-file=.env dist/index.js`，或在 shell 中直接 `export PORT=3000 LOG_LEVEL=info`。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3000` | HTTP 监听端口；非法值启动即失败 |
| `LOG_LEVEL` | `info` | `fatal` / `error` / `warn` / `info` / `debug` / `trace` / `silent` |

## 分层架构与目录职责

分层对齐 `prd.md` 7.1 节：

| 层 | 目录 | 职责 | 本 Work 状态 |
|---|---|---|---|
| 接入层 | `src/access/http` | REST 路由与统一错误处理器 | **已实现**（`/api/v1`） |
| 应用层 | `src/app/` | 接口/版本与用例编排、仓储端口与 AppError | **已实现**（api-management、testcase）；其余占位 |
| 能力层 | `src/capability/` | 版本解析、匹配、差异、权限、审计、存储抽象 | `version-resolver` 与 `BlobStore` 已实现；其余占位 |
| 领域层 | `src/domain/` | 领域类型、状态机常量与纯函数 | **已实现**（纯类型 + 纯函数） |
| 存储层 | `src/storage/` | PostgreSQL、Redis、内容寻址存储；内存仓储 | `memory/` 已实现；`pg`/`redis`/`blob` 仍为空占位 |

进程装配：

- `src/config.ts`：`PORT` / `LOG_LEVEL` 解析纯函数，非法值直接抛错。
- `src/version.ts`：运行时读取根 `package.json` 的版本号，失败降级为 `0.0.0`。
- `src/server.ts`：Fastify 组装根；默认共享一组内存仓储并装配 `ApiManagementService` 与 `TestCaseService`，注册 `/healthz`、`/api/v1` 路由与统一错误处理器。
- `src/index.ts`：读取环境变量、监听 `0.0.0.0`、处理 `SIGINT` / `SIGTERM` 优雅退出（10 秒超时后强制退出）。

## 领域模型

`src/domain/` 定义以下类型：

- `Project`：项目（名称、描述、`ACTIVE`/`ARCHIVED` 状态）。
- `Api`：逻辑接口，业务身份为「服务 + 方法 + 路径模式」。
- `ApiVersion`：具体契约版本，含 `status`、`isDefault`、`versionLabel`、`versionSource`、`pathPattern` / `versionRegex`、`headerKey` / `queryKey`、`mediaType`、`compatibility`、`previousVersionId`、`signatureHash` 等字段。
- `TestCase`：标准用例，归属 `ApiVersion`；包含名称、请求/期望响应规格、前置条件、断言、匹配规则、优先级（P0–P3，默认 P2）、标签、负责人与 `provenance`（`source` 为 `manual`/`agent`/`clone`，记录 `createdBy`）。
- `TestCaseVersion`：用例的**不可变**版本快照（`caseId` 稳定、`versionNo` 递增、`contentHash` 为规范化内容的 SHA-256），`TestCase.currentVersionId` 指向当前版本，历史只追加不覆盖。
- `HttpRequestSpec` / `HttpResponseSpec`：用例的请求与期望响应规格。
- `Baseline` / `BaselineItem`：基线快照，`BaselineItem.caseVersionId` 引用 `TestCaseVersion`。
- `Execution` / `ExecutionResult`：一次回归执行及其结果。
- `JsonValue`、`HttpMethod` 等通用类型。

### ApiVersion 状态机

唯一合法路径：

```text
DRAFT → ACTIVE → DEPRECATED → RETIRED
```

`src/domain/api-version-status.ts` 导出：

- `ApiVersionStatus` 常量与类型；
- `API_VERSION_TRANSITIONS` 迁移表；
- `canTransition(from, to)`：合法返回 `true`；
- `assertTransition(from, to)`：非法抛 `InvalidApiVersionTransitionError`（`code = INVALID_API_VERSION_TRANSITION`）；
- `nextStatuses(from)`：返回允许的下一状态，`RETIRED` 为空数组。

只允许相邻正向迁移：`DRAFT → ACTIVE → DEPRECATED → RETIRED`。任何跳级（如 `DRAFT → RETIRED`、`ACTIVE → RETIRED`）、任意回退（如 `ACTIVE → DRAFT`）以及自环（如 `ACTIVE → ACTIVE`）均会被拒绝。迁移表在运行时深冻结，`nextStatuses` 返回冻结副本。

> 说明：PRD 未定义 `Baseline` / `Execution` 的状态枚举，骨架中的取值为暂定，后续 Work 需确认。

### TestCase 状态机

唯一合法路径（PRD 9.4）：

```text
DRAFT → PENDING_REVIEW → ADOPTED → DEPRECATED
```

`src/domain/test-case-status.ts` 导出：

- `TestCaseStatus` 常量与类型；
- `TEST_CASE_TRANSITIONS` 迁移表；
- `canTransitionCase(from, to)` / `assertCaseTransition(from, to)`：非法迁移抛 `InvalidTestCaseTransitionError`；
- `nextCaseStatuses(from)`：返回允许的下一状态，`DEPRECATED` 为空数组；
- `isCaseExecutable(status)`：仅 `ADOPTED` 用例参与后续执行。

规则：草稿可编辑；待评审锁定（更新返回 `CASE_NOT_EDITABLE`）；已采纳用例的修改通过 `TestCaseVersion` 追加新版本，历史快照不可变；废弃必须填写原因（`CASE_DEPRECATION_REASON_REQUIRED`）；已废弃为终态且不参与后续执行。

## 存储抽象

`src/capability/storage/index.ts` 定义内容寻址接口：

```ts
interface BlobStore {
  readonly type: StorageType;
  put(content: string | Uint8Array): Promise<BlobPutResult>;
  get(hash: string): Promise<Uint8Array | null>;
  exists(hash: string): Promise<boolean>;
  delete(hash: string): Promise<boolean>;
}
```

当前仅提供 `InMemoryBlobStore`（`Map` + SHA-256），用于开发与测试，**不持久化**。
`src/storage/pg`、`src/storage/redis`、`src/storage/blob` 均为 `connected: false` 的占位，不连接任何数据库。

## HTTP 接口

### `GET /healthz`

```json
{ "status": "ok", "version": "0.1.0" }
```

### 未知路径

任何未注册路径返回 `404` 与统一错误体：

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route not found",
    "path": "/requested-path"
  }
}
```

### REST API（`/api/v1`，本切片）

| 方法与路径 | 说明 |
|---|---|
| `POST /api/v1/projects` | 创建项目 |
| `GET /api/v1/projects` | 项目列表（`{ items }`） |
| `GET /api/v1/projects/:projectId` | 项目详情 |
| `PATCH /api/v1/projects/:projectId` | 更新项目 |
| `POST /api/v1/projects/:projectId/archive` | 归档项目（幂等；归档后拒绝写操作） |
| `POST /api/v1/projects/:projectId/apis` | 登记 Api（唯一标识：service + method + pathPattern） |
| `GET /api/v1/projects/:projectId/apis` | Api 列表 |
| `GET /api/v1/projects/:projectId/apis/:apiId` | Api 详情 |
| `PATCH /api/v1/projects/:projectId/apis/:apiId` | 更新 Api 元信息 |
| `DELETE /api/v1/projects/:projectId/apis/:apiId` | 删除 Api 及其版本 |
| `POST /api/v1/projects/:projectId/apis/:apiId/versions` | 登记 ApiVersion（初始状态固定 DRAFT） |
| `GET /api/v1/projects/:projectId/apis/:apiId/versions` | 版本列表 |
| `GET/PATCH/DELETE /api/v1/projects/:projectId/apis/:apiId/versions/:versionId` | 版本详情/更新/删除 |
| `POST /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/transitions` | 状态迁移，body `{ "to": "ACTIVE" }` |
| `PUT/DELETE /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/default` | 设为/取消默认版本 |
| `POST /api/v1/projects/:projectId/apis/:apiId/resolve-version` | 版本识别，body `{ "path": "...", "headers": {}, "query": {} }` |
| `POST /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases` | 创建用例草稿（`provenance` 必填） |
| `GET /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases` | 用例列表（`{ items }`，可选 `?status=`） |
| `GET /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases/export` | 标准测试集只读 JSON 导出（仅 ADOPTED，`{ formatVersion, scope, cases }`；`export` 为保留路径段） |
| `GET/PATCH /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases/:caseId` | 用例详情/更新（仅 DRAFT 原地更新；ADOPTED 修改追加新版本） |
| `GET /api/v1/projects/:projectId/apis/:apiId/versions/:versionId/cases/:caseId/versions` | 不可变用例版本列表（按 `versionNo` 升序） |
| `POST .../cases/:caseId/submit-for-review` / `accept` | 提交评审 / 采纳 |
| `POST .../cases/:caseId/deprecate` | 废弃，body `{ "reason": "..." }` 必填 |

`GET .../cases/export` 以 HTTP 200 返回 JSON：`formatVersion` 为 `"1.0"`，
`scope` 包含 `projectId`、`apiId`、`apiVersionId`，`cases` 仅包含该接口版本下已采纳（`ADOPTED`）的用例，
按 `caseId` 的 UTF-16 码元升序排列。每项包含 `caseId`、`caseVersionId`、`versionNo`、`contentHash`
及当前不可变版本的 `content`。修改已采纳用例后，新导出引用新版本，旧版本仍可从用例版本列表读取。
无符合条件的用例时返回 `cases: []`；响应不附加导出时间。已归档项目和 `RETIRED` 接口版本仍可导出，
作用域不匹配则沿用用例读取接口的 404 错误。

错误统一返回：

```json
{
  "error": {
    "code": "VERSION_AMBIGUOUS",
    "numericCode": 40902,
    "message": "Api version is ambiguous; please specify the version explicitly",
    "path": "/api/v1/projects/p1/apis/a1/resolve-version",
    "details": { "candidates": [] }
  }
}
```

| code | numericCode | HTTP | 含义 |
|---|---|---|---|
| `VALIDATION_ERROR` | 40001 | 400 | 参数/领域校验失败，`details.issues` 列出全部问题 |
| `PROJECT_NOT_FOUND` | — | 404 | 项目不存在（PRD 未定义项目级数字码） |
| `PROJECT_ARCHIVED` | — | 409 | 项目已归档，拒绝写操作 |
| `API_NOT_FOUND` | 40401 | 404 | 接口不存在或不属于该项目 |
| `API_VERSION_NOT_FOUND` | 40404 | 404 | 版本不存在 |
| `VERSION_NOT_IDENTIFIED` | 40404 | 404 | 显式标记未命中：存在未命中的标记（即使另一个标记命中了唯一版本），或所有标记均无匹配；以及请求未携带标记且无默认版本 |
| `VERSION_RETIRED` | 40405 | 404 | 版本已下线（RETIRED） |
| `DUPLICATE_API` / `DUPLICATE_VERSION` / `INVALID_STATUS_TRANSITION` | 40901 | 409 | 版本/接口冲突、非法状态迁移 |
| `VERSION_NOT_DEFAULTABLE` | 40901 | 409 | 版本当前状态不允许作为默认版本：创建时固定 DRAFT（不能声明 `isDefault`），DRAFT 也不能被设为默认 |
| `VERSION_NOT_EDITABLE` | 40901 | 409 | 仅 DRAFT 版本允许 PATCH/DELETE；ACTIVE/DEPRECATED/RETIRED 的修改与删除被拒绝 |
| `VERSION_AMBIGUOUS` | 40902 | 409 | 多个版本同时命中，需显式指定 |
| `CASE_NOT_FOUND` | 40403 | 404 | 用例不存在或不属于该接口版本 |
| `CASE_NOT_EDITABLE` | 40901 | 409 | 待评审/已废弃用例不可编辑 |
| `INVALID_CASE_TRANSITION` | 40901 | 409 | 非法用例状态迁移，`details` 含 `from` / `to` / `allowed` |
| `CASE_DEPRECATION_REASON_REQUIRED` | 40001 | 400 | 废弃用例时原因为空 |
| `CASE_PROVENANCE_IMMUTABLE` | 40901 | 409 | `provenance` 创建后只读：PATCH 原样带回可通过，改写 `source`/`createdBy`/`clonedFrom`/`agentId` 被拒绝 |
| `CASE_UPDATE_CONFLICT` | 40901 | 409 | 并发修改在有限次 CAS 重试后仍冲突，需基于最新版本重试 |

> 版本标签按「去空白 + 去数字前 v 前缀 + 小写」归一化，因此 `v2`、`V2`、`2` 视为同一版本。
> 版本识别采用严格冲突语义：请求中出现的每个显式标记都必须命中同一个版本才算识别成功。
> 同一版本被多个标记命中（如 `path=/v1/...` + `X-API-Version: 1`）返回成功；只要有一个标记未命中
> （包括「一个标记命中唯一版本、另一个标记未命中」以及「所有标记都未命中」），都返回
> `VERSION_NOT_IDENTIFIED`；多个标记命中不同版本则返回 `VERSION_AMBIGUOUS`。请求中不存在的
> 识别字段不会计入标记，只有完全未携带任何标记时才回退默认版本。
> 兼容性为 `COMPATIBLE`/`BREAKING` 时必须声明同 Api 的 `previousVersionId`；`RETIRED` 会自动清除默认版本。
> 默认版本只能是 `ACTIVE`/`DEPRECATED`：新版本固定为 `DRAFT`，创建时声明 `isDefault: true` 返回
> `VERSION_NOT_DEFAULTABLE`，`PUT /default` 对 DRAFT 同样返回该错误；`ACTIVE`/`DEPRECATED`
> 迁移到 `RETIRED` 时自动清除默认。
> 只有 `DRAFT` 版本允许 `PATCH` 与 `DELETE`；`ACTIVE`/`DEPRECATED`/`RETIRED` 返回
> `VERSION_NOT_EDITABLE`。状态迁移、设默认/取消默认不受可变性限制（默认变更优先遵循
> 默认版本规则：RETIRED 返回 `VERSION_RETIRED`，DRAFT 返回 `VERSION_NOT_DEFAULTABLE`）。
> 归属 `RETIRED` 版本的标准用例集归档只读：`create`/`update`/`submit`/`accept`/`deprecate`
> 返回 `VERSION_RETIRED`（40405），`get`/`list` 读路径不受影响。
> `TestCase.provenance` 创建后只读（F-059 审计可信度）；`source` 为 `clone` 时
> `clonedFrom.caseId`/`clonedFrom.versionId` 必填，为 `agent` 时 `agentId` 必填。
> 用例内容与版本追加通过 CAS 端口原子写入，并发冲突有限重试后返回 `CASE_UPDATE_CONFLICT`。

## 本地命令

| 命令 | 作用 |
|---|---|
| `npm ci` | 按 `package-lock.json` 安装依赖 |
| `npm run typecheck` | `tsc --noEmit`，校验 `src/` 与 `tests/` |
| `npm run lint` | 零依赖 lint 别名，等价 `npm run typecheck`（devDependencies 白名单暂不允许 ESLint） |
| `npm test` | `node --import tsx --test tests/*.test.ts` |
| `npm run build` | `tsc -p tsconfig.build.json`，输出 `dist/` |
| `npm start` | `node dist/index.js` |

> `npm test` 使用 POSIX shell 展开 `tests/*.test.ts`；Windows `cmd` 下请改用 Git Bash / WSL。

## 验收命令

```bash
npm ci
npm run typecheck
npm test
npm run build

# 验证构建产物可真实启动（任选一个空闲端口）
PORT=3010 LOG_LEVEL=info npm start &
SERVER_PID=$!
curl -sf http://127.0.0.1:3010/healthz
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3010/not-found
kill "$SERVER_PID"
```

预期：类型检查与测试全绿；`/healthz` 返回 `{"status":"ok","version":"0.1.0"}`；未知路径返回 `404`。

## 本切片明确不做

- 录制/HAR 导入、基线发布、执行与差异、MCP、前端；
- 用例复制/批量导入、基线管理与跨版本克隆，以及本切片外的执行引擎（`isCaseExecutable` 只提供状态判定）；只读标准集 JSON 导出见上文用例路由；
- PostgreSQL/Redis 物理实现、数据库迁移与 SQL（仓储通过 `src/app/repositories.ts` 端口预留替换点）；
- 匹配引擎与差异引擎算法；
- 分页、ETag、鉴权、CORS、限流（后续接入层 Work 补齐）。

## 目录一览

```text
src/
├── access/
│   ├── http/          # REST 路由、统一错误 envelope（/api/v1）
│   └── {web,mcp,ci}/  # 其他接入协议占位
├── app/               # ApiManagementService、TestCaseService、仓储端口、AppError；其余服务占位
├── capability/        # version-resolver 已实现；storage 含 BlobStore + 内存实现
├── domain/            # 领域类型、校验、状态机、版本识别纯函数
├── storage/           # memory 内存仓储；pg / redis / blob 占位
├── config.ts          # 环境变量解析
├── version.ts         # 运行时版本号
├── server.ts          # Fastify 组装根（组合根）
└── index.ts           # 进程入口
tests/                 # node:test 测试（flat，便于 shell 展开）
```
