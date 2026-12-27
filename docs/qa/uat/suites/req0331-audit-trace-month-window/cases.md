# 用例清单：`UAT-SUITE-REQ0331-AUDIT-TRACE-MONTH-WINDOW`

| 用例编号 | 对应 Spec | 场景与核心步骤 | 必过断言 |
| --- | --- | --- | --- |
| `UAT-0331-R0` | `SC-04` | 隔离 Docker `scale` 栈就绪：`/api/livez`、`/api/readyz`、探针基线、`process-continuity-gate`、合成库与 Worker 许可检查 | 全探针 HTTP 200；`processRunId` 非空、`uncleanExitCount === 0`；`lint:uat-anti-greenwash` 通过 |
| `UAT-0331-01` | `SC-01` | 运行 `req0314-turns-probe.mjs --site-scale --profile-sql --day --month` 与 `--daily-month`（trace/legacy × interactive/all 冷/暖） | 全部 HTTP 200 且精确总数/首页次页键一致；基线无 `AUDIT_TRACE_READ_TIMEOUT`/503；冷/暖 p95 ≤5 秒 |
| `UAT-0331-02` | `SC-02` | 既有 24h/7d/day/legacy/facets、空页、受限身份与 `AUDIT_QUERY_BUSY` 合同回归 | 结果与合同不变；大窗不被拒绝/静默截断；`AUDIT_QUERY_BUSY` 仍只在真实饱和出现 |
| `UAT-0331-03` | `SC-03` | `--inject-event-lag` 负控；并发两请求；客户端取消（499）与超时后继续发合法查询 | 负控返回 `AUDIT_TRACE_READ_TIMEOUT`；取消/超时后许可清零并可恢复；499 不计为收到 503；无静默重试 |
| `UAT-0331-04` | `SC-04` | 720h 查询与探针同窗采样；检查事件循环延迟与进程代次 | 三探针持续 200；无 `confirmed_stall`、无非计划进程替换；事件循环延迟满足 `scale` 基线；保留首败与 SHA-256 |
