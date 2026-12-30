审计已完成（全程只读，未修改任何文件）。以下结论均基于当前工作树 `a3c9aae99`；涉及版本差异时分别对照 `v0.44.0`、`v0.44.2`、`v0.45.0`（`21e5b9b0`）。

---

# 1. 父进程 Supervisor / Watchdog 架构与阈值

## 1.1 进程树与职责

- **容器 PID 1**：`scripts/runtime/docker-entrypoint.sh`
  - 派生 **KTX supervisor**（`lucy-supervisor` 子进程）与 **WebUI 子进程**（`node --import webui-exit-monitor.mjs --import tsx server/index.ts`，见 `scripts/runtime/docker-entrypoint.sh:1189`）。
  - `lucy_supervise_webui_and_ktx`（`scripts/runtime/docker-entrypoint.sh:1339`）是父看门狗主循环：
    - 监控 KTX supervisor 是否退出；退出即 `shutdown <status>`（`scripts/runtime/docker-entrypoint.sh:1348`）。
    - 采样 WebUI 存活状态、判定 stall、执行替换、处理冷却/预算/熔断。
- **WebUI 子进程内**：
  - `webui/server/runtime/authorization-write-liveness.ts`：写者许可、通道进度、`readLivenessProgress()`（`webui/server/runtime/authorization-write-liveness.ts:652`）、替换预算持久化（`webui/server/runtime/authorization-write-liveness.ts:756`）。
  - `webui/server/runtime/probe-fast-path.ts`：注册 `/api/livez` 与 loopback-only `/api/internal/liveness-progress` 快路径（`webui/server/runtime/probe-fast-path.ts:38`）。
  - `webui/server/runtime/process-drain.ts`：整实例 DRAINING 生命周期与 `SERVICE_DRAINING` 503 拒绝（`webui/server/runtime/process-drain.ts:33`）。
  - `webui/server/runtime/event-loop-delay.ts`：进程内事件循环延迟直方图 + 仅诊断型 stall 探测。
  - `webui/server/runtime/stuck-watchdog.ts` + `self-heal.ts`：进程内"假活"看门狗（display/MCP 业务探针），可请求父进程替换（`webui/server/runtime/self-heal.ts:185`）。
- **父侧判定逻辑在 TS 中实现**：每 2s 调用 `scripts/runtime/webui-replace-supervisor-tick.ts` 或预编译 bundle `webui/server/../dist/runtime-js/webui-replace-supervisor-tick.mjs`，状态落盘 `.ktx-ui/webui-replace-supervisor-state.json`（`webui/server/runtime/webui-replace-supervisor.ts:114`）。

## 1.2 父看门狗一次 tick 的精确流程

1. **循环节拍**：`next_tick += 2000ms`（`scripts/runtime/docker-entrypoint.sh:1447`）；若上次 tick 超时（如替换/预算 CLI），下一轮立即执行且重置基准（`scripts/runtime/docker-entrypoint.sh:1453`）。
2. **存活探针**：
   - `curl -sf --max-time 1 http://127.0.0.1:${LUCY_WEBUI_PORT}/api/internal/liveness-progress`（`scripts/runtime/docker-entrypoint.sh:1262`）。
   - 1s 内返回 200 且响应非空 → `sched=1`；否则 `sched=0`（`scripts/runtime/docker-entrypoint.sh:1401`）。
   - 探针是 loopback-only（非 loopback 返回 403，`webui/server/runtime/probe-fast-path.ts:44`），并在 auth 之前注册（`webui/server/index.ts:1446`）。
3. **解析进度**：父 shell 再起一个 `node -e` 读 JSON（`scripts/runtime/docker-entrypoint.sh:1403`），取 `writeAdmitted` 与 `startupReady`（要求 `processGeneration === LUCY_WEBUI_GENERATION`）。
4. **写 supervisor 状态并判定**：
   - `probeFinished` 追加 `schedulable` 布尔，保留最近 12（`HISTORY=12`，`webui/server/runtime/webui-replace-supervisor.ts:16`、`:70`）。
   - **不可调度确认**：最近连续 3 次探针未完成 → `eventLoopUnschedulableConfirmed`（`webui/server/runtime/authorization-write-liveness.ts:694`、`webui/server/runtime/webui-replace-supervisor.ts:101`）。
   - **业务 stall 确认**：每个 2s 间隔构造 `BusinessStallSample`；只有前/后样本均满足 `schedulable && writeAdmitted && governanceDemand && mcpDemand`、`current.upstreamSupportsLocalFault`、`processGeneration` 与 `writerGeneration` 不变，且 `accessWrite/governanceRead/mcp` 三通道 progress 均未前进，才算 1 个 stall interval；连续 3 个 → `businessStallConfirmed`（`webui/server/runtime/authorization-write-liveness.ts:680`、`:690`）。
   - **替换建议** `replaceRecommended = unschedulableConfirmed || businessStallConfirmed || progress.writeOverdue || progress.replacementRequested`（`webui/server/runtime/webui-replace-supervisor.ts:107`）。
5. **启动期例外**：若 `startupReady !== true`，不跑 tick；仅当 `now - LUCY_WEBUI_STARTED_MS >= 55000` 时置 `replace_flag=1`，原因记为 `startup_deadline`（`scripts/runtime/docker-entrypoint.sh:1424`、`:1430`）。
6. **执行替换**：`lucy_webui_supervisor_replace`（`scripts/runtime/docker-entrypoint.sh:1316` 起）：
   - 先调用 `lucy_webui_replace_allowed` → 用 **tsx** 执行 `scripts/runtime/webui-replace-budget.ts`（`scripts/runtime/docker-entrypoint.sh:1233`），调用 `commitReplaceAttempt` 读写预算文件（`webui/server/runtime/authorization-write-liveness.ts:756`）。
   - 允许：记录本次 attempt（先记账后动手），`SIGTERM` → 最多 25×0.2s=**5s** → `SIGKILL` → 最多 15×0.2s=**3s** 确认（共 **≤8s**，`scripts/runtime/docker-entrypoint.sh:1195`、`:1206`、`:1217`、`:1225`）。
   - `LUCY_WEBUI_GENERATION++`，启动新进程（`scripts/runtime/docker-entrypoint.sh:1327`、`:1189`），删除 supervisor 状态文件（`:1192`）。
   - 立即 `kill -0` 判断 start_failed；成功则清零连续替换失败数（`scripts/runtime/docker-entrypoint.sh:1329`、`:1334`）。
   - 拒绝：`LUCY_WEBUI_RETRY_AFTER_MS=nextAllowedAtMs`，`cooling=1`；**不 TERM/KILL 现有进程**（`scripts/runtime/docker-entrypoint.sh:1439`，`scripts/runtime/webui-replace-watchdog.sh:9`）。
7. **冷却循环**：仍每 tick 采样 liveness；若 tick 返回 `replaceRecommended=false`，则 `recovered_during_cooldown` 并 `cooling=0`（`scripts/runtime/docker-entrypoint.sh:1356`、`:1364`）。到 `nextAllowedAtMs` 且 KTX 实例未变时尝试 `cooldown_elapsed` 替换；熔断打开则 `shutdown 78`（`scripts/runtime/docker-entrypoint.sh:1371`、`:1374`）。
8. **非预期退出分支**：回收子进程，检查熔断；KTX 实例未变则 `unexpected_exit` 替换，否则记录失败并进入 cooling（`scripts/runtime/docker-entrypoint.sh:1385`）。

## 1.3 常量/阈值总表

