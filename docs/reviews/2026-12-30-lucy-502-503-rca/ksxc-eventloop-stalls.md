**审计范围与结论**  
本次只读审计了 `webui/server/` 稳态 MCP 主链路、事件循环卡顿采集、审计/留存/轨迹、衍生维护器、目录与策略路径，以及 v0.45.0（`21e5b9b0`）与当前 HEAD（`a3c9aae99`）的差异。除 `mcp-proxy.ts`、`admission.ts`、`question-experience.ts` 等少量行为调整外，本次命中的阻塞路径在两个版本中一致（见末尾版本对比）。

核心结论：稳态 `lucy_query` 不是只读请求。每次请求都会触发多轮全目录扫描、大量主线程同步 CPU 工作、多个 SQLite 主线程同步写/fsync，以及后台 10 秒周期的 30 天推断问询全量重建。1–2 秒和 6.3–8.1 秒两类卡顿均有明确的代码级来源；6.3–8.1 秒的“下限正好超过 5 秒”与审计连接 `busy_timeout = 5000` 高度吻合，且 2–6 秒空洞可由“锁竞争要么很快释放、要么等满 5 秒”解释。

---

## 1. `event_loop_stall` 如何测量，以及“成对日志 + inFlightElapsedMs 跳约 13 秒”的机制

### 1.1 测量实现

`webui/server/runtime/event-loop-delay.ts:40` 定义阈值 `1000ms`、冷却 `10_000ms`、探针间隔 `250ms`；`webui/server/runtime/event-loop-delay.ts:92` 用 `setInterval(..., 250)` 记录相邻回调间隔：

- `actualMs = now - lastTickMs`，`stallMs = actualMs - 250`（`webui/server/runtime/event-loop-delay.ts:49`）。因此真实阻塞在报告值附近偏小，短于约 1.0–1.25 秒的阻塞可能漏报。
- 10 秒冷却用模块级 `lastStallLogAtMs`（`webui/server/runtime/event-loop-delay.ts:56`），被冷却的卡顿只累加 `suppressedCount`，不会单独落条目；下一次输出的条目会带上累计 `suppressedCount`。
- 冷却判断和 `lastStallLogAtMs` 更新在 `await` 之前完成（`webui/server/runtime/event-loop-delay.ts:56`），随后 `snapshotInFlightRequests(nowSnap, 10)` 捕获在途快照（`webui/server/runtime/event-loop-delay.ts:65`），再执行 `await readCgroupMemoryLimitMb()`（`webui/server/runtime/event-loop-delay.ts:71`），最后才调用 `recordCausalDiagnostic()`（`webui/server/runtime/event-loop-delay.ts:81`）。
- `readCgroupMemoryLimitMb()` 使用 `node:fs/promises` 的 `readFile`（`webui/server/runtime/cgroup-memory.ts:28`），走 libuv 线程池；在文件扫描/线程池饱和时，其完成回调会被排到大量文件 I/O 之后。
- 关键时间语义：`recordCausalDiagnostic()` 的 `buildEntry()` 在 `await` 之后才用 `Date.now()` 生成 `tsMs`（`webui/server/runtime/causal-diagnostics.ts:219`），而 `topInFlightElapsedMs` 却是用 `await` 之前的 `nowSnap` 计算（`webui/server/runtime/event-loop-delay.ts:66`）。也就是说：**条目的日志时间戳是“后放置时间”，`topInFlightElapsedMs` 是“检测时刻时间”**。
- 写入经 `writeTail` 异步串行队列（`webui/server/runtime/causal-diagnostics.ts:330`），不会阻塞主线程，但会延迟落盘顺序。

### 1.2 为什么出现 8–28ms 成对日志、且 inFlightElapsedMs 跳约 13 秒

单进程内 10 秒冷却禁止两次正常日志相隔 8–28ms，因此成对不是“两次检测在 8–28ms 内连续发生”，而更可能是**两次相隔约 13 秒的真实卡顿，其落盘/建条目的异步续体被一起延迟**：

1. 第一次长卡顿在 T0 结束，`detectStall` 设置 `lastStallLogAtMs = T0`，捕获 `nowSnap = T0`，然后等待 `readCgroupMemoryLimitMb()`。
2. 若此时事件循环/线程池被大量扫描与同步块持续占用，第一次 cgroup 读取的完成回调迟迟得不到处理；同时后续请求仍产生新的 6–8 秒卡顿。
3. 约 10 秒冷却后（T1 ≈ T0 + 13s），第二次卡顿被检测，`nowSnap = T1`，冷却条件满足，进入第二次检测；`nowSnap` 与第一次相差约 13 秒。
4. 线程池/事件循环恢复后，两个 `detectStall` 的续体在 8–28ms 内依次执行，`buildEntry()` 用各自的后置 `Date.now()` 生成 `tsMs`，于是日志时间戳相距 8–28ms；但两份 evidence 中的 `topInFlightElapsedMs` 来自 `T0`/`T1` 两个 `nowSnap`，恰好相差约 13 秒。两次真实 `stallMs` 各自仍为 6–8 秒。

另一个必须排除但需现场确认的可能性是：`.ktx-ui/causal-diagnostics.jsonl` 被多个进程同时写入（例如生产若有多副本或 split 进程）。需要核对成对条目的 `processRunId`/文件内 `pid`：同一 `processRunId` 下 10 秒冷却不可能允许 8–28ms 内的两次记录；若 `processRunId` 不同，则属于多写者。

### 1.3 为什么 `inFlightElapsedMs` 会异常大或跳变

