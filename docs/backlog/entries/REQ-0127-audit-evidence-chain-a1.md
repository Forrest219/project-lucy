# REQ-0127：审计证据主链 A1 — 合同与导出纪律

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0127` |
| 类型 | `需求`（治理／审计证据） |
| 优先级 | `P1` |
| 阶段 | `S5`（功能合同已收口 2026-11-29，[收口记录](../../reviews/2026-11-29-req0127-s5-closure-record.md)；本行仅为同码镜像；≠ 可上线） |
| 目标版本 | `—`（可调；未挂发版列车） |
| 授权边界 | Spec／Plan **终稿已确权**＋**开发授权已获得**（2026-11-29「开发授权 REQ-0127」）。按 Plan 实施；≠ 功能合同收口／UAT／可上线 |

## 来源与背景

- 提出日期／来源：2026-11-28～29／委托人（xingchen）；审计页面盘点后选定产品能力补齐路线 **先 A 再 B**，A 内 **先合同＋导出（A1）再调查工作台（A2）**。
- 现状：访问日志／配置审计／对账／导出已存在；产品口径为管理员调查可信，非开箱 SOX。缺口是主链与非主链未在证据包合同化，正式导出可静默不完整的边界不够硬。
- 设计裁定：方案 2 — 冻结主链与勾稽键；complete 模式不可静默降级；API／CSV／证据包同源分类；非主链 `out_of_scope`；不新开导航。

## 期望方向（非实现承诺）

- 一次问询可在正式证据包内按冻结键串起 turn → calls →（有则）trace，并诚实披露缺失维。
- 运维／治理方可区分 `complete` 与 `diagnostic`，不得把诊断包当成正式保全包。
- 平行通道（运维步骤、评测、UI 访问、调用监控聚合）不得冒充 SOX 主链完整。

## 非目标与边界

- A1 不做调查台深链大改（A2）、SIEM／WORM（B）、person／SoD（C）。
- 不做 Python／Java 独立审计面；不做 REST 查数审计通道。
- 不改 ACL／问询预算语义；不改主导航 IA。
- 入池与 Spec／Plan 成稿 **不授权**改运行代码。

## 关联

- 设计稿：[docs/design/design-2026-11-29-audit-evidence-chain-a1.md](../../design/design-2026-11-29-audit-evidence-chain-a1.md)
- Spec：[docs/specs/lucy-20261129-audit-evidence-chain-a1-spec.md](../../specs/lucy-20261129-audit-evidence-chain-a1-spec.md)
- Plan：[docs/plans/lucy-20261129-audit-evidence-chain-a1-plan.md](../../plans/lucy-20261129-audit-evidence-chain-a1-plan.md)
- UAT：[docs/qa/uat/suites/audit-evidence-chain-a1/suite.md](../../qa/uat/suites/audit-evidence-chain-a1/suite.md)
- 上游：[审计可信度 Spec](../../specs/lucy-20261019-audit-trust-and-admin-investigation-spec.md) · [v0.25 审计增量](../../specs/lucy-20261020-v2p5-audit-increment-spec.md) · [导出规模门禁](../../specs/lucy-20261115-audit-export-scale-and-equivalence-guard-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
