# 圭臬 CanonAPI · 接口标准测试集与基线回归平台 PRD

> 版本 V3.0（完整整合版）｜可直接复制保存为 `CanonAPI_PRD_v3.0.md`

---

## 1. 文档信息与命名

| 项 | 内容 |
|---|---|
| 系统中文名 | **圭臬** |
| 系统英文名 | **CanonAPI** |
| 系统全称 | 圭臬 · 接口标准测试集与基线回归平台 |
| Slogan | 以标准为尺，以基线为锚 |
| MCP 子品牌 | **Canon MCP** |
| 文档版本 | V3.0（整合接口版本、MCP、Agent、混合存储） |
| 目标形态 | 内部测试平台 / 研发效能工具 / MCP 服务端 |
| 核心对象 | 接口、接口版本、标准用例、基线、执行结果、差异、打标记录、MCP 客户端、Agent 任务 |
| 适用场景 | 接口录制、标准集维护、优化改动回归、CI 门禁、跨系统 MCP 获取标准集、Agent 辅助批量录入、接口版本升级兼容验证 |

**品牌模块命名：**

| 模块 | 品牌名 |
|---|---|
| 录制与导入 | 采真 |
| 用例管理 | 立范 |
| 评审采纳 | 定标 |
| 基线发布 | 锚基 |
| 执行回归 | 守界 |
| 差异对比 | 鉴微 |
| 版本管理 | 承启 |
| MCP 接入 | 开物 |
| 审计 | 留痕 |

---

## 2. 背景与问题

系统接口优化、重构或升级后，缺少稳定的标准测试集作为 baseline，常见问题：

1. 接口改动后依赖人工回归，覆盖不稳定。
2. 响应是否“符合预期”缺少统一判定，动态字段导致误报。
3. 标准用例新增、修改、废弃无流程，历史基线不可追溯。
4. 改动接口的测试结果无法与历史标准结果自动对比。
5. 不一致时无法区分真实缺陷、预期变更、误报、废弃用例。
6. 缺少与 CI/发布流程的自动门禁。
7. 不同系统之间缺少标准接入方式，无法快速获取某接口的标准测试集。
8. 标准集录入涉及大量判断工作（动态字段、敏感字段、匹配规则、去重、覆盖度），人工成本高、标准不一致。
9. **接口升级后 v1/v2 并存或契约不兼容，旧基线不能直接用于新版本，缺少版本维度管理。**
10. 内网无对象存储，大 payload 与执行结果明细缺少合适的存储方案。

**因此需要建设圭臬 CanonAPI：**

- 以“逻辑接口 + 接口版本”两级模型管理接口，标准集与基线挂到版本维度。
- 按接口版本录制和维护标准测试集，以已采纳用例构成基线。
- 改动后执行对应版本用例，与基线比对，不一致即阻断或告警。
- 支持用例新增、修改、采纳、废弃并全程审计。
- 提供 MCP 接口，支持不同系统快速获取标准集或触发托管执行。
- 支持 Agent 通过 MCP 承接批量判断任务，人机协同完成快速录入。
- 支持接口版本识别、兼容性声明、跨版本基线迁移。
- 采用混合存储方案，在无对象存储的内网环境下高效存储标准集与执行结果。

---

## 3. 产品目标与非目标

### 3.1 产品目标

1. 支持按接口版本录制请求/响应，生成标准测试用例。
2. 支持标准测试集的新增、修改、评审、采纳、废弃。
3. 支持按接口版本发布 baseline，支持跨版本基线克隆与迁移。
4. 支持接口版本识别（Path/Header/Query/MediaType/手工）与兼容性声明。
5. 支持改动后自动执行并对比 baseline，输出字段级差异。
6. 支持差异处理闭环：缺陷、更新基线、误报、废弃。
7. 支持 CI 集成和门禁，对 BREAKING 变更且无基线的情况阻断。
8. 提供 MCP 接口，支持不同系统按版本快速获取标准测试集。
9. 支持 Agent 通过 MCP 承接批量判断任务，实现标准集快速录入。
10. 支持无对象存储环境下的高效混合存储。
11. 全流程权限、审计、版本可追溯。

### 3.2 非目标（首期）

1. 不做完整性能压测平台。
2. 不做全自动缺陷修复。
3. 不替代单元测试和代码扫描。
4. 首期不覆盖复杂消息队列、WebSocket 长连接场景。
5. Agent 不直接发布基线，只产出候选与建议。
6. MCP 首期以只读获取标准集、托管执行、Agent 批量草稿为主；基线发布等高风险写操作仍由人在平台完成。
7. 兼容性判定首期人工声明，不强制自动 Schema diff。

---

## 4. 用户角色

| 角色 | 职责 |
|---|---|
| 测试工程师 | 录制用例、维护标准集、执行回归、处理差异、复核 Agent 建议 |
| 开发工程师 | 查看差异、修复缺陷、发起基线更新、声明接口版本兼容性 |
| 接口负责人/评审人 | 审核新增/修改用例，批准采纳/废弃，确认版本兼容性 |
| 测试管理员 | 管理项目、环境、匹配规则、基线发布、MCP 客户端与 Agent 授权 |
| MCP 客户端系统 | 通过 MCP 获取标准测试集、基线、执行结果 |
| Agent | 通过 MCP 拉取判断任务，回写结构化建议与用例草稿 |
| CI 系统 | 触发执行、获取门禁结果 |
| 审计/管理者 | 查看变更记录、基线历史、MCP 调用与 Agent 产物审计 |

---

## 5. 术语定义

| 术语 | 定义 |
|---|---|
| 逻辑接口（Api） | 业务身份，如“创建订单”，跨版本稳定 |
| 接口版本（ApiVersion） | 具体契约，如 v1、v2，独立签名与标准集 |
| 标准测试用例 | 针对某接口版本的一次请求、前置条件、期望响应、断言与匹配规则集合 |
| 标准测试集 | 某接口版本下所有“已采纳”用例的集合 |
| Baseline/基线 | 某一时刻发布的标准测试集快照，按版本冻结，作为回归判定依据 |
| 兼容性 | 版本间关系：COMPATIBLE / BREAKING / UNKNOWN |
| 录制 | 捕获真实请求/响应并生成用例草稿 |
| 采纳 | 将用例或修改标记为有效，并纳入下一次基线 |
| 废弃 | 用例不再参与回归，但保留历史和审计 |
| 差异 | 实际执行结果与基线期望不一致 |
| 匹配规则 | 定义哪些字段严格比对、忽略、正则、类型匹配等 |
| 门禁 | CI 中根据差异等级决定通过/失败 |
| MCP | Model Context Protocol，标准化工具/资源接入协议 |
| Canon MCP | 本平台对外暴露的 MCP 服务端 |
| Agent | 特殊类型 MCP Client，承接批量判断任务，输出建议与草稿 |
| 拉取模式 | 调用方通过 MCP 获取标准集后自行执行和比对 |
| 托管执行模式 | 调用方通过 MCP 触发平台执行并获取结果 |
| Provenance | Agent 产物溯源：agentId、model、promptVersion、confidence |
| 内容寻址 | 以内容 SHA-256 哈希作为存储标识，天然去重 |
| BlobStore | 存储抽象接口，隔离 INLINE/DB_BYTEA/FS 实现 |

---

## 6. 产品范围

### 6.1 首期范围（MVP）

**平台核心：**

1. HTTP/JSON 接口录制与回放。
2. 接口版本两级模型（Api + ApiVersion）。
3. 版本识别：PATH / HEADER / QUERY（MediaType 后续）。
4. 兼容性声明：COMPATIBLE / BREAKING / UNKNOWN。
5. 批量导入：HAR、流量日志。
6. 按版本管理标准用例，状态：草稿、待评审、已采纳、已废弃。
7. 基线按版本发布与冻结。
8. 执行结果与基线对比，字段级差异。
9. 动态字段忽略/匹配规则。
10. 差异分级与处理闭环。
11. 权限、审计、导入导出。
12. CI 触发与门禁，含 BREAKING 变更门禁。
13. 跨版本基线克隆与对比。

**MCP：**

14. Canon MCP 只读工具 + 托管执行工具。
15. 版本相关工具：`list_api_versions`、`get_api_version`、`compare_api_versions`、`clone_baseline_to_version`。

