# Lucy WebUI / MCP Proxy / KTX 运行时架构审计（只读）

## 结论摘要

目前的 502/503 不是单点缺陷，而是三层结构性耦合叠加：

1. **生产默认仍是单 Node 进程合体架构**：WebUI 管理面、MCP 查询面、SQLite/审计/维护、语义与策略编译、KTX 子进程管理全部运行在同一个 Node 事件循环、同一个 V8 堆和同一个 `2C/4Gi` 容器 cgroup 中。REQ-0344 已给出正确目标拓扑，但仍是 `S1` 草案且未授权改运行代码。
2. **`GET /mcp` SSE 生命周期及 KTX 会话状态完全锚定进程内存**：WebUI 被监管器替换或 KTX 重载后，旧 `Mcp-Session-Id` 失去上游会话；GET 路径不做会话重建、不做 `MCP_SESSION_EXPIRED` 分类，而是把 KTX 的 404/400 原样透传，形成 404 风暴。REQ-0316 已大幅收敛监听器泄漏，但监听器生命周期仍跨多个模块分散耦合。
3. **执行层重载状态分散在模块内存 + 4 个通道文件 + 状态文件**：重启后内存 observation 丢失导致 `unknown`；崩溃或 WebUI 子进程替换后遗留的 `running`/request 状态没有启动期收敛；目前只有 `semantic-batch-tasks` 孤儿任务已接入收敛，通用执行记录与会话自愈辅助模块仍未接入生产路径。

**典型级联链**：管理面写配置（同进程）→ 策略/目录编译或 KTX reload（同事件循环/同 cgroup）→ 重载窗或主线程停顿 → `/api/readyz`、7879 或 5174 探活失败 → 网关/监管器返回 502/503 或执行 `confirmed_stall` 替换 → 进程内 MCP 会话、SSE 订阅、reload window 一次性消失 → 客户端持旧 `Mcp-Session-Id` 重连 → `GET /mcp` 404 / POST 会话错误 → 客户端重试放大负载 → 再次 stall/替换。

---

## 1. 单进程耦合：`webui/server/index.ts` 的真实运行形态

### 1.1 默认部署确实是“一个 Node 进程 + 同容器 KTX”

- 入口只启动一个 `server/index.ts`：`scripts/runtime/docker-entrypoint.sh:1189`；`Dockerfile:219` 指向该 entrypoint。
- `startServer` 先在同一个 Node 进程启动 Fastify 管理面（`webui/server/index.ts:5378` 的 `app.listen`），随后直接在同一进程内 `buildProxy()` 并 `proxy.listen`（`webui/server/index.ts:5492`、`webui/server/index.ts:5502`）。
- 注释直接确认这一事实：`webui/server/index.ts:5495` 写明“默认 Docker 组合进程同时拥有 WebUI HTTP server 与 proxy live registry，无 IPC”。
- `buildProxy`/`createServer` 就在同一进程内：`webui/server/proxy/mcp-proxy.ts:16030`、`webui/server/proxy/mcp-proxy.ts:16093`；默认端口 7879 也由同一 Node 进程绑定（`webui/server/proxy/mcp-proxy.ts:16070`）。
- KTX MCP daemon 虽由 shell 监管器单独启动（`scripts/runtime/docker-entrypoint.sh:857`），但仍在同一容器、同一 cgroup/内存限额中；其 stdio/重启与 WebUI 共享 CPU 配额。
- 真正的 `lucy-supervisor` 多进程拓扑只在显式测试开关下启用：`scripts/runtime/docker-entrypoint.sh:1646`、`scripts/runtime/docker-entrypoint.sh:1674`、`scripts/runtime/run-split-test-plane.sh:6`；且 `lucy-mcp-proxy` 与 `lucy-control-plane` 的拆分布局属于测试剖面，不是默认生产路径。分进程时 proxy 只有 384MiB V8 预算（`scripts/runtime/run-split-test-plane.sh:36`），合体模式则完全依赖容器限额，V8 堆没有独立上限。

### 1.2 同一事件循环上的管理面、查询面、维护和编译

`index.ts` 在同一个进程里同时注册/启动：

