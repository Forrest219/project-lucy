# REQ-0198：受治理语义数据 API（Governed Semantic Data API）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0198` |
| 类型 | `需求` |
| 优先级 | `P1`（0.45 规划方向，不入 0.40 核心分母） |
| 阶段 | `S1`（与配对 Spec 头部「阶段」格同码镜像） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-06 批准预占稳定 ID 并留存 0.45 架构草案；进入开发前须待 0.40 五道闸收口，并按 `DEVELOPMENT.md` 完成：终稿确权（S2）→ 委托人另发开发授权（S3） |

## 来源与背景

- 提出日期 / 来源：2026-12-06，委托人提出面向第三方 Python／Java 业务系统提供受治理数据接口的战略与架构议题，并定档至 `0.45.0` 版本升级。
- 现象或痛点：当前 Lucy 以 KTX 为语义编译与执行内核，通过 MCP Proxy（`:7879`）服务 Claude Code／Codex／Cursor 等 AI 客户端；但企业内 Python 数据流水线、Java 业务系统与自研编排框架无法以无状态方式复用同一套语义口径、表级 ACL、Row Policy 与审计链，只能被迫直连数据库（造成口径分叉与安全失守）或硬接有状态 MCP 协议。

## 期望方向（非实现承诺）

- 立足 `0.40` 单机控制面／数据面隔离底座（`REQ-0171`），在独立数据面（`:7879`）内增加与 MCP 平级的薄 HTTP/REST 协议适配层（`/api/v1/data/*`），复用同一套 Shared Policy Runtime、Token 鉴权、Role 索引求值、`forced_filters`、`authorization-barrier` 与 `access_log`。
- **Phase 1（0.45-W3 弹性目标 Stretch）**：提供无状态只读目录发现（`/api/v1/data/catalog`）、结构化语义查询（`/api/v1/data/query`）与标准 OpenAPI 3.1 契约（`/api/v1/data/openapi.json`）；响应体原生携带可信证明 `_meta`；默认存量 MCP Token 不自动获得 `data_api` 通道权限（显式 opt-in）；配齐独立并发/限流池保护 MCP 主路径；提供极薄的 Python／Java 轻客户端样例（若 `0.45` 主干满载则无损顺延至 `0.50`）。
- **Phase 2（0.50 P2-0）**：复用 `0.45 P1-1` 的 `CertifiedQueryContract`，支持将通过 Canary 验证的查询固化发布为带版本号的 **Named Semantic Endpoint**（`/api/v1/data/endpoints/:id/run`），形成相对传统 SQL-to-API 平台的差异化价值闭环。

## 非目标与边界

- 不进入 `0.40.0` 核心分母，不挤压 `0.40` 五道闸研发与验收带宽。
- 不修改 `@kaelio/ktx` 上游源码。
- 绝不开放原生 SQL 透传（`sql_execution`）或任何写操作（DML/DDL）；不做跨源联邦 Join、列级脱敏或高并发 OLTP 交易网关。
- Phase 1 不改变任何 WebUI 页面、路由与主导航（触发交互合同豁免）；若 Phase 2 拟新增 WebUI 管理入口，须另补交互合同并取得委托人导航 IA 独立确认。
- 不维护厚重的多语言 SDK，坚持 OpenAPI 3.1 契约优先。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[受治理语义数据 API Spec](../../specs/lucy-20261206-governed-semantic-data-api-spec.md)（`S1｜v0.2-draft`）
- 配对 Plan：[受治理语义数据 API Plan](../../plans/lucy-20261206-governed-semantic-data-api-plan.md)（`S1｜v0.2-draft`）
- 演进路线图：[Lucy AI 准确率飞轮演进路线图](../../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（v0.2）
- 前置架构依赖：[REQ-0171 单机控制面与数据面隔离](REQ-0171-control-data-plane-decoupling.md)
