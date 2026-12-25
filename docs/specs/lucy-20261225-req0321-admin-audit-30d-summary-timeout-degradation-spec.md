# 管理端审计 30d 汇总（`includeSummary=1`）超时降级、主线程回退与缓存穿透治理 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | Spec |
| 版本 | v1.1 |
| 日期 | 2026-12-26 |
| 阶段 | S4.2 |
| 状态 | S4.2｜UAT FAIL 返工（v1.1，已完成 T1–T3 实现、CR 与 53/53 单测通过；2026-12-26 隔离 Docker `scale` UAT 首轮 FAIL：功能/索引/诚实降级/恢复通过，绝对时延门禁受本机 OrbStack 10–30× 降速阻塞，AST-06 降级分页受既有 `Audit.tsx` 缺 `readToken` 缺口阻塞，待原生速率 2C/2Gi 复验与分页口径收口后推进 S5） |
| 关联需求 | [REQ-0321](../backlog/entries/REQ-0321-admin-audit-30d-summary-timeout-degradation.md)，P1（待排期；不入既有核心分母） |
| 台账号 | REQ-0321 |
| 目标版本 | 待排期（不入既有核心分母） |
| 架构对齐 | 治理面 §4 · 治理面 §5 · 治理面 §6 |
| 关联 | [Plan](../plans/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-plan.md) · [独立终审](../reviews/2026-12-25-req0321-s2-independent-review.md) · [需求正文](../backlog/entries/REQ-0321-admin-audit-30d-summary-timeout-degradation.md) · [UAT 套件](../qa/uat/suites/req0321-audit-30d-summary-timeout/suite.md) · [REQ-0296 Spec](lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) · [REQ-0301 Spec](lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 100 万行全历史／20 万行 30 天窗的 `scale` 规模下，管理端 `GET /api/admin/audit?includeSummary=1` 在 24h／7d／30d 窗口内单趟快速完成汇总；即便触发极端超时或 Worker 故障，也绝不回退主线程同步扫描 `access_log`，不拖慢 `/api/livez`，不因缓存穿透与并发重复扫描引发 `503 AUDIT_QUERY_BUSY` 级联。
- 本条出口：SC-01 至 SC-10 的单元测试、真实 `better-sqlite3` 执行计划核验、隔离 Docker `scale` 规模下 `24h,7d,30d` 单请求与 4 并发压测（含 `/api/livez` P99、超时负控与前台 `/admin/audit` 实测）。
- 不在本条出口：全产品三版本混合负载长测、历史审计归档分库或物化汇总表体系重构、发布出包与客户部署验证由对应版本范围单负责。
- 上线关系：本条收口不表示可上线。

## 背景与实测基线

2026-12-25 在 `REQ-0317` 套件 `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE`（`UGCG-03`）100 万行 `scale` 基线隔离栈上实测发现 Product Finding `F-01`（基线镜像 `project-lucy:demo`，`lucyVersion=0.44.2`，`gitSha=88eb21271ca43aae44e07915f5e1ec0d1b33484e`，`gitDirty=false`；`check-uat-scale-baseline.mjs` 退出码 `0`：`access_log` 全量 `1,001,238` 行、30 天窗 `200,525`–`200,535` 行、活跃 Agent `499`、WAL 经 `wal_checkpoint(TRUNCATE)` 截断至 `109 KB`）：

- **空载 30d 单请求必超时且零缓存**：`GET /api/admin/audit?limit=50&includeSummary=1`（30d）单次耗时 `7,175ms`（超过 `5,000ms` Worker 超时上限），返回 `summaryDegraded: true` 且不写缓存；紧邻相同二次请求仍耗时 `7,455ms`。
- **同库 24h／7d 对照正常**：`24h` 冷读 `1,219ms` → 命中缓存 `73ms`；`7d` 冷读 `3,436ms` → 命中缓存 `102ms`。仅测 `24h,7d`（2 并发、45s、3 次双缓冲 Epoch 轮换）时，`1,316 / 1,316` 全部 HTTP 200（`0 × 503`），`warmup.failureCount = 0`，`/api/livez` P99 `110ms < 200ms`。
- **30d 并发级联放大**：纳入 `30d`（`24h,7d,30d`、4 并发、60s）后出现 `9 / 765` 次 HTTP `503 AUDIT_QUERY_BUSY`（`1.18%`）、`3` 次 Epoch 预热失败，`/api/livez` P99 退化至 `1,454ms`（期间 `processRunId` 恒定、`uncleanExitCount = 0`）。

对照现网源码定位三条叠加根因：

1. **超时后主线程同步回退 `countSql`（主阻塞源）**：`webui/server/admin/audit.ts:5055-5067` 在 Worker 超时或异常捕获后仅置 `summaryDegraded = true` 而保持 `total = null`，紧接着 `if (total === null)` 在主事件循环同步执行全窗 `SELECT COUNT(*) AS cnt FROM access_log ${where}`，额外阻塞事件循环约 `2.1s`，直接导致 `/api/livez` P99 飙升至 `1,454ms`。
2. **缺少 `ts` 前导覆盖索引且单请求串行扫描三遍**：`webui/server/admin/audit.ts:830-844` 现有索引（含 `idx_al_ts(ts)` 与 `idx_al_agent_window_cover(user_id, ts, ...)`）均不以 `ts` 为前导列覆盖汇总所需字段；同时 `audit.ts:5006-5024` 与 `audit-summary-worker.mjs` 对同一时间窗串行执行 `sumSql`、`groupBySql`、`countSql` 三次全窗回表扫描（约 `3 × 200,530` 次随机回表）。
3. **每次未命中冷启 Worker + 缓存穿透与并发惊群**：`webui/server/admin/audit-summary-worker-client.ts` 每次缓存未命中均 `new Worker(...)` 并在 `audit-summary-worker.mjs` 内调用 `tsx/esm/api` `register()` 与重新打开只读连接；`audit.ts:488-521,4989` 以原始毫秒字符串 `${since}|${until}|${filterHash}` 为键（无开放 `until` 时间分桶、无在途单飞合并、无超时短冷却），并发 30d 请求反复冲击 `heavy-work-capacity.ts` 中 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 槽位，触发 `503 AUDIT_QUERY_BUSY`。

## 架构对齐与需求边界

依据[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1，本 Spec 对齐[治理面统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)（v1.1）§4–§6 的准入隔离、容量许可（`heavy-work-capacity.ts`）与反乘法读路径约束。未变更 MCP 工具注册与协议面（MCP 总纲 v0.10-draft），未放宽或绕过管理端鉴权、策略版本校验与审计统计口径（权限总纲 v1.0），不引入跨用户或跨策略代的授权缓存。

| 关联需求 | 边界划分 |
|---|---|
| `REQ-0296`（S5） | 确立管理端审计默认 24h、上限 31 天、`includeSummary=1` 走 Worker + 5s 超时降级与 `503 AUDIT_QUERY_BUSY` 护栏。本 Spec 保留全部既有护栏语义与响应结构，仅消除 30d 实测超时、主线程回退与缓存穿透缺陷。 |
| `REQ-0301`（S5） | 治理 `traceSchema=1` 增强读主线程开销；与本 Spec 治理的非增强读 `includeSummary=1` 汇总路径互补，不重叠改动 `traceSchema=1` 逻辑。 |
| `REQ-0310`（S3） | 治理全链路周期问询与管理端并发下的服务连续性；本 Spec 专项闭环 30d 审计汇总对 `/api/livez` 与重负载槽位的拖累。 |
| `REQ-0314`／`REQ-0317` | `REQ-0317`（`UGCG-03`）是发现本缺陷的 UAT 门禁套件，不得通过缩小窗口、放宽 P99 门槛或跳过 30d 掩盖问题；本 Spec 收口后可反哺 `UGCG-03` 全窗 `24h,7d,30d` 复验。 |

## D1 切断超时主线程回退与诚实降级合同

1. **禁止超时后主线程同步回退**：在 `GET /api/admin/audit` 处理 `includeSummary === "1"` 时，一旦 Worker 超时（`AuditSummaryTimeoutError`）或发生未预期执行错误，必须置 `summaryDegraded = true`、`summary = null`，并**严格跳过** `if (total === null)` 的主线程同步 `database.prepare(countSql).get(params)` 回退逻辑。
2. **诚实降级响应字段**：当 `includeSummary === "1"` 降级时，HTTP 状态码维持 `200`（不冒充 `500`），返回体保持 `entries`（由轻量 `ORDER BY ts DESC LIMIT/OFFSET` 获取）、`effectiveWindow`、`projection`、`summary: null`、`summaryDegraded: true`，且返回 `total: null` 与 `totalDegraded: true`（严禁伪造 `total: 0` 或 `entries.length` 冒充真实全窗总数）。正常完成或命中成功缓存时返回精确数字 `total` 且 `summaryDegraded: false`、`totalDegraded: false`。
3. **保留既有容量与错误语义**：`WorkloadCapacityBusyError` 继续按原合同返回 HTTP `503`、`code: "AUDIT_QUERY_BUSY"`、`Retry-After: 3`、`Cache-Control: private, no-store`，不扩大 `HEAVY_MAX_RUNNING_TOTAL`（`2`）或 `HEAVY_MAX_RUNNING_PER_CLASS`（`1`），不调宽 `5000ms` 超时阈值掩盖慢查询。
4. **前端兼容保证**：现网 `webui/src/pages/admin/Audit.tsx:2548-2655,2878` 已实行「列表先行（`callsQuery` 不带 `includeSummary=1`）＋汇总异步跟随（`callsSummaryQuery` 带 `includeSummary=1`）」并在 `summaryDegraded=true` 时展示 `audit-summary-degraded-notice`；列表分页读取 `callsQuery.data?.total ?? 0`。需在 `webui/src/lib/types.ts` 中将 `AuditResponse.total` 放宽为 `number | null`、`summary` 放宽为允许 `null` 并补充可选 `totalDegraded?: boolean`（`Audit.tsx:91` 的本地类型别名 `TraceCallsData = AuditResponse & ...` 与 `ObjectDetailDrawer.tsx:523` 自动兼容），无需变更前端 DOM 结构或交互文案。

## D2 覆盖索引与单趟聚合 SQL

1. **`ts` 前导覆盖索引（启动预热构建）**：在 `webui/server/admin/audit.ts` 的 `getAuditDb()` 现有索引初始化阶段（参照 P1-58 D7 约定，由既有启动预热在 HTTP 监听前幂等执行，禁止在首个 UI 请求时阻塞建索引），新增以 `ts` 为前导列的汇总覆盖索引 `idx_al_ts_summary_cover`：
   - 索引列覆盖 `ts`、`tool`、`outcome`、`primary_status` 及 `tables` 非空判定（优先采用表达式列 `(tables IS NOT NULL)` 以避免将长文本 `tables` 字符串写入 B-Tree 导致索引膨胀；若 `better-sqlite3` 内置 SQLite 版本在 `EXPLAIN QUERY PLAN` 中无法对 `CASE WHEN ... AND (tables IS NOT NULL)` 命中覆盖索引，则回退为显式列 `(ts, tool, outcome, primary_status, tables)`，并以自动化单测强制断言 `EXPLAIN QUERY PLAN` 包含 `COVERING INDEX` 且无 `SCAN access_log`）。
   - 该索引同时覆盖 `protocolConditionSql()` 与 `accessGradeSql()`（二者在 `webui/server/proxy/usage-classification.ts` 中均仅依赖 `tool` 列），因此非增强读 `includeSummary=0` 的 `countSql` 亦一并受益。
2. **三合一单趟聚合 SQL（消除三遍扫描）**：
   - 利用 `buildAccessLogFilter` 的结构不变量（`conditions` 恒为 `baseConditions` 叠加仅依赖 `tool` 列的协议与访问等级过滤项 `extraListConditions`），将原 `sumSql`、`groupBySql`、`countSql` 合并为单条 `SELECT` 语句，仅对 `access_log ${baseWhere}` 做**一次**扫描，按 `(primary_status, outcome)` 分组返回约 10–30 行汇总元组：
     - `primary_status`、`outcome`、`COUNT(*) AS group_cnt`
     - `SUM(CASE WHEN ${PROTOCOL_CONDITION} THEN 1 ELSE 0 END) AS protocol_calls`
     - `SUM(CASE WHEN NOT ${PROTOCOL_CONDITION} THEN 1 ELSE 0 END) AS business_calls`
     - `SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_calls`
     - `SUM(CASE WHEN NOT ${PROTOCOL_CONDITION} AND (tables IS NOT NULL) THEN 1 ELSE 0 END) AS data_bearing_calls`
     - `SUM(CASE WHEN ${listExtraPredicateSql} THEN 1 ELSE 0 END) AS list_total_cnt`（当 `extraListConditions` 为空时 `listExtraPredicateSql` 为 `1`）
   - Worker 返回分组行后，在内存中做 $O(\text{分组数})$ 累加即可得到与原三条 SQL 完全等价的 `summaryRow`、`primaryStatusGroups` 与 `total`，不改变 `countPrimaryStatusesFromAggregates` 口径与 `primaryStatusClosed` 闭合断言。**0 行空窗边界**：当 `GROUP BY` 返回空数组时，累加器默认产出全 `0` 统计、`primaryStatusGroups = []`、`total = 0`、`primaryStatusClosed = true`，与旧三查询路径严格等价。
3. **复杂筛选兜底与语义等价**：当请求携带 `idx_al_ts_summary_cover` 未覆盖的罕见筛选列（如 `tableSearch`、`clientIp`、`deviceName`、`key`、`turnId`）时，单趟 SQL 仍保持正确执行并省去三遍回表中的两遍；无论是否命中覆盖索引，返回结果与旧三查询路径逐字段严格等价。

## D3 常驻只读 Worker、窗口分桶、单飞合并与短冷却

1. **常驻只读 Worker（消除冷启动开销）**：
   - 替换 `audit-summary-worker-client.ts` 每次缓存未命中即 `new Worker(...)` 的一次性模式，改为模块级懒初始化的**单实例常驻只读 Worker**（与 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 严格匹配）。
   - `audit-summary-worker.mjs` 保持纯 ESM JavaScript，**移除** `tsx/esm/api` 运行时注册开销，按 `dbPath` 复用单个只读 `better-sqlite3` 连接（`readonly: true`，`busy_timeout = busyTimeoutMs ?? 4000`；若 `dbPath` 变化则关闭旧连接后重开）。
   - **超时回收、串行互斥与故障隔离**：单个任务超过 `timeoutMs`（默认 `5000ms`，由 `LUCY_AUDIT_SUMMARY_TIMEOUT_MS` 控制）时，立即脱离当前 Worker 句柄、调用 `worker.terminate()` 并向调用方抛出 `AuditSummaryTimeoutError`，后续请求按需重建新 Worker；客户端内部必须维护单任务串行互斥（避免直接单测或并发调用导致任务 A 超时误杀同 Worker 上在途任务 B）。同时须通过 `withHeavyWorkPermit` 的 `ctx.registerSettle(...)`（或等价终止落停跟踪）诚实反映终止完成时机——注意 Node.js `worker.terminate()` 不能在 `better-sqlite3` 同步 C++ `sqlite3_step` 中途立即中断底层扫描，故须依赖 D2 覆盖索引＋单趟 SQL 将查询压至亚秒级，并结合 D3.4 短冷却防止僵尸扫描叠加。Worker 发生 `error` 或意外 `exit` 时立即收束当前在途任务并拒绝，绝不挂死 Promise 或拖垮主进程。
   - **优雅关闭钩子**：导出 `closeAuditSummaryWorker()`，挂入服务退出／重载排空流程（`webui/server/index.ts` `onClose`），并对常驻 Worker 合理管理生命周期（含测试清理），确保无遗留工作线程阻塞进程退出。
2. **窗口分桶（消除毫秒漂移穿透，严禁丢弃最近 0–10 秒日志）**：
   - 默认桶宽 `LUCY_AUDIT_SUMMARY_CACHE_BUCKET_MS = 10_000`（10 秒，上限不超过 `LUCY_AUDIT_SUMMARY_CACHE_TTL_MS`）。
   - **开放右边界必须向上对齐（ceil）**：当调用方未显式传入 `until`（即开放右边界 `now`）时，将汇总窗口的 `until` 按 `BUCKET_MS` **向上对齐**（`Math.ceil(ms / BUCKET_MS) * BUCKET_MS`；若显式传入了接近 31 天上限的 `since`，则夹紧至 `min(ceiledUntil, since + 31d)`），确保刚写入的最近 0–10 秒日志 100% 纳入汇总且与同响应 `entries` 一致；若 `since` 由服务端默认补全，则同步对齐为 `bucketedUntil - 24h`。
   - **滚动近实时大窗的显式毫秒兼容**：若调用方显式传入了 `since` 与 `until`（如压测/监控脚本每请求传 `new Date().toISOString()`），当 `|until - now| <= BUCKET_MS` 且窗口跨度 `>= 1h`（滚动近实时窗口）时，缓存键与汇总查询右边界按同一 `BUCKET_MS` 向上对齐、`since` 按 `roundedSpan = round(spanMs / BUCKET_MS) * BUCKET_MS` 归一，以消除调用方两次 `Date.now()` 的 1–2ms 偏移；历史固定窗口（`|until - now| > BUCKET_MS`）或短窗（`< 1h`）保持精确原值不改写。
   - 缓存条目上限维持 64 条 FIFO 淘汰，成功缓存 TTL 维持默认 `30_000ms`（`LUCY_AUDIT_SUMMARY_CACHE_TTL_MS`）。
3. **同键在途单飞合并（消除并发惊群）**：
   - 引入 `inFlightSummaries: Map<string, InFlightEntry>`，按规范 `cacheKey` 合并并发到达的相同汇总请求。
   - 首个请求（leader）创建共享 `AbortController`，将其 `signal` 传入 `withHeavyWorkPermit({ class: "audit_summary", ..., signal: sharedController.signal })` 并派发至 Worker；后续同键请求（follower）直接复用 leader 的在途 Promise，不再重复抢占 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 许可或排队。
   - 每个调用方独立监听自身的 `request.signal`：单个 follower 断连仅解除自身等待（拒绝该调用方，路由层识别 `request.signal.aborted`／`HEAVY_WORK_ABORTED` 不误写降级冷却）、不中断共享任务；仅当全部等待者均取消时才触发 `sharedController.abort()` 向上游传播取消信号。
   - **权限隔离声明**：管理端审计路由受统一管理员鉴权保护，且汇总数据不依赖调用者个人私有行域差异；若未来引入按管理员范围裁决的审计视图，必须将有效范围指纹并入 `filterHash`。
4. **超时短冷却（防降级雪崩）**：
   - 当某一 `cacheKey` 发生 `AuditSummaryTimeoutError` 时，在 `auditSummaryCache` 中写入短生命周期降级标记（默认 `LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS = 10_000`，严禁大于成功 TTL，受同一 64 条上限约束）。
   - 冷却窗内同一 `cacheKey` 的后续请求在进入 `withHeavyWorkPermit` 前即快速返回诚实降级结果（`summaryDegraded: true`、`summary: null`、`total: null`、`totalDegraded: true`，耗时 `< 50ms`），不继续打满重负载许可池。冷却到期后自动恢复真实尝试。

## 核心流程（伪代码）

```text
onAuditGetRequest(request, reply):
  validateWindowAndAuth(request)                      // 保留既有 31d 上限与管理员鉴权
  rows = queryPagedListOnMainThread(where, limit, offset) // 走 idx_al_ts 倒序取 50 行

  if request.includeSummary !== "1" or effectiveWindow == null:
    total = runCountOnMainThread(where)               // 受益于 idx_al_ts_summary_cover
    return okResponse(rows, total, summary=null, summaryDegraded=false, totalDegraded=false)

  summaryWindow = bucketSummaryWindow(effectiveWindow, rawSince, rawUntil, BUCKET_MS) // 开放右边界与滚动近实时大窗向上对齐（ceil）
  cacheKey = buildCanonicalCacheKey(summaryWindow, filterHash)
  cached = lookupSummaryCache(cacheKey)               // 区分 fresh / degraded / miss

  if cached.kind == "fresh":
    return okResponse(rows, cached.total, cached.summary, summaryDegraded=false, totalDegraded=false)
  if cached.kind == "degraded":
    return okResponse(rows, total=null, summary=null, summaryDegraded=true, totalDegraded=true)

  try:
    result = await coalesceInFlight(cacheKey, request.signal, (sharedSignal) =>
      withHeavyWorkPermit(class="audit_summary", identity=actor.actorId, deadlineMs=5000, signal=sharedSignal, (ctx) =>
        runSinglePassSummaryInPersistentWorker(dbPath, singlePassSql, summaryParams, timeoutMs, ctx)
      )
    )
    storeFreshCache(cacheKey, result, TTL_MS)
    return okResponse(rows, result.total, result.summary, summaryDegraded=false, totalDegraded=false)
  catch err:
    if request.signal?.aborted or err.code == "HEAVY_WORK_ABORTED":
      return                                          // 调用方已断连，不写降级冷却
    if err is WorkloadCapacityBusyError:
      return http503(code="AUDIT_QUERY_BUSY", retryAfter=3)
    if err is AuditSummaryTimeoutError:
      storeDegradedCooldown(cacheKey, DEGRADED_TTL_MS)
    // 严格禁止回退主线程执行 countSql
    return okResponse(rows, total=null, summary=null, summaryDegraded=true, totalDegraded=true)

runSinglePassSummaryInPersistentWorker(dbPath, sql, params, timeoutMs, ctx):
  worker = ensurePersistentReadonlyWorker()           // 纯 ESM，无 tsx 注册，复用 readonly 连接
  task = dispatchWithTaskId(worker, { dbPath, sql, params, busyTimeoutMs: 4000 })
  if timerExpires(timeoutMs):
    terminateAndResetWorker(worker, ctx.registerSettle) // 脱离句柄并终止回收
    throw AuditSummaryTimeoutError()
  return aggregateGroupedRowsInMemory(await task)     // O(分组数) 合成 summaryRow + primaryStatus + total
```

## 验收标准

| 编号 | 必须成立的结果 | 验证方式 |
|---|---|---|
| SC-01 | `getAuditDb()` 启动预热幂等创建 `idx_al_ts_summary_cover`，且 `EXPLAIN QUERY PLAN` 对默认 30d 单趟汇总 SQL 与 `includeSummary=0` `countSql` 均命中 `COVERING INDEX`（无全表回表 `SCAN access_log`） | 单元测试（真实 `better-sqlite3` + `EXPLAIN QUERY PLAN` 断言） |
| SC-02 | 单趟聚合 SQL 产出的 `protocolCalls`、`businessCalls`、`deniedCalls`、`dataBearingCalls`、`primaryStatus`、`primaryStatusClosed`、`legacyOutcome` 与 `total`，在无筛选、空窗（0 行）、含 `includeProtocol`、含 `accessGrade`、含 `user`/`tool`/`outcome`/`primaryStatus` 筛选组合下，与原三查询路径逐字段 100% 一致 | 单元测试（同库双实现对照，覆盖 `NULL` `primary_status`、`tables` 与 0 行空窗） |
| SC-03 | `scale` 规模（`access_log` ≥100 万行、30d 窗 ≥20 万行、`check-uat-scale-baseline.mjs` 退出码 0）空载下，30d `includeSummary=1` 首次冷读在 `5,000ms` 内返回完整汇总（目标 `≤ 800ms`，硬门禁 `≤ 1,500ms`，`summaryDegraded: false`、`summary !== null`、`total` 精确），紧邻二次请求命中缓存（`≤ 150ms`） | 隔离 Docker `scale` UAT 实测 |
| SC-04 | 人为注入超时负控（如 `LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1` 或慢查询夹具）触发 `AuditSummaryTimeoutError` 时：不执行主线程 `countSql` 回退，返回 HTTP `200`、`summaryDegraded: true`、`summary: null`、`total: null`、`totalDegraded: true`，且超时触发的 Worker 被脱离并终止回收，后续正常请求自动重建 Worker 并成功 | 单元测试 + 隔离 Docker 负控实测 |
| SC-05 | 开放右边界（未传 `until`）与滚动近实时大窗（`|until - now| <= BUCKET_MS` 且跨度 `>= 1h`）均向上对齐（ceil），刚写入 0–10 秒内的日志 100% 计入汇总；同桶 4 并发冷读仅触发 1 次 Worker 查询（单飞合并），且单个 follower 断连不中断其余调用方、不误写冷却 | 单元测试（写后即读、计数断言与 `AbortController` 断连验证） |
| SC-06 | 触发超时后，短冷却窗（默认 10s）内重复同键请求 `< 50ms` 快速返回诚实降级态、不再占满重负载许可池；冷却到期后恢复真实查询并成功 | 单元测试 + 隔离 Docker 负控实测 |
| SC-07 | 隔离 Docker `scale` 规模下运行 `UAT_WINDOWS=24h,7d,30d`、4 并发、60s 混合压力（对标 `UGCG-03` 复现负载）：HTTP `503 AUDIT_QUERY_BUSY` 为 `0`、`warmup.failureCount = 0`、`/api/livez` P99 `< 200ms`、`processRunId` 恒定、`uncleanExitCount = 0` | 隔离 Docker `scale` UAT 实测（含独立 `/api/livez` 探针） |
| SC-08 | 不同筛选条件并发冲击重负载许可池超过 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 与等待上限时，仍按原合同返回 HTTP `503 AUDIT_QUERY_BUSY` 与 `Retry-After: 3`，不静默丢弃或绕过容量护栏 | 单元测试 / 并发负控 |
| SC-09 | `closeAuditSummaryWorker()` 在服务优雅退出与热重载排空时正确回收常驻 Worker，不产生未决句柄或延迟退出 | 单元测试 + 进程退出核验 |
| SC-10 | 真实桌面焦点浏览器访问 `/admin/audit`（24h／7d／30d 切换与超时降级负控）：正常态 30d 汇总卡片完整渲染无降级横幅，降级负控态展示 `audit-summary-degraded-notice` 且明细列表与分页可用，前台耗时与 API 耗时分列记录 | 真实浏览器实测（独立管理员账号） |

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 管理端多人查看 30d 审计时拖慢主事件循环，连带影响同实例健康探针与问数响应抖动 | 30d 汇总不再阻塞主线程，`/api/livez` P99 稳定 `< 200ms`，问数链路免受管理端重读拖累 | ↑ | SC-04、SC-07 | — |
| P2 治理方 | 查看 30d 调用审计时几乎必现超时降级且汇总卡片缺失，翻窗重试易遇 `503 AUDIT_QUERY_BUSY` | 30d 汇总快速返回精确统计且可命中缓存；极端超时仍诚实提示降级且不丢失明细列表，权限与口径完全保持 | P2·权限授权面 ＝／P2·语义口径面 ↑ | SC-02、SC-03、SC-04、SC-10 | — |
| P3 运维方 | 30d 审计压测触发 `/api/livez` P99 飙升至 `1,454ms` 与 Epoch 预热失败，易误判实例失活 | 主线程回退彻底切断，Worker 常驻且超时即回收，全窗压测零 503 与零预热失败 | P3·运行观察面 ↑／P3·交付运维面 ↑ | SC-01、SC-04、SC-07、SC-09 | — |
| P4 管理层 | 30d 周期统计口径虽未变，但审计页汇总不可用导致复核不便 | 统计口径 100% 保持一致，30d 汇总稳定可读 | ＝ | SC-02、SC-03 | — |

## 交互合同豁免

- 原因：服务端修复，不改变用户可见 WebUI 表面，仅治理 `GET /api/admin/audit?includeSummary=1` 性能、主线程回退与缓存穿透。
- 不改变：导航、页面结构、交互和术语（现网 `/admin/audit` 已实现 `callsQuery` 列表先行与 `audit-summary-degraded-notice` 降级提示）；原有页面仍按 SC-10 在真实前台浏览器验证。

## 夹具档位与验证分层

- **必选夹具档位**：`scale`（全局 UAT 水位：`access_log` 全历史 ≥100 万行、30d 窗 ≥20 万行、500 Agent，`scripts/uat/check-uat-scale-baseline.mjs` 退出码 0）。禁止降级至 `lean` 冒充性能收口，亦禁止无故抬档至 `target-10k`。
- **卷复用规则**：严格遵循 [scale-baseline.md](../qa/uat/scale-baseline.md) §0，默认复用本机已初始化的 Docker／OrbStack `scale` named volume，开跑前先执行只读水位检查（区分数据水位与容器资源限额 `2C/2Gi`）。
- **Day-0 与长稳分层**：
  - **Day-0 快验**：本地单元测试（覆盖索引 `EXPLAIN QUERY PLAN`、单趟 SQL 等价性、Worker 回收、单飞合并与超时短冷却）＋ 隔离 Docker `scale` 规模 `24h,7d,30d` 单请求与 4 并发 60s 压测（SC-01 至 SC-10）。
  - **长稳验证**：由版本范围单在三版本混合负载长测中持续观测 30d 审计并发与 `/api/livez` P99，不在本条单需求闭口出口。

## Terminology Compliance

This feature follows `docs/governance/terminology.md` and `docs/specs/` existing audit summary, access grade, and heavy-work capacity terminology (`access_log`, `primary_status`, `summaryDegraded`, `AUDIT_QUERY_BUSY`).
New terms: none
