# 调用审计增强读（traceSchema=1）移出主线程 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.0 |
| 需求 ID | `REQ-0301` |
| 阶段 | S5 |
| 状态 | S5｜v1.0 测试台 PASS（2026-12-23，[跑次](../qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md)，[S5 收口记录](../reviews/2026-12-23-req0301-s5-closure-record.md)）：隔离 Docker `scale`（2C/2Gi、复用 100 万行卷）实测 1/2/4 管理员并发 livez P99 3/11/17ms、无重启；默认行上限按实测收敛 50,000；单测/回归 60/60 与 `tsc` exit 0；代码在开发分支 `feat/req0301-audit-trace-read-worker`，待 PR 合入 `main`；≠ 可上线） |
| 目标版本 | `v0.44.1`（挂车补丁候选） |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 关联需求 | `REQ-0296`（`AAGC-04` 规模臂缺口）、`REQ-0220`（增强审计读合同）、`P1-62`（重任务并发容量协调） |
| 需求正文 | [REQ-0301 正文](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md) |
| 配对 Plan | [REQ-0301 Plan](../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) |
| S2 终审记录 | [2026-12-22 REQ-0301/REQ-0302 S2 独立终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md) |
| 收口记录 | [2026-12-23 REQ-0301 S5 收口记录](../reviews/2026-12-23-req0301-s5-closure-record.md) |
| 关联错题本 | [2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本条仅将后端 `GET /api/admin/audit`、`/turns`、`/facets` 的 `traceSchema=1` 增强读计算移出主线程至只读 Worker 并放宽默认行数护栏，完全沿用 `REQ-0296` 既定 `/admin/audit` 页面 E1–E9 交互合同与 `REQ-0220` 正常态 DTO 协议）
- 不改变：不修改 `webui/src/` 任何页面组件、路由、导航、筛选控件或正常态渲染结构

## 闭口层级

- 层级：功能合同
- 本条承诺：（1）将 `handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets` 的 SQLite 只读事务快照查询（含 `audit.db` 与可选 `security.db` 只读回查）、逐行状态投影、过滤与分页卸载至只读 `worker_threads` Worker（`audit-trace-read-worker.mjs`），主线程仅执行鉴权、`readToken` 校验/签发（HMAC 密钥绝不入 Worker）与亚毫秒内存水位/健康快照捕获；（2）在 `webui/server/runtime/heavy-work-capacity.ts`（`P1-62`）扩展 `HeavyWorkClass` 新增 `"audit_trace_read"`，严守既有 `HEAVY_MAX_RUNNING_TOTAL = 2` / `HEAVY_MAX_RUNNING_PER_CLASS = 1` / `HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4` 容量合同（避免饿死其他重任务类且单管理员并发加载 `calls`+`turns`+`facets` 自动入队不误报 503），同时配置 Worker 256MB 堆上限（`resourceLimits.maxOldGenerationSizeMb`）、8,000ms 超时强杀与 `ctx.signal`/`ctx.registerSettle` 联动清理；（3）复用既有 `buildCallsWhere` SQL 预过滤并将默认 `LUCY_AUDIT_TRACE_MAX_ROWS` 从 `20,000` 放宽至 `100,000`（保留环境变量覆写；若 2C/2Gi 实测 100k 行在 256MB/8s 内触顶，允许按实测收敛至保守值 `50,000` 并落盘记录）；（4）100% 保持 `REQ-0220` 增强读合同（`readToken`、水位、`liveOperationIds`、`facets`、分页一致性）与 `legacy` 路径零回归。
- 本条出口：`SC-01`–`SC-07` 全部通过；100 万行审计夹具（2C/2Gi 容器）下 1–4 名管理员并发访问增强读真实路径（24h 视图）时，`/api/livez` P99 < 200ms 且无 OOM/进程重启。最低充分夹具档：功能/契约臂 `lean`（复用已有卷）、百万行并发压测臂 `scale`（复用既有 100 万行 `AAGC-04` 隔离卷，不无故重灌；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：改动审计写入路径或 SQLite 持久化 Schema；重写 `legacy`（非 `traceSchema=1`）列表与汇总 Worker（已由 `REQ-0296` 收口）；改造 `handleTraceTurnDetail`（`audit.ts:5746`，单轮次明细查询行数天然受限）；取消所有行数上限放开无界百万行全量内存物化；修改 `P1-62` 全局总并发上限。
- 上线关系：本条收口不表示可上线。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对 `v0.44.0` `15bfc3c3d`）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/admin/audit-inquiry-trace-read.ts:427-519, 1814, 2659` | 主线程内存态依赖包括：`captureFreshInputs()` / `verifyTokenContext()`（`isTraceReadOwnerAdapterReady`、`captureIngressLiveSnapshot`、`readLiveOperationIdsAt`、`store.maxEventSeq`、HMAC `encodeToken`/`decodeToken`），以及 `readAuditWriteHealth()`（L1814）与 `inferredRebuildStatus()`（L2659），均在亚毫秒级完成且产出完全可序列化。 |
| F-A2 | `webui/server/admin/audit-inquiry-trace-read.ts:680-683, 2311-2316, 2720-2765` | 增强读在 `database.transaction(() => ...)` 读快照内执行 `access_log` 查询（已通过 `buildCallsWhere` L1540–1597 下推 `ts`/`id`/`user_id`/`tool`/`turn_id`/`event_id`/`callSource`/`accessGrade`），并按结果集 `uniqueOps` 回查 `SecurityStore`（`security.db`：`firstSeqByOperations`、`listEventsByOperationsAt`、`projectionStatus`）。 |
| F-A3 | `webui/server/admin/audit-inquiry-trace-read.ts:1599-1654` | `traceWindowTooLarge()` 当前以 `LUCY_AUDIT_TRACE_MAX_ROWS`（默认 `20,000`）拦截超限窗口；未超限时全部读取与逐行计算仍在主线程同步执行。 |
| F-A4 | `webui/server/runtime/heavy-work-capacity.ts:13-56` | `P1-62` 协调器硬编码 `HEAVY_MAX_RUNNING_TOTAL = 2`、`HEAVY_MAX_RUNNING_PER_CLASS = 1`、`HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`、`HEAVY_WAIT_DEADLINE_MS = 5_000`，并提供 `ctx.signal` 与 `ctx.registerSettle` 确保资源关闭后才释放许可槽。 |
| F-A5 | `webui/server/admin/audit-summary-worker-client.ts` & `audit-summary-worker.mjs` | 仓库已有 `REQ-0296` 验证通过的只读 SQLite Worker 模式（`execArgv: []`、`readonly: true`、`busy_timeout`、超时 `worker.terminate()`）。 |

### B. 规模臂实测证据（Grade B — `REQ-0296` `AAGC-04` 2026-12-22）

- 100 万审计行夹具（2C/2Gi 容器）：
  - `traceSchema=1` 24h 视图（约 1.0–1.4 万行）单请求阻塞主线程 300–400ms；1–4 名管理员持续访问时 `/api/livez` P99 达 220–318ms（超过 200ms 线）。
  - 加 2 万行护栏前，3 天窗阻塞 1.1s、7 天窗阻塞 2.9s、30 天窗（约 20 万行）直接触发主进程 JS 堆 OOM 与重启预算耗尽。

---

## 2. 关键设计

### D1：主线程 / Worker 职责切分（含双只读 SQLite 与主线程内存快照）

- **主线程（亚毫秒级，零大表扫描）**：
  1. 鉴权、`traceSchemaMode` 校验、既有时间窗护栏（默认 24h / 上限 31 天）；
  2. 执行 `captureFreshInputs()` 或 `verifyTokenContext()`，同时捕获进程内只读内存快照：`auditWriteHealth = readAuditWriteHealth()`、`inferredRebuild = inferredRebuildStatus()`，并解析只读路径 `auditDbPath` 与 `securityDbPath`（若 `security.db` 存在）；
  3. 通过 `withHeavyWorkPermit({ class: "audit_trace_read", identity, deadlineMs: 3_000, signal: request.signal, run })` 获取许可并调度只读 Worker；
  4. 若为 `fresh` 请求且 Worker 成功返回 `watermark`，在主线程调用 `encodeToken(payload)` 签发 `readToken`。
- **只读 Worker（`audit-trace-read-worker.mjs`）**：
  1. 以 `{ readonly: true, fileMustExist: true, timeout: 4000 }` 打开 `audit.db`（设置 `busy_timeout = 4000`）；若 `securityDbPath` 非空，同样以 `{ readonly: true, fileMustExist: true, timeout: 4000 }` 打开 `security.db` 构建轻量只读 ledger reader（仅实现 `firstSeqByOperations`、`listEventsByOperationsAt`、`projectionStatus` 所需只读 SQL，不含写方法与迁移逻辑）；
  2. 在 `auditDb.transaction(() => ...)` 只读快照事务内执行 `maxCallId` / `maxInquiryNo` / `maxAuthFailureId` / `sopCursor` / `membershipGeneration` 读取、`traceWindowTooLarge` 校验（复用既有 `buildCallsWhere`）、`loadCallRows` 及纯计算核（`audit-inquiry-trace-query-core.ts`）完成 `calls` / `turns` / `facets` 投影、过滤与分页；
  3. 无论成功或失败均在 `finally` 中关闭 `auditDb` 与 `securityDb`，通过 `parentPort.postMessage` 返回结果。
- **安全红线**：`readToken` 的 HMAC 签名密钥与 `SecurityStore` 写句柄**严格留在主线程**，绝不传入 Worker；Worker 对 `audit.db` 与 `security.db` 均严格 `readonly: true`。

### D2：行数上限放宽、堆上限隔离与 2C/2Gi 内存预算

- 复用 `buildCallsWhere` 既有 SQL 预过滤，将默认 `LUCY_AUDIT_TRACE_MAX_ROWS` 从 `20,000` 调整为 `100,000`（环境变量可覆写；如 2C/2Gi 实测 100k 行在 256MB/8s 预算内触顶，按实测收敛至 `50,000` 并在实测报告中记录）。
- 单个 Worker 配置 `resourceLimits: { maxOldGenerationSizeMb: 256 }`（`LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB` 可配）。配合 `P1-62` 单类并发 `HEAVY_MAX_RUNNING_PER_CLASS = 1`，全实例同时最多运行 1 个增强读 Worker，峰值额外堆内存严格受控于 ≤ 256MB，**绝不导致 2C/2Gi 容器主进程 OOM 重启**。
- Worker 因超堆 OOM 或非零码异常退出时，路由统一返回 `503 AUDIT_TRACE_READ_OVERLOADED`（附 `Retry-After: 3`），主进程 PID、`uptime` 与 `/api/livez` 完全不受影响。

### D3：对齐 `P1-62` 并发许可、单用户三请求排队与 Worker 生命周期

- **对齐 `P1-62`（不改全局并发合同）**：在 `webui/server/runtime/heavy-work-capacity.ts` 的 `HeavyWorkClass` 与 `CLASS_ORDER` 中新增 `"audit_trace_read"`，沿用既有 `HEAVY_MAX_RUNNING_TOTAL = 2`、`HEAVY_MAX_RUNNING_PER_CLASS = 1`、`HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`：
  - 避免增强读占满 2 槽饿死 `audit_summary` / `audit_export` / `schema_discovery` / `diagnostic_bundle`；
  - 同一管理员打开 `/admin/audit` 并行发出 `calls` + `turns` + `facets` 三个请求时，1 个在跑、2 个入队等待（≤ `HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`，排队预算 `deadlineMs: 3_000`），按 24h 单请求 ~150–400ms 估算全部在 1.5s 内返回，不误触 `503 AUDIT_QUERY_BUSY`；
  - 超过等待队列或等待超 3,000ms 抛出 `WorkloadCapacityBusyError`，映射为 `503 AUDIT_QUERY_BUSY`（附 `Retry-After: 3`）。
- **Worker 生命周期与 `registerSettle`**：
  - 默认采用 **one-shot Worker**（每次请求新建并在收到消息/超时/断连后立即 `worker.terminate()`），彻底杜绝跨请求堆残留与跨测试 DB 路径污染；
  - 在 `withHeavyWorkPermit` 的 `run(ctx)` 中同时监听 `ctx.signal`（断连/超时即 `terminate()`）并调用 `ctx.registerSettle(settlePromise)`，确保 Worker 线程真正退出后才释放许可槽；
  - Worker 单次执行超时默认 8,000ms（`LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS` 可配），超时立即 `terminate()` 并返回 `503 AUDIT_TRACE_READ_TIMEOUT`（附 `Retry-After: 3`）。
  - 若 Plan T2 基准实测 `tsx/esm` 单次冷起 > 150ms 导致 1–4 管理员并发下 3s 排队紧张，允许切换为**容量为 1 的短空闲（30s TTL）预热 Worker**（每次 job 内短开短关 DB、异常/超时/OOM/测试复位即销毁重建），且仍受 `per-class = 1` 与 256MB 堆上限约束。

### D4：测试与 `:memory:` SQLite 边界

- 当且仅当传入 `:memory:` SQLite（仅限单测夹具）或显式测试注入钩子时，允许主线程直接调用 `audit-inquiry-trace-query-core.ts` 同步执行（因 `:memory:` 无法跨线程共享）；生产文件型 `audit.db` 强制走只读 Worker 路径，不提供无保护主线程静默回退。

---

## 核心流程（伪代码）

```text
// 主线程路由入口（handleTraceCallsList / handleTraceTurnsList / handleTraceFacets）
async function handleTraceRead(view, query, database, request):
  1. subject = resolveSubject(request)                 // 未鉴权 -> 401
     validateParamsAndWindow(view, query)              // 非法参数/超31天 -> 400
  2. if query.readToken != undefined:
       verified = await verifyTokenContext(view, query, subject.subjectId)
       if !verified.ok: return verified.result         // 400 / 403 / 409 / 503
     else:
       fresh = await captureFreshInputs()              // 亚毫秒内存+maxLedgerSeq快照
       if !fresh.ok: return fresh.result
  3. snapshots = {
       auditWriteHealth: readAuditWriteHealth(),       // 主线程内存快照
       inferredRebuild: inferredRebuildStatus(),       // 主线程内存快照
       auditDbPath: database.name,
       securityDbPath: resolveSecurityDbPathOrNull()   // 只传路径，不传写句柄与 HMAC 密钥
     }
  4. if snapshots.auditDbPath == ":memory:" && isTestMode():
       return runTraceQueryCoreInProcess(job)          // 仅单测 :memory: 夹具

  5. try:
       workerRes = await withHeavyWorkPermit({
         class: "audit_trace_read",                    // P1-62: total=2, per-class=1, waitPerId=4
         identity: subject.subjectId,
         deadlineMs: 3000,
         signal: request.signal,
         run: (ctx) => {
           const handle = spawnAuditTraceReadWorker(job, {
             timeoutMs: envOrDefault(8000),
             maxOldGenerationSizeMb: envOrDefault(256),
             signal: ctx.signal
           })
           ctx.registerSettle(handle.settled)          // Worker 真正 exit/terminate 后才释槽
           return handle.result
         }
       })
     catch WorkloadCapacityBusyError:
       return error503("AUDIT_QUERY_BUSY", retryAfter=3)
     catch AuditTraceReadTimeoutError:
       return error503("AUDIT_TRACE_READ_TIMEOUT", retryAfter=3)
     catch AuditTraceReadOverloadedError:              // Worker OOM / 非零退出
       return error503("AUDIT_TRACE_READ_OVERLOADED", retryAfter=3)

  6. if workerRes.errorResult != null:                 // 400 WINDOW_TOO_LARGE / 409 generation_changed 等
       return workerRes.errorResult
  7. if fresh:
       attachToken(workerRes.body, encodeToken(buildTokenPayload(workerRes.watermark, fresh)))  // HMAC 签发留在主线程
  8. return { status: 200, body: workerRes.body }

// 只读 Worker（audit-trace-read-worker.mjs）
function workerMain(job):
  auditDb = new Database(job.auditDbPath, { readonly: true, fileMustExist: true, timeout: 4000 })
  secDb = job.securityDbPath ? new Database(job.securityDbPath, { readonly: true, fileMustExist: true, timeout: 4000 }) : null
  try:
    auditDb.pragma("busy_timeout = 4000")
    if secDb: secDb.pragma("busy_timeout = 4000")
    result = auditDb.transaction(() => {               // 保留只读事务一致性快照
      watermark = resolveOrVerifyWatermark(auditDb, job)
      assertTraceWindowWithinCap(auditDb, job.filters, watermark, maxRows)
      return executeTraceViewCore(job.view, auditDb, readonlySecReader(secDb), job, watermark)
    })()
    parentPort.postMessage({ ok: true, result })
  catch err:
    parentPort.postMessage({ ok: false, error: serializeWorkerError(err) })
  finally:
    secDb?.close()
    auditDb.close()
```

---

## 3. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 合同零回归 | 既有 `audit-inquiry-trace-contract.test.ts` 与 `audit-inquiry-trace-watermark.test.ts` 全量通过（calls/turns/facets、readToken 续页、水位失效 409、主题不匹配 403、`security.db` 权威投递回查与 `projectionStatus` 行为完全一致）。 |
| SC-02 | 主线程解耦与探针保活 | 100 万审计行夹具（2C/2Gi 容器）下，1–4 名管理员持续并发访问增强读 24h 视图（calls + turns + facets），`/api/livez` 持续返回 `200 OK` 且 **P99 < 200ms**，单管理员首屏三请求并发加载不误报 `503 AUDIT_QUERY_BUSY`。 |
| SC-03 | 行数上限放宽 | 默认上限提升至 `100,000` 行（或 2C/2Gi 实测收敛值 ≥ `50,000`），中等密度窗口（如 50,000 行）可在 Worker 中正常返回 `200`；超过上限仍返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`（带 `detail: { rows, maxRows }`）。 |
| SC-04 | 堆隔离防主进程 OOM | 强制压低 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB` 触发 Worker OOM 时，仅该请求返回 `503 AUDIT_TRACE_READ_OVERLOADED`（带 `Retry-After`），主进程存活（PID 不变、`uptime` 连续、`/api/livez` 持续 200）。 |
| SC-05 | 并发限流与超时清理 | 并发请求超过 `P1-62` 许可/等待预算时快速返回 `503 AUDIT_QUERY_BUSY` + `Retry-After`；Worker 超时（8s）返回 `503 AUDIT_TRACE_READ_TIMEOUT`；超时或客户端断连时立即终止 Worker 且 `registerSettle` 确保退出后才释放槽位，无残留句柄/内存泄漏。 |
| SC-06 | 安全边界 | Worker 仅以 `readonly: true` 打开 `audit.db` 与 `security.db`，不持有 HMAC 签名密钥，不具备写入权限。 |
| SC-07 | 兼容性 | 不改前端正常态渲染协议；`legacy` 路径（未传 `traceSchema=1`）与 `handleTraceTurnDetail` 行为零变化。 |

---

## 4. 风险与权衡

| 风险 | 缓解措施 |
| --- | --- |
| 每次请求冷起 `tsx/esm` Worker 带来 ~100–250ms 启动开销 | T2 实测冷起耗时；若 ≤ 150ms 维持最简 one-shot Worker；若 > 150ms 则启用容量为 1 的短空闲（30s）预热 Worker，单任务内短开短关 DB，异常/超时/OOM 立即销毁重建。 |
| `audit-inquiry-trace-read.ts` 与主线程模块耦合较深 | Wave 1 先抽离无主线程副作用的 `audit-inquiry-trace-query-core.ts` 与轻量只读 `security.db` reader，避免把 Fastify / `SecurityStore` 写句柄拉进 Worker。 |
| Worker 读取期间与主线程 SQLite 写入锁竞争 | 强制 WAL 模式 + `readonly: true` + `busy_timeout = 4000`，读不阻塞写；保留 `auditDb.transaction()` 只读快照防止分页水位漂移。 |
| 2C/2Gi 容器下 100k 行物化触顶 256MB 堆上限 | 因 `per-class = 1` 全实例最多 1 个活跃 Worker，峰值额外堆 ≤ 256MB；若 T4 实测 100k 行易触顶，收敛默认上限至 50,000 并在报告如实登记。 |

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 管理员并发查看百万行规模的 `/admin/audit` 24h 增强读视图时，主线程事件循环被阻塞 300–400ms，`/api/livez` P99 升至 220–318ms，存在连带探针超时与 MCP 入口抖动风险 | 增强读查询与逐行计算移出主线程且受 `P1-62` 单类并发与 256MB 堆上限隔离，问数面不再被管理端审计查询拖慢或 OOM 误伤 | `P1·问数面 ↑／P1·报告面 ＝` | `SC-02`、`SC-04`、`SC-05`；未触碰 Live Report 渲染路径 | — |
| P2 治理方 | 20,000 行硬上限导致 3 天/7 天中等密度审计窗口频繁被拒（400） | 默认上限放宽至 100,000 行（或实测保守值 ≥ 50,000），可流畅查看更大时间窗调用与问询链路，且 `readToken` 续页与 facets 合同零变化 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-01`、`SC-03`、`SC-07`；未触碰语义建模路径 | 超过安全上限时提示缩小时间窗或增加 Agent/工具筛选 |
| P3 运维方 | 极端窗口审计查询可能引发主进程 JS 堆溢出重启，排障时需担心管理端操作拖垮探针 | Worker 256MB 堆隔离 + 8s 超时强杀 + `P1-62` 并发护栏保证主进程与 `/api/livez` 存活，异常返回明确 503 错误码与 `Retry-After` | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-02`、`SC-04`、`SC-05`、`SC-06`；不改 SQLite Schema 与部署形态 | — |
| P4 管理层 | 不直接调用底层审计增强读接口，但受平台整体稳定性影响 | 平台稳定性提升，管理层概览与指标口径不变 | `＝` | 未触碰管理层概览与报告口径 | — |

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「调用审计」「问询」「时间窗」「事件循环」「探针」等既有术语；`AUDIT_QUERY_BUSY`、`AUDIT_TRACE_READ_TIMEOUT`、`AUDIT_TRACE_READ_OVERLOADED`、`AUDIT_TRACE_WINDOW_TOO_LARGE` 为接口机器错误码，用户提示使用规范中文文案）。

---

## 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.0` | `2026-12-22` | 完成 S2 独立终审闭环（[终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md)）并获委托人批准定稿与 S3 开发授权：补齐形态门禁（元数据阶段/状态、交互合同豁免、闭口层级上线关系与 `lean`/`scale` 夹具档复用策略、标准伪代码小节、4 画像表、Terminology Compliance、索引登记）；补齐 `security.db` 只读回查与主线程健康快照传参；对齐 `P1-62` `heavy-work-capacity.ts`（`per-class=1`、`waitPerId=4` 兼顾单用户三请求并发加载与防饿死、`ctx.signal`/`ctx.registerSettle`）；统一 Worker 生命周期与 2C/2Gi 堆预算；显式保留 `auditDb.transaction()` 只读快照与 `:memory:` 测试边界。阶段推进至 `S3`。 |
| `v1.0`（S5 收口） | `2026-12-23` | 完成 T1–T4 实施、60/60 单测回归与隔离 Docker `scale`（2C/2Gi、复用 100 万行卷）UAT；实测 95k 行窗口在 256MB Worker 堆下 OOM 后按 D2 将默认上限收敛至 `50,000`，50k 级窗口 200（446ms），1/2/4 管理员并发 livez P99 3/11/17ms、无重启；测试台 PASS，推进至 `S5`。 |
| `v0.1-draft` | `2026-12-22` | S1 初始草案。 |
