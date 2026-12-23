# REQ-0309 S5 功能合同收口记录（2026-12-23）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0309](../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md) |
| Spec / Plan | [Spec v1.0](../specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md) · [Plan v1.0](../plans/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-plan.md) |
| S2 独立终审 | [2026-12-23 REQ-0309 S2 评审](../reviews/2026-12-23-req0309-s2-review.md) |
| 代码合入提交 | PR #204 `4b564c03ee27006afe7bb5e93f3409a9a4d209e7`（验证基线 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE` · [2026-12-23 跑次报告](../qa/uat/suites/req0309-readiness-reload-trace/runs/2026-12-23-req0309-lean-uat/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；`mip exempt`；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **隔离 Docker `lean` 实机 Admin API + 纯 MCP + `trace_events` 验证全通过**（镜像 `project-lucy:uat-v0441-0e6a73d9`，`gitDirty=false`）：
   - SC-01：冷启动 `GET /api/health` 为 `detailReadiness="protected_blocked"` / `unverified`；`reindex` + `POST /api/admin/mcp-runtime/reload`（`succeeded`，1476 ms）完成后立即调用 `GET /api/health`（2 ms）直接返回 `detailReadiness="ready"`、`selfCheckCheckedAt` 同步刷新、`timestampStale=false`，且未改动 `webui/server/index.ts`。
   - SC-02 / SC-04：`detail-readiness-self-check.test.ts`（15/15）、`detail-readiness-runtime.test.ts`、`mcp-runtime-reload.test.ts`（35/35）全绿，验证 `pa.proven === true` 下单源受阻计数与 `blockedReasonCodes` 口径校准。
   - SC-03 / SC-05：实机缺失发布权威触发 `field_exposure_unavailable`（`index_not_synced`，30 ms），公开 MCP 回执零泄露（`publicHasDetailExecution=false`）；`trace_events`（id=100，`span_type="mcp_tools_call"`）完整落盘 `detailExecution: { stage: "planning", cause: "view_stale", dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }, reason: "field_exposure_unavailable", detailReason: "index_not_synced" }`；`req0309-field-exposure-trace.test.ts` 3/3 与 10 套件 159/159 回归全绿。
2. **交互合同豁免**：纯服务端观测、缓存刷新与 trace 诊断修复，不触及 WebUI，免前台浏览器验证。
3. **环境清理**：临时夹具已复原，隔离栈 `lucy-uat-0307-0309` 已 `docker compose ... down`（保留 named volume）。
