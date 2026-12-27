# UAT-SUITE-AUTO-JOIN-INFERENCE

| 字段 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-AUTO-JOIN-INFERENCE` |
| 覆盖需求 | REQ-0116，v0.45.0 AI-W2 |
| 对应 Spec | [自动关联推断](../../../../specs/lucy-20261126-auto-join-graph-inference-spec.md) |
| 对应 Plan | [实施计划](../../../../plans/lucy-20261126-auto-join-graph-inference-plan.md) |
| 验收面 | `strict`，WebUI、管理 API、纯 MCP。MIP linked，按[实现复核](../../../../reviews/2026-12-27-req0116-implementation-review.md)关联[问询性能套件](../mcp-inquiry-performance/suite.md)受影响场景 |
| 夹具与用例 | [fixtures](fixtures.md) · [cases](cases.md) |
| 当前状态 | FAIL，[候选实测](runs/2026-12-27-aj-adpp.md)，AJ-01–10 功能场景通过，[同模型复验](runs/2026-12-27-agent-comparison.md)中 Agent 会话 6 个正确、5 个失败、4 个未核实，稳定性通过，未达 S5 |

先执行 AJ-R0，确认 Day-0 主路径可用。随后按 AJ-01–AJ-10 检查正反例、回滚及恢复。每次记录候选 SHA、镜像摘要、独立 Compose 项目和运行时刻，封存脱敏证据到 runs。保留失败与复测。缺少必需环境记 BLOCKED，产品缺陷记 FAIL，未执行记 NOT RUN。全部必做项实测通过并有证据才可收口。WebUI 必须真实前台浏览器，单测与 API 不代替。纯 MCP 对照记录同镜像、同身份、同数据的结果、调用数、成功与错误、端到端耗时。