**Agent：**

16. Agent 任务型工具 + 批量草稿工具。
17. 置信度分级 + 人机复核工作台。
18. Provenance 记录与 UI 标记。
19. Agent 注册、授权、审计、强制人工复核规则。
20. 版本相关 Agent 任务：T15~T17。

**存储：**

21. 混合方案 D：PG + 本地盘内容寻址。
22. 单文件节点部署形态。
23. Redis + 本地 cache 两级读缓存。
24. 执行明细本地盘 + 分区表。
25. GC 与备份恢复流程。

### 6.2 后续范围

1. RPC/GraphQL。
2. 多环境数据工厂。
3. 智能差异归因。
4. 覆盖率深度分析。
5. OpenAPI/Postman/CSV 导入。
6. MediaType 版本识别。
7. Schema diff 自动判定兼容性。
8. MCP 写操作扩展：Agent 直接打标、基线候选审批流。
9. 多节点归属路由部署形态。
10. 切换 NFS/MinIO。
11. ClickHouse 分析。

---

## 7. 总体架构

### 7.1 架构分层

```text
┌─────────────────────────────────────────────────┐
│ 接入层：Web UI / Canon MCP / CI API              │
├─────────────────────────────────────────────────┤
│ 应用层：接口与版本管理、录制导入、用例、评审、    │
│         基线、执行、差异、Agent 复核、报表        │
├─────────────────────────────────────────────────┤
│ 能力层：版本解析、匹配引擎、差异引擎、权限、审计、 │
│         Agent 任务调度、存储抽象(BlobStore)       │
├─────────────────────────────────────────────────┤
│ 存储层：PostgreSQL + Redis + 本地盘内容寻址       │
└─────────────────────────────────────────────────┘
```

### 7.2 四种集成模式

| 模式 | 说明 | 适用场景 |
|---|---|---|
| 拉取模式 | 调用方通过 MCP 获取标准集，自行执行和比对 | 已有执行引擎的系统 |
| 托管执行模式 | 调用方通过 MCP 触发平台执行，平台返回结果与差异 | 希望平台统一执行比对 |
| Agent 录入模式 | Agent 通过 MCP 拉取判断任务，回写草稿与建议，人工复核 | 大规模快速录入 |
| CI 门禁模式 | CI 触发执行，获取通过/失败/警告结果 | 发布流水线 |

### 7.3 接口版本模型

**两级模型：**

| 层 | 实体 | 说明 |
|---|---|---|
| 逻辑接口 | `Api` | 业务身份，跨版本稳定 |
| 接口版本 | `ApiVersion` | 具体契约，独立签名与标准集 |

**关系：**

- 一个 `Api` 下有多个 `ApiVersion`。
- `TestCase`、`Baseline`、`Execution` 均归属 `ApiVersion`。
- `Api` 层仅保留名称、负责人、模块、标签等元信息。

**版本状态机：**

```text
DRAFT → ACTIVE → DEPRECATED → RETIRED
```

| 状态 | 含义 |
|---|---|
| DRAFT | 新版本定义中，标准集未就绪 |
| ACTIVE | 在线可用，可执行回归 |
| DEPRECATED | 仍可用但不推荐，告警调用方 |
| RETIRED | 已下线，标准集归档只读 |

**约束：** 同一 `Api` 下最多一个 `is_default=true` 版本，用于未指定版本时的默认解析。

---

## 8. 核心业务流程

### 8.1 录制生成标准用例

1. 选择项目、接口、版本、环境。
2. 开启录制或上传请求响应样本。
3. 捕获请求头、Query、Body、响应状态码、响应头、响应 Body、耗时。
4. 脱敏敏感字段。
5. 生成用例草稿，自动识别动态字段并建议忽略规则。
6. 编辑断言、前置依赖、匹配规则。
7. 提交评审 → 采纳。
8. 发布该版本基线。

### 8.2 改动后回归

1. 开发提交改动或 CI 触发。
2. 识别改动接口与版本，或用户选择。
3. 拉取该版本当前生效 baseline。
4. 执行标准用例。
5. 实际响应与 baseline 对比。
6. 输出通过/不一致/执行失败。
7. 不一致按等级阻断或告警。
8. 处理差异：提缺陷、更新基线、标误报、废弃用例。
9. 审计留痕。

### 8.3 接口版本升级

```text
1. 创建 ApiVersion v2，声明 compatibility
2. 选择源版本 v1 的 ACTIVE 基线
3. COMPATIBLE：可一键继承基线，增量补用例
   BREAKING：必须克隆为草稿并逐条复核
4. Agent 辅助：T15 版本差异识别、T16 用例迁移建议、T17 兼容性建议
5. 人工复核
6. 采纳 → 发布 v2 基线
7. v1 基线保持 ARCHIVED，继续服务旧调用方
```

### 8.4 外部系统通过 MCP 获取标准集

1. 外部系统作为 MCP Client 完成鉴权。
2. 调用 `get_api_standard_test_set`，传入接口标识、版本参数、环境。
3. MCP Server 校验权限。
4. 按版本策略解析 ApiVersion。
5. 获取 ACTIVE 或指定版本 baseline。
6. 返回标准集元数据、用例、匹配规则、版本信息、ETag。
7. 记录审计。
8. 外部系统自行执行，或调用 `execute_standard_test_set` 托管执行。

### 8.5 Agent 辅助快速录入

```text
① 批量导入样本
        ▼
② 样本清洗：解析、去重、脱敏预检、接口归属识别
        ▼
③ Agent 判断任务（T01~T17，异步）
        ▼
④ 置信度分级：高→候选池；中→人工复核；低→仅记录
        ▼
⑤ 人机协同复核：批量接受/修改/拒绝/合并/补场景
        ▼
⑥ 批量采纳 → 基线候选 → 评审 → 发布基线
```

---

## 9. 功能需求

### 9.1 项目管理

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-001 | 项目创建、编辑、归档 | P0 |
| F-002 | 环境管理：开发、测试、预发等 | P0 |
| F-003 | 环境支持 BaseURL、鉴权变量、全局 Header、超时 | P0 |
| F-004 | 项目成员与角色权限 | P0 |
| F-005 | MCP 客户端按项目授权 | P0 |
| F-006 | Agent 按项目、环境、任务类型授权 | P0 |

### 9.2 接口与版本管理

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-010 | 登记逻辑接口 Api，唯一标识：服务+方法+路径模式 | P0 |
| F-011 | 展示接口下版本数、用例数、当前基线、最近执行 | P1 |
| F-012 | 接口标签、负责人、模块 | P1 |
| F-013 | 从 OpenAPI/Swagger 导入接口与版本 | P1 |
| F-014 | 按接口标识查询接口详情 | P0 |
| F-015 | 登记 ApiVersion，配置 versionLabel、versionSource、pathPattern/regex 或 header/query key | P0 |
| F-016 | 版本识别：PATH/HEADER/QUERY，解析失败返回明确错误 | P0 |
| F-017 | 版本状态管理：DRAFT/ACTIVE/DEPRECATED/RETIRED | P0 |
| F-018 | 设置默认版本（同一 Api 最多一个 is_default） | P0 |
| F-019 | 声明兼容性：COMPATIBLE/BREAKING/UNKNOWN，记录 previousVersion | P0 |
| F-020 | 版本列表与详情页，展示签名、兼容性、基线状态、用例统计 | P0 |
| F-021 | 版本歧义时要求显式指定，返回 VERSION_AMBIGUOUS | P0 |

**版本识别策略：**

| 策略 | 示例 | 解析规则 |
|---|---|---|
| PATH | `/api/v2/order/create` | 正则提取 `v(\d+)` |
| HEADER | `X-API-Version: 2` | 指定 Header 键 |
| QUERY | `?version=2` | 指定 Query 键 |
| MEDIA_TYPE | `Accept: application/vnd.x.v2+json` | 后续 |
| MANUAL | 无显式版本 | 登记时手工指定 |

