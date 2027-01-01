# 受治理语义指标 API 功能合同

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec／v1.8 |
| 撰写日期 | 2026-12-06，2027-01-01 修订（v1.8 验收口径校准） |
| 稳定 ID | REQ-0198 · [需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md) |
| 目标版本 | v0.46.0（P1，0.46.0 核心功能阻断项） |
| 阶段 | S5 |
| 状态 | S5｜v1.8 功能合同已收口（UAT PASS，浏览器验证已完成；≠ 可上线；完整 target-3m／UAT-MIP／系统级演练归 Release Gate） |
| 收口范围 | Phase 1 指标接入最小充分功能出口（SC-01–09、SC-12 目录、SC-15/16 服务端核心与 Python 真连、E1–E36 前台） |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。2027-01-01 委托人授权 v1.7 修订及增量终审（S2），同日批准推进 REQ-0198 至 S3 开发阶段，并批准按最新治理规范（`scale-baseline.md#new-contracts`、`spec-and-ledger-governance.md#acceptance-scope`）将本条验收口径校准为 v1.8 最小充分功能出口（仅限本项指标接入合同；REQ-0385、REQ-0386 保持 S1 未授权；不含发布或交付授权）。 |
| 夹具档／复用 | 普通功能最低 `2C/4Gi`、lean，自建最小业务样本（含真实 MySQL `DECIMAL(18,2)` 表与语义资产发布）；完整 `target-3m` 混压与整套 `UAT-MIP` 迁出至版本候选 Release Gate。 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1、§3 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 设计章节 | [表格](../../webui/docs/design-system/11-components-data-grid.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 配对计划 | [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) · [拆分与迁移](../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [LUS-003](../stories/LUS-003-programmatic-data-consumption.md) |
| 验收 | [UAT-SUITE-REST-SEMANTIC-API](../qa/uat/suites/rest-semantic-api/suite.md) · [判据](../qa/uat/suites/rest-semantic-api/cases.md) · [夹具](../qa/uat/suites/rest-semantic-api/fixtures.md) |
| 评审依据 | [v1.6 独立终审](../reviews/2027-01-01-req0198-v1.6-independent-final-review.md) · [v1.7 增量独立终审](../reviews/2027-01-01-req0198-v1.7-incremental-final-review.md) · [S3 开工前核对](../reviews/2027-01-01-req0198-s3-readiness-check.md) · 2027-01-01 开发授权 |

## 修订记录

- `v1.8`（2027-01-01）委托人批准按最新仓库治理规范（2026-12-31 `scale-baseline.md#new-contracts`、2027-01-01 `spec-and-ledger-governance.md#acceptance-scope` 与 `MIP 分级验收`）校准本条 UAT 验收范围，功能代码契约不变：① 普通功能与并发限流隔离统一在 `2C/4Gi` `lean`（含真实 MySQL `DECIMAL(18,2)` 业务表与语义发布）全真验证，不再继承已淘汰的 `2C/2Gi` 或与 WAL 冲突的 `target-3m` 混压；② `mcp-proxy.ts` 仅新增隔离 `/api/v1/data/*` 分支且不改 `/mcp` 热路径，按分级规则采用 `mip local`（同栈记录有/无 REST 时的真实 MCP 耗时、拒绝与恢复对照）；③ `SC-06` 完整 `target-3m` 10 分钟混压、整套 `UAT-MIP`、`A08.4` 控制面 CPU 压测、备份恢复／旧格式接管演练移交版本候选 Release Gate；④ 客户端业务对账矩阵保留在客户端示例单测，服务端功能出口以真实 MySQL 精确十进制、OpenAPI 3.1 与 Python 真连实测为准，Java 客户端保留仓库交付源码（真连归可选／CI）。

- `v1.7`（2027-01-01）按 v1.6 终审修订签发恢复、目录退避、发布冲突取证和精确金额。补齐题面、运维补偿及控制面高压。保留首批指标边界。

- `v1.6`（2026-12-31）[委托人批准拆分](../backlog/README.md#req0198-split)。原 Q5 整包交付调整为三项。仅签发、目录、指标及日报判断示例留在本条，另见[单次明细](lucy-20261231-rest-semantic-detail-spec.md)、[受控分页](lucy-20261231-rest-semantic-paging-spec.md)。下列为历史版本，旧版确权不覆盖现稿。

- `v1.5`（2026-12-31）依据[开工评审](../reviews/2026-12-31-req0198-dev-readiness-review.md)及[最终综合评审](../reviews/2026-12-31-req0198-v1.4-consolidated-review.md)修订。保留 B0、Q1–Q5、SC-01–16 和 A01–08。下述新增设计及估算供复审，旧评审不覆盖本稿。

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

任务：让维护者只凭业务问题、地址与已开通凭据，独立核对已发布指标，知道哪天能引用。

取舍：先让一个日报作业独立可用。保留协议隔离、治理与双端接入，不要求用户开通任何明细权限、声明稳定键或提供多页业务样本。

可验证结果：同口径分项与独立基准一致，错口径或缺批能停，恢复后只提交一次模拟结果。

**架构适用范围。** 按框架 v1.0，MCP v0.10-draft 仅引用已裁定的 [ADJ-004／005](../governance/arch-decisions.md)。REST 目录、字段发现与查询分别映射 `data_catalog_list`、`data_schema_get` 与 `data_query_run`，沿用注册表权限引用和兼容别名，不新增 MCP 工具，不调用或授权 `data_detail_fetch`。按权限总纲 v1.0，每次指标请求和目录续查使用原身份完整授权分支，不能跨角色拼权。治理面 v1.1 继承签发、发布、撤权和审计合同，协议开通不授予数据范围。WebUI 在已有四个路由补充部署状态与交付恢复（E1–E36），不改导航。

## 1. 背景与定位边界

### 1.1 问题陈述

已有[双端实测](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)证明 MCP 能取数。拟减少脚本的会话管理和口径误选，实际改善待同任务对照。

本轮希望维护者能将同一获准口径接入已有定时作业，从分项判断日报是否可信。比较首次独立接入、求助和配置步骤、错误交付与恢复步骤。同一指标任务需对照 MCP 记录首次独立接入的耗时和求助次数。用户频率与实际收益尚待取证。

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

[LUS-003](../stories/LUS-003-programmatic-data-consumption.md) 步骤 01–04、07 的通用恢复和 08 的可信判断。目录续查仅为找到首批之外的授权定义。指标结果只有一次有界响应。两端必须可独立接入，纯 MCP 继续可用。

## 闭口层级

- 层级：功能合同
- 本条承诺：维护者希望把已核准的华东净收款直接接进 Python 日报和 Java 作业，避免手抄字段、重写口径和管理 MCP 会话。两端各自找到首批外的正确来源并核准日期、单位与渠道，缺批暂缓、真零可辨。仍需猜键或管理员代查即退回。
- 本条出口：SC-01–09、SC-12 的目录部分、SC-15 和 SC-16 的服务端核心契约与 Python 真连，含协议签发前台 E1–E36（真实前台 `1920×1080`）、三端点真实 MySQL 精确十进制与独立 SQL 对照、目录分页与游标失效、并发限流隔离、D7 审计分通道与 `mip local` 同栈 MCP 计时对照。
- 不在本条出口：无度量明细（REQ-0385）、明细分页（REQ-0386）、实际发报与跨源联邦；系统级 `target-3m` 10 分钟混压、整套 `UAT-MIP`、`REQ-0171` 控制面 CPU 压测、整版备份恢复演练、客户端外部控制账演示矩阵及 Java 运行时真连均归 Release Gate／可选扩展，不阻断本条功能合同收口。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；验收编号指向本文 §6 下列适用 SC。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 需管理会话才能复用语义指标 | 可经目录独立核对日报，MCP 保持，报告面不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、06、08、15、16，记录首次成功、求助及误发 | — |
| P2 治理方 | **语义口径面**：已对齐的语义层与可信查询仅能被 MCP 消费；**权限授权面**：无需为外部程序维护独立网关，但也无法向非 MCP 系统安全授出同一 Role／Row Policy | **语义口径面**：同一份语义层同时服务 MCP 与 Data API；**权限授权面**：复用既有 Role、ACL、Row Policy 与 Token 生命周期，无需学习第二套权限模型；仅新增签发时选择接入协议（WebUI 为主路径，管理 API 等价）；凭据列表与签发成功页只读展示协议；签发后不可改协议，每次重新裁决（SC-02、05、12） | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`、`SC-02`、`SC-03`、`SC-05`、`SC-09` | — |
| P3 运维方 | 原仅有 MCP 入口 | 启用 REST 须确认 split＋WAL、保护和恢复，审计可分协议 | P3·交付运维面 ↓／P3·运行观察面 ↑ | SC-06、07、09 | 默认不启用。停用保留合法 MCP、协议与撤权，恢复后复核代次（SC-07） |
| P4 管理层 | 难以证明业务系统与 AI Agent 使用的是同一套签字口径，也无法统一审计第三方取数 | AI 问数与第三方 Python／Java 系统同源消费唯一语义契约，审计可按通道统一追溯，以独立批次凭证判断完整日（SC-16） | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-01`、`SC-04`、`SC-09`、`SC-15`、`SC-16`。可追溯口径漂移与拒绝原因，发报责任仍在业务方，未证明业务收益 | — |

按最差子面汇总，P1 ＝、P2 ↑、P3 ↓、P4 ＝。P3 交付运维下降，触发产品级复核。按现有设计不违反主路径可用性原则。普通升级不切换权威，部署方可不启用，启用后可单独停用 REST。两种实况均保留合法 MCP、协议归属与撤销状态，运维可先恢复保护再启用。若实际停用要求回退权威、复活凭据或中断合法 MCP，SC-07 直接退回，不能用 P2 收益抵销。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。`/mcp` 协议路径、端口、Token 用法与既有工具语义保持兼容；存量 Token 的 `protocols` 缺省视为 `["mcp"]`；Data API 挂载于独立路径前缀 `/api/v1/data/*` 并受独立并发与两层限流隔离；已签发 Token 的 `protocols` 不可修改，存量 MCP Token 不会被改成可调 REST；WebUI 与其他配置写路径（含续期）不得丢失 `protocols` 字段（SC-02）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。`403 PROTOCOL_FORBIDDEN` 的逃生路径是先核对 §5 部署就绪，再由治理方在 WebUI 签发页勾选「语义数据 API」签发新 Token（或经管理 API 等价签发）（SC-02），错误提示须说明这一点；`429` 返回 `Retry-After` 头；单页截断提示缩小范围，目录按 §2.4 续读或重开；权限拒绝返回结构化错误码。未启用时保留合法 MCP，REST 专用调用方须等待恢复或另行获准签发，不自动切换协议。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-03`/`SC-05`/`SC-06` 验协议未开通拒绝、原生 SQL 与非法字段拒绝、撤权即时拦截与过载触发 `429`；`SC-01`/`SC-02`/`SC-06`/`SC-08` 验开通后合法 Python／Java 查询成交且同期 MCP 主路径满足 SC-06。 |
| 4 | 如何避免把凭据缺席误作通过？ | 独立准备获准身份与 F1、F2。缺前提留证，不把无法执行记为成功。 |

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
    Policy --> Ledger[("安全账本<br/>接收 · 准入 · 准备 · 交付")]
  end

  subgraph ControlPlane["lucy-control-plane（唯一控制面写者 :5174）"]
    AdminApi["WebUI / 管理 API<br/>Role · Token（含 protocols）· 语义发布"]
    Store[("SQLite WAL 权威存储<br/>roles / agents / tokens / guards")]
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

控制面负责签发并同步。7879 的 REST 与 MCP 共用 Policy Runtime，目录限定授权视图，指标由数据面代持 KTX 会话。Hive 旁路不在本期。

### 2.1 关键架构决策（D1–D7）

| 编号 | 裁决 | 说明与边界 |
|---|---|---|
| **D1 复用 7879 数据面进程，独立前缀、两层限流与容量封顶** | Data API 挂载在独立数据面进程（`:7879`）的 `/api/v1/data/*` 前缀下，**不落入控制面 `:5174`**，控制面重载或故障时不中断第三方取数。隔离分三层：① **鉴权前粗限流**：全局与按来源 IP 的令牌桶，只做廉价拒绝，不按客户端声称的 Token 前缀分桶；来源 IP 默认取 TCP 对端地址，仅当配置了可信反向代理（如 `LUCY_TRUSTED_PROXY_CIDRS`）时才采信 `X-Forwarded-For`；② **鉴权后按 Token 分桶限流**；③ **独立并发信号量**（`LUCY_DATA_API_MAX_CONCURRENCY`），默认值不超过 KTX 查询并发容量的一半，初值见 §7 Q4。 | 禁止将 Data API 挂到 `:7878`（KTX）；禁止共享无隔离的全局请求队列；禁止在鉴权前按客户端提供的身份片段分配额度。代理内并发池不能单独证明隔离，SC-06 须同时观测 KTX 队列深度、源库连接占用与审计写入延迟。 |
| **D2 权限代数同源，协议开通挂在 Token 上并显式可控** | 复用既有 `Role`、`Agent`、`Token`、`RolePolicyIndex`、字段暴露门禁与 `forced_filters`。按 §2.5 在 WAL 权威 Token 记录上新增 `protocols` 属性，取值 `["mcp"]`／`["data_api"]`／`["mcp","data_api"]`；仅旧行和签发省略时缺省视为 `["mcp"]`，**不得静默为存量 Token 扩大 REST 暴露面**。不挂在 Role 上：Role 描述数据权限，`protocols` 描述凭据可走的协议；也不沿用「通道」一词，因为 Role 级 Wiki／Skill「通道」已占用该名。**开通路径（委托人 2026-12-08 裁定，同日修订）**：`protocols` 只在签发时设定、签发后不可修改。**治理方主路径**为既有 WebUI：在 `/admin/tokens/new` 与 `/admin/agents/:userId/tokens/new` 签发表单增加「接入协议」多选（选项：`MCP`、`语义数据 API`；至少选一项；默认仅 `MCP`，与现状一致），并写明「签发后不可修改；变更须签发新 Token 并吊销旧 Token」。`/admin/tokens` 凭据表增加只读协议列／标签并改称「最近访问」；`/admin/agents/:userId`（tokens Tab）同步展示同一只读协议标签，并将行内既有「最近 MCP 访问」硬编码文案改为协议中性表述（「最近访问」），避免对仅 `data_api` Token 产生误导。签发成功页：含 `mcp` 且地址可用时保留既有客户端配置片段，部分交付见 §2.5；含 `data_api` 时另展示 Data API 调用样例（含 OpenAPI 地址）；仅 `data_api` 时不以 MCP 片段冒充可用。**等价路径**：管理 API `POST /api/admin/agents/{userId}/tokens` 新增可选 `protocols`，REST 或双协议须先按 §2.5 取得操作号（仓库保留命令样例）。关闭用既有吊销。建议为外部程序单独建 Agent（如 `etl-bot`）并绑定专用 Role。申请与审批在 Lucy 之外进行，本 Spec 不新增申请流程。不改主导航与页内分页 Tab（无需导航 IA 独立确认）。 | 未声明 `data_api` 的 Token 调用 `/api/v1/data/*` 一律 fail-closed 返回 `403 PROTOCOL_FORBIDDEN`；对称地，`protocols` 不含 `mcp` 的 Token 访问 `/mcp` 也按 MCP 既有鉴权失败形状拒绝。缺省 `["mcp"]` 保证存量 Token 与 WebUI 默认签发行为不变。不新增修改 Token 属性的接口，WebUI 不提供编辑协议控件。续期与其他配置写路径在重写 Token 条目时必须保留 `protocols`，不得静默丢失。 |
| **D3 Phase 1 端点与请求契约** | `GET /api/v1/data/catalog` 只返回当前可见目录。`POST /api/v1/data/query` 的指标采用 §2.4 的严格输入。`GET /api/v1/data/openapi.json` 返回 OpenAPI 3.1。三者均要求开通 `data_api` 的有效 Bearer。 | 未声明字段、SQL、临时度量、裸字符串过滤条件及模式冲突在访问 KTX 前拒绝。Q3 排除额外只读端点。 |
| **D4 分端点响应与可信证明 `meta`** | REST 信封字段名为 `meta`，不使用 MCP 结果里的 `_meta` 写法；按端点区分响应形状：① `POST /api/v1/data/query`：`{ data: { columns, rows, rowCount, truncated }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, semanticVersion, rowPolicyApplied, rowPolicyRefs, freshness, caveats, executionMs } }`（`rowPolicyApplied` 为布尔值，`rowPolicyRefs` 只列策略引用 ID；单次截断提示缩小范围）；② `GET /api/v1/data/catalog`：`{ data: { connections, sources, nextCatalogCursor?, catalogCursorTtlMs? }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, semanticVersion, caveats, executionMs } }`；③ `GET /api/v1/data/openapi.json`：直接返回标准 OpenAPI 3.1 顶层 JSON 文档（`openapi` / `info` / `paths` / `components`），**显式豁免 `{ data, meta }` 信封**以保证通过 OpenAPI 3.1 校验。 | 严禁在任何响应中泄露数据库凭据、KTX 内部报错原文、未授权表名，或 `forced_filters` 的过滤取值。 |
| **D5 撤销发送屏障** | 复用 REQ-0171 与 `07-mcp-auth-proxy-spec.md` §4.5 的 `authorization-barrier`：准入时读取 `policyRev`，向上游转发前与写出 HTTP 响应前复核；若 Token 被吊销或 Role 权限被收窄，返回 `403 AUTHORIZATION_REVOKED`。Phase 1 响应为整包 JSON，按 §2.6 在执行提交与最终写出两处复核，**不做流式输出**。 | 严禁为 Data API 引入绕过 `authorization-barrier` 的旁路缓存。 |
| **D6 上游会话复用代理代持机制** | 复用 `07-mcp-auth-proxy-spec.md` §4.3 的代理代持上游会话，不另建会话池。Data API 请求无下游会话 ID，落到该 Token 的 Data API 默认会话，缓存键为 `(Agent id, Token hash, data_api)`，不跨主体共享；会话数随 Token 数增长，须设上限与空闲 TTL。客户端断开连接时取消在途的上游查询。 | 禁止将上游 KTX 的 `Mcp-Session-Id` 暴露给 REST 客户端。 |
| **D7 审计按通道归因与 MCP 监控隔离** | §2.6 安全账本另行持久化。鉴权后成功、错误与拒绝调用写入 `access_log`，做纯 additive 迁移新增 `channel` 列（MCP 记 `mcp`，Data API 记 `data_api`）并登记 `endpoint_id = 'data-api-http'`；既有 `policy_version`、`permission_snapshot_hash`、`decision_reason` 列直接复用。**遵循历史行不可重解释原则（`audit.ts` Spec §4.6），禁止全表 `UPDATE` 回填存量行**：历史行 `channel` 保持 `NULL`，审计查询与导出在读路径按 `COALESCE(channel, CASE WHEN endpoint_id IS NULL OR endpoint_id = 'mcp-http' THEN 'mcp' ELSE endpoint_id END)` 归类。鉴权失败（401）写入既有 `auth_failure_log`（同样纯 additive 新增 `channel` 列，历史行 `NULL` 读路径缺省视为 `mcp`）。**MCP 视图隔离**：`inferred_turns` 重建（`rebuildInferredTurnsUnlocked`）与 MCP-only 调用监控（`readCallMonitorSnapshot` / `readR1AuditObservability` 默认视图）必须排除 `channel = 'data_api'`，防止无状态脚本查询污染问询台账与 MCP SLO。**鉴权前粗限流汇总落点**：鉴权前粗限流 `429` 不逐条写 SQLite，按 1 分钟时间窗在数据面进程内汇总，周期刷出结构化诊断日志（`[lucy-data-api-throttle]`，含窗口起止、拒绝数与来源 IP 桶数）并在数据面只读指标端点暴露累计计数。 | 审计写入与 MCP 共用 SQLite 写者；鉴权后拒绝也会产生写入，不能用成功配额推导写入上限，SC-06 按 Q4 验证 MCP 审计写入延迟。 |

### 2.2 HTTP 通用合同

- **重试**。只有 `429` 和 `503 DATA_API_UNAVAILABLE` 带 `Retry-After`（向上取整秒，最少 1 秒）及等值 `retryAfterMs`。两端同请求最多追加 2 次，逐次限流、授权和审计。按 §2.4 计算剩余时间，等待将达到或超过作业或游标期限即停。动态结果可变。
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
| 429 | `DATA_API_RATE_LIMITED` | 鉴权前粗限流、按 Token 限流、预算耗尽或并发池已满 | 鉴权前：汇总计数；鉴权后：`access_log` |
| 503 | `DATA_API_UNAVAILABLE` | 数据面未就绪、审计不可用、连接熔断或执行器不可用 | `access_log`，`outcome='error'` |
| 504 | `DATA_API_TIMEOUT` | 超过 `LUCY_DATA_API_QUERY_TIMEOUT_MS` | `access_log`，`outcome='error'` |
| 400 | `INVALID_CURSOR` | 格式、认证、身份或请求绑定不符，含进程换钥。仅提示重新开始 | `access_log`，denied |
| 409 | `CURSOR_STALE` | 目录仍获权但权限扩大、策略代次变化、语义版本、源映射或目录位置变化，重新发现目录后从头开始 | `access_log`，denied |
| 410 | `CURSOR_EXPIRED` | 通过认证且过期，重新开始 | `access_log`，denied |
| 422 | `AMOUNT_PRECISION_UNAVAILABLE` | 已声明精确金额却无法证明无损或超域，停止核对 | `access_log`，error |
| 413 | `RESULT_TOO_LARGE` | 返回字节超限，缩小范围后从头开始 | `access_log`，error |
| 503 | `SEMANTIC_VERSION_CHANGED` | 非续查执行中语义切换，重新发现后新开，不自动重试 | `access_log`，error |
| 400 | `REQUIRED_FILTER_MISSING` | REQ-0208 要求补显式条件，仅提示获准字段 | `access_log`，denied |

拒绝与错误只返回安全错误码、请求标识、可执行提示及适用的退避时间，不带行、游标或内部异常。表中去向为逻辑归因。审计本身不可写时按 §2.6 降级告警。

### 2.4 查询与游标

**目录与字段发现。** 无参数 `GET /api/v1/data/catalog` 仅按 `data_catalog_list` 返回可见目录，不附加字段、主键或分页资格。定向模式由 `connectionId`、`source` 成对指定单个语义源，在同一路由返回该源。先验目录范围，再按 `data_schema_get` 完整定义视图校验同源授权和元数据预算（仅新鲜度授权无效），在 `data.sources[]` 中仅补充已授权的 `fields:[{field,type,roles,operators,label?,unit?,businessBasis?}]`。缺权报 403，不暴露名称。本版不返回 `paging`，不做物理验键。不得跨角色拼装一个动作所需的授权，多个完整行域按权限总纲 §4.2 合成。目录字段发现不新增端点，不将查询改为必须先读目录。禁止批量扫描所有源以推断资格。

**列表模式与定向模式互斥。** 列表允许 GET 参数 `scope`（connections、sources 或 all，默认 all）、`connectionId`（仅 sources）、`query`、`limit`。按[目录能力](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)同名参数映射，connectionId 对应 connection_id，复用既有限额、排序、过滤与元数据预算。只有连接权限时显式用 connections，不默认授予跨目录搜索。列表中返回可用连接标识，源项带所属 `connectionId`、`source` 及可见业务名称（如有）。同名源必须按连接区分。定向请求不接受列表参数。未知、重复、类型不符或模式冲突报 400。

有后续可见结果时列表返回非空 `data.nextCatalogCursor`，末批为 null，定向模式省略。下次保持原列表条件，在 `Lucy-Catalog-Cursor` 请求头携带该值。目录沿用目录能力的续查位置，REST 外层按下文游标规则隔离用途、主体、列表条件、权限、目录代次和时限，逐次重验。无行键和稳定键声明要求。先验协议与当前目录权，吊销或撤权按 401／403 拒绝。合法换 Token 携旧目录游标报 400，仍有权但权限扩大报 409。失效按 §2.3 处理，从首批重查。严禁跨用途、写 URL 或日志。响应禁缓存。无法判定目录是否还有结果时拒绝返回伪末批，报 503 DATA_API_UNAVAILABLE。

目录内层续查位置受现有 300 秒及 4,096 项容量限制。外层到期取内层剩余期限与首发绝对期限较早者，不能借换页续命。校验当前授权和绑定后，超时 410，已逐出或位置丢失 409，均须从首批重查。无法辨认原因时 503，禁止返回空末批。

**目录退避（B2）。** 仅有非空下一位置时，列表 `data` 必须同时给正整数 `catalogCursorTtlMs`，末批与定向响应省略该字段。服务端每次在准备该响应前用同一时间基准取“本次内层位置实际到期点、首发起固定 15 分钟的外层到期点”中较早者，减去采样时刻，向下取整到毫秒。内层每个新位置按实际创建时刻计 300 秒，旧位置的期限不重置，外层总期限不得滑动。不得根据收到响应的时间补足 300 秒。内层期限不可证或新位置在发送前已无有效毫秒时，丢弃响应并报 503 DATA_API_UNAVAILABLE。已有请求游标按 §2.3 验证到期和逐出。

客户端记录取得该位置的成功请求**发出前**的单调时钟 `t0`。保守截止点为 `min(作业截止点, t0 + catalogCursorTtlMs)`，因此包含网络和准备耗时，无需对齐两台机器的墙钟。收到结果、决定等待和每次重新发出前都复核该点。429 或可退避 503 不刷新期限。仅当等值退避毫秒严格小于剩余时间且仍有重试次数时才等，到点不发。收到新的下一位置才以产生该位置的请求重算截止点，不得沿用重试请求的发出时间延长原位置。缺失或异常时长、单调时间基准丢失或到点，均停止续查、弃旧批，作业仍允许时由调用方显式重开，禁止自动无限重开。其他请求只受作业截止点和 §2.2 限制。服务端授权、逐出与到期裁决始终优先。OpenAPI 及双端 DTO 对上述成对字段和单位做正反校验。

**可用语义。** 定向模式仅返回获准定义。field 是可引用的来源限定语义键，type 是值类型，roles 为已发布的 measure、dimension、filter 角色子集，operators 仅列该字段允许的结构化过滤操作符，不可过滤为空。label、unit 仅在有权且已定义时返回。源项另列获准的 `segments:[{key,label?}]`，无则为空。不得暴露底层表达式、未授权依赖或枚举隐藏值。定义不代表查询权，逐次校验所有引用。受 §2.9 约束的精确金额按该节追加 precision、scale。角色或口径无法确定时不猜测，样例暂停并提示核对已发布定义。OpenAPI 说明列表与定向参数、续查头、字段角色、过滤值结构和错误分支，不内嵌租户目录。

**口径绑定。** D4 两种响应均返回 `meta.semanticVersion`，按 §2.8 取自执行采用的生效语义发布快照。同一版本标识不得对应不同定义，生效前比对发布内容，拒绝复用旧标识发布不同定义，继续服务原有效版本。度量计算、业务日归属、单位或分段定义变化均须变更版本。无法确定实际版本时返回 503 DATA_API_UNAVAILABLE。定向定义的可选 `businessBasis` 是已发布且可披露的业务说明，包含计算含义、时间归属和时区，不返回 SQL。由 connectionId、source、field 与语义版本共同标识定义。样例按业务题选择唯一匹配的定义，缺必要说明或存在歧义则停下核准。首次确认后由作业方保存上述组合、业务说明、sourceMapVersion、单位、维度和筛选范围。每次核对目录业务说明及目录和查询实际返回版本，即使版本相同而说明变化也视为漂移。漂移时弃用结果，重新发现并经业务方确认后重开。作业侧仅作客户端比对，不增加固化端点或服务器版本锁定。

**查询请求。** 只接受指标形状，运行时 schema 与 OpenAPI 一致，拒绝额外属性、重复 JSON 键和显式 null。均需 `connectionId`。度量和维度使用来源限定语义键。维度为 `{field}` 数组，排序项为 `{field,direction}`，方向仅 `asc` 或 `desc`。可选 `filters` 仅接受规范结构对象或其数组，字段、操作符、值类型沿用 MCP 规范，`segments` 为语义分段字符串数组。所有引用均须授权。

| 形状 | 输入与执行 |
|---|---|
| 指标 | `mode` 缺省或 `aggregate`，非空字符串数组 `measures` 必填。可选 `dimensions`、`filters`、`segments`、`order_by`、`limit`。保持 v1.0 结果和拒绝边界。 |

显式 `mode:"detail"`、`page`、`offset`、`cursor` 均报 400 INVALID_QUERY_CONTRACT，零上游执行，不静默改查指标。生成契约和两端示例只列当前可用能力，旧服务不接受新模式。指标不支持翻页。

**行数与终止。** 令 C 为 API、身份、策略和执行层**可证明**的单次有效行上限的最小值，绝不抬高原护栏。单次 `limit` 为 1 至 API 上限的整数，默认 min(100,C)，实际最多 min(limit,C)。单次响应省略 `page`，触顶且不能证实已尽时保守标记 `truncated=true` 并提示缩小范围。

目录游标为用途隔离的不透明凭据，使用成熟库认证加密、进程内随机密钥，绑定实例代次、Agent、Token、完整列表条件、授权快照、发布代次、源映射、内层位置与绝对到期。首发起最多 15 分钟且受上述内层期限限制。重启或错误绑定报 400，不记游标原文。先验现权，再验绑定与期限及代次，扩大权限也须重新发现。

### 2.5 签发与权威（F01、F08）

1. split＋WAL 下，协议是 WAL 凭据权利列 `protocols`，不进展示元数据白名单。迁移只给可证明的旧版行补 MCP，签发省略同义。显式值须为非空、无重复、无未知项的数组，固定按 mcp、data_api 顺序保存。新格式缺列或损坏时隔离受影响凭据并告警，不按缺省放权。YAML 仅作兼容输入／导出，不能覆盖新权威。旧读者不识别协议时禁止接管新格式卷。
2. 管理 API 和两处表单共用下述签发规则。WAL 以独立操作号定位请求，以版本化摘要判断请求是否相同，以对象版本判断首次写入是否仍合法。不得由当前对象版本或请求摘要重新派生已分配的操作号。
3. 落盘后须确认目标代次已被数据面激活且保护生效才可一次性交付明文。证明未写入时允许修正再签。提交不明、ACK 未确认时返回待核状态及操作标识，不回明文、摘要或配置，不提示重复提交。核对权威行和运行代次，必要时仅补确认。已提交但明文未收到或响应丢失，先核实并吊销、确认失效，再以新操作重签。重放永不重发明文。
4. 仅 REST 忽略 `includeClientConfigs`，不依赖 MCP 地址，仅给 REST 示例及 OpenAPI 地址。仅 MCP 保持原配置请求校验。双协议按请求生成配置，MCP 地址缺失或片段生成失败时，已确认的凭据只交付一次，明确「凭据已签发，MCP 配置未生成」，保留 REST 样例，提示保存后核对服务地址并本地配置。不得把配置失败写成签发失败。两表的「最近访问」标注协议和时间，按最后一次已认证访问统计。凭据表主时间仍是「最近业务使用」，按既有默认用量口径统计，单纯认证、协议访问或失败不得更新业务时间。缺记录显示暂无。

#### 2.5.1 签发操作与核对（B1）

以下仅扩展控制面已有签发流程。数据面仍为三个端点。以 `/api/admin/agents/{userId}` 为前缀，两页使用相同管理接口。申请、签发和核对均按当前管理身份、目标 Agent、委托与 owner 限制重新授权。操作号本身不授予任何权限。全部禁止缓存，日志仅留脱敏关联号。

1. **先取得操作号。** 显式启用且保护可证时，`POST /token-issuances` 以最终签发参数申请。经当前授权及既有签发治理检查、校验申请参数后，服务端分配不可复用随机 UUID，在 WAL 持久化 `operationId`、稳定操作者、目标不可变标识、规范摘要及其版本、申请时间、原对象版本和到期点。返回 201、操作号、`reserved`、`expiresAt`，不产生凭据。以服务端计时，10 分钟内可首次提交。仅申请响应丢失可另取号，孤立预约自动失效。预览 `dryRun` 不预约、不消耗操作号。
2. **提交前留存。** 两页和管理客户端先持久保存操作号与实例、操作者、目标的关联，再以 `Idempotency-Key: <operationId>` 提交 `POST /tokens`。仅保存恢复索引，不保存明文、请求正文或客户端配置。未保存成功不提交。两页重载后可在原签发区点“核对签发状态”，通过 `GET /token-issuances/{operationId}` 核对，管理客户端同用。核对历史操作时即便 REST 已停用也维持管理授权检查。另以 `GET /token-issuances` 按当前主体和目标列出其近期操作以恢复本地索引，按创建时间和 ID 倒序，每页最多 20 项，按位置续查，不自动选最新项。凭据列表可回到相应签发页。不得要求用户先收到签发响应。
3. **比较。** 新摘要按固定版本覆盖签发动作、目标、原标签、规范设备名、有效期输入、去重校验后固定顺序的协议、配置请求及治理覆盖决定。协议省略按 MCP，配置省略按 false。相对期限或缺省值在预约时固定计算一次并同时存入绝对期限，重放按原输入判等，不随时钟漂移。令牌随机值、当前对象版本和已提交哈希集合均不参与新摘要。治理覆盖按操作者提交的原始覆盖参数规范化，不取动态裁决结果。相同请求须保留同一有效期输入形式。首次提交前再核已固化的到期点仍满足当前签发策略。已提交操作按保存的规则比对，不因后来标签占用、续期或代次变化被当作新签发。
4. **先查操作再判首次写。** 当前权限不足返回 403，非本主体或错目标、未知号统一 404。相同操作有效请求改协议或改其他规范字段返回 409 `ISSUE_REQUEST_CONFLICT`。同摘要已提交仅回当前状态，无明文。未提交但预约已截止时先拒绝写入。首次写才执行 §5 启用检查、治理复验、有效期和标签检查、对象版本比较。不同操作同名报 409 `TOKEN_LABEL_TAKEN`，旧版本竞争报 409，不新增。WAL 在同一事务内比较预约态、有效期与版本并提交凭据、操作结果和撤销关联。并发只有一个首次提交者，其余重读原结果。已提交状态先于预约到期判定，只有首个提交者在本次响应前确认保护、运行 ACK 和当前权限仍有效才可交付。提交不明不得自动再签。
5. **恢复。** 核对仅返回操作号、状态、时间及当前权限允许的标签和协议，不返回凭据、哈希或配置。`reserved` 在截止前可能仍有在途提交，核对不触发写入。未提交至截止时由同一事务条件封闭为 `expired`，提交必须在原子裁决点严格早于截止。确认封闭后才可另取号。已提交待确认报 202 `pending`，仅补运行确认。`active` 只表示已激活，无法据此认定用户收到明文。未收到就按该操作关联的凭据核实后吊销，核实失效再用新号重签，既有吊销接口在此路径带原签发操作号作条件，在同一写事务中验证当前目标仍是原凭据，不符报 409，不能按重用标签误吊销另一凭据。`revoked` 永不可再激活。不可证明状态时 503 或断连，恢复后再核，不能凭 404 或超时判未提交。过期未提交号或已归档号拒绝写入（410 或记录已清理后 404），不自动建号。激活后到达凭据有效期则显示 `credential_expired`，不再可用。已提交记录在凭据存续及待核期间保留，终结后至少保留 30 日供核对。重启和恢复复用 WAL 记录。旧卷或备份无法证明操作及最新撤销连续性时封闭受影响写入与访问，未决预约不得恢复成可提交状态。
6. **兼容。** 未启用时仅保留原 MCP 签发。支持新流程时两页均先取号。旧客户端无键且仅 MCP 仍走原签发与原摘要版本，不冒充可恢复的新操作。REST 或双协议无键的正式提交在启用时返回 400，未启用按 §5 拒绝。带键永不回落旧路径。停用后对历史操作保留有权只读核对和吊销，禁止借重放启用 REST。

### 2.6 安全账本与交付（F02）

沿用[审计合同 §5](lucy-20261020-v2p5-audit-increment-spec.md)。D7 是查询投影。安全账本用入口、请求 ID、事件 ID 与次序关联，持久化指写入已确认，内存排队无效。

| 时点 | 必须记录与失败边界 |
|---|---|
| 粗限流通过 | 先持久化 `received` 再鉴权。粗限流拒绝只做 D7 汇总。401 投影到鉴权失败表，其余已识别拒绝记录原因与终态 |
| 准入 | 本地策略和预算检查通过后，首个受治理动作前持久化 `request_admitted`，涵盖目录读取、会话申请、KTX 及 OpenAPI。上述两次写失败均零分派 |
| 准备 | 整包校验后持久化 `response_prepared`，只存安全摘要。失败零内容释放，标明是否已分派。错误与拒绝也先记决定再发安全错误 |
| 提交与发送 | 每次分派、提交及准备持久化后到首字节前，复验撤权、激活代次、部署和有效期。最终检查与整包交给传输层共用发送屏障，中间不得异步让出。拒绝覆盖准备态，禁止旧内容写出 |
| 终态 | 写出前注册 finish／close／error，一次归并。finish 仅证明本地交付完成，提前关闭记中断，发送前撤权记拒绝，均不从 prepared 推断成功。终态写失败不二次回包，告警并留下待核记录 |

持久化不可用时，未发内容仅可给最小 `503 DATA_API_UNAVAILABLE`（内部 `AUDIT_UNAVAILABLE`）或断开，独立告警。重启核对 received 至终态缺口，未知执行或交付记 indeterminate、完整性为假，按上游证据核对，不盲重放。投影重投按事件 ID 幂等，业务重试用新 ID，可关联时记录 retry_of。

### 2.7 执行与预算（F03、F04）

指标查询先保留 `originalUserFilters`。按 [REQ-0208 D1–D4](lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) 以源覆写连接，仅用户显式合法过滤命中任一指定列才算满足。分段、行策略和内部改写均不算。require 缺失报 400，审计 `missing_required_filter`，零上游、零共享执行槽、退查询预扣，不计熔断。warn 在 `meta.caveats` 给可披露建议，off 不干预。不得披露隐藏列，无法合法补齐时提示治理方核对。纯目录不走大表过滤。

| 计量层 | v1.7 计量规则（沿用 Q4 初值） | 拒绝与结算 |
|---|---|---|
| REST 入口 | 全局／IP 后按真实 Token 共用 60 次/分、突发 15，连续每秒补 1。含三端点、每页和重试。独立并发上限取配置 4 与 KTX 查询容量一半向下取整的较小值，零容量不启用 | 429 不排无限队。已扣速率不退。与 MCP 不互扣协议桶 |
| 问询与元数据 | 沿用同一身份分档、预算开关和持久化计数。REST 无会话，拟按 Agent＋凭据＋data_api 自首次准入起固定 300 秒窗，重连、换页、重试、重启不重置。interactive 默认查询 60、元数据 200 次，沿用更紧的调用、忙时和在途上限。integration 仅现有豁免生效时影子计数，关闭豁免同前。MCP 沿原问询窗，REST 不生成 turn 或续问权 | 每次指标请求只扣一次查询。每次目录列表／定向各扣一次元数据，OpenAPI 仅走入口。按池退还未执行预扣，已开始受治理读取则结算一次含失败耗时。耗尽报 429 并告知下窗等待，超期弃批重开，无需 MCP 续问 |
| 执行 | 护栏后按连接查既有熔断，半开单探测。再由同一协调器按 Token→Agent→连接→全局原子申请一个租约，REST 与 MCP 同主体共享，不拆借。本地只读无外派免执行槽 | 熔断开报 503，按冷却退避。饱和报 429，记录首个饱和层。未分派归还探测资格。只计上游传输中断／超时，业务拒绝、主动取消不触发。其他连接仍可用 |
| 时间与内存 | 入口起共用 Q4 15 秒及更紧上游时限，含探测、取数与准备。执行前预留共享字节，沿用更紧护栏，默认 KTX 单响应 64 MiB、全局 400 MiB。整包序列化也受单响应与全局预算，含在途缓冲 | 单次超限 413，临时容量不足 429，超时 504。断连或停用立即取消，下游未停止前不能提前复用其槽位。成功、拒绝、失败和取消共用一次结算，按实际持有释放，计数回到基线 |

默认 interactive 查询上限 1,000（未知同档），integration 10,000。与 Q4、策略和执行器取最小值，不抬高任何既有上限。预算映射按架构框架 §5 复核，MCP 原问询规则不变。

### 2.8 语义生效（F05）

发布权威生成 `semanticVersion`，取 `releaseId` 与 `manifestDigest` 的规范组合，限定于同一实例。要求已证明的覆盖文件包含度量、业务日与时区、单位、字段、分段及其依赖。同一 releaseId 不得对应另一份内容，发布时冲突拒绝，旧服务保持。缺覆盖须补发布证明，不得用 `sourceMapVersion`、时间或待激活版本代填。

数据面只读已激活 OPEN 的 `servingGenerationId` 及其匹配基线，把激活代次和权威 generation 一并绑定请求、游标与审计。提交未激活时仍用可证的旧快照，不能证明一致则 503。执行中换版丢弃结果，续查报 409，非续查报 `503 SEMANTIC_VERSION_CHANGED` 并重新发现。回退也须新代次，旧游标仍 409。撤权优先。A02 分开验证发布拒绝与示例端重放。

**同号发布裁决（B3）。** 在真实发布链生成候选 ID 并根据实际内容形成清单后、任何覆盖旧记录或推进基线前，在发布互斥区核对该实例的历史 ID 和绑定内容。先比较 `releaseId` 再比 `manifestDigest` 及覆盖证明。已有 ID 对应不同内容，按发布冲突拒绝，留独立失败证据，原制品、基线和 OPEN 代次不动。已有 ID 且相同内容、相同目标、已成功的原操作只读返回原结果，不二次激活。其他同号请求不得据此重放发布，原失败尝试仅按既有重试规则处理。无可核验证明时停止发布。A02.2 使用 F1 规定的隔离测试注入，不给用户指定 ID 的能力。A02.3 仅核对客户端。回退使用新 ID 和新代次。

### 2.9 日报精确金额（B4）

- 本批随附日报支持人民币元、有符号 `DECIMAL(18,2)`。其他指标不自动认作金额。定向定义给获准金额字段标注 `type="decimal"`、`unit="CNY"`、`precision=18`、`scale=2`，受 §2.8 同版证明约束。D4 查询 `columns` 的对应项也必须含 `field` 和这四项，`rows` 按列序返回对应值。金额值为十进制**字符串**，语法 `^-?(0|[1-9][0-9]{0,15})[.][0-9]{2}$`，零只写 `"0.00"`，无指数、分组、负零或浮点数。上下界为 ±9,999,999,999,999,999.99 元。OpenAPI、运行校验和生成类型同步。SC-01 对金额按同列同尺度的精确值核对，不以 JSON 物理类型相同代替。MCP 比较值无损性不可证明则不能判等。
- 已声明金额从精确源列、聚合与净额计算直到上游返回须能证明没有浮点中转、截断或舍入。适配层在通用 JSON 数值解码前保留有证明的原始十进制文本，按精确十进制校验。仅允许无损补零或去除多余末尾零。超域、有非零分以下数位、空值、缺单位或无损性不可证，整个查询报 422，不发任何行。不得把浮点格式化成合规字符串。无精确声明的普通查询沿用原合同，日报示例在定义缺失或不一致时必须停。不能以通用指标结果补精确控制数。
- Python 用字符串构造 `Decimal`，Java 用字符串构造 `BigDecimal`，先验原类型再转换，不走浮点或默认数值推断。按任意精度整数分求和及相减，逐项、逐渠道净额和最后合计均校验范围，禁止隐式舍入。控制账同尺度独立提供。双端检查返回净额等于收款减退款，并与封存的逐渠道三项及总计全等。响应不合法或示例运算超域时整批暂停。SQL 对照使用原始精确值、足够宽的十进制计算和独立范围检查，先验精度再转换，不得用强制舍入得到期望值。精确通路若不能在支持的执行器上证明，阻断本项收口，不修改 KTX 或旁路执行。

## 3. 核心流程（伪代码）

```text
仅在 §5 已启用时挂载
若粗限流失败，汇总后返回 429
绑定断连取消和总期限
try
  持久化 received
  校验身份和协议，获取 REST 入口配额
  严格解析请求，保存 originalUserFilters
  在激活快照上本地授权全部引用和完整行域，定向另验定义权
  验目录游标的主体、请求、期限与代次，未携带则从头开始
  预扣对应预算，查询按原始过滤执行护栏
  若需外派，先检查连接熔断，再原子申请共享执行租约与字节
  持久化 request_admitted
  每次外派前复核授权、部署和生效版本
  按路由生成 OpenAPI、读取授权目录或执行一次受控查询
  指标沿用 D6 代持会话，目录只返回获准的定义
  先校验精确金额的原始表示与范围，再校验响应、截断状态与目录续查位置及可用时长，不能确定末批则拒绝
  持久化 response_prepared，安装终态监听
  在最终发送屏障内重新检查授权、部署、代次、游标期限并写整包
catch 拒绝、取消或错误
  依 §2.6 记实际执行阶段与终态，未发送且仍连接时按 §2.3 返回安全错误
finally
  取消未完成工作，按 §2.7 结算预算和租约，跟踪交付至终态
```

## 4. Python / Java 接入策略（薄客户端优先）

- **标准契约**：数据面导出由运行时 schema 生成的 **OpenAPI 3.1**（`GET /api/v1/data/openapi.json`），请求体、响应体、`meta` 字段与 §2.3 错误码均为强类型定义。
- **Python 接入**：提供极薄的 `lucy-client` 示例／轻量包（基于 `httpx`，仅薄封装 ≤300 行，独立列报生成物、示例、用户补充代码与人工步骤），封装 Bearer Token、按 `Retry-After` 的有上限重试、超时、`meta` 校验与 `to_pandas()` / `to_dicts()` 转换。
- **Java 接入**：提供基于 OpenAPI Generator 生成的强类型 DTO 与标准 `java.net.http.HttpClient` 极薄封装（无重框架绑定，兼容 Spring Boot / 独立批处理任务）。
- 两端均演示目录续查、口径核准、指标读取、截断停止、重试和模拟提交。无需手写键或打开 MCP 会话。
- **明确不做**：不维护带本地 SQL 解析、本地缓存状态机、自动分页拉取或复杂连接池的厚重多语言 SDK。

| 客户端动作 | 按 §2.3 的错误码选择 |
|---|---|
| 限次退避 | 仅 §2.2 两类。超限、504 或断连停止并核对进度，禁止无界重放 |
| 弃批重开 | 400 INVALID_CURSOR 重开，409 或 503 SEMANTIC_VERSION_CHANGED 重新发现并核准后重开，410 提示已到期后重开 |
| 停用核权 | 401／403 核对凭据、协议或角色，合法恢复后新开，不携旧游标 |
| 停止核对 | 422 AMOUNT_PRECISION_UNAVAILABLE 不重试，核准源值、单位和类型后重新查询 |
| 修正输入 | 其余 400 修正请求或补显式条件，413 缩范围，从头开始 |

所有重开均清空旧批。业务核对、独立控制数和模拟交付由示例负责，薄封装不代替调用方决定。

## 5. 分阶段演进与 0.40 → 0.46 → 0.50 衔接节奏

| 阶段 | 目标版本 | 核心范围 | 前置依赖 |
|---|---|---|---|
| **准备期（历史）** | `0.40` 期间 | 已预占 `REQ-0198` 入常青需求池并冻结架构引子草案；`0.40` 核心未收口前不占用五道闸研发带宽 | 无 |
| **指标接入（本 Spec）** | `0.46.0` | 仅目录、指标和 OpenAPI，见 §6 | [直接依赖与运行边界](#phase1-dependencies) |
| **Phase 2：固化语义端点（另立 Spec）** | `0.50`（P2-0） | 复用 `0.45 P1-1` 的 `CertifiedQueryContract`，把已过 Canary 验证的查询固化为带版本号的 `/api/v1/data/endpoints/:id/run`；若引入 WebUI 管理入口，须补交互合同并取得导航 IA 独立确认 | Phase 1 收口 + `CertifiedQueryContract` 与 Canary 门禁就绪 |

<a id="phase1-dependencies"></a>
### Phase 1 直接依赖与运行边界

2026-12-30 委托人批准用下表替代“0.40 五道闸全部完成”的整体前置。仅调整本条依赖，对 [0171](lucy-20261202-control-data-plane-decoupling-spec.md)、[0143](lucy-20261201-authorization-write-liveness-spec.md) 等原合同的阶段、失败与复验义务无影响。任一历史问题影响下列路径时仍阻断对应阶段。

| 检查点 | 必须取得的证据 | 不满足时 |
|---|---|---|
| 开工前 | 架构与权限负责人在同一受支持配置上核对实际进程隔离、Role 索引求值、SQLite WAL 权威读写、UDS 连续代次与保护确认、MCP 撤权发送屏障。记录配置、版本、可复用跑次及缺口。完成 v1.7 增量独立终审、首批使用者与部署核实及资源重估，另获 S3 | 仅查到代码、端口或局部 S5 不算满足。无证据保留待核，未授权不执行补测 |
| 集成前 | 绑定拟支持配置，核对 CDP-01／04／07／08 覆盖的隔离、增补、收窄、重启、恢复和宽角色写入。对照同窗合法 MCP、失败与恢复。核实目录续查、实际行上限与截断、过滤排序、字段暴露及审计通道 | 缺直接证据或出现越权、合法调用中断、回退复活，停止集成。不得用不同运行模式的样本拼接通过 |
| 本项功能收口 | 同候选完成 §6、本项用例、签发前台、双语言、原 MCP 与关联 MIP。历史 SC-06 的 2C/2Gi 专项和普通 2C/4Gi 分列 | 缺项不收口。版本组合另验。无明细权限、无稳定键、无 F6 均不能阻断指标 |

**部署边界。** Phase 1 仅支持部署方显式启用独立数据面和 WAL 权威读写（split＋WAL）。普通升级不切换默认模式，不自动迁移保留卷。未启用时不开放 REST 数据入口，不提供可成功开通的 REST 签发路径，原 MCP 签发和问数继续可用。已启用但权威状态或保护未确认时，按原权限与恢复合同拒绝受影响的访问，禁止切回旧权威或绕过屏障。控制面故障但数据面已就绪时，仍须满足 SC-07。恢复后重查当前授权，撤权不复活。§2、§4 和 §6 的 REST 成交以该部署条件成立为前提。

**升级与退回。** 先核对新卷初始化或保留卷的显式迁移记录、备份、权限代次及激活回执。已有 WAL 不因关闭 REST 而回退到旧配置。停用时停止受理 REST、清理在途与游标，保留协议归属、审计及原 MCP 合法路径，REST 专用凭据不得转成 MCP。默认迁移 Wave 4a 另议，171-F 旧保护不退场。切源若发生，须依原合同完整重验 0171 SC-04 和回退故障，不以本条通过替代。

| 实际部署 | 数据入口与在途请求 | 管理写与反馈 |
|---|---|---|
| 默认、新装普通模式、普通升级、仅 split、仅 WAL 读或仅角色写 | REST 不挂载。合法 MCP 保持 | 两入口禁选 REST 并说明前提。管理 API 请求 REST 或双协议整单拒绝、零新增，不静默降级。仅 MCP 按原路径签发 |
| 显式 split＋完整 WAL，新卷初始化或保留卷已核准迁移，代次与保护确认 | 三端点就绪，每请求验协议 | 三种组合依 §2.5 签发，旧凭据不扩权 |
| 已启用但权威或保护不明 | 受影响范围拒绝，无法界定则全部受影响。可证明无关的 MCP 维持 | 禁止受影响签发，提示恢复权威再核验。不可切回 YAML |
| 已就绪数据面，控制面重启 | 仍可证的合法查询连续成交，恢复后复验撤销代次 | 管理写明确未提交才可重试，提交不明走待核流程 |
| 停用再启用 | 停接、取消、阻止在途写出并换钥。恢复后旧游标 400，复验当前权限才可新查 | 停用期间禁止新 REST 签发，重新就绪后按 §2.5 签发。保留 WAL 和历史协议。REST 专用不能走 MCP，双协议的合法 MCP 保留 |

### 5.1 Phase 2 立 Spec 前必须裁定的约束

以下为本 Spec 对 Phase 2 的输入约束，不构成 Phase 2 合同：

1. **门禁强制**：固化端点发布必须绑定通过的 Canary 验证或治理员签字的 `CertifiedQueryContract`，不提供跳过门禁的发布选项。
2. **语义发布漂移**：每个端点版本钉住 `semanticReleaseDigest` 与 `sourceMapVersion`。依赖的语义发布变化后，端点默认进入「待重新认证」状态并 fail-closed（建议 `409 ENDPOINT_STALE`），重新过门禁后恢复；是否允许治理方显式选择「自动跟随」由 Phase 2 Spec 裁定。
3. **权限仍实时求值**：固化的是查询契约，不是权限；每次调用仍按当时生效的 ACL、字段暴露门禁与 Row Policy 裁决。

## 6. 验收标准

| ID | 必做验收 |
|---|---|
| SC-01 | 已开通 `data_api` 的 Token 调用 `GET /api/v1/data/catalog` 与 `POST /api/v1/data/query`，与同一 Token 经 MCP `lucy_catalog`／`lucy_query` 在同一目录或指标查询规范形入参（含 `segments`）下的结果等价：列集合、列顺序、行集合与排序一致；覆盖施加 Row Policy、字段暴露门禁隐藏字段、跨 Role 不可见源与语义分段（`segments`）四类场景。仅目录权可浏览但定向字段请求 403，仅新鲜度同样拒绝。合法目录和定义权限返回授权字段，不发明细分页提示。无明细权、无主键仍能查询获准指标 |
| SC-02 | 协议开通的约束与合法路径：存量未声明 `protocols` 的 Token 调用 Data API 返回 `403 PROTOCOL_FORBIDDEN`（提示须说明需签发声明 `data_api` 的新 Token），同一 Token 的 MCP 调用不受影响；治理方在 WebUI `/admin/tokens/new`（及 `/admin/agents/:userId/tokens/new`）勾选「语义数据 API」签发后调用成交，`/admin/tokens` 列表、`/admin/agents/:userId` tokens Tab（含协议中性「最近访问」文案）与成功页展示对应协议标签／样例，且仅 `data_api` 的 Token 调用 `/mcp` 被拒；默认不勾选时行为与现状一致；管理 API 等价签发同样成交；不存在修改已签发 Token `protocols` 的接口或 WebUI 控件；吊销后在途与新请求返回 `401`／`403`；对该 Token 执行续期、经 WebUI 编辑并保存所属 Agent 后，`protocols` 与列表标签保持不变。按 §2.5 验协议迁移、提交前操作号、刷新核对、幂等冲突、交付不明与配置部分失败（A07） |
| SC-03 | 传入 SQL 类字段、未声明字段、非规范形别名（如 `orderBy`）、`measures` 对象 `{ expr, name }`、裸字符串 `filters`、指标缺少非空 `measures`、任何明细模式、page、offset、cursor、写语句或越权连接／源的请求，一律 fail-closed 拒绝（schema 阶段 `400 INVALID_QUERY_CONTRACT`，策略阶段 `403`）；上游调用计数均为 0，审计记 `outcome = 'denied'`。A03.3 对指标验原过滤、补正和退账 |
| SC-04 | `/query` 成功响应包含完整查询 `meta` 字段（`requestId`、`policyVersion`、`permissionSnapshotHash`、`sourceMapVersion`、`semanticVersion`、`rowPolicyApplied`、`rowPolicyRefs`、`freshness`、`caveats`、`executionMs`），`/catalog` 成功响应包含 D4 规定的目录 `data` 与 `meta` 字段，`/openapi.json` 直接输出标准 OpenAPI 3.1 顶层文档而不套 `meta` 信封；任何响应不含数据库凭据、KTX 内部报错原文、未授权表名或 `forced_filters` 取值；单次查询达到有效行上限且无法证明耗尽时 `truncated=true` 且 `caveats` 给出缩小范围提示。按 §2.9 验金额无损及拒绝。A02 验真实发布冲突、激活、回退和响应版本 |
| SC-05 | Token 吊销、Role 权限收窄或 Row Policy 收紧时，`authorization-barrier` 对 MCP 与 Data API 同步生效：Data API 在途受影响请求在写出前返回 `403 AUTHORIZATION_REVOKED`，与 REQ-0171 撤权保护语义一致。A05.5 验分派前、准备后撤权、零释放与交付终态 |
| SC-06 | 在隔离 Docker `2C/4Gi` `lean`（显式 `split+WAL`）下，对 `/api/v1/data/query` 与 `/api/v1/data/catalog` 注入超配额并发与高频流量（含伪造他人 Token 前缀请求），验证：① API 侧按预期触发 `429` 且带 `Retry-After`；② 伪造前缀不消耗被冒用 Token 额度；③ 同期纯 MCP 合法查询零非预期 502/503/超时且完成 `mip local` 计时对照；④ 解除超限后 REST 与 MCP 均恢复正常。完整 `target-3m` 10 分钟混压、KTX 队列／审计 P95 采样与整套 `UAT-MIP` 归版本候选 Release Gate。 |
| SC-07 | 按 §5 验证未启用（普通升级／非 split+WAL 拒绝 REST 与双协议签发，原 MCP 正常）、显式启用（`split+WAL`）、停用 REST（`LUCY_DATA_API_ENABLED=0` 保留合法 MCP 与撤销状态）及恢复。控制面 CPU 3×120s 高压（`REQ-0171` SC-01）与整版备份恢复演练归版本候选 Release Gate。管理写按实际结果判定，同 `Idempotency-Key` 并发不重复提交、异参 `409`、明文不重出、条件吊销生效。 |
| SC-08 | `GET /api/v1/data/openapi.json` 通过 OpenAPI 3.1 校验，且与实际响应的漂移测试通过；在隔离 Docker 中用 Python 客户端完成鉴权、目录续查、真实 MySQL 指标查询、`meta` 与精确十进制断言、`429` 按 `Retry-After` 退避与错误码处理验证；跨域请求不返回 CORS 允许头；Java 客户端保留仓库薄客户端源码（真连归可选／CI）。 |
| SC-09 | Data API 鉴权后的成功与拒绝调用写入 `access_log`（含 `channel = 'data_api'`、`endpoint_id = 'data-api-http'`、`policy_version`、`permission_snapshot_hash`、`decision_reason`），鉴权失败写入 `auth_failure_log`（含 `channel = 'data_api'`）；存量历史行保持 `channel IS NULL` 不改写且在既有审计查询与导出中按 `COALESCE` 正确归类并支持按通道过滤复盘；`inferred_turns` 重建与 MCP-only 调用监控默认视图排除 `channel = 'data_api'`；鉴权前粗限流 `429` 按 1 分钟时间窗刷出 `[lucy-data-api-throttle]` 结构化日志并在数据面指标端点可取证。A05、A07 分验 §2.6 持久化故障、进程中断与幂等恢复 |
| SC-12 | 目录游标按 §2.4 分验篡改、身份变化、过期、逐出、扩缩权、重启及语义回退。零泄露、零伪末批，按 B2 验续查剩余时长和停止，恢复后从首批重查（A01.3、A02.2、A05.4） |
| SC-15 | LUS-003 · 01–04。客户端从地址与凭据出发，经 `GET /api/v1/data/openapi.json`、`GET /api/v1/data/catalog`（含续查与定向 `source` 定义）独立发现已发布语义源与指标键并构造查询，对照授权范围下的独立 SQL 与同权 MCP 结果一致；缺授权或未声明字段 fail-closed 拒绝。 |
| SC-16 | 按 §2.9 验真实 MySQL `DECIMAL(18,2)` 精确十进制字符串返回（无浮点漂移，对照独立 SQL 逐分相等）及超域／不可无损 `422` 拒绝；外部控制账对账与模拟发报判断由随附客户端示例单测覆盖，不作为服务端功能出口门禁。 |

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
| Q5 | 原 Phase 1 范围 | 2026-12-29 整包记录由 12 月 31 日[拆分裁定](../backlog/README.md#req0198-split)更新。单查归 REQ-0385，明细分页归 REQ-0386 |

## 交互合同

- 路由：/admin/tokens、/admin/tokens/new、/admin/agents/:userId/tokens/new、/admin/agents/:userId
- 基准页：/admin/tokens
- 一件事：在签发页选择接入协议并签发 Token，在凭据列表与 Agent 详情 Token 列表只读识别协议后完成交付或吊销。
- 状态：首访：可用；空：可用；加载：可用；错误：可用；0 条：可用；成功：可用；部分：可用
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
- E6｜/admin/tokens｜成功｜凭据表｜每行展示与签发时一致的协议标签；缺省存量行显示为 MCP，展示协议中性「最近访问」
- E7｜/admin/tokens｜主动作｜页头｜「签发新 Token」为唯一 primary；行内续期／吊销不升为 primary；无编辑协议入口
- E8｜/admin/tokens｜决定信息｜凭据表｜协议标签足以区分 MCP／语义数据 API／二者皆有
- E9｜/admin/tokens/new｜首访｜签发表单｜Agent、标签、过期时间与「接入协议」多选可见；默认仅勾选 MCP；含签发后不可修改说明
- E10｜/admin/tokens/new｜空｜签发表单｜本路由无库存空态，表单字段始终可见
- E11｜/admin/tokens/new｜加载｜签发表单｜Agent 列表加载中禁用生成，不伪装成已可选
- E12｜/admin/tokens/new｜错误｜签发表单｜校验失败与签发失败为中文可执行提示；未选任何协议时不可生成
- E13｜/admin/tokens/new｜0 条｜签发表单｜本路由无筛选 0 条结果面
- E14｜/admin/tokens/new｜成功｜明文交付区｜含 mcp 且配置生成成功时提供客户端片段；含 data_api 时展示 Data API 样例；仅 data_api 时不展示可用 MCP 片段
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
- E33｜/admin/tokens｜部分｜凭据表｜部署未启用时标明 REST 不可用及原因，保留协议归属、合法 MCP 与核对入口
- E34｜/admin/tokens/new｜部分｜签发与交付区｜未启用禁选 REST，提交前保留操作号，刷新可核对待核状态、吊销与重签，待核及重放不出明文，双协议配置缺失时保留 REST 示例及一次保存提示
- E35｜/admin/agents/:userId/tokens/new｜部分｜签发与交付区｜同 E34，保持所属 Agent，不以重签代替状态核对
- E36｜/admin/agents/:userId｜部分｜Token 页签｜停用或待核时显示协议及实际可用性，提示恢复或核对，未交付不得显示交付成功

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
