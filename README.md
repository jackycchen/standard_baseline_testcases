# 圭臬 CanonAPI 接口标准测试集与基线回归平台

> **当前状态：项目骨架。** 本仓库只交付可运行、可测试的工程骨架，不包含任何业务读写逻辑。
> 业务能力（用例录制、基线管理、执行、差异、MCP、持久化等）由后续 Work 实现。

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
| 接入层 | `src/access/{web,mcp,ci}` | Web UI、Canon MCP、CI API 三个入口的协议适配 | 仅类型化占位，不实现协议 |
| 应用层 | `src/app/` | 接口与版本管理、用例、基线、执行、差异、报表编排 | 仅服务边界占位 |
| 能力层 | `src/capability/` | 版本解析、匹配、差异、权限、审计、存储抽象 | 占位；仅 `BlobStore` 接口与内存实现可用 |
| 领域层 | `src/domain/` | 领域类型、状态机常量与纯函数 | **已实现**（纯类型 + 纯函数） |
| 存储层 | `src/storage/{pg,redis,blob}` | PostgreSQL、Redis、内容寻址存储 | 空占位，不建立任何连接 |

进程装配：

- `src/config.ts`：`PORT` / `LOG_LEVEL` 解析纯函数，非法值直接抛错。
- `src/version.ts`：运行时读取根 `package.json` 的版本号，失败降级为 `0.0.0`。
- `src/server.ts`：Fastify 组装根，仅注册 `GET /healthz` 与统一 404。
- `src/index.ts`：读取环境变量、监听 `0.0.0.0`、处理 `SIGINT` / `SIGTERM` 优雅退出（10 秒超时后强制退出）。

## 领域模型

`src/domain/` 定义以下类型：

- `Api`：逻辑接口，业务身份跨版本稳定。
- `ApiVersion`：具体契约版本，含 `status`、`isDefault`、`versionLabel`、`versionSource`、`pathPattern` / `versionRegex`、`headerKey` / `queryKey`、`mediaType`、`compatibility`、`previousVersionId`、`signatureHash` 等字段。
- `TestCase` / `HttpRequestSpec` / `HttpResponseSpec`：标准用例及请求响应规格。
- `TestCaseVersion`：用例的不可变版本快照，`TestCase.currentVersionId` 指向它。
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

## 本 Work 明确不做

- 任何业务读写逻辑、数据库迁移与 SQL；
- Redis 连接与缓存实现；
- MCP 工具协议、Resource URI 与认证实现；
- 匹配引擎与差异引擎算法；
- 录制导入、报表、执行调度；
- Docker 镜像与 CI 流水线配置；
- 鉴权、CORS、限流等安全策略（后续接入层 Work 补齐）。

## 目录一览

```text
src/
├── access/            # 接入层占位：web / mcp / ci
├── app/               # 应用服务层占位
├── capability/        # 能力层占位；storage 含 BlobStore + 内存实现
├── domain/            # 领域类型与 ApiVersion 状态机（已实现）
├── storage/           # 存储层空占位：pg / redis / blob
├── config.ts          # 环境变量解析
├── version.ts         # 运行时版本号
├── server.ts          # Fastify 组装根
└── index.ts           # 进程入口
tests/                 # node:test 测试（flat，便于 shell 展开）
```