- **启动期同步重活**：恢复访问配置、`commitEffectivePolicy`（`webui/server/index.ts:5301`）、全量 `reloadCatalog`（`webui/server/index.ts:5309`）、metric prewarm、通知初始化、语义日志恢复（`webui/server/index.ts:5334`）、运维控制面收敛（`webui/server/index.ts:5350`）、审计库预热（`webui/server/index.ts:5364`）、宽角色 source map 预热（`webui/server/index.ts:5367`）。
- **常驻/周期任务**：投影轮询 `setInterval`（`webui/server/security/projector.ts:453`）、执行层 5s 探针刷新（`webui/server/index.ts:5413`）、KTX runtime status 每 60s 子进程探测（`webui/server/index.ts:5420`）、推断回合维护器（`webui/server/index.ts:1404`）、诊断快照服务（`webui/server/index.ts:1430`）、持续发现 worker（`webui/server/index.ts:1506`，`webui/server/live-table-worker.ts:123`）、通知 worker（`webui/server/notifications/worker.ts:274`）、自愈 watchdog（`webui/server/index.ts:5515`）、运行时黑盒心跳（`webui/server/runtime/runtime-blackbox.ts:192`）与事件循环卡顿检测（`webui/server/index.ts:5530`）。
- **共享内存配额**：后台 helper 被硬限制为单槽串行（`webui/server/runtime/background-slot.ts:4`、`webui/server/runtime/background-slot.ts:19`）；重载窗口、准入队列、SSE 订阅表也全部是进程内模块变量（`webui/server/runtime/mcp-process-work.ts:21`、`webui/server/runtime/mcp-process-work.ts:25`、`webui/server/runtime/mcp-process-work.ts:74`）。

### 1.3 SQLite 写入、保留清理、索引维护

- 审计库由同一进程直接打开 better-sqlite3：`webui/server/proxy/audit.ts:1133`。
- 默认路径下 access log 写入会转到 worker（`webui/server/proxy/audit.ts:1779`、`webui/server/proxy/audit.ts:2003`），但当 daily writer 开启时走同步 `persistAccessLogSync` 事务并同步写 permission snapshot：`webui/server/proxy/audit.ts:1750`、`webui/server/proxy/audit.ts:1782`、`webui/server/proxy/audit.ts:2018`。注释明确说明 `better-sqlite3` 与字符串构建仍在事件循环上（`webui/server/admin/yield-slices.ts:7`）。
- trace 写入后的 1% 概率 lazy purge 直接在同一进程触发：`webui/server/proxy/mcp-proxy.ts:1615`。
- 审计索引：小库（≤50k 行）同步建索引，大库才丢 worker：`webui/server/admin/audit-index-maintenance.ts:222`、`webui/server/admin/audit-index-maintenance.ts:226`。
- trace maintenance 周期 worker 只存在于分进程测试入口（`webui/server/runtime/start-split-test-plane.ts:84`、`webui/server/runtime/start-split-test-plane.ts:354`）；默认合体生产路径并没有同等调度，只依赖 lazy purge 与请求触发。
- 手工保留清理 `runAuditRetention` 在 `webui/server/proxy/audit-retention.ts:1042`，但生产自动接线主要落在测试/对账路径，与合体进程中的审计写入共享同一个 DB/文件锁。

### 1.4 目录/语义/策略编译

- `reloadCatalog` 在请求进程内扫描目录、读 YAML、统计表并写 `.ktx-ui/catalog-reloads.json`（`webui/server/catalog-reload.ts:292`、`webui/server/catalog-reload.ts:274`）；虽然插入了 `yieldToEventLoop`（`webui/server/catalog-reload.ts:335`、`webui/server/catalog-reload.ts:376`），但解析、对象构造、状态切换仍与在线 MCP 共用同一事件循环与堆。
- 策略编译明确没有 offload 到 Worker：`webui/server/proxy/policy-compile-coalescer.ts:9` 注释写明 `commitEffectivePolicyUnlocked` 读写模块级状态且结果包含不可结构化克隆的 predicate closure；只能靠 100ms 切片让出（`webui/server/proxy/policy-compile-coalescer.ts:14`、`webui/server/proxy/acl.ts:5359`、`webui/server/proxy/acl.ts:5888`）。在 2C 节流下，多管理员并发编译与万表/行策略校验仍可造成长同步块并阻塞探针。

### 1.5 KTX 子进程管理