### 9.3 录制与批量导入

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-030 | 代理录制或 SDK/日志导入捕获请求响应 | P0 |
| F-031 | 录制内容含方法、URL、Header、Query、Body、状态码、响应 Header/Body、耗时 | P0 |
| F-032 | 自动脱敏 Token、Cookie、手机号、身份证、密码 | P0 |
| F-033 | 自动识别时间戳、UUID、自增 ID 并建议忽略 | P1 |
| F-034 | 录制样本批量生成用例草稿 | P0 |
| F-035 | 手工创建用例 | P0 |
| F-036 | 导入任务：选择项目、版本、环境、来源、目标接口范围 | P0 |
| F-037 | 导入前预览：样本数、可识别接口版本数、疑似敏感样本数 | P0 |
| F-038 | 按 method+path 自动归属接口，并按版本策略解析版本；无法归属进入待分配池 | P0 |
| F-039 | 导入即做脱敏预检，命中敏感规则标红 | P0 |
| F-040 | 导入任务异步、断点续传、失败重试 | P0 |
| F-041 | 导入结果报告：成功、失败、待分配、疑似重复 | P0 |
| F-042 | 单次导入上限 5000 条，超限分批 | P1 |

**MVP 导入来源：** HAR、平台代理流量日志。  
**后续：** OpenAPI 示例、Postman、CSV/Excel。

### 9.4 标准测试用例管理

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-050 | 用例字段：名称、apiVersionId、请求、前置条件、期望响应、断言、匹配规则、优先级、标签、负责人 | P0 |
| F-051 | 用例状态：草稿、待评审、已采纳、已废弃 | P0 |
| F-052 | 已采纳用例构成该版本标准测试集 | P0 |
| F-053 | 新增用例 | P0 |
| F-054 | 修改已采纳用例生成新版本，不覆盖历史 | P0 |
| F-055 | 废弃用例需填写原因 | P0 |
| F-056 | 恢复废弃用例为草稿 | P1 |
| F-057 | 复制、批量导入导出 | P1 |
| F-058 | 关联需求/缺陷/提交 | P2 |
| F-059 | 每条用例记录 provenance（Agent 生成或跨版本克隆时必填） | P0 |
| F-060 | 跨版本克隆用例，记录 clonedFrom（caseId + versionId） | P0 |

**状态机：**

```text
草稿 → 待评审 → 已采纳 → 已废弃
```

草稿可编辑；待评审锁定；已采纳修改生成新版本；已废弃不参与执行。

### 9.5 打标与评审（同行评审）

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-070 | 支持打标：采纳、废弃、误报、待确认 | P0 |
| F-071 | 采纳/废弃记录操作人、时间、原因、关联版本 | P0 |
| F-072 | 配置是否需评审；P0 项目默认采纳需评审 | P0 |
| F-073 | 评审人可批量采纳/驳回 | P1 |
| F-074 | 打标历史不可删除，可追溯 | P0 |
| F-075 | 评审记录字段：评审人、评审动作、评审批注、时间 | P0 |
| F-076 | 高风险操作（基线发布、BREAKING 变更、批量采纳超阈值）走审批而非仅评审 | P0 |

### 9.6 基线管理

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-080 | 按 ApiVersion 发布基线，版本号自动生成 | P0 |
| F-081 | 基线为已采纳用例快照，发布后冻结 | P0 |
| F-082 | 查看基线用例、变更记录、发布人 | P0 |
| F-083 | 设置当前生效基线 | P0 |
| F-084 | 回滚到历史版本 | P1 |
| F-085 | 按项目/模块批量发布 | P1 |
| F-086 | 发布需记录变更说明 | P0 |
| F-087 | MCP 查询基线元数据与当前生效版本 | P0 |
| F-088 | 发布原子化，失败无半成品 | P0 |
| F-089 | 跨版本克隆基线：源版本 ACTIVE 基线 → 目标版本草稿 | P0 |
| F-090 | COMPATIBLE 支持一键继承；BREAKING 强制逐条复核 | P0 |
| F-091 | 跨版本基线对比：用例增删改统计 | P0 |

### 9.7 执行与回放

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-100 | 手动选择接口版本/用例执行 | P0 |
| F-101 | 按版本执行当前 baseline 全量用例 | P0 |
| F-102 | CI 通过 API 触发 | P0 |
| F-103 | 环境变量、鉴权、前后置脚本/数据准备 | P0 |
| F-104 | 并发执行与超时控制 | P1 |
| F-105 | 记录请求、响应、耗时、日志、traceId | P0 |
| F-106 | 失败重试一次，结果单独记录 | P1 |
| F-107 | MCP 触发托管执行，返回 executionId | P0 |
| F-108 | 执行明细落本地盘，库中存统计与指针 | P0 |
| F-109 | 执行必须关联 apiVersionId；结果记录版本 | P0 |
| F-110 | RETIRED 版本拒绝执行并提示迁移 | P0 |
| F-111 | DEPRECATED 版本可执行但告警 | P0 |

### 9.8 差异对比与判定

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-120 | 对比状态码、响应 Header、Body、Schema、业务码 | P0 |
| F-121 | 字段级差异：路径、期望值、实际值、差异类型 | P0 |
| F-122 | 匹配规则：严格相等、忽略、正则、类型、范围、存在性、JSON Schema | P0 |
| F-123 | 全局/接口/用例级规则继承 | P0 |
| F-124 | 差异分级：阻断、警告、忽略 | P0 |
| F-125 | 差异原因分类：真实缺陷、预期变更、误报、环境问题、用例废弃 | P0 |
| F-126 | 一键将差异更新为新基线候选，需评审采纳 | P1 |
| F-127 | 差异报告导出 | P1 |
| F-128 | 跨版本响应对比：同一请求在 v1/v2 执行的字段级 diff | P0 |

**判定规则：**

- 状态码不一致：默认阻断。
- Schema 不兼容：默认阻断。
- 业务码不一致：默认阻断。
- 严格匹配字段不一致：按规则分级。
- 忽略字段不一致：不产生差异。
- 警告级不阻断 CI，但必须记录。

### 9.9 差异处理闭环

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-130 | 不一致结果可指派处理人 | P0 |
| F-131 | 处理动作：提缺陷、更新基线、标误报、废弃用例、确认预期变更 | P0 |
| F-132 | 更新基线走采纳流程并生成新基线版本 | P0 |
| F-133 | 处理记录关联执行结果和差异项 | P0 |
| F-134 | 未处理阻断差异在报告中高亮 | P0 |

### 9.10 MCP 接入（Canon MCP）

#### 9.10.1 接入目标

提供标准 MCP Server，使外部系统能够：

1. 快速查询某接口某版本的标准测试集。
2. 获取当前生效或指定版本 baseline。
3. 获取用例详情、匹配规则、断言。
4. 触发托管执行并查询结果。
5. 获取差异报告。
6. 查询版本列表、版本详情、跨版本对比。
7. Agent 拉取判断任务并回写结果。
8. 所有调用受权限、限流、审计和脱敏保护。

#### 9.10.2 部署与协议

| 项 | 要求 |
|---|---|
| 协议 | MCP，Streamable HTTP / SSE；可选 stdio |
| 鉴权 | OAuth2 Client Credentials / API Key / mTLS |
| 授权粒度 | 租户、项目、环境、版本、工具 scope |
| 数据格式 | JSON |
| 超时 | 查询类 10s；执行类异步 |
| 幂等 | 执行类与批量写类支持 idempotencyKey |
| 审计 | clientId、traceId、工具名、参数摘要、结果状态、耗时 |
| 脱敏 | Token、Cookie、密码、手机号不回传明文 |
| 限流 | 按客户端、项目、工具维度 |
| 缓存 | 标准集支持 ETag / 版本缓存 |

#### 9.10.3 MCP 工具清单

**只读工具：**

| 工具名 | 说明 | Scope |
|---|---|---|
| `list_projects` | 查询可见项目 | `read:project` |
| `search_apis` | 按关键字、方法、路径查询接口 | `read:api` |
| `list_api_versions` | 查询某 Api 下所有版本、状态、兼容性 | `read:api` |
| `get_api_version` | 查询单版本详情、签名、兼容性、基线状态 | `read:api` |
| `get_api_standard_test_set` | **核心：获取指定接口版本标准集** | `read:testset` |
| `get_baseline_metadata` | 获取接口版本基线元数据 | `read:baseline` |
| `get_test_case_detail` | 获取单个用例详情 | `read:testset` |
| `compare_api_versions` | 跨版本用例/响应/基线对比 | `read:testset` |
| `get_execution_result` | 查询执行结果 | `read:execution` |
| `get_diff_report` | 查询差异报告 | `read:diff` |