| 项 | 精确值 | 位置 |
|---|---|---|
| 父循环周期 | 2000 ms | `scripts/runtime/docker-entrypoint.sh:1447` |
| 存活探针超时 | 1 s（`curl --max-time 1`） | `scripts/runtime/docker-entrypoint.sh:1262` |
| 声明但未实际使用 | `LIVENESS_SAMPLE_INTERVAL_MS=2000`、`LIVENESS_SAMPLE_BUDGET_MS=1000`（死常量） | `webui/server/runtime/authorization-write-liveness.ts:33`、`:34` |
| 确认间隔数 | `STALL_INTERVALS=3` | `webui/server/runtime/authorization-write-liveness.ts:35` |
| 不可调度确认耗时 | 3×2s ≈ **6s**（不含进程/探针开销） | `webui/server/runtime/authorization-write-liveness.ts:694` |
| 业务 stall 确认 | 连续 3 个 2s 间隔无任何通道 progress ≈ **6s** | `webui/server/runtime/authorization-write-liveness.ts:680`、`:690` |
| 写者 settles 预算（`writeOverdue`） | `ACCESS_WRITE_SETTLE_BUDGET_MS = 60_000` | `webui/server/runtime/authorization-write-liveness.ts:27` |
| 写准备墙钟预算 | 默认 45s；最小 5s；最大 300s | `webui/server/runtime/authorization-write-liveness.ts:24`、`:25`、`:26` |
| 候选/锁等待预算 | 15s / 15s | `webui/server/runtime/authorization-write-liveness.ts:22`、`:23` |
| **替换预算窗口** | `REPLACE_WINDOW_MS = 30 × 60 × 1000`（30 分钟滑动） | `webui/server/runtime/authorization-write-liveness.ts:31` |
| 窗口内允许次数 | `REPLACE_MAX_ATTEMPTS = 3`；超限 `nextAllowedAtMs = 最早 attempt + 30min` | `webui/server/runtime/authorization-write-liveness.ts:32`、`:716` |
| TERM→KILL 宽限 | 5s（25×0.2s） | `scripts/runtime/docker-entrypoint.sh:1206` |
| KILL 确认 | 3s（15×0.2s），总计 ≤8s | `scripts/runtime/docker-entrypoint.sh:1217`、`:1225` |
| 启动就绪截止 | `> = 55000 ms` 触发 `startup_deadline` | `scripts/runtime/docker-entrypoint.sh:1424` |
| 连续替换失败熔断 | `LUCY_WEBUI_CIRCUIT_LIMIT=3`，退出码 78 | `scripts/runtime/webui-replace-watchdog.sh:7`、`:44` |
| 子进程 drain 预算 | `DRAIN_BUDGET_MS = 20_000` | `webui/server/runtime/process-drain.ts:23` |
| drain ACK 等待 | 5s | `scripts/runtime/docker-entrypoint.sh:137` |
| 整实例停机预算 | supervisor/KTX 10s + orphan 5s + wrap 5s + drain 20s = **40s** | `webui/server/runtime/process-drain.ts:24`、`:27`；`scripts/runtime/docker-entrypoint.sh:134` |
| 外部 stop grace | ≥45s（compose `stop_grace_period: 45s`） | `webui/server/runtime/process-drain.ts:28` |
| 替换预算 CLI | **tsx** 启动（非 bundle） | `scripts/runtime/docker-entrypoint.sh:1233` |
| tick 执行 | 预编译 bundle 优先，否则 tsx | `scripts/runtime/docker-entrypoint.sh:1304` |
| 事件循环直方图 | resolution 20 ms，滚动窗口 60 s | `webui/server/runtime/event-loop-delay.ts:6`、`:7` |
| 进程内 stall 诊断 | 探针 250 ms，默认阈值 1000 ms，冷却 10 s；**只写诊断，不触发重启** | `webui/server/runtime/event-loop-delay.ts:40`、`:41`、`:42`、`:81` |
| 健康观测快照 | 1 s 刷新；`/api/health` 读内存快照 | `webui/server/runtime/health-observability.ts:45` |
| runtime blackbox 心跳 | 每 5s 写 `.ktx-ui/runtime-heartbeat.json` | `webui/server/runtime/runtime-blackbox.ts:192` |
| 进程内 stuck watchdog | interval 10s，window 60s，inPlace 120s，retry 30s，probe timeout 8s，3 次重启/30min | `webui/server/runtime/stuck-watchdog.ts:85` |
| 进程内本地拥塞判定 | event-loop p99 ≥ 1000 ms；本地拥塞时**拒绝重启** | `webui/server/admin/mcp-runtime.ts:84`；`webui/server/runtime/self-heal.ts:187` |
| 上游重载总截止 | 60s（`LUCY_KTX_RELOAD_TIMEOUT_MS` 上限 60s） | `webui/server/ktx-mcp-reload.ts:125`、`:275` |
| 重载在途 drain | `min(20s, env || 5000ms)`，默认 **5s** | `webui/server/ktx-mcp-reload.ts:138` |
| 重载 KTX stop / start | stop ≤10s；start ≤20s | `webui/server/ktx-mcp-reload.ts:156`、`:170` |
| MCP reload 准入等待 | 默认 **4s**（可配 1–10s）；最大排队 256；in-flight grace 5s | `webui/server/runtime/mcp-process-work.ts:43`、`:45`、`:46`、`:47` |
| 503 Retry-After | 夹取 1..30s，缺省 2s；deadline 用单调时钟 | `webui/server/runtime/unavailable-retry-after.ts:14`、`:17`、`:165` |
| 显示构建等待 | 10s；恢复等待 1.5s；最多 3 次；并发 build 4；IO 并发 2 | `webui/server/display-snapshot.ts:78`、`:81`、`:83`、`:88`、`:93` |
| 显示 C 类持续失败阈值 `D_max` | **180s**（与 self-heal `T_B` 对齐） | `webui/server/display-snapshot.ts:90` |
| 响应提交门 | 缓冲 8 MiB；墙钟 30s | `webui/server/security/response-commit.ts:49`、`:50` |
| MCP 上游超时 | socket 空闲 90s；单次硬截止 120s | `webui/server/proxy/mcp-proxy.ts:489`、`:500` |
| 重载等待默认 | `reloadInflightGraceMs` 默认 5s | `webui/server/runtime/mcp-process-work.ts:47` |
| 发布协调器 | 默认等待 15s、最多 1 waiter、Retry-After 5s；stale lock 30min | `webui/server/publish-coordinator.ts:156`、`:174`、`:176` |
| 重活容量 | 全局 running 2、每类 1、等待 16、每身份每类 4、等待截止 5s | `webui/server/runtime/heavy-work-capacity.ts:13` 起 |
| 审计 trace worker | timeout 8s，warm worker 1，空闲 180s，heap 256MB | `webui/server/admin/audit-trace-read-worker-client.ts:47`、`:83` |

## 1.4 子进程 DRAINING 生命周期

- 收到 `SIGTERM`/`SIGINT` 或检测到父请求文件 → `beginInstanceShutdown`（`webui/server/runtime/process-drain.ts:191`）。
- 同一 tick 内原子切到 `DRAINING`（`webui/server/runtime/process-drain.ts:329`），同步执行 `drainingSyncListeners`（`:337`）、停止重活调度（`:345`）、写 exit testament、写 ACK（`:357`），等待 `inFlight.size === 0 && heavy runningTotal === 0 && writerSlotReusable()`，最长 20s（`:375`、`:377`、`:380`），到点取消运行中重活并 `STOPPING → STOPPED`（`:393`、`:409`、`:411`），随后 `process.exit(0)`（`webui/server/runtime/process-drain.ts:116` 起）。
- 在 DRAINING 期间新业务请求：Web 侧 `tryAdmitBusinessWork` 返回 `ServiceDrainingError`（status 503，`webui/server/runtime/process-drain.ts:35`），由 `webui/server/index.ts:1532` 回 503 `SERVICE_DRAINING`；MCP 侧由 `admitMcpProcessWork`/`mcp-proxy` 回 503 `SERVICE_DRAINING`（`webui/server/proxy/mcp-proxy.ts:16250`）。
- **正常停机**：父进程走 `lucy_request_and_wait_drain`（写请求文件 + TERM，等 ACK 5s，等 drain 20s，最后 wrap 5s，`scripts/runtime/docker-entrypoint.sh:1481` 起），总预算 ≤40s。
- **替换停机**：父进程 `lucy_stop_webui_for_replace` 只发普通 TERM 并等 **5s** 就 KILL（`scripts/runtime/docker-entrypoint.sh:1204`），与子进程 20s drain 预算严重不匹配（详见缺陷 F2/F4）。

## 1.5 事件循环监控的两套口径

1. **父进程外部探针**（决定是否替换）：
   - 以 1s 超时请求 `/api/internal/liveness-progress`；任何一次 1s 内未完成都记为 `schedulable=false`；连续 3 次 → `eventLoopUnschedulableConfirmed` → 替换（`webui/server/runtime/authorization-write-liveness.ts:694`）。
   - 只测"HTTP 响应是否在 1s 内返回"，无法区分事件循环阻塞、CPU 配额节流、socket/accept 排队、前置 hook 阻塞、或 writer relay 的 IPC 阻塞（见 F10）。
2. **进程内直方图/诊断**：
   - `monitorEventLoopDelay({ resolution: 20 })`，60s 窗口，`p99/max` 暴露到 `/api/health`（`webui/server/runtime/event-loop-delay.ts:7`、`:29`）。
   - 250ms 定时探针，延迟 ≥1000ms 时只记录 `event_loop_stall` 诊断（冷却 10s），不触发自救（`webui/server/runtime/event-loop-delay.ts:81`）。
   - `self-heal` 用 `elP99 >= LOCAL_CONGESTION_EVENT_LOOP_P99_MS=1000` 判定"本地拥塞"，并据此**抑制**重启请求（`webui/server/runtime/self-heal.ts:94`、`:187`），交由父看门狗处理。
   - 另有 `trace/evidence.ts` 的 10ms resolution 直方图（仅证据）与 5s 心跳写入（`webui/server/runtime/runtime-blackbox.ts:192`）。

## 1.6 版本差异（v0.44.0 → v0.44.2 → v0.45.0 `21e5b9b0` → HEAD）

### `v0.44.0` → `v0.44.2`
（提交 `ecc8211c8`、`4cde1889d`、`ca85b89a5`）

- `docker-entrypoint.sh`：
  - 增强退出取证与子进程回收：`LUCY_WEBUI_BATCH`、`webui-exit-monitor.mjs`、`lucy_reap_webui` 写 `runtime-exits/<batch>.<gen>.parent.json`（含 status/action/parentSignal）（`scripts/runtime/docker-entrypoint.sh:1158`、`:1189` 起）。
  - **未改**看门狗阈值/判定逻辑（2s / 3 次 / 5s+3s / 30min/3 次均不变）。