WebUI 进程直接从该 Node 进程 spawn `ktx` CLI：

- 每 60s `execFile("ktx", ["admin", "runtime", "status"])`（`webui/server/ktx-runtime.ts:28`、由 `webui/server/index.ts:5420` 调度），单次超时 15s。
- 连接测试、validate、reindex 都是同进程 execFile：`webui/server/ktx.ts:70`、`webui/server/ktx.ts:187`、`webui/server/ktx.ts:232`（reindex 超时 180s）。
- 执行层重载在无 supervisor 时直接走 `ktx mcp stop` / `ktx mcp start` 子进程：`webui/server/ktx-mcp-reload.ts:156`、`webui/server/ktx-mcp-reload.ts:171`、`webui/server/ktx-mcp-reload.ts:277`。
- 即使走 supervisor 文件通道，WebUI 也是在同进程内做 100ms 轮询、读能力文件并等待 receipt（`webui/server/admin/mcp-runtime-reload.ts:213`、`webui/server/admin/mcp-runtime-reload.ts:903`）。

**结构性后果**：任何一次大目录扫描、策略编译、SQLite 事务、KTX reload 子进程风暴或 GC 停顿，都会同时拖慢 `/api/readyz`、`/livez`、`/mcp` 和 WebUI 管理面。监管器每 2s 起一个 tick 子进程评估（`scripts/runtime/docker-entrypoint.sh:1295`），在启动 55s 未 ready 或 `confirmed_stall` 时直接 TERM/KILL 并替换整个 Node 进程（`scripts/runtime/docker-entrypoint.sh:1424`、`scripts/runtime/docker-entrypoint.sh:1436`）。替换窗口内 5174 与 7879 同时不可用，网关侧表现为 502/HTML 503；这正是现场 24 次 502 / 5 次 HTML 503 的架构基础（`docs/reviews/2026-12-24-req0310-incident-baseline.md:15`）。应用自身也会在 MCP catch-all 中返回 502：`webui/server/proxy/mcp-proxy.ts:16630`。

---

## 2. SSE GET `/mcp` 生命周期、监听器告警、重启后 404

### 2.1 当前生命周期

1. 入口安装统一 transport settle 与清理回调：`webui/server/proxy/mcp-proxy.ts:16148`；404 统计只在结束时累加（`webui/server/proxy/mcp-proxy.ts:16134`）。
2. 重载期准入缓冲覆盖 POST/GET `/mcp`：`webui/server/proxy/mcp-proxy.ts:16177`、`webui/server/runtime/mcp-process-work.ts:82`（默认 4s、队列 256）。超时/失败时返回带 `Retry-After` 的 503：`webui/server/proxy/mcp-proxy.ts:16181`、`webui/server/runtime/unavailable-retry-after.ts:41`。
3. GET 被视为“空闲传输订阅”，不进 `rpcSettles` 业务在途集合：`webui/server/proxy/mcp-proxy.ts:16244`、`webui/server/runtime/mcp-process-work.ts:21`；因此重载的 `waitForIdle` 不会等 SSE 自然结束（`webui/server/runtime/mcp-process-work.ts:261`），而是通过内存订阅表主动发 `event: lucy_runtime_reload` 并结束流（`webui/server/runtime/mcp-process-work.ts:126`、`webui/server/runtime/mcp-process-work.ts:246`）。
4. 只有同时满足 `route=mcp`、`method=GET`、`Accept: text/event-stream` 且**当前进程持有该 upstream session** 才进入 SSE 分支：`webui/server/proxy/mcp-proxy.ts:16413`、`webui/server/proxy/mcp-proxy.ts:16417`。进入后注册 SSE 订阅、交给 durable subscription 逐帧审计：`webui/server/proxy/mcp-proxy.ts:16470`、`webui/server/proxy/mcp-proxy.ts:16483`、`webui/server/security/sse-subscription.ts:62`。
5. 流被非优雅切断时记 `subscription_closed_before_finish`：`webui/server/proxy/mcp-proxy.ts:16498`；只有 `isGracefulReload()` 且 `writableFinished` 才按成功收尾（`webui/server/security/sse-subscription.ts:126`）。进程被监管器 KILL 时，优雅路径完全绕过，这正是 REQ-0319 记录的 `44x subscription_closed_before_finish` 来源（`docs/specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md:40`）。

