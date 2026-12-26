# UAT-SUITE-QUERY-FILTER-FIELD-VALIDATION · 查询过滤字段与非列误用

| 元数据 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-QUERY-FILTER-FIELD-VALIDATION` |
| 覆盖需求 | REQ-0291 · [Spec](../../../../specs/lucy-20261224-query-filter-field-validation-spec.md) · [Plan](../../../../plans/lucy-20261224-query-filter-field-validation-plan.md) |
| 范围 | 纯 MCP、上游计数及审计读回。mip local，局部字段判断与反馈，不改变权限规则。若涉及权限热路径或跨请求放大则切换至 [UAT-MIP](../mcp-inquiry-performance/suite.md) |
| 环境 | 隔离 Docker `lean`，见[夹具](fixtures.md)和[必测用例](cases.md) |
| 历史资料 | [脱敏索引](evidence.md) · [合同评审](../../../../reviews/2026-12-24-req0291-contract-review.md) |
| 跑次 | [2026-12-24 · PASS](runs/2026-12-24-codex-lean/report.md) · [测试台](../../INDEX.md) |

2026-12-24 立套件。按[委托人确权记录](../../../../reviews/2026-12-24-req0291-contract-review.md)对应的 v0.2 合同复验，第二批仅登记。历史报告仅覆盖其中部分分支，未作为本套件跑次。按用例保留候选提交、镜像、环境、角色类别、脱敏输入、期望与实测、首败和复验。未执行与环境阻塞分别标明。必测缺证不得以可选缺口结案。
