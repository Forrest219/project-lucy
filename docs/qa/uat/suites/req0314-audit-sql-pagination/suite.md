# UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION` |
| 覆盖需求 | `REQ-0314`（`v0.45.0` 同列车非核心跟踪） |
| 对应 Spec | [REQ-0314 Spec](../../../specs/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md)（`S3｜v1.0`） |
| 对应 Plan | [REQ-0314 Plan](../../../plans/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-plan.md)（`S3｜v1.0`） |
| 验收面 | `suite-faces.json`：`faces=[webui, api]`、`tier=strict`、`mip exempt`（仅改管理端审计与运维读路径、流式导出及管理前端，不改变 MCP 问询执行算法、权限裁决或响应提交） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`ASPG-R0`、`ASPG-01`–`ASPG-12`） |
| 当前状态 | **PASS WITH GAP**（PR1 `72c10c48` [PR1 R3](runs/2026-12-25-req0314-pr1-scale-r3/report.md)：`ASPG-R0`、`ASPG-01`–`ASPG-07` 全 PASS，含 2C/2Gi 100 万行卷、真实前台 Chrome `E1`–`E9` 与 5 分钟 `/api/livez` P99 146.3 ms；PR2 `3396c511` [PR2 R6](runs/2026-12-25-req0314-pr2-scale-r6/report.md)：`ASPG-08`–`ASPG-11` 与真实前台 Chrome `E10`–`E18` 全 PASS，冷 30d map 2.39 s/livez P99 86.4 ms、sources P95 109.2 ms、6 项流式导出与对账/治理/监控全 <200 ms livez P99、0 `confirmed_stall`、0 泄漏临时 ZIP；PR1/PR2 历史复测闭环见 [PR1 R1](runs/2026-12-25-req0314-pr1-scale-day0/report.md) / [PR1 R2](runs/2026-12-25-req0314-pr1-scale-r2/report.md) / [PR2 R1](runs/2026-12-25-req0314-pr2-scale-day0/report.md) / [PR2 R2](runs/2026-12-25-req0314-pr2-scale-r2/report.md) / [PR2 R3](runs/2026-12-25-req0314-pr2-scale-r3/report.md) / [PR2 R4](runs/2026-12-25-req0314-pr2-scale-r4/report.md) / [PR2 R5](runs/2026-12-25-req0314-pr2-scale-r5/report.md)；仅余 `ASPG-12` P2 长尾清理按 `OQ-3` 延后至 PR3） |

## 验收目标

1. 验证 `/admin/audit`（`traceSchema=1`）在 30 天时间窗（≥ 200,000 行）下 Calls 与 Turns 列表均通过 SQL 下推分页返回 `200`，不再触发 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`，且前端 `Audit.tsx` 翻页正确携带首屏 `readToken` 与冻结时间窗、不再触发 `400 AUDIT_TRACE_QUERY_INVALID`。
2. 验证 `access_log` 历史累计超过 20,000 个不同 `operation_id` 时，最新问询 `deliveryOutcome` 100% 准确，彻底根除无时间窗 `LIMIT 20000` 静默误判 Bug。
3. 验证 `GET /api/admin/audit/facets` 8 维既定契约中 7 个原生/可联表维度全部走 SQL `GROUP BY`，`deliveryState` 等派生维度超预算时按既有 `status: "unavailable", reason: "timeout" | "budget_exceeded"` 优雅降级不阻断主列表。
4. 验证前端 `Audit.tsx` 双视图（`turnsQuery` 与 `callsQuery`）均设 `retry: false`、不可重试 `400` 停止 `30_000ms` 自动轮询，顶部错误横幅与有界降级弱提示准确展示（真实前台 Chrome `1920×1080`）。
5. 验证全站 Wave 3–4 大窗口治理目标：`/admin/access-map` 移出主线程且消 N+1 及截断显式披露、`/api/admin/audit/sources` 无全表扫、CSV/ZIP 流式导出（含 `/api/admin/audit/export-pack-v2`）、`/api/eval/monitor/field` SQL `GROUP BY` + `clientFamily()` 折叠、`/api/admin/governance/overview`（`/admin/usage`）与 `/admin/audit-reconciliation` 及 P2 长尾清理。

## 执行分层与环境要求

- **第一梯队（Day-0，强制优先）**：修复进入隔离 Docker `scale` 档（2C/2Gi，复用 100 万行卷 `lucy-w1a-scale_lucy-demo-data`，30 天窗 ≥ 200,000 行）后，在 5–10 分钟内先行完成 `ASPG-R0`、`ASPG-01`–`ASPG-05`、`ASPG-07`–`ASPG-12` 及真实前台 Chrome `1920×1080` 计时复核。
- **第二梯队（长周期稳态）**：仅在 Day-0 全绿后执行 `ASPG-06`（1–4 名管理员并发轮询 30 天视图 5 分钟，采样 `/api/livez` P99 < 200ms、0 次 OOM/重启）。
- 跑次结束必须 `docker compose ... down` 保留 named volume，不得无故重灌百万行卷。

## 判定与封存纪律

- **PASS**：`ASPG-R0` 及 `ASPG-01`–`ASPG-12` 全部在真实隔离环境通过，附带容器镜像摘要、`/api/livez` P99 采样原始数据、浏览器与 API 分列计时记录（覆全 `E1`–`E18`）及 `EXPLAIN QUERY PLAN` 证据。
- **BLOCKED / FAIL**：任一 P0/P1 用例未实跑记 `BLOCKED`；30 天 >50,000 行仍报 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`、前端翻页缺 `readToken` 报 `400`、`/api/livez` P99 ≥ 200ms、Worker/主进程 OOM 或 `operation_id > 20,000` 静默误判均直接记 `FAIL`。