**执行工具：**

| 工具名 | 说明 | Scope |
|---|---|---|
| `execute_standard_test_set` | 触发指定接口版本标准集托管执行 | `execute:testset` |

**Agent 任务工具：**

| 工具名 | 说明 | Scope |
|---|---|---|
| `get_curation_tasks` | 拉取待处理任务 | `agent:task` |
| `claim_curation_task` | 领取任务，加锁防并发 | `agent:task` |
| `submit_curation_result` | 回写任务结果 | `agent:task` |
| `report_curation_progress` | 上报进度与心跳 | `agent:task` |
| `release_curation_task` | 释放任务 | `agent:task` |

**Agent 批量写工具：**

| 工具名 | 说明 | Scope |
|---|---|---|
| `create_case_drafts_batch` | 批量创建草稿，带 provenance | `write:case` |
| `update_case_draft_batch` | 批量修改草稿 | `write:case` |
| `suggest_match_rules` | 生成匹配规则建议 | `write:suggest` |
| `suggest_assertions` | 生成断言建议 | `write:suggest` |
| `dedupe_cases` | 去重聚类 | `write:suggest` |
| `suggest_case_meta` | 命名、标签、优先级建议 | `write:suggest` |
| `assess_coverage` | 覆盖度评估 | `write:suggest` |
| `submit_cases_for_review_batch` | 批量提交评审 | `write:case` |
| `clone_baseline_to_version` | 源版本基线克隆为目标版本草稿 | `write:case` |

**后续开放：**

| 工具名 | 说明 | Scope |
|---|---|---|
| `batch_tag_cases` | 批量采纳/废弃，需审批 | `write:tag` |
| `create_baseline_candidate` | 生成基线候选，不发布 | `write:baseline` |
| `tag_test_case` | 单条打标 | `write:tag` |
| `handle_diff` | 差异处理 | `write:diff` |

#### 9.10.4 核心工具：`get_api_standard_test_set`

**输入参数：**

| 参数 | 必填 | 说明 |
|---|---|---|
| projectId | 否 | 项目 ID |
| apiId | 否 | 接口 ID；与 method+path 二选一 |
| method | 否 | HTTP 方法 |
| path | 否 | 接口路径 |
| apiVersion | 否 | 版本标签，如 `v2`；不传按策略解析 |
| versionStrategy | 否 | `exact` / `latestActive`（默认）/ `default` |
| environment | 是 | 环境标识 |
| baselineVersion | 否 | `active` 默认；`latest`；或指定版本 |
| include | 否 | `summary` 或 `full`，默认 full |
| includeDeprecated | 否 | 是否包含废弃用例，默认 false |
| pageSize | 否 | 分页大小 |
| cursor | 否 | 分页游标 |
| ifNoneMatch | 否 | ETag 缓存校验 |

**版本解析策略：**

| 策略 | 行为 |
|---|---|
| `exact` | 必须传 `apiVersion`，否则报 `VERSION_REQUIRED` |
| `latestActive` | 取该 Api 最新 ACTIVE 版本；无则 `VERSION_NOT_FOUND` |
| `default` | 取 `is_default=true` 版本；无则回退 `latestActive` |

**输出示例：**

```json
{
  "code": 0,
  "traceId": "mcp-20261201-001",
  "data": {
    "projectId": "p1",
    "api": {"id": "api-1001", "name": "创建订单"},
    "apiVersion": {
      "label": "v2",
      "status": "ACTIVE",
      "compatibility": "BREAKING",
      "previousVersion": "v1",
      "isDefault": true
    },
    "environment": "test",
    "baseline": {
      "version": "v20261201.1",
      "status": "ACTIVE",
      "releasedAt": "2026-12-01T10:00:00+08:00",
      "etag": "W/\"baseline-api-1001-v2-v20261201.1\""
    },
    "caseCount": 12,
    "cases": [
      {
        "caseId": "case-1",
        "caseVersion": "v3",
        "name": "正常创建订单",
        "priority": "P0",
        "tags": ["smoke"],
        "request": {"headers": {"Content-Type": "application/json", "Authorization": "${AUTH_TOKEN}"}, "query": {}, "body": {"skuId": "S001", "count": 1}},
        "expected": {"statusCode": 200, "businessCode": "0", "body": {"orderId": "${IGNORE}", "status": "CREATED"}},
        "matchRules": [
          {"path": "$.data.orderId", "rule": "ignore"},
          {"path": "$.data.status", "rule": "equals", "value": "CREATED"}
        ],
        "provenance": null
      }
    ],
    "nextCursor": null
  }
}
```

**行为要求：**

1. 默认返回当前生效 baseline。
2. 无生效基线返回 `40402`，不返回空集冒充成功。
3. 敏感字段脱敏或使用环境变量占位符。
4. 支持 ETag，命中返回 notModified。
5. 支持分页，full 模式单页 ≤ 100 条。
6. 调用审计记录 apiId、apiVersion、baselineVersion、environment、clientId、traceId。

#### 9.10.5 MCP Resources

| URI | 说明 |
|---|---|
| `testset://{projectId}/{apiId}/{apiVersion}/{baselineVersion}` | 标准集快照 |
| `baseline://{projectId}/{apiId}/{apiVersion}/active` | 当前生效基线元数据 |
| `diff://{executionId}` | 差异报告 |

#### 9.10.6 错误码

| 错误码 | 含义 |
|---|---|
| 40001 | 参数非法 |
| 40101 | 未认证 |
| 40301 | 无权限 |
| 40401 | 接口不存在 |
| 40402 | 无生效基线 |
| 40403 | 用例不存在 |
| 40404 | 接口版本不存在 |
| 40405 | 版本已下线（RETIRED） |
| 40901 | 版本冲突 |
| 40902 | 版本歧义，需显式指定 |
| 40903 | 版本不兼容且无基线 |
| 42901 | 触发限流 |
| 50001 | 内部错误 |
| 50301 | 执行资源不足 |

#### 9.10.7 安全与审计

1. 客户端需配置 clientId/secret 或 OAuth2 凭证。
2. 按项目、环境、版本授权，禁止跨租户访问。
3. 返回数据必须脱敏。
4. 所有调用记录审计，保留 ≥ 180 天。
5. 写操作单独授权并二次确认。
6. 执行类工具支持幂等键。
7. 缓存不得绕过权限校验。

#### 9.10.8 性能要求

| 场景 | 指标 |
|---|---|
| 基线元数据查询 | P95 ≤ 300ms |
| 100 条以内标准集查询 | P95 ≤ 2s |
| 缓存命中查询 | P95 ≤ 500ms |
| 托管执行触发响应 | P95 ≤ 1s，异步返回 executionId |
| MCP 服务可用性 | ≥ 99.9% |

### 9.11 Agent 辅助标准测试集快速录入

#### 9.11.1 Agent 定位与约束

1. Agent 注册为独立 `clientType=AGENT` 的 MCP 客户端。
2. 只能操作被授权的项目、环境和版本。
3. 产物必须带 provenance：agentId、model、promptVersion、confidence、生成时间。
4. **Agent 不得直接发布基线**，只能生成草稿与候选。
5. 批量写操作携带 `idempotencyKey` 与 `batchId`。
6. 置信度低于阈值不得自动进入候选池。

#### 9.11.2 工作模式

| 模式 | 说明 | MVP |
|---|---|---|
| 拉取任务模式 | Agent 调 `get_curation_tasks` 领取任务，处理后回写 | 是 |
| 推送模式 | 平台通过 Webhook/队列推任务 | 后续 |
| 本地批量模式 | 导出任务包，本地处理后批量回写 | 后续 |

#### 9.11.3 Agent 任务类型