- `registerInFlight` 只登记 HTTP 传输生命周期：`webui/server/proxy/mcp-proxy.ts:16118` 在请求开始时登记，`webui/server/proxy/mcp-proxy.ts:16131` 在响应结束/关闭时注销；`webui/server/index.ts:1305` 的 WebUI 路由同理。
- 长连接的 `GET /mcp` SSE 流在连接存活期间一直保留在途，其 `startMs` 很旧，`snapshotInFlightRequests` 按 `elapsedMs` 降序（`webui/server/runtime/in-flight-requests.ts:36`），因此 `topInFlightElapsedMs` 可以是几十秒甚至更长，与本次卡顿无因果关系。仓库样例 `docs/qa/uat/suites/mcp-inquiry-performance/runs/2026-12-27-ops-unified/agent/causal.json:53` 就出现 `stallMs=1975` 但 `topInFlightElapsedMs=32096`。
- `flattenInFlightForCausalEvidence` 把 `inFlightCount` 设为 `entries.length`（`webui/server/runtime/in-flight-requests.ts:82`），而 `entries` 已被 `cap=10` 截断（`webui/server/runtime/event-loop-delay.ts:66`）；同时内部同步工作（purge、rebuild、trace 写入）不是 HTTP 在途请求，所以即使主线程正被这些工作卡死，`inFlightCount` 仍可能是 0。不能据此判断“没有在途工作”。

---

## 2. 每次稳态 `lucy_query` 的同步/阻塞主链路

以标准 `POST /mcp` 的 `tools/call lucy_query` 为例，主线程上至少有以下同步阶段：

1. **入站安全账本写**：`onReceived` 回调同步调用 `store.appendEvent()`（`webui/server/proxy/mcp-proxy.ts:16316`、`webui/server/proxy/mcp-proxy.ts:16329`）。`SecurityStore.write` 使用 `transaction().immediate()`（`webui/server/security/store.ts:301`），安全库 `journal_mode=WAL` 且**强制 `synchronous=FULL`**（`webui/server/security/store.ts:239`、`webui/server/security/store.ts:240`）。每次提交涉及同步 fsync。
2. **问询归属同步查询/事务**：`attributeInquiryCall`（`webui/server/proxy/mcp-proxy.ts:9492`）走 `findCurrentConversationTurn`/`findConversationTurnByKey`，带原文时走 `registerInquiry` 的 `transaction().immediate()`（`webui/server/proxy/audit.ts:3382`、`webui/server/proxy/audit.ts:3545`）。`withAllocatedInquiryNo` 内部还会调用 `ensureInquirySerialSchema`，每次执行 `CREATE TABLE IF NOT EXISTS` 与 `PRAGMA table_info`（`webui/server/admin/audit-inquiry-serial.ts:91`、`webui/server/admin/audit-inquiry-serial.ts:244`）。
3. **预算预加载与消费**：`questionBudget.preload`（`webui/server/proxy/mcp-proxy.ts:9450`）和 `shouldConsume` 路径的 `consumePersisted`（`webui/server/proxy/mcp-proxy.ts:11671`、`webui/server/proxy/mcp-proxy.ts:10310`）读 `loadBudgetState`（`webui/server/proxy/audit.ts:2158`）；消费/结算写 `saveBudgetState`（`webui/server/proxy/audit.ts:2254`），内部 `write.immediate()`（`webui/server/proxy/audit.ts:2332`），并在写后再次 `loadBudgetState` 回读。响应终态还会再 `settle` 一次（`webui/server/proxy/mcp-proxy.ts:11934`）。
4. **表级歧义门闩**：`lucy_query` 命中 `sourceAmbiguityGateAppliesToTool`（`webui/server/proxy/mcp-proxy.ts:11175`），在执行 `checkSourceAmbiguityGate` 之前先做：
   - `effectivePermissions(identity)`；
   - `buildMatchableSourcesForGate(sagResolved.permissions.sources)`（`webui/server/proxy/mcp-proxy.ts:11247`）；
   - `listSources(projectRoot, { skipAuthorizedCounts: true })`（`webui/server/proxy/mcp-proxy.ts:11258`）；
   - `checkSourceAmbiguityGate`（`webui/server/proxy/mcp-proxy.ts:11295`）。
5. **查询护栏目录块**：在默认 `LUCY_QUERY_GUARDRAILS !== "off"` 下，再由 `resolveAmbiguityCatalogForGuard`（`webui/server/proxy/mcp-proxy.ts:13907`）取得目录并 `applyLucyCallGuard`（`webui/server/proxy/mcp-proxy.ts:13974`）。
6. **响应后审计**：`writeLucySemanticResponse` 先 `res.end(body)`（`webui/server/proxy/mcp-proxy.ts:8299`），然后 `recordSuccessfulQueryObservation`（`webui/server/proxy/mcp-proxy.ts:8366`，读 `ktx.yaml` 并 SHA-256；`webui/server/mcp-runtime-state.ts:22`）、`recordAudit`（`webui/server/proxy/mcp-proxy.ts:8460`）和 `recordMcpTraceForTool`（`webui/server/proxy/mcp-proxy.ts:8467`）。
7. **安全账本响应阶段**：`ResponseGate` 在 `end` 时 `Buffer.concat` 并计算响应体 SHA-256（`webui/server/security/response-commit.ts:379`、`webui/server/security/response-commit.ts:382`），在发送前 `await ledger.prepare`（`webui/server/security/response-commit.ts:393`），响应交付后 `ledger.delivered`（`webui/server/security/response-commit.ts:529`）；`ReleaseLedger` 用 `setImmediate` 组提交后走 `appendEventsBatch`（`webui/server/security/ledger.ts:97`、`webui/server/security/ledger.ts:118`），即主线程上的同步写事务。
8. **后台投影**：`onSettled` 触发 `projection.trigger()`（`webui/server/security/response-commit.ts:539`、`webui/server/index.ts:5493`），200ms 去抖后在主线程执行 `runProjection`（`webui/server/security/projector.ts:370`、`webui/server/security/projector.ts:308`），`target.transaction`（`webui/server/security/projector.ts:332`）写 `audit.sqlite` 的 `security_operation_projection`。

