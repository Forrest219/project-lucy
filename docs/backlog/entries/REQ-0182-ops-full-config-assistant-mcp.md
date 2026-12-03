# REQ-0182 完整配置助手 MCP（产品线伞形）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0182` |
| 旧草稿撞号 | 曾误用 `REQ-0174-ops-full-config-assistant-mcp`；2026-12-03 Batch 0／TB-N2 改号。总计划「REQ-0174」仍指整实例恢复（待入池），不归本伞形 |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S1（以配对 Program Spec 头部为准） |
| 目标版本 | — |
| 授权边界 | 伞形：**无独立开发授权**。子条 REQ-0175–0178 各自确权与授权。本轮只做 Spec 套件评审。本条**未入活跃池主表**（见 backlog「草稿／评审中」）。Batch 3（2026-12-03）与子条一并登记 |

## 来源与目标

运维需经 MCP 完成核心配置（语义、Wiki、授权角色、Agent／Token），少回管理台。委托人选定完整配置助手目标，并采用分波交付。

## 期望结果

- 产品线宣称规则与共享协议落在 Program Spec。
- 子条分期交付；全绿后方可称完整配置助手就绪。
- 不改写 REQ-0161 Wave-1 出口；门禁引用 REQ-0170。

## 边界

不实现；不含 Infra／K8s／Admin MCP／D4 禁止工具化动作。

## 关联

- [设计](../../design/design-2026-12-03-ops-full-config-assistant-mcp.md)
- [Program Spec](../../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) · [Plan](../../plans/lucy-20261203-ops-full-config-assistant-program-plan.md)
- 子条：REQ-0175／0176／0177／0178