| 任务码 | 任务 | 输出 |
|---|---|---|
| T01 | 接口版本归属识别 | apiId、apiVersionId、置信度 |
| T02 | 动态字段识别 | 字段路径、建议规则、置信度 |
| T03 | 敏感字段识别 | 字段路径、敏感类型、置信度 |
| T04 | 业务码识别 | 业务码字段、成功值、置信度 |
| T05 | Schema 推断 | JSON Schema、稳定性标记 |
| T06 | 匹配规则生成 | 规则列表、置信度 |
| T07 | 断言生成 | 断言列表、置信度 |
| T08 | 去重与聚类 | 重复组、相似组、参数化建议 |
| T09 | 命名与标签建议 | 名称、tags、priority |
| T10 | 前置条件推断 | 登录态、数据依赖 |
| T11 | 覆盖度评估 | 缺失场景清单 |
| T12 | 采纳/废弃建议 | 建议动作、理由、置信度 |
| T13 | 噪声样本识别 | 是否异常、建议丢弃 |
| T14 | 环境差异识别 | 差异字段、是否环境相关 |
| T15 | 版本差异识别 | 字段增删改、breaking 判定 |
| T16 | 用例迁移建议 | 保留/修改/废弃/新增建议 |
| T17 | 兼容性评估建议 | COMPATIBLE/BREAKING 建议 |

#### 9.11.4 置信度分级

| 等级 | 阈值（可配） | 处理策略 |
|---|---|---|
| 高 | ≥ 0.9 | 自动进入候选池，可配置批量自动采纳 |
| 中 | 0.6 ~ 0.9 | 进入人工复核工作台，默认勾选“推荐” |
| 低 | < 0.6 | 仅记录建议，不生成候选 |

**强制人工复核（无论置信度）：**

1. 敏感字段脱敏判断。
2. 基线发布。
3. 废弃已采纳用例。
4. 删除/覆盖已有匹配规则。
5. 单批次采纳超过 N 条（可配，默认 50）。
6. BREAKING 版本的用例迁移。

#### 9.11.5 人工复核工作台

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-140 | 按批次、接口版本、任务类型、置信度筛选建议 | P0 |
| F-141 | 展示建议与原始样本对照，高亮修改项 | P0 |
| F-142 | 批量接受、批量修改、批量拒绝 | P0 |
| F-143 | “接受并采纳”与“接受为草稿” | P0 |
| F-144 | 合并重复用例、参数化合并 | P1 |
| F-145 | 一键补全匹配规则/断言 | P0 |
| F-146 | 复核操作审计，记录复核人 | P0 |
| F-147 | 批次进度：待处理、已接受、已拒绝、已采纳 | P0 |
| F-148 | 版本迁移专项视图：v1→v2 用例对照与迁移建议 | P0 |

#### 9.11.6 Agent 治理

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-150 | Agent 注册：agentId、负责人、模型、promptVersion、能力声明 | P0 |
| F-151 | Agent 授权：项目、环境、版本、任务类型、写 scope | P0 |
| F-152 | Agent 配额：QPS、日任务量、单批大小 | P0 |
| F-153 | Agent 质量看板：接受率、修改率、拒绝率、误采纳率 | P1 |
| F-154 | Agent 下线/熔断：异常时暂停任务分发 | P1 |
| F-155 | Agent 版本变更留痕，支持按版本回溯产物 | P0 |

#### 9.11.7 Agent 审计

所有 Agent 调用写入 `McpCallLog`，额外字段：`clientType=AGENT`、`agentId`、`model`、`promptVersion`、`taskId`、`batchId`、`confidence`、`reviewedBy`、`reviewAction`。

### 9.12 CI/CD 集成

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-160 | 触发执行 API 与鉴权 | P0 |
| F-161 | 返回门禁结果：通过/失败/警告 | P0 |
| F-162 | 按改动接口与版本过滤执行 | P1 |
| F-163 | Jenkins/GitLab CI/流水线插件或 Webhook | P1 |
| F-164 | 失败时返回差异摘要和报告链接 | P0 |
| F-165 | 门禁策略：阻断差异数阈值、警告是否放行 | P0 |
| F-166 | BREAKING 变更且新版本无 ACTIVE 基线 → 阻断（40903） | P0 |
| F-167 | BREAKING 变更且有基线但未执行 → 告警 | P0 |
| F-168 | COMPATIBLE 变更继承基线执行通过即可 | P0 |

### 9.13 权限与审计

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-170 | 角色权限：查看、编辑、评审、发布基线、执行、管理 | P0 |
| F-171 | 采纳、废弃、基线发布、回滚必须审计 | P0 |
| F-172 | 审计字段：操作人、时间、对象、前后值、原因、IP | P0 |
| F-173 | 敏感数据脱敏后存储和展示 | P0 |
| F-174 | 操作日志查询导出 | P1 |
| F-175 | MCP 调用独立审计，按 clientId、tool、apiId、apiVersion 查询 | P0 |
| F-176 | Agent 产物审计，按 agentId、model、promptVersion 回溯 | P0 |
| F-177 | 版本变更审计：兼容性声明、状态变更、默认版本变更 | P0 |

### 9.14 报表与看板

| 编号 | 需求 | 优先级 |
|---|---|---|
| F-180 | 接口版本标准集覆盖率 | P1 |
| F-181 | 回归通过率、阻断差异数、警告数 | P0 |
| F-182 | 基线变更趋势 | P1 |
| F-183 | 用例采纳/废弃统计 | P1 |
| F-184 | 最近执行与失败 Top 接口版本 | P1 |
| F-185 | MCP 调用量、错误率、Top 客户端 | P1 |
| F-186 | Agent 质量看板 | P1 |
| F-187 | 版本迁移进度看板 | P1 |

---

## 10. 页面与交互需求

1. **项目概览页**：接口数、版本数、标准用例数、当前基线、最近回归通过率。
2. **接口列表页**：搜索、模块、负责人、版本数、最近执行。
3. **接口详情页**：版本列表、各版本基线状态、执行历史、差异趋势。
4. **版本详情页**：签名、兼容性、基线、用例统计、跨版本对比入口。
5. **录制页**：开始/停止录制、样本列表、批量生成草稿、脱敏预览。
6. **批量导入页**：选择来源、预览、版本归属识别、导入报告。
7. **用例编辑页**：请求、期望响应、断言、匹配规则、前置条件、状态、provenance。
8. **评审页**：待评审用例、差异高亮、批量采纳/驳回、评审记录。
9. **基线页**：版本列表、变更说明、发布、回滚、用例快照、跨版本克隆。
10. **执行报告页**：通过/失败/差异详情、字段级对比、处理动作。
11. **版本迁移页**：v1→v2 用例对照、迁移建议、兼容性声明、批量复核。
12. **Agent 复核工作台**：建议列表、样本对照、批量操作、进度。
13. **MCP 管理页**：客户端管理、Agent 注册与授权、scope、调用审计、限流配置。
14. **审计页**：操作记录、MCP 调用、Agent 产物、版本变更查询。
15. **设置页**：环境、匹配规则、门禁策略、权限、存储阈值、默认版本策略。

---

## 11. 数据模型

### 11.1 核心实体

1. Project、Environment
2. Api、ApiVersion、ApiVersionRelation
3. TestCase、TestCaseVersion
4. Baseline、BaselineItem
5. Execution、ExecutionResult、DiffItem
6. TagRecord、AuditLog
7. McpClient、McpCallLog
8. CurationTask、CurationResult
9. ContentBlob

### 11.2 关系要点

- `Api` 1:N `ApiVersion`
- `ApiVersion` 1:N `TestCase`、1:N `Baseline`
- `TestCase.current_version_id` → `TestCaseVersion.id`
- `TestCaseVersion.content_hash` → `ContentBlob.hash`
- `BaselineItem.case_version_id` → `TestCaseVersion.id`（引用式快照）
- `Baseline.content_hash` 作为 ETag
- `ExecutionResult.detail_path` → 本地盘执行明细
- `CurationResult.task_id` → `CurationTask.id`
- `McpCallLog.client_type` 区分 SYSTEM / AGENT

### 11.3 关键表结构