---

## 3. 1–2 秒阻塞路径（稳态即可反复触发）

### 3.1 表级歧义门闩的全目录扫描：每请求一次

`webui/server/proxy/source-ambiguity-gate.ts:625` `buildMatchableSourcesForGate()`：

- `loadDescriptionIndexes`（`webui/server/proxy/source-ambiguity-gate.ts:643`）每次先执行 `computeDescriptionScopeFingerprint`（`webui/server/proxy/source-descriptions.ts:274`）：`glob` `_schema/*.yaml` 与连接根 `*.yaml`（`webui/server/proxy/source-descriptions.ts:280`、`webui/server/proxy/source-descriptions.ts:281`），再对每个文件分批 `stat`（`webui/server/proxy/source-descriptions.ts:291`）。3400 源规模下，即使缓存命中也会做数千次 `stat`。
- `loadOverlayNamesForSource` 对所有可见源逐个 `readCatalogYaml`（`webui/server/proxy/source-ambiguity-gate.ts:587`、`webui/server/proxy/source-ambiguity-gate.ts:677`，批次 32）。`readCatalogYaml` 每次仍执行 `coalescedRealpath` + `coalescedStat`（`webui/server/catalog-yaml-cache.ts:174`、`webui/server/catalog-yaml-cache.ts:178`）。
- 之后同步遍历 `sources` 构造 `matchableSources`（`webui/server/proxy/source-ambiguity-gate.ts:679`）。

`listSources`（`webui/server/semantic-layer.ts:551` `listSourcesWithManifests`）：

- `readSchemaFiles` 逐个读取所有 `_schema/*.yaml`（`webui/server/semantic-layer.ts:514`）；
- 对每张表执行 `statOverlay`（`webui/server/semantic-layer.ts:435`）与 `readOverlay`（`webui/server/semantic-layer.ts:399`），即每表再次 `stat` + `readCatalogYaml`；
- `modelFromTable` 与 `computeCompletion` 对 3400 张表全量重建（`webui/server/semantic-layer.ts:644`、`webui/server/semantic-layer.ts:655`），每 1000 条才 `setImmediate` 让出一次（`webui/server/semantic-layer.ts:646`），一个 1000 表切片即可接近/超过 1 秒（宽表时更明显）。

### 3.2 严格目录加载 + 每请求重建事实索引：每请求一次

- `resolveAmbiguityCatalogForGuard` 在 `webui/server/proxy/ambiguity-catalog-share.ts:497`。生产代码从未调用 `setManagedContentFenceVerifier`（定义在 `webui/server/proxy/ambiguity-catalog-share.ts:630`，全仓无其他调用点），所以 `getCachedManagedContentFenceVerifier()` 恒为空；`assessPublishReuse` 在没有 verifier 时返回 `reuse.enabled=false`（`webui/server/publish-authority.ts:787`）。因此 `resolveAmbiguityCatalogForGuard` 必然走 `strictDecision()` → `loadAmbiguityCatalogFromDir`（`webui/server/proxy/ambiguity-catalog-share.ts:502`、`webui/server/proxy/ambiguity-catalog-share.ts:518`）。这还会先执行一次完整的 `readPublishAuthorityChain`（`webui/server/publish-authority.ts:438`），读取 baseline 两次、attempt、release sidecar、serving-generation、stale 文件，并对 3400 个 covered 文件键做排序/比较/摘要（`webui/server/publish-authority.ts:509`、`webui/server/publish-authority.ts:512`）。
- `loadAmbiguityCatalogFromDir` 每请求 `glob("**/*.yaml")`（`webui/server/proxy/query-guardrails.ts:350`），再对每个文件顺序 `readCatalogYaml`（`webui/server/proxy/query-guardrails.ts:369`、`webui/server/proxy/query-guardrails.ts:375`），最后同步执行 `collectAmbiguityFacts`（`webui/server/proxy/query-guardrails.ts:384`、`webui/server/proxy/query-guardrails.ts:243`）。注意 `loadPublishedAmbiguityCatalog` 的 60 秒 TTL 缓存被明确标为 legacy、MCP 主路径不再使用（`webui/server/proxy/query-guardrails.ts:394`）。
- `applyLucyCallGuard` 调用 `indexForCatalog`（`webui/server/proxy/query-guardrails.ts:1118`），其缓存是 `WeakMap<AmbiguityCatalog, CatalogFactIndex>`（`webui/server/proxy/query-guardrails.ts:92`）；严格读取每次都产生新目录对象，因此每请求都会重新执行 `buildCatalogFactIndex`（`webui/server/proxy/source-ambiguity.ts:349`）。
- 这两步在最后一个 `await` 后可能连续落入同一 microtask 链：`collectAmbiguityFacts`（3400 源的列/度量对象图）+ `buildCatalogFactIndex`（再次复制所有列/度量 + 构造 `publishedBySourceName`），没有显式 `yield`。3400 源 × 数十列意味着每请求数十万个小对象分配，主线程同步 CPU + GC 压力可直接落在 1–2 秒。

### 3.3 `catalog-yaml-cache` 容量导致的同步 YAML 重解析风险

`webui/server/catalog-yaml-cache.ts:18` 的 `MAX_FILES=4096`、`webui/server/catalog-yaml-cache.ts:19` 的 `MAX_SOURCE_BYTES=16MiB`；`remember` 按 LRU 淘汰（`webui/server/catalog-yaml-cache.ts:52`、`webui/server/catalog-yaml-cache.ts:57`）。

