# UAT-SUITE-AGENT-WORKSPACE-DASHBOARDS — 加工空间与看板托管

| 字段 | 值 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-AGENT-WORKSPACE-DASHBOARDS` / v1.0 |
| 关联需求 | [REQ-0304](../../../../backlog/entries/REQ-0304-agent-workspace-and-dashboard-hosting.md) · [Spec](../../../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) · [Plan](../../../../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) |
| 当前状态 | **NOT RUN**（S2，终稿已确权，未获开发授权，无运行证据） |
| 用例与环境 | [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |
| 验收面 | MCP、API、WebUI，strict，MIP linked |

## 准入与退出

S2 已完成，执行前另需独立开发授权、实现和环境核对。当前仅定义用例。首轮先验证 W-R0、W-01 至 W-05 及 W-09～11 的合法链及拒绝对照，再执行全部场景（W-R0 与 W-01～14）。两种 MCP 客户端各自完成四表两层视图、发布、自动更新和撤权。完整退出需 SC-01–36、E1–E27、恢复演练和专项证据均可复核。缺失、失败和未执行分别保留。

## 性能与证据

关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) 的 R0、01、04–08 等适用场景，按其档位、真实 Agent、样本、预算和独立复算规则执行。对比同一环境、相同题目和授权下关闭扩展与启用提取的问数，覆盖认证、合法、拒绝、撤权恢复及混合并发。记录局部各 10 次 RTT、上游调用数、错误和资源释放。局部结果不替代专项，缺正式基线时如实标记。

未来按跑次保存候选提交、镜像摘要、授权及配置指纹、真实客户端、浏览器计时和 API 计时、事件次序、任务代次、脱敏回执及最终判定。禁止保存凭据、原始 SQL、数据行及未脱敏网络记录。独立记录失败、修复与复验，回填 INDEX 和 e2e 台账。

[终审记录](../../../../reviews/2026-12-27-req0304-s2-independent-review.md)。文档通过不改变测试台判定。
