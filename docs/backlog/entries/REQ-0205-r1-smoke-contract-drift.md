# REQ-0205：R1 MCP 契约冒烟与发布校验器漂移（工具面精确六项等断言落后于后续契约）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0205` |
| 类型 | `事故修复`（测试／发布校验器与现行产品契约漂移） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | S5｜功能合同已收口 |
| 目标版本 | v0.44.0（计划标签） |
| 授权边界 | 2026-12-18 委托人批准定稿并推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 实机验证并批准 S5 收口（`99ff9d92` / `97d2707d` / `ee7fb08f` / [S5 收口记录](../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；≠ 可上线；≠ 发布取证 |

## 来源与背景

- 提出日期 / 来源：2026-12-06，REQ-0192 冒烟失败诊断（[诊断报告](../../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-qla-smoke-diagnosis.md)）。委托人同日裁定：REQ-0192 套件门槛收窄，漂移项另立跟踪。
- 现象：`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 要求工具面恰好为 R1 的 6 个工具，而后续契约已改变现状：P1-74 开问题预算时多出 `lucy_continue_question`，P1-60 在无已发布问题类型绑定时隐藏 `lucy_begin_question`；`demo_readonly` 夹具也不授予 `lucy_freshness`。
- 受影响校验：冒烟的 `toolSurface`／`toolSchemas`／`freshness`／`beginQuestion`／`concurrencyGuardrail`；`scripts/smoke/lucy-r1-readiness.mjs`（约 1088–1090、1148–1151 行）与 `lucy-r1-release-bundle.mjs`（约 246、596–603 行）仍期望旧拒绝码；Spec 09 正文（约 14、123、134、291、297 行）。

## 期望方向（非实现承诺）

- 三选一裁定后落地：修订 Spec 09 并同步冒烟与发布校验器；或固定「关预算＋绑定已发布问题类型」的测试栈口径；或把该冒烟拆为「R1 冻结面」与「现行面」两档。
- 严格 readiness 校验器应接受已修正冒烟的拒绝码，否则其证据会被误拒。

## 非目标与边界

- 不改产品运行时授权行为；不放宽 Spec 09 §7 安全回归臂。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 关联套件：[UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY](../../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md)（REQ-0192）
- 配对 [Spec](../../specs/lucy-20261212-mcp-contract-profile-validation-spec.md)／[Plan](../../plans/lucy-20261212-mcp-contract-profile-validation-plan.md)：S1 草案，仅文档优化。

## 2026-12-12 套件优化现值

本条已形成独立 [Spec](../../specs/lucy-20261212-mcp-contract-profile-validation-spec.md)／[Plan](../../plans/lucy-20261212-mcp-contract-profile-validation-plan.md)，阶段 S1；计划版本 v0.44.0（2026-12-17 自 v0.45.0 统一调入），批次 P0。原观察及证据保留，现行合同以该 Spec 为准；未执行运行实现或 UAT。
