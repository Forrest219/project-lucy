# UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT 用例清单

| 用例 ID | 对应验收项 | 档位 | 场景与步骤 | 必须成立的结果 |
| --- | --- | --- | --- | --- |
| `AST-R0` | 前置水位 | `scale` | 核对候选镜像 `/api/version`、`/api/health`、`check-uat-scale-baseline.mjs` 退出码 `0` 及容器资源限额（2C/2Gi） | `access_log` ≥100 万行、30d 窗 ≥20 万行、镜像含本分支提交 |
| `AST-01` | `SC-01`, `SC-02`, `SC-05`, `SC-08`, `SC-09` | 自动化单测/集成 | 运行 `idx_al_ts_summary_cover` `EXPLAIN QUERY PLAN`、单趟 SQL 与三查询双实现等价性（含 0 行空窗）、写后即读 ceil 分桶、单飞合并与断连隔离、容量 503 负控、`closeAuditSummaryWorker()` 优雅退出单测 | 全部单测与 `tsc` 退出码 `0` |
| `AST-02` | `SC-03` | `scale` | 空载下依次对 `24h`、`7d`、`30d` 发起 `GET /api/admin/audit?limit=50&includeSummary=1` 冷读与紧邻热读 | 30d 冷读 ≤ 1,500ms（目标 ≤ 800ms），`summaryDegraded=false`、`totalDegraded=false`、`summary!==null`、`total` 为精确数字；紧邻二次热读 ≤ 150ms |
| `AST-03` | `SC-07` | `scale` | 发起 `UAT_WINDOWS=24h,7d,30d`、4 并发、60s 混合压力（覆盖开放右边界与显式滚动近实时双模式），并行每 200ms 采样 `/api/livez` | `0 × 503 AUDIT_QUERY_BUSY`、`0 × 502`、`/api/livez` 100% 200 且 P99 `< 200ms`、`processRunId` 恒定、`uncleanExitCount = 0` |
| `AST-04` | `SC-04`, `SC-06` | `scale` | 以 `LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1` 启动同镜像隔离实例，发起 30d `includeSummary=1` 首次超时与冷却窗内二次请求，同时探测 `/api/livez` | 首次超时返回 HTTP `200`、`summaryDegraded=true`、`summary=null`、`total=null`、`totalDegraded=true` 且不阻塞 `/api/livez`；冷却窗内二次请求 `< 50ms` 快速返回降级态 |
| `AST-05` | `SC-04`, `SC-06` | `scale` | 恢复正常超时配置（5000ms）后，发起 30d `includeSummary=1` 请求 | 常驻 Worker 正常提供服务，完整返回 `summary` 与精确 `total`（`summaryDegraded=false`、`totalDegraded=false`） |
| `AST-06` | `SC-10` | `scale` + 真实前台 Chrome | 独立管理员登录真实桌面焦点浏览器访问 `/admin/audit`，分别实测 24h／7d／30d 正常态与超时降级负控态，分列记录前台渲染耗时与 API 耗时 | 正常态 30d 汇总卡片完整渲染且无降级横幅；降级负控态展示 `audit-summary-degraded-notice` 且明细列表与分页可用 |
