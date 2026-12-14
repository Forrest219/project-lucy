# REQ-0182 完整配置助手 MCP（产品线伞形）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0182` |
| 旧草稿撞号 | 曾误用 `REQ-0174-ops-full-config-assistant-mcp`；2026-12-03 Batch 0／TB-N2 改号。总计划「REQ-0174」仍指整实例恢复（待入池），不归本伞形 |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S0（同步配对Spec头部；既有草稿阶段不因本次文档优化进阶） |
| 目标版本 | v0.43.0（C1a 先行）／v0.45.0（C1b／C2／C3 闭环） |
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
- 子条：REQ-0175（`v0.43.0`）／REQ-0176／REQ-0177／REQ-0178（`v0.45.0`）

## 2026-12-13 分期拆波

按委托人批准的无头运维 `0.43 / 0.45 / 0.50+` 分期架构切分，C1a（`REQ-0175`）提档至 `v0.43.0` 与 `REQ-0264` 组成 P0 无头运维先行闭环，C1b／C2／C3 保留在 `v0.45.0`；完整配置助手宣称规则不变；仅文档优化，各条仍为 S0、UAT NOT RUN。

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
