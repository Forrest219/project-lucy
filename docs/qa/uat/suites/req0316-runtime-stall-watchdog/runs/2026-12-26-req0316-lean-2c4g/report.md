# UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG 实栈验收跑次报告（2026-12-26）

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG` |
| 关联需求 | `REQ-0316`（P0 紧急止血，目标 `v0.44.3`） |
| 关联合同 | [Spec v1.0](../../../../../../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) · [Plan v1.0](../../../../../../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md) · [用例清单](../../cases.md) · [夹具契约](../../fixtures.md) |
| 验证面 | `api` · `mcp`（`mip local` 局部对照；不改变 WebUI 表面，免浏览器臂） |
| 执行时间 | 2026-12-26 22:53–23:36 CST（`2026-12-26T14:53:14Z`–`2026-12-26T15:36:32Z`） |
| 候选提交 | `c30ba89b1c14157fa99ccfec983754fc222adacd`（`cursor/req0316-runtime-stall-efe2`；`gitDirty=false`；含 `origin/main@d1d9c44f`）；soak runner 夹具修复另提交 `54b35473c`（仅改 `scripts/uat/run-req0316-soak.mjs`，不改变镜像） |
| 候选镜像 | `project-lucy:uat-req0316-r3` = `sha256:db03c69647fa49bcd0abe4eedd6f67ba2873d45348c25ef1fd8a9f8307210399`（`linux/arm64`，`v0.44.2`，KTX `0.16.0`，`/app/BUILD_REVISION=c30ba89b1c14…`） |
| 隔离 Compose 项目 | `lucy-uat-req0316-s42`（`deploy/compose/docker-compose.sqlite-demo.yml` + 临时 override：`cpus: "2.0"` / `mem_limit: 4g` / `LUCY_OPS_STEP_UAT=1` / `LUCY_TRACE_PURGE_SAMPLE_RATE=1`；端口 `55323/57923`）；复用 named volume `lucy-uat-req0316-s42_lucy-sqlite-demo-data` |
| 宿主/引擎 | Apple M4（10 核）macOS 27.0.1 · OrbStack **2.3.1**（2030100）· Docker 29.10.2；容器实测 `NanoCpus=2e9`、`Memory=4294967296` |
| 总体结论 | **PASS**（Day-0 `UAT-0316-R0`＋`01`–`07` 与第二梯队 15 分钟混部压测全绿） |

> 本报告经脱敏处理，不含口令、Cookie、Token 或业务数据明细。本跑次不代表可上线。

## 1. 结论摘要

- **第一梯队 Day-0（隔离 Docker `lean` 2C/4Gi）**：`UAT-0316-R0`、`01`、`02`（独立可丢弃熔断负控栈）、`03`、`04`、`05`、`06`、`07` 全 PASS；全程 `processRunId` 恒定（`UAT-0316-02` 熔断负控除外）、`unclean_exit_detected === 0`、`MaxListenersExceededWarning === 0`；纯 MCP `mip local` 局部对照中位 15.1ms vs 基线 16.9ms（Δ −1.8ms，预算 150ms，无回退）。
- **第二梯队 15 分钟 2C/4Gi 混部压测**（`scripts/uat/run-req0316-soak.mjs`）：50 路错峰 MCP 客户端（5 `lucy_query` + 15 `lucy_catalog` + 30 `wiki_search`，每 4s 一轮共 11,224 次）、30 轮 × 3,000 条旧 trace 行写入（由 MCP lazy purge 持续清理）、9 轮 + 初始 1 次 500 行级策略编译（enabled-tables 切换 → policy commit + execution reload）；全程挂接 `stability-sentinel --mode=gate`：
  - `/api/internal/liveness-progress`：4,373 样本全部 HTTP 200，**P50 3ms / P95 23ms / P99 39ms（< 150ms）/ max 206ms**；
  - MCP 调用 **11,224 / 11,224 HTTP 200 且零 tool/JSON-RPC 错误**（`reloadRefusals = 0`）；
  - watchdog `budget denied` 杀进程 `0`、`confirmed_stall 0`、`MaxListenersExceededWarning = 0`；
  - `processRunId` 前后一致（`1a8c1eaf-…`）、窗口内 `unclean_exit_detected === 0`；
  - `stability-sentinel --mode=gate`：**PASS**（exit 0，`continuityVerified=true`，0 violations；`httpErrors=0`、`loginFailures=0`、`maxObservedEventLoopP99Ms=99.8`、`maxObservedEventLoopMaxMs=367.8`）；
  - 夹具清理：access.yaml 备份 SHA 还原一致、`uat0316_*` 角色/用户残留 0、旧 trace 残留 0、提交恢复 200。
- **环境前置修复**：首跑在 OrbStack 2.2.5 旧 VM 上遭遇宿主/VM 级定时器抖动（容器内空 Node 事件循环 P99≈120–220ms，宿主仅 21ms），`UAT-0316-03` 探针首败 `clientP99=1521ms / serverEventLoopMax=1148ms`（见 `attempt0-host-jitter-probe.json`）；经授权将 OrbStack 升级/重装至 2.3.1 后恢复（容器内基线 P99 21ms / max 23ms），上述全部证据均在恢复后的干净 2C/4Gi 环境取得。首败按约定保留并并列落盘。
- **测试夹具自身故障（已修复，保留首败）**：`attempt1-seeder-lock-hold.json` 记录压测首跑失败——soak seeder 在 431MB `trace_events` 上执行 `DELETE … LIKE 'uat0316-%'` 全表扫描并持有 SQLite 写锁约 10s，服务端自身审计写入在 busy_timeout 内阻塞主线程，触发 watchdog `confirmed_stall` 替换（`webui-replace: TERM/KILL pid=266`）。已改为仅插入唯一前缀旧行并由 retention purge 按 `started_at` 清理（`54b35473c`），重跑（本报告）全绿。

## 2. 逐用例实测结果

| 用例 ID | 档位 | 预期 | 实测关键指标 | 结论 |
| --- | --- | --- | --- | --- |
| `UAT-0316-R0` | Day-0 | 全探针 200、`processRunId` 非空、`uncleanExitCount=0`、纯 MCP 基线 | `livez=200`、`readyz=200`、`version=200`（`gitSha=c30ba89b…`、`gitDirty=false`）、`/api/health status=ok`；`processRunId=245aaeff-…` 前后一致，`uncleanExitCount=0`；MCP 查询 n=5 全成功，中位 16.9ms / P95 26.1ms；宿主 load1=3.5/10 | **PASS** |
| `UAT-0316-03` | Day-0 | `auto_vacuum=0` 50k trace 清理无 dbstat 全扫、liveness P99<150ms、事件循环卡顿<50ms、`processRunId` 不变 | 自动 `autoVacuum=2`（全新卷实测值为 2）；种子 50,000 条成功、purge 已触发、剩余 49,000 行；容器内 loopback `/api/internal/liveness-progress` 89 样本 P99 **77ms**；服务端 `eventLoop.maxMs=48.2ms`、`eventLoop.p99Ms=47.8ms`；`dbstat=false`、`vacuumWarns=0`；清理窗口等待 92.3s 后 `clean=true`；`processRunId` 恒定、`uncleanExitCount=0` | **PASS** |
| `UAT-0316-01` | Day-0 | 冷却窗 `budget_denied_hold` 保活自愈、无 TERM/KILL、PID/`processRunId` 不变、恢复后纯 MCP 查数成功 | `hold=true`、`recovered=true`、`termKill=false`、`pid=304→304`、`runId` 前后一致；冻结 7,786ms（< 冷却预算 1,796,936ms）；恢复后 `postMcp=true` | **PASS** |
| `UAT-0316-02` | Day-0 | 连续 3 次替换失败熔断退出（`circuit_open_exit`），无 60s 悬空等待，清理干净 | `injectedStartupFailure=true`、`circuitOpenLogged=true`、`thresholdReached=true`、`activeSupervisorExit=true`（exit 78）、`firstFailureToCircuitOpenMs=4,062`、`firstFailureToExitMs=4,251`（< 60s）、`cleanupDownV=true`、0 残留容器/卷 | **PASS** |
| `UAT-0316-04` | Day-0 | 500 行级策略编译 `maxSliceMs<50ms`、`/api/livez` P99<150ms、generation 一致、fence 缓存命中率≥95%、清理还原 | 批量写入 500 roles 成功；commit `200`（1,614ms）；`/api/livez` P99 **74.6ms**；`maxSliceMs=0.59ms`（harness 0.59 / live 无诊断条目）；`genConsistent=true`；`cacheHitRate=0.995`；备份 SHA 还原一致、残留角色 0、策略版本恢复 | **PASS** |
| `UAT-0316-05` | Day-0 | 100 并发反复断连 `MaxListenersExceededWarning=0`、单响应 close 监听器恒 1；5 次诊断采集仅 1 子进程；超时 SIGTERM→3s→SIGKILL | `maxListeners=0`、`accepted=1`、`busy=4`、`skippedInFlight=0→4`、`timeoutStatus=202`、`timeoutSigterm=1`；诊断收集器 8 次关闭：7 成功 1 取消 1 SIGTERM、0 SIGKILL 升级、无 start storm | **PASS** |
| `UAT-0316-06` | Day-0 | `dataQaInstructions` `builtin_fallback` 且 length>0、fallback 计数>0；`GET /mcp 404` 不计业务用量；`lint:uat-anti-greenwash` 零违规；MIP 对照无回退 | `source=builtin_fallback`、`length=291`、`fallbackTotal=1`；`get404=0→20`、`business=10`（Δ10）；`lint:uat-anti-greenwash` 退出 0；MIP n=5 中位 15.1ms vs 基线 16.9ms（无回退） | **PASS** |
| `UAT-0316-07` | Day-0 | 干净写窗「给角色加表 + 加 MCP 工具授权」两写成功不打死运行时；写前后纯 MCP 查数成功；保活恢复后补查；清理干净 | `setup=200`、`addTable=200`、`addTool=200`、`verified=true`、`preMcp=true`、`postMcp=true`、`ktxMcp=true→true`、`processRunId` 不变、`termKill=0`、`cleanup=true`（残留 0） | **PASS** |
| 第二梯队混部压测 | 15 min Soak | trace 清理 + 500 行级策略编译 + 50 路 MCP 并发持续 15 分钟；挂 `stability-sentinel --mode=gate`；`liveness-progress` P99<150ms；`budget denied` 杀进程 0；`MaxListenersExceededWarning=0`；`processRunId` 恒定 | 时长 921.0s（15m21s）；liveness 4,373 样本 100% 200，P99 **39ms** / max 206ms；初始编译 1 次 1,451ms + 9 轮编译 1,538–3,161ms 全 200；30 轮旧 trace 写入共 90,000 行全部成功；MCP 11,224/11,224 全 200；`budgetDeniedHold=0`、`confirmedStall=0`、`TERM/KILL=0`、`MaxListenersExceededWarning=0`；`processRunId` 恒定且窗口内 `uncleanExitDetected=0`；sentinel PASS（0 violations）；清理残留 0 | **PASS** |


## 2.1 MCP 局部计时对照（mip local）

| 项 | 场景 | 对照耗时 | 候选耗时 |
| --- | --- | --- | --- |
| MCP 计时 | 纯 MCP `lucy_catalog` 查询（同环境同身份，R0 基线 vs UAT-0316-06 候选，n=5，中位数） | 16.9 ms | 15.1 ms |

## 3. 第二梯队混部压测运行参数

- 50 个独立 MCP 客户端 worker（`lucy_query`×5、`lucy_catalog`×15（低于 20 路目录读取上限）、`wiki_search`×30），按 4s 周期错峰（80ms 间隔）持续发压：平均 12.5 rps、峰值 50 路并发客户端；
- trace 清理负载：每 30s 向 `audit.sqlite.trace_events` 写入 3,000 条 400 天前旧行（唯一前缀），由 MCP lazy purge（采样率 1）按保留期清理，共 30 轮 90,000 行；
- 策略编译负载：压测开始前 1 次提交 500 行级策略，此后每 90s 在 `enabled-tables=["orders"]` 与 `["orders","people"]` 间切换触发 policy commit + execution reload，共 9 轮；
- 全程挂接 `stability-sentinel.mjs --mode=gate`（15s 采样、`--continuity-mode=http`）与前后 `process-continuity-gate`（HTTP 通道）校验。

## 4. 原始证据文件

- `day0-report.json` — Day-0 runner 全量报告（`UAT-0316-R0/01/03/04/05/06/07`）
- `uat-0316-02-circuit-breaker.json` — 熔断负控独立栈报告
- `soak-report.json` — 15 分钟混部压测报告（含 liveness/MCP/日志计数/continuity/cleanup/checks）
- `soak-sentinel.json` — `stability-sentinel --mode=gate` 汇总
- `attempt0-host-jitter-probe.json` — 环境阻塞首败探针（OrbStack 2.2.5 VM 定时器抖动）
- `attempt1-seeder-lock-hold.json` — 压测夹具首败（seeder 全表 DELETE 持 SQLite 写锁；已修复并经本次重跑验证）

## 5. 环境清理

- 隔离栈 `lucy-uat-req0316-s42` 已执行 `docker compose … down`（保留 named volume `lucy-uat-req0316-s42_lucy-sqlite-demo-data`）；熔断负控临时项目 `lucy-req0316-cb-efe2` 已 `down -v` 且 0 残留。
- 夹具残留：`uat0316_*` 角色/用户 0、旧 trace 行 0；access.yaml 与备份 SHA 一致。
