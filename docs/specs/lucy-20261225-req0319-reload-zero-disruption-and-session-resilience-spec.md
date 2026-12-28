# REQ-0319 Spec：热重载无损治理、多管理员变更合批与 MCP 会话自愈

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 功能合同 Spec（运行时重载与会话韧性） |
| 稳定 ID | `REQ-0319`（原 S1 草案暂编 `REQ-0317`，因 `ed58e5f6` 已先冻结 `REQ-0317` 为 UAT 防洗绿门禁，S2 评审重编为 `REQ-0319`） |
| 台账号 | 无 |
| 版本 | `v1.2` |
| 阶段 | S5 |
| 状态 | S5｜v1.2 功能合同已收口（2026-12-28 本地 2C/4Gi r10 7/7 + 10 分钟混部压测 PASS + 实测场景验证；M7 Docker 臂与 UAT-MIP 为 accepted gap；≠ 可上线） |
| 优先级 | P0（目标版本 `v0.45.0`） |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联 Backlog | [REQ-0319](../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) |
| 关联 Plan | [REQ-0319 Plan](../plans/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-plan.md) |
| 关联 UAT | [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../roadmap/lucy-20261225-field-gap-remediation-program.md) · [2026-12-27 502/503 稳定性收口总纲](../roadmap/lucy-20261227-502-503-stability-closure-program.md) |
| 独立终审 | [REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| CR 处置 | [2026-12-28 Codex CLI CR 处置与收口复核](../reviews/2026-12-28-req0319-codex-cr-disposition.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-28-req0319-s5-closure-record.md) |
| 更新日期 | 2026-12-28 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `v0.45.0` 版本中，将执行面配置热重载从“硬返回无 `Retry-After` 的 `503` + 强断 SSE 流”升级为“通用短窗口准入缓冲（泛化现有 `waitForTableReload` 至 `POST`/`GET /mcp` 全部重载场景）+ 优雅 SSE 排空 + 标准 `Retry-After` 可重试合同 + 多管理员并发写入去抖合批 + 重启后执行态对齐与 MCP `MCP_SESSION_EXPIRED` 自动重建”，彻底根治配置变更引发的 `503` / `404` 级联雪崩。
- 本条出口：`SC-01`–`SC-07` 全部具备准入缓冲、SSE 排空、合批重载队列、重启孤儿执行态收敛及 MCP 会话自愈的单元测试、集成压测、[`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`）`PASS` 证据，以及受影响代理热路径的 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 验证。
- 不在本条出口：不包含 Watchdog `budget denied` 止血与主线程防阻塞（前置依赖 [REQ-0316](lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)）；不包含大明细异步导出与响应压缩（由 [REQ-0318](lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md) 承接）；不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 限流合同（由 `REQ-0317` `ed58e5f6` `UGCG-04` 验证）；不包含 [REQ-0327](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) 计划换版/排空产生的 502/503 与维护写闸 `503 DAILY_WRITE_UNAVAILABLE`；不改变 WebUI 既有页面路由与视觉布局。
- 上线关系：本条收口不表示可上线

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（仅治理服务端 MCP 代理准入缓冲、SSE 排空、HTTP `503` 重试响应头、后端配置重载合批与会话重建协议）
- 不改变：WebUI 管理台页面路由、配置表单交互样式与现有 MCP 工具入参/成功出参结构

## 问题定义与源码取证锚点

| 编号 | 现场现象与量化证据 | 已核实代码根因锚点（现行 `main @ b352f3be7`，2026-12-27 核对；初版 `0.44.2` 行号已漂移） |
| --- | --- | --- |
| R-01 | 2h 内 71 次 `503`（69 次 `EXECUTION_RUNTIME_RELOADING` + 2–4 次 `SERVICE_DRAINING`），响应无 `Retry-After` 头，客户端盲目高频重试 | `webui/server/proxy/mcp-proxy.ts:15853-15883`（POST/drain 拒绝 15853–15867，GET `idleReloadError` 15871–15883）及内部 `SERVICE_DRAINING` 分支 11997/13760/14613、`readSemanticRecoveryDenial` 5048：`denied` / `idleReloadError` 均含 `deadlineAt`，但 `res.writeHead(503, ...)` 未写入 `Retry-After` 与 `retryable`/`retryAfterMs` |
| R-02 | `10:50:25–10:50:26` 仅 1–2s 的 `enabled_tables_update` 与 `manual_reindex` 触发 69 次 `503` 并断开存量 `GET /mcp` SSE 流（`44x subscription_closed_before_finish`、`91x clientAborted`） | `webui/server/runtime/mcp-process-work.ts:41-61` 已有 `waitForTableReload(res)`（HWS-07，仅限 `enabledTables` 的 `POST` 入口，上限 128，调用点 `mcp-proxy.ts:15803`），未覆盖 `GET /mcp` 及其他重载源，也缺少存量 SSE 优雅排空通知 |
| R-03 | `local-admin` 与 `lucy_admin` 8 个会话短时间内并发提交 16+ 次配置变更（`manual_reindex`、`schema_add`、`semantic_table_import`、`enabled_tables_update`、`row_policy_update`、`agent_patch` 等），连续触发级联重载 | 策略编译虽有 `policy-compile-coalescer.ts`，但执行面重载入口（`webui/server/admin/mcp-runtime-reload.ts:746`、`webui/server/semantic-execution-settle.ts:490`、`webui/server/ktx-mcp-reload.ts:286`、`webui/server/index.ts:278` `settleExecutionRuntime`、`webui/server/admin/mcp-runtime.ts:638`）缺少跨管理员去抖合批与单飞代次队列；实查 `row_policy_update` / `agent_patch` 不触发执行面重载，不纳入本项接入面 |
| R-04 | 重载/重启后存量 MCP `sessionId` 失效引发 `32–54x /mcp 404` 风暴，且中断中的执行记录状态未及时对齐 | `webui/server/proxy/mcp-proxy.ts:6244-6317`（`UPSTREAM_SESSION_REQUIRED_RE` 6246、`sessionRequiredHint` 6281、`upstreamErrorResponse` 6294）仅返回自然语言提示，缺少结构化 `MCP_SESSION_EXPIRED` 重建契约；启动期缺少旧运行代次遗留 `semantic-batch-tasks`（`queued`/`running`，`webui/server/semantic-batch-tasks.ts:52`、`webui/server/semantic-batch-routes.ts:143-150`）收敛机制 |

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不留空、不写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 管理员改表/索引时，MCP 问数与 SSE 流瞬间遭遇 `503` 与断流，继而陷入 `404` 会话失效风暴 | 短重载（`< 4s`）由准入缓冲吸收、端到端 `503 = 0`；长重载或排空时获标准 `Retry-After` 与 `MCP_SESSION_EXPIRED` 自动重建，纯 MCP 问数主路径连续性大幅提升 | `↑` | `SC-01`、`SC-02`、`SC-05`；`UAT-0319-01/02/05`；`mcp-proxy.ts:15803, 15853-15883` | — |
| P2 治理方 | **P2·权限授权面 / P2·语义口径面**：多管理员并发保存配置时每次独立触发重载，引发相互争用与线上断流；改完立刻触发独立重载 | **P2·配置变更稳定性 ↑**（多管理员 16 次写入合批为 `<= 2` 次单飞重载，不再互相打架）；**P2·单次配置即时生效延迟 ↓**（去抖窗引入最多 `1.5s`–`5s` 生效延迟） | `P2·稳定性 ↑／P2·即时生效延迟 ↓` | `SC-03`、`UAT-0319-03`；`index.ts:278` · `semantic-execution-settle.ts:490` | 管理台写接口响应明确返回逐请求 `reloadScheduled: true`、`targetGeneration` 与预计合并窗口（默认 `1500ms`，硬上限 `maxCoalesceWaitMs=5000ms`）；保留既有 REQ-0162／REQ-0302／endpoint-edit 同步结算合同，等待本次合批重载结算后返回真实 `executionRuntimePending`（成功 `false`，失败／跳过 `true`），合批只减少重复重载；对应 `SC-03`、`UAT-0319-03` |
| P3 运维方 | **P3·运行观察面**：无法通过 `Retry-After` 区分可重试重载与故障；重启后残留旧运行代次 `queued`/`running` 批量任务干扰排障；**P3·交付运维面**：优雅停机时客户端盲重试放大排空压力 | **P3·运行观察面 ↑**：合批审计日志记录 `actors[]`、`mergedChangeCount`、`bufferedRequestsReleased`、`rejected503Count`，启动期自动收敛孤儿任务为 `interrupted_by_restart`；**P3·交付运维面 ↑**：`SERVICE_DRAINING` 立即下发 `Retry-After` 引导流量退避 | `↑` | `SC-01`、`SC-03`、`SC-04`、`SC-06`；`UAT-0319-02/03/04` | — |
| P4 管理层 | **P4·口径质量面**：无损重载降低问询中断率，但管理层概览页面与指标定义未变更；**P4·业务结果面**：未触碰 | 概览与报表页面零改动；问询可用性提升间接改善运行 SLA | `＝` | 未触碰 `webui/src/` 概览/报表与业务指标定义；仅治理服务端代理与重载调度 | — |

## 功能合同与设计要求

### 1. 标准 `503` `Retry-After` 与可重试错误合同（R-01）

1. 统一封装 `sendUnavailableWithRetryAfter()`（复用已落库 `webui/server/runtime/unavailable-retry-after.ts` 导出）并覆盖 `mcp-proxy.ts:15853-15883`（及内部 `SERVICE_DRAINING` 分支 11997/13760/14613）全部 `EXECUTION_RUNTIME_RELOADING` 与 `SERVICE_DRAINING` 拒绝路径，HTTP 响应必须包含：
   - 状态码：`503 Service Unavailable`
   - 响应头：`Retry-After: <ceil((deadlineAt - now) / 1000)>`（下限 `1`，上限 `30`，缺失 `deadlineAt` 时默认 `2`）；保留 `Cache-Control: no-store`。
   - 响应体 JSON 扩展字段（向后兼容保留既有 `error`/`code`/`message`/`requestId`/`deadlineAt`/`rejectedAt`）：
     - `retryable: true`
     - `retryAfterMs: number`（精确毫秒建议值，供智能客户端带 jitter 退避）
     - `reloadGeneration?: number`
2. 响应头与响应体时间基准严格使用单调时钟差值计算，避免宿主机时钟回拨导致负数或超大 `Retry-After`。
3. **边界声明（与 `REQ-0317` / `REQ-0327` 对齐）**：本合同仅作用于 MCP 代理重载/排空 `503`，**不修改** `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT`（`heavy-work-capacity.ts`、审计读 Worker 合同），也不吞并 [REQ-0327](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) 维护写闸 `503 DAILY_WRITE_UNAVAILABLE`（`guardDailyMcp` 位于本准入层外层）。

### 2. 通用短窗口准入缓冲与 SSE 优雅排空（R-02）

1. **泛化现有 `waitForTableReload` 为通用 `ReloadAdmissionQueue`（`mcp-process-work.ts`）**：
   - 将既有仅覆盖 `enabledTables` + `POST` 的 `waitForTableReload(res)`（`mcp-process-work.ts:41-61`）升级为面向所有 `EXECUTION_RUNTIME_RELOADING` 窗口的通用有界等待队列，同时覆盖 `POST /mcp` 与 `GET /mcp`：
     - 单请求最大缓冲等待时长：`reloadHoldTimeoutMs`（默认 `4000ms`，可配置区间 `1000–10000ms`）。
     - 队列最大并发容量：`reloadHoldMaxQueue`（默认 `256`）。
   - 使用 `REQ-0316` 的 `onResponseCleanup(res, ...)`（`webui/server/proxy/response-cleanup.ts:45`）监听客户端断连并立即摘除等待句柄，不增加额外 `ServerResponse` `close` 监听器。
   - 若重载在 `reloadHoldTimeoutMs` 内完成，队列按 FIFO 释放并路由至新代次执行面，客户端全程零感知、无 `503`。
   - 若等待超时、队列满、客户端提前断开，或状态升级为 `SERVICE_DRAINING`，立即释放对应等待句柄并返回带 `Retry-After` 的 `503`。
2. **存量 SSE 优雅排空（Graceful SSE Drain）**：
   - 热重载触发时，**不得**立即暴力重置存量进行中的工具调用与 `GET /mcp` SSE 流；给予存量在途请求 `inFlightGraceMs`（默认 `5000ms`）完成收尾。
   - 若必须切换底层执行器，在关闭 SSE 流前主动发送标准重载通知事件（`event: lucy_runtime_reload`，含 `retry: <ms>` 与 `reason`），引导客户端平滑重连而非落入 `subscription_closed_before_finish` 异常路径。
   - 在 `SERVICE_DRAINING`（Pod 退出）阶段，不再接纳新请求，立即对新请求返回带 `Retry-After` 的 `503`，并沿用现有排空超时等待在途请求收尾。

### 3. 多管理员并发配置写入去抖合批（R-03）

1. **写入合并与单飞代次队列（`ReloadCoordinator`）**：
   - 所有**实际触发执行面重载**的配置写入口提交持久化后，向 `ReloadCoordinator` 提交带 `changeType`、`actor`、`targetScope` 的重载意图，写接口响应返回逐请求 `reloadScheduled: true` 与 `targetGeneration`。真实入口以 `settleExecutionRuntime()`（`webui/server/index.ts:278`，覆连接创建/endpoint/schemas/enabled-tables/remove 等写路径）、`settleSemanticExecution()`（`webui/server/semantic-execution-settle.ts:405`，覆 publish / manual_reindex / restore / retry，以独占批次接入统一调度）、`reloadKtxMcpAfterConfigWrite()`（`webui/server/ktx-mcp-reload.ts:265`）以及 `reloadExecutionRuntime()` 的手动/自愈/恢复调用方为准；`row_policy_update` 与 `agent_patch` 当前不触发执行面重载，不纳入接入面。
   - 写接口保留既有同步结算合同：响应等待本次合批重载的实际结算结果后返回 `executionRuntimePending`（成功 `false`，失败／跳过 `true`），不破坏 REQ-0162／REQ-0302 的 `503 EXECUTION_RUNTIME_NOT_LOADED` 与 endpoint-edit SC-21 口径；合批的目标是并发写合并为 `<= 2` 次单飞重载，而非改写既有写回执语义。
   - `ReloadCoordinator` 在短去抖窗口（默认 `debounceMs = 1500ms`，最大合并延迟 `maxCoalesceWaitMs = 5000ms`）内合并多个并发变更，仅触发 **1 次** 目标代次重载。
   - 若重载正在执行期间又有新配置写入，标记 `pendingGeneration` 待当前重载完成后自动执行下一轮合并重载（严格单飞，禁止并发双重载）。
2. **审计可追溯**：每次合批重载日志记录 `generation`、`mergedChangeCount`、`actors[]`、`changeTypes[]`、`reloadDurationMs`、`bufferedRequestsReleased` 与 `rejected503Count`。

### 4. 重启后执行态对齐与 MCP `MCP_SESSION_EXPIRED` 自动重建（R-04）

1. **启动期孤儿执行态收敛（A 口径，2026-12-27 委托人裁定）**：
   - 服务启动并完成存储初始化后，扫描 `semantic-batch-tasks`（`.ktx-ui/semantic-batch-tasks/`，`webui/server/semantic-batch-tasks.ts:52`）中仍停留在 `queued` / `running` 且归属旧运行代次的持久化任务，按幂等状态机将其标记为新终态 `interrupted_by_restart`（记录 `finishedAt` 与恢复原因），避免查询接口长期挂死“运行中”假象。
   - 运行代次使用进程启动时生成的运行标识（如 `runtimeRunId`）识别；`instanceId` 为持久化值，不得用于判断重启。`completed` / `cancelled` / `failed` / `interrupted_by_restart` 等终态不得被二次启动覆写。
   - 不新建 `execution_records` 表（`orphan-execution-reconcile.ts` 的 SQLite 适配口径不接入生产存储）；复用其幂等判定思想实现 `semantic-batch-tasks` 的收敛器与启动调用点。
2. **MCP `MCP_SESSION_EXPIRED` 结构化自愈合同**：
   - 当客户端携带已失效/跨重启的 `Mcp-Session-Id` 访问 `POST /mcp` 或 `GET /mcp` 时，除遵循 MCP Streamable HTTP 协议语义外，返回结构化可机读错误码 `MCP_SESSION_EXPIRED`（含 `retryable: true`、`action: "reinitialize"`、`sessionState: "expired_after_reload"`）；复用已落库 `webui/server/runtime/mcp-session-resilience.ts` 的 `buildMcpSessionExpiredPayload` / `executeWithSingleSessionReinit`。
   - 对 Lucy 内置 MCP 客户端与代理桥接层：检测到 `MCP_SESSION_EXPIRED`（或旧版本 `404` 配合会话失效特征）时，自动透明执行 1 次 `initialize` 会话重建并仅对幂等读/查询类请求重试（最多 1 次，带防循环标记；对已提交副作用写请求仅重建会话并上抛明确错误），将原 `404` 风暴收敛为单次无感重建。

## 核心流程（伪代码）

```text
# 1. ReloadCoordinator 去抖合批与单飞重载
on_config_committed(changeEvent):
  pendingChanges.push(changeEvent)
  targetGeneration += 1
  if reloadInFlight:
    return { reloadScheduled: true, targetGeneration }
  schedule_debounced_reload(debounceMs=1500, maxWaitMs=5000)
  return { reloadScheduled: true, targetGeneration }

async function execute_coalesced_reload():
  while pendingChanges.length > 0:
    batch = drain(pendingChanges)
    gen = targetGeneration
    reloadInFlight = true
    enter_reloading_gate(deadlineAt = monoNow() + estimatedReloadMs)
    try:
      await wait_in_flight_grace(graceMs = 5000)
      newRuntime = await build_runtime_snapshot(gen)
      atomic_swap_runtime(newRuntime, gen)
      release_admission_buffer_to(newRuntime)
    finally:
      reloadInFlight = false
      if pendingChanges.length == 0:
        leave_reloading_gate()

# 2. MCP Proxy 通用准入缓冲与标准 Retry-After 503
async function handle_mcp_request(req, res):
  gate = runtimeGate.state()
  if gate == SERVICE_DRAINING:
    return sendUnavailableWithRetryAfter(res, gate.deadlineAt, code="SERVICE_DRAINING")

  if gate == EXECUTION_RUNTIME_RELOADING:
    if admissionQueue.size < reloadHoldMaxQueue:
      outcome = await admissionQueue.waitForReady(req, res, timeoutMs = reloadHoldTimeoutMs)
      if outcome == READY:
        return forward_to_active_runtime(req, res)
      if outcome == CLIENT_ABORTED:
        return
    return sendUnavailableWithRetryAfter(res, gate.deadlineAt, code="EXECUTION_RUNTIME_RELOADING")

  return forward_to_active_runtime(req, res)
```

## 验收标准（SC-01–SC-07）

| 编号 | 验收场景 | 必过条件 | 对应 UAT / 自动化 |
| --- | --- | --- | --- |
| `SC-01` | 短重载窗口准入缓冲零 `503` 与 SSE 零异常断流 | 30 路 `POST /mcp` + 20 路 `GET /mcp` 并发下触发 `1.5s` 短重载（覆盖 `enabled_tables_update` 与 `manual_reindex`），期间返回 **100% HTTP 200（`503 = 0`）**，`subscription_closed_before_finish = 0`，`MaxListenersExceededWarning = 0`；队列满、客户端提前断开与重载失败均正确释放句柄并返回带 `Retry-After` 的 `503`；等待队列释放后路由至新代次快照，旧代次策略不再生效 | `UAT-0319-01` · `mcp-process-work` 单测 |
| `SC-02` | 长重载超时与 `SERVICE_DRAINING` 标准 `Retry-After` 合同 | `8s` 长重载超时（`> 4000ms`）及 `SIGTERM` `SERVICE_DRAINING` 下返回 `503`，必含 `Retry-After: <1..30>`、`Cache-Control: no-store`、`retryable: true`、`retryAfterMs > 0`（单调时钟推算无负数） | `UAT-0319-02` · `mcp-proxy` 503 合同单测 |
| `SC-03` | 多管理员并发配置写入去抖合批与单飞代次 | 2 个管理员账号 `3s` 内并发提交 12 次混合配置写，底层执行面重载严格单飞且次数 `<= 2`；审计日志含 `mergedChangeCount`、`actors[]`、`changeTypes[]`；最终快照含全部 12 次写入；写接口返回 `reloadScheduled` 与 `targetGeneration` | `UAT-0319-03` · `ReloadCoordinator` 单测 |
| `SC-04` | 重启后孤儿执行态幂等收敛 | 构造 3 条 `semantic-batch-tasks` 持久化记录（`queued`/`running`，旧运行代次）并重启后，全部收敛为 `interrupted_by_restart` 且带 `finishedAt`/恢复原因；已终结任务不改写；再次重启不覆写已终结状态 | `UAT-0319-04` · 启动期收敛单测 |
| `SC-05` | MCP `MCP_SESSION_EXPIRED` 结构化响应与内置单次自动重建 | 重启后旧 `Mcp-Session-Id` 访问：裸客户端收到 `MCP_SESSION_EXPIRED`（`retryable: true`、`action: "reinitialize"`）；内置桥接层透明重建 1 次并完成幂等查询（防循环、不自动重放写工具），纯 MCP 合法访问不受影响，零 `404` 风暴；强制排空时 `event: lucy_runtime_reload` 通知送达并由客户端平滑重连 | `UAT-0319-05` · 会话自愈与 SSE 通知单测 |
| `SC-06` | 与 `REQ-0317` 门禁协同（防洗绿与连续性） | 新增 UAT 脚本零违规通过 `npm run lint:uat-anti-greenwash`；`UAT-0319-01`/`03` 接入 `process-continuity-gate` / `stability-sentinel --mode=gate` 验证重载不导致 WebUI 进程意外重启；`/api/admin/audit` `503 AUDIT_QUERY_BUSY` 契约零变更 | `UAT-0319-R0` · `UAT-0319-01`–`05` |
| `SC-07` | 代理热路径无性能回退（`mip linked`） | 执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，常规非重载期间 MCP 问询延迟与吞吐无回退 | `UAT-MIP` |

## 夹具与验证边界

- **最低充分档位**（引用 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，禁止无故抬档至 `target-10k`）：
  - **第一梯队 Day-0（隔离 Docker `lean` 栈）**：覆盖 `UAT-0319-R0`、`UAT-0319-01`–`05` 核心逻辑快验（5–10 分钟，2 个管理员账号 + 50 路并发 MCP 客户端）。
  - **第二梯队压测与 MIP（隔离 Docker `lean` / `scale` 栈）**：连续多管理员高频变更混部压测 + 受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，全程挂接 `REQ-0317` `stability-sentinel --mode=gate`。
- **MIP 分级**：`mip linked`（改动 `mcp-proxy.ts` 与 `mcp-process-work.ts` 共享准入热路径，须执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)）。

## 非功能性约束与兼容性

- **前置依赖（2026-12-27 已满足）**： [REQ-0316](lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) 已于 2026-12-26 S5 收口并合入 main，确保主线程不因同步扫描/编译假死而阻塞准入缓冲释放，并复用其 `onResponseCleanup` 清理注册器（`webui/server/proxy/response-cleanup.ts:45`）；[REQ-0317](lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) `ed58e5f6` 门禁已在 main。
- **内存边界**：准入缓冲队列严格受 `reloadHoldMaxQueue`（默认 256）与单请求超时（默认 `4000ms`）双重封顶，且通过 `onResponseCleanup` 及时摘除已断开连接，杜绝队列堆积泄漏。
- **协议兼容**：所有新增响应头（`Retry-After`）与 JSON 字段（`retryable`、`retryAfterMs`、`action`）均为严格向后兼容增量，不破坏既有标准 MCP 客户端。

## 开放问题与取舍裁定

| 编号 | 问题 | 裁定结论 |
| --- | --- | --- |
| `OQ-01` | 既有 `waitForTableReload`（10s、128 队列、仅 `enabledTables` `POST`）如何处置？ | 裁定：**统一演进替换**为 `ReloadAdmissionQueue`（默认 `4000ms`、上限 `256`，覆全部 `EXECUTION_RUNTIME_RELOADING` 的 `POST`/`GET /mcp`），保留可配区间 `1000–10000ms` 以兼顾 8k 表场景与常见网关超时上限。 |
| `OQ-02` | 会话自动重建能否自动重试所有失败的 MCP 工具调用？ | 裁定：**否**。仅对幂等读/查询类请求或尚未进入下游执行器的请求执行最多 1 次自动重建+重试；对可能产生副作用的写工具仅重建会话并上抛明确错误，防止重复写入。 |
| `OQ-03` | 重启孤儿执行态以哪类持久化记录为准？ | 裁定：**A（2026-12-27 委托人）**：收敛 `semantic-batch-tasks` 的 `queued`/`running` 旧运行代次记录为 `interrupted_by_restart`，不新建 `execution_records` 表。 |
| `OQ-04` | 写接口是否必须不等待实际重载先返回 receipt？ | 裁定：**否（2026-12-27 CR 后复核）**：保留 REQ-0162／REQ-0302／endpoint-edit 的同步结算与 `executionRuntimePending`／`503 EXECUTION_RUNTIME_NOT_LOADED` 合同；合批负责并发写合并与逐请求 `reloadScheduled`／`targetGeneration` 回执。 |
| `OQ-05` | 裸客户端旧会话必须收到 `MCP_SESSION_EXPIRED` 与 P1-37 上游会话透明恢复是否冲突？ | 裁定：**保留 P1-37 现有合同**（2026-12-27 CR 后复核）：幂等读／查询类请求由代理先做一次上游重握手并重试（等价内置桥接层透明重建，UAT-05 观测为 `transparent_reinit`）；非幂等写工具绝不自动重放，并返回结构化 `MCP_SESSION_EXPIRED`（`retryable: true`、`action: "reinitialize"`、`sessionState: "expired_after_reload"`）。现有仓库未拆分裸客户端与桥接层的独立协议标识，不在本条内重开 P1-37 合同。 |

## 实施基线（2026-12-27）

- `main @ b352f3be7` 已含 PR #241 的 4 个 standalone 模块（`webui/server/runtime/reload-coordinator.ts`、`unavailable-retry-after.ts`、`orphan-execution-reconcile.ts`、`mcp-session-resilience.ts`）及 4 个测试文件（51/51 PASS），但尚未接线到实际运行路径；本 Spec 的剩余工作为接线、补齐 `ReloadAdmissionQueue`/SSE 排空与按 A 口径实现孤儿收敛。
- 配置写入口按当前 main 实际重载调用点接入，`row_policy_update` 与 `agent_patch` 不改造成重载触发源。
- 与 [REQ-0327](../backlog/entries/REQ-0327-tencent-daily-deploy-continuous-qa.md) 的合并顺序：REQ-0327 v0.5 先合入 main，本需求在最新 main 上 rebase 后合；`guardDailyMcp` 的维护写闸 503 不在本 Spec 的 `Retry-After` 合同内。
- 与审计 503 专项（[REQ-0314](../backlog/entries/REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) / REQ-0301 / 后续新 REQ）互不并入；不改 `AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT` 合同。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md).
New terms: none (reuses existing terms `MCP`, `SSE`, `WebUI`, `EXECUTION_RUNTIME_RELOADING`, `SERVICE_DRAINING`, `Retry-After`).
