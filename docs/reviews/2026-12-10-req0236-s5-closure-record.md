# REQ-0236 Hive 分区明细查询恢复 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0236 Hive 分区明细查询恢复 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2→v1.3](../specs/lucy-20261210-hive-partition-detail-recovery-spec.md) · [Plan](../plans/lucy-20261210-hive-partition-detail-recovery-plan.md) · [正式跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md) · [CR 复核](./2026-12-10-req0236-recovery-code-review.md) · 委托人 `mip exempt` 与推进 S5 授权 |
| 适用范围 | `REQ-0236` 功能合同 S5（scoped P0）。≠ 可上线；≠ REQ-0237；≠ LUCY-017 销项 |
| 输出位置 | `docs/reviews/2026-12-10-req0236-s5-closure-record.md` |

## S5 准入三条

| # | 条件 | 证据 |
|---|---|---|
| 1 | 测试台必做套件实测 | INDEX：`PASS WITH FINDINGS`（scoped REQ-0236）；[正式跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md) |
| 2 | `runs/` 落盘 | `docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/` |
| 3 | 收口记录 | 本文 |

## 收口范围（scoped P0／REQ-0236）

- **计入**：SC-01–SC-06／HDR-01–06；委托人 2026-12-10 裁定的 `mip exempt`（不要求 UAT-MIP／MCP-PERF／`optimization-ab`）。
- **剔出**：HPT-01–08／REQ-0237（仍 BLOCKED，不在本条分母）。
- **候选**：镜像 `project-lucy:uat-0236-hive-candidate`，源 SHA `3445b52b30f276755dd69239c9cc8fb1755a727e`。

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| HDR-01 | SC-01 | PASS | 同形三臂逐行对账 |
| HDR-02 | SC-02 | PASS | 发布失配红绿与恢复 |
| HDR-03 | SC-03 | PASS | 权限负控与合法查询 |
| HDR-04 | SC-04 | PASS WITH FINDINGS | 恢复五字段；日期 `fix_input` 缺口见 Findings |
| HDR-05 | SC-05 | PASS WITH FINDINGS | 行数／守卫／兼容功能回归；宽行临界见 Findings |
| HDR-06 | SC-06 | 条件核对 | 未新增授权写；HDR-03 已覆盖权限夹具写窗 |

→ **`REQ-0236` 升 S5**。

## Findings

| ID | 说明 | 处置 |
|---|---|---|
| F-01 | Doris 日期转换错误仍提示 `retry_same_request`，缺 `fix_input` | 记 Findings；不挡本条 S5；另排修复时再验 |
| F-02 | RCD-F03 真实宽行临界未验 | 归 0221 FUP 余量；非 0236 规划器合同 |
| F-03 | LUCY-017 客户现场根因仍单列 | 不在本条出口；保留未销项 |
| F-04 | 内部异常臂 SKIPPED | 候选无 REQ-0235 D2，按 Spec |

## 委托人确认

- 2026-12-10：裁定本条豁免 UAT-MIP／MCP-PERF／`optimization-ab`。
- 2026-12-10：授权按本文 scoped P0 将开发台推进至 S5。

## 声明

功能合同收口 ≠ UAT 整套（含 0237）无缺口 ≠ 可上线 ≠ 客户现场已恢复。REQ-0237 与发版取证另议。
