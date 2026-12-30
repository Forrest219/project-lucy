# REQ-0356 空结果时按当前可见字段提示核对筛选维度 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0356` |
| 台账号 | 无 |
| 验收夹具 | [lean](../qa/uat/suites/req0356-empty-result-field-guidance/fixtures.md) · 复用已有具名卷，小批量自建隔离数据 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 需求台 | [需求正文](../backlog/entries/REQ-0356-empty-result-field-guidance.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S5｜SC-02 委托人复核改判通过，功能合同已收口 |
| 授权边界 | 2026-12-29 委托人批准按 v0.45.1 统一范围启动开发并执行验收；2026-12-30 委托人复核 SC-02 原始答复后批准改判 PASS 并独立合入 `main`。仅限功能合同收口，未授权发布或变更客户环境。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0356-empty-result-field-guidance/suite.md) · SC-01～SC-09 · PASS · [跑次](../qa/uat/suites/req0356-empty-result-field-guidance/runs/2026-12-30-codex-round3.md) |

## 目标

仅在普通空查且有可见定义依据时，指出当前字段与可核对的另一字段。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-empty-result-field-guidance-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r356)与[联合验证 V3](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 评审依据

同源同词换列得到 0／41 行。现有普通零行建议由固定文本组成，摘要只留前八项且不含值。由此只冻结有可见依据时的提示选择，不主张减少了几次调用。详见[离线复核](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)。

## 开工前置

1. 复用[Comate 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#comate-20525)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。仅补定义即恢复，或换用字段提示仍无独立收益时，停止扩展建议。
2. 以独立终审确认的范围、反例和退出条件为准。实施须另获开发授权。

## 实施步骤（获授权后）

1. 代理维护者先核查 webui/server/ 下的 proxy/question-experience.ts 的 buildEmptyResultNextStep 与 proxy/mcp-proxy.ts 的空结果装配。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 核对改写前去值摘要、来源与当前用户筛选列边界，普通提示去掉不相关业务示例。另核初始化指导如何消费已获授权的字段描述，禁止从字段暴露摘要猜关系或隐式读取。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## 验收

套件负责人按[用例](../qa/uat/suites/req0356-empty-result-field-guidance/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录首个正确换列前的重复错列数、实际改查条件及返回行数。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-09 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

错把字段建议当作事实。移除个性化提示后须恢复原分类与中性建议，复测行范围冲突。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
