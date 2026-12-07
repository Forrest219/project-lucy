# REQ-0135：宽权限 Agent `Visible Scope` 摘要模式与长追问墙钟韧性

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0135` |
| 类型 | `需求`（MCP 功能合同变更与长追问体验） |
| 优先级 | `P1` |
| 阶段 | `S0`（仅方向入池；2026-12-06 按 v1.5 字典由 S1 同步；待起草 Spec；终稿未确权；未获开发授权） |
| 目标版本 | `—`（可调；未挂发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；面向 3,000+ 表下宽权限 Agent 握手上下文膨胀（100KB–300KB+ 拖慢 LLM TTFT）与平均 >10 轮真实长会话（15–30 分钟）撞 `QUESTION_BUDGET_MAX_WALL_MS=300s` 墙钟的风险（P1-78 `LONG_FOLLOW` 试点曾因 `wall 超线` FAIL）。

## 期望方向（非实现承诺）

- 对授权 >100 张表的宽权限 Agent，`initialize` 默认启用摘要模式 `Visible Scope`（仅注入连接/Schema 级目录摘要与按需检索指引，Prompt ≤ 8KB），并提供按需展开回退路径。
- 闭合 >10 轮真实长会话在 `300s` 墙钟下的自动续窗与上下文连续性（补齐 `REQ-0125` 50s 脚本复跑未覆盖的墙钟场景）。
- 因修改 `initialize` instructions 内容，属功能合同变更，起草 Spec 时须登记 Terminology Compliance。

## 受影响画像与强制补偿

- **P1 问数方 `↓` 风险**（握手期失去全量表名先验，可能导致选表漏选或增加 `lucy_catalog` 往返）。
- 强制补偿与验收：在 P1-54／P1-79 题库回归中，摘要模式选表命中率不得低于全量模式、人均 `lucy_catalog` 调用次数不得上升、且提供明确按需展开回退路径。

## 非目标与边界

- 不放宽 P1-78 冻结预算；不改 KTX；未获开发授权前不改运行代码。

## 关联

- 前序：[REQ-0125](REQ-0125-budget-continuity-agent-owns-context.md) · [P1-75](../../specs/lucy-20261123-interactive-read-resilience-spec.md) · [P1-79](../../specs/lucy-20261123-long-followup-question-pack-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
