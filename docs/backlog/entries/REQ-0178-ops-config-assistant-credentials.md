# REQ-0178 配置助手 C3：凭证面 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0178` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S1 |
| 目标版本 | — |
| 授权边界 | 仅 Spec 套件评审；未终稿确权；未获开发授权。本条**未入活跃池主表**。Batch 3（2026-12-03）登记。 |

## 来源与目标

经 MCP 管理 Agent 绑定与 Token 签发／吊销；高危与首次写权转换对齐 REQ-0161／0170。

## 期望结果

`lucy_ops_agent_apply`／`lucy_ops_token_issue`；证据无明文。

## 关联

- [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-credentials-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-credentials/suite.md)
