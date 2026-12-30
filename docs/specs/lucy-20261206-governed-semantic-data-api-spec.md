# 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec |
| 文档类型 | Spec（功能合同） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06（v0.3／v0.4 修订：2026-12-08；v1.0 S2 终稿确权：2026-12-25） |
| 目标版本 | 本 Spec 只承诺 Phase 1：`v0.46.0`（核心及发版阻断项，改期须另行裁定）；Phase 2（固化语义端点）定档 `v0.50.0`，另立 Spec |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 阶段 | S2 |
| 状态 | S2｜终稿已确权（v1.0，2026-12-25 委托人批准完成 S2 增量复核与终稿确权：已登记新术语、闭环 Q2–Q4 并冻结初始默认配额与 SC-06 退化阈值、交互评审 Q1–Q6 全部通过，见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)）；本 Spec 只承诺 Phase 1（0.46 核心），设计冻结，未获开发授权；2026-12-28 目标版本自 `v0.45.0` 推迟至 `v0.46.0`；未改运行代码；UAT：NOT RUN；≠ 可上线 |
| 授权边界 | 本 Spec 已完成 S2 终稿确权与设计冻结，**不构成**开发授权或上线放行；开代码前须另获委托人 S3 开发授权，不触碰 WebUI 主导航 IA |
| 撰写人 | Gemini（v0.1–v0.2、v0.4 交叉审阅优化）；Claude（v0.3 交叉审阅修订） |
| 委托人 | zhangxingchen |
| 配对计划 | [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) |
| 基于材料 | [`docs/governance/vision.md`](../governance/vision.md) v1.6（§1.2 差异化主张、§4 Agent 不直连数据库、§5 明确不做）；[`docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md`](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) v0.3；[`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md`](lucy-20261202-control-data-plane-decoupling-spec.md) v1.0（REQ-0171）；[`webui/docs/07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) v1.6（§4.3 上游会话代持、§4.5 撤销发送屏障） |
| 输出位置 | `docs/specs/lucy-20261206-governed-semantic-data-api-spec.md` |

> 2026-12-30 排期勘误。本文件保留 v1.0 合同及历史终审。0.46 放行须按[范围单所列 v1.3 专项稿及配套验收](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)核对，不能仅用本稿放行。

## 修订记录

- `v1.0`（2026-12-25）：委托人批准推进 S2 终稿确权并完成增量复核（见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)）：① 在 `webui/docs/00-product-terminology-standard.md` §3 正式登记「语义数据 API」与「接入协议」；② 闭环 §7 Q2（不提供纯 MCP 配置工具开通）、Q3（Phase 1 不纳入 `lucy_read_source`/`lucy_freshness`）、Q4（冻结初始默认配额 `LUCY_DATA_API_MAX_CONCURRENCY = 4`、按 Token 限流 `60 req/min` 突发 `15`、鉴权前粗限流全局 `240 req/min` / 单 IP `120 req/min`、`LUCY_DATA_API_MAX_ROWS = 5000`、`LUCY_DATA_API_QUERY_TIMEOUT_MS = 15000` 与 SC-06 KTX 队列/审计写入 P95 退化 ≤ 20% 门槛，S3 压测可校准）；③ 交互评审 Q1–Q6 复核通过；④ 核实 `v0.44` 后 `mcp-proxy.ts` 规范形工具名仍兼容，三台账镜像对齐至 `S2｜v1.0`。
- `v0.4-draft`（2026-12-08）：依 KSXC CLI 独立终审（F1–F5）与二次交叉审阅（N1–N4），经委托人授权优化 Spec 套件（仍为 S1；≠ 终稿确权；≠ 开发授权）。① D3 补入 `segments` 字段并显式裁定 Phase 1 严格子集边界（`measures` 仅接受 `source.measure` 字符串、拒 `{ expr, name }`，`filters` 仅接受结构化对象、拒裸字符串，要求非空 `measures`、不做无 `measures` 明细行拉数），同步对齐 SC-01／SC-03 与闭口层级；② D4 与 SC-04 按 `/query`、`/catalog`、`/openapi.json` 分端点明确响应契约，`/openapi.json` 显式豁免 `{ data, meta }` 信封以消除与 SC-08 冲突；③ D7 与 SC-09 改为纯 additive `channel` 列（叠加 `endpoint_id='data-api-http'`），禁止全表回填存量历史行（读路径按 `COALESCE` 归类），显式规定 `inferred_turns` 重建与 MCP-only 监控排除 `data_api`，并明确鉴权前粗限流 429 时间窗汇总计数落点（结构化诊断日志 + 数据面指标端点）；④ 交互合同与元素清单纳入 `/admin/agents/:userId`（tokens Tab，补齐 E25–E32），D2 同步要求修正行内「最近 MCP 访问」硬编码文案；⑤ SC-06 对齐 REQ-0171 `target-3m` 数据夹具档；§2 架构图修正 Hive 非经 KTX 的标注；§3 伪代码补全 `/openapi.json` 鉴权、限流与审计分支。
- `v0.3-draft`（2026-12-08）：依交叉审阅修订，委托人 2026-12-08 授权优化 Spec 套件。① 闭口承诺收窄为 Phase 1，Phase 2 另立 Spec，§5 列出 Phase 2 立项前必须裁定的约束（门禁强制、语义发布漂移默认停用）；② 补齐协议开通的管理路径，开通属性改挂 Token 并更名 `protocols`，避免与 Role 级 Wiki／Skill「通道」撞名；③ 限流改为鉴权前粗限流与鉴权后按 Token 分桶两层，防伪造 Token 前缀耗尽他人额度；④ 隔离范围补齐 KTX 队列、源库连接与 SQLite 审计写入，SC 阈值引用 REQ-0171 SC-01；⑤ Policy Runtime 补入字段暴露门禁；⑥ 请求字段与 `lucy_query` 规范形对齐；⑦ 响应信封统一为 `meta`，行策略只返回布尔与引用、不返回过滤取值；Phase 1 不做流式输出；⑧ 补齐 `Retry-After`、断连取消、CORS、版本演进、错误码表、截断与分页策略、OpenAPI 单一来源；⑨ 审计按实际表结构修正（401 落 `auth_failure_log`，`access_log` 只新增 `channel` 列）；⑩ 上游会话复用 07 号 Spec §4.3 代持机制。验收由 SC-01–SC-08 重排为 SC-01–SC-09。同日委托人初裁 §7 Q1：`protocols` 只在签发时设定、签发后不可修改。同日再次裁定：治理方主路径改为 WebUI Token 凭据页签发时选择接入协议，并在凭据列表只读展示协议标签；管理 API／命令样例仍可用；补交互合同，取消交互合同豁免。同日委托人批准本优化 Spec 套件并交 KSXC CLI 独立审阅（仍为 S1；审阅结论见 `docs/reviews/`，本记录不构成终稿确权或开发授权）。
- `v0.2-draft`（2026-12-06）：依跨版本容量审阅与委托人拍板修订——对齐 [AI 准确率飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) v0.2，将 Phase 1（基础无状态只读语义 API）定为 `0.45-W3` 弹性目标（Stretch），将 Phase 2（Named Semantic Endpoint 固化）后移至 `0.50` 并统一复用 `0.45 P1-1` 的 `CertifiedQueryContract`；修正 §5 中与常青池已挂号状态不一致的旧措辞。
- `v0.1-draft`（2026-12-06）：初稿落盘。确立受治理语义数据 API 的产品定位、相对传统数据服务平台的差异化主张、防逆向升级四条硬边界、与 0.40 三进程隔离架构（REQ-0171）的衔接方式、核心执行伪代码与分阶段演进路线。

## 1. 背景与定位边界

### 1.1 问题陈述

Lucy 当前以 KTX（`@kaelio/ktx`）为语义编译与查询执行内核，通过 Lucy MCP Proxy（`:7879`）向 Claude Code、Codex、Cursor、Hermes 等宿主 Agent 暴露受治理的数据问答能力。在企业真实落地中，除 AI 客户端外，还存在大量 **Python 数据脚本、Java 业务系统、定时调度与企业自研工作流**需要访问同一批经 Lucy 对齐的数据与指标。

在缺少标准 HTTP 数据 API 时，第三方程序只有两条坏路径：

1. **回退直连数据库**：打破 `vision.md` §4「Agent 不直连数据库」原则，导致语义口径分叉、表级 ACL 与 Row Policy 失守、审计链断裂；
2. **硬接有状态 MCP 协议**：业务代码被迫实现 `initialize` 握手、`Mcp-Session-Id` 维护与 JSON-RPC/SSE 帧解码，既背负不必要的协议复杂度，又容易产生非合规客户端排障成本（见 `07-mcp-auth-proxy-spec.md` §4.3／§6.1.3）。

### 1.2 差异化主张（为什么不是又一个 Cube / Hasura / SQL 网关）

依据 [`vision.md`](../governance/vision.md) §1.2「**口径、权限、语境是模型之外的资产——模型换代，它们不变**」，Lucy 的 Data API **不是**通用 SQL-to-API 数据中台，而是 **Semantic Contract + Shared Policy Runtime 的确定性只读投递面**：

| 维度 | 传统数据服务 / 语义 API 平台 | Lucy 受治理语义数据 API |
|---|---|---|
| **接口生产方式** | 工程师手写 SQL / YAML / GraphQL Schema 建模发布 | Phase 1：受控结构化语义查询；Phase 2（0.50 另立 Spec）：MCP 探索对齐 → Canary 验证 → 固化为带版本的语义端点 |
| **返回契约** | 纯业务行数据（`rows`） | **数据 + 可信证明 `meta`**（`policyVersion`、`permissionSnapshotHash`、`sourceMapVersion`、数据新鲜度、是否施加行策略、口径 caveat） |
| **治理与权限** | 独立 API 网关权限体系，与 AI 问数割裂 | **与 MCP 共享同一套 Policy Runtime**（Token、Role、字段暴露门禁、Row Policy、`authorization-barrier`、审计同源实时生效） |
| **质量保障** | 人工联调与静态接口测试 | Phase 1 与 MCP 同口径、同审计；Phase 2 固化端点强制绑定 Canary 门禁，语义发布变化时默认停用待重新认证 |

### 1.3 防止「逆向升级」的四条硬边界

1. **协议平级、内核归一**：HTTP Data API 与 MCP Proxy 并列为 **Shared Policy Runtime 之上的薄协议适配层**，共享身份、Role 索引求值、字段暴露门禁、`forced_filters`、撤销屏障与审计；**严禁**绕过语义层直连数据库，**严禁**修改 `@kaelio/ktx` 上游源码。
2. **禁止原生 SQL 透传与写操作**：绝不暴露 `sql_execution` 或任意自定义 SQL 执行入口；所有数据源访问维持严格只读，继承 `vision.md` §5（不做跨源 Join、不做列级脱敏、不做写操作）。另按本 Spec 定位，不做高并发 OLTP 交易接口或缓存网关。
3. **独立配额与背压隔离（保护 MCP 主路径）**：Data API 必须拥有独立并发池、两层限流与单次返回行数上限，且并发上限按 KTX 查询容量的固定比例封顶；外部 Python/Java 脚本发生重试风暴或高频轮询时，仅触发 API 侧 `429`，**不得挤占 MCP 在线问数在代理、KTX 队列、源库连接与审计写入上的资源**（见 D1、SC-06）。
4. **OpenAPI 契约先行，克制多语言 SDK 厚度**：权威交付物是由运行时校验 schema 生成的 **OpenAPI 3.1 规范**；Python 与 Java 仅提供极薄的 Client（Bearer 鉴权、按 `Retry-After` 重试、强类型 `meta` 解析），不在多语言 SDK 中堆积业务逻辑。

## 闭口层级

- 层级：功能合同
- 本条承诺：授权的第三方程序（Python／Java 等 HTTP 客户端）可通过 Lucy 独立数据面暴露的无状态只读语义数据 API（`GET /api/v1/data/catalog`、`POST /api/v1/data/query`、`GET /api/v1/data/openapi.json`）完成目录发现与结构化语义查询；治理方可在 WebUI Token 凭据签发页选择接入协议并签发开通 `data_api` 的 Token（管理 API 等价可用），凭据列表只读展示协议标签，经既有吊销关闭；请求强制经过与 MCP 等价的 Token 鉴权、Role 索引 ACL、字段暴露门禁、Row Policy（`forced_filters`）、撤销发送屏障与先持久后释放审计，返回带可信证明 `meta` 的 JSON 响应，并在独立并发与两层限流隔离下不拖垮 MCP 在线问数主路径。
- 本条出口：SC-01 至 SC-09，覆盖隔离 Docker 环境下的权限等价回归（含 `segments`）、WebUI／管理 API 协议开通与关闭、原生 SQL 与非法字段拒绝、分端点响应与 `meta` 契约校验、撤权屏障一致性、API 过载下 MCP 主路径零退化、控制面故障隔离、OpenAPI 3.1 契约与 Python／Java 轻量客户端实机冒烟、审计按通道复盘与 MCP 监控隔离；交互合同元素清单（E1–E32）经浏览器验证覆盖。
- 不在本条出口：Phase 2 固化语义端点（`/api/v1/data/endpoints/:id/run`，0.50 另立 Spec）；0.40 五道闸既有合同（REQ-0171／0172／0173／万表／4 类连接 `verified`，Hive 已移至 0.45）；修改已签发 Token 的 `protocols`；申请与审批流程；新增主导航或页内分页 Tab；原生 SQL 透传或写操作；`measures` 的 `{ expr, name }` 临时表达式、裸字符串 `filters` 与无 `measures` 明细行拉数（`grain_row_projection`）；Hive 旁路分流接入；跨数据源联邦 Join；分页与游标；高并发 OLTP 缓存网关；多副本水平扩展（归 REQ-0139）；修改 `@kaelio/ktx` 上游源码；客户现场离线出包与整库发布取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；当前为 S1 草案，验收编号指向本文 §6 `SC-01`–`SC-09`。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：仅能通过有状态 MCP 客户端问数；Python／Java 等业务系统无法消费同一套口径，或被迫硬接 MCP 会话协议；**报告面**：仅能查看托管 Live Report | **问数面**：纯 MCP 主路径行为零退化（独立配额隔离保护）；第三方程序与业务系统可通过无状态只读语义 API 与轻客户端消费同一套口径并读取 `meta` 可信证明；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-04`、`SC-06`、`SC-08` | — |
| P2 治理方 | **语义口径面**：已对齐的语义层与可信查询仅能被 MCP 消费；**权限授权面**：无需为外部程序维护独立网关，但也无法向非 MCP 系统安全授出同一 Role／Row Policy | **语义口径面**：同一份语义层同时服务 MCP 与 Data API；**权限授权面**：复用既有 Role、ACL、Row Policy 与 Token 生命周期，无需学习第二套权限模型；仅新增签发时选择接入协议（WebUI 为主路径，管理 API 等价）；凭据列表与签发成功页只读展示协议；签发后不可改协议 | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`、`SC-02`、`SC-03`、`SC-05`、`SC-09` | — |
| P3 运维方 | **交付运维面**：单机 7879 仅承载 MCP 流量，无对外 REST 数据面背压配置；**运行观察面**：审计仅覆盖 MCP 工具与 Live Report | **交付运维面**：Data API 复用 0.40 独立数据面进程与 7879 端口，新增独立配额参数与 OpenAPI 契约，不新增常驻进程或端口；**运行观察面**：Data API 调用写入同一 `access_log`（`channel='data_api'`，不污染 `inferred_turns` 与 MCP-only 监控），鉴权失败写入 `auth_failure_log`，鉴权前粗限流按 1 分钟时间窗汇总输出结构化诊断日志并暴露指标计数 | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-06`、`SC-07`、`SC-09` | — |
| P4 管理层 | 难以证明业务系统与 AI Agent 使用的是同一套签字口径，也无法统一审计第三方取数 | AI 问数与第三方 Python／Java 系统同源消费唯一语义契约，审计可按通道统一追溯 | P4·口径质量面 ↑／P4·业务结果面 ↑ | `SC-01`、`SC-04`、`SC-09` | — |

无 `↓` 项。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。`/mcp` 协议路径、端口、Token 用法与既有工具语义保持兼容；存量 Token 的 `protocols` 缺省视为 `["mcp"]`；Data API 挂载于独立路径前缀 `/api/v1/data/*` 并受独立并发与两层限流隔离；已签发 Token 的 `protocols` 不可修改，存量 MCP Token 不会被改成可调 REST；WebUI 与其他配置写路径（含续期）不得丢失 `protocols` 字段（SC-02）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。`403 PROTOCOL_FORBIDDEN` 的逃生路径是治理方在 WebUI 签发页勾选「语义数据 API」签发新 Token（或经管理 API 等价签发）（SC-02），错误提示须说明这一点；`429` 返回 `Retry-After` 头；结果截断返回 `truncated=true` 与缩小范围的可执行提示；权限拒绝返回结构化错误码。纯 MCP 通道不受 API 限流连带影响。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-03`/`SC-05`/`SC-06` 验协议未开通拒绝、原生 SQL 与非法字段拒绝、撤权即时拦截与过载触发 `429`；`SC-01`/`SC-02`/`SC-06`/`SC-08` 验开通后合法 Python／Java 查询成交且同期 MCP 主路径零退化。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker 夹具内置可复跑 demo 数据源、测试 Token 与 Python／Java 轻量客户端测试脚本，零外部云依赖即可全真验证。 |

## 2. 目标架构（衔接 0.40 三进程隔离底座）

本能力建立在 **0.40 REQ-0171（单机控制面与数据面隔离）** 之上，不引入第四个常驻进程，而是在独立数据面进程内新增与 MCP 平级的薄 HTTP 协议适配器：

```mermaid
flowchart TB
  subgraph Clients["多端消费者"]
    Agent["Host Agent<br/>Claude Code / Codex / Cursor"]
    ExtApp["第三方系统<br/>Python / Java / Workflow"]
    Admin["治理方<br/>WebUI / 管理 API"]
  end

  subgraph DataPlane["lucy-data-plane（独立数据面进程 :7879）"]
    McpAdapter["MCP Protocol Adapter<br/>/mcp（有状态 JSON-RPC / SSE）"]
    ApiAdapter["Data API Protocol Adapter<br/>/api/v1/data/*（无状态 REST / JSON）<br/>两层限流 · 独立并发池 · 行上限"]
    Policy["Shared Policy Runtime<br/>Token 鉴权 · 协议开通 · RolePolicyIndex<br/>字段暴露门禁 · Row Policy<br/>authorization-barrier · 审计写入"]
    McpAdapter --> Policy
    ApiAdapter --> Policy
  end

  subgraph ControlPlane["lucy-control-plane（唯一控制面写者 :5174）"]
    AdminApi["WebUI / 管理 API<br/>Role · Token（含 protocols）· 语义发布"]
    Store[("SQLite WAL 权威存储<br/>roles / agents / tokens / guards / audit")]
    AdminApi --> Store
  end

  KTX["ktx-daemon（127.0.0.1:7878）<br/>内部只读语义查询执行引擎"]
  DB[("KTX 纳管数据源<br/>MySQL / PG / SQLite / CH / DuckDB / MSSQL")]

  Agent -->|"MCP + Bearer Token"| McpAdapter
  ExtApp -->|"REST + Bearer Token"| ApiAdapter
  Admin --> AdminApi
  ControlPlane -->|"UDS 连续代次同步 + 保护确认"| Policy
  Policy -->|"代理代持的上游会话 + forced_filters"| KTX
  KTX --> DB
```

结构要点：第三方系统与宿主 Agent 分别经 Data API 适配器和 MCP 适配器进入同一个 Policy Runtime；控制面负责 Token 协议开通等配置写入并同步到数据面；Phase 1 Data API 请求最终经代理代持的 KTX 会话执行只读查询（Hive 在现行代理中绕开 KTX 独立分流，不纳入 Phase 1 出口）。

### 2.1 关键架构决策（D1–D7）

| 编号 | 裁决 | 说明与边界 |
|---|---|---|
| **D1 复用 7879 数据面进程，独立前缀、两层限流与容量封顶** | Data API 挂载在独立数据面进程（`:7879`）的 `/api/v1/data/*` 前缀下，**不落入控制面 `:5174`**，控制面重载或故障时不中断第三方取数。隔离分三层：① **鉴权前粗限流**：全局与按来源 IP 的令牌桶，只做廉价拒绝，不按客户端声称的 Token 前缀分桶；来源 IP 默认取 TCP 对端地址，仅当配置了可信反向代理（如 `LUCY_TRUSTED_PROXY_CIDRS`）时才采信 `X-Forwarded-For`；② **鉴权后按 Token 分桶限流**；③ **独立并发信号量**（`LUCY_DATA_API_MAX_CONCURRENCY`），默认值不超过 KTX 查询并发容量的一半，具体数值在 S2 前按压测冻结。 | 禁止将 Data API 挂到 `:7878`（KTX）；禁止共享无隔离的全局请求队列；禁止在鉴权前按客户端提供的身份片段分配额度。代理内并发池不能单独证明隔离，SC-06 须同时观测 KTX 队列深度、源库连接占用与审计写入延迟。 |
| **D2 权限代数同源，协议开通挂在 Token 上并显式可控** | 复用既有 `Role`、`Agent`、`Token`、`RolePolicyIndex`、字段暴露门禁与 `forced_filters`。在 Token 条目（`access.yaml` `users[].tokens[]`）上新增 `protocols` 属性，取值 `["mcp"]`／`["data_api"]`／`["mcp","data_api"]`；缺省视为 `["mcp"]`，**不得静默为存量 Token 扩大 REST 暴露面**。不挂在 Role 上：Role 描述数据权限，`protocols` 描述凭据可走的协议；也不沿用「通道」一词，因为 Role 级 Wiki／Skill「通道」已占用该名。**开通路径（委托人 2026-12-08 裁定，同日修订）**：`protocols` 只在签发时设定、签发后不可修改。**治理方主路径**为既有 WebUI：在 `/admin/tokens/new` 与 `/admin/agents/:userId/tokens/new` 签发表单增加「接入协议」多选（选项：`MCP`、`语义数据 API`；至少选一项；默认仅 `MCP`，与现状一致），并写明「签发后不可修改；变更须签发新 Token 并吊销旧 Token」。`/admin/tokens` 凭据表增加只读协议列／标签；`/admin/agents/:userId`（tokens Tab）同步展示同一只读协议标签，并将行内既有「最近 MCP 访问」硬编码文案改为协议中性表述（「最近访问」），避免对仅 `data_api` Token 产生误导。签发成功页：含 `mcp` 时保留既有客户端配置片段；含 `data_api` 时另展示 Data API 调用样例（含 OpenAPI 地址）；仅 `data_api` 时不以 MCP 片段冒充可用。**等价路径**：管理 API `POST /api/admin/agents/{userId}/tokens` 新增可选 `protocols`（仓库保留命令样例）。关闭用既有吊销。建议为外部程序单独建 Agent（如 `etl-bot`）并绑定专用 Role。申请与审批在 Lucy 之外进行，本 Spec 不新增申请流程。不改主导航与页内分页 Tab（无需导航 IA 独立确认）。 | 未声明 `data_api` 的 Token 调用 `/api/v1/data/*` 一律 fail-closed 返回 `403 PROTOCOL_FORBIDDEN`；对称地，`protocols` 不含 `mcp` 的 Token 访问 `/mcp` 也按 MCP 既有鉴权失败形状拒绝。缺省 `["mcp"]` 保证存量 Token 与 WebUI 默认签发行为不变。不新增修改 Token 属性的接口，WebUI 不提供编辑协议控件。续期与其他配置写路径在重写 Token 条目时必须保留 `protocols`，不得静默丢失。 |
| **D3 Phase 1 端点与请求契约** | ① `GET /api/v1/data/catalog`：等价 `lucy_catalog`，返回当前 Token 可见的连接、源与字段语义；② `POST /api/v1/data/query`：面向结构化指标查询的无状态语义接口，字段名采用 `lucy_query` 规范形，只接受 `connectionId`、`measures`、`dimensions`、`filters`、`segments`、`order_by`、`limit`；语义键必须带源名前缀（`source.measure` / `source.dimension` / `source.segment`），不接受 `orderBy` 等别名。**Phase 1 显式从严子集**：`measures` 必传且非空，仅接受字符串语义键（拒 `{ expr, name }` 临时聚合表达式）；`filters` 仅接受结构化对象 `{ field, op, value / values }` 或其数组（拒裸字符串过滤表达式）；不做无 `measures` 明细行拉数（`grain_row_projection`）；③ `GET /api/v1/data/openapi.json`：OpenAPI 3.1 契约，需有效且已开通 `data_api` 的 Bearer Token。 | 任何字段均**不承载**裸 SQL；携带未声明字段、临时表达式 `{ expr }`、裸字符串 `filters` 或缺少非空 `measures` 一律按 schema 拒绝（`400 INVALID_QUERY_CONTRACT`）。Phase 1 不提供偏移量分页或游标，`limit` 不超过 `LUCY_DATA_API_MAX_ROWS`。`lucy_read_source`、`lucy_freshness` 是否纳入 Phase 1 见 §7 待裁定项，默认不纳入。 |
| **D4 分端点响应与可信证明 `meta`** | REST 信封字段名为 `meta`，不使用 MCP 结果里的 `_meta` 写法；按端点区分响应形状：① `POST /api/v1/data/query`：`{ data: { columns, rows, rowCount, truncated }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, rowPolicyApplied, rowPolicyRefs, freshness, caveats, executionMs } }`（`rowPolicyApplied` 为布尔值，`rowPolicyRefs` 只列策略引用 ID；`truncated=true` 时 `caveats` 必须包含缩小查询范围的可执行提示）；② `GET /api/v1/data/catalog`：`{ data: { connections, sources }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, caveats, executionMs } }`；③ `GET /api/v1/data/openapi.json`：直接返回标准 OpenAPI 3.1 顶层 JSON 文档（`openapi` / `info` / `paths` / `components`），**显式豁免 `{ data, meta }` 信封**以保证通过 OpenAPI 3.1 校验。 | 严禁在任何响应中泄露数据库凭据、KTX 内部报错原文、未授权表名，或 `forced_filters` 的过滤取值。 |
| **D5 撤销发送屏障** | 复用 REQ-0171 与 `07-mcp-auth-proxy-spec.md` §4.5 的 `authorization-barrier`：准入时读取 `policyRev`，向上游转发前与写出 HTTP 响应前复核；若 Token 被吊销或 Role 权限被收窄，返回 `403 AUTHORIZATION_REVOKED`。Phase 1 响应为整包 JSON，写出前复核即可覆盖，**不做流式输出**。 | 严禁为 Data API 引入绕过 `authorization-barrier` 的旁路缓存。 |
| **D6 上游会话复用代理代持机制** | 复用 `07-mcp-auth-proxy-spec.md` §4.3 的代理代持上游会话，不另建会话池。Data API 请求无下游会话 ID，落到该 Token 的 Data API 默认会话，缓存键为 `(Agent id, Token hash, data_api)`，不跨主体共享；会话数随 Token 数增长，须设上限与空闲 TTL。客户端断开连接时取消在途的上游查询。 | 禁止将上游 KTX 的 `Mcp-Session-Id` 暴露给 REST 客户端。 |
| **D7 审计按现有表结构归因与 MCP 监控隔离** | 鉴权后成功与拒绝调用写入 `access_log`，做纯 additive 迁移新增 `channel` 列（MCP 记 `mcp`，Data API 记 `data_api`）并登记 `endpoint_id = 'data-api-http'`；既有 `policy_version`、`permission_snapshot_hash`、`decision_reason` 列直接复用。**遵循历史行不可重解释原则（`audit.ts` Spec §4.6），禁止全表 `UPDATE` 回填存量行**：历史行 `channel` 保持 `NULL`，审计查询与导出在读路径按 `COALESCE(channel, CASE WHEN endpoint_id IS NULL OR endpoint_id = 'mcp-http' THEN 'mcp' ELSE endpoint_id END)` 归类。鉴权失败（401）写入既有 `auth_failure_log`（同样纯 additive 新增 `channel` 列，历史行 `NULL` 读路径缺省视为 `mcp`）。**MCP 视图隔离**：`inferred_turns` 重建（`rebuildInferredTurnsUnlocked`）与 MCP-only 调用监控（`readCallMonitorSnapshot` / `readR1AuditObservability` 默认视图）必须排除 `channel = 'data_api'`，防止无状态脚本查询污染问询台账与 MCP SLO。**鉴权前粗限流汇总落点**：鉴权前粗限流 `429` 不逐条写 SQLite，按 1 分钟时间窗在数据面进程内汇总，周期刷出结构化诊断日志（`[lucy-data-api-throttle]`，含窗口起止、拒绝数与来源 IP 桶数）并在数据面只读指标端点暴露累计计数。 | 审计写入与 MCP 共用 SQLite 写者；Data API 每秒审计写入量受 D1 配额约束，SC-06 观测 MCP 审计写入延迟不退化。 |

### 2.2 HTTP 通用合同

- **重试**：`429` 与可重试的 `503` 必须带标准 `Retry-After` 响应头，body 中的 `retryAfterMs` 与其一致。`POST /query` 只读、可安全重试，客户端按 `Retry-After` 退避，重试次数有上限。
- **CORS**：默认不返回 CORS 允许头；Phase 1 面向服务端程序，不支持浏览器跨域直连。
- **版本演进**：`/api/v1` 内只做向后兼容的增量变更（新增可选字段、新增错误码）；删除字段、改名或改语义须开 `/api/v2` 并保留 `v1` 迁移窗口。
- **契约单一来源**：OpenAPI 文档由运行时请求与响应的校验 schema 生成，不手写第二份；仓库内保留生成产物供 Java 代码生成，并有漂移测试（SC-08）。

### 2.3 错误码

| HTTP | 错误码 | 触发条件 | 审计去向 |
|---|---|---|---|
| 400 | `INVALID_QUERY_CONTRACT` | 请求体不符合 schema、含未声明字段或 SQL 类字段 | `access_log`，`outcome='denied'` |
| 401 | `UNAUTHORIZED` | Token 缺失、无效、过期或已吊销 | `auth_failure_log` |
| 403 | `PROTOCOL_FORBIDDEN` | Token 未开通 `data_api` | `access_log`，`outcome='denied'` |
| 403 | `ACCESS_DENIED` | Role ACL、字段暴露门禁或连接／源越权 | `access_log`，`outcome='denied'` |
| 403 | `AUTHORIZATION_REVOKED` | 准入、转发前或写出前发现权限已收窄 | `access_log`，`outcome='denied'` |
| 429 | `DATA_API_RATE_LIMITED` | 鉴权前粗限流、按 Token 限流或并发池已满 | 鉴权前：汇总计数；鉴权后：`access_log` |
| 503 | `DATA_API_UNAVAILABLE` | 数据面未就绪或上游 KTX 不可用 | `access_log`，`outcome='error'` |
| 504 | `DATA_API_TIMEOUT` | 超过 `LUCY_DATA_API_QUERY_TIMEOUT_MS` | `access_log`，`outcome='error'` |

## 3. 核心流程（伪代码）

```text
# 无状态语义数据 API 请求管线（lucy-data-plane /api/v1/data/catalog, /query & /openapi.json）
onDataApiRequest(req, res):
  # Step 1: 鉴权前粗限流（全局 + 来源 IP；不使用客户端声称的身份片段）
  pre = dataApiPreAuthLimiter.tryTake(resolveClientIp(req, trustedProxyCidrs))
  if not pre.ok:
    countPreAuthThrottle(window = now())          # 汇总计数，不逐条落审计
    return writeJsonError(res, 429, "DATA_API_RATE_LIMITED", retryAfter = pre.retryAfterMs)

  # Step 2: 身份鉴权与协议门禁（fail-closed，缺省 protocols = ["mcp"]）
  identity = identifyBearerToken(req.headers.authorization)
  if not identity or identity.revoked or identity.expired:
    auditAuthFailure(channel = "data_api", req)   # 写 auth_failure_log
    return writeJsonError(res, 401, "UNAUTHORIZED")
  if "data_api" not in (identity.protocols or ["mcp"]):
    auditAccessDenied("data_api", identity, "protocol_forbidden")
    return writeJsonError(res, 403, "PROTOCOL_FORBIDDEN")

  # Step 3: 鉴权后按 Token 限流与独立并发池
  lease = dataApiQuotaPool.tryAcquire(identity.tokenId)
  if not lease.ok:
    auditAccessDenied("data_api", identity, "rate_limited")
    return writeJsonError(res, 429, "DATA_API_RATE_LIMITED", retryAfter = lease.retryAfterMs)

  upstream = abortControllerBoundTo(req.onClientDisconnect)
  try:
    # Step 3.5: OpenAPI 契约直出（已通过 Step 1–3 限流与 protocols 门禁；不套 { data, meta } 信封）
    if req.path == "/api/v1/data/openapi.json":
      snap = currentPolicySnapshot
      if isTokenRevoked(snap, identity.tokenId):
        auditAccessDenied("data_api", identity, "authorization_revoked", snap)
        return writeJsonError(res, 403, "AUTHORIZATION_REVOKED")
      auditAccessOk("data_api", identity, "data_api_openapi", decision = null, snap, elapsedMs())
      return writeJson(res, 200, generatedOpenApi31Document)

    # Step 4: 严格 Schema 校验（规范形字段含 segments；拒裸 SQL、{ expr }、裸字符串 filters、空 measures 与未声明字段；零上游调用）
    if req.path == "/api/v1/data/query":
      queryContract = parseStrictSemanticQuery(req.body, maxLimit = DATA_API_MAX_ROWS)
      if not queryContract.ok:
        auditAccessDenied("data_api", identity, "invalid_query_contract")
        return writeJsonError(res, 400, "INVALID_QUERY_CONTRACT")
      toolName = "lucy_query"
    else:
      toolName = "lucy_catalog"

    # Step 5: 不可变策略快照 + Shared Policy Runtime 裁决（与 MCP 同源）
    snap = currentPolicySnapshot
    if isTokenRevoked(snap, identity.tokenId) or blockedByActiveGuard(identity, toolName, queryContract):
      auditAccessDenied("data_api", identity, "authorization_revoked", snap)
      return writeJsonError(res, 403, "AUTHORIZATION_REVOKED")
    decision = evaluateByRoleIndexAndRewrite(snap, identity, toolName, queryContract)
                 # 含 Role ACL、字段暴露门禁、forced_filters 注入与行上限
    if not decision.allowed:
      auditAccessDenied("data_api", identity, decision.reason, snap)
      return writeJsonError(res, 403, "ACCESS_DENIED")

    # Step 6: catalog 由代理本地按有效能力过滤；query 经代理代持的上游会话执行
    result = toolName == "lucy_catalog"
      ? serveFilteredCatalog(snap, identity, decision)
      : executeKtxSemanticQuery(
          session = upstreamSessionFor(identity.agentId, identity.tokenHash, "data_api"),
          rewrittenArgs = decision.rewrittenArgs,
          timeoutMs = DATA_API_QUERY_TIMEOUT_MS,
          signal = upstream.signal)

    # Step 7: 写出前屏障复核（protocols 签发后不可变，无需复核）
    now = currentPolicySnapshot
    if isTokenRevoked(now, identity.tokenId)
       or blockedByActiveGuard(identity, toolName, queryContract)
       or not isScopeRetained(now, identity, toolName, queryContract, decision):
      auditAccessDenied("data_api", identity, "authorization_revoked_inflight", now)
      return writeJsonError(res, 403, "AUTHORIZATION_REVOKED")

    # Step 8: 先持久审计，再按端点契约（D4）整包写出带 meta 的响应
    payload = toolName == "lucy_catalog"
      ? buildCatalogEnvelope(result, meta = {
          requestId, policyVersion: snap.rev,
          permissionSnapshotHash: decision.permissionSnapshotHash,
          sourceMapVersion: snap.deps.sourceMapVersion,
          caveats: resolveCatalogCaveats(result),
          executionMs: elapsedMs() })
      : buildQueryEnvelope(result, meta = {
          requestId, policyVersion: snap.rev,
          permissionSnapshotHash: decision.permissionSnapshotHash,
          sourceMapVersion: snap.deps.sourceMapVersion,
          rowPolicyApplied: decision.rowPolicyApplied,
          rowPolicyRefs: decision.rowPolicyRefs,   # 仅引用 ID，不含过滤取值
          freshness: resolveSourceFreshness(decision.canonicalSources),
          caveats: resolveSourceCaveats(decision.canonicalSources, result.truncated),
          executionMs: elapsedMs() })
    auditAccessOk("data_api", identity, toolName, decision, snap, elapsedMs())
    return writeJson(res, 200, payload)
  finally:
    lease.release()
```

## 4. Python / Java 接入策略（薄客户端优先）

- **标准契约**：数据面导出由运行时 schema 生成的 **OpenAPI 3.1**（`GET /api/v1/data/openapi.json`），请求体、响应体、`meta` 字段与 §2.3 错误码均为强类型定义。
- **Python 接入**：提供极薄的 `lucy-client` 示例／轻量包（基于 `httpx`，≤300 行），封装 Bearer Token、按 `Retry-After` 的有上限重试、超时、`meta` 校验与 `to_pandas()` / `to_dicts()` 转换。
- **Java 接入**：提供基于 OpenAPI Generator 生成的强类型 DTO 与标准 `java.net.http.HttpClient` 极薄封装（无重框架绑定，兼容 Spring Boot / 独立批处理任务）。
- **明确不做**：不维护带本地 SQL 解析、本地缓存状态机、自动分页拉取或复杂连接池的厚重多语言 SDK。

## 5. 分阶段演进与 0.40 → 0.45 → 0.50 衔接节奏

| 阶段 | 目标版本 | 核心范围 | 前置依赖 |
|---|---|---|---|
| **准备期（当前）** | `0.40` 期间 | 已预占 `REQ-0198` 入常青需求池并冻结架构引子草案；`0.40` 核心未收口前不占用五道闸研发带宽 | 无 |
| **Phase 1：受治理只读语义 API 基线（本 Spec）** | `0.46`（核心，2026-12-28 自 `0.45` 推迟） | §2–§4 全部范围与 §6 `SC-01`–`SC-09`（本稿历史范围） | **0.40 REQ-0171（控制面/数据面隔离）与五道闸完成** |
| **Phase 2：固化语义端点（另立 Spec）** | `0.50`（P2-0） | 复用 `0.45 P1-1` 的 `CertifiedQueryContract`，把已过 Canary 验证的查询固化为带版本号的 `/api/v1/data/endpoints/:id/run`；若引入 WebUI 管理入口，须补交互合同并取得导航 IA 独立确认 | Phase 1 收口 + `CertifiedQueryContract` 与 Canary 门禁就绪 |

### 5.1 Phase 2 立 Spec 前必须裁定的约束

以下为本 Spec 对 Phase 2 的输入约束，不构成 Phase 2 合同：

1. **门禁强制**：固化端点发布必须绑定通过的 Canary 验证或治理员签字的 `CertifiedQueryContract`，不提供跳过门禁的发布选项。
2. **语义发布漂移**：每个端点版本钉住 `semanticReleaseDigest` 与 `sourceMapVersion`。依赖的语义发布变化后，端点默认进入「待重新认证」状态并 fail-closed（建议 `409 ENDPOINT_STALE`），重新过门禁后恢复；是否允许治理方显式选择「自动跟随」由 Phase 2 Spec 裁定。
3. **权限仍实时求值**：固化的是查询契约，不是权限；每次调用仍按当时生效的 ACL、字段暴露门禁与 Row Policy 裁决。

## 6. 验收标准（草案骨架，S2 终稿确权时冻结具体阈值）

| ID | 必做验收 |
|---|---|
| SC-01 | 已开通 `data_api` 的 Token 调用 `GET /api/v1/data/catalog` 与 `POST /api/v1/data/query`，与同一 Token 经 MCP `lucy_catalog`／`lucy_query` 在同一规范形入参（含 `segments`）下的结果等价：列集合、列顺序、行集合与排序一致；覆盖施加 Row Policy、字段暴露门禁隐藏字段、跨 Role 不可见源与语义分段（`segments`）四类场景 |
| SC-02 | 协议开通的约束与合法路径：存量未声明 `protocols` 的 Token 调用 Data API 返回 `403 PROTOCOL_FORBIDDEN`（提示须说明需签发声明 `data_api` 的新 Token），同一 Token 的 MCP 调用不受影响；治理方在 WebUI `/admin/tokens/new`（及 `/admin/agents/:userId/tokens/new`）勾选「语义数据 API」签发后调用成交，`/admin/tokens` 列表、`/admin/agents/:userId` tokens Tab（含协议中性「最近访问」文案）与成功页展示对应协议标签／样例，且仅 `data_api` 的 Token 调用 `/mcp` 被拒；默认不勾选时行为与现状一致；管理 API 等价签发同样成交；不存在修改已签发 Token `protocols` 的接口或 WebUI 控件；吊销后在途与新请求返回 `401`／`403`；对该 Token 执行续期、经 WebUI 编辑并保存所属 Agent 后，`protocols` 与列表标签保持不变 |
| SC-03 | 传入 SQL 类字段、未声明字段、非规范形别名（如 `orderBy`）、`measures` 对象 `{ expr, name }`、裸字符串 `filters`、缺少非空 `measures`、写语句或越权连接／源的请求，一律 fail-closed 拒绝（schema 阶段 `400 INVALID_QUERY_CONTRACT`，策略阶段 `403`）；KTX 调用计数为 0，审计记 `outcome = 'denied'` |
| SC-04 | `/query` 成功响应包含完整查询 `meta` 字段（`requestId`、`policyVersion`、`permissionSnapshotHash`、`sourceMapVersion`、`rowPolicyApplied`、`rowPolicyRefs`、`freshness`、`caveats`、`executionMs`），`/catalog` 成功响应包含 D4 规定的目录 `data` 与 `meta` 字段，`/openapi.json` 直接输出标准 OpenAPI 3.1 顶层文档而不套 `meta` 信封；任何响应不含数据库凭据、KTX 内部报错原文、未授权表名或 `forced_filters` 取值；结果超过 `LUCY_DATA_API_MAX_ROWS` 时 `truncated=true` 且 `caveats` 给出缩小范围提示 |
| SC-05 | Token 吊销、Role 权限收窄或 Row Policy 收紧时，`authorization-barrier` 对 MCP 与 Data API 同步生效：Data API 在途受影响请求在写出前返回 `403 AUTHORIZATION_REVOKED`，与 REQ-0171 撤权保护语义一致 |
| SC-06 | 在隔离 Docker `2C/2Gi` 与完整 `target-3m` 数据夹具档（或 S2 冻结的显式等价子集，与 REQ-0171 SC-01 口径逐字对齐）下，对 `/api/v1/data/query` 注入超配额高频并发流量（含伪造他人 Token 前缀的请求）持续 `≥10 min`，同期按 REQ-0171 SC-01 口径运行 MCP 负载（`≥10` 条并发 SSE 会话、每 `2s` 新 `initialize` 与业务问数）：MCP 侧 `0` 次非预期 502/503、`0` 次非预期 SSE 断连、`0` 次 `>30s` 超时；API 侧按预期返回 `429` 且带 `Retry-After`；伪造前缀不消耗被冒用 Token 的额度；同时记录 KTX 队列深度、源库连接占用与 MCP 审计写入延迟，相对无 API 负载基线的退化幅度在 S2 冻结阈值内 |
| SC-07 | 控制面（`:5174`）重启或高压期间，已就绪数据面的 `/api/v1/data/*` 合法查询继续成交，复用 REQ-0171 控制面/数据面故障隔离能力；期间签发或吊销 Token 的管理写返回可重试错误 |
| SC-08 | `GET /api/v1/data/openapi.json` 通过 OpenAPI 3.1 校验，且与实际响应的漂移测试通过；在隔离 Docker 中用最小 Python 与 Java 客户端完成鉴权、查询、`meta` 断言、`429` 按 `Retry-After` 退避与 §2.3 错误码处理验证；客户端断连后上游查询被取消；跨域请求不返回 CORS 允许头 |
| SC-09 | Data API 鉴权后的成功与拒绝调用写入 `access_log`（含 `channel = 'data_api'`、`endpoint_id = 'data-api-http'`、`policy_version`、`permission_snapshot_hash`、`decision_reason`），鉴权失败写入 `auth_failure_log`（含 `channel = 'data_api'`）；存量历史行保持 `channel IS NULL` 不改写且在既有审计查询与导出中按 `COALESCE` 正确归类并支持按通道过滤复盘；`inferred_turns` 重建与 MCP-only 调用监控默认视图排除 `channel = 'data_api'`；鉴权前粗限流 `429` 按 1 分钟时间窗刷出 `[lucy-data-api-throttle]` 结构化日志并在数据面指标端点可取证 |

## 7. 待委托人裁定（已全部闭环）

| # | 议题 | 正式裁定（均已关闭） |
|---|---|---|
| Q1 | 协议开通方式与是否需要 WebUI | **已裁定（2026-12-08，同日修订）**：签发时设定、签发后不可修改；治理方主路径为 WebUI 签发页选择接入协议 + 凭据列表只读标签；管理 API 等价；不做签发后编辑 |
| Q2 | 是否同时提供纯 MCP 配置工具开通（经 REQ-0161 转发） | **已裁定（2026-12-25）**：不提供；避免扩大 MCP 配置写面 |
| Q3 | Phase 1 是否纳入 `lucy_read_source`／`lucy_freshness` 的只读端点 | **已裁定（2026-12-25）**：不纳入；字段语义由 catalog 返回，新鲜度在 `meta.freshness` 中返回 |
| Q4 | `LUCY_DATA_API_MAX_CONCURRENCY`、按 Token 限流速率与 `LUCY_DATA_API_MAX_ROWS` 默认值 | **已冻结初始基线（2026-12-25）**：`LUCY_DATA_API_MAX_CONCURRENCY = 4`（不超过 KTX 默认查询并发上限的一半）、鉴权后按 Token 限流 `60 req/min`（突发 `15`）、鉴权前粗限流全局 `240 req/min` / 单来源 IP `120 req/min`、`LUCY_DATA_API_MAX_ROWS = 5000`、`LUCY_DATA_API_QUERY_TIMEOUT_MS = 15000`；SC-06 退化阈值冻结为 KTX 队列深度与 MCP 审计写入 P95 延迟相对无 API 负载基线退化 ≤ 20%（S3 隔离 Docker `target-3m` 压测校准） |

## 交互合同

- 路由：/admin/tokens、/admin/tokens/new、/admin/agents/:userId/tokens/new、/admin/agents/:userId
- 基准页：/admin/tokens
- 一件事：在签发页选择接入协议并签发 Token，在凭据列表与 Agent 详情 Token 列表只读识别协议后完成交付或吊销。
- 状态：首访：可用；空：可用；加载：可用；错误：可用；0 条：可用；成功：可用；部分：不适用：本条无部分成交态
- 主动作：凭据列表、Agent 详情 Token 页签与签发页各保留既有唯一 primary（「签发新 Token」／「+ 生成新 Token」／「生成 Token」）；成功页「我已保存，关闭」为唯一 primary；不做编辑已签发协议；不做页头第二 primary
- 决定信息：凭据列表与 Agent 详情 Token 列表的只读协议标签（含协议中性「最近访问」文案）；签发页协议多选与「签发后不可修改」说明；成功页按所选协议展示 MCP 配置片段和／或 Data API 调用样例
- 术语：本条新增：语义数据 API、接入协议
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定

## 元素清单

- E1｜/admin/tokens｜首访｜页头与凭据表｜页头说明与「签发新 Token」可见；表含只读「接入协议」列／标签
- E2｜/admin/tokens｜空｜主工作区｜无 Token 时说明可签发，不伪装成加载失败
- E3｜/admin/tokens｜加载｜凭据表｜加载中不伪装成空库存
- E4｜/admin/tokens｜错误｜主工作区｜中文错误与可重试路径
- E5｜/admin/tokens｜0 条｜凭据表｜筛选无结果时说明原因并提供清除筛选
- E6｜/admin/tokens｜成功｜凭据表｜每行展示与签发时一致的协议标签；缺省存量行显示为 MCP
- E7｜/admin/tokens｜主动作｜页头｜「签发新 Token」为唯一 primary；行内续期／吊销不升为 primary；无编辑协议入口
- E8｜/admin/tokens｜决定信息｜凭据表｜协议标签足以区分 MCP／语义数据 API／二者皆有
- E9｜/admin/tokens/new｜首访｜签发表单｜Agent、标签、过期时间与「接入协议」多选可见；默认仅勾选 MCP；含签发后不可修改说明
- E10｜/admin/tokens/new｜空｜签发表单｜本路由无库存空态，表单字段始终可见
- E11｜/admin/tokens/new｜加载｜签发表单｜Agent 列表加载中禁用生成，不伪装成已可选
- E12｜/admin/tokens/new｜错误｜签发表单｜校验失败与签发失败为中文可执行提示；未选任何协议时不可生成
- E13｜/admin/tokens/new｜0 条｜签发表单｜本路由无筛选 0 条结果面
- E14｜/admin/tokens/new｜成功｜明文交付区｜含 mcp 时保留客户端配置片段；含 data_api 时展示 Data API 样例；仅 data_api 时不展示可用 MCP 片段
- E15｜/admin/tokens/new｜主动作｜页脚｜「生成 Token」为唯一 primary；取消为非 primary
- E16｜/admin/tokens/new｜决定信息｜表单与成功页｜协议选择、不可修改说明与成功页协议对应样例均可见
- E17｜/admin/agents/:userId/tokens/new｜首访｜签发表单｜所属 Agent 已预填；其余同 `/admin/tokens/new` 首访
- E18｜/admin/agents/:userId/tokens/new｜空｜签发表单｜本路由无库存空态，表单字段始终可见
- E19｜/admin/agents/:userId/tokens/new｜加载｜签发表单｜页面就绪前不提供可误点的生成
- E20｜/admin/agents/:userId/tokens/new｜错误｜签发表单｜校验与签发失败提示同 `/admin/tokens/new`
- E21｜/admin/agents/:userId/tokens/new｜0 条｜签发表单｜本路由无筛选 0 条结果面
- E22｜/admin/agents/:userId/tokens/new｜成功｜明文交付区｜协议对应样例规则同 `/admin/tokens/new`
- E23｜/admin/agents/:userId/tokens/new｜主动作｜页脚｜「生成 Token」为唯一 primary；取消返回 Agent 详情
- E24｜/admin/agents/:userId/tokens/new｜决定信息｜表单与成功页｜协议选择、不可修改说明与成功页样例均可见
- E25｜/admin/agents/:userId｜首访｜Token 页签｜页签内活跃 Token 列表可见且每行展示只读协议标签，「+ 生成新 Token」入口可达
- E26｜/admin/agents/:userId｜空｜Token 页签｜该 Agent 尚无活跃 Token 时说明可点「+ 生成新 Token」创建，不伪装成加载失败
- E27｜/admin/agents/:userId｜加载｜Agent 详情工作区｜加载中展示占位状态，不伪装成无 Token 空态
- E28｜/admin/agents/:userId｜错误｜Agent 详情工作区｜加载失败或未找到 Agent 时展示中文原因与返回／重试路径
- E29｜/admin/agents/:userId｜0 条｜Token 页签｜本页签无独立筛选 0 条结果面，零 Token 由空态承载
- E30｜/admin/agents/:userId｜成功｜Token 页签｜每行展示与签发时一致的协议标签（缺省存量行显示 MCP）及协议中性「最近访问」时间
- E31｜/admin/agents/:userId｜主动作｜Token 页签｜「+ 生成新 Token」为页签唯一 primary；行内续期／撤销与批量撤销不升为 primary；无编辑协议入口
- E32｜/admin/agents/:userId｜决定信息｜Token 页签｜协议标签与最近访问信息足以区分 MCP／语义数据 API／二者皆有且不误导仅语义数据 API 凭据

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- `Data API`（中文主术语：`语义数据 API`；禁止文案：`万能 SQL 接口`、`直连网关`）— 已于 2026-12-25 在 `webui/docs/00-product-terminology-standard.md` §3 正式登记；WebUI 签发选项与列表标签使用该中文主术语
- `protocols` / `data_api` 协议（中文主术语：`接入协议`；禁止文案：`通道`，该词已用于 Role 级 Wiki／Skill 通道）— 已于 2026-12-25 在 `webui/docs/00-product-terminology-standard.md` §3 正式登记；签发表单标签用「接入协议」
- `Named Semantic Endpoint`（建议中文主术语：`固化语义端点`）— 由 Phase 2 Spec 登记
- 其余术语沿用既有已登记词汇（`Role`、`Agent`、`Token`、`Row Policy`、`Schema Manifest`、`Eval`、`MCP`）；技术标识、路由与错误码在未来任何 UI 展示中均须加 `translate="no"` 与 `className="notranslate"`
