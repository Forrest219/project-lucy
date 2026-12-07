# REQ-0192 QLA r4 — 干净候选双档复验

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0192 QLA r4 干净候选双档复验报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [收口计划 v1.1](../../../../../../plans/lucy-20261207-req0192-s5-closure-plan.md)；[suite.md](../../suite.md)；[qla-r3](../2026-12-06-cursor-qla-r3/report.md)；本跑次 `evidence/` |
| 适用范围 | `REQ-0192` 在干净候选 `d24b6c2f` 上的 r4 复验。委托人 2026-12-08 裁定「改跑 r4；接受 kscc」 |
| 输出位置 | `docs/qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md` |

| 项 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY`（`faces=[mcp]`） |
| 环境 | 隔离项目 `lucy-uat-qla-r4`。WebUI `http://127.0.0.1:55214`，MCP `http://127.0.0.1:57914/mcp`，MySQL `127.0.0.1:53314`。未改 `compose-lucy-1`（55176／57881）和 `project-lucy:demo` |
| 候选 | `project-lucy:qla-r4` `sha256:d4619f9a43044dfa56a17d98c8b12b65025cfecd82ece500b824f7647d4528e2`。`/app/BUILD_REVISION=d24b6c2f6a2c187ddaa0a0c3af8c29de76b8647e`。`/api/health` `gitDirty=false`，`ktxRuntime.ready=true` |
| 冒烟脚本 | 宿主工作区未提交副本，`shasum -a 256` = `f93cbe3cf2d6ac5dadc2ba8a9034c0e45e52102a277039fc463b53e7036fe822`。镜像内同路径脚本哈希 `8fba43527b91436dc3115bc5802ed9e41b6fda5f639a5274e89d2666720934d5`。判定用的是宿主副本 |
| 总判 | **PASS WITH FINDINGS** |

## 用例

| 用例 | 判定 | 证据 |
|---|---|---|
| QLA-R0 | **PASS** | health `gitSha=d24b6c2f6a2c187ddaa0a0c3af8c29de76b8647e`，`gitDirty=false`，`ready=true`。MCP `configured`。Role `uat_qla_r1_exact` 只授 R1 六工具于 `demo-mysql.dataforai` 的三张 superstore 表。两枚 Agent：`uat_qla_r4_interactive`、`uat_qla_r4_integration`。`evidence/r0-health.json` |
| QLA-01 | **PASS WITH FINDINGS** | interactive 冒烟 **exit=1**（19 项里 16 pass、3 fail）。`limitCapped`：`defaultLimit=100`，`effectiveLimit=1000`，`maxLimit=1000`，schema 两处 `maximum=1000`。失败项只有 `toolSurface`、`toolSchemas`、`beginQuestion` |
| QLA-02 | **PASS WITH FINDINGS** | integration 冒烟 **exit=1**，同样 16 pass、3 fail。`limitCapped`：`effectiveLimit=10000`，`maxLimit=10000`，schema `maximum=10000`。`midTierProbe`：`requestedMidLimit=2500` → `effectiveLimit=2500`，`passed=true`。失败项相同 |
| QLA-03 | **PASS** | 安全臂双档全 pass：`forbiddenToolRejected`（`tool_absolute_deny:sql_execution`）、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`。载体：委托人接受 kscc。`kscc` `glm-5.3-flash`，exit=0，`duration_ms=13480`，`num_turns=6`。四区订单数 Central South 232／East 371／Northeast 213／Southwest 184。审计 id 56–63：`initialize` → `tools/list` → `lucy_catalog` → `lucy_read_source` → `lucy_query`，末笔 `outcome=ok`、`response_row_count=4` |

## 漂移与附加观察

| 项 | interactive | integration |
|---|---|---|
| `toolSurface` | fail。缺 `lucy_begin_question`，多 `lucy_continue_question` | 同 |
| `toolSchemas` | fail。`schemaMissing=["lucy_begin_question"]` | 同 |
| `beginQuestion` | fail。`begin_not_available` | 同 |
| `freshness` | pass | pass |
| `concurrencyGuardrail` | pass。`probeCount=9`，`denialCount=1`（`question_budget_concurrency_exceeded`），另有 7 笔 `-32003 KTX upstream unavailable` | pass。同样 `denialCount=1`，7 笔 `upstream_unavailable` |

三项 fail 继续归 REQ-0205。7 笔上游拒载不挡本条，已入池 [REQ-0216](../../../../../../backlog/entries/REQ-0216-mcp-upstream-unavailable-during-concurrency-probe.md)。

## 工程旁证

- `node --test scripts/smoke/lucy-r1-mcp-contract-smoke.test.mjs`：16/16，exit 0
- `npx vitest run server/__tests__/mcp-query-limit-user-autonomy.test.ts`：13/13，exit 0。SC-04 审计断言在用例 “reports per-workload guardrails and avoids false truncation in both _meta and audit rowCap”（`rowCap=2500` 且 integration `truncated=false`）
- SC-08：`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/integration-mcp-python-java.md`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md` 均含 integration `10000`

构建从干净 worktree `/tmp/lucy-qla-r4-src`（`git status` 空，`HEAD=d24b6c2f`）执行。`LUCY_GIT_DIRTY=0`，`LUCY_BASE_REGISTRY=docker.io`（daemon 直连 `registry-1.docker.io` 为 EOF，沿用 REQ-0185 的镜像站口径，未改 Docker 全局配置）。镜像标签是 `project-lucy:qla-r4`，没有覆盖 `project-lucy:demo`。
