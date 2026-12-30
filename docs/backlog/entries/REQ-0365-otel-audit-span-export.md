# REQ-0365：全链路审计 OpenTelemetry（OTel）Span 异步导出

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0365` |
| 类型 | `需求` |
| 优先级 | `P1`（待排期，评估 `v0.47.0–v0.48.0`；不入既有核心分母） |
| 阶段 | `S0`（2026-12-30 委托人批准入池，尚未立 Spec，未获开发授权） |
| 目标版本 | `—`（评估 `v0.47.0–v0.48.0`） |
| 授权边界 | 入池不等于立项、终稿确权或开发授权；未获开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-30，企业内部系统 AI 化双通道定位与路线图校准。
- 痛点：中大型企业在推进全公司 Agent 治理与 AI FinOps 时，需要将 MCP 与 Semantic Data API 的工具调用归因（调用人、Agent 入口、域标签、工具名、参数摘要、耗时、状态与计量）实时汇入企业既有可观测平台或 SOC 审计系统，而非仅停留在单机 `audit.sqlite` 内。

## 期望方向（非实现承诺）

- 在保留现有 `audit.sqlite` 热库作为权威本地账本的前提下，提供可选、异步、有界缓冲的 OpenTelemetry（OTLP/HTTP）Span 导出器。
- 每次 MCP 工具调用与 Semantic Data API 请求按标准脱敏契约发射结构化 Span，绝不泄露行策略敏感字面量、原始明细数据或凭据；外部 OTLP 接收端不可达时背压丢弃或降级告警，严禁阻塞在线问数主路径。

## 边界

- OTel 导出为可选扩展，默认关闭；不替代本地义务审计账本与合规归档。
- 不在 Lucy 内自建重型时序数据库或 APM 平台。
- 本阶段仅登记需求池 S0，未获开发授权。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 产品愿景：[docs/governance/vision.md](../../governance/vision.md)（v1.9）
- 路线图校准：[docs/roadmap/README.md](../../roadmap/README.md#enterprise-ai-alignment-20261230)
