# REQ-0177 配置助手 C2：授权面 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0177` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S3（v0.4，2026-12-25 委托人批准 S3 开发；Wave-1 现网安全盲区已封堵） |
| 目标版本 | v0.45.0（计划标签） |
| 授权边界 | 2026-12-25 已获 S3 开发授权，工程核验见 [Wave-3](../../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md)。正式 UAT NOT RUN，本轮只修订文档。 |

## 来源与目标

经 MCP 管理窄授权角色读范围与行策略（如追加视图给既有问数 Role／Token 所绑角色）；宽包与 `allow.ops` 仍 Admin。

## 期望结果

目标为 `gov_role_apply`／`gov_row_policy_apply`。助手需自身授权与有效委托，高危动作由所有者在 WebUI 办理。

## 关联

- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-access-governance/suite.md)

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
