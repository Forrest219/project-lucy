# REQ-0198：受治理语义数据 API（Governed Semantic Data API）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0198` |
| 类型 | `需求` |
| 优先级 | `P1`（0.46 Phase 1 核心及发版阻断项） |
| 阶段 | `S2`（与配对 Spec v1.0 同码镜像；2026-12-25 完成 S2 增量复核与终稿确权） |
| 授权边界 | S2 终稿已确权（Phase 1 设计冻结，0.46 核心），**未获 S3 开发授权，不修改任何运行代码；≠ 可上线**。2026-12-28 委托人批准 Phase 1 目标版本自 `v0.45.0` 推迟至 `v0.46.0` |

## 来源与背景

- 提出日期 / 来源：2026-12-06，委托人提出面向第三方 Python／Java 业务系统提供受治理数据接口的战略与架构议题，并定档至 `0.45.0` 版本升级。
- 现象或痛点：当前 Lucy 以 KTX 为语义编译与执行内核，通过 MCP Proxy（`:7879`）服务 Claude Code／Codex／Cursor 等 AI 客户端；但企业内 Python 数据流水线、Java 业务系统与自研编排框架无法以无状态方式复用同一套语义口径、表级 ACL、Row Policy 与审计链，只能被迫直连数据库（造成口径分叉与安全失守）或硬接有状态 MCP 协议。

[12 月 29 日版本裁定](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)已取消 Phase 1 弹性顺延。无度量明细及受控游标分页一并纳入。以范围单固定的 v1.3 专项稿核对放行条件，保留主干旧稿的历史终审记录。

## 期望方向（非实现承诺）

- 立足 `0.40` 单机控制面／数据面隔离底座（`REQ-0171`），在独立数据面（`:7879`）内增加与 MCP 平级的薄 HTTP/REST 协议适配层（`/api/v1/data/*`），复用同一套 Shared Policy Runtime、Token 鉴权、Role 索引求值、`forced_filters`、`authorization-barrier` 与 `access_log`。
- **Phase 1（0.46 核心，配对 Spec 只承诺此阶段）**：提供无状态只读目录发现（`/api/v1/data/catalog`）、结构化语义查询（`/api/v1/data/query`）与标准 OpenAPI 3.1 契约（`/api/v1/data/openapi.json`）；响应体携带可信证明 `meta`；Token 新增 `protocols` 属性，存量 Token 缺省仅 `mcp`；治理方在 WebUI Token 签发页选择接入协议并签发（管理 API 等价），签发后不可修改（委托人 2026-12-08 裁定并同日修订为 WebUI 主路径）；凭据列表只读展示协议标签；申请审批在 Lucy 之外进行；配齐两层限流与独立并发池保护 MCP 主路径；提供极薄的 Python／Java 轻客户端样例。
- **Phase 2（0.50 P2-0，另立 Spec）**：复用 `0.45 P1-1` 的 `CertifiedQueryContract`，支持将通过 Canary 验证的查询固化发布为带版本号的 **Named Semantic Endpoint**（`/api/v1/data/endpoints/:id/run`），形成相对传统 SQL-to-API 平台的差异化价值闭环；门禁强制与语义发布漂移默认停用等输入约束见配对 Spec §5.1。

## 非目标与边界

- 不进入 `0.40.0` 核心分母，不挤压 `0.40` 五道闸研发与验收带宽。
- 不修改 `@kaelio/ktx` 上游源码。
- 绝不开放原生 SQL 透传（`sql_execution`）或任何写操作（DML/DDL）；不做跨源联邦 Join、列级脱敏或高并发 OLTP 交易网关。
- Phase 1 不新增主导航或页内分页 Tab（无需导航 IA 独立确认）；在既有 Token 凭据／签发页增加接入协议选择与只读标签（配对 Spec 已写交互合同；§7 Q1 已裁定）。若 Phase 2 拟新增固化端点的 WebUI 管理入口，须另补交互合同；若改导航结构须取得委托人导航 IA 独立确认。
- Phase 1 不提供分页或游标。
- 不维护厚重的多语言 SDK，坚持 OpenAPI 3.1 契约优先。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[受治理语义数据 API Spec](../../specs/lucy-20261206-governed-semantic-data-api-spec.md)（`S2｜v1.0`，只承诺 Phase 1）
- 配对 Plan：[受治理语义数据 API Plan](../../plans/lucy-20261206-governed-semantic-data-api-plan.md)（`S2｜v1.0`）
- S2 增量终审：[2026-12-25 S2 增量终审记录](../../reviews/2026-12-25-req0198-s2-incremental-review.md)
- 演进路线图：[Lucy AI 准确率飞轮演进路线图](../../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（v0.2）
- 前置架构依赖：[REQ-0171 单机控制面与数据面隔离](REQ-0171-control-data-plane-decoupling.md)
