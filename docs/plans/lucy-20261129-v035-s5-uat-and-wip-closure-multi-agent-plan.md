# 0.35 S5 UAT 复跑 + 开发中收口 · 多 Agent 执行计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 多 Agent 编排计划 / **v1.1** |
| 日期 | 2026-11-29 |
| 委托人 | xingchen |
| Agent 约定 | **KSCC CLI 优先**；Kimi Code CLI 备援／只读对抗 |
| 授权边界 | 可跑 UAT、写跑次／INDEX／收口记录、为 REQ-0127 AEC-02 补测试钩子；≠ 可上线；≠ push |
| 状态 | **完成**（Wave0–4 全部落地；汇总见 [`inbox/20261129-v035-s5-uat-wip-closure-summary.md`](../../inbox/20261129-v035-s5-uat-wip-closure-summary.md)） |
| 验收 | 6 条已收口 S5 的测试台 UAT 复跑记录；0129／0130／0127 收口记录与状态镜像 |

**Goal:** 对 0.35 已收口 6 条 S5 做测试台 UAT 复跑；并行推进 0129／0130／0127 功能合同收口；REQ-0123 本轮不收口（计划起草时按 OQ-3 阻塞停车；执行窗口内 OQ-3 已另裁＝评测域，仍不在本计划主张 S5）。

## 开工前置

- 委托人已批准 Wave 编排；6 条 S5 已收口、测试台套件可跑；共享 Docker 分时复用按序预约。

## 验收

- Wave0–4 全部落地（UAT 复跑、gapclose、INDEX 改判、收口记录）；汇总见 `inbox/20261129-v035-s5-uat-wip-closure-summary.md`。

## 完成定义

- 各 Track 勾选完整；收口记录与 Spec／Plan／INDEX 状态镜像一致；边界句「≠ 可上线；≠ push」。

## 风险

- 共享栈分时冲突：按 Wave 预约串行；UAT 需 scale 档时先 ensure 水位。

## Wave 结果

| Wave | 状态 | 结果 |
|---|---|---|
| 0 EnvSync | **完成** | `BUILDPLATFORM=linux/arm64 npm run demo:upgrade`；volume 保留；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881` |
| 1a UAT Lean | **完成** | 0124／0125／0126 复跑 **PASS** |
| 1b Close-Docs | **完成** | REQ-0129／0130 → **S5**；收口记录已落盘 |
| 2 UAT Heavy | **完成** | 0119／0122／0117 复跑 **PASS**（串行） |
| 3 AEC Gap | **完成** | AEC-02 钩子闭合；REQ-0127 → **S5**；INDEX **PASS** |
| 4 Consolidate | **完成** | 本文件＋inbox 汇总；INDEX 已回写 0117／0122；0123 停车登记 |

## Track A — S5 UAT 复跑

| ID | 套件 | 复跑结果 | 跑次 |
|---|---|---|---|
| REQ-0124 | query-detail-escape | **PASS**（QDE-05 可选 NOT RUN） | [2026-11-29-kscc-qde](../qa/uat/suites/query-detail-escape/runs/2026-11-29-kscc-qde.md) |
| REQ-0125 | budget-continuity | **PASS**（BC-07 NOT RUN） | [2026-11-29-kscc-budget-continuity](../qa/uat/suites/budget-continuity/runs/2026-11-29-kscc-budget-continuity.md) |
| REQ-0126 | query-bind-blast | **PASS**（R0／QB-01～09） | [2026-11-29-kscc-query-bind](../qa/uat/suites/query-bind-blast/runs/2026-11-29-kscc-query-bind.md) |
| REQ-0119 | integration-mcp-capacity | **PASS**（冒烟＋高压） | [imc](../qa/uat/suites/integration-mcp-capacity/runs/2026-11-29-kscc-imc.md)／[hp](../qa/uat/suites/integration-mcp-capacity/runs/2026-11-29-kscc-imc-hp.md) |
| REQ-0122 | budget-analyst-ux | **PASS**（15 必做臂；BA-12 并发补充臂沿用 PARTIAL） | [2026-11-29-kscc-budget-analyst-ux](../qa/uat/suites/budget-analyst-ux/runs/2026-11-29-kscc-budget-analyst-ux.md) |
| REQ-0117 | access-write-window | **PASS**（R0／01–08；AWW-08 两阶段 7/7） | [2026-11-29-kscc-aww](../qa/uat/suites/access-write-window/runs/2026-11-29-kscc-aww.md) |

## Track B — 开发中收口

| ID | 结果 |
|---|---|
| REQ-0129 | **S5** · [收口](../reviews/2026-11-29-req0129-s5-closure-record.md) |
| REQ-0130 | **S5** · [收口](../reviews/2026-11-29-req0130-s5-closure-record.md) |
| REQ-0127 | **S5** · [收口](../reviews/2026-11-29-req0127-s5-closure-record.md)；AEC-02 钩子 `x-lucy-uat-projection-lag`（仅 test profile） |
| REQ-0123 | **本轮停车／不主张 S5**（计划口径：不收口；另见 Spec v0.6：OQ-3 已裁＝评测域） |

## 非目标

不宣称可上线；不开发 REQ-0128／0120／0121；不 `git push`；不客户 amd64 出包。