- `display-snapshot.ts`：Linux 下引入 `SemanticDirectoryWatches` + scan 去抖，避免大量语义文件写入时递归 `fs.watch` 把事件循环拖死；`scheduleReconcile` 在 metadataTask 进行中时不吞通知（`webui/server/display-snapshot.ts:1510` 起）。
- `heavy-work-capacity.ts`：新增 `audit_trace_read` 重活类（每类仍限 1）。
- `response-commit.ts`：修复 response `finish/close` 监听器转移，避免耗尽监听器预算/重复结算。

### `v0.44.2` → `v0.45.0`（`21e5b9b0`）
（REQ-0316 / REQ-0319 等；watchdog 相关改动最多）

- `docker-entrypoint.sh`：
  - **2s tick 不再每次冷启 tsx**：优先运行镜像内预编译 bundle `dist/runtime-js/webui-replace-supervisor-tick.mjs`（`scripts/runtime/docker-entrypoint.sh:120`、`:1304`）。v0.44.2 及之前每 2s 都 `tsx` 起一次，2C 容器上持续 CPU 抖动。
  - 每次启动 WebUI 前同步预构建 reconciliation worker bundle（esbuild，`scripts/runtime/docker-entrypoint.sh:1188`、`:1277` 起）。
  - **预算拒绝语义反转（REQ-0316 G-01）**：v0.44.2 在 `RETRY_AFTER_MS>0` 时会先 `lucy_stop_webui_for_replace` 把活进程 TERM/KILL 掉再等冷却；v0.45.0 改为 `budget_denied_hold`、**绝不杀活进程**，只设置 `cooling=1`（`scripts/runtime/docker-entrypoint.sh:1439`；`scripts/runtime/webui-replace-watchdog.sh:9`）。
  - 新增冷却期 liveness 采样 + `recovered_during_cooldown`（`scripts/runtime/docker-entrypoint.sh:1356`）。
  - 新增连续替换失败计数/熔断（3 次 → 退出 78 → `shutdown 78`），新增 `start_failed` 即时检测和成功后清零（`scripts/runtime/docker-entrypoint.sh:1329`、`:1334`、`:1372`、`:1387`、`:1432`）。
- 新增 `scripts/runtime/webui-replace-watchdog.sh`：hold/recovered/circuit 助手，默认 `CIRCUIT_LIMIT=3`。
- `authorization-write-liveness.ts`：仅 `COMPILE_SLICE_MAX_MS` 从 **100 → 16**（降低单次同步编译切片对事件循环的阻塞）；`STALL_INTERVALS=3`、30min/3 次预算、60s settle 预算**均未变**。
- `process-drain.ts`：新增 `drainingSyncListeners`，在 TERM 的同一 tick、首个 await 之前同步锁死 `SERVICE_DRAINING` 并停止重活调度（`webui/server/runtime/process-drain.ts:337`）。预算常量（20s/40s/45s）未变。
- `mcp-process-work.ts`（**扩大 + 缩短**）：
  - 旧逻辑：仅 enabled-table 写入触发、仅 POST 等待、128 队列、固定 10s hold（`waitForTableReload`）。
  - 新逻辑：**所有 reload 来源 + GET/POST `/mcp`** 统一进入 `waitForReloadAdmission`；默认 hold **4s**（1–10s 可配）、队列 256；新增 `ready/reload_failed/draining` 结果、SSE 优雅通知与关闭、reload generation、drain 唤醒（`webui/server/runtime/mcp-process-work.ts:43`、`:88`、`:235`、`:269`）。
- 新增 `unavailable-retry-after.ts`：MCP reload/drain 503 统一 `Retry-After 1..30s`（缺省 2s），单调时钟 deadline，body 增加 `retryable/retryAfterMs/reloadGeneration`（`webui/server/runtime/unavailable-retry-after.ts:20`、`:165`）。
- `publish-coordinator.ts`：锁文件 payload 更新改为临时文件 `wx` + `rename`（此前直接覆盖写，可能产生撕裂锁文件；`webui/server/publish-coordinator.ts:568`）。阈值未变。
- `heavy-work-capacity.ts`：新增 `onTerminalError` 同步终因锁定（无阈值变化）。

### `v0.45.0`（`21e5b9b0`）→ HEAD（`a3c9aae99`）

- **看门狗相关全部文件 blob 完全相同**：`docker-entrypoint.sh`、`webui-replace-watchdog.sh`、`authorization-write-liveness.ts`、`process-drain.ts`、`mcp-process-work.ts`、`webui-replace-supervisor.ts`、`event-loop-delay.ts`、`stuck-watchdog.ts`、`heavy-work-capacity.ts`、`unavailable-retry-after.ts`、`display-snapshot.ts`、`display-http.ts`、`publish-coordinator.ts`、`response-commit.ts`。即阈值、判定、预算与 v0.45.0 完全一致。
- **拓扑差异**：`v0.45.0` 不是 HEAD 的祖先（merge-base 为 `a035c56c8`）。HEAD 比 merge-base 多 2 个纯文档提交；`v0.45.0` 分支比 HEAD 多 24 个提交，其中包含代理层修复 `REQ-0218/0219/0220`（`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/admission.ts`、`question-experience.ts`、`audit-test-reconcile.ts`）：包括断连时 body 读取/回执处理、协议响应关闭回调沿用 trace/入口标识、legacy 续查计费作用域修正。**HEAD 不含这些代理修复**。

---

# 2. `webui/server/` 中所有 HTTP 502 / 503 来源目录

> 说明：WebUI 正常业务的外层 502（网关/LB 连接被拒）来自进程未监听或被 SIGKILL，不在 server 源码中；`webui/server/` 内部实际产生 502 的地方很少，下表全部列出。

## 2.1 502 来源（全部）

| 位置 | 代码/触发 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts:16630` | **兜底 502**：admission/dispatch 外层任意未预期异常且 headers 未发送；`BodyTooLargeError` 例外（413，`webui/server/proxy/mcp-proxy.ts:536`、`:16630`）。注意：KTX 正常不可用走 HTTP 200 JSON-RPC error，不是 502（`webui/server/proxy/mcp-proxy.ts:15014` 起）。 |
| `webui/server/security/response-commit.ts:325` | 响应缓冲超过 `maxBufferBytes`（默认 8MiB，`webui/server/security/response-commit.ts:49`）或测试注入 → 502 `RESPONSE_TOO_LARGE`（`webui/server/security/response-commit.ts:322` 起）。 |
| `webui/server/admin/mcp-playground.ts:218` | 受控试调 live smoke：对本地 MCP 的 `fetch` 抛错/30s abort → 502 `upstream_error`（`webui/server/admin/mcp-playground.ts:199` 起）。 |
| `webui/server/ipc/uds-provider.ts:327` | 内部 UDS IPC 响应超过上限时写 **502 + 空体 + `WIRE_ERROR_HEADER: RESPONSE_TOO_LARGE`**（非对外 HTTP；对端在 `webui/server/ipc/uds-provider.ts:609` 识别并转为 `UNAVAILABLE`）。 |
| `webui/server/proxy/audit-test-faults.ts:65` | 测试注入：强制 `ResponseGate.append` 走 oversize → 502（仅 `LUCY_AUDIT_TEST_FAULTS=1`）。 |

## 2.2 代理 / MCP 网关（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/proxy/admission.ts:502` | 准入首条 canonical ledger `onReceived` 写入失败 → 503 `AUDIT_UNAVAILABLE`（不分派、不缓冲，`retry-after: 1`）。 |
| `webui/server/proxy/mcp-proxy.ts:11768` | 问询预算 `stop` 且 `isBudgetUnavailable`（持久存储故障）→ 503（JSON-RPC `-32000 audit_unavailable`）。 |
| `webui/server/proxy/mcp-proxy.ts:12998` | `beginOutcome.code === "budget_failed"` → 503。 |
| `webui/server/proxy/mcp-proxy.ts:12206` | 语义恢复判定 `SERVICE_DRAINING` → `sendUnavailableWithRetryAfter` 503。 |
| `webui/server/proxy/mcp-proxy.ts:14117` | 查询/读源/解释路径同上 `SERVICE_DRAINING` → 503。 |
| `webui/server/proxy/mcp-proxy.ts:15014` | tools/call 异常分支且生命周期为 DRAINING/STOPPING/STOPPED → 503。 |
| `webui/server/proxy/mcp-proxy.ts:16180` | 在 reload 窗口内等待准入，reload 结束 `outcome === "reload_failed"` → 503 `EXECUTION_RUNTIME_RELOADING`。 |
| `webui/server/proxy/mcp-proxy.ts:16214` | dataPlane：`/readyz` 未就绪 → 503（`/livez` 仍 200）。 |
| `webui/server/proxy/mcp-proxy.ts:16226` | dataPlane：`BOOTING` 或 `SERVING && !ready` → 503 `ACCESS_RECOVERY_REQUIRED`。 |
| `webui/server/proxy/mcp-proxy.ts:16252` | 业务 admit 失败 / 生命周期 DRAINING/STOPPING/STOPPED → `sendUnavailableWithRetryAfter` 503（`SERVICE_DRAINING` 或 `EXECUTION_RUNTIME_RELOADING`）。 |
| `webui/server/proxy/mcp-proxy.ts:16273` | GET `/mcp` 空闲流在 reload 窗口内 → 503（`reloadGeneration`）。 |
| `webui/server/proxy/mcp-proxy.ts:16098` | recovery ingress：MCP 非探针且 `permitsMcp` 不通过 → 503 `recoveryDenied`。 |
| `webui/server/proxy/mcp-proxy.ts:16104` | recovery freeze 入场失败 → 503 `freezeDenied` + `retry-after: 1`。 |
| `webui/server/runtime/unavailable-retry-after.ts:191` | 统一 503 写出口（`UNAVAILABLE_HTTP_STATUS=503`，`Retry-After` 1..30s）。 |
| `webui/server/runtime/mcp-process-work.ts:12` | `McpReloadInProgressError.statusCode = 503`（由 mcp-proxy 映射成 503）。 |
| `webui/server/runtime/daily-writer.ts:102` | REQ-0327 单写者 relay：MCP 请求的 `check` IPC 失败 → 503 `DAILY_WRITE_UNAVAILABLE`。 |

