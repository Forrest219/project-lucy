# UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE 用例清单

| 用例 ID | 对应 Spec | 场景 | 通过标准 |
|---|---|---|---|
| `RRT-R0` | 前置 | 冷启动 `/api/health` 观测 | `/api/health` 返回 `lucyVersion="0.44.1"`、`gitSha=0e6a73d99...`、`gitDirty=false`，冷态 `detailReadiness="protected_blocked"`、`executionReloadSummary.status="unverified"` |
| `RRT-01` | SC-01 | `reindex` + `POST /api/admin/mcp-runtime/reload` 成功后立即读 `/api/health` | `reload` 返回 HTTP 200（`succeeded`）；紧接调用 `GET /api/health`（无需额外调 `publish-authority`）在亚 10ms 内直接返回 `detailReadiness="ready"`、`timestampStale=false`、`selfCheckCheckedAt` 同步刷新 |
| `RRT-02` | SC-02 / SC-04 | `pa.proven === true` 下单源受阻计数与 `blockedReasonCodes` 校准 | `detail-readiness-self-check.test.ts`（15/15）、`detail-readiness-runtime.test.ts`、`mcp-runtime-reload.test.ts`（35/35）全绿，验证传入单源阻塞时不硬编码归零且 `recommendedAction` 优先级正确 |
| `RRT-03` | SC-03 / SC-05 | 实机 `field_exposure_unavailable` 拒绝路径 `mcp_tools_call` trace 补齐 | 缺失发布权威时纯 MCP `data_query_run` 明细查询返回 `field_exposure_unavailable`（`index_not_synced`），公开回执 `publicHasDetailExecution=false`；`trace_events`（`span_type="mcp_tools_call"`）附着结构化 `detailExecution`（`stage="planning"`、`cause="view_stale"`、`dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }`、`reason="field_exposure_unavailable"`、`detailReason="index_not_synced"`）；`req0309-field-exposure-trace.test.ts` 3/3 全绿 |