- 3400 个 per-table overlay + 若干 `_schema` 文件已经逼近 4096 条目上限；如果 plain 与 JSON 两种解析投影不相同，则同一文件会占两个条目（`webui/server/catalog-yaml-cache.ts:133`、`webui/server/catalog-yaml-cache.ts:139`），有效容量降为约 2048，必发生逐请求 LRU 抖动。
- 16MiB 原始字节上限在 3400 个 YAML 平均超过约 4.5KB 时也会抖动。一旦抖动，每请求的 `loadAmbiguityCatalogFromDir` + `buildMatchableSourcesForGate` + `listSources` 会把大量被淘汰文件在主线程重新解析。
- 小于 `OFF_THREAD_YAML_THRESHOLD_BYTES = 128 * 1024` 的文件在主线程执行 `parseDocument`，并同时做 `document.toJS()` 与 `document.toJSON()`（`webui/server/catalog-yaml-cache.ts:70`、`webui/server/catalog-yaml-cache.ts:85`、`webui/server/yaml-parse-async.ts:4`）。解析后还会递归 `freezeValue` 并 `isDeepStrictEqual` 双投影（`webui/server/catalog-yaml-cache.ts:122`、`webui/server/catalog-yaml-cache.ts:127`）。单个大 Manifest/大 overlay 的 `freezeValue`/深比较可形成明显长同步块。
- 建议直接用未修改的只读指标核实：`catalogYamlParses`/`manifestParses`/`catalogYamlParseMsTotal`（`webui/server/catalog-yaml-cache.ts:69`、`webui/server/catalog-yaml-cache.ts:78`）以及 `catalogCacheStats` 是否命中。

### 3.4 每个请求都会执行 `resolvedJson` 的大对象序列化

- `auditMeta` → `buildAccessLogAuditMeta` → `permissionSnapshot` 会返回完整 `resolvedJson`（`webui/server/proxy/audit-meta.ts:13`、`webui/server/proxy/acl.ts:3997`、`webui/server/proxy/acl.ts:3415`）。
- `writeLogUnfaulted` 在**非 daily-writer 路径也会同步调用** `writePermissionSnapshot`（`webui/server/proxy/audit.ts:1750`），而 `writePermissionSnapshot` 对 `rolesJson` 和 `resolvedJson` 做 `JSON.stringify`（`webui/server/proxy/audit.ts:1788`、`webui/server/proxy/audit.ts:1801`、`webui/server/proxy/audit.ts:1802`），然后 `INSERT OR IGNORE INTO permission_snapshots`（`webui/server/proxy/audit.ts:1792`）。即使快照哈希早已存在、`OR IGNORE` 实际不落新行，这次序列化与绑定仍然发生。
- `resolvedJson` 包含 `tools`、`sources`、`tables`、`capabilities`（`buildCapabilities` 是 DataPlane 工具 × 来源的笛卡尔积，`webui/server/proxy/acl.ts:1669`）、`agentConstraintsBySource`、`finalRowsBySource` 等（`webui/server/proxy/acl.ts:3415`）。3400 源 × 多个数据工具会形成数万 `EffectiveCapability` 对象；若再带行策略谓词，序列化体量可达数 MB 到数十 MB。该序列化发生在响应 `res.end` 之后（`webui/server/proxy/mcp-proxy.ts:8299`、`webui/server/proxy/mcp-proxy.ts:8460`）的微任务链中，符合“卡顿紧随 `lucy_query` 完成”。

### 3.5 每请求的多次同步 SQLite 写与 fsync

- 审计库两个主连接都经 `prepareTraceDatabase` 设置 `busy_timeout = 5000` 与 `wal_autocheckpoint = 25`（`webui/server/trace/evidence.ts:185`、`webui/server/trace/evidence.ts:192`、`webui/server/trace/evidence.ts:193`）；代理连接在 `webui/server/proxy/audit.ts:1133`、`:1135`，管理连接在 `webui/server/admin/audit.ts:868`、`:869`。两处是**同一 `.ktx-ui/audit.sqlite` 的两个独立主线程连接**，再加 worker 线程连接，形成多写者竞争。
- `writeAccessLogSources` 在非 daily-writer 下逐条 `stmt.run`，没有显式事务（`webui/server/proxy/audit.ts:2376`、`webui/server/proxy/audit.ts:2398`、`webui/server/proxy/audit.ts:2416`）；每个来源一条自动提交，多个来源时多次同步提交。
- `questionBudget` 消费与结算各一次 `saveBudgetState` → `write.immediate()`（`webui/server/proxy/audit.ts:2254`、`webui/server/proxy/audit.ts:2332`）；`registerInquiry` 一次 `decide.immediate()`（`webui/server/proxy/audit.ts:3545`）；`writeConversationTurn` 一次 `database.transaction`（`webui/server/proxy/audit.ts:3186`）。
- 安全库每次请求约 4 次 `synchronous=FULL` 同步事务：`onReceived` 一次（`webui/server/proxy/mcp-proxy.ts:16329`），`ledger.admit`（`webui/server/security/response-commit.ts:207`）、`ledger.prepare`（`webui/server/security/response-commit.ts:393`）、`ledger.delivered`（`webui/server/security/response-commit.ts:529`）再各一次；组提交只在同一 `setImmediate` 批次内合并，通常分属不同事件循环回合。
- `security` 投影器每次操作完成 200ms 后运行主线程 `runProjection`（`webui/server/security/projector.ts:370`、`webui/server/security/projector.ts:445`），其 `target.transaction`（`webui/server/security/projector.ts:332`）在管理端审计连接上执行，连接同样 `busy_timeout = 5000`。
- 这些写入在日志/云盘 fsync 抖动时会直接拉长事件循环；尤其 `security.sqlite` 强制 `synchronous=FULL`，`PRAGMA wal_autocheckpoint` 未调小，默认约 1000 页，检查点提交可能包含 4MiB 级同步写。

