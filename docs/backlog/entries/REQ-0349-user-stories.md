# REQ-0349 用用户故事指导产品迭代

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0349 |
| 类型 | 概念 · 产品工作方法 |
| 阶段 | S0，跨版本参考，未指定版本 |
| 范围 | 需求发现、取舍、评审与复验。仅文档，不新增产品功能、授权、排期或发布门禁 |

## 来源与背景

- 任务　2026-12-28 委托人提出，用完整用户故事指导后续产品能力迭代。首例从 Lucy MCP 的一次查询出发，经 Moz 加工与调度，最终回到业务决策。
- 证据　[四类画像](../../governance/user-personas.md)明确了服务对象，[Live Report 设计 §4](../../design/design-agent-live-report.md)已有专项叙事，[用户旅程剧本](../../qa/suite-user-journey.md)可指导测试。跨模块评审还需要把同一项业务任务和多条需求联系起来。首例采用合成数据，实际收益待验证。
- 决定　继续。用[故事库](../../stories/README.md)串联既有材料。下次评审请参与者从一条候选需求指出受益人、改变的步骤、保留的路径和可推翻预期的结果。若现有故事能解释该任务，直接复用。

## 首次应用

[LUS-001](../../stories/LUS-001-query-to-daily-analysis.md) 对应 project-moz 的 US-054 和 S-005。以次日新会话能否用更新后的结果做判断检验整体价值。各项能力的范围与验收仍回原需求，发现独立缺口先按[问题验证](../../governance/spec-and-ledger-governance.md#problem-validation)处理。

[返回常青需求池](../README.md)

[LUS-001 联合计划](../../roadmap/lucy-20261228-lus001-joint-iteration.md) · P0-1～6 · REQ-0350～0352 · T1～T7。仅关联用户价值与复验，原合同、阶段和授权保持不变。
