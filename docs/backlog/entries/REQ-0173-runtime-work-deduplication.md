# REQ-0173 · Lucy 运行路径的重复计算与读取治理

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0173 |
| 类型 | 性能优化 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | v0.40.0 |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |

0.40 全库排查在问数护栏、语义依赖、MCP 目录描述索引和启用表页面确认了重复工作。外部目录、使用概况完整明细和 Ops 批处理列入第二批，使用各自的规模夹具及功能对照。七条路径及局部并压由本项独立判定。最终候选的共用证据可与 REQ-0171／0172 关联。

[Spec](../../specs/lucy-20261202-runtime-work-deduplication-spec.md) · [Plan](../../plans/lucy-20261202-runtime-work-deduplication-plan.md) · [UAT](../../qa/uat/suites/runtime-work-deduplication/suite.md) · [执行用例](../../qa/uat/suites/runtime-work-deduplication/cases.md) · [常青需求池](../README.md)

