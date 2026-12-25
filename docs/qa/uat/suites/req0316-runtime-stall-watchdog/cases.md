# 用例清单：`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`

| 用例编号 | 对应 Spec | 梯队 | 场景与核心步骤 | 必过断言 |
| --- | --- | --- | --- | --- |
| `UAT-0316-R0` | `SC-08` | Day-0 | 隔离 Docker `lean` 栈就绪校验：检查 `/api/livez`、`/api/readyz`、`/api/version`、管理员登录及 `REQ-0317` `process-continuity-gate` 基线采集，并执行一次合法纯 MCP 查数作为 `mip local` 对照基线 | 全探针 HTTP `200`，`processRunId` 非空、`uncleanExitCount === 0`，纯 MCP 基线查询成功并记录耗时 |
| `UAT-0316-01` | `SC-01` | Day-0 | **Watchdog `budget denied` 保活自愈**：触发冷却窗后注入短暂主线程卡顿触发 `confirmed_stall`，解除卡顿并持续探测 `/api/internal/liveness-progress` | 日志含 `webui-replace: budget_denied_hold` 与 `recovered_during_cooldown`；无 `TERM`/`KILL`；WebUI PID 与 `processRunId` 均不变（`evaluateProcessContinuity` PASS）；服务 0 断流 |
| `UAT-0316-02` | `SC-02` | Day-0 | **Watchdog 连续替换失败熔断退出**（可丢弃隔离栈）：注入启动必败故障（阈值 3），触发连续 3 次替换失败 | 日志输出 `webui-replace: circuit_open_exit` 并主动退出 supervisor 交编排层重建，无 60s 悬空等待 |
| `UAT-0316-03` | `SC-03` | Day-0 | **`trace/evidence` 分批让出清理**：在 50,000 条记录（`auto_vacuum=0`）上触发 `purgeTraceEvidence()`，同时以 `200ms` 间隔探测 `/api/internal/liveness-progress` | 无主线程 `dbstat` 全扫；`purge skips incremental_vacuum` 24h 节流仅告警一次；探活 P99 `< 150ms`、单次卡顿 `< 50ms`、`processRunId` 不变 |
| `UAT-0316-04` | `SC-04` | Day-0 | **`policy_compile` 让出与守卫 fence 缓存**：加载 500 条行级策略触发连续编译与 100 req/s 守卫校验，随后变更发布代次验证回退 | `policy_compile` `maxSliceMs < 50ms`、`/api/livez` P99 `< 150ms` 且 generation 一致；同代证明下缓存命中率 `>= 95%`，代次变更立即回退实时校验 |
| `UAT-0316-05` | `SC-05` | Day-0 | **`ServerResponse` 监听器防泄漏与 `diagnostic-collector` 治理**：建立并反复断开 100 路并发 MCP SSE/HTTP 连接；5s 内连续触发 5 次诊断采集并注入一次超时 | `MaxListenersExceededWarning === 0`，单响应 `close` 监听器数恒为 `1`；5 次采集仅启动 1 个子进程其余 `skipped_in_flight`；超时先 `SIGTERM` 留 `3s` 窗口再升级 `SIGKILL` |
| `UAT-0316-06` | `SC-06`, `SC-07`, `SC-08` | Day-0 | **`dataQaInstructions` 兜底与 `GET /mcp 404` 遥测净化**：移除配置触发 Data QA；发送 20 次无会话 `GET /mcp`（404）+ 10 次正常业务调用；执行纯 MCP 局部对照与 `lint:uat-anti-greenwash` | `source="builtin_fallback"` 且 `length > 0`、`data_qa_instructions_fallback_total > 0`；业务用量仅计 10 次，`access_log` 与 `mcp_get_404_total` 保留 20 次；新增脚本 0 违规通过 `lint:uat-anti-greenwash` |