```sql
-- 接口版本
CREATE TABLE api_version (
  id              BIGSERIAL PRIMARY KEY,
  api_id          BIGINT NOT NULL,
  version_label   VARCHAR(32) NOT NULL,        -- v1, v2, 2026-11
  status          VARCHAR(16) NOT NULL,        -- DRAFT/ACTIVE/DEPRECATED/RETIRED
  version_source  VARCHAR(16) NOT NULL,        -- PATH/HEADER/QUERY/MEDIA_TYPE/MANUAL
  path_pattern    VARCHAR(512),
  version_regex   VARCHAR(128),
  header_key      VARCHAR(64),
  query_key       VARCHAR(64),
  media_type      VARCHAR(128),
  is_default      BOOLEAN NOT NULL DEFAULT FALSE,
  compatibility   VARCHAR(16) NOT NULL,        -- COMPATIBLE/BREAKING/UNKNOWN
  previous_version_id BIGINT,
  signature_hash  CHAR(64),
  created_at      TIMESTAMPTZ NOT NULL,
  UNIQUE (api_id, version_label)
);

CREATE TABLE api_version_relation (
  from_version_id BIGINT NOT NULL,
  to_version_id   BIGINT NOT NULL,
  compatibility   VARCHAR(16) NOT NULL,
  migration_note  TEXT,
  PRIMARY KEY (from_version_id, to_version_id)
);

-- 内容表
CREATE TABLE content_blob (
  hash         CHAR(64) PRIMARY KEY,
  storage      VARCHAR(16) NOT NULL,       -- INLINE / DB_BYTEA / FS
  inline_data  JSONB,
  bytea_data   BYTEA,
  fs_path      VARCHAR(512),
  fs_node      VARCHAR(32),
  size_raw     INT NOT NULL,
  size_stored  INT NOT NULL,
  ref_count    INT NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL,
  CHECK (
    (storage='INLINE'   AND inline_data IS NOT NULL) OR
    (storage='DB_BYTEA' AND bytea_data  IS NOT NULL) OR
    (storage='FS'       AND fs_path     IS NOT NULL)
  )
);

-- 用例版本（不可变）
CREATE TABLE test_case_version (
  id             BIGSERIAL PRIMARY KEY,
  case_id        BIGINT NOT NULL,
  version_no     INT NOT NULL,
  content_hash   CHAR(64) NOT NULL,
  match_rules    JSONB,
  preconditions  JSONB,
  provenance     JSONB,
  cloned_from_case_id BIGINT,
  cloned_from_version_id BIGINT,
  change_reason  TEXT,
  created_by     VARCHAR(64),
  created_at     TIMESTAMPTZ NOT NULL,
  UNIQUE (case_id, version_no)
);

-- 基线（按版本）
CREATE TABLE baseline (
  id             BIGSERIAL PRIMARY KEY,
  api_version_id BIGINT NOT NULL,
  version_no     INT NOT NULL,
  status         VARCHAR(16) NOT NULL,
  release_note   TEXT,
  item_count     INT NOT NULL,
  content_hash   CHAR(64) NOT NULL,
  released_by    VARCHAR(64),
  released_at    TIMESTAMPTZ,
  UNIQUE (api_version_id, version_no)
);

CREATE TABLE baseline_item (
  baseline_id     BIGINT NOT NULL,
  case_id         BIGINT NOT NULL,
  case_version_id BIGINT NOT NULL,
  PRIMARY KEY (baseline_id, case_id)
);

-- 执行（分区）
CREATE TABLE execution (
  id             BIGSERIAL,
  project_id     BIGINT NOT NULL,
  api_id         BIGINT,
  api_version_id BIGINT,
  baseline_id    BIGINT,
  env            VARCHAR(32),
  status         VARCHAR(16),
  total          INT,
  passed         INT,
  failed         INT,
  trigger_by     VARCHAR(64),
  trigger_type   VARCHAR(16),
  created_at     TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE execution_result (
  id             BIGSERIAL,
  execution_id   BIGINT NOT NULL,
  case_id        BIGINT NOT NULL,
  api_version_id BIGINT,
  baseline_id    BIGINT,
  status         VARCHAR(16),
  diff_count     INT,
  duration_ms    INT,
  detail_path    VARCHAR(512),
  detail_hash    CHAR(64),
  fs_node        VARCHAR(32),
  trace_id       VARCHAR(64),
  created_at     TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
```

**约束：**

1. 同一 `Api` 下 `is_default=true` 最多一个（部分唯一索引）。
2. `Baseline` 按 `ApiVersion` 发布，不跨版本。
3. `TestCaseVersion` 禁 UPDATE/DELETE，只能追加。

---

## 12. 非功能需求

### 12.1 性能

- 单接口版本 100 条用例执行 ≤ 5 分钟（视环境）。
- 差异报告 1000 字段内 3 秒内渲染。
- 支持 ≥ 50 并发执行任务。
- MCP 查询性能满足 9.10.8。
- Redis 命中返回标准集 P95 ≤ 100ms。
- 本地 cache 命中读 body P95 ≤ 50ms。
- 批量导入 1000 条解析入库 ≤ 3 分钟。

### 12.2 安全

- 敏感字段录制时脱敏。
- Token/Cookie 加密存储。
- MCP 返回数据不得含明文敏感信息。
- 操作审计不可篡改。
- 环境与版本级访问控制。
- MCP 客户端与 Agent 按项目最小授权。

### 12.3 可用性

- 执行失败可重试。
- 基线发布原子化。
- 报告链接可分享。
- MCP 支持限流、熔断和降级。
- 文件节点不可达时 MCP 降级返回元数据并告警。

### 12.4 可扩展

- 自定义匹配器和前后置脚本。
- 插件式协议扩展。
- MCP 工具版本化扩展，保持向后兼容。
- `BlobStore` 接口支持 INLINE / DB_BYTEA / FS 切换，预留 NFS / S3。
- 版本识别策略可扩展新方式。

---

## 13. 存储设计（方案 D 定稿）

### 13.1 方案定调

采用**混合存储方案 D**：

| 数据类型 | 落点 | 理由 |
|---|---|---|
| 元数据（项目/接口/版本/用例/基线/审计） | PostgreSQL | 事务、关系查询、版本一致性 |
| 小 payload（≤ 16KB） | PG `JSONB` inline | 可直接查询过滤 |
| 中 payload（16KB ~ 256KB） | PG `BYTEA` + zstd 压缩 | 事务内一致，避免小文件 |
| 大 payload（> 256KB） | 本地盘内容寻址目录 | 大文件顺序 IO，库不膨胀 |
| 执行结果/差异明细 | 本地盘，按批次分目录 | 写入洪峰，读频率低 |
| 回归报告 | 本地盘 | 生成后读几次 |
| 导入原始文件 | 本地盘临时区 | 7~30 天清理 |
| 冷归档 | 本地盘归档区 tar.zst | 极少读 |

**核心原则：** 元数据与内容分离、内容寻址去重、版本不可变、基线引用式快照、`BlobStore` 接口隔离、本地盘单点显式设计。

### 13.2 分层阈值

| 内容大小 | 存储 |
|---|---|
| ≤ 16KB | PG `JSONB` |
| 16KB ~ 256KB | PG `BYTEA`（zstd） |
| > 256KB | 本地盘 |
| 二进制/附件 | 本地盘 |
| 执行明细 | 本地盘 |

### 13.3 本地盘目录

```text
/data/baseline/
├── blobs/                           # 内容寻址
│   └── ab/cd/abcd1234...zst
├── executions/                      # 执行明细
│   └── 2026/12/01/{executionId}/
│       ├── meta.json
│       ├── results.jsonl.zst
│       └── diffs.jsonl.zst
├── reports/                         # 回归报告
├── imports/                         # 导入原始文件（临时）
├── cache/                           # 本地读缓存
├── trash/                           # GC 暂存，7 天后删除
└── archive/                         # 冷归档
```

**要点：**

1. `blobs` 两级前缀分片。
2. 文件名即 SHA-256，写前查 `content_blob`，已存在直接 ref_count+1。
3. 写入使用“临时文件 + fsync + 原子 rename”。
4. `executions` 按日期分层。
5. `trash` 防误删。

### 13.4 写入流程

```text
1. 计算 content_hash = SHA-256(规范化内容)
2. 查 content_blob
   ├─ 已存在 → ref_count + 1，返回
   └─ 不存在：
        a. 按大小选 storage：≤16KB JSONB；16~256KB zstd BYTEA；>256KB 本地盘
        b. 插入 content_blob
3. 提交事务
4. 基线发布时事务内写 baseline + baseline_item，失效/预热 Redis
```

**顺序原则：** 先落盘，再写库。文件成孤儿由 GC 清理。

### 13.5 读路径与缓存

