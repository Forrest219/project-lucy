# UAT-SUITE-REQ0331-AUDIT-SOURCES suite

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v1.0 |
| 需求 | REQ-0331 |
| 测试结果 | FAIL |

[Spec](../../../../specs/lucy-20261227-req0331-audit-sources-spec.md) · [Plan](../../../../plans/lucy-20261227-req0331-audit-sources-plan.md) · [UAT](suite.md) · [用例](cases.md) · [夹具](fixtures.md)

按 SC-01–09 验收。首批覆盖 AS-01–03，再做故障、恢复和兼容。纯 MCP 直接经 HTTP 客户端访问代理，不要求 WebUI。不得以 HTTP 200、空结果或主记录存在判通过。代码审查、功能实测与性能分级分别取证。

关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) PR 档，核实共享审计改动的影响。记录同环境同身份冷暖 RTT、上游调用、并发和拒绝。保留所有首败和免检记录。没有合格基线时不宣称性能达标。

[独立 CR](../../../../reviews/2026-12-27-req0331-r4-cr.md) · [跑次](runs/2026-12-27-r4/report.md)。S4.2，UAT FAIL。审计和参数恢复通过，真实 Agent 对照与候选各通过 13/15 个会话。两组纯 MCP 首批哨兵通过、复测均失败，未收口。
