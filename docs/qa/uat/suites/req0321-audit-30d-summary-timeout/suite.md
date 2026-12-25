# UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT` |
| 覆盖需求 | `REQ-0321` |
| 对应 Spec | [REQ-0321 Spec](../../../specs/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-spec.md) |
| 对应 Plan | [REQ-0321 Plan](../../../plans/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-plan.md) |
| 验收面 | `suite-faces.json`：`faces=[webui, api]`、`tier=strict`、`mip exempt` |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`AST-R0`, `AST-01`–`AST-06`） |
| 当前状态 | **FAIL**（2026-12-26，[跑次](runs/2026-12-26-req0321-scale-day0/report.md)；功能/索引/诚实降级/恢复通过，绝对时延受本机 OrbStack 10–30× 降速阻塞，降级分页受既有 `Audit.tsx` 缺 `readToken` 阻断；待原生速率 2C/2Gi 复验） |

## 验收目标

1. 验证 `scale` 规模（`access_log` ≥100 万行、30d 窗 ≥20 万行、`check-uat-scale-baseline.mjs` 退出码 `0`）下，`GET /api/admin/audit?includeSummary=1` 30d 冷读 ≤ 1,500ms（目标 ≤ 800ms）、完整返回 `summary` 与精确 `total`（`summaryDegraded: false`、`totalDegraded: false`），紧邻二次请求命中缓存（≤ 150ms）。
2. 验证开放右边界与滚动近实时大窗 10s 向上对齐（ceil）不丢最近 0–10 秒日志、同桶单飞合并生效，且 `24h,7d,30d` 4 并发 60s 混合压力下 `0 × 503 AUDIT_QUERY_BUSY`、`/api/livez` P99 `< 200ms`、`processRunId` 恒定、`uncleanExitCount = 0`。
3. 验证超时注入负控（`LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1`）不回退主线程同步 `countSql`，返回 HTTP `200`、`summaryDegraded: true`、`summary: null`、`total: null`、`totalDegraded: true`，冷却窗内 `< 50ms` 快速返回，冷却到期或恢复正常超时阈值后自动重建常驻 Worker 并恢复完整汇总。
4. 验证真实桌面焦点浏览器访问 `/admin/audit`（24h／7d／30d 正常态与超时降级负控态），分列记录前台渲染耗时与 API 耗时。

## 执行环境要求

- **隔离 Docker `scale` 档（2C/2Gi）**，默认复用本机已初始化的百万行 `scale` named volume，开跑前先执行只读水位检查，不降档至 `lean`，不无故抬档至 `target-10k`。
- 浏览器臂使用真实前台 Chrome（桌面视口，独立管理员身份），分列前台耗时与 API 耗时。
- 跑次结束必须 `docker compose ... down` 保留 named volume。