### 2.2 `MaxListenersExceededWarning`：已大幅收敛，但监听器所有权仍分散

- 历史事实：REQ-0316 G-04 记录 `11 close listeners added to [ServerResponse]` 在 `container-7` 出现 49 次、`container-8` 出现 27 次，根因是 `mcp-proxy.ts` 曾分散注册 12+ 处 `res.once/on("close")`（`docs/specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md:41`、`:88`）。
- 当前修复：引入 `onResponseCleanup` 单例注册器，每个 `ServerResponse` 只安装 1 个 close + 1 个 finish listener：`webui/server/proxy/response-cleanup.ts:45`、`webui/server/proxy/response-cleanup.ts:51`；`mcp-proxy.ts` 的主体调用已迁移到该注册器（如 `webui/server/proxy/mcp-proxy.ts:16148`、`webui/server/proxy/mcp-proxy.ts:16459`）。REQ-0316 S5 记录显示压测下告警为 0（`docs/reviews/2026-12-26-req0316-s5-closure-record.md:14`）。
- **但并未实现“单 `ServerResponse` close 监听恒为 1”**。以下模块仍在同一 `ServerResponse` 上直接注册监听：
  - `webui/server/proxy/authorization-barrier.ts:380`
  - `webui/server/proxy/response-commit.ts:293`、`webui/server/proxy/response-commit.ts:491`
  - `webui/server/proxy/audit-trace-context.ts:79`（POST 路径由 `webui/server/proxy/mcp-proxy.ts:8945` 挂载）
  - `webui/server/proxy/question-budget-lifecycle.ts:59`、`:64`
  - `webui/server/security/sse-subscription.ts:44`、`:96`、`:118`（逐帧/结束阶段临时注册）
  - `webui/server/runtime/mcp-process-work.ts:371`
  - 另外 `offResponseCleanup` 在回调集清空时会移除共享监听（`webui/server/proxy/response-cleanup.ts:79`），造成“卸载—重装”窗口。
- 结论：当前正常路径低于 Node 默认上限 10，所以 11-listener 告警基本不会再由原 12 处触发；但“响应对象生命周期”仍是 mcp-proxy、authorization-barrier、response-commit、trace-context、question-budget、sse-subscription 六个模块的隐式共享契约，任一模块新增监听即可重新越界。这是残余结构性脆弱点，不是当前 502/503 的主因。

### 2.3 重启/重载后 `/mcp 404` 会话丢失

- 上游会话表是进程内 Map，无任何持久化：`webui/server/proxy/upstream-session.ts:36`、`webui/server/proxy/upstream-session.ts:38`，TTL 24h 只做内存内惰性清理（`webui/server/proxy/upstream-session.ts:54`）。WebUI 进程被监管器替换后，`ownedSessions`/`defaultSessions` 全空；KTX daemon 重载后，即使 Lucy 内存里还留着旧 id，KTX 也已不认识它，只有等到请求被拒才 `clearUpstreamSession`（`webui/server/proxy/mcp-proxy.ts:1094`）。
- **GET 路径无会话自愈**：重启后客户端再发 GET `/mcp`（带旧 session 或丢失 session），`resolveOutboundSession` 返回空或 `ownsUpstreamSession` 为 false（`webui/server/proxy/mcp-proxy.ts:16414`、`webui/server/proxy/upstream-session.ts:81`），SSE 分支被跳过，最终落入 `handlePassthrough`（`webui/server/proxy/mcp-proxy.ts:16608`、`webui/server/proxy/mcp-proxy.ts:15650`）。该函数直接把 KTX 响应 `pipeResponse` 给客户端（`webui/server/proxy/mcp-proxy.ts:15677`），没有 `classifyUpstreamFailure`、没有重新 `initialize`、也没有 `MCP_SESSION_EXPIRED` 信封。KTX 的 404 `Unknown MCP session` / 400 `initialize request is required` 因此原样外泄（KTX 行为取证见 `webui/server/proxy/mcp-proxy.ts:6352` 注释与 `webui/server/__tests__/mcp-proxy-upstream-session.test.ts:708`）。
- **POST 路径只有部分恢复**：缓冲型 `tools/list`/`tools/call` 走 `forwardToKtxWithSession`，遇到会话拒绝会重新 handshake 并对只读幂等工具重试一次（`webui/server/proxy/mcp-proxy.ts:1052`、`webui/server/proxy/mcp-proxy.ts:1097`、`webui/server/proxy/mcp-proxy.ts:1105`）；写工具不自动重放。随后 `classifyUpstreamFailure` 把拒绝包装为 HTTP 200 JSON-RPC 错误，并带 `MCP_SESSION_EXPIRED` 字段（`webui/server/proxy/mcp-proxy.ts:6402`、`webui/server/proxy/mcp-proxy.ts:6421`、`webui/server/proxy/mcp-proxy.ts:7320`）。
- **关键缺口**：`buildMcpSessionExpiredPayload` 与 `executeWithSingleSessionReinit` 定义在 `webui/server/runtime/mcp-session-resilience.ts:53`、`webui/server/runtime/mcp-session-resilience.ts:504`，但生产代码只导入了常量（`webui/server/proxy/mcp-proxy.ts:46`），两个函数目前仅被测试引用。REQ-0319 SC-05 承诺 GET/POST 均返回结构化 `MCP_SESSION_EXPIRED` 并自动重建（`docs/specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md:99`、`:156`），实际 GET 路径未接线。
- 404 只是被“计量净化”而非消除：`noteMcpGet404` 仅计数（`webui/server/proxy/mcp-proxy.ts:16135`），usage 分类把所有 `GET` 当协议事件排除（`webui/server/proxy/usage-classification.ts:184`、`webui/server/proxy/usage-classification.ts:210`）。这解释了现场 32–54 次 `/mcp 404` 风暴（`docs/specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md:42`）为何在监控口径中“看不见”却没有从协议层消失。