## 2.3 执行层 reload / 配置保存（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/ktx-mcp-reload.ts:125` | 重载总截止 60s；`waitForIdle` 默认 5s 超时直接返回 `failed`（`:139`）。 |
| `webui/server/ktx-mcp-reload.ts:156` | `ktx mcp stop` 非 0 → `failed`。 |
| `webui/server/ktx-mcp-reload.ts:170` | start 阶段 ≤20s；未通过 `daemon started`/端口/连接级配置校验 → `failed`（`:199` 起）。 |
| `webui/server/index.ts:309` | `settleExecutionRuntime`：reload 状态非 `reloaded/started` → 抛 503 `EXECUTION_RUNTIME_NOT_LOADED`。 |
| `webui/server/index.ts:3019` | 新建连接已写 `ktx.yaml`，但执行层未加载 → 503 `EXECUTION_RUNTIME_NOT_LOADED` + `Retry-After: 3`。 |
| `webui/server/index.ts:3477` 起 | enabled-tables 路径把执行层 503 降级为响应字段 `executionRuntimePending: true`（不整单硬 503，仍写审计日志）。 |
| `webui/server/admin/roles.ts:2264` / `webui/server/runtime/split-wal-write-runtime.ts:724` | WAL 结果 `runtime_confirmation_pending` / `pending` → 503 `RUNTIME_CONFIRMATION_PENDING`；`recovery` → 503 `ACCESS_RECOVERY_REQUIRED`（`split-wal-write-runtime.ts:732`）。 |
| `webui/server/runtime/split-wal-write-runtime.ts:428` | `writeUnavailable` 统一 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。 |
| `webui/server/admin/routes/hive.ts:356` / `:454` | `updateHiveEnabledTables` 遇到 503 原样抛出（由 error handler 输出 503）。 |
| `webui/server/hive/publication.ts:23` | Hive 配置代次未确认 → 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。 |

## 2.4 运行时生命周期 / 守护 / 准入（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/runtime/process-drain.ts:35` | `ServiceDrainingError` 503 `SERVICE_DRAINING`。 |
| `webui/server/index.ts:1532` | Web 全局 onRequest admit 屏障：DRAINING 后所有 `/api/*`（probe 例外）→ 503 `SERVICE_DRAINING`。 |
| `webui/server/index.ts:1280` | `splitReadOnlyTest` 只读剖面门禁：未在白名单的读写 → 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。 |
| `webui/server/index.ts:1638` | `/api/readyz`：未 ready → 503（`warming_up`/`draining`）。 |
| `webui/server/index.ts:1646` | `/api/readyz`：self-heal 判定 `unhealthy`/STUCK → 503 `reason=stuck`。 |
| `webui/server/index.ts:3188` | schema_discovery 重验时安全存储不可用 → 抛 503 `AUTH_STATE_UNAVAILABLE`。 |
| `webui/server/index.ts:3293` | enabled-tables 在只读剖面 → 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。 |
| `webui/server/recovery/admission.ts:281` | recovery freeze 入场失败 → 503 `freezeDenied` + `retry-after: 1`（所有非白名单 API）。 |
| `webui/server/recovery/admission.ts:317` | 状态非 verified / 凭据不在允许列表 → 503 `recoveryDenied`（除少量白名单）。 |
| `webui/server/runtime/daily-writer.ts:89` | direct HTTP：relay 检查失败 → 所有非探测请求 503 `DAILY_WRITE_UNAVAILABLE`（含普通 GET；只豁免 health/livez/readyz）。 |
| `webui/server/runtime/daily-writer.ts:19` | `WriteUnavailable` 类 statusCode 503。 |
| `webui/server/background-probes.ts:25` | 探测队列满 `PROBE_QUEUE_FULL` → 503 `retryAfterSeconds=1`（自动探测在 display-http 降级为 200；手工仍 503）。 |
| `webui/server/background-probes.ts:51` | 队列超时 `PROBE_QUEUE_TIMEOUT` → 503。 |
| `webui/server/ktx.ts:25` | `KtxCliError.statusCode = 503`（KTX CLI 不可用/失败，经各路由与 error handler 输出）。 |
| `webui/server/runtime/semantic...` 无该文件；语义导出见下。 |
| `webui/server/semantic-asset-export.ts:469` | 语义资产导出审计账本不可写 → 抛 503 `SECURITY_STORE_UNAVAILABLE`。 |

## 2.5 Display Snapshot（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/display-snapshot.ts:125` | `DisplaySnapshotBusyError.statusCode = 503`；但 `webui/server/display-http.ts:84` 的 `replyIfDegradedRead` 会把除 `reconcile_failed` 外的 Busy 转成 **200 `pending`**，所以主路径不直接 503。 |
| `webui/server/display-snapshot.ts:172` | `DisplayReconciliationFailedError.statusCode = 503`：某 scope 连续 `reconcile_failed` 超过 `D_max=180s`（`webui/server/display-snapshot.ts:881`、`:886`）→ 503。 |
| `webui/server/admin/agents.ts:1326` | 抛 `DisplaySnapshotBusyError("reconcile_failed")`：因 `reason === "reconcile_failed"` 不被 `replyIfDegradedRead` 转换，落到全局 error handler → **503 `DISPLAY_SNAPSHOT_BUSY`**。 |
| `webui/server/display-snapshot.ts:1235` | `generation_changed` Busy → 主路径 200 pending（若被其他路由直接抛出则由 error handler 处理）。 |

## 2.6 Publish Coordinator（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/publish-coordinator.ts:125` | `PublishCoordinatorBusyError.statusCode = 503`：锁被占用且（非 bounded-wait kind，或 waiters 满/15s 超时/入参 deadline 已过）。 |
| `webui/server/admin/access-roles-agent-concurrent-edit.ts:465` | Role/Agent 编辑路由显式映射 `PUBLISH_COORDINATOR_BUSY` → 503 + `Retry-After`（默认 5s）。 |
| `webui/server/admin/access-roles-agent-concurrent-edit.ts:319` | `connectionFenceBusy` 合成同型 BusyError（走同一 503 映射）。 |
| `webui/server/admin/routes/row-policy.ts:566` | 行策略模板路径将 Busy 映射为 **409**（非 503）；其余直接抛给 error handler 则为 503。 |
| `webui/server/ops/ops-locks.ts:139` | Ops 锁将 `PublishCoordinatorBusyError` 转为 Ops busy code（非 HTTP 直接 503，取决于上层）。 |

## 2.7 Heavy-Work Capacity 与 Worker 客户端（503）

