# UAT-SUITE-REQ0331-AUDIT-SOURCES fixtures

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v1.0 |
| 需求 | REQ-0331 |
| 测试结果 | FAIL |

[Spec](../../../../specs/lucy-20261227-req0331-audit-sources-spec.md) · [Plan](../../../../plans/lucy-20261227-req0331-audit-sources-plan.md) · [UAT](suite.md) · [用例](cases.md) · [夹具](fixtures.md)

lean 档。隔离 Docker Compose 项目、一次性合成令牌和临时库，初始基线 3da0b0fcc，第三轮集成与第四轮冻结验证均基于 2e89cb9e7。真实 Lucy 代理、回环模拟上游，授权 superstore_orders 和 superstore_people，拒绝未授权表。重启实验在专用卷或私有临时目录跨进程复用同一数据库。MIP 另用独立 Compose、真实 KTX 及数据库，凭据不入库。

[独立 CR](../../../../reviews/2026-12-27-req0331-r4-cr.md) · [跑次](runs/2026-12-27-r4/report.md)。S4.2，UAT FAIL。审计和参数恢复通过，真实 Agent 对照与候选各通过 13/15 个会话。两组纯 MCP 首批哨兵通过、复测均失败，未收口。