```text
MCP 请求
  → L1 Redis：基线标准集 JSON + ETag
      命中 → 直接返回（P95 ≤ 100ms，不触碰文件）
  → L2 PG 只读副本：组装标准集 → 回填 Redis
  → 需要 body 时：
      INLINE    → JSONB 取
      DB_BYTEA  → 库内解压
      FS        → cache/ 命中读本地缓存
                  未命中从归属节点读 → 写 cache/ → 返回
```

| 层 | 内容 | 失效 |
|---|---|---|
| Redis | 基线标准集 + ETag | 基线发布/回滚主动失效 |
| 本地 cache/ | 热点 blob、执行明细 | hash 寻址，LRU 淘汰 |
| PG shared_buffers | 热元数据 | 数据库自动 |

**ETag：** `baseline.content_hash` 即 ETag，发布时预热 Redis；命中不读库不读盘。

### 13.6 本地盘多节点与降级

| 形态 | 适用 | 一致性 | 说明 |
|---|---|---|---|
| **单文件节点** | MVP、中小规模 | 强 | 所有文件读写路由到 1 台文件节点 |
| 多节点归属路由 | 中大规模 | 最终一致 | 按 hash 取模选节点，`fs_node` 路由 |
| 切换共享存储 | 大规模 | 强 | 未来 NFS/MinIO，`BlobStore` 替换 |

**MVP 推荐单文件节点：** 大容量 RAID，暴露内部文件服务 API，应用节点统一调用。风险为单点，需 RAID + 每日备份 + 恢复预案。

**降级：** 文件节点不可达时，MCP 返回元数据 + `contentUnavailable` 标记并告警；cache 命中可继续服务。

### 13.7 一致性与 GC

| 场景 | 保证 |
|---|---|
| 文件与库 | 先写文件后写库；事务失败文件成孤儿，GC 清理 |
| 版本不可变 | 版本表禁 UPDATE/DELETE；ref_count 只增不减，除非 GC |
| 基线快照 | 引用式，指向不可变版本 |
| 缓存一致 | 发布/回滚主动失效 Redis；cache/ 按 hash 寻址 |
| 归属路由 | `fs_node` 与文件位置由写入保证；迁移先更新元数据再搬文件 |

**GC：**

```text
每日低峰：
1. 扫描 content_blob where ref_count=0 and created_at < now()-90d
2. 标记 PENDING_DELETE → 等 7 天
3. 文件移入 trash/ → 7 天后删除 → 删除 blob 记录

孤儿文件：
1. 扫描 blobs/ 中不在 content_blob 表的文件
2. mtime > 24h
3. 移入 trash/ → 7 天后删除
```

### 13.8 备份与恢复

| 数据 | 方式 | 频率 |
|---|---|---|
| PostgreSQL | 物理全备 + WAL 归档 | 全备每日，WAL 持续 |
| 本地盘 blobs | 快照/rsync 增量 | 每日 |
| 执行明细 | 按保留策略，备份近 30 天 | 每日 |
| 报告 | 随执行明细 | 每日 |

**恢复顺序：** 先恢复文件，再恢复数据库；以库记录为准。

### 13.9 BlobStore 抽象

```java
interface BlobStore {
    String put(byte[] content);
    byte[] get(String hash, String node);
    boolean exists(String hash);
    void delete(String hash, String node);
    StorageType type();
}
// 实现：InlineBlobStore / DbByteaBlobStore / LocalFsBlobStore
// 预留：NfsBlobStore / S3BlobStore
```

### 13.10 容量与性能

| 项 | 估算 |
|---|---|
| 用例版本去重前 | 约 50GB |
| 去重后 | 约 30GB |
| zstd 压缩后 | 约 6GB |
| 基线指针 | < 1GB |
| 执行结果（大头） | 每次约 15GB，靠分区 + 本地盘 + 保留 + 归档控制 |

| 场景 | 目标 |
|---|---|
| Redis 命中返回标准集 | P95 ≤ 100ms |
| 本地 cache 命中读 body | P95 ≤ 50ms |
| 本地盘冷读（≤1MB） | P95 ≤ 100ms |
| PG TOAST 读中等 body | P95 ≤ 100ms |
| 批量导入 1000 条解析入库 | ≤ 3 分钟 |
| 执行明细整批写盘 | 1000 条 ≤ 10s |

---

## 14. 验收标准

### 14.1 核心功能验收

1. 用户可录制某接口版本请求响应并生成用例草稿。
2. 草稿经评审采纳后，发布为该版本 baseline。
3. 接口改动后执行该版本 baseline，系统输出通过/不一致。
4. 不一致可定位到字段、状态码或 Schema。
5. 动态字段可通过忽略规则避免误报。
6. 修改已采纳用例生成新版本，旧版本保留。
7. 废弃用例后不再参与回归，但历史可查。
8. 采纳、废弃、基线发布均有审计记录。
9. CI 触发执行后能拿到门禁结果和报告链接。
10. 阻断差异可阻止流水线通过。

### 14.2 接口版本验收

11. 同一逻辑接口可登记多个版本，PATH/HEADER/QUERY 版本均可正确解析。
12. 未指定版本时按 `latestActive` 或 `default` 返回，并标注实际版本。
13. v2 声明 BREAKING 后，可从 v1 基线克隆为 v2 草稿，逐条复核后发布 v2 基线。
14. v2 声明 COMPATIBLE 后，可一键继承 v1 基线并增量补用例。
15. 跨版本对比可输出字段增删改与 breaking 判定。
16. MCP 请求 RETIRED 版本返回 40405；版本歧义返回 40902。
17. CI 检测到 BREAKING 变更且新版本无 ACTIVE 基线时阻断。
18. 旧版本基线在 v2 发布后保持 ARCHIVED，仍可被旧调用方获取。
19. 克隆用例记录 `clonedFrom`，可追溯来源版本。

### 14.3 MCP 验收

20. 外部系统通过 MCP 调用 `get_api_standard_test_set`，传入 method+path+apiVersion，返回对应版本 ACTIVE 基线标准集。
21. MCP 无权限返回 40301，无基线返回 40402，无版本返回 40404。
22. MCP 返回敏感字段已脱敏，支持 ETag 缓存。
23. MCP 调用可在审计页按 clientId、traceId、apiVersion 查询。
24. 外部系统可通过 MCP 触发托管执行并查询结果。

### 14.4 Agent 验收

25. 用户可导入 HAR/流量日志，系统自动归属接口与版本并生成导入报告。
26. Agent 可通过 MCP 拉取 T01~T17 任务，回写结构化结果。
27. Agent 生成用例草稿带 provenance，UI 可见“Agent 生成”标记。
28. 高置信建议自动进入候选池，中置信进入复核工作台，低置信仅记录。
29. 复核人可批量接受/修改/拒绝，操作全部审计。
30. 敏感字段、基线发布、废弃已采纳用例、BREAKING 迁移强制人工复核。
31. Agent 不得直接发布基线，只能生成候选。
32. 批量操作幂等，重复提交不产生重复用例。
33. 所有 Agent 产物可按 agentId、model、promptVersion 回溯。

### 14.5 存储验收

34. 无对象存储环境下，标准集可完整录入、存储、读取、发布基线。
35. 用例版本不可变，基线发布后历史基线读取结果不变。
36. 相同内容多版本共享同一 blob，去重率可统计。
37. ETag 命中不读库、不读盘、不传用例体。
38. 执行明细写本地盘，库中仅存统计与指针，分区可快速归档。
39. GC 可清理孤儿文件与零引用 blob，不误删有效数据。
40. 文件节点不可达时 MCP 降级返回元数据并告警，不整体不可用。
41. 存储层通过 `BlobStore` 接口实现，可在 INLINE / DB_BYTEA / FS 间切换。

### 14.6 验收指标

- 标准用例可追溯率 100%。
- 基线发布可回滚。
- 差异字段定位准确。
- 审计覆盖率 100%。
- MCP 调用审计覆盖率 100%。
- Agent 产物 provenance 覆盖率 100%。

---

## 15. MVP 范围

### 15.1 MVP 必做

**平台核心：**

