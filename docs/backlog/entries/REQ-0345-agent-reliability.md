# REQ-0345 真实 Agent 调用可靠性与回执复核

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0345 |
| 类型 | 跨版本工程治理 · P1 · 不入核心分母 |
| 阶段 | S5｜v1.0 工程合同 SC-01～04 通过，宿主就绪与回执已核验 · [工程验收](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0345/report.md) |
| 授权边界 | 2026-12-28 委托人确认独立治理三项并恢复验证，按该项范围授权查因、实施和复验。保留原始失败和合同，未授权发布、合并主干或接受性能基线。 |

## 来源与背景

- 任务｜复核 REQ-0341 与 REQ-0339 的收口条件。
- 证据｜合法题有 6 轮未发出工具调用，批读判据纠正后仍有原始计时缺口。验证宿主是否真的收到工具、生成请求和可核对结果，分列模型作答与代理执行。 见[专项记录](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)、[远端运行](https://github.com/Forrest219/project-lucy/actions/runs/52285941158)。
- 决定｜继续。先做最小可区分对照，再按本项合同独立判定，不转移原需求阻断。

[Spec](../../specs/lucy-20261228-req0345-agent-reliability-spec.md) · [Plan](../../plans/lucy-20261228-req0345-agent-reliability-plan.md)
