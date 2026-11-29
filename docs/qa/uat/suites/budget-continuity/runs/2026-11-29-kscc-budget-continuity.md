# UAT-SUITE-BUDGET-CONTINUITY — 2026-11-29 PASS

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-BUDGET-CONTINUITY 复跑跑次（2026-11-29 kscc） |
| 文档类型 | Test Report（UAT 跑次记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29 |
| 撰写人 | kscc（UAT-Lean-A） |

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-BUDGET-CONTINUITY`／v1.0 |
| 日期 | 2026-11-29（Asia/Shanghai） |
| 执行 | kscc agent（UAT-Lean-A）；脚本臂复跑，BC-07 可选交叉臂未开 |
| 环境 | lean demo `compose-lucy-1`；WebUI `:55176`；MCP `:57881` |
| gitSha | `ec66aa769f74fa07ada9a8e6fb83fee802b0a8dc`（dirty；health 报 `gitDirty=true`） |
| 跑次性质 | 已收口 S5 套件**复跑**（回归确认）；≠ 新增功能合同收口；≠ 可上线 |
| 判定 | **PASS**（必做 R0／BC-01／BC-02 全绿；BC-07 NOT RUN） |
| 证据 | [inbox/20261129-bc-evidence.json](../../../../../inbox/20261129-bc-evidence.json)（无 Bearer，仅 token 名＋sha256 前 12 位） |

## 用例结果

| ID | 结果 | 证据 |
|---|---|---|
| UAT-BC-R0 | **PASS** | `/api/health` `ok=true`、`status=ok`、`gitSha=ec66aa769f74…`、`ktxRuntime.ready=true`；MCP `initialize` 取得 `mcp-session-id`（`f6f260dd…`，len 36）；`tools/list` 12 个工具含 `lucy_query`。自动续窗开关保持默认（未设 `LUCY_BUDGET_AUTO_ESCAPE=0`） |
| UAT-BC-01 | **PASS** | 同一 MCP session（`mcp-session-id=f6f260dd…` 全程复用）＋同 token `uat_perf_028`（`sha256:932272c02…`）连续 **70 次** `lucy_query`（`demo-mysql`／`superstore_orders`／`total_sales`），**70/70 成交**，第 61–70 次全 ok；客户端全程未调用 `lucy_continue_question`／`lucy_begin_question`（evidence `explicitContinueOrBeginCalls=0`，脚本无该调用路径）。审计窗口（14:49:44Z–14:50:34Z）`lucy_query` 恰 70 行、`outcome` 全 `ok`、单一 `lucy_session_id=f6f260dd-b`。自动续窗换窗＝审计 `budgetSnapshot.eventKind=continuation_rollover`（等价换窗证据） |
| UAT-BC-02 | **PASS** | 第 **61** 次（触顶成交那次）响应 `_meta.lucy.budgetAutoEscape={applied:true,rounds:[{mode:"continue",ok:true}]}`（evidence `crossing.callIndex=61`）；审计同刻行 `access_log` id=4084575（14:50:28.259Z）`args_summary` 同步含 `budgetAutoEscape{applied:true,…}`＋`budgetContinuation{applied:true,windowId:1,round:0}`＋`budgetSnapshot{eventKind:continuation_rollover,exhaustedBy:calls,calls:60,maxCalls:60,windowId:0,continuations:0}`。审计核对方式：`docker cp` 只读拷贝 `audit.sqlite`＋本机 sqlite3 查询（admin API 登录未用：mip-uat-admin 凭据与本 demo 管理员不匹配，不属产品问题） |
| UAT-BC-07 | **NOT RUN** | 可选交叉臂。本机无真实 Claude Code CLI 二进制（shell `claude` 为 alias → `kscc`；`/usr/local/bin`、`/opt/homebrew/bin`、`~/.claude/local` 均无 claude 可执行）。按本次任务说明记 NOT RUN，不以 kscc 单进程冒充 Claude Code |
| UAT-BC-03/04/05/06/08 | NOT RUN（可选） | 本次复跑范围限必做三条；可选臂未开（与 2026-11-28 跑次口径一致，不回填） |

## 与 2026-11-28 跑次差异

- 无产品回归指纹：三条必做臂全部按原通过条件复现。
- 审计核对方式由 admin API 改为容器审计库只读拷贝查询（本机 mip-uat-admin 凭据与 demo 管理员不匹配；不影响证据效力，均为 `access_log` 原行数据）。

## 备注

- 脚本：`inbox/20261129-bc-run.mjs`（临时文件，按 inbox 约定可清理）。
- 判定口径遵守 suite.md：成交＝计费 `lucy_query` 返回事实行；未用显式逃生；同桶＝同 MCP session。