---

## 3. 执行运行时重载与重启后 `unknown` 状态

### 3.1 重载状态被拆分到 4 类载体，无单一权威

- 进程内单飞 owner：`webui/server/admin/mcp-runtime-reload.ts:187`。
- 进程内 reload window / 准入队列 / SSE 订阅表：`webui/server/runtime/mcp-process-work.ts:25`、`webui/server/runtime/mcp-process-work.ts:70`、`webui/server/runtime/mcp-process-work.ts:74`。
- 通道文件：capability / request / result / state 四个路径定义在 `webui/server/admin/mcp-runtime-reload.ts:213`；supervisor 侧协议见 `scripts/runtime/docker-entrypoint.sh:99`。
- 连接级执行证据是纯内存 Map：`webui/server/mcp-runtime-state.ts:15`。
- 这些载体只在容器首次启动时统一清理一次（`scripts/runtime/docker-entrypoint.sh:1641`），WebUI 子进程替换（`scripts/runtime/docker-entrypoint.sh:1313`）不会清理 `.ktx-ui/ktx-reload.{request,result,capability}` 或 `.ktx-ui/ktx-reload.state.json`。

### 3.2 重启后 `unknown` 的直接代码路径

- `readReloadState` 读不到状态文件就回退 `EMPTY_STATE`，其中 `activation: "unknown"`：`webui/server/admin/mcp-runtime-reload.ts:151`、`webui/server/admin/mcp-runtime-reload.ts:349`。
- `computeActivation` 只认 `current`/`reload_required`，其余一律返回 `unknown`：`webui/server/admin/mcp-runtime-reload.ts:364`、`webui/server/admin/mcp-runtime-reload.ts:374`。
- KTX daemon 重启前后会清空 observations（`webui/server/admin/mcp-runtime-reload.ts:975`、`webui/server/ktx-mcp-reload.ts:155`）；进程重启后内存 Map 自然为空（`webui/server/mcp-runtime-state.ts:58`）。`summarizeExecution` 在存在业务连接但没有任何 `ok`/`stale` evidence 时判 `unknown`：`webui/server/admin/mcp-runtime-execution.ts:148`、`webui/server/admin/mcp-runtime-execution.ts:160`。
- `/api/admin/mcp-runtime/status` 汇总时把该 `unknown` 暴露到 `execution.status`（`webui/server/admin/mcp-runtime-execution.ts:228`）；duty-scoped 摘要路径更是无条件把可达探针也显示为 `unknown`（`webui/server/admin/mcp-runtime.ts:564`）；详情就绪判断沿用 `readReloadState` 的 activation 与 verification（`webui/server/detail-readiness-runtime.ts:203`）。

