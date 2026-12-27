# REQ-0309 隔离 Docker lean UAT 跑次报告（2026-12-23）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE` |
| 关联需求 / Spec | `REQ-0309` · [Spec v1.0](../../../../../../specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md) |
| 候选提交 / 镜像 | `0e6a73d994140b8aecd185dedf021bd4d04052b2`（PR #204 已合入 `main`）· `project-lucy:uat-v0441-0e6a73d9`（`gitDirty=false`，`v0.44.1`，KTX `0.16.0`） |
| 环境档位与卷 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，全新隔离卷，会话结束已复原并 `down` 保卷） |
| 结论 | **PASS**（RRT-R0、RRT-01–RRT-03 全部通过；`mip exempt`；功能合同收口，≠ 可上线） |

## 1. 用例执行结果

| 用例 ID | 实测观测 | 耗时 | 判定 |
|---|---|---|---|
| `RRT-R0` | 新卷冷启动 `GET /api/health` 返回 `lucyVersion="0.44.1"`、`gitSha=0e6a73d994140b8aecd185dedf021bd4d04052b2`、`gitDirty=false`、`detailReadiness="protected_blocked"`、`selfCheckCheckedAt="2026-12-23T04:27:02.175Z"`、`executionReloadSummary.status="unverified"` | — | PASS |
| `RRT-01` | `POST /api/semantic-assets/reindex`（200，`baselineState="ready"`）后执行 `POST /api/admin/mcp-runtime/reload`（200，`reloadOutcome="succeeded"`，1476 ms）；紧接 `GET /api/health` 无需额外触发自检即返回 `detailReadiness="ready"`、`selfCheckCheckedAt="2026-12-23T04:27:29.222Z"`、`executionReloadSummary.status="ready"`、`timestampStale=false` | 2 ms（`/api/health`） | PASS |
| `RRT-02` | `detail-readiness-self-check.test.ts`（15/15）、`detail-readiness-runtime.test.ts`、`mcp-runtime-reload.test.ts`（35/35）全绿，验证 `pa.proven === true` 下如实反映单源受阻计数与 `blockedReasonCodes`，且不改动 `webui/server/index.ts` | — | PASS |
| `RRT-03` | 缺失发布权威下纯 MCP 调用 `data_query_run`（`superstore_orders.row_id`）返回 `field_exposure_unavailable`（`detail_reason="index_not_synced"`），公开回执 `publicHasDetailExecution=false`；`trace_events`（id=100，`span_type="mcp_tools_call"`，`trace_id="trace_9dff8608-72b8-4ddb-9675-a8daf3927913"`）附着 `detailExecution: { stage: "planning", cause: "view_stale", dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }, reason: "field_exposure_unavailable", detailReason: "index_not_synced" }`；`req0309-field-exposure-trace.test.ts` 3/3 PASS | 30 ms | PASS |

## 2. 原始证据

- 实机重载刷新与 `field_exposure_unavailable` trace 采样：[`req0309-uat.json`](req0309-uat.json)
- 自动化单测：4 个就绪自检/重载/trace 测试文件全绿（归属于 10 套件 159/159 PASS）。