> `WorkloadCapacityBusyError` 本身是 **429**（`webui/server/runtime/heavy-work-capacity.ts:40`、`:41`），但多条路由把它映射为 503 `AUDIT_QUERY_BUSY`，造成同因不同码。

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/admin/audit.ts:5374` | 审计来源统计：`WorkloadCapacityBusyError`/`AuditSourcesTimeoutError`/`AuditSourcesOverloadedError` → 503 `AUDIT_QUERY_BUSY` + `Retry-After: 3`。 |
| `webui/server/admin/audit.ts:5667` | 审计汇总统计：`WorkloadCapacityBusyError` → 503 `AUDIT_QUERY_BUSY`。 |
| `webui/server/admin/audit-inquiry-trace-read.ts:1148` | 审计 trace 读：`WorkloadCapacityBusyError` → 503 `AUDIT_QUERY_BUSY`。 |
| `webui/server/admin/audit-inquiry-trace-read.ts:1159` | `AuditTraceReadTimeoutError` → 503 `AUDIT_TRACE_READ_TIMEOUT`（`Retry-After: 3`）。 |
| `webui/server/admin/audit-inquiry-trace-read.ts:1170` | `AuditTraceReadOverloadedError` → 503 `AUDIT_TRACE_READ_OVERLOADED`。 |
| `webui/server/admin/routes/access-map.ts:184` | `WorkloadCapacityBusyError` → 503 `AUDIT_QUERY_BUSY`。 |
| `webui/server/admin/routes/access-map.ts:195` | `AccessMapReadTimeoutError` → 503 `ACCESS_MAP_READ_TIMEOUT`。 |
| `webui/server/admin/routes/access-map.ts:206` | `AccessMapReadOverloadedError` → 503 `ACCESS_MAP_READ_OVERLOADED`。 |
| `webui/server/eval/monitor.ts:302` | eval 监控字段 worker 超时/过载/容量（`MonitorFieldTimeoutError` 等）→ 503 + `Retry-After: 3`。 |
| `webui/server/admin/diagnostics-incident-bundle.ts:583` | 诊断包导出重活容量忙 → 503 `DIAGNOSTIC_EXPORT_BUSY` + `Retry-After: 3`。 |
| `webui/server/admin/audit-trace-read-worker-client.ts:22` / `:33` | `AuditTraceReadTimeoutError`（8s）/ `AuditTraceReadOverloadedError`（warm slot 忙/worker 非 0 退出）statusCode 503。 |
| `webui/server/admin/access-map-read-worker-client.ts:17` / `:28` | `AccessMapReadTimeoutError` / `AccessMapReadOverloadedError` statusCode 503。 |
| `webui/server/admin/audit-sources-worker-client.ts:17` / `:27` | `AuditSourcesTimeoutError` / `AuditSourcesOverloadedError` 503。 |
| `webui/server/admin/governance-audit-worker-client.ts:17` / `:26` | `GovernanceAuditTimeoutError` / `GovernanceAuditOverloadedError` 503。 |
| `webui/server/admin/governance-agent-p95-worker-client.ts:13` | `GovernanceAgentP95TimeoutError` 503（`:48` 超时 reject）。 |
| `webui/server/eval/monitor-field-worker-client.ts:14` / `:24` | `MonitorFieldTimeoutError` / `MonitorFieldOverloadedError` 503。 |
| `webui/server/admin/reconciliation-read-worker-client.ts:89` / `:98` | `ReconciliationExecutionTimeoutError` / `ReconciliationResourceLimitError` 503。 |
| `webui/server/admin/reconciliation-read-worker-client.ts:161` | `drainingError()` → `ReconciliationControlError(503, SERVICE_DRAINING)`。 |
| `webui/server/admin/reconciliation-read-worker-client.ts:724` / `:741` / `:777` / `:918` / `:1013` | 有界重验超时/异常或最终复核不可读 → 503 `AUTH_STATE_UNAVAILABLE`；DRAINING 分支转为 503。 |
| `webui/server/admin/reconciliation-read-worker-client.ts:901` | 隔离槽位 → 503 `RECONCILIATION_RESOURCE_LIMIT`。 |
| `webui/server/admin/reconciliation-execution-core.ts:399` | `ReconciliationWorkBudgetError.statusCode = 503`（工作量超限）。 |

## 2.8 审计追溯读 / 审计管理（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/admin/audit-inquiry-trace-read.ts:421` | `isTraceReadOwnerAdapterReady()` 为 false（分进程未挂 adaptor）→ 503 `READ_UNAVAILABLE`。 |
| `webui/server/admin/audit-inquiry-trace-read.ts:426` / `:436` / `:475` / `:500` | `getSecurityStore()` 失败 / `maxEventSeq()` 失败 → 503 `READ_UNAVAILABLE`。 |
| `webui/server/admin/audit-inquiry-trace-read.ts:1037` / `:1075` / `:1192` / `:1201` / `:1474` | 读路径/预检/missing `pendingTokenFields`/worker `read_unavailable` → 503 `READ_UNAVAILABLE`。 |
| `webui/server/admin/audit.ts:1167` | 客户端观测上报：security store 不可用 → 503 `STORE_UNAVAILABLE`（写入前 fail-closed）。 |
| `webui/server/admin/audit.ts:4901` / `:4908` | 导出重活重验：security store 不可用/`validateSession` 失败 → 抛 503 `AUTH_STATE_UNAVAILABLE`。 |
| `webui/server/admin/audit.ts:6948` / `:7021` | 关联修订写/读：security store 不可用（`META_AUDIT_STORE_UNAVAILABLE`）或 meta 写入失败（`META_AUDIT_WRITE_FAILED`，回滚）→ 503。 |
| `webui/server/admin/audit.ts:7050` / `:7121` | 关联修订读 / effective-association 详情预检 security store 不可用 → 503 `META_AUDIT_STORE_UNAVAILABLE`。 |
| `webui/server/admin/audit.ts:7198` / `:7204` / `:7295` / `:7300` | v2 导出：security store 不可用 / ledger watermark 不可用 → 503 `SECURITY_STORE_UNAVAILABLE`。 |
| `webui/server/admin/audit-export-v2.ts:10` | 文档约定：security/audit store 不可用 → 503（由 `audit.ts` 路由实现）。 |
| `webui/server/admin/audit-reconciliation-routes.ts:206` / `:220` / `:238` / `:250` | 实时权威身份复核：stateUnavailable / admin config 不可读 / security store 不可用 / session snapshot 不可用 → 503 `AUTH_STATE_UNAVAILABLE`/`AUTH_CONFIG_UNAVAILABLE`。 |
| `webui/server/admin/audit-reconciliation-routes.ts:310` / `:340` | 对账读/写入口：security store 不可用或 meta-audit 写入失败 → 503 `RECONCILIATION_READ_REFUSED`。 |
| `webui/server/admin/audit-reconciliation-routes.ts:1074` | 结果错误码 `RECONCILIATION_SECURITY_STORE_UNAVAILABLE` → 503。 |
| `webui/server/admin/routes/audit-test-reconcile.ts:160` / `:182` | 测试对账/回填（仅 `LUCY_AUDIT_TEST_FAULTS=1`）：security store 不可用 → 503。 |
| `webui/server/admin/audit-sources-worker-client.ts` | 错误类 503（见上）。 |

## 2.9 安全响应提交 / SSE / 审计门（502/503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/security/response-commit.ts:192` | `writeAuditUnavailable`：未准入/不可写账本 → 503 `AUDIT_UNAVAILABLE`（`retry-after: 1`，不释放任何内容）。 |
| `webui/server/security/response-commit.ts:282` | `commit()` 中 `ledger.admit`/`prepare` 抛异常 → 503 `AUDIT_UNAVAILABLE`。 |
| `webui/server/security/response-commit.ts:325` | 响应超 8MiB → 502 `RESPONSE_TOO_LARGE`。 |
| `webui/server/security/response-commit.ts:397` | `ledger.prepare` 返回 `ok:false`（如 `SECURITY_STORE_UNAVAILABLE`）→ 503 `AUDIT_UNAVAILABLE`。 |
| `webui/server/security/response-commit.ts:504` 起（`startClock`） | 响应墙钟超 30s → 504 `RESPONSE_TIMEOUT`（不是 503，但同属提交门超时面）。 |
| `webui/server/security/sse-handshake.ts:48` / `:63` | SSE 握手：`ledger.admit` 或 `ledger.prepare` 失败 → `writeAuditUnavailable` 503 `AUDIT_UNAVAILABLE`。 |
| `webui/server/proxy/inquiry-feedback.ts:351` | 错误码 `AUDIT_UNAVAILABLE` 的分类映射（体现值见 response-commit/admission）。 |

## 2.10 Auth（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/auth/guard.ts:138` | 全局认证钩子：auth mode `unavailable` → 503 `AUTH_CONFIG_UNAVAILABLE`。 |
| `webui/server/auth/guard.ts:147` | `ctx.stateUnavailable` → 503 `AUTH_STATE_UNAVAILABLE`。 |
| `webui/server/auth/routes.ts:136` / `:221` | login/OIDC 等：mode unavailable → 503 `AUTH_CONFIG_UNAVAILABLE`。 |
| `webui/server/auth/routes.ts:176` / `:183` / `:187` / `:197` / `:249` / `:251` | 首次 uid 分配失败、session 签发失败、登录审计写入失败、session 读取不可用 → 503 `AUTH_STATE_UNAVAILABLE`。 |
| `webui/server/auth/routes.ts:307` | 内部错误对象 `status: 503`（认证状态）。 |
| `webui/server/auth/routes.ts:558` / `:717` / `:743` / `:756` / `:809` / `:821` / `:897` / `:920` / `:1004` / `:1027` | 账户/会话/密码/令牌/OIDC 绑定等路由在安全存储或账户状态不可读/不可写时 → 503 `AUTH_STATE_UNAVAILABLE`。 |
| `webui/server/auth/routes.ts:954` | OIDC 未启用 → 503 `OIDC_NOT_AVAILABLE`。 |
| `webui/server/auth/bootstrap.ts:41` / `:161` / `:177` | 引导流程：`AUTH_STATE_UNAVAILABLE` / `AUTH_CONFIG_UNAVAILABLE` / `BOOTSTRAP_NOT_PROVISIONED` → 503。 |
| `webui/server/auth/account-state.ts:190` / `:192` / `:223` / `:249` | 账户存储/session key 错误/security conflict 以外的失败 → 503（由调用路由输出）。 |
| `webui/server/auth/rate-limit.ts:89` / `:97` / `:200` | 限流存储不可用/判定不可用 → 503 `AUTH_STATE_UNAVAILABLE`（429 才是限流）。 |
| `webui/server/auth/oidc-routes.ts:135` / `:147` | OIDC 路由未配置/不可用 → 503 `OIDC_NOT_AVAILABLE`。 |
| `webui/server/auth/duty-routes.ts:61` / `:78` / `:338` | 职责策略校验失败/快照不可用/保存失败 → 503 `DUTY_UNAVAILABLE` / `DUTY_ACCESS_UNAVAILABLE`。 |
| `webui/server/auth/duty-endpoints.ts:78` / `:95` | Wiki 职责校验不可用 → 503。 |

