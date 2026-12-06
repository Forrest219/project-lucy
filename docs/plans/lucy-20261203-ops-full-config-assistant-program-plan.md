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
| 状态 | S0｜v0.1-draft。**本轮仅文档评审，不开发。** 伞形无独立实现步骤。未入活跃池主表。 |
| 关联 Spec | [产品线 Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 关联需求 | [REQ-0182](../backlog/entries/REQ-0182-ops-full-config-assistant-mcp.md) |
| 授权边界 | 未终稿确权；未获开发授权；本文件仅评审；子条各自授权 |
| 验收 | 四子 Spec／suite；当前各套件 NOT RUN |

## 目标

评审并锁定「完整配置助手」分波边界、共享协议与宣称规则；协调 C1a–C3 Spec／Plan／UAT 登记一致性。

## 开工前置（伞形）

1. 四子条 Spec 终稿确权（各自）。
2. 子条委托人开发授权（各自；本条不批量授权）。
3. C1b 前置（L25-11／G30／G31／D8）关闭后方可 C1b 实现。
4. [suite-faces.json](../qa/uat/suite-faces.json) 与 INDEX 登记一致。

## 评审期工作

1. 对抗式审阅产品线 Spec 与四波 Spec／Plan／UAT 登记一致性。
2. 锁定 C1a 范围模型（实例级 vs path 前缀）与工具最终命名。
3. 跟踪 C1b 前置（L25-11／G30／G31）。
4. 确认与 REQ-0161／0170 出口不混写。

## 开发授权后的建议顺序

C1a →（并行跟踪）C1b → C2 → C3；0161／0170 接通层与门禁宜先可用。

## 验收

以各子 Spec SC 与子套件为准；伞形宣称仅当四波测试台均为 PASS（C1b 诚实阻塞）。WebUI 面 suites 须浏览器＋计时（见各子 Plan）。

## 风险

| 风险 | 缓解 |
|---|---|
| 用单波 PASS 冒充完整助手 | Program Spec 宣称规则＋门禁 review |
| C1b 前置久未关 | 进度板诚实披露；不顶替语义到其他波 |
| 写权摘要偏离 0161 §5.2.1 | 权威链至 #521；SC-06–08／C1a SC-10 |

## 完成定义（伞形）

四波功能合同均收口且测试台 PASS（C1b 若永久放弃须修订产品线 Spec 改宣称规则）后方可叙事「完整配置助手就绪」。本条收口不表示可上线。