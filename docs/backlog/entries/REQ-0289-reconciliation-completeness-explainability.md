# REQ-0289：正式对账完整性可解释与关单证据（现场 P0–01）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0289` |
| 类型 | `需求`（审计对账可解释性；不入既有核心分母） |
| 优先级 | `P1`（2026-12-18 裁定确认；现场 P0–01 的关闭证据仍按 P0 执行优先级处理） |
| 阶段 | `S1`（2026-12-20 起草 Spec v0.1-draft＋Plan v0.1-draft；待独立评审 S2 与开发授权 S3；未改运行代码；≠ 可上线） |
| 目标版本 | `—`（2026-12-18 裁定：不挂 `v0.44.0`，待排期） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-18 入池；2026-12-20 完成 Spec/Plan v0.1-draft 起草（仅文档）；未获终稿确权与开发授权，不改运行代码；进入开发前须完成 S2 与 S3 |

## 来源与背景

- 提出日期 / 来源：2026-12-18 复测 QA–043–B6EE54B1 与 12-16 专项验收 V1.2 的 P0–01；材料位于 `.../20-现场故障与取证/20261218-升级后明细与问答复测/` 下 `检查报告.md`、`证据/对账.json` 与 `20261218-产品能力提升计划.md`。
- 现场事实：
  - 12-16 现场：`GET /api/admin/audit/reconciliation/usage` `hours=24` 两次、`hours=168` 均 HTTP 409（错误码 `RECONCILIATION_AS_OF_S_UNPROVABLE`）；`mode=diagnostic` 200 但 `asOfProof.ok=false`（账本上界 82842，归属修订与聚合各缺 1 项）。BUG-TRACKER 登记 LUCY-021（状态「待验证」）。
  - 12-18 复测：24h、168h 完整性证明 `asOfProof.ok=true`、缺失 0，原 409 未复现；168h 调用清单返回 50 / 匹配 104,978，`complete=false`，账本上界 4,978,395；**未按业务方、助手、表、资产逐项核对，原关闭标准未齐**，P0–01 维持未关闭。
- 仓库现状：
  - `webui/server/admin/audit-reconciliation-routes.ts` 与 `webui/server/proxy/audit-as-of-proof.ts` 已实现 v0.25 审计对账视图与 as-of S 证明（`docs/specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md`、`lucy-20261020-v2p5-audit-increment-spec.md`）：正式模式投影未追平返回 409；`mode=diagnostic` 只作诊断不完整；分页声明 `complete`。
  - 12-16 P0–01 的源码推断修复已随 PR #122 合入候选（`fa2d060c`，见 `BUG-TRACKER.md` LUCY-021 段）。
  - REQ-0219（输入输出完整留痕与超时自查）、REQ-0220（访问日志问询追踪）提供留痕与追踪底座；尚无专门的需求条目承接「`complete=false` 的成因与关单证据可解释」。

## 期望方向（非实现承诺）

1. **完整性可解释**：正式/诊断对账响应在 `complete=false` 或返回 409 时，给出可操作的非敏感原因分类与范围（如：时间窗口分页/返回上限、投影水位尚未追平、归属修订/聚合缺口、账本上界与查询上限），明确「当前结果覆盖什么、缺少什么、如何补齐」；不泄露未授权对象或原始数据行。
2. **关单证据包**：在冻结的账本上界下，提供按业务方、助手、表、资产的明细与汇总对账输出/导出（或可复核的分组清单，沿用现有导出与游标分页协议），使现场可用同一份证据关闭 P0–01；不把正式对账结果与诊断视图混写。
3. **契约不退化**：保持 as-of S 证明与 fail-closed 语义——投影未追平时正式模式仍返回 409，不静默换用较新数据、不把不完整结果冒充完整。
4. **可观测衔接**：对账请求结果与投影滞后信息进入既有审计/可观测面（REQ-0209/REQ-0228 邻域），便于区分「数据缺失」「投影滞后」「分页上限」三类原因。

## 非目标与边界

- 不把本条当成财务对账或业务口径仲裁；不改写 12-16/12-18 的原始报告与证据。
- 不放宽 as-of S 证明或 `complete` 声明；不新增导航 IA。
- P0–01 的现场逐项对账执行属于测试/取证活动，可由 QA 先独立完成；本条只承接产品侧可解释性与导出能力（是否立项由委托人裁定）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)（2026-12-18 入池）
- 关联需求：REQ-0219、REQ-0220、REQ-0136（审计异步写入与分层）、REQ-0209
- 关联 Spec：`docs/specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md`、`docs/specs/lucy-20261020-v2p5-audit-increment-spec.md`
- 现场证据：`证据/对账.json`、12-16 V1.2 报告 §3.1 P0–01 与 `证据/现场.json`/`复核.json`/`交叉.json`
- 配对 Spec / Plan：[Spec v0.1-draft](../../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [Plan v0.1-draft](../../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) · [Wave 3 排期核对](../../reviews/2026-12-20-wave3-p0-triage.md)
