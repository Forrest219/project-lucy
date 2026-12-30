# REQ-0198：受治理语义数据 API（Governed Semantic Data API）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0198` |
| 类型 | `需求` |
| 优先级 | `P1`（v0.46.0 核心功能，Phase 1 纳入发版阻断项） |
| 阶段 | S2（v1.4 B0 增量复审完成，待开发授权） |
| 授权边界 | 2026-12-29 委托人确认两项一并纳入 Phase 1，仅授权重审与修订。同日批准 Phase 1 列为 0.46 核心功能并起草范围单。另授权补齐 JTBD、用户故事、合同、路线图、范围单与 UAT 设计。未获开发授权。 |

## 2026-12-30 B0 裁定

委托人批准[四项决定](../README.md#req0198-b0)与[合同复审](../../reviews/2026-12-30-req0198-b0-contract-review.md)。仅显式 split＋WAL，按 Spec §5 核验直接依赖。0143 独立跟踪，默认迁移另议。核心规划预留 8＋1 人周。优先核对真实 MySQL 批量对账，当前 F6 待证，未验证适用率。UAT NOT RUN。未授权开线或开发。

## 来源与背景

- 提出日期 / 来源：2026-12-06，委托人提出面向第三方 Python／Java 业务系统提供受治理数据接口的战略与架构议题，并定档至 `0.45.0` 版本升级。
- 现象或痛点：当前 Lucy 以 KTX 为语义编译与执行内核，通过 MCP Proxy（`:7879`）服务 Claude Code／Codex／Cursor 等 AI 客户端；但企业内 Python 数据流水线、Java 业务系统与自研编排框架无法以无状态方式复用同一套语义口径、表级 ACL、Row Policy 与审计链，已有 MCP 接入需要管理会话和手工分片，直连数据库又会绕过 Lucy 的治理。

- 任务：2026-12-29 委托人确认 Python／Java 工作流既要按授权列取订单原始行，也要在单次上限内分批读取超限结果，不维护 MCP 会话。
- 证据：[双语言手动分片实测](../../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)能取 10,500 行，[REQ-0221](REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md)记录触顶和单键分批。v1.0 设计直接拒绝无度量请求，截断后不能续读。尚无 REST 实测或发生频率数据。
- 决定：继续。按静态数据逐键与独立基准对照，验证单页与续页都保持明细、权限和顺序。若无法证明键稳定或对照出现漏重，阻断该范围分页，保留合法单次查询。同任务对照 Python 和 Java 的 MCP 手动分片与 REST 续读，记录自编分片条件数和异常恢复步骤。若仍需手拼边界或没有减少恢复工作，停止宣称降低接入成本并复核示例。

## REST Semantic API 范围裁定（2026-12-29）

2026-12-28 委托人将 Phase 1 从 0.45 调至 0.46，原定 W3 弹性目标。2026-12-29 委托人明确将其列为 **v0.46.0 核心功能和发版阻断项**，取代原弹性安排。目录、指标、无度量明细和受控游标分页一并验收。容量不足须另行裁定，不自动顺延。前置与资源核对见[排期与合同核对](../../roadmap/lucy-20261229-rest-semantic-api-roadmap.md)。本次只调整版本归属，不扩大技术合同，不改变 Phase 2 分期。

## [LUS-003](../../stories/LUS-003-programmatic-data-consumption.md) · 01–08（2026-12-29）

- 任务　报表维护者要把已确认口径接入 Python 日报和 Java 对账程序，判断今天能否发报、能否逐行核对、失败后怎样重开。独立接入须从服务地址、已开通凭据和业务问题出发。
- 证据　上述实测证明旧路径可用。[MySQL 订单样例](../../../examples/docker-demo/mysql/01-init.sql)区分行键与订单号，[跨区域样例](../../../examples/security-e2e/db/seed.sql)同时存在同名源、受限视图和复合键。v1.1 的字段名和类型不足以区分度量与维度。客户表覆盖率、日报耗时与运维节省待证。
- 决定　继续，按 [A01–A08](../../qa/uat/suites/rest-semantic-api/cases.md) 验证冷启动、静态对账、拒绝及恢复。只改变退款批次凭证时，合格客户端应从“可核对净额”转为“暂缓”，补齐后恢复。若首查靠猜字段、缺批仍发报或旧新页混用，退回设计。至少一项 F6 代表任务按时核对成功才可收口。若受键型或时限阻断，先复核任务分布与代价，暂不承诺额外键型或快照。

## 期望方向（非实现承诺）

- 立足 `0.40` 单机控制面／数据面隔离底座（`REQ-0171`），在独立数据面（`:7879`）内增加与 MCP 平级的薄 HTTP/REST 协议适配层（`/api/v1/data/*`），复用同一套 Shared Policy Runtime、Token 鉴权、Role 索引求值、`forced_filters`、`authorization-barrier` 与 `access_log`。
- **Phase 1（0.46 核心功能，配对 Spec 只承诺此阶段）**：提供无状态只读目录发现（`/api/v1/data/catalog`）、指标查询、无度量明细查询和受控游标分页（同一 `/api/v1/data/query`）与标准 OpenAPI 3.1 契约（`/api/v1/data/openapi.json`）；响应体携带可信证明 `meta`；Token 新增 `protocols` 属性，存量 Token 缺省仅 `mcp`；治理方在 WebUI Token 签发页选择接入协议并签发（管理 API 等价），签发后不可修改（委托人 2026-12-08 裁定并同日修订为 WebUI 主路径）；凭据列表只读展示协议标签；申请审批在 Lucy 之外进行；配齐两层限流与独立并发池保护 MCP 主路径；提供极薄的 Python／Java 轻客户端样例。两项新增能力均属本期合同，变更范围或改期需另行裁定。
- **Phase 2（0.50 P2-0，另立 Spec）**：复用 `0.45 P1-1` 的 `CertifiedQueryContract`，支持将通过 Canary 验证的查询固化发布为带版本号的 **Named Semantic Endpoint**（`/api/v1/data/endpoints/:id/run`），形成相对传统 SQL-to-API 平台的差异化价值闭环；门禁强制与语义发布漂移默认停用等输入约束见配对 Spec §5.1。

## 非目标与边界

- 不进入 `0.40.0` 核心分母，不挤压 `0.40` 五道闸研发与验收带宽。
- 不修改 `@kaelio/ktx` 上游源码。
- 绝不开放原生 SQL 透传（`sql_execution`）或任何写操作（DML/DDL）；不做跨源联邦 Join、列级脱敏或高并发 OLTP 交易网关。
- Phase 1 不新增主导航或页内分页 Tab（无需导航 IA 独立确认）；在既有 Token 凭据／签发页增加接入协议选择与只读标签（配对 Spec 已写交互合同；§7 Q1 已裁定）。若 Phase 2 拟新增固化端点的 WebUI 管理入口，须另补交互合同；若改导航结构须取得委托人导航 IA 独立确认。
- Phase 1 只对具备稳定单列主键的合格明细提供向前游标。保留有界明细，不开放 offset、聚合翻页、通用快照取全或异步导出。
- 不维护厚重的多语言 SDK，坚持 OpenAPI 3.1 契约优先。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[受治理语义数据 API Spec](../../specs/lucy-20261206-governed-semantic-data-api-spec.md)（`S2｜v1.4`，只承诺 Phase 1）
- 配对 Plan：[受治理语义数据 API Plan](../../plans/lucy-20261206-governed-semantic-data-api-plan.md)（`S2｜v1.4`）
- [v1.3 KSXC 对抗性评审](../../reviews/2026-12-29-req0198-ksxc-adversarial-review.md)
- [v1.2 场景复审](../../reviews/2026-12-29-req0198-jtbd-review.md) · [UAT 设计](../../qa/uat/suites/rest-semantic-api/suite.md)
- [v1.1 增量复审](../../reviews/2026-12-29-req0198-phase1-review.md)
- v1.0 历史终审：[2026-12-25 S2 增量终审记录](../../reviews/2026-12-25-req0198-s2-incremental-review.md)
- 演进路线图：[Lucy AI 准确率飞轮演进路线图](../../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（v0.2）
- 前置架构依赖：[REQ-0171 单机控制面与数据面隔离](REQ-0171-control-data-plane-decoupling.md)