### 3.6 每请求 Track 的 `recordMcpTrace` 同步写与 DDL

- `recordMcpTraceForTool`（`webui/server/proxy/mcp-proxy.ts:1675`）在响应后经 `buildTracePolicyDecision`（`webui/server/proxy/mcp-proxy.ts:1629`）→ `recordMcpTrace`（`webui/server/proxy/mcp-proxy.ts:1571`）执行。`recordMcpToolsCall` 写入两条 `trace_events` 与证据事件（`webui/server/proxy/mcp-proxy.ts:1595`、`webui/server/trace/evidence.ts:683`）。
- `writeTraceEvent` 每次开头调用 `ensureTraceEvidenceSchema`（`webui/server/trace/evidence.ts:300`、`webui/server/trace/evidence.ts:369`），后者每次都执行包含 6 个 `CREATE INDEX IF NOT EXISTS` 的 `database.exec`（`webui/server/trace/evidence.ts:203`、`webui/server/trace/evidence.ts:224`）。`writeEvidenceEvents` 还会再次调用。这些 DDL 在主线程管理连接上同步执行，在与其他写者/检查点竞争时需要写/schema 锁，最长等待 `busy_timeout=5000`。
- `recordMcpToolsCall` 的两次 `writeTraceEvent` 是独立自动提交；`writeEvidenceEvents` 用一次 `database.transaction`（`webui/server/trace/evidence.ts:369`）。每次工具调用至少数次同步提交。

### 3.7 其余 1–2 秒可重复路径

- `writeLucySemanticResponse` 对可能数 MB 的响应体多次 `JSON.parse`/`JSON.stringify`（`webui/server/proxy/mcp-proxy.ts:7931`、`webui/server/proxy/mcp-proxy.ts:8031`、`webui/server/proxy/mcp-proxy.ts:8172`、`webui/server/proxy/mcp-proxy.ts:8311`）；`ResponseGate` 再 `Buffer.concat` + SHA-256（`webui/server/security/response-commit.ts:379`、`:382`）。大结果集时是额外的 100ms–1s 级同步工作。
- `loadSourceMap` 的 TTL 为 60 秒（`webui/server/proxy/acl.ts:543`、`webui/server/proxy/acl.ts:565`），到期后 `buildSourceMapFromDisk` 再 glob/读取所有 `_schema/*.yaml`（`webui/server/proxy/acl.ts:593`、`webui/server/proxy/acl.ts:618`）；与 `source-descriptions` 不同，`loadSourceMap` 没有并发 coalescer，TTL 到期的并发请求可能同时启动多份全量构建。`extractSourceRefs` 等路径会触发它（`webui/server/proxy/acl.ts:1227`、`webui/server/proxy/acl.ts:1234`）。
- `getSecurityStore` / `resolveProjectRoot` 在请求内被大量模块重复调用；`resolveProjectRoot` 每次会 `access(ktx.yaml)`（`webui/server/project-read.ts:158` 之前的 `hasKtxYaml`，实现见 `webui/server/project-read.ts:123` 附近），叠加在 3400 目录扫描的线程池负载上。
- `readKtxYamlDigest` 每成功 `lucy_query` 读一次 `ktx.yaml` 并 SHA-256（`webui/server/mcp-runtime-state.ts:22`）；`evaluateQueryGuard` 也走 `ktx.yaml` 检查（`webui/server/proxy/mcp-proxy.ts:14175`）。

---

## 4. 6–8 秒阻塞路径，以及“2–6 秒空洞”

### 4.1 推断问询重建：每 10 秒的 30 天全量重建（最重的稳态周期性路径）

- `webui/server/admin/inferred-turn-maintainer.ts:72` 默认 `pollMs = 10_000`；`start()` 中每 10 秒调用 `pollOnce()` 后 `runPass()`（`webui/server/admin/inferred-turn-maintainer.ts:282`）。
- `pollOnce()` 用 `SELECT id,user_id FROM access_log WHERE id > ? ORDER BY id LIMIT 2000` 找新行（`webui/server/admin/inferred-turn-maintainer.ts:251`、`:254`）；只要稳态有新的 `access_log` 行（每个 `lucy_query` 都会产生），就 `touch(userId)`，`runPass` 随后调用 `deps.rebuild(userId)`（`webui/server/admin/inferred-turn-maintainer.ts:185`）。接线在 `webui/server/index.ts:1406`，明确使用 `INFERRED_TURN_REBUILD_LOOKBACK_HOURS = 24 * 30`（`webui/server/proxy/audit.ts:3779`）。
- 每次重建 `rebuildInferredTurnsUnlocked`（`webui/server/proxy/audit.ts:3936`）：
  - 以宽列读取用户 30 天内全部 `access_log`（`webui/server/proxy/audit.ts:3983`、`:4002`，`args_summary` 等列全部拉回主线程），页大小 50 起步、目标 100ms、上限 400（`webui/server/admin/page-budget.ts`）。
  - 读完后 `loaded.filter`、`firstHandshakeBySession`、按会话分组、`clusterBusinessRows` 等整段同步执行（`webui/server/proxy/audit.ts:4018`、`:4039`），中间没有 `yield`；只有到 `:4069` 才 `await rest()`。对高流量 Agent 的 30 天数据，这一段可单独形成数秒主线程阻塞。
  - 随后同步构建全部 `plans`（`webui/server/proxy/audit.ts:4149`），查询整个窗口的 `windowTurnIds`（`:4184`），以 25 条/事务在 worker 中删除旧 inferred turns 与 links（`:4190`、`:4193`），再以初始 slice=2、最大 8 的粒度重写全部 turns（`webui/server/proxy/audit.ts:4237`、`:4252`；`REBUILD_ALLOCATE_CHUNK=25`、`REBUILD_WRITE_SLICE_INITIAL=2` 见 `webui/server/admin/page-budget.ts`）。