### 3.3 崩溃/替换后遗留 `running` 状态无启动收敛

- `runReload` 在发请求之前先把磁盘状态写成 `reload.state: "running"`、`verification.state: "verifying"`：`webui/server/admin/mcp-runtime-reload.ts:880`。`readReloadState` 原样返回存储的 `reload`，没有任何“启动时把悬挂 `running` 归并为 terminal/unknown”的逻辑（`webui/server/admin/mcp-runtime-reload.ts:341`、`webui/server/admin/mcp-runtime-reload.ts:345`）。
- `retireReloadOwner` 只存在于原进程内存，通过 200ms 定时器轮询 supervisor 引用文件（`webui/server/admin/mcp-runtime-reload.ts:190`、`webui/server/admin/mcp-runtime-reload.ts:199`）；进程被替换后该 owner 消失，磁盘上的 `running` 状态与 `ktx-reload.request` 可能长期残留（除非下一次 reload/容器重启覆盖）。
- 新进程首次重载时才检查“通道是否仍被上一次请求占用”，命中则返回 `already_running`（`webui/server/admin/mcp-runtime-reload.ts:813`、`webui/server/admin/mcp-runtime-reload.ts:815`），不会先收敛旧状态。
- 通用执行记录的重启收敛模块 `reconcileOrphanExecutionStates` 已实现（`webui/server/runtime/orphan-execution-reconcile.ts:101`），但生产代码未导入，只有测试使用；实际接入的只有 `semantic-batch-tasks`：在启动监听前经 `recoverSemanticJournals` 调 `reconcileSemanticBatchOrphans`（`webui/server/index.ts:5327`、`webui/server/index.ts:5589`、`webui/server/runtime/semantic-batch-orphan-reconcile.ts:38`），将旧 `runtimeRunId` 的 queued/running 记录改为 `interrupted_by_restart`（`webui/server/runtime/semantic-batch-orphan-reconcile.ts:77`、`webui/server/semantic-batch-tasks.ts:60`）。
- 未终结的其它执行态仍按“未知”处理：例如 ingress 对账在 `no_terminal` 时返回 `state: "unknown"`（`webui/server/proxy/ingress-reconcile.ts:215`）；委托操作在 `write_status !== committed` 时返回 `unknown`（`webui/server/ops/delegated-role.ts:235`、`webui/server/ops/delegated-token.ts:96`、`webui/server/ops/delegated-agent.ts:123`）。这符合 REQ-0310 D2“缺少完成记录标作状态未知、未知执行结果不得重放”的原则（`docs/specs/lucy-20261224-req0310-runtime-stability-spec.md:43`、`:51`），但缺少“悬挂 reload 状态归并”和“跨重启可读证据恢复”，导致 UI/运维面长期停留在 `unknown` 或 `running`。

---

## 4. 与既有架构文档的对照

