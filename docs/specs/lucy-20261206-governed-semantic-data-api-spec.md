# 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec |
| 文档类型 | Spec（功能合同） |
| 版本 | v1.4 |
| 撰写日期 | 2026-12-06（v0.3／v0.4 修订：2026-12-08；v1.0 S2 终稿确权：2026-12-25） |
| 目标版本 | 本 Spec 只承诺 Phase 1：`v0.46.0`（核心功能，2026-12-29 批准纳入发版阻断项，2026-12-28 自 `v0.45.0` 推迟，后续改期另行裁定）；Phase 2（固化语义端点）定档 `v0.50.0`，另立 Spec |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 阶段 | S2 |
| 状态 | S2｜v1.4，委托人批准 B0 四项裁定，见[B0 增量复审](../reviews/2026-12-30-req0198-b0-contract-review.md)。F6 真实业务样本待证，UAT NOT RUN。 |
| 授权边界 | 2026-12-30 仅复审及合入合同、同步台账。0.46 待开线，未授权 S3 开发、运行验证、发布或交付。 |
| 夹具档／复用 | 默认 lean 小批量自建。SC-06 使用 target-3m，先 check 并复用已有 named volume，资源不足不重灌。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1、§3 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 设计章节 | [表格](../../webui/docs/design-system/11-components-data-grid.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 撰写人 | Gemini（v0.1–v0.2、v0.4 交叉审阅优化）；Claude（v0.3 交叉审阅修订） |
| 委托人 | zhangxingchen |
| 配对计划 | [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) |
| 基于材料 | [`docs/governance/vision.md`](../governance/vision.md) v1.6（§1.2 差异化主张、§4 Agent 不直连数据库、§5 明确不做）；[`docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md`](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) v0.3；[`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md`](lucy-20261202-control-data-plane-decoupling-spec.md) v1.0（REQ-0171）；[`webui/docs/07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) v1.6（§4.3 上游会话代持、§4.5 撤销发送屏障） |
| 输出位置 | `docs/specs/lucy-20261206-governed-semantic-data-api-spec.md` |

## 修订记录

- `v1.4`（2026-12-30）按[需求台裁定](../backlog/README.md#req0198-b0)核对直接前置，限显式 split＋WAL，记录 F6 待证和 T9 增量。保持 v1.3 的功能分母、SC-01–16 和 A01–08。

- `v1.3`（2026-12-29）按委托人要求经 KSXC CLI 对抗性评审，补足定义与批次绑定、渠道独立复核和 F6 代表性分页任务。仅设计与验收修订，未授权运行实现。

- `v1.2`（2026-12-29）按 [LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 补齐授权目录续查、字段角色与日报停止和恢复条件，新增 SC-15、SC-16。对应[验收套件](../qa/uat/suites/rest-semantic-api/suite.md) A01–A08。保留三端点、Q1–Q4、键型、实时读取边界与纯 MCP。

- `v1.1`（2026-12-29）：两项均为 Phase 1 必验能力。修订 D3、D4、§2.4、SC-01／03／04 及 SC-10–14，保留协议签发路径与配额。同日委托人将 Phase 1 由 0.46 弹性目标调整为核心功能，技术合同不变。v1.1 独立增量终审通过，原终审仅覆盖 v1.0。

- `v1.0`（2026-12-25）：委托人批准推进 S2 终稿确权并完成增量复核（见[S2 增量终审记录](../reviews/2026-12-25-req0198-s2-incremental-review.md)）：① 在 `webui/docs/00-product-terminology-standard.md` §3 正式登记「语义数据 API」与「接入协议」；② 闭环 §7 Q2（不提供纯 MCP 配置工具开通）、Q3（Phase 1 不纳入 `lucy_read_source`/`lucy_freshness`）、Q4（冻结初始默认配额 `LUCY_DATA_API_MAX_CONCURRENCY = 4`、按 Token 限流 `60 req/min` 突发 `15`、鉴权前粗限流全局 `240 req/min` / 单 IP `120 req/min`、`LUCY_DATA_API_MAX_ROWS = 5000`、`LUCY_DATA_API_QUERY_TIMEOUT_MS = 15000` 与 SC-06 KTX 队列/审计写入 P95 退化 ≤ 20% 门槛，S3 压测可校准）；③ 交互评审 Q1–Q6 复核通过；④ 核实 `v0.44` 后 `mcp-proxy.ts` 规范形工具名仍兼容，三台账镜像对齐至 `S2｜v1.0`。
- `v0.4-draft`（2026-12-08）：依 KSXC CLI 独立终审（F1–F5）与二次交叉审阅（N1–N4），经委托人授权优化 Spec 套件（仍为 S1；≠ 终稿确权；≠ 开发授权）。① D3 补入 `segments` 字段并显式裁定 Phase 1 严格子集边界（`measures` 仅接受 `source.measure` 字符串、拒 `{ expr, name }`，`filters` 仅接受结构化对象、拒裸字符串，要求非空 `measures`、不做无 `measures` 明细行拉数），同步对齐 SC-01／SC-03 与闭口层级；② D4 与 SC-04 按 `/query`、`/catalog`、`/openapi.json` 分端点明确响应契约，`/openapi.json` 显式豁免 `{ data, meta }` 信封以消除与 SC-08 冲突；③ D7 与 SC-09 改为纯 additive `channel` 列（叠加 `endpoint_id='data-api-http'`），禁止全表回填存量历史行（读路径按 `COALESCE` 归类），显式规定 `inferred_turns` 重建与 MCP-only 监控排除 `data_api`，并明确鉴权前粗限流 429 时间窗汇总计数落点（结构化诊断日志 + 数据面指标端点）；④ 交互合同与元素清单纳入 `/admin/agents/:userId`（tokens Tab，补齐 E25–E32），D2 同步要求修正行内「最近 MCP 访问」硬编码文案；⑤ SC-06 对齐 REQ-0171 `target-3m` 数据夹具档；§2 架构图修正 Hive 非经 KTX 的标注；§3 伪代码补全 `/openapi.json` 鉴权、限流与审计分支。
- `v0.3-draft`（2026-12-08）：依交叉审阅修订，委托人 2026-12-08 授权优化 Spec 套件。① 闭口承诺收窄为 Phase 1，Phase 2 另立 Spec，§5 列出 Phase 2 立项前必须裁定的约束（门禁强制、语义发布漂移默认停用）；② 补齐协议开通的管理路径，开通属性改挂 Token 并更名 `protocols`，避免与 Role 级 Wiki／Skill「通道」撞名；③ 限流改为鉴权前粗限流与鉴权后按 Token 分桶两层，防伪造 Token 前缀耗尽他人额度；④ 隔离范围补齐 KTX 队列、源库连接与 SQLite 审计写入，SC 阈值引用 REQ-0171 SC-01；⑤ Policy Runtime 补入字段暴露门禁；⑥ 请求字段与 `lucy_query` 规范形对齐；⑦ 响应信封统一为 `meta`，行策略只返回布尔与引用、不返回过滤取值；Phase 1 不做流式输出；⑧ 补齐 `Retry-After`、断连取消、CORS、版本演进、错误码表、截断与分页策略、OpenAPI 单一来源；⑨ 审计按实际表结构修正（401 落 `auth_failure_log`，`access_log` 只新增 `channel` 列）；⑩ 上游会话复用 07 号 Spec §4.3 代持机制。验收由 SC-01–SC-08 重排为 SC-01–SC-09。同日委托人初裁 §7 Q1：`protocols` 只在签发时设定、签发后不可修改。同日再次裁定：治理方主路径改为 WebUI Token 凭据页签发时选择接入协议，并在凭据列表只读展示协议标签；管理 API／命令样例仍可用；补交互合同，取消交互合同豁免。同日委托人批准本优化 Spec 套件并交 KSXC CLI 独立审阅（仍为 S1；审阅结论见 `docs/reviews/`，本记录不构成终稿确权或开发授权）。
- `v0.2-draft`（2026-12-06）：依跨版本容量审阅与委托人拍板修订——对齐 [AI 准确率飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) v0.2，将 Phase 1（基础无状态只读语义 API）定为 `0.45-W3` 弹性目标（Stretch），将 Phase 2（Named Semantic Endpoint 固化）后移至 `0.50` 并统一复用 `0.45 P1-1` 的 `CertifiedQueryContract`；修正 §5 中与常青池已挂号状态不一致的旧措辞。
- `v0.1-draft`（2026-12-06）：初稿落盘。确立受治理语义数据 API 的产品定位、相对传统数据服务平台的差异化主张、防逆向升级四条硬边界、与 0.40 三进程隔离架构（REQ-0171）的衔接方式、核心执行伪代码与分阶段演进路线。

## 产品取舍

任务：让 Python 分析脚本和 Java 作业使用与 Agent 相同的语义和权限，读取订单原始行并继续获取下一批。

取舍：保留指标查询，增加单源真明细。仅对可验证的稳定键提供向前续读。静态数据可对账，变化中的源逐页读取，不提供跨页快照、任意跳页或通用导出。

可验证结果：SC-15–16 验证首次接入、日报判断和恢复。SC-10–14 对照独立 SQL 和纯 MCP，验证明细不合并、静态集合不漏不重、无稳定键仍能单查、权限变化后旧游标不再出数。

**架构适用范围。** 按框架 v1.0，MCP v0.10-draft 仅引用已裁定的 [ADJ-004／005](../governance/arch-decisions.md)。REST 目录、字段发现与查询分别映射 `data_catalog_list`、`data_schema_get` 与 `data_query_run`，沿用注册表权限引用和兼容别名，不新增 MCP 工具，不调用或授权 `data_detail_fetch`。按权限总纲 v1.0，每页使用原身份完整授权分支，不能跨角色拼权。治理面 v1.1 继承签发、发布、撤权和审计合同，协议开通不授予数据范围。WebUI 仅沿用 E1–E32，不改变导航或签发交互。

## 1. 背景与定位边界

### 1.1 问题陈述

Lucy 通过 MCP Proxy 提供受治理问数。[双语言实测](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)已证明 Python 和 Java 可以从 MCP 读取 10,500 行，代价包括处理会话、协议消息及 11 个手动分片。这个基线保留为合法路径。直连数据库会绕过 Lucy 的口径、行策略和审计，不能作为本方案的恢复方式。

本轮希望维护者能将同一获准口径接入已有定时作业，从分项判断日报是否可信。比较首次独立接入、手写边界、错误交付与恢复步骤。REST 每页 200 行时需要 53 次查询，不能据协议形式声称请求更少、耗时更短。用户频率、代表性键型与实际收益尚待取证。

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

## 用户任务与交付边界

[LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 01–04 要求接入者只凭业务问题、服务地址与已开通凭据，能在已有、无歧义的授权发布内容中找到指标，按日期、单位、区域、渠道核对日报。05–06 要求 Java 获取原始行并在合格静态源对账。07–08 要求两种语言在失效后显式重开，能区分“读完本次结果”和“业务日完整”。旧 MCP 客户端仍可完成同口径查询。客户任务覆盖率与耗时改善须另据实测，不从协议成功推定。

## 闭口层级

- 层级：功能合同
- 本条承诺：授权的第三方程序（Python／Java 等 HTTP 客户端）可通过 Lucy 独立数据面暴露的无状态只读语义数据 API（`GET /api/v1/data/catalog`、`POST /api/v1/data/query`、`GET /api/v1/data/openapi.json`）完成目录发现、指标查询、无度量明细查询和受控游标分页；治理方可在 WebUI Token 凭据签发页选择接入协议并签发开通 `data_api` 的 Token（管理 API 等价可用），凭据列表只读展示协议标签，经既有吊销关闭；请求强制经过与 MCP 等价的 Token 鉴权、Role 索引 ACL、字段暴露门禁、Row Policy（`forced_filters`）、撤销发送屏障与先持久后释放审计，返回带可信证明 `meta` 的 JSON 响应，并在独立并发与两层限流隔离下不拖垮 MCP 在线问数主路径。
- 本条出口：SC-01 至 SC-16，含无人工协助的首查、未完整时暂缓及恢复，覆盖隔离 Docker 环境下的权限等价回归（含 `segments`）、WebUI／管理 API 协议开通与关闭、原生 SQL 与非法字段拒绝、分端点响应与 `meta` 契约校验、撤权屏障一致性、API 过载下 MCP 主路径满足 SC-06、控制面故障隔离、OpenAPI 3.1 契约与 Python／Java 轻量客户端实机冒烟、审计按通道复盘与 MCP 监控隔离，以及单页明细、续页对账、变更与恢复；交互合同元素清单（E1–E32）经浏览器验证覆盖。
- 不在本条出口：Phase 2 固化语义端点（`/api/v1/data/endpoints/:id/run`，0.50 另立 Spec）；0.40 五道闸既有合同（REQ-0171／0172／0173／万表／4 类连接 `verified`，Hive 已移至 0.45）；修改已签发 Token 的 `protocols`；申请与审批流程；新增主导航或页内分页 Tab；原生 SQL 透传或写操作；`measures` 的 `{ expr, name }` 临时表达式、裸字符串 `filters`；Hive 旁路分流接入；跨数据源联邦 Join；聚合分页、offset、跨页快照与异步导出；高并发 OLTP 缓存网关；多副本水平扩展（归 REQ-0139）；修改 `@kaelio/ktx` 上游源码；客户现场离线出包与整库发布取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；验收编号指向本文 §6 `SC-01`–`SC-16`。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：Python／Java 已能通过 MCP 复用口径，需要管理会话和分片；**报告面**：仅能查看托管 Live Report | **问数面**：纯 MCP 主路径保持兼容（独立配额隔离保护）；第三方程序与业务系统可通过无状态只读语义 API 与轻客户端按同一口径查询指标、读取明细和逐页续读，并读取 `meta` 可信证明；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-04`、`SC-06`、`SC-08`、`SC-10–14` | — |
| P2 治理方 | **语义口径面**：已对齐的语义层与可信查询仅能被 MCP 消费；**权限授权面**：无需为外部程序维护独立网关，但也无法向非 MCP 系统安全授出同一 Role／Row Policy | **语义口径面**：同一份语义层同时服务 MCP 与 Data API；**权限授权面**：复用既有 Role、ACL、Row Policy 与 Token 生命周期，无需学习第二套权限模型；仅新增签发时选择接入协议（WebUI 为主路径，管理 API 等价）；凭据列表与签发成功页只读展示协议；签发后不可改协议，每页重新裁决（SC-12） | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`、`SC-02`、`SC-03`、`SC-05`、`SC-09` | — |
| P3 运维方 | **交付运维面**：单机 7879 仅承载 MCP 流量，无对外 REST 数据面背压配置；**运行观察面**：审计仅覆盖 MCP 工具与 Live Report | **交付运维面**：Data API 复用 0.40 独立数据面进程与 7879 端口，新增独立配额参数与 OpenAPI 契约，不新增常驻进程或端口，启用分页需维护稳定键声明，进程重启后游标需重开（SC-12）；**运行观察面**：Data API 调用写入同一 `access_log`（`channel='data_api'`，不污染 `inferred_turns` 与 MCP-only 监控），鉴权失败写入 `auth_failure_log`，鉴权前粗限流按 1 分钟时间窗汇总输出结构化诊断日志并暴露指标计数 | P3·交付运维面 ↓／P3·运行观察面 ↑ | `SC-06`、`SC-07`、`SC-09` | 声明缺失或无效仅关闭对应分页，保留单查与 MCP，纠正再部署后重开（SC-11、12、14） |
| P4 管理层 | 难以证明业务系统与 AI Agent 使用的是同一套签字口径，也无法统一审计第三方取数 | AI 问数与第三方 Python／Java 系统同源消费唯一语义契约，审计可按通道统一追溯，动态数据不承诺快照完整性（SC-13） | P4·口径质量面 ↑／P4·业务结果面 ↑ | `SC-01`、`SC-04`、`SC-09` | — |

按最差子面汇总，P1 ＝、P2 ↑、P3 ↓、P4 ↑。P3 触发产品级复核。额外维护只影响主动启用分页的部署，默认无需声明，声明缺失或非法不得阻塞数据面启动、单次查询或原 MCP 主路径，故不违反主路径可用性原则。SC-11、12、14 任一反证均须退回。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。`/mcp` 协议路径、端口、Token 用法与既有工具语义保持兼容；存量 Token 的 `protocols` 缺省视为 `["mcp"]`；Data API 挂载于独立路径前缀 `/api/v1/data/*` 并受独立并发与两层限流隔离；已签发 Token 的 `protocols` 不可修改，存量 MCP Token 不会被改成可调 REST；WebUI 与其他配置写路径（含续期）不得丢失 `protocols` 字段（SC-02）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。`403 PROTOCOL_FORBIDDEN` 的逃生路径是治理方在 WebUI 签发页勾选「语义数据 API」签发新 Token（或经管理 API 等价签发）（SC-02），错误提示须说明这一点；`429` 返回 `Retry-After` 头；单页截断提示缩小范围，分页按 §2.4 续读或重开；权限拒绝返回结构化错误码。纯 MCP 通道不受 API 限流连带影响。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-03`/`SC-05`/`SC-06` 验协议未开通拒绝、原生 SQL 与非法字段拒绝、撤权即时拦截与过载触发 `429`；`SC-01`/`SC-02`/`SC-06`/`SC-08` 验开通后合法 Python／Java 查询成交且同期 MCP 主路径满足 SC-06。 |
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
  Policy -->|"受控 MySQL 单表明细与行策略"| Plain["已发布明细适配器"] --> DB
```

结构要点：第三方系统与宿主 Agent 分别经 Data API 适配器和 MCP 适配器进入同一个 Policy Runtime；控制面负责 Token 协议开通等配置写入并同步到数据面；按现有 MCP 执行计划选择受控明细适配器或代理代持的 KTX 会话，目录在授权范围内读取（Hive 在现行代理中绕开 KTX 独立分流，不纳入 Phase 1 出口）。

### 2.1 关键架构决策（D1–D7）

| 编号 | 裁决 | 说明与边界 |
|---|---|---|
| **D1 复用 7879 数据面进程，独立前缀、两层限流与容量封顶** | Data API 挂载在独立数据面进程（`:7879`）的 `/api/v1/data/*` 前缀下，**不落入控制面 `:5174`**，控制面重载或故障时不中断第三方取数。隔离分三层：① **鉴权前粗限流**：全局与按来源 IP 的令牌桶，只做廉价拒绝，不按客户端声称的 Token 前缀分桶；来源 IP 默认取 TCP 对端地址，仅当配置了可信反向代理（如 `LUCY_TRUSTED_PROXY_CIDRS`）时才采信 `X-Forwarded-For`；② **鉴权后按 Token 分桶限流**；③ **独立并发信号量**（`LUCY_DATA_API_MAX_CONCURRENCY`），默认值不超过 KTX 查询并发容量的一半，初值见 §7 Q4。 | 禁止将 Data API 挂到 `:7878`（KTX）；禁止共享无隔离的全局请求队列；禁止在鉴权前按客户端提供的身份片段分配额度。代理内并发池不能单独证明隔离，SC-06 须同时观测 KTX 队列深度、源库连接占用与审计写入延迟。 |
| **D2 权限代数同源，协议开通挂在 Token 上并显式可控** | 复用既有 `Role`、`Agent`、`Token`、`RolePolicyIndex`、字段暴露门禁与 `forced_filters`。在 Token 条目（`access.yaml` `users[].tokens[]`）上新增 `protocols` 属性，取值 `["mcp"]`／`["data_api"]`／`["mcp","data_api"]`；缺省视为 `["mcp"]`，**不得静默为存量 Token 扩大 REST 暴露面**。不挂在 Role 上：Role 描述数据权限，`protocols` 描述凭据可走的协议；也不沿用「通道」一词，因为 Role 级 Wiki／Skill「通道」已占用该名。**开通路径（委托人 2026-12-08 裁定，同日修订）**：`protocols` 只在签发时设定、签发后不可修改。**治理方主路径**为既有 WebUI：在 `/admin/tokens/new` 与 `/admin/agents/:userId/tokens/new` 签发表单增加「接入协议」多选（选项：`MCP`、`语义数据 API`；至少选一项；默认仅 `MCP`，与现状一致），并写明「签发后不可修改；变更须签发新 Token 并吊销旧 Token」。`/admin/tokens` 凭据表增加只读协议列／标签；`/admin/agents/:userId`（tokens Tab）同步展示同一只读协议标签，并将行内既有「最近 MCP 访问」硬编码文案改为协议中性表述（「最近访问」），避免对仅 `data_api` Token 产生误导。签发成功页：含 `mcp` 时保留既有客户端配置片段；含 `data_api` 时另展示 Data API 调用样例（含 OpenAPI 地址）；仅 `data_api` 时不以 MCP 片段冒充可用。**等价路径**：管理 API `POST /api/admin/agents/{userId}/tokens` 新增可选 `protocols`（仓库保留命令样例）。关闭用既有吊销。建议为外部程序单独建 Agent（如 `etl-bot`）并绑定专用 Role。申请与审批在 Lucy 之外进行，本 Spec 不新增申请流程。不改主导航与页内分页 Tab（无需导航 IA 独立确认）。 | 未声明 `data_api` 的 Token 调用 `/api/v1/data/*` 一律 fail-closed 返回 `403 PROTOCOL_FORBIDDEN`；对称地，`protocols` 不含 `mcp` 的 Token 访问 `/mcp` 也按 MCP 既有鉴权失败形状拒绝。缺省 `["mcp"]` 保证存量 Token 与 WebUI 默认签发行为不变。不新增修改 Token 属性的接口，WebUI 不提供编辑协议控件。续期与其他配置写路径在重写 Token 条目时必须保留 `protocols`，不得静默丢失。 |
| **D3 Phase 1 端点与请求契约** | `GET /api/v1/data/catalog` 只返回当前可见目录。`POST /api/v1/data/query` 的指标、明细与续页共用 §2.4 的严格输入。`GET /api/v1/data/openapi.json` 返回 OpenAPI 3.1。三者均要求开通 `data_api` 的有效 Bearer。 | 未声明字段、SQL、临时度量、裸字符串过滤条件及模式冲突在访问 KTX 前拒绝。Q3 排除额外只读端点。 |
| **D4 分端点响应与可信证明 `meta`** | REST 信封字段名为 `meta`，不使用 MCP 结果里的 `_meta` 写法；按端点区分响应形状：① `POST /api/v1/data/query`：`{ data: { columns, rows, rowCount, truncated, page? }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, semanticVersion, rowPolicyApplied, rowPolicyRefs, freshness, caveats, executionMs } }`（`rowPolicyApplied` 为布尔值，`rowPolicyRefs` 只列策略引用 ID；单次截断提示缩小范围，分页按 §2.4 指示续读）；② `GET /api/v1/data/catalog`：`{ data: { connections, sources, nextCatalogCursor? }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, semanticVersion, caveats, executionMs } }`；③ `GET /api/v1/data/openapi.json`：直接返回标准 OpenAPI 3.1 顶层 JSON 文档（`openapi` / `info` / `paths` / `components`），**显式豁免 `{ data, meta }` 信封**以保证通过 OpenAPI 3.1 校验。 | 严禁在任何响应中泄露数据库凭据、KTX 内部报错原文、未授权表名，或 `forced_filters` 的过滤取值。 |
| **D5 撤销发送屏障** | 复用 REQ-0171 与 `07-mcp-auth-proxy-spec.md` §4.5 的 `authorization-barrier`：准入时读取 `policyRev`，向上游转发前与写出 HTTP 响应前复核；若 Token 被吊销或 Role 权限被收窄，返回 `403 AUTHORIZATION_REVOKED`。Phase 1 响应为整包 JSON，写出前复核即可覆盖，**不做流式输出**。 | 严禁为 Data API 引入绕过 `authorization-barrier` 的旁路缓存。 |
| **D6 上游会话复用代理代持机制** | 复用 `07-mcp-auth-proxy-spec.md` §4.3 的代理代持上游会话，不另建会话池。Data API 请求无下游会话 ID，落到该 Token 的 Data API 默认会话，缓存键为 `(Agent id, Token hash, data_api)`，不跨主体共享；会话数随 Token 数增长，须设上限与空闲 TTL。客户端断开连接时取消在途的上游查询。 | 禁止将上游 KTX 的 `Mcp-Session-Id` 暴露给 REST 客户端。 |
| **D7 审计按现有表结构归因与 MCP 监控隔离** | 鉴权后成功与拒绝调用写入 `access_log`，做纯 additive 迁移新增 `channel` 列（MCP 记 `mcp`，Data API 记 `data_api`）并登记 `endpoint_id = 'data-api-http'`；既有 `policy_version`、`permission_snapshot_hash`、`decision_reason` 列直接复用。**遵循历史行不可重解释原则（`audit.ts` Spec §4.6），禁止全表 `UPDATE` 回填存量行**：历史行 `channel` 保持 `NULL`，审计查询与导出在读路径按 `COALESCE(channel, CASE WHEN endpoint_id IS NULL OR endpoint_id = 'mcp-http' THEN 'mcp' ELSE endpoint_id END)` 归类。鉴权失败（401）写入既有 `auth_failure_log`（同样纯 additive 新增 `channel` 列，历史行 `NULL` 读路径缺省视为 `mcp`）。**MCP 视图隔离**：`inferred_turns` 重建（`rebuildInferredTurnsUnlocked`）与 MCP-only 调用监控（`readCallMonitorSnapshot` / `readR1AuditObservability` 默认视图）必须排除 `channel = 'data_api'`，防止无状态脚本查询污染问询台账与 MCP SLO。**鉴权前粗限流汇总落点**：鉴权前粗限流 `429` 不逐条写 SQLite，按 1 分钟时间窗在数据面进程内汇总，周期刷出结构化诊断日志（`[lucy-data-api-throttle]`，含窗口起止、拒绝数与来源 IP 桶数）并在数据面只读指标端点暴露累计计数。 | 审计写入与 MCP 共用 SQLite 写者；Data API 每秒审计写入量受 D1 配额约束，SC-06 按 Q4 验证 MCP 审计写入延迟。 |

### 2.2 HTTP 通用合同

- **重试**：`429` 与可重试的 `503` 必须带标准 `Retry-After` 响应头，body 中的 `retryAfterMs` 与其一致。`POST /query` 只读，使用相同请求重试，逐次扣减配额并重新授权，动态源结果可能变化，客户端按 `Retry-After` 退避，重试次数有上限。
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
| 503 | `DATA_API_UNAVAILABLE` | 数据面未就绪、审计或执行器不可用 | `access_log`，`outcome='error'` |
| 504 | `DATA_API_TIMEOUT` | 超过 `LUCY_DATA_API_QUERY_TIMEOUT_MS` | `access_log`，`outcome='error'` |
| 400 | `INVALID_CURSOR` | 格式、认证、身份或请求绑定不符，含进程换钥。仅提示重新开始 | `access_log`，denied |
| 409 | `CURSOR_STALE` | 目录或明细仍获权但权限扩大、策略代次变化、语义版本、源映射或键定义变化，重新发现目录后从头开始 | `access_log`，denied |
| 410 | `CURSOR_EXPIRED` | 通过认证且过期，重新开始 | `access_log`，denied |
| 422 | `DETAIL_UNAVAILABLE` / `PAGINATION_UNSUPPORTED` | 不能证明真明细／无合格分页键，分别提示核对已发布粒度／尝试单次明细 | `access_log`，denied |
| 413 | `RESULT_TOO_LARGE` | 返回字节超限，缩小范围或页长后从头开始 | `access_log`，error |
| 503 | `PAGE_UNVERIFIABLE` | 上游截断或顺序、行完整性不可证，停止并核查，禁止自动重试 | `access_log`，error |

### 2.4 查询与游标

**目录与字段发现。** 无参数 `GET /api/v1/data/catalog` 仅按 `data_catalog_list` 返回可见目录，不附加字段、主键或分页资格。定向模式由 `connectionId`、`source` 成对指定单个语义源，在同一路由返回该源。先验目录范围，再按 `data_schema_get` 完整定义视图校验同源授权和元数据预算（仅新鲜度授权无效），在 `data.sources[]` 中仅补充已授权的 `fields:[{field,type,roles,operators,label?,unit?,businessBasis?}]`。缺权报 403，不暴露名称。仅当还具备该源查询授权、键字段可见可用且证据有效，才附加 `paging:{field,maxSize}`（上限 C−1）。不具备条件则省略整个提示，查询时重新判定。不得跨角色拼装一个动作所需的授权，多个完整行域按权限总纲 §4.2 合成。目录字段发现不新增端点，不将查询改为必须先读目录。禁止批量扫描所有源以推断资格。

**列表模式与定向模式互斥。** 列表允许 GET 参数 `scope`（connections、sources 或 all，默认 all）、`connectionId`（仅 sources）、`query`、`limit`。按[目录能力](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)同名参数映射，connectionId 对应 connection_id，复用既有限额、排序、过滤与元数据预算。只有连接权限时显式用 connections，不默认授予跨目录搜索。列表中返回可用连接标识，源项带所属 `connectionId`、`source` 及可见业务名称（如有）。同名源必须按连接区分。定向请求不接受列表参数。未知、重复、类型不符或模式冲突报 400。

有后续可见结果时列表返回非空 `data.nextCatalogCursor`，末批为 null，定向模式省略。下次保持原列表条件，在 `Lucy-Catalog-Cursor` 请求头携带该值。目录沿用目录能力的续查位置，REST 外层按下文游标规则隔离用途、主体、列表条件、权限、目录代次和时限，逐次重验。无行键和稳定键声明要求。先验协议与当前目录权，吊销或撤权按 401／403 拒绝。合法换 Token 携旧目录游标报 400，仍有权但权限扩大报 409。失效按 §2.3 处理，从首批重查。严禁与明细游标互换、写 URL 或日志。响应禁缓存。无法判定目录是否还有结果时拒绝返回伪末批，报 503 DATA_API_UNAVAILABLE。

**可用语义。** 定向模式仅返回获准定义。field 是可引用的来源限定语义键，type 是值类型，roles 为已发布的 measure、dimension、filter 角色子集，operators 仅列该字段允许的结构化过滤操作符，不可过滤为空。label、unit 仅在有权且已定义时返回。源项另列获准的 `segments:[{key,label?}]`，无则为空。不得暴露底层表达式、未授权依赖或枚举隐藏值。定义不代表查询权，逐次校验所有引用。角色或口径无法确定时不猜测，样例暂停并提示核对已发布定义。OpenAPI 说明列表与定向参数、续查头、字段角色、过滤值结构和错误分支，不内嵌租户目录。

**口径绑定。** D4 两种响应均返回 `meta.semanticVersion`，取自执行采用的生效语义发布快照。同一版本标识不得对应不同定义，生效前比对发布内容，拒绝复用旧标识发布不同定义，继续服务原有效版本。度量计算、业务日归属、单位或分段定义变化均须变更版本。无法确定实际版本时返回 503 DATA_API_UNAVAILABLE。定向定义的可选 `businessBasis` 是已发布且可披露的业务说明，包含计算含义、时间归属和时区，不返回 SQL。由 connectionId、source、field 与语义版本共同标识定义。样例按业务题选择唯一匹配的定义，缺必要说明或存在歧义则停下核准。首次确认后由作业方保存上述组合、业务说明、sourceMapVersion、单位、维度和筛选范围。每次核对目录业务说明及目录和查询实际返回版本，即使版本相同而说明变化也视为漂移。漂移时弃用结果，重新发现并经业务方确认后重开。仅客户端比对，不增加固化端点或服务器版本锁定。

**查询请求。** 三种形状由运行时 schema 的 `oneOf` 校验，拒绝额外属性、重复 JSON 键和显式 null。均需 `connectionId`。度量和维度使用来源限定语义键。维度为 `{field}` 数组，排序项为 `{field,direction}`，方向仅 `asc` 或 `desc`。可选 `filters` 仅接受规范结构对象或其数组，字段、操作符、值类型沿用 MCP 规范，`segments` 为语义分段字符串数组。所有引用均须授权。

| 形状 | 输入与执行 |
|---|---|
| 指标 | `mode` 缺省或 `aggregate`，非空字符串数组 `measures` 必填。可选 `dimensions`、`filters`、`segments`、`order_by`、`limit`。保持 v1.0 结果和拒绝边界。 |
| 单次明细 | 显式 `mode:"detail"`，省略 `measures`，非空且不重复的 `dimensions` 必填，只允许单一语义源。可选上述过滤、分段、排序与 `limit`。复用 MCP 真明细规划，普通 MySQL 按物理行读取，语义执行路径要求可信粒度与 `grain_row_projection`，对内部展开字段同样执行授权，按请求顺序仅输出请求列，去掉辅助行键和技术计数。无法证明真明细时拒绝，不得用聚合模拟明细、隐式去重或回退裸 SQL。 |
| 分页明细 | 在明细请求中加入 `page:{size}`，续页原样重发并加入 `page.cursor`。禁用 `limit`、`order_by`，按下面的主键升序。所有模式均拒绝 `offset`、空 `measures` 及顶层 `cursor`。 |

首请求示例（示意语义源），下一次仅增加 `page.cursor`，取值来自响应的 `data.page.nextCursor`。

```json
{"connectionId":"sales","mode":"detail","dimensions":[{"field":"orders.id"},{"field":"orders.region"}],"page":{"size":200}}
```

**验证原行。** 先按 [REQ-0183](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) 在同一已发布视图解析来源、展开字段与粒度，校验完整授权分支后再交给现有执行器。普通 MySQL 使用现有受控明细适配，禁止新建直连或自拼 SQL 路径。KTX 分支若依赖技术计数，须在裁剪前逐行证明计数为 1。发生 [REQ-0299](lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) 的行折叠或无法证明时，REST 整页拒绝 `422 DETAIL_UNAVAILABLE`，不复制行补数，MCP 保留原披露行为。

**适用条件。** 首期至少验收 MySQL demo 的单表、无 Join、已发布且数据源确认非空唯一的单列整数主键。只在能保证键稳定、比较和传输无损时开启，首期限定有符号 32 位整型。以激活目录 `manifest_pk` 与同源物理表主键元数据相符为准，单靠字段名称、抽样或手填粒度不能开通。主键唯一并不能证明不可变。

**稳定性证据。** 另要求数据面部署时只读加载一份**稳定键声明**，由源负责人依据写入规则确认键不可更新、不可复用，部署方按连接、语义源、物理表、字段、发布版本、声明版本和到期时间登记，默认空集。仅用于收窄分页资格，不发权，不由请求方填写，不新增管理页。启动时校验，声明更新或撤回通过数据面重启生效并使旧游标失效，源端改变键规则须先撤回。每页核对当前发布代次、声明有效期和物理元数据，在转发与发送屏障复核版本及有效性。元数据核验限当前表，计入同一超时和资源预算。证据缺失、过期、主键可更新或不匹配时禁用分页。源方违背约定且未通报的写入无法由游标检测，不做完整性保证。

**字段与恢复。** 主键必须在投影内且可见、可过滤和排序。所有列、过滤与分段解析后均不能扩展到其他源或改变行粒度。声明缺失或非法不得使数据面启动失败。检查授权后再判断能力，缺少条件统一返回 `422 PAGINATION_UNSUPPORTED`，不得暗示隐藏字段。续页先验身份和请求绑定。已发布键定义或声明版本改变按 §2.3 返回 409，进程重启换钥返回 400。若绑定、期限与发布版本均有效，但当前物理元数据已无法证明稳定键资格，转发前返回 `422 PAGINATION_UNSUPPORTED`，零行、零游标，不启动明细查询。移除 `page` 后独立判断单次明细资格，复合粒度或无合格分页键不单独阻断真明细。复用 [REQ-0221](../backlog/entries/REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md) 的主键约束，不把提示当作权限或唯一性证明。

**行数与终止。** 令 C 为 API、身份、策略和执行层**可证明**的单次有效行上限的最小值，绝不抬高原护栏。单次 `limit` 为 1 至 API 上限的整数，默认 min(100,C)，实际最多 min(limit,C)。单次响应省略 `page`，触顶且不能证实已尽时保守标记 `truncated=true` 并提示缩小范围。分页 `size` 为必填正整数，上限 C−1，超限报 400 并提示可用上限，C 小于 2 时禁用分页。

每页只做一次有界数据查询，原谓词、分段、行策略与续页的“主键严格大于上一页最后交付键”取交集，按同一键升序取 size+1 行。预读行不交付，不作为游标位置。若返回 size+1 行且完整覆盖有序前缀，正常命中 LIMIT 不算异常截断。实际上游被截断、键缺失或乱序、无法确认是否耗尽时整页失败，禁止伪造末页。超字节或内存护栏不返回部分页。

- `rowCount` 只计本页实际交付行数。分页必有 `data.page={size,hasMore,nextCursor,consistency:"live"}`。有第 size+1 行时 `hasMore=truncated=true`，返回非空游标。否则二者为 false，`nextCursor=null`，包括空集和恰满末页。
- 每页重新读源。静态集合遍历必须按键无重无漏。并发新增、修改或删除时仅报告本次观察，较小键的新增行可能错过。每页 `meta.caveats` 提示无跨页快照，末页不代表历史全量。要求固定读视图的任务不在此合同内。

**游标与授权。** 使用成熟库的认证加密封装无状态不透明游标，数据面进程独立随机密钥，仅驻内存。绑定协议版本、实例代次、Agent 与 Token 身份、去除 cursor 后的完整规范请求（含 size、投影顺序、过滤及分段）、权限快照、策略代次、源映射和语义版本、键定义与声明版本、最后交付键、首发时间与绝对到期时间。对象键规范化，数组保持顺序，时间从首个游标签发起 15 分钟且不晚于声明到期时间，不续期。重启换钥后旧游标失效。明细游标仅通过 JSON 请求体和响应体传递，目录续查头例外见上文，禁止写 URL、日志、审计、指标和异常文本。响应禁缓存。

1. 每页重走 D1–D7，计入同一 Token 的并发、速率、时间、字节和内存预算。游标无授权效力。身份失效优先 401，协议或权限不足优先 403。在转发前及持久审计后、写出前再次检查撤权屏障与版本。
2. 校验游标和全部绑定，未通过不执行 KTX 或明细读取。过期、换钥、版本漂移或修改请求均不得自动从第一页继续。合法用户丢弃旧进度，重新发现目录并以首请求开始。权限收窄优先拒绝，权限扩大也不能沿旧游标读新范围。
3. 相同游标可在有效期内重试，每次重新裁决并审计，不保存结果或服务端进度。客户端只在本页成功处理后推进，只在同一遍历内重试同页时按稳定键防止重复接收。失效重开必须丢弃旧批全部临时结果及进度。每页单独记录请求 ID、模式、首／续页、行数和终态，禁止记录原始游标、键值及过滤值。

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
      with finalSendBarrier(identity, snap):
        return writeJson(res, 200, generatedOpenApi31Document)

    # Step 4–5: 拒绝与失败均按 §2.3 持久审计，不带数据或下一游标
    contract = parseStrictByRouteOr400(req)  # catalog 无查询体，query 见 §2.4
    tool = canonicalCapability(req.path)
    snap = currentPolicySnapshot
    decision = authorizeOr403(snap, identity, tool, contract) # 含字段、分段、行策略
    if tool == "data_catalog_list" and contract.source exists:
      requireSameSourceSchemaReadAndBudgetOrReject(decision, identity, snap, contract)
      decision.includePagingHintOnlyIfQueryAuthorizedAndEligible()
    if contract.page.cursor exists:
      position = verifyBoundCursorOrReject(contract, identity, decision, snap)
    else:
      position = FIRST
    args = planWithinGuardsOrReject(contract, decision, position) if isQuery(contract) else NONE
      # 校验粒度和键，保留原过滤及 forced_filters，分页追加严格下界并预读一行
    checkBarrierAndVersionsOrReject(identity, decision, snap)

    # Step 6–8: 所有路径有界，转发及写出前复核
    if tool == "data_catalog_list":
      result = serveFilteredCatalog(snap, identity, decision, contract)  # 列表重验续查头，定向只读获准定义
    else:
      result = sharedGovernedQuery(args, decision, snap, DATA_API_QUERY_TIMEOUT_MS,
          upstream.signal, lazyKtxSessionFor(identity.agentId, identity.tokenHash, "data_api"))
      # 与 MCP 同一执行选择，普通 MySQL 明细复用 published-plain-mysql-detail
      # 仅 KTX 分支使用 D6 会话，任何分支均不可绕过授权、容量与取消
    payload = validateAndBuildEnvelopeOrReject(result, decision, snap, contract, position)
      # D4、§2.4，分页校验顺序及完整性，剔除预读行后再生成游标
    auditBeforeReleaseOrFailClosed(identity, decision, snap, payload.safeSummary)
    with finalSendBarrier(identity, decision, snap):
      checkBarrierVersionsAndExpiryOrReject() # 拒绝时补记最终拒绝，不能把准备成功算成交
      return writeJson(res, 200, payload)
  catch failure:
    return auditedErrorWithoutRowsOrCursor(failure)  # 审计不可用则 503 DATA_API_UNAVAILABLE，不放行
  finally:
    lease.release()
```

## 4. Python / Java 接入策略（薄客户端优先）

- **标准契约**：数据面导出由运行时 schema 生成的 **OpenAPI 3.1**（`GET /api/v1/data/openapi.json`），请求体、响应体、`meta` 字段与 §2.3 错误码均为强类型定义。
- **Python 接入**：提供极薄的 `lucy-client` 示例／轻量包（基于 `httpx`，≤300 行），封装 Bearer Token、按 `Retry-After` 的有上限重试、超时、`meta` 校验与 `to_pandas()` / `to_dicts()` 转换。
- **Java 接入**：提供基于 OpenAPI Generator 生成的强类型 DTO 与标准 `java.net.http.HttpClient` 极薄封装（无重框架绑定，兼容 Spring Boot / 独立批处理任务）。
- **示例**：两端均演示显式逐页循环、核对 `hasMore` 与 `nextCursor`、限次退避、重开与同页重试去重。遍历中途收到 422 DETAIL_UNAVAILABLE 或 PAGINATION_UNSUPPORTED 时停止并丢弃旧批，核对粒度和稳定键后从头重开。另行合法单查只作局部核查，禁止拼接旧页或标记全量。单次截断不得展示为取全。
- **明确不做**：不维护带本地 SQL 解析、本地缓存状态机、自动分页拉取或复杂连接池的厚重多语言 SDK。

## 5. 分阶段演进与 0.40 → 0.46 → 0.50 衔接节奏

| 阶段 | 目标版本 | 核心范围 | 前置依赖 |
|---|---|---|---|
| **准备期（历史）** | `0.40` 期间 | 已预占 `REQ-0198` 入常青需求池并冻结架构引子草案；`0.40` 核心未收口前不占用五道闸研发带宽 | 无 |
| **Phase 1：受治理只读语义 API 基线（本 Spec）** | `0.46`（核心功能，2026-12-28 自 `0.45` 推迟） | §2–§4 全部范围与 §6 `SC-01`–`SC-16`（改期另行裁定） | [直接依赖与运行边界](#phase1-dependencies)，见本节 |
| **Phase 2：固化语义端点（另立 Spec）** | `0.50`（P2-0） | 复用 `0.45 P1-1` 的 `CertifiedQueryContract`，把已过 Canary 验证的查询固化为带版本号的 `/api/v1/data/endpoints/:id/run`；若引入 WebUI 管理入口，须补交互合同并取得导航 IA 独立确认 | Phase 1 收口 + `CertifiedQueryContract` 与 Canary 门禁就绪 |

<a id="phase1-dependencies"></a>
### Phase 1 直接依赖与运行边界

2026-12-30 委托人批准用下表替代“0.40 五道闸全部完成”的整体前置。仅调整本条依赖，对 [0171](lucy-20261202-control-data-plane-decoupling-spec.md)、[0143](lucy-20261201-authorization-write-liveness-spec.md) 等原合同的阶段、失败与复验义务无影响。任一历史问题影响下列路径时仍阻断对应阶段。

| 检查点 | 必须取得的证据 | 不满足时 |
|---|---|---|
| 开工前 | 架构与权限负责人在同一受支持配置上核对实际进程隔离、Role 索引求值、SQLite WAL 权威读写、UDS 连续代次与保护确认、MCP 撤权发送屏障。记录配置、版本、可复用跑次及缺口。核准资源，另获 S3 | 仅查到代码、端口或局部 S5 不算满足。无证据保留待核，未授权不执行补测 |
| 集成前 | 绑定拟支持配置，核对 CDP-01／04／07／08 覆盖的隔离、增补、收窄、重启、恢复和宽角色写入。对照同窗合法 MCP、失败与恢复。核实目录续查、实际行上限与预读、过滤排序、字段暴露及审计通道 | 缺直接证据或出现越权、合法调用中断、回退复活，停止集成。不得用不同运行模式的样本拼接通过 |
| 功能收口与放行 | 同一候选覆盖 §6 全部子项、A01–08、F6、签发前台、双语言、原 MCP 和关联 MIP。SC-06 的 2C/2Gi 与父合同 2C/4Gi 分列。版本组合验证另记 | F6 暂时待证，可完成文档复审。正式执行时缺样本记 BLOCKED，已核准任务无一按期成功记 FAIL。均不得收口或放行 |

**部署边界。** Phase 1 仅支持部署方显式启用独立数据面和 WAL 权威读写（split＋WAL）。普通升级不切换默认模式，不自动迁移保留卷。未启用时不开放 REST 数据入口，不提供可成功开通的 REST 签发路径，原 MCP 签发和问数继续可用。已启用但权威状态或保护未确认时，按原权限与恢复合同拒绝受影响的访问，禁止切回旧权威或绕过屏障。控制面故障但数据面已就绪时，仍须满足 SC-07。恢复后重查当前授权，撤权不复活。§2、§4 和 §6 的 REST 成交以该部署条件成立为前提。

**升级与退回。** 先核对新卷初始化或保留卷的显式迁移记录、备份、权限代次及激活回执。已有 WAL 不因关闭 REST 而回退到旧配置。停用时停止受理 REST、清理在途与游标，保留协议归属、审计及原 MCP 合法路径，REST 专用凭据不得转成 MCP。默认迁移 Wave 4a 另议，171-F 旧保护不退场。切源若发生，须依原合同完整重验 0171 SC-04 和回退故障，不以本条通过替代。

### 5.1 Phase 2 立 Spec 前必须裁定的约束

以下为本 Spec 对 Phase 2 的输入约束，不构成 Phase 2 合同：

1. **门禁强制**：固化端点发布必须绑定通过的 Canary 验证或治理员签字的 `CertifiedQueryContract`，不提供跳过门禁的发布选项。
2. **语义发布漂移**：每个端点版本钉住 `semanticReleaseDigest` 与 `sourceMapVersion`。依赖的语义发布变化后，端点默认进入「待重新认证」状态并 fail-closed（建议 `409 ENDPOINT_STALE`），重新过门禁后恢复；是否允许治理方显式选择「自动跟随」由 Phase 2 Spec 裁定。
3. **权限仍实时求值**：固化的是查询契约，不是权限；每次调用仍按当时生效的 ACL、字段暴露门禁与 Row Policy 裁决。

## 6. 验收标准

| ID | 必做验收 |
|---|---|
| SC-01 | 已开通 `data_api` 的 Token 调用 `GET /api/v1/data/catalog` 与 `POST /api/v1/data/query`，与同一 Token 经 MCP `lucy_catalog`／`lucy_query` 在同一目录或指标查询规范形入参（含 `segments`）下的结果等价：列集合、列顺序、行集合与排序一致；覆盖施加 Row Policy、字段暴露门禁隐藏字段、跨 Role 不可见源与语义分段（`segments`）四类场景。仅目录权可浏览但定向字段请求 403，仅新鲜度同样拒绝。合法目录和定义权限返回授权字段，无查询权时省略分页提示，三项齐备并符合 §2.4 可见提示且首／续页成功 |
| SC-02 | 协议开通的约束与合法路径：存量未声明 `protocols` 的 Token 调用 Data API 返回 `403 PROTOCOL_FORBIDDEN`（提示须说明需签发声明 `data_api` 的新 Token），同一 Token 的 MCP 调用不受影响；治理方在 WebUI `/admin/tokens/new`（及 `/admin/agents/:userId/tokens/new`）勾选「语义数据 API」签发后调用成交，`/admin/tokens` 列表、`/admin/agents/:userId` tokens Tab（含协议中性「最近访问」文案）与成功页展示对应协议标签／样例，且仅 `data_api` 的 Token 调用 `/mcp` 被拒；默认不勾选时行为与现状一致；管理 API 等价签发同样成交；不存在修改已签发 Token `protocols` 的接口或 WebUI 控件；吊销后在途与新请求返回 `401`／`403`；对该 Token 执行续期、经 WebUI 编辑并保存所属 Agent 后，`protocols` 与列表标签保持不变 |
| SC-03 | 传入 SQL 类字段、未声明字段、非规范形别名（如 `orderBy`）、`measures` 对象 `{ expr, name }`、裸字符串 `filters`、指标缺少非空 `measures`、明细携带 `measures`、分页混用 `limit`／自定排序、写语句或越权连接／源的请求，一律 fail-closed 拒绝（schema 阶段 `400 INVALID_QUERY_CONTRACT`，策略阶段 `403`）；KTX 与明细数据读取调用计数均为 0，审计记 `outcome = 'denied'` |
| SC-04 | `/query` 成功响应包含完整查询 `meta` 字段（`requestId`、`policyVersion`、`permissionSnapshotHash`、`sourceMapVersion`、`semanticVersion`、`rowPolicyApplied`、`rowPolicyRefs`、`freshness`、`caveats`、`executionMs`），`/catalog` 成功响应包含 D4 规定的目录 `data` 与 `meta` 字段，`/openapi.json` 直接输出标准 OpenAPI 3.1 顶层文档而不套 `meta` 信封；任何响应不含数据库凭据、KTX 内部报错原文、未授权表名或 `forced_filters` 取值；单次查询达到有效行上限且无法证明耗尽时 `truncated=true` 且 `caveats` 给出缩小范围提示 |
| SC-05 | Token 吊销、Role 权限收窄或 Row Policy 收紧时，`authorization-barrier` 对 MCP 与 Data API 同步生效：Data API 在途受影响请求在写出前返回 `403 AUTHORIZATION_REVOKED`，与 REQ-0171 撤权保护语义一致 |
| SC-06 | 在隔离 Docker `2C/2Gi` 与完整 `target-3m` 数据夹具档下，对 `/api/v1/data/query` 注入超配额高频并发流量（含指标、明细首／续页、伪造他人 Token 前缀的请求）持续 `≥10 min`，同期按 REQ-0171 SC-01 口径运行 MCP 负载（`≥10` 条并发 SSE 会话、每 `2s` 新 `initialize` 与业务问数）：MCP 侧 `0` 次非预期 502/503、`0` 次非预期 SSE 断连、`0` 次 `>30s` 超时；API 侧按预期返回 `429` 且带 `Retry-After`；伪造前缀不消耗被冒用 Token 的额度；同时记录 KTX 队列深度、源库连接占用与 MCP 审计写入延迟，KTX 队列深度和审计写入 P95 相对无 API 负载基线按 Q4 判定，源库连接占用单列观察 |
| SC-07 | 先按 §5 验证未启用、显式启用、恢复与停用，核对 REST 入口和签发边界、撤权不复活及合法纯 MCP。启用后，控制面（`:5174`）重启或高压期间，已就绪数据面的 `/api/v1/data/*` 合法查询继续成交，复用 REQ-0171 控制面/数据面故障隔离能力；期间签发或吊销 Token 的管理写返回可重试错误 |
| SC-08 | `GET /api/v1/data/openapi.json` 通过 OpenAPI 3.1 校验，且与实际响应的漂移测试通过；在隔离 Docker 中用最小 Python 与 Java 客户端完成鉴权、指标与单次明细查询、分页循环、`meta` 断言、`429` 按 `Retry-After` 退避与 §2.3 错误码处理验证；客户端断连后上游查询被取消；跨域请求不返回 CORS 允许头 |
| SC-09 | Data API 鉴权后的成功与拒绝调用写入 `access_log`（含 `channel = 'data_api'`、`endpoint_id = 'data-api-http'`、`policy_version`、`permission_snapshot_hash`、`decision_reason`），鉴权失败写入 `auth_failure_log`（含 `channel = 'data_api'`）；存量历史行保持 `channel IS NULL` 不改写且在既有审计查询与导出中按 `COALESCE` 正确归类并支持按通道过滤复盘；`inferred_turns` 重建与 MCP-only 调用监控默认视图排除 `channel = 'data_api'`；鉴权前粗限流 `429` 按 1 分钟时间窗刷出 `[lucy-data-api-throttle]` 结构化日志并在数据面指标端点可取证 |
| SC-10 | 同身份对照 MCP 与独立 SQL。复放 [REQ-0267](../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md) 的重复物理行反例，两列与五列查询均为 12 行而非 11 行，逐列核验 NULL、类型和重数。两笔订单投影到相同地区仍返回两行，列序、行重数与行策略一致。依赖粒度的执行路径无可信粒度报 422，隐藏列拒绝，复合可信粒度单次可读。拒绝隐式无度量、空数组、混源及非法模式，KTX 折叠拒绝、原指标和纯 MCP 披露继续可用。 |
| SC-11 | 静态授权集合以 size=3 覆盖 0、1、3、4、6、7 行及稀疏键，再以 200 行一页遍历 10,500 行。逐页核对 §2.4，整链与独立 SQL 逐键比对，预读行不得跳过。重复同一续页请求结果行相同。无稳定键、复合键、目录与物理键不符、键可更新、声明缺失／非法／到期／撤回，首请求分页均报 422，具备可信粒度时去掉 page 单查成功。声明撤回重启后旧游标报 400，重新确认并部署后新首请求成功。另须完成 A04 的 F6 代表性任务，不能仅凭合成表收口。 |
| SC-12 | 覆盖改游标、换 Agent／同 Agent 换 Token、改过滤／分段／列序／size、过期、重启、策略或语义漂移。权限扩大使目录与明细旧游标均报 409 CURSOR_STALE，真正撤权优先 401／403，跨角色拼权拒绝，合法多角色完整分支行域合成逐页与 MCP 一致。按 §2.3 判码，转发前失败零 KTX、零明细数据读取。翻页间撤权和在途撤权分别验证 401／403 与 SC-05，所有失败零行零游标。仍获权者重新开页成功。 |
| SC-13 | 动态夹具在两页间增删改，验证严格下界、逐页策略、live 披露与无快照声明。测试 size=1、C−1、C、超字节、上游短截断、非递增键、断连取消、审计写失败与限流重试。不得假终止或返回残页，所有路径释放额度，压力场景满足 SC-06。另按 A05 和 F4 的页间失配变体，Python、Java 分别验证续页 422 PAGINATION_UNSUPPORTED，零行、零游标、零明细执行，丢弃旧批，单查只能局部核对。恢复资格后重开首查，独立逐键对账，交付中旧批贡献为零。 |
| SC-14 | Python 与 Java 按生成契约跑 SC-10／11 和过期重开，检查 OpenAPI 分支、DTO、异常与可重试行为。逐页对账 D7，日志、审计、错误均无游标和行值。并行回归纯 MCP 指标、真明细和既有取全入口，工具列表及权限不变。 |
| SC-15 | LUS-003 · 01–04。按 A01、A02，两种语言从业务题、地址和凭据出发，经公开于该凭据的 OpenAPI、目录续查和定向定义独立构造首查。目标在首批以外，存在跨连接同名源，禁止写死标识或借 MCP 预取。按同一授权范围与静态批次核对含过滤和分段的分项、单位、日期与总额。同名度量按成功日和下单日区分，关键口径漂移时暂缓并重新核准。误选来源、猜字段、跨权泄露、伪末批或只能靠人工提示即失败。 |
| SC-16 | LUS-003 · 05–08。按 A03–A08，示例作业在单次截断、分页中断、凭据失效或外部完整性证据缺失时不得交付完整日报或全量对账。缺批与已确认零分别验证。换证或过期后显式从头重开，临时结果不拼接。按静态基准逐键复核，补齐后能交付一次正确结果，纯 MCP 仍可问。 |

**消费边界。** SC-16 验收随附的示例调用流程。对需要完整日的任务，调用方另行提供可信、与本次获准数据集及版本、批次、日期和区域匹配的完整性证明。无法绑定、存在冲突或必要信息未知时，示例只显示可核对分项及上次完整日期，暂缓发报。无上一完整日则明确暂无结果。HTTP 成功、零行、`meta.freshness`、无警告、游标结束均不能单独证明业务完整。示例在本地模拟提交，不实际发送报表。Lucy 不签发批次证明，不提供调度、历史快照或跨系统恰好一次交付保证。

**示例作业的额外输入。** 首次发现与只读查询只需业务题、地址与凭据。进入日报交付判断时，作业方另从获准上游的可信发布记录取得只读凭证，不接受查询者自报或从本次查询结果倒推。该凭证不进入 Lucy 请求。只对已封存不可变且同权限范围的批次演示交付。

- 凭证含来源负责人、有效期、连接与语义源、度量键、语义和源映射版本、业务日、区域、单位、筛选与分段、不可复用批次号、收款和退款批次状态、独立渠道控制合计。作业按已批准口径限定批次、日期与区域，并投影这三项及渠道。逐行核对维度、金额和日期，核对唯一渠道全集及分项合计，按精确金额计算净额。缺行、重复、串渠道或分项不符即暂缓。
- 通过既有受信渠道核验签发方、有效期、可见范围及未撤销状态，比较上述请求、D4 版本与响应行。收款完整且退款完整或上游明确证明退款为零，且其他核对全通过，方可模拟交付。缺证明、过期、冒用、未知或版本漂移一律暂缓。不得将无明细权限等同于缺批，亦不得越权读控制数。示例校验不要求全体查询者持有外部凭证。

## 7. 委托人裁定

| # | 议题 | 正式裁定（均已关闭） |
|---|---|---|
| Q1 | 协议开通方式与是否需要 WebUI | **已裁定（2026-12-08，同日修订）**：签发时设定、签发后不可修改；治理方主路径为 WebUI 签发页选择接入协议 + 凭据列表只读标签；管理 API 等价；不做签发后编辑 |
| Q2 | 是否同时提供纯 MCP 配置工具开通（经 REQ-0161 转发） | **已裁定（2026-12-25）**：不提供；避免扩大 MCP 配置写面 |
| Q3 | Phase 1 是否纳入 `lucy_read_source`／`lucy_freshness` 的只读端点 | **已裁定（2026-12-25）**：不纳入；字段语义仅由 §2.4 的定向 catalog 在额外校验定义读权后返回，新鲜度在 `meta.freshness` 中返回 |
| Q4 | `LUCY_DATA_API_MAX_CONCURRENCY`、按 Token 限流速率与 `LUCY_DATA_API_MAX_ROWS` 默认值 | **已冻结初始基线（2026-12-25）**：`LUCY_DATA_API_MAX_CONCURRENCY = 4`（不超过 KTX 默认查询并发上限的一半）、鉴权后按 Token 限流 `60 req/min`（突发 `15`）、鉴权前粗限流全局 `240 req/min` / 单来源 IP `120 req/min`、`LUCY_DATA_API_MAX_ROWS = 5000`、`LUCY_DATA_API_QUERY_TIMEOUT_MS = 15000`；SC-06 退化阈值冻结为 KTX 队列深度与 MCP 审计写入 P95 延迟相对无 API 负载基线退化 ≤ 20%（S3 隔离 Docker `target-3m` 压测校准） |
| Q5 | Phase 1 的查询范围 | 2026-12-29 委托人确认同时纳入无度量明细查询与受控游标分页。§2.4 为本轮技术设计，超出此范围的快照取全另议。 |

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
