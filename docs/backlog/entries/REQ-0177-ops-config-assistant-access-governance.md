# REQ-0177 配置助手 C2：授权面 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0177` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S0（同步配对Spec头部；既有草稿阶段不因本次文档优化进阶） |
| 目标版本 | v0.45.0（本次优化计划标签） |
| 授权边界 | 仅 Spec 套件评审；未终稿确权；未获开发授权。本条**未入活跃池主表**。Batch 3（2026-12-03）登记。 |

## 来源与目标

经 MCP 管理窄授权角色读范围与行策略（如追加视图给既有问数 Role／Token 所绑角色）；宽包与 `allow.ops` 仍 Admin。

## 期望结果

`lucy_ops_role_apply`／`row_policy_apply`；门禁对齐 REQ-0170。

## 关联

- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-access-governance/suite.md)

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
