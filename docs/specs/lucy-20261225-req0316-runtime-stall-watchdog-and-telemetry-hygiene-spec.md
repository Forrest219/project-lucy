# REQ-0316 Spec：运行时主线程防阻塞、Watchdog 止血与遥测口径清理

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 功能合同 Spec（运行时稳定性止血） |
| 稳定 ID | `REQ-0316` |
| 台账号 | 无 |
| 版本 | `v1.0` |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-26 隔离 Docker `lean` 2C/4Gi 实栈 UAT PASS：Day-0 `UAT-0316-R0`＋`01`–`07` 与第二梯队 15 分钟混部压测全绿；纯 MCP `mip local` 局部对照无回退；≠ 可上线） |
| 优先级 | P0（目标版本 `v0.44.3` 紧急止血） |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联 Backlog | [REQ-0316](../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) |
| 关联 Plan | [REQ-0316 Plan](../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md) |
| 关联 UAT | [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../roadmap/lucy-20261225-field-gap-remediation-program.md) |
| 独立终审 | [REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-26-req0316-s5-closure-record.md) · [2026-12-26 跑次报告](../qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-26-req0316-lean-2c4g/report.md) |
| 更新日期 | 2026-12-26 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `v0.44.3` 紧急止血面内，消除 Watchdog `budget denied` 杀进程不拉起导致的断流与 `Exit 143` 重启，消除 `trace/evidence.ts`、`policy_compile` 与 `resolveAmbiguityCatalogForGuard` 对 Node 主线程的秒级同步阻塞，修复 `ServerResponse` `close` 监听器泄漏与 `diagnostic-collector` 失控 `SIGKILL`，补齐 `dataQaInstructions` 兜底模板，并将 `GET /mcp 404` 排除出有效业务用量统计口径，同时严格保持 `REQ-0317` 进程连续性黑盒契约不被破坏。
- 本条出口：`SC-01`–`SC-08` 全部具备本机自动化单测、Watchdog 状态机故障注入测试、主线程事件循环延迟压测、监听器计数回归及隔离 Docker 实栈 [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`）`PASS` 证据；不改变任何 WebUI 界面与外部 API 路径。
- 不在本条出口：不解决配置重载期间 `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` 的 `503` 无损缓冲与会话重建（由 [REQ-0319](lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) 承接）；不解决大明细异步导出与响应压缩（由 [REQ-0318](lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md) 承接）；不包含 `scripts/uat/` 历史脚本防洗绿改造（由 `REQ-0317` `ed58e5f6` 承接）；不包含客户集群 Helm values 现场变更执行（由总纲 `G-K8S-01`–`G-K8S-04` 发布门禁承接）。
- 上线关系：本条收口不表示可上线

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（仅修复运行时守护脚本、事件循环主线程防阻塞、响应监听器清理、Prompt 兜底模板与遥测统计口径）
- 不改变：WebUI 页面路由、交互控件、管理台操作流程、MCP 协议路径与现有成功响应结构

## 问题定义与源码取证锚点

| 编号 | 现场现象与量化证据 | 已核实代码根因锚点（`origin/main @ 0.44.2`） |
| --- | --- | --- |
| G-01 | `container-7.log` `11:25:41.889` `budget denied reason=confirmed_stall` 后仍执行 `TERM`/`KILL` 且不拉起替代进程，60.0s 后 Kubelet `SIGTERM`（`Exit 143`），造成 111–116s 服务中断 | `scripts/runtime/docker-entrypoint.sh:1357-1367`（`lucy_supervise_webui_and_ktx` 的 `else` 分支在 `LUCY_WEBUI_RETRY_AFTER_MS > 0` 时仍调用 `lucy_stop_webui_for_replace "${LUCY_PID}"` 并置 `cooling=1` 跳过拉起） |
| G-02 | `container-7.log` `11:25:34.312` 出现 `[trace-evidence] purge skips incremental_vacuum`，7.58s 后即触发 `confirmed_stall`；`container-8.log` 0 次触发对应 0 次 stall | `webui/server/trace/evidence.ts:958, 1003, 1267-1306`：`purgeTraceEvidence()` 主线程同步执行 `dbstat` 全表求和与 `selectPurgeCandidates()` 分组扫描；存量库未迁移 `auto_vacuum=INCREMENTAL` |
| G-03 | MJ `0.44.2` 12h 31 次 `confirmed_stall`+`KILL`；`policy_compile` 峰值 `13,410.6ms`；高频守卫重复校验 | `webui/server/proxy/mcp-proxy.ts:8896, 13206` 调用 `webui/server/proxy/ambiguity-catalog-share.ts` 的 `resolveAmbiguityCatalogForGuard`（缺少同代发布证明的 `verifyManagedContentFence` 校验复用）；`webui/server/proxy/acl.ts` 虽已有 `100ms` 切片让出与 `policy-compile-coalescer.ts` 合并，但在 2C 节流下仍出现长同步块 |
| G-04 | `container-7.log` 49 次、`container-8.log` 27 次 `MaxListenersExceededWarning: 11 close listeners added to [ServerResponse]`；`diagnostic-collector` 多次超时被 `SIGKILL` | `webui/server/proxy/mcp-proxy.ts:471, 4851, 5510, 8623, 9723, 14876, 14940, 14994, 15362, 15451, 15608, 15652` 分散注册 12+ 处 `res.once/on("close")` 超过 Node 默认上限 10；`webui/server/runtime/diagnostic-collector.ts:138-144` 中 `stop()` 直接对 `-child.pid` 发送 `SIGKILL` 且缺少并发单飞收敛 |
| G-05 | `LUCY-046` 现场 `dataQaInstructions` 出现 `source=missing`（len=0） | `webui/server/proxy/mcp-proxy.ts:4091-4129` `loadDataQaInstructions()` 在项目文件与 `/app/webui/config/data-qa-instructions.md` 均缺失时返回 `undefined` 且无内建兜底模板 |
| G-06 | `X-01` 客户端重连/探测产生的 `GET /mcp 404` 混入业务用量统计 | `webui/server/proxy/usage-classification.ts:255-299` `protocolConditionSql()` / `defaultUsageConditionSql()` 未排除无有效会话的 `GET /mcp` 协议探测失配行 |

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不留空、不写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 主线程因 `dbstat` 或策略编译卡顿时被 Watchdog 误杀且 60–116s 断流；`dataQaInstructions` 缺失时 Data QA 缺少运行时指导 | 消除 `budget denied` 误杀断流与主线程假死，MCP 问数持续可用；配置缺失时自动获得内建兜底指令模板（`source=builtin_fallback`），纯 MCP 主路径零破坏 | `↑` | `SC-01`、`SC-03`、`SC-04`、`SC-06`；`UAT-0316-01/03/04/06`；`mcp-proxy.ts:4091-4129` | — |
| P2 治理方 | 策略编译高峰期可能导致进程卡顿触发重启，影响管理台保存与验证体验；治理页面操作流本身未变更 | **P2·权限授权面 ↑**：策略编译按 `16ms` 细粒度让出且保留 generation 一致性，管理台响应更稳；**P2·语义口径面 ＝**：未触碰语义层/Wiki/Skill/Eval 页面与编辑模型 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-04`、`UAT-0316-04`；未触碰 `webui/src/` 语义与权限页面 | — |
| P3 运维方 | **P3·运行观察面**：频繁出现 `MaxListenersExceededWarning`、`purge skips incremental_vacuum` 刷屏、`diagnostic-collector` `SIGKILL` 与 `GET /mcp 404` 污染用量告警；**P3·交付运维面**：Watchdog 冷却期仍杀进程导致 60s 悬空与 `Exit 143` | **P3·运行观察面 ↑**：消除监听器告警与日志刷屏，新增结构化 Watchdog 状态日志、`maxSliceMs` 与独立 `mcp_get_404_total` 诊断计数，保持 `REQ-0317` 黑盒心跳契约；**P3·交付运维面 ↑**：消除冷却期误杀悬空并在连续替换失败时显式 `circuit_open_exit` 交编排层恢复 | `↑` | `SC-01`、`SC-02`、`SC-05`、`SC-07`、`SC-08`；`UAT-0316-01/02/05/06`；`docker-entrypoint.sh:1357-1367` | — |
| P4 管理层 | **P4·口径质量面**：`GET /mcp 404` 探活失配混入业务调用总量与错误率分母，扭曲平台可用性与用量口径；**P4·业务结果面**：对外报告与经营指标模板未触碰 | **P4·口径质量面 ↑**：业务用量与错误率排除 `GET /mcp 404` 协议探活噪声，同时保留原始日志与独立计数可追溯；**P4·业务结果面 ＝**：不触碰对外报告模板与指标口径定义 | `P4·口径质量面 ↑／P4·业务结果面 ＝` | `SC-07`、`UAT-0316-06`；`webui/server/proxy/usage-classification.ts:255-299` | — |

## 功能合同与设计要求

### 1. Watchdog 预算拒绝语义修复与 `REQ-0317` 黑盒契约保持（G-01）

1. **禁止“无预算仍杀进程”**：在 `scripts/runtime/docker-entrypoint.sh:1357-1367`，当 `lucy_webui_supervisor_replace` 返回非 0（`budget denied`，处于冷却窗 `now < LUCY_WEBUI_RETRY_AFTER_MS` 或配额耗尽）时，**严禁**调用 `lucy_stop_webui_for_replace "${LUCY_PID}"` 向当前 WebUI 进程发送 `SIGTERM`/`SIGKILL`；保留当前进程继续处理可恢复请求，仅输出结构化日志 `webui-replace: budget_denied_hold`（含 `reason`、`nextAllowedAtMs`、`consecutiveStalls`、`pid`）。
2. **明确恢复与自愈边界**：
   - 若 WebUI 在冷却窗内重新通过 `/api/internal/liveness-progress`（`sched=1` 且 `replace_flag=0`），立即清零 `consecutiveStalls` 与 `cooling`，记录 `webui-replace: recovered_during_cooldown`。
   - 若冷却窗结束后仍持续失活（`now >= LUCY_WEBUI_RETRY_AFTER_MS` 且连续失活计数达到阈值），按原子替换流程停止旧进程后立即拉起新 WebUI 进程，禁止进入“已杀旧进程但长期无替代进程”的悬空状态。
   - 若因连续替换失败触发熔断阈值（默认窗口内连续 `>= 3` 次替换均无法就绪），显式退出 supervisor 交由编排层重建 Pod，并记录明确退出原因 `webui-replace: circuit_open_exit`，避免静默空转 60s 等待 Kubelet 强杀。
3. **`REQ-0317` 进程连续性黑盒契约（硬约束）**：
   - 保持 `/data/lucy/.ktx-ui/runtime-heartbeat.json`、`runtime-heartbeat.prev.json`、`causal-diagnostics.jsonl`（`unclean_exit_detected`）及 `/api/admin/diagnostics/runtime-summary` + `/api/admin/diagnostics/causal` 字段语义完全不变。
   - `budget_denied_hold` 路径必须保持 `processRunId` 恒定；真实替换路径必须照常生成新 `processRunId` 并写入 `unclean_exit_detected`，确保 `REQ-0317` `process-continuity-gate.mjs` 与 `stability-sentinel.mjs --mode=gate` 可准确区分“保活自愈”与“进程替换”。

### 2. `trace/evidence.ts` 主线程防阻塞与安全 Vacuum 治理（G-02）

1. **移除热路径同步 `dbstat` 全扫描**：
   - 禁止在主线程同步执行 `SELECT COALESCE(SUM(pgsize), 0) FROM dbstat WHERE name IN (...)`（`evidence.ts:958`）估算存储占用；改用 `PRAGMA page_count` / `PRAGMA freelist_count` / `PRAGMA page_size` 组合轻量估算，或基于 `evidence_entries` 行数与增量字节计数（`payload_bytes` 累加器）触发清理阈值。
2. **分批让出清理（Chunked Purge）**：
   - `selectPurgeCandidates()`（`evidence.ts:1003`）改为带索引的时间/ID 有界分页查询（单批默认 `<= 200` 条，`LIMIT` 受控），每批删除完成后通过 `setImmediate` 让出事件循环，单批同步耗时目标 `< 20ms`，单轮总执行受时间预算（默认 `<= 150ms`）约束，未完成部分留待下个调度周期继续。
3. **离线/启动期 `auto_vacuum=INCREMENTAL` 安全迁移**：
   - 运行期间若检测到 `PRAGMA auto_vacuum != 2`，不再反复刷屏输出 `purge skips incremental_vacuum`（仅启动期或每 24h 告警一次并暴露只读诊断字段）；提供受控启动期/维护窗口迁移开关（默认仅当数据库体积 `< 512 MiB` 或显式开启维护迁移开关时在 WebUI 监听前执行一次 `PRAGMA auto_vacuum = INCREMENTAL; VACUUM;`），迁移失败时回退只读告警而不阻塞服务启动。

### 3. `resolveAmbiguityCatalogForGuard` 缓存与 `policy_compile` 细粒度让出（G-03）

1. **同代 Fence 校验复用（遵守 `REQ-0173` 权威纪律）**：
   - 在 `webui/server/proxy/ambiguity-catalog-share.ts` 与 `mcp-proxy.ts:8896, 13206` 中，为 `resolveAmbiguityCatalogForGuard` 复用与主路径一致的 `verifyManagedContentFence` 同代证明结果缓存（严格绑定 `{instanceId, contentRootId, generation, manifestDigest}` 发布证明键，**严禁**使用 TTL/mtime/watcher 作为权威替代），证明缺失或代次变化时一律严格回退实时校验。
2. **`policy_compile` 细粒度分片让出**：
   - 在既有 `policy-compile-coalescer.ts` 合并与 `acl.ts` `touchCompileRoleSlice / yieldCompileSlice`（当前 `<= 100ms`）基础上，将同步切片预算收紧至 **`16ms`**（每处理 `N` 条规则或累计耗时达到 `16ms` 即 `await yieldToEventLoop()`），并通过编译代次（`generation`）校验防并发覆盖，确保 2C CPU 节流环境下编译高峰期 `/api/internal/liveness-progress` 与 `/api/livez` 响应延迟 `< 200ms`。
3. **编译阶段可观测指标**：在 `policy_compile` 因果诊断记录中补充最长同步片耗时（`maxSliceMs`）及规则条数，单次 `maxSliceMs > 100ms` 时输出 `warn` 日志。

### 4. `ServerResponse` 监听器泄漏与 `diagnostic-collector` 治理（G-04）

1. **单次绑定与确定性清理**：为每个 `ServerResponse` 实例引入幂等清理注册器 `onResponseCleanup(res, fn)`（`WeakMap<ServerResponse, Set<CleanupFn>>`），对外仅在 `res` 上注册 **1 个** `close` 监听器与 **1 个** `finish` 监听器，统一收敛 `mcp-proxy.ts` 上分散的 12+ 处 `res.once/on("close", ...)` 绑定（包括 L9723 的 `res.on("close")`），响应结束时统一释放并清空回调集，彻底消除 `MaxListenersExceededWarning`。
2. **`diagnostic-collector` 并发互斥与超时阶梯**：
   - 在 `webui/server/runtime/diagnostic-collector.ts` 及其调度入口引入单飞锁与最短冷却间隔（默认 `30s`）；并发或冷却期内重复触发直接复用最新快照或记为 `skipped_in_flight`。
   - 改造 `diagnostic-collector.ts:138-144` 的 `stop()`：超时或取消时先向进程组 `-child.pid` 发送 `SIGTERM` 并给予 `3s` 优雅收尾窗口，仅在仍未退出时升级 `SIGKILL`，确保 2C 节流环境下 P95 采集耗时 `< 5s` 且无失控 `SIGKILL`。

### 5. `dataQaInstructions` 兜底模板（G-05）

1. 在 `webui/server/proxy/mcp-proxy.ts:4091-4129`（`loadDataQaInstructions()`）为 `dataQaInstructions` 提供版本化内建兜底模板：当项目文件与 `/app/webui/config/data-qa-instructions.md` 均缺失或不可读时，回退至内建默认指令模板（`cachedDataQaInstructionsSource = "builtin_fallback"`），不再返回 `undefined`（`len=0`）。
2. 启动自检与首次回退时记录 `warn` 日志并递增诊断计数 `data_qa_instructions_fallback_total`，并在 `getDataQaInstructionsStatus()` 如实暴露 `source: "builtin_fallback"`。

### 6. `GET /mcp 404` 遥测与用量口径净化（G-06）

1. 更新 `webui/server/proxy/usage-classification.ts:255-299`（单一事实源 Spec 189）：在 `protocolConditionSql()` / `defaultUsageConditionSql()`（及对应 TS 分类函数 `classifyUsage`）中，将 `access_log` 中无有效会话的 `GET /mcp` 协议探测失配记录（如 `http_method = 'GET' AND ingress_kind = 'stream'` 且因无会话返回 `404` / 对应 `error_detail`）归类为非业务协议探测事件，排除出业务成功/失败调用总量与业务错误率分母。
2. 保留 `access_log` 原始行与独立诊断计数器 `mcp_get_404_total`，确保运维仍可监控客户端会话失效风暴，不影响排障能力。

## 核心流程（伪代码）

```text
# 1. Watchdog 预算检查与替换状态机 (scripts/runtime/docker-entrypoint.sh)
on_confirmed_stall(pid, now):
  if now < LUCY_WEBUI_RETRY_AFTER_MS or budget_exhausted():
    log("webui-replace: budget_denied_hold", pid, LUCY_WEBUI_RETRY_AFTER_MS, consecutive_stalls)
    # 严禁调用 lucy_stop_webui_for_replace / TERM / KILL；保持进程与 processRunId 存活
    return HOLD_ALIVE

  if consecutive_replace_failures >= CIRCUIT_BREAKER_LIMIT:
    log("webui-replace: circuit_open_exit", consecutive_replace_failures)
    exit_supervisor(EXIT_CIRCUIT_OPEN)

  lucy_stop_webui_for_replace(pid)
  new_pid = lucy_start_webui()
  record_replace_budget(now)
  return REPLACED(new_pid)

on_liveness_ok_during_cooldown(pid):
  if cooling == 1:
    cooling = 0
    consecutive_stalls = 0
    log("webui-replace: recovered_during_cooldown", pid)

# 2. Trace Evidence 分批让出清理 (webui/server/trace/evidence.ts)
async function purgeTraceEvidence(budgetMs = 150, batchSize = 200):
  estimatedBytes = estimateDbBytesViaPragmaOrCounter()   # 禁用主线程 dbstat 全表扫描
  if estimatedBytes <= highWaterBytes:
    return { skipped: true }

  deadline = monotonicNow() + budgetMs
  while monotonicNow() < deadline:
    ids = selectOldestEvidenceIdsIndexed(limit = batchSize)
    if ids.length == 0:
      break
    deleteEvidenceByIds(ids)
    await yieldToEventLoop()                             # 每批让出，保证探活响应

  if autoVacuumMode == INCREMENTAL:
    runBoundedIncrementalVacuum(maxPages = 64)
  else:
    warnOncePer24h("purge skips incremental_vacuum")

# 3. ServerResponse 幂等清理注册器 (mcp-proxy.ts 共享)
function onResponseCleanup(res, fn):
  registry = cleanupMap.get(res)
  if !registry:
    registry = new Set()
    cleanupMap.set(res, registry)
    const flush = () => { for (cb of registry) safeCall(cb); registry.clear() }
    res.once("close", flush)
    res.once("finish", flush)
  registry.add(fn)
```

## 验收标准（SC-01–SC-08）

| 编号 | 验收场景 | 必过条件 | 对应 UAT / 自动化 |
| --- | --- | --- | --- |
| `SC-01` | Watchdog `budget denied` 禁止杀进程并允许自愈 | 冷却窗内触发 `confirmed_stall` 时日志输出 `webui-replace: budget_denied_hold`，不发送 `TERM`/`KILL`，WebUI PID 与 `processRunId` 均不变（`REQ-0317` 连续性门禁 PASS）；卡顿解除后记录 `recovered_during_cooldown` 且服务 0 断流 | `UAT-0316-01` · Watchdog 状态机单测 |
| `SC-02` | Watchdog 连续替换失败熔断退出 | 注入启动必败故障且连续替换失败达到阈值（3 次）时，输出 `webui-replace: circuit_open_exit` 并主动退出 supervisor，无 60s 悬空等待 | `UAT-0316-02` · Watchdog 状态机单测 |
| `SC-03` | `trace/evidence` 分批让出清理与探活延迟 | 50,000 条记录（`auto_vacuum=0`）触发清理时无主线程 `dbstat` 全表扫描、日志 24h 内仅告警一次；并发 `/api/internal/liveness-progress` P99 `< 150ms`、单次事件循环卡顿 `< 50ms`、无 `confirmed_stall` | `UAT-0316-03` · `trace-evidence` 分片单测 |
| `SC-04` | `policy_compile` 细粒度让出与守卫 fence 缓存 | 500 条行级策略编译期间 `maxSliceMs < 50ms`、`/api/livez` P99 `< 150ms` 且 generation 一致；`resolveAmbiguityCatalogForGuard` 同代证明下缓存命中率 `>= 95%`，证明变更立即回退实时校验 | `UAT-0316-04` · `policy-compile` / `ambiguity-catalog-share` 单测 |
| `SC-05` | `ServerResponse` 监听器防泄漏与 `diagnostic-collector` 治理 | 100 并发 SSE/HTTP 连接反复断连全程 `MaxListenersExceededWarning === 0`，单 `ServerResponse` `close` 监听器恒为 `1`；5s 内 5 次诊断采集仅启动 1 个子进程，超时先 `SIGTERM` 后 `3s` 再 `SIGKILL` | `UAT-0316-05` · `diagnostic-collector` / 响应清理单测 |
| `SC-06` | `dataQaInstructions` 内建兜底模板 | 移除项目与镜像配置文件后触发 Data QA `initialize`，返回 `source="builtin_fallback"` 且 `length > 0`，递增 `data_qa_instructions_fallback_total` 并输出 `warn` 日志 | `UAT-0316-06` · `data-qa-instructions` 单测 |
| `SC-07` | `GET /mcp 404` 遥测口径净化 | 20 次无会话 `GET /mcp 404` + 10 次正常业务调用后，业务用量统计仅计入 10 次正常调用；`access_log` 原始行与 `mcp_get_404_total` 均完整保留 | `UAT-0316-06` · `usage-classification.test.ts` |
| `SC-08` | 与 `REQ-0317` 门禁协同与合法主路径无回归 | 新增 UAT 脚本零违规通过 `npm run lint:uat-anti-greenwash`；全部实栈压测场景接入 `process-continuity-gate` / `stability-sentinel --mode=gate` 验证 `processRunId` 恒定与 `unclean_exit_detected === 0`；纯 MCP 合法查询局部对照无性能回退 | `UAT-0316-R0` · `UAT-0316-01`–`06` |

## 夹具与验证边界

- **最低充分档位**（引用 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，禁止无故抬档至 `target-10k`）：
  - **第一梯队 Day-0（隔离 Docker `lean` 栈，2C/2Gi 限额）**：5–10 分钟快验 `UAT-0316-R0`、`UAT-0316-01`、`UAT-0316-02`、`UAT-0316-05`、`UAT-0316-06`，自建小批量 50,000 条 trace 与 500 条行级策略夹具验 `UAT-0316-03`、`UAT-0316-04`。
  - **第二梯队长周期回归（隔离 Docker `lean` / `scale` 2C/2Gi 栈）**：15 分钟混部压测（trace 清理 + 策略编译 + 50 路 MCP 并发），全程挂接 `REQ-0317` `stability-sentinel --mode=gate`。
- **MIP 分级**：`mip local`（主线程让出、守卫 fence 缓存与兜底模板属局部热路径修复，不改变共享并发池与权限模型；随功能用例记录纯 MCP 局部计时对照即可）。

## 非功能性约束与兼容性

- **向后兼容**：不变更任何外部 HTTP 路由、MCP JSON-RPC 方法名、SQLite 表主键结构或既有环境变量默认值；新增开关均提供安全默认值。
- **性能基线**：在 2C CPU 受限容器（模拟 `6%` 节流）下，连续执行 trace 清理与 500 条行级策略编译期间，`/api/internal/liveness-progress` P99 `< 150ms`，单次事件循环卡顿 `< 50ms`。
- **回滚安全**：所有止血项均为纯运行时收敛，支持按补丁版本整包回滚至 `v0.44.2`，无破坏性数据库 schema 不可逆变更（`auto_vacuum=INCREMENTAL` 对 SQLite 读路径完全向后兼容）。

## 开放问题与取舍裁定

| 编号 | 问题 | 裁定结论 |
| --- | --- | --- |
| `OQ-01` | 启动期 `auto_vacuum=INCREMENTAL; VACUUM;` 是否默认对超大 `audit.sqlite` 执行？ | 裁定：**否**。仅当数据库体积 `< 512 MiB` 或显式开启维护迁移环境变量时在 WebUI 监听前执行，超大库仅做 24h 节流告警并走分批让出删除，避免阻塞 `startupProbe`。 |
| `OQ-02` | `budget_denied_hold` 保活后，若进程真的永久死锁如何兜底？ | 裁定：冷却窗内保活等待自愈；冷却窗结束仍失活则执行原子替换；连续 `>= 3` 次替换均无法就绪则输出 `circuit_open_exit` 主动退出 supervisor 交由编排层重建 Pod，不静默悬空 60s。 |
| `OQ-03` | `resolveAmbiguityCatalogForGuard` 缓存能否用固定 TTL？ | 裁定：**严禁**。严格遵守 `REQ-0173` 权威纪律，仅按 `{instanceId, contentRootId, generation, manifestDigest}` 发布证明键复用，证明缺失或变更一律回退实时校验。 |

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md).
New terms: none (reuses existing terms `Watchdog`, `MCP`, `WebUI`, `KTX`, `trace-evidence`, `liveness-progress`).

## 与 REQ-0136 的验证边界（2026-12-27）

[异步持久化隔离](../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md)承接安全库与审计库同步写入、锁等待和投影积压的隔离。独立候选曾复现主线程文件写入等待和探活失败，尚不能据此给历史换代唯一归因。沿用本条已冻结的监管、清理和混部门槛。[AP-10](../qa/uat/suites/req0136-async-persistence-isolation/cases.md)的补充断言归 0136。原 v1.0 跑次仅对应其原候选，现值与历史证据保留。
