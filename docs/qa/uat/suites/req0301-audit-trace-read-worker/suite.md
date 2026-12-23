# UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER` |
| 覆盖需求 | `REQ-0301` |
| 对应 Spec | [REQ-0301 Spec](../../../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) |
| 对应 Plan | [REQ-0301 Plan](../../../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) |
| 验收面 | `suite-faces.json`：`faces=[webui, api]`、`tier=strict`、`mip exempt` |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`RTW-R0`, `RTW-01`–`RTW-07`） |
| 当前状态 | **PASS**（2026-12-23，[跑次](runs/2026-12-23-req0301-scale-day0/report.md)；隔离 `scale` 2C/2Gi 复用 100 万行卷） |

## 验收目标

1. 验证 `traceSchema=1` 的 `calls` / `turns` / `facets` 查询在文件型 `audit.db` + `security.db` 下走只读 Worker，`readToken` 续页与权威投递回查零回归，`legacy` 与 `handleTraceTurnDetail` 不变。
2. 验证默认行数上限在 2C/2Gi 实测后收敛至 `50,000`（95k 行窗口实测触发 Worker OOM 后收敛），约 50k 行窗口在 256MB Worker 堆与 8s 内返回 `200`，超限返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`。
3. 验证低堆上限触发 Worker OOM 时返回 `503 AUDIT_TRACE_READ_OVERLOADED`（`Retry-After: 3`），主进程 PID 不变、`/api/livez` 持续 `200`。
4. 验证 `P1-62` `audit_trace_read` 许可：单管理员三请求并发不误报 503，超载 503 `AUDIT_QUERY_BUSY`，超时/断连立即终止 Worker 并由 `registerSettle` 释放许可。
5. 验证 100 万行审计夹具（2C/2Gi）下 1–4 名管理员持续并发访问 24h 视图时 `/api/livez` P99 < 200ms、无 OOM/重启，并完成真实前台浏览器 `/admin/audit` 加载计时。

## 执行环境要求

- **隔离 Docker `scale` 档（2C/2Gi）**，复用 100 万行 named volume `lucy-w1a-scale_lucy-demo-data`（1,011,569 行），不重灌。
- 功能与压测均通过真实 Admin API + `/api/livez` 探针采样；浏览器臂使用真实前台 Chrome `1920×1080`（浏览器与 API 耗时分列）。
- 跑次结束必须 `docker compose ... down` 保留 named volume，并还原临时管理员/安全库备份。
