# UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER 用例清单

> 逐条对齐 `REQ-0301` Spec `SC-01`–`SC-07`。

| 用例 ID | 对齐 SC | 档位 | 场景与输入 | 预期结果与通过标准 |
| --- | --- | --- | --- | --- |
| `RTW-R0` | 前置门禁 | `scale` | 核验容器 `gitSha`、2C/2Gi 限额、`/api/health`、`/api/livez` 与 100 万行水位 | 版本与候选一致；Mem=2Gi、NanoCpus=2C；health/livez 200；审计总行 ≥100 万 |
| `RTW-01` | `SC-01` | `scale` | 单管理员并发 `calls` + `turns` + `facets`（密集 24h 窗口 `2026-12-08T00:00Z..2026-12-09T00:00Z`，14,300 行），另回归 `audit-inquiry-trace-contract` / `watermark` 单测 | 三请求全 200、无 503；`calls.total=14300`；readToken/facets/ledger 回查与既有合同零回归 |
| `RTW-02` | `SC-02` | `scale` | 1/2/4 名管理员分阶段持续并发访问 24h 视图（calls+turns+facets），同步 100ms 采样 `/api/livez` | 全程 `/api/livez` 100% 200、P99 < 200ms；容器无 OOM/重启；请求全 200（超许可背压仅可为 503 `AUDIT_QUERY_BUSY` 并单列） |
| `RTW-03` | `SC-03` | `scale` | 测试默认上限；约 50k 行窗口（`2026-12-07T00:00Z..2026-12-10T11:00Z`，约 49,600 行）返回 200；95k 行窗口（`2026-12-06T00:00Z..2026-12-13T00:00Z`）返回 400 | 默认上限经 2C/2Gi 实测收敛至 50,000；50k 级窗口 200 且 <8s；超限 400 `AUDIT_TRACE_WINDOW_TOO_LARGE`，`detail.maxRows=50000` |
| `RTW-04` | `SC-04` | `scale`（+单测） | 单测压低 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB=16` 触发 Worker OOM；`scale` 实测 95k 窗口 OOM 对照 | 请求 503 `AUDIT_TRACE_READ_OVERLOADED`（`Retry-After: 3`）；主进程 PID 不变、`/api/livez` 持续 200 |
| `RTW-05` | `SC-05` | 单测 + `scale` | 单用户 3 并发排队成功；超许可 503 `AUDIT_QUERY_BUSY`；`LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS=1` 超时；AbortSignal 断连 | 合法并发全 200 不误报；超载 503 + `Retry-After: 3`；超时 503 `AUDIT_TRACE_READ_TIMEOUT` + `Retry-After: 3`；断连/超时终止 Worker 且 `registerSettle` 完成后释槽 |
| `RTW-06` | `SC-06` | 单测 + `scale` | 静态检查 Worker/core 源码；文件 `audit.db` + `security.db` 回查 | Worker 仅 `readonly: true` + `fileMustExist: true` + `busy_timeout = 4000`；无 HMAC 密钥/SecurityStore 写句柄；`security.db` 回查生效 |
| `RTW-07` | `SC-07` | `scale` | 真实前台 Chrome 打开 `/admin/audit`（默认窗口与自定义密集 24h 窗口）并切问询标签；回归 `legacy` 与 `handleTraceTurnDetail` | 页面/API 分列计时且全 200；`legacy` 无 `traceRead`、`traceRead` 接口正常；不改 `webui/src/` 页面与 DTO |
