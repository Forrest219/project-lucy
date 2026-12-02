# UAT-SUITE-BUDGET-CONTINUITY — 2026-11-28 PASS

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-BUDGET-CONTINUITY`／v1.0 |
| 日期 | 2026-11-28（Asia/Shanghai） |
| 执行 | Cursor Agent（脚本臂）＋ Claude Code 2.1.332（BC-07） |
| 环境 | lean demo `compose-lucy-1`；WebUI `:55176`；MCP `:57881` |
| gitSha | `84320909` dirty（含 REQ-0125 自动续窗＋审计／`_meta` 披露修复） |
| digest | `sha256:be1945c5…`（跑次登记时 `project-lucy:demo`） |
| 判定 | **PASS**（必做全绿；可选臂见下） |
| ≠ | 功能合同收口（S5）；≠ 可上线；≠ QDS ST-03 整套 PASS |

## 用例结果

| ID | 结果 | 证据 |
|---|---|---|
| UAT-BC-R0 | **PASS** | health `ok`／`ktx=ready`／`gitSha=84320909` |
| UAT-BC-01 | **PASS** | 脚本：`uat_perf_028` 同 session 70×`lucy_query`，61–70 全 ok；账本 `continuations=1`，`window_id=1`。[inbox smoke](../../../../../../inbox/2026-11-28-req0125-demo-auto-escape-smoke.json) · [verification](../../../../../../inbox/2026-11-28-req0125-demo-verification.md) |
| UAT-BC-02 | **PASS** | 第 61 次 `_meta.lucy.budgetAutoEscape={applied:true,rounds:[{mode:continue,ok:true}]}`；`access_log.args_summary` 同步含 `budgetAutoEscape`＋`budgetContinuation`（同 smoke／verification） |
| UAT-BC-07 | **PASS** | Claude Code 单进程：`uat_perf_034`，轨迹 `lucy_query=79`，`continue`／`begin`＝0；审计同 session 79；`budgetAutoEscape` 1 行；业务结论表成交。[VERDICT](../../../../../../inbox/req0125-claude-xcheck/VERDICT.md) · [trajectory](../../../../../../inbox/req0125-claude-xcheck/fg65-trajectory.jsonl) |
| UAT-BC-03 | **NOT RUN** | 可选；续档上界硬停未单开 demo 敌对臂 |
| UAT-BC-04 | **PASS（旁证）** | 可选；显式 continue 回归＝`UAT-SUITE-BUDGET-ANALYST-UX` BA-12＋既有 escape 套件；本跑次未重开 |
| UAT-BC-05 | **PASS（单测）／demo NOT RUN** | 可选；`question-budget-auto-escape.test.ts` SC-BC-05 绿；demo 未翻 `LUCY_BUDGET_AUTO_ESCAPE=0` |
| UAT-BC-06 | **NOT RUN** | 可选；runaway 上界敌对臂未开 |
| UAT-BC-08 | **PASS（文档）** | Spec §5 画像表已锁 |

## 修复随验证合入

首轮脚本臂已触顶续窗（账本 `continuations=1`）但审计键被 `summarizeArgsForAudit` 覆盖、成功路径未挂 `_meta`。已修 `preserveBudgetAuditArgs`＋allow 路径 `_meta.lucy.budgetAutoEscape`，缓存 `demo:upgrade` 后复验。

## 备注

- `claude -c` 会新开 MCP session，预算桶重置；BC-07 必须单进程。
- 后台 nohup 长会话易中断；BC-07 用前台执行。
