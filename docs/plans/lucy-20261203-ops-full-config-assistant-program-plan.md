# 完整配置助手 MCP 产品线 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 完整配置助手 MCP 产品线 Plan |
| 文档类型 | Plan |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 输出位置 | docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md |

| 字段 | 内容 |
|---|---|
| 稳定 ID | REQ-0182（旧草稿撞号 REQ-0174；总计划 0174＝整实例恢复指代／待入池） |
| 状态 | S1｜v0.1-draft。**本轮仅文档评审，不开发。** 伞形无独立实现步骤。未入活跃池主表。 |
| 关联 Spec | [产品线 Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 关联需求 | [REQ-0182](../backlog/entries/REQ-0182-ops-full-config-assistant-mcp.md) |
| 授权边界 | 草稿评审 ≠ 开发授权。子条各自授权。 |

## 评审期工作

1. 对抗式审阅产品线 Spec 与四波 Spec／Plan／UAT 登记一致性。  
2. 锁定 C1a 范围模型（实例级 vs path 前缀）与工具最终命名。  
3. 跟踪 C1b 前置（L25-11／G30／G31）。  
4. 确认与 REQ-0161／0170 出口不混写。

## 开发授权后的建议顺序

C1a →（并行跟踪）C1b → C2 → C3；0161／0170 接通层与门禁宜先可用。

## 完成定义（伞形）

四波功能合同均收口且测试台 PASS（C1b 若永久放弃须修订产品线 Spec 改宣称规则）后方可叙事「完整配置助手就绪」。≠ 可上线。