## 2.11 Admin 其他模块（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/admin/agents.ts:2161` | 权威访问配置不可用 → 503 `ACCESS_AUTHORITY_UNAVAILABLE`。 |
| `webui/server/admin/agents.ts:2254` / `:2257` | 写路径 `recovery_required` / `authority_unavailable` → 503 `ACCESS_RECOVERY_REQUIRED` / `ACCESS_GUARD_SYNC_UNAVAILABLE`。 |
| `webui/server/admin/roles.ts:1773` | Role id 墓碑状态不可查 → 503 `SECURITY_STORE_UNAVAILABLE`。 |
| `webui/server/admin/roles.ts:2137` / `:2145` | 写路径 recovery / 其他不可写 → 503。 |
| `webui/server/admin/roles.ts:2223` / `:2226` / `:2260` / `:2262` / `:2264` / `:2297` | 保存结果映射：recovery / authority unavailable / runtime confirmation pending / 首次授予冲突失败 → 503。 |
| `webui/server/admin/access-roles-agent-concurrent-edit.ts:255` | 写前重验：访问控制处于待恢复 → 503 `ACCESS_RECOVERY_REQUIRED`。 |
| `webui/server/admin/access-roles-agent-concurrent-edit.ts:465` | 发布窗口忙 → 503 `PUBLISH_COORDINATOR_BUSY` + Retry-After。 |
| `webui/server/admin/access-config.ts:1255` | `accessWriteStatusHttpCode`：`guard_sync_unavailable` / `recovery_required` → 503。 |
| `webui/server/admin/routes/row-policy.ts:282` / `:314` / `:328` / `:728` | WAL baseline 不可用/recovery → 503 `ACCESS_AUTHORITY_UNAVAILABLE` / `ACCESS_RECOVERY_REQUIRED`。 |
| `webui/server/admin/row-policy-routes.ts:227` | 读取权限不可用时 → 503 `ACCESS_AUTHORITY_UNAVAILABLE`。 |
| `webui/server/admin/req0161-first-grant.ts:146` | 首次授予吊销记录查询失败 → 503 `FIRST_GRANT_REVOCATION_LOOKUP_FAILED`。 |
| `webui/server/admin/notifications.ts:54` / `:73` | SMTP 未启用/配置异常，或通知队列不可用 → 503 `NOTIFICATION_UNAVAILABLE` / `NOTIFICATION_QUEUE_UNAVAILABLE`。 |
| `webui/server/admin/mcp-playground.ts:155` / `:164` | 本地 MCP endpoint 缺失/非法 → 503 `MCP_ENDPOINT_UNAVAILABLE`。 |
| `webui/server/admin/mcp-playground.ts:218` | 试调 fetch 异常 → **502** `upstream_error`。 |

## 2.12 其他域（503）

| 位置 | 代码 / 触发 |
|---|---|
| `webui/server/metrics.ts:349` | 受限指标查询无法核对源映射 → 503 `METRIC_UNAVAILABLE`。 |
| `webui/server/metric-operations.ts:227` | 存在待恢复指标操作 → 503 `METRIC_READ_UNSTABLE`。 |
| `webui/server/metric-operations.ts:277` | 指标写不可用/未归类错误 → 503 `METRIC_WRITE_UNAVAILABLE`。 |
| `webui/server/metric-store.ts:311` | 指标目录被其他进程写 → 503。 |
| `webui/server/metric-store.ts:452` / `:874` / `:1023` / `:1040` / `:1125` | 有未完成操作 / 目录变更中无法核验 / 待恢复目录缺原文件 → 503 `METRIC_READ_UNSTABLE`。 |
| `webui/server/wiki-access-operation.ts:481` / `:489` / `:526` / `:572` / `:697` / `:742` | Wiki 单页访问：安全状态存储不可用/配置审计不可用 → 503。 |
| `webui/server/wiki-access-batch.ts:482` / `:683` / `:830` | Wiki 批量授权：安全存储不可用 / 批量日志写入失败 / 结果不可读 → 503。 |
| `webui/server/audit/query-artifact-store.ts:120` | 查询产物 key 缺失 → 503 `ERR_QUERY_ARTIFACT_KEY_MISSING`。 |
| `webui/server/skills/writer.ts:153` | Skill 写入 intent 审计不可用 → 503 `skill_audit_unavailable`。 |
| `webui/server/ops/call-monitor-client.ts:17` | 调用监控不可用 → 503 `CALL_MONITOR_UNAVAILABLE`（映射到路由）。 |
| `webui/server/publish-impact-client.ts:18` | 发布影响分析不可用 → 503 `UNAVAILABLE`（映射到路由）。 |
| `webui/server/admin/diagnostics-incident-bundle.ts:583` | 诊断包导出容量忙 → 503 `DIAGNOSTIC_EXPORT_BUSY`。 |
| `webui/server/eval/monitor.ts:302` | eval 监控 worker 超时/过载 → 503。 |

> 仅注释/文档中出现 503/502、不构成运行时新来源：`webui/server/proxy/ingress-registry.ts:242`、`webui/server/proxy/audit.ts:524`、`webui/server/runtime/stuck-watchdog.ts:4`、`webui/server/runtime/shared-priority-scheduler.ts:7`、`webui/server/security/instance.ts:12`、`webui/server/admin/openapi-document.ts:373`、`webui/server/access-store/wal-joint-rows.ts:63`、`webui/server/admin/audit-export-v2.ts:10`。

---

# 3. 把瞬时延迟放大成 50–115s+ 全站 502/503 的架构缺陷

## F1（高危）1s 探针 + 6s 确认把瞬时 1s 抖动升级为"整进程替换"

- 探针是 `curl --max-time 1`（`scripts/runtime/docker-entrypoint.sh:1262`），每 2s 一次（`:1447`）；任何一次事件循环/CPU 暂停 >1s 即记为 `schedulable=false`。连续 3 次（约 6s）即 `eventLoopUnschedulableConfirmed`（`webui/server/runtime/authorization-write-liveness.ts:694`、`:696`），**不要求业务需求/进度条件**，直接 `replaceRecommended`（`webui/server/runtime/webui-replace-supervisor.ts:107`）。
- 典型触发：2C 容器上的全量策略编译、SQLite fsync/锁等待、GC STW、语义目录扫描、esbuild 冷启等都会造成 1s+ 暂停。`COMPILE_SLICE_MAX_MS` 在 0.45.0 已从 100ms 降到 16ms（`webui/server/runtime/authorization-write-liveness.ts:28`），说明该路径本身就是已知抖动源；但外部 1s/3 次口径没有任何去均值/退避。
- **看门狗自身制造争抢**：每 2s tick 父 shell 会串行 spawn：`curl` + `node`（tick bundle，`scripts/runtime/docker-entrypoint.sh:1305`）+ `node -e`（解析 JSON，`:1403`/`:1420`）；v0.44.2 及之前 tick 还用 `tsx` 冷启（`:1307`）。在 2C 机器上，这本身就是周期性 CPU 尖峰，会诱发被监控进程 >1s 的暂停，形成自我触发的替换循环。
- 测量口径还受**前置 hook**影响：`registerProbeFastPath` 虽在 auth 前（`webui/server/index.ts:1446`），但在 `registerDailyWriter`（`webui/server/index.ts:1229`）之后；`daily-writer.ts` 只豁免 `/api/health`、`/api/livez`、`/api/readyz`（`webui/server/runtime/daily-writer.ts:84`），**不豁免 `/api/internal/liveness-progress`**。开启 REQ-0327 单写者 relay 时，父探针要先过一个 2s 超时的 IPC `check`（`webui/server/runtime/daily-writer.ts:67`）：relay 一忙，探针失败 → 被误判为事件循环不可调度 → 替换健康进程，且换不出结果（预算耗尽后进入 30 分钟 hold）。

## F2（最高危）替换预算耗尽后"保留坏进程"或"保留死进程"最长 30 分钟

- 预算 = 滑动 30 分钟内最多 3 次（`webui/server/runtime/authorization-write-liveness.ts:31`、`:32`、`:714`）。**attempt 在真正执行 TERM 之前就落盘**（`scripts/runtime/docker-entrypoint.sh:1242` → `webui/server/runtime/authorization-write-liveness.ts:760`），因此停止失败、启动失败、甚至预算 CLI 自身异常都会消耗配额。
- 第 4 次触发被拒绝后：
  - **stall 路径**：`budget_denied_hold`，明确"**Never TERM/KILL**"（`scripts/runtime/docker-entrypoint.sh:1439`、`scripts/runtime/webui-replace-watchdog.sh:9`）。如果进程真的卡死（事件循环阻塞或业务死锁），它会被原地保留到 `nextAllowedAtMs = 最早 attempt + 30min`（`webui/server/runtime/authorization-write-liveness.ts:716`），全站 503/502 最长约 **30 分钟**。
  - **unexpected_exit 路径**：进程已经死了，但预算被拒后同样 `cooling=1`（`scripts/runtime/docker-entrypoint.sh:1391`、`:1395`），冷却分支只在到期后才重试；冷却期间**根本没有 WebUI 进程**（`kill -0` 失败，fetch 永不成功），全站断服同样可长达 30 分钟。
