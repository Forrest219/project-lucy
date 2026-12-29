# REQ-0356 空结果时按当前可见字段提示核对筛选维度 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.1-draft |
| 稳定 ID | `REQ-0356` |
| 台账号 | 无 |
| 目标版本 | v0.45.1 |
| 需求台 | [需求正文](../backlog/entries/REQ-0356-empty-result-field-guidance.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · AR-02 · AR-05 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S1｜草案，待独立评审与终稿确权，未获开发授权 |
| 授权边界 | 2026-12-29 委托人指定 v0.45.1 为发布目标，授权起草专题 Spec、Plan 与验收套件。未授权开发或运行验收。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0356-empty-result-field-guidance/suite.md) · SC-01～SC-07 · NOT RUN |

## 目标

仅在普通空查且有可见定义依据时，指出当前字段与可核对的另一字段。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r356)与[联合验证 V3](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 开工前置

1. 复用[Comate 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#comate-20525)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。仅补定义即恢复，或换用字段提示仍无独立收益时，停止扩展建议。
2. 终审明确合同范围、反例和退出条件，结论落入 docs/reviews/ 并回链。S2 确权后仍须另获开发授权，当前只登记以下计划。

## 实施步骤（获授权后）

1. 代理维护者先核查 代理代码目录 webui/server/ 下的 proxy/question-experience.ts 的 buildEmptyResultNextStep 与 proxy/mcp-proxy.ts 的空结果装配。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 先核现有参数中能否取得授权字段关系，再验证严格零行与范围冲突优先级。只在证据充分的普通分支调整建议，保留原工具可达性过滤。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## 验收

套件负责人按[用例](../qa/uat/suites/req0356-empty-result-field-guidance/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录首个正确换列前的重复错列数、实际改查条件及返回行数。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-07 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

错把字段建议当作事实。移除字段提示后须恢复原分类与通用建议，复测行范围冲突。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
