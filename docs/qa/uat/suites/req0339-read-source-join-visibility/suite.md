# UAT-SUITE-REQ0339-READ-SOURCE-JOIN-VISIBILITY

> 2026-12-28 [最新复验](../mcp-inquiry-performance/runs/2026-12-28-req0345/report.md)。REQ-0341 SC-11 校准候选复验通过，SC-12 和 REQ-0339 SC-10 仍 FAIL。原跑次保留。

**FAIL** · [2026-12-28 候选验收](runs/2026-12-28-lean-mcp/report.md)。SC-01～09 来源读取通过，SC-10 [专项实测](runs/2026-12-28-lean-mcp/mip.md)中 MCP 复核为 SEED_ONLY，真实 Agent 失败。[校准复验](../mcp-inquiry-performance/runs/2026-12-28-req0340/report.md)仍未通过。 · [REQ-0341 联合复验](../mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)仍未通过 SC-10。

[REQ-0339](../../../../backlog/entries/REQ-0339-read-source-join-visibility.md) · [Spec](../../../../specs/lucy-20261228-req0339-read-source-join-visibility-spec.md) · [Plan](../../../../plans/lucy-20261228-req0339-read-source-join-visibility-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [INDEX](../../INDEX.md)

来源为 [REQ-0338 纯 MCP 跑次](../req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/report.md)及[三组改前对照](../../../../reviews/2026-12-28-req0339-baseline.md)。验收面为纯 MCP，管理操作仅用于准备角色、授权及发布。10 项均必做，归档于本目录 `runs/<日期与标识>/report.md`。逐项记录条件、原始失败、正反对照、调用次数、计时、恢复及判定。

因逐目标授权涉及权限热路径，采用 `mip linked`。须关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) 对应真实跑次。检查选择器放行不构成性能实测。
