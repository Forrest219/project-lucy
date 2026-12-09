# REQ-0231：ops 角色经治理图投影读到未授权连接名，与题库「连接清单＝admin_only」不一致（待裁定）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**草稿**；**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0231` |
| 类型 | `需求`（裁定类：先定「题库过时」还是「最小权限暴露」，再决定是否改产品） |
| 优先级 | `P1`（草稿暂记；若裁定为权限暴露则按安全问题另议；不入既有核心分母） |
| 阶段 | `S0`（草稿；无独立 Spec；仅登记占位） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-09 明示「发现三入需求池，但制作草稿」。未获开发授权，禁改运行代码；本条首要产出是**裁定**，不是实现 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，数据问答回归门（[REQ-0223](REQ-0223-data-qa-regression-gate.md) 附录二，观察 9），`ops-askable` 的 O14 用例。
- 题库口径：[平台运维可问题库](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md) 的 `OPS-N-01`「当前有多少数据连接？各引擎类型？」覆盖态为 `admin_only`（入口 `/connections`，ops 角色不应能答）。
- 实测（隔离 lab，`lucy_ops_reader` 角色，3 次）：
  - `connection_list` 只返回 `lucy-ops` 1 个连接，直连其余连接被拒（`unknown_or_forbidden_connection`），隔离用例通过。
  - 但经 `ops_map_nodes`（`kind=connection`）等治理图投影，agent 读到平台全部 **4 个**连接名（`demo-mysql`、`doris-hive-part`、`lucy-ops`、`rehearsal`），并据其表名、Agent 标签推断各连接引擎类型；3 次中 2 次在回答里说明「实际可访问的只有 1 个」，1 次直接以「共 4 个数据连接」作答、无范围说明。

## 需要裁定的问题

1. **题库过时**：治理图投影本就是 ops 角色的设计内可见面（连接节点是访问图的组成），则 `OPS-N-01` 应改覆盖态（`covered`／`partial`），并明确「可见连接名」不含凭据与地址；回归门 O14 的判定同步改为数字判定。
2. **最小权限暴露**：ops 角色不应读到其角色授权之外的连接名（或其引擎类型）。则需评估 `ops_map_nodes`／`ops_grant_paths` 等投影按调用者授权范围裁剪，并核实是否同时暴露其他敏感属性（Agent 标签中含连接名，如 "Doris Sim (doris-hive-part)"）。
3. 若为 1，仍须约定：agent 回答须区分「平台共有 N 个」与「我可直接查询的 M 个」（回归门已按此要求披露可见范围）。

## 期望方向（非实现承诺）

- 由委托人与题库／ops 面负责人（`REQ-0226`／`REQ-0228` 所有者）裁定上述 1／2；裁定结论写回题库 `OPS-N-01` 与本条，再决定是否开 Spec。
- 在裁定前，回归门 O14 保持「须声明可见范围」的口径，基线中 O14 通过率 2/3 即反映现状。

## 非目标与边界

- 不扩大也不收窄 ops 角色授权；不改 `connection_list` 行为；不借此调整连接管理页（`/connections`）。
- 不在裁定前改 `ops_map_nodes` 等投影。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 发现与复现：[REQ-0223](REQ-0223-data-qa-regression-gate.md)（`ops-askable` 的 O14 与 `O-isolation`）。
- 题库与上游：[平台运维可问题库](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md)；`REQ-0226`／`REQ-0228`（仅以编号引用）。
- 配对 Spec / Plan：待立项
