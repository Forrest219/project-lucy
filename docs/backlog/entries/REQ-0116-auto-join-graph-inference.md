# REQ-0116 自动 Join Graph 推断与辅助标注

| 元数据 | 内容 |
|---|---|
| 类型与优先级 | 需求，P1，CoModel |
| 目标版本 | [v0.45.0](../../releases/v0.45.0-scope.md) AI-W2，含基数、重复汇总风险提示 |
| 阶段 | S4.2，本地镜像保留主表行，[执行语义与同模型复测](../../qa/uat/suites/auto-join-inference/runs/2026-12-27-execution-fix.md)中真实 Agent 验收仍未通过。验收进度见下方 UAT |
| 关联 | [Spec](../../specs/lucy-20261126-auto-join-graph-inference-spec.md) · [Plan](../../plans/lucy-20261126-auto-join-graph-inference-plan.md) · [UAT](../../qa/uat/suites/auto-join-inference/suite.md) |

## 用户任务

治理人员在表详情的「关联」页中核对推荐的目标表、两端列、关系方向和依据，识别一对多可能导致的重复汇总，再决定采纳或忽略。已配置关系、原有候选与手工治理路径继续可用。问数方只消费已发布的关系，纯 MCP 用户无须打开管理台。

## 边界

优先使用显式外键，补充成功查询的等值关联和同型命名线索。复用 [REQ-0199 D6](../../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md) 的已暴露字段画像。缺证据时保留未知，避免把样本内唯一当作物理约束。仅限同连接，不跨库联邦、不自动发布、不替上游编译器改写聚合。
