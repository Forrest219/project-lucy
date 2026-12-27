# 纯 MCP 聚合追问纠错与首字计时保真 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 稳定 ID | REQ-0329 |
| 版本 | v1.0 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜[独立终审](../reviews/2026-12-27-req0329-s2.md)通过，开发授权已获得。聚合纠错及计时保真已完成。[复验记录](../qa/uat/suites/mcp-aggregate-recovery/runs/2026-12-27-aggregate/report.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 |
| 授权边界 | 2026-12-27 委托人启动解除职责分授真实问数阻断，限 Lucy 查询纠错、证据保真和隔离验收 |
| 验收 | [需求](../backlog/entries/REQ-0329-mcp-aggregate-recovery.md) · [Spec](../specs/lucy-20261227-mcp-aggregate-recovery-spec.md) · [Plan](../plans/lucy-20261227-mcp-aggregate-recovery-plan.md) · [UAT](../qa/uat/suites/mcp-aggregate-recovery/suite.md) |
| 夹具档 | lean，复用既有独立 MySQL 8.4 合成数据卷和原只读身份 |

## 目标

解除 [职责分授联验](../qa/uat/suites/ops-duty-separation/runs/2026-12-27-du2/decision.md) 的真实追问失败，保留只读身份和问数口径。

## 开工前置

独立终审后实施。主 Agent 负责网关、合并与裁决。独立测试人员分别复查首字计时和同环境原题。隔离项目显式指定 Compose 名，复用原卷，结束保卷下线。

## 实施和验收

1. 对照旧版聚合与排序错误，补工具提示和 Lucy 失败反馈单测，覆盖非目标、越权、未知及成功，禁止动 KTX。
2. 同步首字计时脱敏回归，严格检查原件。按 SC-01～04 执行 Day-0，再做 UAT-MIP 关联复验。只跑 MCP 和归档，无页面变更。
3. 记录提交、镜像、逐轮真值、延时与失败，复核历史裁决、套件与台账。

## 完成定义

正负控及原题均完成，审阅证据后分别裁决修复和职责分授。无已接受基线时保持原性能判词。

## 风险与回退

上游错误文本可能变化。未命中保留原失败，不根据任意文本提示重试。发现误导则回退本次提示改动，保留原追踪及未完成结果。