- 关键放大效应：**每次 10 秒轮询都会“全量删除 + 全量重建”该用户 30 天内的所有 inferred turns，而不是增量更新**。`runWriteSliceOffThread` 在每一片提交后调用 `PRAGMA wal_checkpoint(PASSIVE)`（`webui/server/proxy/audit-rebuild-write-worker.mjs:193`），且重建期间与每个请求的 `access_log` 投影共用同一个单实例 worker（`webui/server/proxy/audit-rebuild-write.ts:179`、`:206`、`:215`）。这会造成持续的写事务、fsync、PASSIVE checkpoint 队列，显著提高主审计连接等待 `busy_timeout=5000` 的概率。
- 启动时还有 `scanFullOnce` 全用户探测（`webui/server/admin/inferred-turn-maintainer.ts:108`），在每次被 supervisor 替换重启后重新执行；`inferred_rebuild_state` 为 `in_progress` 的用户还会被再次整段重建。29 次 KILL 意味着 29 次冷启动 + 重建回补，进一步放大稳态卡顿。

### 4.2 主线程审计连接 `busy_timeout = 5000` + 真实同步工作

- `prepareTraceDatabase` 明确设置 `busy_timeout = 5000`（`webui/server/trace/evidence.ts:192`），代理与管理两个主线程连接均调用它（`webui/server/proxy/audit.ts:1135`、`webui/server/admin/audit.ts:869`）。
- 主线程上有大量同步写：`writePermissionSnapshot`、`writeAccessLogSources`、`saveBudgetState().immediate()`、`registerInquiry().immediate()`、`writeTraceEvent`/`writeEvidenceEvents`、`ensureTraceEvidenceSchema` DDL、`security projector` 的 `target.transaction`、inferred 重建的 `allocate` 事务（`webui/server/proxy/audit.ts:4218` 附近）等。
- 另一方面，单实例 `audit-rebuild-write-worker` 在工作线程中持写锁执行：每个请求的 `access_log` 投影事务（`webui/server/proxy/audit-rebuild-write-worker.mjs:66`、`webui/server/proxy/audit-rebuild-write.ts:179`）、inferred 的 `delete_window`（`webui/server/proxy/audit-rebuild-write-worker.mjs:139` 附近）、`write_slice` 事务与 `wal_checkpoint(PASSIVE)`（`webui/server/proxy/audit-rebuild-write-worker.mjs:160`、`:193`）。此外启动/升级期 `audit-index-maintenance-worker` 使用 `busy_timeout=10000` 创建大索引（`webui/server/admin/audit-index-maintenance-worker.mjs:32`、`:33`），也在 `access_log` 上持长写锁。
- **定量吻合**：观察到的大卡顿区间是 `6327–8144ms`；扣除 `5000ms` 后得到 `1327–3144ms`，正好覆盖主线程普通同步工作（目录收集/索引、`resolvedJson` 序列化、响应解析等）的 1.3–1.9 秒区间并允许并发请求叠加到 3.1 秒。与此同时，代码里没有固定的 2–4 秒等待；正常同步块通常 1–2 秒，锁等待要么很短、要么等满 5 秒。**这可以解释“1000–1900ms 有 120 次、2000–6000ms 为 0、6327–8144ms 有 19 次”的双峰空洞**：
  - 无锁竞争：正常同步块 → 1000–1900ms；
  - 撞上 5 秒 busy_timeout：5000ms + 同回合普通同步工作 → 6327–8144ms；
  - 2–6 秒中间区没有对应的固定等待源，因此缺失。

### 4.3 `trace/evidence.ts` 的 1% 惰性 `purgeTraceEvidence`

- `recordMcpTrace` 在每次工具调用后以 `LUCY_TRACE_PURGE_SAMPLE_RATE`（默认 0.01）采样触发 `purgeTraceEvidence`（`webui/server/proxy/mcp-proxy.ts:1612`、`:1615`）；它在响应之后异步开始，符合“卡顿在 `lucy_query` 完成后出现”。
- `purgeTraceEvidenceUnlocked`（`webui/server/trace/evidence.ts:1591`）包括：
  - 每连接首次 `ensureAuxiliaryTraceBytesSeeded` 全表扫描 `trace_events` 与 `evidence_events` 的 16 个 `LENGTH(...)` 列（`webui/server/trace/evidence.ts:935`），500k+ 行下是大体量主线程 SQLite 扫描（每 250 行才 `setImmediate`，见 `:954`）；
  - `collectProtectedTraceIds`、`countTraceStoreRows`（两个全表 `COUNT(*)`，`webui/server/trace/evidence.ts:1111`）；
  - `selectPurgeCandidates` 对最多 200 个候选各执行两个 `COUNT(*)` 子查询（`webui/server/trace/evidence.ts:1295`），每 25 个才让出；
  - `deletePurgeChunks` 的每个事务最多 `chunkSize=50` trace / `1000` 行（`webui/server/trace/evidence.ts:1464`），对每个候选执行 `bounds` 查询、两次全行 `SUM(LENGTH)` 的 `payloadBytesForTrace`、两条 `DELETE`，再可能执行 `PRAGMA incremental_vacuum(32)`（`webui/server/trace/evidence.ts:1452`、`:1539`）。生产日志曾出现 `purge skips incremental_vacuum`（REQ-0316 记录），说明生产库不是 `auto_vacuum=INCREMENTAL`，此时 vacuum 被跳过，但删除与查询仍全在主线程。
  - `purgeTraceEvidence` 仅对删除分片与维护日志用 `busy_timeout=25`（`webui/server/trace/evidence.ts:1084`），其开头的 `ensureTraceEvidenceSchema`（`:1595`）、容量读取、`COUNT(*)`、候选筛选仍使用默认 5000ms。
