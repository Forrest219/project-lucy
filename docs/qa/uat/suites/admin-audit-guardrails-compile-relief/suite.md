# UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF` |
| 覆盖需求 | `REQ-0296`（关联缺陷 `LUCY-010`） |
| 对应 Spec | [REQ-0296 Spec](../../../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) |
| 对应 Plan | [REQ-0296 Plan](../../../plans/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-plan.md) |
| 验收面 | `UI`（真实 Chrome 1920×1080：`/admin/audit`、`/admin/config-audit`）+ `API`（Admin REST + `/api/livez` 探针采样） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`AAGC-R0`, `AAGC-01`–`AAGC-08`） |
| 当前状态 | **PASS WITH GAP**（2026-12-22，[跑次](runs/2026-12-22-req0296-uat/report.md)；增强读 24h 视图主线程开销 → REQ-0301；并发新建 503 观察项 → REQ-0302） |

## 验收目标

1. 验证 `GET /api/admin/audit` 默认收敛至最近 24h 时间窗并回显 `effectiveWindow.defaulted === true`，显式超过 31 天稳定返回 `400 AUDIT_TIME_RANGE_EXCEEDED`。
2. 验证调用审计列表与重聚合统计解耦：`includeSummary=1` 走 30s 短 TTL 缓存、只读 SQLite Worker 与 `withHeavyWorkPermit({ class: "audit_summary", ... })`（超限 `503 AUDIT_QUERY_BUSY` + `Retry-After`，超时降级 `summaryDegraded: true`），且在百万级审计行并发重查询下 `/api/livez` 持续 `200 OK`、P99 < 200ms。
3. 验证 `GET /api/admin/config-audit` 与 `/export.csv` 支持 `writeStatus` 过滤（默认 `committed`，支持 `failed`/`pending`/`rolled_back`/`all`，非法值 `400 INVALID_WRITE_STATUS`）并透出脱敏 `errorReason`，导出与列表严格一致。
4. 验证 3,500 源冷启动分片让出保护 `/api/livez`（最大事件循环停顿 < 1,000ms），以及连续 5 次配置写入经 `latest-coalescer` 合并编译且最终状态准确、不阻塞探针。

## 执行环境要求

- **分层夹具档（按最低充分档选型，见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)）**：
  - 功能与兼容性臂（`AAGC-R0`、`AAGC-01`–`03`、`AAGC-05`、`AAGC-07`–`08`）：隔离 Docker Compose `lean` 档 + 真实 Chrome `1920×1080`（浏览器与 API 耗时分列）。
  - 大数据量与冷启动压测臂（`AAGC-04` 百万级审计行、`AAGC-06` 3,500 源冷启动）：隔离 Docker Compose `scale` 档（不得在 `lean` 档缩水数据主张 PASS）。
- 禁止仅靠单测或 mock 页面替代真实容器端到端验收；跑次结束前清理测试播种数据并 `docker compose down` 保卷。