- **冷却恢复逻辑失真，导致持锁期间反复触发**：冷却分支给 tick 固定传 `write_admitted=1`、`upstream_ok=0`（`scripts/runtime/docker-entrypoint.sh:1358`）；而 `businessStallInterval` 要求 `current.upstreamSupportsLocalFault` 为真（`webui/server/runtime/authorization-write-liveness.ts:683`）。于是"已确认的业务 stall"在下一个冷却 tick 就被算成非 stall、`replaceRecommended=false` → 误报 `recovered_during_cooldown`（`scripts/runtime/docker-entrypoint.sh:1364`）→ `cooling=0`；约 3 个 tick（6s）后再次确认 stall、再次被预算拒绝 → 每 ~8–10s 重复一次 tsx 预算 CLI（`:1233`），在已降级的 2C 容器上持续烧 CPU/写盘。
- `replacementRequested` 是**粘性全局布尔**：`requestWebuiReplacement()` 只置 true（`webui/server/runtime/authorization-write-liveness.ts:554`、`:659`），直到进程退出才会清。冷却恢复判定把 `progress.replacementRequested` 也算作 `replaceRecommended`（`webui/server/runtime/webui-replace-supervisor.ts:110`），因此一旦 self-heal 请求过替换，冷却永远不能判定"已恢复"，必须耗完窗口再换一次。
- **熔断器对启动崩溃循环基本无效**：`lucy_webui_supervisor_replace` 在 `kill -0` 成功（新进程刚 fork 还活着）时立即 `reset_replace_failures()`（`scripts/runtime/docker-entrypoint.sh:1334`）。若新进程 1 秒后崩溃，下一 tick 记 1 次 failure（`:1394`），再替换时又被清零，永远到不了 `CIRCUIT_LIMIT=3`（`scripts/runtime/webui-replace-watchdog.sh:35`）。相反，若预算 CLI 失败并输出不可解析 JSON，`next_allowed=0`（`:1250`）会让冷却分支每 2s 记一次 failure（`:1382`），约 6s 就触发熔断 `shutdown 78`，把一次解析故障升级为整容器退出。
- **熔断退出成本叠加**：`shutdown 78` 走 `lucy_request_and_wait_drain`，最坏 drain 20s + KTX supervisor 10s + orphan 5s + wrap 5s = **40s**（`scripts/runtime/docker-entrypoint.sh:134`、`:1533`），再加容器重启与冷启动，天然就是 50–115s 的停机区间。

## F3（高危）单个慢写超过 60s 就触发整进程替换（与 300s 准备预算矛盾）

- `markWriterAdmitted` 设置 `admittedWriteDeadline = now + 60s`（`webui/server/runtime/authorization-write-liveness.ts:27`、`:594`）；`noteAdmittedWriteProgress` 只推进 progress 计数，**不延长截止时间**（`:585`）；`writerOverdue()` 纯按墙钟判断（`:598`）。
- 父侧把 `writeOverdue` 直接并入 `replaceRecommended`（`webui/server/runtime/webui-replace-supervisor.ts:109`）→ 任何已准入的配置保存只要运行 60s（无论是否持续推进），父看门狗下一 tick 就发起替换，最多 5s 后 SIGKILL。
- 与此同时，准备阶段允许 `DEFAULT_PREPARATION_WALL_BUDGET_MS=45s`，且环境可放宽到 `MAX_PREPARATION_WALL_BUDGET_MS=300s`（`webui/server/runtime/authorization-write-liveness.ts:24`、`:26`）；路由自身在 `requirePermit()` 默认 `allowOverdue=false`（`webui/server/admin/access-config.ts:600`）下会在 60s 后直接报 `writer_permit_invalid`。即：**合法的慢写既会被本地判失败，也会被父看门狗杀掉整个 WebUI**，一次写盘抖动升级成全站 503/502，且可能留下半提交状态。

## F4（高危）父替换的 5s TERM 宽限 < 子进程 20s drain 预算，且 DRAINING 全站 503

- 子进程收到 SIGTERM 后在同一 tick 锁死 `DRAINING`（`webui/server/runtime/process-drain.ts:329`、`:337`），此后所有 `/api/*` 返回 503 `SERVICE_DRAINING`（`webui/server/index.ts:1532`），所有 `/mcp` 返回 503（`webui/server/proxy/mcp-proxy.ts:16250`）。
- 但父替换路径只等 **5s** 就 KILL（`scripts/runtime/docker-entrypoint.sh:1206`），而子进程 drain 预算是 **20s**（`webui/server/runtime/process-drain.ts:23`、`:375`），只要有在途请求/重活/未释放写者许可就必然被腰斩。结果是：
  1. 5–8s 内全站 503（若事件循环未阻塞，能跑到 TERM handler）；
  2. SIGKILL 后端口消失，外层 502，直到新进程监听；
  3. 父注释明确 "Parent does not clear writer slot"（`scripts/runtime/docker-entrypoint.sh:1195`），被 SIGKILL 中断的写者许可可能停留在持久状态，恢复件需要后续恢复扫描处理。
- 正常停机也会给全站一个最长 20s 的 503 窗口（drain）+ 40s 总退出预算，这在滚动/重启场景与"50–115s 全站不可用"直接吻合。

## F5（高危）启动 55s 硬截止 + 重启重新计时 = 慢启动永远起不来

- 新进程只有在 `markWebuiReadyForSupervisor()`（`webui/server/index.ts:5471` / `:5510`）之后父看门狗才认为 `startupReady`。该调用发生在：
  - `startColdControlPlane`（建 Fastify、恢复态、policy、投影等）之后；
  - 联合模式下还要等 `recoverProxyResponseLedger`、`recoverControlProjectionCursor`、`buildProxy`、`proxy.listen`（`webui/server/index.ts:5501` 起）。
- 期间：Web 端口未监听 → 外层 502；一旦监听但未 ready：`/api/readyz` 503（`webui/server/index.ts:1638`）；MCP 端口 `/readyz` 503 / dataPlane 503（`webui/server/proxy/mcp-proxy.ts:16214`、`:16226`）；`/api/internal/liveness-progress` 仍可能 200 但 `startupReady:false`。
- 父侧只看绝对时间：`now - LUCY_WEBUI_STARTED_MS >= 55000` 就 `startup_deadline` 替换（`scripts/runtime/docker-entrypoint.sh:1424`）。**启动时钟在 fork 时就起算**，且启动前还要同步执行 `prepare_reconciliation_worker_bundle`（可能触发 esbuild，`scripts/runtime/docker-entrypoint.sh:1188`、`:1283`）。若冷启动（尤其 10k 表 + 2C）耗时 >55s，父看门狗会**在启动中途杀掉它并重新从 0 计时**，形成"永远差一点就绪"的循环；每轮都消耗一次 30min/3 的替换预算，第 4 轮进入 30 分钟 hold。
- 与 delay 计算：一轮失败启动 = 6–8s 探测 + 1–4s tsx 预算 + 8s 停机 + 55s 启动 ≈ **70–75s**；两轮 ≈ **140s+**。若启动在 30–50s 完成，则单次替换的整站窗口约 **45–68s**，正好落在观察到的 50–115s 区间。
- 另一个放大器：`webui-replace-budget.ts` 仍走 tsx（`scripts/runtime/docker-entrypoint.sh:1233`），只有 tick 被预编译；每次替换在最需要恢复速度的时刻再付一次 tsx 冷启动与 CPU 尖峰。

## F6（高危）MCP reload 门把一次配置写放大为全 MCP 面 4s→503 窗口（最长 60s）

- `acquireMcpReloadWindow` 建立**进程级单例** `reloadWindow`（`webui/server/runtime/mcp-process-work.ts:235`）；期间 `mcpReloadAdmissionError()` 对所有 `/mcp` 新 RPC 生效（`:39`、`:355`），mcp-proxy 返回 503 `EXECUTION_RUNTIME_RELOADING`（`webui/server/proxy/mcp-proxy.ts:16180`、`:16252`）。
- 每个请求最多等 `RELOAD_HOLD_TIMEOUT_DEFAULT_MS=4s`（`webui/server/runtime/mcp-process-work.ts:43`、`:88`），随后 503；队列上限 256（`:46`），超限立即 503。GET `/mcp` SSE 还会被主动发 `lucy_runtime_reload` 并断流（`:148` 起），客户端重连又撞上同一 503 门。
- reload 本身总截止 **60s**（`webui/server/ktx-mcp-reload.ts:125`、`:275`），在途 drain 默认只等 **5s**（`:138`）；一有长查询在途就 `waitForIdle` 超时返回 `failed`（`:139`），随后 `release("failed")` 让所有仍排队的请求一次性收到 503（`webui/server/runtime/mcp-process-work.ts:272`）。停止 KTX/启动/端口就绪/连接级配置验证全部在 60s 窗口内串行完成（`:156`、`:170`、`:199`），一旦验证慢或失败，整个 MCP 面在数秒内全 503，随后还可能落到 KTX 已停未起 → `/mcp` 异常路径 502（`webui/server/proxy/mcp-proxy.ts:16630`）或 200 JSON-RPC upstream error。
- 配置保存 HTTP 路由在 reload 失败时回 503 `EXECUTION_RUNTIME_NOT_LOADED`（`webui/server/index.ts:309`、`:3019`）；`reloadChain` 串行化（`webui/server/ktx-mcp-reload.ts:247`）意味着连续保存会首尾相接，把 503 窗口拉长到分钟级。
- 版本对比：v0.44.2 仅对"启用表写入 + POST"开 10s 等待；v0.45.0 把范围**扩大到所有 reload 源 + GET/POST**，等待缩短为 4s。爆炸半径变大，单请求等待变短，但超过 4s 一律 503。

