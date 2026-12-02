# UAT-SUITE-BUDGET-CONTINUITY — 用例

| ID | 对应 SC | 必做 | 步骤摘要 | 通过条件 |
|---|---|---|---|---|
| UAT-BC-R0 | — | 是 | demo healthy；MCP `:57881` 可 `initialize`；`LUCY_BUDGET_AUTO_ESCAPE` 默认开 | health ok＋ready；工具列表含 `lucy_query` |
| UAT-BC-01 | SC-BC-01 | 是 | 同 Token／同 MCP session 连续 ≥70 次 `lucy_query`，客户端**不**调 continue／begin | 第 61+ 次仍成交；账本 `continuations≥1` 或等价换窗 |
| UAT-BC-02 | SC-BC-02 | 是 | 检查触顶成交那次的响应 `_meta.lucy.budgetAutoEscape` 与 `access_log.args_summary` | `applied=true` 且 `rounds` 含 `mode=continue` 或 `new_question` |
| UAT-BC-07 | SC-BC-07 | 是 | 真实 Claude Code 单进程长问询；硬约束禁止显式 continue／begin；目标 ≥65 次 `lucy_query` | 轨迹 continue／begin＝0；审计同会话过 60；最终业务答复成交 |
| UAT-BC-03 | SC-BC-03 | 否 | 续档＋new_question 上界用尽 | 硬停信封；不再自动重试；非 ACL |
| UAT-BC-04 | SC-BC-04 | 否 | 显式 `lucy_continue_question` 仍可用 | 与 P1-74／REQ-0122 兼容（可旁证 BA-12／单测） |
| UAT-BC-05 | SC-BC-05 | 否 | demo 设 `LUCY_BUDGET_AUTO_ESCAPE=0` 后同桶第 61 次 | 得 `question_budget_exhausted`（单测可旁证） |
| UAT-BC-06 | SC-BC-06 | 否 | runaway：自动续窗不得突破续档／new_question 上界 | 上界后硬停 |
| UAT-BC-08 | SC-BC-08 | 否 | 画像核对（文档） | Spec §5：问数方 ↑；运维方 ↓ 有 D4 补偿 |
