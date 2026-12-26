# 用例清单：`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`

| 用例编号 | 对应 Spec | 梯队 | 场景与核心步骤 | 必过断言 |
| --- | --- | --- | --- | --- |
| `UAT-0316-R0` | `SC-08` | Day-0 | 隔离 Docker `lean` 栈就绪校验：检查 `/api/livez`、`/api/readyz`、`/api/version`、管理员登录及 `REQ-0317` `process-continuity-gate` 基线采集，并执行一次合法纯 MCP 查数作为 `mip local` 对照基线 | 全探针 HTTP `200`，`processRunId` 非空、`uncleanExitCount === 0`，纯 MCP 基线查询成功并记录耗时 |
| `UAT-0316-01` | `SC-01` | Day-0 | **Watchdog `budget denied` 保活自愈**：触发冷却窗后注入短暂主线程卡顿触发 `confirmed_stall`，解除卡顿并持续探测 `/api/internal/liveness-progress` | 日志含 `webui-replace: budget_denied_hold` 与 `recovered_during_cooldown`；无 `TERM`/`KILL`；WebUI PID 与 `processRunId` 均不变（`evaluateProcessContinuity` PASS）；服务 0 断流 |
| `UAT-0316-02` | `SC-02` | Day-0 | **Watchdog 连续替换失败熔断退出**（可丢弃隔离栈）：注入启动必败故障（阈值 3），触发连续 3 次替换失败 | 日志输出 `webui-replace: circuit_open_exit` 并主动退出 supervisor 交编排层重建，无 60s 悬空等待 |
| `UAT-0316-03` | `SC-03` | Day-0 | **`trace/evidence` 分批让出清理**：在 50,000 条记录（`auto_vacuum=0`）上触发 `purgeTraceEvidence()`，同时以 `200ms` 间隔探测 `/api/internal/liveness-progress` | 无主线程 `dbstat` 全扫；`purge skips incremental_vacuum` 24h 节流仅告警一次；探活 P99 `< 150ms`、单次卡顿 `< 50ms`、`processRunId` 不变 |
| `UAT-0316-04` | `SC-04` | Day-0 | **v1.1 严格路径**。实栈编译 ≥500 条行策略，检查代次及探活。另做真实守卫压力与普通、恢复后、变代、撤权和不可决负控 | `maxSliceMs < 50ms`、`/api/livez` P99 `< 150ms`、generation 一致。无可信证明时禁用复用并实时校验，撤权和无法确认权限时零外发，合法纯 MCP 仍成功。保存负载、进程连续性和权限断言 |
| `UAT-0316-05` | `SC-05` | Day-0 | **`ServerResponse` 监听器防泄漏与 `diagnostic-collector` 治理**：建立并反复断开 100 路并发 MCP SSE/HTTP 连接；5s 内连续触发 5 次诊断采集并注入一次超时 | `MaxListenersExceededWarning === 0`，单响应 `close` 监听器数恒为 `1`；5 次采集仅启动 1 个子进程其余 `skipped_in_flight`；超时先 `SIGTERM` 留 `3s` 窗口再升级 `SIGKILL` |
| `UAT-0316-06` | `SC-06`, `SC-07`, `SC-08` | Day-0 | **`dataQaInstructions` 兜底与 `GET /mcp 404` 遥测净化**：移除配置触发 Data QA；发送 20 次无会话 `GET /mcp`（404）+ 10 次正常业务调用；执行纯 MCP 局部对照与 `lint:uat-anti-greenwash` | `source="builtin_fallback"` 且 `length > 0`、`data_qa_instructions_fallback_total > 0`；业务用量仅计 10 次，`access_log` 与 `mcp_get_404_total` 保留 20 次；新增脚本 0 违规通过 `lint:uat-anti-greenwash` |
| `UAT-0316-07` | `SC-04`, `SC-08` | Day-0 | **授权写必做子集与主路径可用（DEVELOPMENT「Day-0 口径第 4 条」）**：在干净写窗（无并行长跑占发布协调锁，或显式记录争用）下，经管理 API 完成一笔「给角色加表」与一笔「加 MCP 工具授权」并确认保存；保存前后各做一次合法纯 MCP 查数；`UAT-0316-01` 保活恢复后同样补一笔纯 MCP 查数 | 两笔授权写均成功且写路径未把运行时打死（`processRunId` 不变、无 `confirmed_stall` TERM/KILL、ktx mcp 仍在）；写后纯 MCP 查数成功；`budget_denied_hold` 恢复后纯 MCP 查数成功，冻结窗口时长记入报告 |

## S4 实测校准补注（2026-12-26 起，04 按 2026-12-27 v1.1 修订）

> 依据 Day-0 实栈跑次（`lucy-uat-req0316-day0`，2C/2Gi）暴露的口径偏差，仅校准用例执行口径，不放宽任何断言。

1. **`UAT-0316-04` 收敛动作（Day-0 约 5～10 分钟）**：不再逐条经 API 现造 500 角色（2C 实测 5～26s/条，预估超 1 小时）。改为复用 scale 卷已有角色名册（≥200 roles），或一次性批量写入 `access.yaml` 至 500 条行级策略后触发**一次**编译；断言仍为编译期间 `maxSliceMs < 50ms`、`/api/livez` P99 `< 150ms`、generation 一致、严格路径实压无异常阻塞。v1.0 的 100 req/s 同代命中率 ≥95% 与失效验收原样转入 [REQ-0327](../../../../backlog/entries/REQ-0327-catalog-fence-proof-and-reuse.md)，不得回写原跑次。逐条 API 创建路径归第二梯队。
2. **`UAT-0316-03` 口径**：事件循环卡顿以服务端 `eventLoop`（`/api/health` 或 `liveness-progress`）指标为判据；客户端 fetch 往返时延另列，二者分列不互相替代。`auto_vacuum=0` 是本项必测条件。模式 2 仅作对照。2026-12-27 复核纠正原校准；purge 须确定性等待触发（轮询剩余行数下降或超时记 `BLOCKED`），不得在未触发清理时判通过。
3. **`UAT-0316-05` 超时注入**：注入 8s `timeoutHold` 前须先等待在飞采集结束（轮询到不返回 `409`）；若 `timeoutStatus` 仍为 `409`，该子项记 `BLOCKED`，不得记 PASS。
4. **`UAT-0316-01` 日志窗口**：关键字断言按 `docker logs --since <注入时刻>` 过滤，防旧日志误命中；同时断言冻结窗口内 `livez` 不可用时长（`<` 冷却预算），并在恢复后追加纯 MCP 查询（见 `UAT-0316-07`）。
5. **纯 MCP 局部对照（`mip local`）**：基线与候选各取 N≥5 次，报告取中位数与 P95，在同环境、同身份下对照；单样本不得作为「无回退」依据。
6. **宿主负载预检**：R0 记录宿主 `load average`；超过 CPU 核数 `×1` 时 P99／卡顿类违例标注「宿主负载污染」并择时段重跑，首败与重跑并列落盘，不得放宽阈值。