| 文档 | 承诺/定位 | 当前代码差距 |
|---|---|---|
| **REQ-0344 拓扑总纲** `docs/design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md` | v0.2-draft，`S1`，**未授权改运行代码**；提出 `TOPO-01`–`08`、五类进程角色、`StateStore`/`ArtifactStore`、T1→T3 分波演进（`:55`、`:70`、`:164`）；明确“单进程/单容器叠加负载会出现主线程停顿与 503”（`:30`），Wave 0 禁止新需求依赖进程内共享内存与裸 `setInterval`（`:166`） | 生产仍是单 Node 合体进程；`LUCY_NODE_ROLE` 仅存在于文档/Spec（`docs/specs/lucy-20261230-scalable-runtime-topology-spec.md:56`），代码中无实现；无 `StateStore`/`ArtifactStore`/`TaskLease` 抽象；后台任务仍大量裸 `setInterval`；`/mcp` 会话仍在内存（与 `ADJ-018` 的“粘性 + REQ-0319 重建 → StateStore 外置”阶段目标相距两个阶段，`docs/governance/arch-decisions.md:29`）。总纲正确诊断了结构，但演进尚未开始。 |
| **REQ-0310 运行时稳定性 Spec** `docs/specs/lucy-20261224-req0310-runtime-stability-spec.md` | `S3`/v1.0（v0.44.2）；现场基线写明“单进程、单可写副本，不修改 KTX”（`:26`）；D1–D6 要求查询资源隔离、异常证据、恢复重载、连续性（`:30`、`:38`、`:45`）；SC-04 要求“管理读取及 Worker 失败不拖垮探针、问数和无关页面” | 现场基线已记录 9 次异常退出、RSS 660→1625MiB、24 次 502/5 次 HTML 503（`docs/reviews/2026-12-24-req0310-incident-baseline.md:11`、`:14`、`:15`）；REQ-0310 的“单进程”前提没有改变，隔离依赖协作式切片、Worker、准入阈值与单槽背景调度，无法阻止同一 cgroup/事件循环下的整体 stall；SC-04 的“不拖垮”仍是同进程内的软隔离。 |
| **REQ-0316 运行时 stall/遥测治理 Spec** `docs/specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md` | `S5`；G-04 收敛 `ServerResponse` 监听器（`:41`、`:88`），SC-05 要求监听恒为 1 且告警为 0（`:167`）；G-06 将 GET `/mcp 404` 排除出业务用量（`:43`） | `onResponseCleanup` 已落地（`webui/server/proxy/response-cleanup.ts:45`），告警收敛；但多个模块仍直接注册 close/finish，未达到“恒为 1”（见 §2.2）。GET 404 只是从统计口径排除（`webui/server/proxy/usage-classification.ts:184`），协议层根因（会话/重建）未修。 |
| **REQ-0319 热重载无损与会话自愈 Spec** `docs/specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md` | `S5`/v1.2；R-01..R-04 定义 71x 503、44x SSE 断流、32–54x 404（`:39`、`:40`、`:41`、`:42`）；要求通用准入缓冲、SSE 排空、合批重载、重启孤儿收敛、`MCP_SESSION_EXPIRED` 自动重建（`:68`、`:92`、`:152`、`:156`） | 准入缓冲（`webui/server/runtime/mcp-process-work.ts:82`）、`Retry-After`（`webui/server/runtime/unavailable-retry-after.ts:41`）、合批（`webui/server/runtime/config-reload-coalescer.ts:52`，接线于 `webui/server/ktx-mcp-reload.ts:291`、`webui/server/semantic-execution-settle.ts:711`）、SSE 通知（`webui/server/runtime/mcp-process-work.ts:126`）、semantic-batch 孤儿收敛（`webui/server/index.ts:5589`）已落地；但 GET 路径无会话自愈、`mcp-session-resilience` 两个核心函数未接线、重载 `running` 状态无启动收敛。其 S5 记录也承认 M7 Docker 臂与 UAT-MIP 为 accepted gap（`docs/reviews/2026-12-28-req0319-s5-closure-record.md:22`）。 |
| **502/503 收口总纲** `docs/roadmap/lucy-20261227-502-503-stability-closure-program.md` | 目标“短重载 503=0、稳态无未知 5xx”（`:26`、`:28`）；W1 已按 S5 收口但保留 M7/MIP 缺口（`:203`） | 压测证明了热点路径改善，但架构前提仍是单进程合体；任何新的重负载（大目录、长期审计、万表治理、KTX 子进程风暴、监管器替换）仍可复现同类级联。 |

---

## 5. 结构性整改建议（按优先级，不改代码）

### P0：先切断 502/503 的物理级联

1. **把 `query`（7879 MCP proxy）从 `control`（5174 WebUI）拆成独立进程/容器**：REQ-0344 的 Wave 1 已有 `lucy-supervisor` 雏形（`scripts/runtime/docker-entrypoint.sh:1674`），应把它从 `LUCY_SPLIT_READONLY_TEST` 测试门禁提升为正式部署角色（`LUCY_NODE_ROLE`）。至少让 proxy 不被 WebUI 的编译/SQLite/管理请求阻塞，也不被 WebUI 的 `confirmed_stall` 替换牵连。
2. **把 KTX daemon 与 supervisor tick 移出 WebUI 容器的 CPU/内存主限额**（独立容器或独立 cgroup 配额）。当前 `lucy_webui_supervisor_tick` 每 2s 在同一 2C 容器里起 Node 子进程（`scripts/runtime/docker-entrypoint.sh:1295`），与在线问数争抢 CPU，这是 2C 档的额外自伤。
3. **让 `GET /mcp` 具备与 POST 同等的会话自愈**：把 `mcp-session-resilience` 的 `buildMcpSessionExpiredPayload`/`executeWithSingleSessionReinit` 接入 `handlePassthrough` 及 SSE 分支（`webui/server/runtime/mcp-session-resilience.ts:53`、`:504`），对失效会话返回结构化 `MCP_SESSION_EXPIRED`（`retryable/action/reinitialize`）并只对安全读重试一次；绝不能继续把 KTX 原始 404 直接 `pipeResponse`（`webui/server/proxy/mcp-proxy.ts:15677`）。

