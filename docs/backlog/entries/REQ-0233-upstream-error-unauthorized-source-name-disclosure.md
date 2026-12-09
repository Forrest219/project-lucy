# REQ-0233：上游语义错误原文向 Agent 透露其未授权的来源名（待裁定）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**草稿**；**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0233` |
| 类型 | `需求`（裁定类：先定是否属最小权限暴露，再决定是否改产品） |
| 优先级 | `P1`（草稿暂记；若裁定为权限暴露则按安全问题另议；不入既有核心分母） |
| 阶段 | `S0`（草稿；无独立 Spec；仅登记占位） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-09 明示「补录进需求台，等待评估」。另待开发授权，禁改运行代码；本条首要产出是**裁定** |

## 来源与背景

- 提出日期 / 来源：2026-12-09，REQ-0173 W1a 跑次的 KScc 真实客户端补充（[跑次报告](../../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md)「其他观察」）。
- 实测（隔离栈 `lucy-w1a-3m2`，候选 `4d98f4c1`）：测试角色 `uat_ks_role_1..4` 只授权 `demo-mysql` 的 `dataforai.superstore_orders`。Agent 调用 `lucy_query` 时钉选来源 `superstore_orders`，维度写未限定名 `region`。
  - Lucy 授权放行：审计 `tables=["dataforai.superstore_orders"]`、`effective_tables_count=1`。
  - 上游语义层报错，错误原文经代理原样返回给 Agent：`Column 'region' is ambiguous: it exists in multiple sources (superstore_orders, superstore_people). Use a qualified name like 'superstore_orders.region' to disambiguate.`，审计 `decision_reason=upstream_error`。
  - `superstore_people` 不在这些 Agent 的授权范围内。三条车道（单路／10 路／20 路）共 11 次出现该错误。
- 透露范围（已观察）：同一连接下未授权来源的名称，以及它含有同名列。是否还会透露其他对象或属性未核。

## 需要裁定的问题

1. **可接受**：来源名不属敏感信息，或同连接来源名本就对该角色可见。则记录口径，本条关闭。
2. **最小权限暴露**：Agent 不应得知其授权之外的来源名。则需评估：未限定字段在钉选单来源时按该来源解析，或在 Lucy 侧先行拒绝；以及上游错误原文在返回前按调用者授权范围裁剪。还须盘点其他上游错误是否同类透露。

## 期望方向（非实现承诺）

- 由委托人裁定 1／2；若为 2，先定位代理转发上游错误的路径（待定位）与上游歧义解析行为，再决定是否开 Spec。
- 与 [REQ-0231](REQ-0231-ops-role-connection-visibility-vs-admin-only-ruling.md)（ops 角色经治理图投影读到未授权连接名）同属「授权外对象名可见」，裁定时可一并考虑口径。

## 非目标与边界

- 不扩大也不收窄任何角色授权；不在裁定前改代理错误处理或语义层解析。
- 不修改 KTX 源码；如需处理，在 Lucy 代理层完成。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 发现与证据：[REQ-0173 W1a 跑次报告](../../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md)；KScc 车道结果 `evidence/kscc/kscc-c1.json`、`kscc-c10.json`、`kscc-c20.json`。
- 相关：[REQ-0231](REQ-0231-ops-role-connection-visibility-vs-admin-only-ruling.md)
- 配对 Spec / Plan：待立项
