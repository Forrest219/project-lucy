# 腾讯云 Lucy 单实例每日平滑升级与持续回归机制台账

| 元数据 | 内容 |
|---|---|
| 文档名称 | 腾讯云 Lucy 单实例每日平滑升级与持续回归机制台账 |
| 文档类型 | Other（机制台账） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | KSXC |
| 委托人 | xingchen |
| 基于材料 | [REQ-0327 Spec](../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) v0.5 · [Plan](../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) v0.5 · [v0.5 独立终审](../reviews/2026-12-27-req0327-v05-final.md) · [v0.5 离线验收](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/v05-offline/report.md) · [main-8443 换版回归 RED](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/main-8443/report.md) |
| 适用范围 | 登记 REQ-0327 建成后的常驻运行状态（启用、停用、连续 GREEN、故障冻结）；不绑版本、不占 S0–S5 产品漏斗 |
| 输出位置 | `docs/runbooks/lucy-tencent-daily-upgrade-and-continuous-qa-runbook.md` |

## 1. 定位与边界

本机制不是产品功能：它每日 02:00（Asia/Shanghai）冻结腾讯云唯一 Lucy 实例对应的远端 `main`，执行受控原地升级、真实验收与日报。其生命周期为「一次性建设 → 常驻运行」，没有随某个产品版本发布收口的终点。

- **一次性建设**：控制器、写闸、快照恢复、证据采集与离线回放由 [REQ-0327](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) 承载，走 `S3 → S5` 工程出口，按单测或出口记录收口，目标版本恒为 `—`。
- **常驻运行**：启用/停用、连续 7 日 GREEN、现场复跑与故障冻结登记在本台账，**不绑版本列车，不进入发版范围单**。
- 本条机制收口或运行状态变化，都不代表产品可上线，也不构成正式发布取证。

## 2. 当前状态（2026-12-28）

| 项 | 现状 |
|---|---|
| 机制启用 | 未启用；每日定时未获授权 |
| 一次性建设 | REQ-0327 v0.5 `S3｜`，本地集成与离线验收完成 |
| 现场复跑 | 待另行授权；最近实测 [main-8443 换版回归 RED](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/main-8443/report.md) |
| 完整 UAT | NOT RUN |
| 最近合格 GREEN | 无 |
| 故障冻结 | 无（尚未启用） |

## 3. 启用前置与授权

依 Spec SC-10：下一次人工只读复测、一次换版、隔离故障实验、启用每日任务**各自单独授权，互不推导**；未授权时不得派发、补跑或接触现场。启用定时前还须确认执行范围与故障处置责任人（Spec SC-10），并接受连续 7 个自然日自动执行的签收要求（Spec SC-08）。

## 4. 连续 GREEN 证据登记

每轮证据落 `docs/qa/uat/suites/req0327-tencent-daily-qa/runs/<date>/<runId>/`，本表只登记索引；合格门槛为连续 7 个自然日自动执行且终态可复核（Spec SC-08）。

| 日期 | runId | targetSha | 结论 | 证据 |
|---|---|---|---|---|
| — | — | — | 暂无（机制未启用） | — |

## 5. 事件、冻结与停用

| 日期 | 事件 | 结论 | 证据 |
|---|---|---|---|
| 2026-12-28 | 建立机制台账，从 REQ-0327 产品漏斗拆分登记 | 未启用；无变更 | 本文件 |

冻结与停用规则（Spec SC-06／SC-10）：稳态出现未经计划的替换、服务失联或用户主路径失败即记 RED，并冻结自动变更与晋升，只保留每日只读诊断；解除需记录负责人、处置证据和验收。停用或恢复启用须保留委托人授权记录。

## 6. 关联文档

- [REQ-0327 常青需求池正文](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md)（一次性建设与工程出口）
- [REQ-0327 Spec](../specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) · [Plan](../plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md)
- [UAT 套件](../qa/uat/suites/req0327-tencent-daily-qa/suite.md)（TQ-01–24，NOT RUN）