1. HTTP/JSON 录制。
2. 接口版本两级模型与 PATH/HEADER/QUERY 识别。
3. 兼容性声明与版本状态管理。
4. HAR/流量日志批量导入 + 版本归属 + 导入报告。
5. 用例草稿、评审、采纳、废弃。
6. 按版本发布 baseline。
7. 跨版本基线克隆与对比。
8. 手动/CI 执行。
9. 字段级差异对比。
10. 忽略/正则匹配规则。
11. 差异分级和门禁，含 BREAKING 门禁。
12. 权限与审计。
13. 执行报告。

**MCP：**

14. Streamable HTTP + OAuth2 / API Key。
15. 只读工具：`list_projects`、`search_apis`、`list_api_versions`、`get_api_version`、`get_api_standard_test_set`、`get_baseline_metadata`、`get_test_case_detail`、`compare_api_versions`。
16. 托管执行：`execute_standard_test_set`、`get_execution_result`、`get_diff_report`。
17. MCP 鉴权、项目/版本授权、审计、限流、脱敏、ETag。

**Agent：**

18. 任务工具：`get_curation_tasks`、`claim_curation_task`、`submit_curation_result`、`report_curation_progress`、`release_curation_task`。
19. 批量写工具：`create_case_drafts_batch`、`suggest_match_rules`、`suggest_assertions`、`dedupe_cases`、`suggest_case_meta`、`submit_cases_for_review_batch`、`clone_baseline_to_version`。
20. 置信度分级 + 复核工作台 + 批量接受/拒绝。
21. Provenance 记录与 UI 标记。
22. Agent 注册、授权、审计。
23. 强制人工复核规则。
24. 版本迁移专项复核视图。

**存储：**

25. 混合方案 D：PG + 本地盘内容寻址。
26. 单文件节点部署形态。
27. Redis + 本地 cache 两级读缓存。
28. 执行明细本地盘 + 分区表。
29. GC 与备份恢复流程。

### 15.2 MVP 可后置

1. OpenAPI/Postman/CSV 导入。
2. MediaType 版本识别。
3. Schema diff 自动判定兼容性。
4. 覆盖度深度分析与补场景增强。
5. 推送模式与常驻 Agent。
6. Agent 质量看板。
7. MCP 写操作扩展：`batch_tag_cases`、`create_baseline_candidate`、`handle_diff`。
8. 多节点归属路由部署形态。
9. 切换 NFS/MinIO。
10. RPC/GraphQL。
11. ClickHouse 分析。

---

## 16. 风险

| 风险 | 说明 | 应对 |
|---|---|---|
| 动态数据导致误报 | 匹配规则不足 | 自动建议 + 复核 |
| 环境数据不稳定 | 执行波动 | 数据准备 + 重试 |
| 基线更新滥用 | 随意改基线 | 评审 + 审计 + 强制复核 |
| 改动接口识别 | 难以自动识别 | 首期手工选择，后续接代码变更分析 |
| 鉴权依赖 | 登录态管理复杂 | 环境变量 + 凭证管理 |
| 敏感数据合规 | 泄露风险 | 录制即脱敏 + MCP 再脱敏 |
| MCP 客户端滥用 | 越权或刷量 | 限流 + 最小 scope + 审计告警 |
| Agent 误判 | 低质量建议 | 置信度分级 + 强制人工复核 + 质量看板 |
| Agent 产物不可追溯 | 无法归因 | provenance 全量记录 |
| 版本识别歧义 | 多版本同路径或解析冲突 | 显式指定版本 + 40902 |
| 跨版本迁移成本高 | BREAKING 需逐条复核 | Agent T15~T17 辅助 + 批量复核视图 |
| 兼容性误判 | 人工声明错误 | Schema diff 建议 + 评审 + 门禁 |
| 本地盘单点故障 | 文件不可读 | RAID + 备份 + 降级返回元数据 |
| 多节点文件不一致 | 读随机失败 | MVP 单文件节点；演进归属路由 |
| 执行结果膨胀 | 存储压力 | 分区 + 本地盘 + 保留策略 + 归档 |
| MCP 协议演进 | 兼容风险 | 锁版本 + 兼容层 + 工具版本化 |

---

## 17. 里程碑建议

| 阶段 | 内容 |
|---|---|
| M1 | 需求评审、数据模型、权限模型、MCP 鉴权方案、存储方案确认 |
| M2 | 接口与版本管理、录制、批量导入、用例草稿 |
| M3 | 评审采纳、基线发布、混合存储落地 |
| M4 | 执行回放、差异对比、匹配规则 |
| M5 | 差异闭环、CI 门禁、审计、报告 |
| M6 | 跨版本克隆、兼容性声明、版本迁移复核 |
| M7 | MCP 只读 + 托管执行 + 版本工具 + 审计限流 |
| M8 | Agent 任务工具 + 批量草稿 + 复核工作台 |
| M9 | 试点项目、验收、推广 |

---

## 18. 待确认问题

### 18.1 平台与流程

1. 首期是否只支持 HTTP/JSON？
2. 基线是按“接口版本”发布，是否还需支持“项目/模块”批量发布？
3. 采纳是否必须评审，还是允许测试负责人直接采纳？
4. CI 门禁阻断阈值如何配置？
5. 是否需要与现有缺陷系统、CI、OpenAPI 平台集成？
6. 动态字段忽略规则由谁维护？
7. 基线更新后是否要求旧版本永久保留？

### 18.2 接口版本

8. 版本识别首期支持哪些策略？是否必须支持 MediaType？
9. 未指定版本时默认策略用 `latestActive` 还是 `default`？
10. BREAKING 判定首期人工声明，还是接 Schema diff 自动建议？
11. 同一 Api 是否允许多个 ACTIVE 版本长期并存？
12. v1 DEPRECATED 后保留多久转 RETIRED？
13. 跨版本克隆是否默认复制匹配规则与断言，还是仅复制请求？
14. 是否需要“版本迁移报告”作为发布门禁的一部分？

### 18.3 MCP

15. MCP 客户端认证采用 OAuth2 还是 API Key，是否需要 mTLS？
16. 外部系统获取标准集后自行执行，还是统一走平台托管执行？

### 18.4 Agent

17. Agent 首期是平台内置还是外部接入？若内置，是否与模型供应商绑定？
18. 高置信度是否允许“自动采纳”，还是必须人工批量确认？
19. 单批次自动采纳上限阈值定多少？
20. 敏感字段判断是否允许 Agent 参与，还是强制人工？
21. Agent 质量评估指标与准入门槛如何定义？
22. 是否需要对 Agent 产物做抽样人工质检（如 10% 抽检）？

### 18.5 存储

23. 首期部署形态选单文件节点还是多节点归属路由？（推荐 MVP 单文件节点）
24. 文件节点容量、RAID 级别、备份窗口如何定？
25. 执行明细在线保留天数（30/60/90）？
26. 是否需要对执行明细做 Parquet 归档以供后续分析？
27. 未来若允许部署 MinIO，是否按 `BlobStore` 平滑切换？
28. 本地盘阈值 256KB 是否需按实测调整？
29. 单文件节点故障的 RTO/RPO 目标？

---

## 19. 总结

圭臬 CanonAPI 的核心是建立“**逻辑接口 + 版本 → 按版本维护标准用例 → 采纳形成基线 → 改动后对比 → 差异闭环 → 基线版本化**”的治理机制，并通过四层能力扩展：

1. **接口版本模型**：Api + ApiVersion 两级，支持版本识别、兼容性声明、跨版本基线克隆与迁移，解决接口升级不兼容问题。
2. **Canon MCP**：让不同系统按版本快速获取标准测试集或触发托管执行。
3. **Agent 辅助录入**：任务型 MCP 工具 + 置信度分级 + 人机复核，将大规模判断工作交给 Agent，人只做高价值复核。
4. **混合存储方案 D**：元数据与小 payload 进 PostgreSQL，大 payload / 执行明细 / 报告 / 归档进本地盘内容寻址目录，在无对象存储内网环境下保证性能、去重、版本可复原与单点可控。

MVP 优先打通“录制/导入 → Agent 预处理 → 人机复核 → 采纳 → 基线 → 执行 → 差异 → 门禁 → MCP 按版本获取”主链路，再扩展覆盖率分析、多节点存储、MCP 写操作审批等能力。

---

> **文档结束。** 保存为 `CanonAPI_PRD_v3.0.md`。转 Word/PDF 可用 Typora、VS Code Markdown PDF 插件或 Pandoc。