## F7（高危）Durable-first 响应门让审计库任何抖动变成全量 503/502

- 所有 MCP 响应必须先 `ledger.admit` 再 `ledger.prepare` 才能释放（`webui/server/security/response-commit.ts:201`、`:282`、`:397`）；SSE 握手同样先写 ledger（`webui/server/security/sse-handshake.ts:48`、`:63`）。
- 任何 SQLite busy/锁等待/磁盘 I/O 抖动 → 一律 503 `AUDIT_UNAVAILABLE`（`retry-after: 1`），且不释放任何已算好的结果；准入首条 ledger 写入失败同样 503（`webui/server/proxy/admission.ts:502`）。全站所有 MCP 请求共享同一个持久存储单写者，因此"单点存储慢 1–2s"即可造成所有查询集中 503。
- 同时 30s 墙钟（`webui/server/security/response-commit.ts:50`、`:504` 起）把慢查询变成 504，8MiB 缓冲上限（`:49`、`:325`）把大结果变成 502——用户在等待 30s 后才看到失败；SSE/流式同样被有界缓冲，无法边算边出。
- 这套门与 `process-drain` 的 `writerSlotReusable()` 判定（`webui/server/runtime/process-drain.ts:379`）还相互牵制：写者未释放会阻塞 drain 到 20s 上限，进一步拉长停机 503 窗口。

## F8（中高危）显示面 180s 才 503，但单请求可挂 10s；reconcile_failed 特判绕过降级

- `DISPLAY_BUILD_WAIT_BUDGET_MS=10s`（`webui/server/display-snapshot.ts:88`）：每次显示读在无可用快照时可占住连接最长 10s，然后在多数情况返回 200 `pending`。高并发下大量 10s 悬挂请求会堆积连接/内存。
- `DisplayReconciliationFailedError` 只在某 scope 连续 `reconcile_failed` 超过 `D_max=180s` 后抛出（`webui/server/display-snapshot.ts:90`、`:881`、`:886`）→ 503。因此一次 reconcile 失败至少让该 scope 全站显示 503 **180s**（且必须等新快照无错才恢复）。
- `agents.ts:1326` 显式抛 `DisplaySnapshotBusyError("reconcile_failed")`；而 `replyIfDegradedRead` 只把 `reason !== "reconcile_failed"` 的 Busy 降级成 200（`webui/server/display-http.ts:84` 起），所以该错误落到 error handler 变 **503 `DISPLAY_SNAPSHOT_BUSY`**，行为与主路径"reconcile_failed 只由 C 类 503 表达"不一致。
- self-heal 又把显示降级（grace/stale/pending）统一判为 probe 失败（`webui/server/runtime/stuck-watchdog.ts:128`），60s window + 120s inPlace → 至少 60s 后才 STUCK、180s 后才请求重启；在这期间"页面 200 但无数据/显示陈旧"不会被判健康。

## F9（中高危）重活容量并发 2 + 每类 1 + 5s 等待把审计/管理页集中打成 503

- `HEAVY_MAX_RUNNING_TOTAL=2`、`HEAVY_MAX_RUNNING_PER_CLASS=1`、`HEAVY_MAX_WAITING=16`、`HEAVY_WAIT_DEADLINE_MS=5_000`（`webui/server/runtime/heavy-work-capacity.ts:13` 起）。
- 多个完全不同的页面共享同一 `audit_summary` 类（`audit_trace_read` 虽独立但每类仍限 1、总并发仍限 2）：访问关系图、调用来源统计、审计汇总、治理审计、p95、eval 监控等。一个长 `audit_export`（也占全局 2 个槽之一）就能让所有 `audit_summary`/`audit_trace_read` 在 5s 后失败。
- 失败后映射不统一：多数路由映射成 **503 `AUDIT_QUERY_BUSY` + Retry-After 3**（`webui/server/admin/audit.ts:5374`、`webui/server/admin/audit.ts:5667`、`webui/server/admin/audit-inquiry-trace-read.ts:1148`、`webui/server/admin/routes/access-map.ts:184`），而底层错误、其他路由是 **429**（`webui/server/runtime/heavy-work-capacity.ts:40`）——同因不同状态码，客户端重试策略分裂。
- 审计 trace worker 还有独立超时 8s（`webui/server/admin/audit-trace-read-worker-client.ts:83`）与单 warm slot（`:137` 忙时直接 `OVERLOADED` 503）；UI 每 30s 轮询（文件头注释）叠加重活 5s/8s 超时，极易在连续翻页时稳定复现 503。

## F10（中危）三套看门狗互相打架/空白期，缺少统一状态机

- **父看门狗**：6s 判死 → 5s+3s 停机 → 55s 启动截止 → 3 次/30min 预算 + 30min hold 或 40s `shutdown`（`scripts/runtime/docker-entrypoint.sh:1424`、`webui/server/runtime/authorization-write-liveness.ts:714`）。
- **进程内 stuck watchdog**：60s window + 120s inPlace，最早 60s 才 STUCK、180s 才请求替换（`webui/server/runtime/stuck-watchdog.ts:85`）；且本地拥塞时直接放弃重启（`webui/server/runtime/self-heal.ts:187`），与父看门狗"本地拥塞就 6s 杀"完全相反。
- **进程内事件循环诊断**：只记录，无动作（`webui/server/runtime/event-loop-delay.ts:81`）。
- **三套独立的 30 分钟窗口**：父替换预算 3/30min（`webui/server/runtime/authorization-write-liveness.ts:31`）、self-heal 重启熔断 3/30min（`webui/server/runtime/stuck-watchdog.ts:93`）、发布锁 stale 30min（`webui/server/publish-coordinator.ts:156`）。三者互不感知：可出现"父预算耗尽但 self-heal 仍认为可重启"或反之；30min 发布锁未被清理时，发布相关写路径一直 503 `PUBLISH_COORDINATOR_BUSY`（或 409）。
- 进程内 watch 期间 `isExempt()` 会在 startup/drain/planned reload 时清空 streak（`webui/server/runtime/self-heal.ts:155`），一次计划内 reload 就让 60s 故障计时重新开始，实际故障恢复时间被进一步拉长。
- 频繁落盘：父 tick 每 2s 重写 `webui-replace-supervisor-state.json`（`webui/server/runtime/webui-replace-supervisor.ts:131`）；blackbox 每 5s 写 `runtime-heartbeat.json`（`webui/server/runtime/runtime-blackbox.ts:192`）；health 每 1s 采集；在 2C/低 IOPS 环境这些写入与业务 SQLite fsync 竞争，本身就会制造 1s+ 的延迟尖峰，喂给 F1。

---

## 结论（50–115s+ 全站 502/503 的合成路径）

1. **典型一次误判替换**：瞬时 event-loop 抖动（6–8s 连续探针失败）→ tsx 预算 CLI（1–4s）→ TERM 5s + KILL 3s（8s，期间全站 503 `SERVICE_DRAINING`、被杀后外层 502）→ 冷启动（含 esbuild 预构建、建 app/投影/代理监听）10–55s（期间 readyz 503 / 502）≈ **45–75s**；若触发 55s `startup_deadline`，再叠一轮 ≈ **110–140s**。
2. **预算耗尽**：30 分钟内第 4 次 stall 或 crash 后，父看门狗按设计"hold"坏进程或空等冷却，最长 **30 分钟**全站不可用；冷却恢复逻辑因 `upstream_ok=0` 反复误判、每 6–10s 重启 CLI，进一步拖慢。
3. **MCP reload / 配置写入**：4s 等待后全 MCP 503，reload 最长 60s；失败后配置路由 503 `EXECUTION_RUNTIME_NOT_LOADED`，`/mcp` 落到 502/上游错误。
4. **显示面 / 审计面**：显示 `D_max=180s` 后 503；重活容量 2 并发 + 5s 等待把审计/管理页集中打 503；durable-first 响应门让账本单点抖动放大到全量 MCP 503/502。

最优先的治理方向（不含本次只读审计改动）：把"瞬时可调度性"与"持续业务 stall"分层、给探针加时间抖动容忍/退避；修正替换预算与冷却恢复（不把 attempt 记在失败前、冷却期沿用真实 `upstreamSupportsLocalFault`、清理粘性 `replacementRequested`）；统一父替换 TERM 宽限与子进程 20s drain；重新评估 55s 启动硬截止与 60s `writeOverdue` 的全局杀进程语义；让 `/api/internal/liveness-progress` 豁免 daily-writer 前置 IPC；并统一重活容量/审计读的 503 与 429 口径。