- 结合 1% 采样与 19 次 6–8 秒卡顿，建议核对卡顿时刻是否与 `trace_events`/`evidence_events` 行数增长、`purgeTraceEvidence` 执行日志或 `audit_maintenance_log` 的 `trace_evidence_eviction` 写入时间吻合。

### 4.4 `security` 同步 fsync / 检查点与 GC 放大

- `security.sqlite` 强制 `synchronous=FULL`（`webui/server/security/store.ts:240`），每个请求至少 4 次同步提交（见 3.5）；`security_events` 无界增长时，WAL 提交中的自动检查点（默认 1000 页）同步复制/fsync 页面，在 2C/云盘上可造成长尾阻塞。
- 每请求的目录/索引对象分配（`collectAmbiguityFacts`、`buildCatalogFactIndex`、`listSources`、`resolvedJson` 字符串）、inferred 重建的大数组和 `loaded` 行缓存，会把 RSS 推到 1.3–1.9GB；V8 主线程 Mark-Compact 停顿会叠加上面的同步块，将 1–2 秒块放大为 6–8 秒。这是解释“同一原因偶尔从 1.8 秒变 8 秒”的重要放大项。

### 4.5 其他同步/阻塞点（非稳态默认路径，但需要登记）

- `proxy/audit-retention.ts`（`webui/server/proxy/audit-retention.ts:1042`）：仓库中没有后台/HTTP 调用者（仅 re-export、测试与 UAT 脚本调用）。一旦被运维或脚本触发，`retain` 是主线程同步循环：
  - 默认批大小 1000（`webui/server/proxy/audit-retention.ts:114`），时间预算只在批间检查（`webui/server/proxy/audit-retention.ts:242`、`:444`）；单批在一个 `database.transaction` 中对 1000 个问询逐个执行 `deleteInquiry`（`webui/server/proxy/audit-retention.ts:290`、`:456`、`:459`），其中包含 3 列 `OR` + 多个相关 `NOT EXISTS` 的 `access_log` 查询（`:329`）和跨表 `DELETE`（`:255`）。
  - `phaseModelUsageFacts` / `phaseUnlinkedCalls` / `phasePermissionSnapshots` / `phaseInferences` 等同样整批同步（`:489`、`:552`、`:725` 等）。
  - 末尾还同步调用 `purgeTraceEvidence`（`webui/server/proxy/audit-retention.ts:1107`）。
- `schema-manifest-append.ts` / `semantic-layer.ts` / `catalog-assets.ts`：`parseDocument`、`readYamlDocument`、`previewDiff` 均在主线程同步解析/字符串化（`webui/server/schema-manifest-append.ts:122`、`:154`、`:271`、`:308`；`webui/server/semantic-layer.ts:327`、`:346`）。仅在管理端或 MCP 治理写操作时发生，但大 Manifest 的解析和 diff 可形成 1–2 秒以上阻塞。
- `policy` 编译：`webui/server/proxy/policy-compile-coalescer.ts:9` 明确注释未做 worker offload，`commitEffectivePolicyUnlocked` 的编译仍在主线程，用 `yieldCompileSlice` 约束每片；`makePermissions` 对包含全部 `capabilities`/`resolvedJson` 的 `hashInput` 调 `stableJson` + SHA-256（`webui/server/proxy/acl.ts:1450`、`:1471`，`webui/server/config-digest.ts:37`）且无切片。仅配置写/懒编译时触发，非稳态无写时不会持续执行，但角色保存、策略重载或 `LUCY_POLICY_SNAPSHOT` 懒编译首请求都可能触发。
- `display-snapshot.ts`：
  - 稳态 MCP 不写入被监控的 semantic/ktx/access 路径，因此 watcher 不触发 metadata 对账；
  - 但每 10 分钟 `fullTimer` 执行 `reconcileFullDigest`（`webui/server/display-snapshot.ts:1654`、`:608`），对所有 3400+ 文件 `readStableRevision`（`webui/server/display-revisions.ts:79`），每次 `stat` + `readFile` + `stat` + 同步 SHA-256（`:98`），通过 `runBounded` 以 `DISPLAY_FILE_IO_CONCURRENCY=2` 执行（`webui/server/display-snapshot.ts:374`）；单文件哈希同步、文件很大时会形成 1 秒级主线程块，且与目录扫描争线程池。
  - 启动时 `onReady` 调用 `ensureDisplayReconciler`（`webui/server/index.ts:1462`），`baselineReconciler` 对全量文件逐份 `readStableRevision`（`webui/server/display-snapshot.ts:1544`）；`prewarmDisplaySnapshots`（`webui/server/index.ts:5394`）在 WebUI 已 listen 后执行 `getSourcesDisplaySnapshot`（`webui/server/index.ts:860`），其 `listSourcesWithManifests` 在 `skipAuthorizedCounts` 缺省时会做 `computeAuthorizedAgentCounts`（全 Agent 权限编译，`webui/server/semantic-layer.ts:628`、`:463`）。每次被 KILL 重启都会重走这些启动成本。