### P1：把跨重启状态收敛为单一权威

4. **重载状态机启动期收敛**：WebUI 启动时读取 `.ktx-ui/ktx-reload.state.json`，将悬挂的 `reload.state: "running"` 归并为 `failed/unknown`（记录 `finishedAt`/`interrupted_by_restart`），同时归档或校验遗留 `ktx-reload.request`；WebUI 子进程替换前也执行同样清理（当前只在容器启动时清，`scripts/runtime/docker-entrypoint.sh:1641`）。
5. **执行证据持久化或明确降级**：连接级 `ExecutionRuntimeObservation` 现为内存 Map（`webui/server/mcp-runtime-state.ts:15`）。若重启后不能信任旧证据，就应在状态机里显式标为 `unknown` + 给出“需重新验证”的动作，而不是让页面长期停在 `unknown`（`webui/server/admin/mcp-runtime-execution.ts:160`）。后续接入 REQ-0344 `StateStore` 后，evidence 按 `generation` 持久化。
6. **补齐通用孤儿执行记录收敛**：把 `reconcileOrphanExecutionStates` 接入启动路径（参照 `reconcileSemanticBatchOrphans` 的接线方式，`webui/server/index.ts:5589`），至少覆盖 `semantic` 之外的持久化运行中任务；ops/ingress 中已有 `unknown` 语义（`webui/server/proxy/ingress-reconcile.ts:215`、`webui/server/ops/delegated-role.ts:235`）应保留“不重放、诚实未知”，但要提供可查询的终端状态而非悬挂 `running`。

### P2：收敛监听器与重载/编译/维护的边界

7. **统一 `ServerResponse` 生命周期所有权**：把 `authorization-barrier.ts:380`、`response-commit.ts:293`、`audit-trace-context.ts:79`、`question-budget-lifecycle.ts:59`、`sse-subscription.ts:96` 等直接监听全部改为 `onResponseCleanup` 注册（`webui/server/proxy/response-cleanup.ts:45`），或引入响应包装层统一转发；只有这样才能真正满足 REQ-0316 SC-05 的“单响应 close 监听恒为 1”（`docs/specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md:167`）。
8. **把策略/目录编译和审计维护迁出在线 `query` 事件循环**：按 REQ-0344 `worker` 角色拆出 catalog scan、policy compile、audit retention、trace maintenance、diagnostic collector；在 T1 单机档也应使用独立 worker_thread 或独立子进程，并给 V8 堆设上限（分进程测试剖面已有 `--max-old-space-size` 先例，`scripts/runtime/run-split-test-plane.sh:36`）。当前 `policy-compile-coalescer.ts:9` 明确因模块级状态无法 offload，这是必须解除的耦合。
9. **`/mcp` 会话元数据按 `ADJ-018` 分阶段外置**：T1 先把会话/重载事件收敛为可重建契约（REQ-0319 完整接线），T2/T3 再把 `sessionId/agentId/profile/generation` 放入 `StateStore` 并配合 gateway 粘性路由（`docs/governance/arch-decisions.md:29`）。

**一句话总结**：REQ-0310/0316/0319 已经把“同进程内的症状”压住了（准入缓冲、`Retry-After`、监听器收敛、合批、SSE 通知、批量孤儿收敛），但慢性 502/503 的根因是**进程/资源边界没有真正切开**，叠加 **GET `/mcp` 会话自愈与重载状态收敛不完整**。REQ-0344 的 `control`/`query`/`worker` 分角色与 `StateStore`/`ArtifactStore` 正是解药，但目前仍停留在 `S1` 设计态，未进入运行代码。