- `runtime/causal-diagnostics.ts`/`runtime-blackbox.ts`/`health-observability.ts`：心跳与健康采集本身轻量（`webui/server/runtime/runtime-blackbox.ts:192` 每 5 秒；`webui/server/runtime/health-observability.ts:48` 每 1 秒），但 `causal-diagnostics` 的 `compactRingFile` 会在主线程 `parseLines` 解析最多 10000 条/8MiB（`webui/server/runtime/causal-diagnostics.ts:247`、`:315`），在环容量触发时形成短暂同步块；`self-heal.ts` 的 `appendFileSync`/`readFileSync`（`webui/server/runtime/self-heal.ts:55`、`:68`）只在 watchdog/事件路径触发，不属稳态每请求路径。
- `scripts/runtime/docker-entrypoint.sh`：supervisor 以 2 秒节拍轮询 `/api/internal/liveness-progress`，`curl --max-time 1`（`scripts/runtime/docker-entrypoint.sh:1262`）；连续 `STALL_INTERVALS=3` 次不可调度/无业务进展即 `replaceRecommended`（`webui/server/runtime/authorization-write-liveness.ts:35`、`:695`，`scripts/runtime/docker-entrypoint.sh:1429`）；随后 `lucy_stop_webui_for_replace` 发 `TERM`，最多再等 5 秒后 `KILL`（`scripts/runtime/docker-entrypoint.sh:1204`、`:1214`）。因此一个紧接 `lucy_query` 完成的 6–8 秒主线程阻塞，可自然得到 11–15 秒后的 `KILL` 时间点：3×2 秒探针失败 + 约 5 秒 TERM 等待 + 调度/抓拍延迟。

---

## 5. v0.45.0（`21e5b9b0`）与 HEAD（`a3c9aae99`）对比

- 两版之间 `webui/server` 运行代码仅有：
  - `webui/server/proxy/admission.ts`（断开连接/body 处理形状调整）；
  - `webui/server/proxy/mcp-proxy.ts`（预算作用域/legacy 简化和断开处理、审计调用链小改）；
  - `webui/server/proxy/question-experience.ts`（`resolveScopeKey` 私有化）；
  - `webui/server/admin/routes/audit-test-reconcile.ts`（测试路由小改）以及对应测试。
- 本次所有关键阻塞源（`trace/evidence.ts`、`proxy/audit.ts`、`proxy/audit-retention.ts`、`admin/audit.ts`、`admin/inferred-turn-maintainer.ts`、`proxy/query-guardrails.ts`、`proxy/ambiguity-catalog-share.ts`、`proxy/source-ambiguity-gate.ts`、`proxy/source-descriptions.ts`、`semantic-layer.ts`、`catalog-yaml-cache.ts`、`runtime/event-loop-delay.ts`、`security/*`、`display-snapshot.ts`）在 `21e5b9b0` 与 HEAD 完全一致；因此下面对生产 v0.45.0 的诊断同样适用于 HEAD。

---

## 6. 优先验证与修复排序建议（只读审计结论，不涉及文件修改）

按影响/可验证性排序：

1. **先验证 inferred 全量重建**：观察 `webui/server/admin/inferred-turn-maintainer.ts` 10 秒轮询是否与所有 6–8 秒卡顿、`SQLITE_BUSY`/`audit write failed` 日志、worker 检查点时间对齐；核对 `loaded.length`、`windowTurnIds.length`、`plans.length` 与重建总耗时。A/B 可临时用既有开关 `LUCY_INFERRED_MAINTAINER=off`（`webui/server/admin/inferred-turn-maintainer.ts:34`）验证卡顿是否显著下降。
2. **验证 `loadAmbiguityCatalogFromDir` 无缓存路径**：统计每请求 `catalogYamlParses`/`catalogYamlParseMsTotal`、LRU 命中/淘汰及 `collectAmbiguityFacts`/`buildCatalogFactIndex` 耗时；若缓存抖动成立，6–8 秒卡顿应随文件总字节数、文件数或并发请求数阶跃。代码层面应缓存严格当前目录（在保持权威校验前提下的有界 TTL/事件失效），并避免每请求重建 `CatalogFactIndex` 与重复 `listSources`/`loadOverlayNamesForSource` 扫描。
3. **验证 `busy_timeout` 碰撞**：在 `prepareTraceDatabase` 的 5000ms 等待、代理/管理连接写入、`audit-rebuild-write-worker.mjs` 事务与 `wal_checkpoint(PASSIVE)` 周围记录耗时和 `SQLITE_BUSY`；6–8 秒大卡顿的 `stallMs` 应呈现“5000ms + 主线程同步块”的结构，且与 `inferred` 重建/worker 写片时间重合。
4. **验证响应后同步工作**：检查 `writePermissionSnapshot` 的 `resolvedJson` 字节数与 `JSON.stringify` 耗时（`webui/server/proxy/audit.ts:1801`）；检查 `recordMcpTrace` 的 `ensureTraceEvidenceSchema` 每次 DDL 与 1% `purgeTraceEvidence` 的调用时间是否与卡顿后 11–15 秒的 KILL 对齐；用 `LUCY_TRACE_PURGE_SAMPLE_RATE=0`（`webui/server/proxy/mcp-proxy.ts:1612`）做对照。
5. **验证成对日志**：按 `processRunId`、条目 `tsMs`、`stallMs`、`suppressedCount`、`topInFlightElapsedMs` 检查成对条目；若同一进程且 `ts` 仅差 8–28ms，则符合“第一次 `detectStall` 的 cgroup await 续体被事件循环/线程池 backlog 延迟到第二次检测之后”的机制；若 `processRunId` 不同，则按多写者处理。
6. **低风险结构性修复方向**：减少每请求全目录扫描（复用 authoritative catalog 快照而非每次 `glob`+`readCatalogYaml`）、移除热路径 DDL（`ensureTraceEvidenceSchema`、`ensureInquirySerialSchema` 用 `WeakSet`/启动一次性建表缓存）、避免无变化时每请求 `JSON.stringify` 全量 `resolvedJson`、把 inferred 重建改为增量水位而不是每 10 秒全删全重、对主线程 SQLite `busy_timeout` 与 worker `wal_checkpoint(PASSIVE)` 频率单独收敛。

以上均为只读审计发现，未修改任何文件。