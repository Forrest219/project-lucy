# Lucy WebUI & MCP 持续 502/503 故障深度根因分析报告（5-Why + PDCA 实证）

| 元数据 | 内容 |
|---|---|
| 分析日期 | 2026-12-30（Asia/Shanghai） |
| 目标仓库 | `/Users/zhangxingchen/Projects/project-lucy`（`HEAD = a3c9aae99`，对照生产 `v0.45.0 = 21e5b9b0`、`v0.44.2 = 002f3af4`、`v0.44.0 = 15bfc3c3`） |
| 约束核验 | **全程只做探查、复现与归因，零运行代码修改**（`git diff webui/ scripts/ deploy/` 为空）；所有复现与 A/B 试验均在隔离 Docker 栈 `lucy-rca-exp` 内完成并已 `down -v` 清理 |
| 协同手段 | 3 路并行只读 `ksxc` CLI（v1.11.1）代码库深度审计 + 现场故障包定量回放 + 本地 Docker（`project-lucy:local-p0-1229`，`0.45.0`，2C/4GiB）8 组 PDCA 控制变量实验 |
| 核心结论 | **历时近一个月的 502/503 并非单点 Bug，而是“四层结构性耦合叠加”**：① 每笔 `lucy_query` 在 3,400 源规模下触发无缓存全目录双扫与大对象同步序列化（造成 1.0–2.2s 稳态主线程阻塞）；② 审计库主线程双连接 `busy_timeout=5000ms` 与 10 秒 30 天全量推断重建 / 1% 惰性清理发生写锁碰撞（将 1.3–2.2s 阻塞阶跃放大为 **6.3–8.1s**，精确形成 2–6s 双峰空洞）；③ 过于敏感的父进程看门狗（`2s` 探活 / `1s` 超时 / 连续 `3` 次即判死 ≈ 6s → `TERM` 5s → `KILL 137`）把瞬时卡顿放大为 **52–55s（预算耗尽时 111.9s～30 分钟）** 全站 502/503；④ WebUI（5174）与 MCP（7879）合体单进程导致一损俱损，杀进程后触发 `GET /mcp` 404 风暴与执行层 `unknown` |

---

## 1. 故障全景与四层因果链

```mermaid
flowchart TD
  subgraph L1["Layer 1: 稳态每请求 O(N_sources) 主线程阻塞 (1.0–2.2s)"]
    A1["dead-code: setManagedContentFenceVerifier 从未在生产调用<br/>assessPublishReuse 恒 false → 退化 strictDecision"]
    A2["loadAmbiguityCatalogFromDir 每请求 glob+读 3,400 YAML<br/>+ catalog-yaml-cache 16MiB/4096 LRU 抖动"]
    A3["sourceAmbiguityGate + listSources 每请求再扫全目录 2 遍<br/>(即使 LUCY_QUERY_GUARDRAILS=off 仍执行)"]
    A4["writePermissionSnapshot 每请求同步 JSON.stringify(resolvedJson)<br/>+ ensureTraceEvidenceSchema 每次执行 DDL"]
  end

  subgraph L2["Layer 2: SQLite 写锁碰撞放大器 (+5,000ms → 6.3–8.1s)"]
    B1["inferred-turn-maintainer 每 10s 对活跃用户做 30 天全量删建<br/>+ audit-rebuild-write-worker 每片 wal_checkpoint(PASSIVE)"]
    B2["1% 采样 purgeTraceEvidence 主线程扫描/删除 + 首次全表 seed"]
    B3["主线程双连接 prepareTraceDatabase: busy_timeout = 5000ms<br/>撞锁即同步冻结 Node 事件循环整整 5s"]
  end

  subgraph L3["Layer 3: 父进程看门狗敏感扳机 (6s → 52–115s/30min 断服)"]
    C1["docker-entrypoint.sh 每 2s curl --max-time 1 探 /api/internal/liveness-progress"]
    C2["连续 3 次失败 (STALL_INTERVALS=3 ≈ 6s) → confirmed_stall"]
    C3["TERM 仅等 5s (小于子进程 20s drain) → SIGKILL (137)"]
    C4["30min/3 次预算耗尽: 0.44.x 停服等 liveness (111.9s) / 0.45.0 冷却期 upstream_ok=0 振荡"]
  end

  subgraph L4["Layer 4: 单进程合体爆炸半径 (WebUI + MCP 级联雪崩)"]
    D1["5174 WebUI + 7879 MCP + SQLite + 编译器共处单 Node 进程"]
    D2["52–55s 冷启动空窗 → 网关 HTML 502 / nginx 503"]
    D3["进程内会话 Map 清空 + GET /mcp 无自愈 → 404 风暴 (377–652 次)"]
    D4["进程内 ExecutionRuntimeObservation 清空 → execution.status=unknown"]
  end

  A1 --> A2 --> B3
  A3 --> B3
  A4 --> B3
  B1 --> B3
  B2 --> B3
  B3 -->|"1.3–2.2s + 5.0s = 6.3–8.1s"| C1
  C1 --> C2 --> C3 --> D1
  C2 --> C4 --> D1
  D1 --> D2
  D1 --> D3
  D1 --> D4
```

---

## 2. 近一个月现场故障时间线与 `v0.45.0` 定量指纹

通过交叉复核 `20-现场故障与取证/` 中 2026-11-17 至 2026-12-29 的全部事件及 `docs/lessons/` 历史错题，可以看到一条清晰的演进轨迹：**过去一个月陆续修掉了多个“局部放大器”，但核心的 4 层耦合从未被切断**。

| 日期 / 版本 | 现场事件 | 当时处置 / 后续修复 | 为何未能根治 |
|---|---|---|---|
| 2026-11-17 / `0.30.0` | 平滑升级后 `eventLoop p99 ≈ 2.2s`，`/api/readyz` 超时摘端点，入口 502/503 | 拆 `/api/livez` 与 `/api/readyz`，加 `inferred-turn-maintainer` 分页 | 仅缓解冷启动，稳态每 10s 30 天全量重建仍在 |
| 2026-11-26 / `0.35.0` | 2,000 表目录写入期间 `DISPLAY_SNAPSHOT_BUSY` / `PUBLISH_COORDINATOR_BUSY` 503 | 引入展示快照降级与 `REQ-0117` | 读/写与 MCP 仍共享单进程事件循环 |
| 2026-12-21 / `0.43.0` | 升级后 18 分钟 5 次重启，无界 `traceSchema=1` 主线程全表读致 OOM 与 502/503 | `v0.44.0` (`REQ-0296`/`0297`) 止血；`v0.44.1` (`REQ-0301`) 移入 Worker | 修掉了管理端审计页阻塞，但稳态 MCP 路径阻塞源仍在 |
| 2026-12-23 / `0.44.1` | MJ 现场 4.5 小时 9 次非优雅退出（空窗 42–115s）；腾讯云实证 `confirmed_stall` 强杀与 30 分钟冷却停服 | 发现父看门狗 6s 强杀机制 | 未定位稳态 MCP 下 6s+ 阻塞源 |
| 2026-12-25 / `0.44.0` & `0.44.2` | LUCY-047 11:25 空窗 111.9s（`trace-evidence` purge → `confirmed_stall` → 预算耗尽仍停 WebUI → liveness 重启）；0.44.2 12 小时内 31 次 `confirmed_stall` KILL 137 | `v0.45.0` (`REQ-0316`/`0319`) 去 `dbstat`、改 `budget_denied_hold`、加 MCP 重载准入缓冲 | 仍未解决主线程 `busy_timeout=5000` + `inferred` 重建 + 每请求 3,400 文件无缓存双扫 |
| **2026-12-29 / `0.45.0`** | **升级后 7.5 小时内仍发生 29 次 `confirmed_stall` + `KILL 137`（4.04 次/小时，与 0.44.2 的 3.9 次/小时完全持平！），每次空窗 51.8–54.9s** | 现场 P0 未关闭 | **成为本次 5-Why + PDCA 溯源的黄金样本** |

### 2.1 `2026-12-29` `v0.45.0` 8 小时故障包定量指纹（决定性铁证）

对 `20261229-zhaomin-0450升级后503与卡顿杀进程/证据/2213-incident-bundle-8h/` 与 `2213-audit-calls-compact.json` 做全量解析，得出 5 个高度反常但指向唯一的统计事实：

1. **极低业务并发下依然高频被杀**：`2213-health.json` 显示 `mcpCapacity.global.peak = 2`、活跃用户仅 2 人（`wangsuling` + `zhaomin`），`upstreamBody.peakInflight = 134 KiB`，**无任何管理端写操作、`reindex` 或大审计页请求**，且临终 RSS 687–2,000 MB（远低于 8,192 MB cgroup 限额，彻底排除 OOM）。
2. **`event_loop_stall` 呈现极端双峰分布与“2–6 秒零空洞”**（139 条事件中 100% 发生时在途路由为 `/mcp`）：
   - `[1000, 1500) ms`：**111 次**（稳态每 ~19–20 秒出现一次）
   - `[1500, 2000) ms`：**9 次**
   - `[2000, 6000) ms`：**0 次**（精确为零！）
   - `[6000, 9000) ms`：**19 次**（全部集中在 **6,327–8,144 ms**！）
3. **每次 KILL 精准发生在某笔 `lucy_query` 完成后的 10.9–14.6 秒**：核对 `gen=20` 至 `gen=29` 全部 10 次 KILL，最后完成请求均为 `POST /mcp (lucy_query)`，距 KILL 时间差依次为 `13.1s, 10.9s, 14.0s, 13.7s, 14.6s, 14.1s, 13.1s, 12.5s, 13.0s, 12.1s`——恰好等于 **3×2s 探针失败（6–8s）+ 5s TERM 宽限 + 调度开销**。
4. **19 次超大卡顿几乎全部“成对落盘”**（同一 `processRunId`，相邻两条 `ts` 仅差 8–28ms，但 `topInFlightElapsedMs` 跳增 **13.2–16.1 秒**，第二条 `suppressedCount=1`）：经源码审计确认，系 `event-loop-delay.ts:65-81` 在 `await readCgroupMemoryLimitMb()` 前捕获 `nowSnap`、在 `await` 之后才写 `tsMs`；当两次 6.5s 阻塞相隔 ~13s 连续发生且 libuv 线程池被全目录文件扫描占满时，两次 cgroup 回调在恢复瞬间一起落盘。
5. **审计投影水位高达 606 万行**：`2213-audit-status.json` 显示 `projection.latestSeq = 6,063,202`，`policy_compile` 切片已收敛至 `maxSliceMs = 10.23ms`（排除策略编译主因）。

---

## 3. 5-Why 根因溯源（四条独立因果链）

### 链条一：为什么并发仅 1–2 的稳态 `lucy_query` 会持续产生 1.0–2.2 秒主线程卡顿？

1. **Why 1**：为什么一笔简单的 MySQL 聚合查询会在 Node.js 主线程消耗 1–2 秒？
   - 因为在 3,400 源规模下，**每笔 `lucy_query` 都要在主线程重复扫描、读取并解析全量语义目录 YAML，并在响应后同步序列化完整权限快照**。
2. **Why 2**：为什么 `resolveAmbiguityCatalogForGuard` 没有复用“同代共享目录缓存”（REQ-0173）？
   - **关键代码缺陷（Dead-Code Verifier）**：`webui/server/proxy/ambiguity-catalog-share.ts:630` 定义了 `setManagedContentFenceVerifier`，但**全仓库生产代码从未调用过它**。导致 `getCachedManagedContentFenceVerifier()` 恒为 `undefined` → `assessPublishReuse()`（`publish-authority.ts:787`）恒返回 `reuse.enabled = false` → **100% 的 `lucy_query` 退化走 `strictDecision()` → `loadAmbiguityCatalogFromDir()`**（`query-guardrails.ts:347`）。
3. **Why 3**：为什么退化走 `loadAmbiguityCatalogFromDir()` 会反复阻塞主线程？
   - 一方面，`catalog-yaml-cache.ts:18-19` 硬编码 LRU 上限为 `MAX_FILES = 4096`、`MAX_SOURCE_BYTES = 16 MiB`。3,400 个语义文件总大小一旦超过 16 MiB（或 plain/json 双投影不相等导致翻倍占槽），每次顺序全扫都会**100% 淘汰并重解析**（<128KB 文件在主线程同步 `parseDocument` + `toJS` + `toJSON` + 递归 `freezeValue` + `isDeepStrictEqual`）。
   - 另一方面，`loadAmbiguityCatalogFromDir` 每次返回全新的 `AmbiguityCatalog` 对象，导致 `applyLucyCallGuard` 中以对象引用为键的 `WeakMap<AmbiguityCatalog, CatalogFactIndex>`（`query-guardrails.ts:92`）**100% Cache Miss**，每请求在主线程同步重建 `collectAmbiguityFacts` + `buildCatalogFactIndex`（数十万小对象分配 + V8 GC 压力）。
4. **Why 4**：即使关闭 `LUCY_QUERY_GUARDRAILS=off`，为什么我们的 Docker A/B 实验（Arm B4）仍测到 `eventLoop.maxMs = 2,218.8ms`？
   - 因为 **表级歧义门闩（`sourceAmbiguityGate`）** 独立于 `LUCY_QUERY_GUARDRAILS` 运行在每笔 `lucy_query` 上（`mcp-proxy.ts:11247, 11258`），每次都执行 `buildMatchableSourcesForGate`（全目录 `glob` + 数千次 `stat` + 逐表 `readCatalogYaml`）+ `listSourcesWithManifests`（全量 `_schema/*.yaml` + `modelFromTable`，每 1,000 表才 `setImmediate` 让出一次）。
   - 同时，响应后 `writePermissionSnapshot`（`proxy/audit.ts:1750, 1801`）在每笔请求上都对包含 `tools × 3,400 sources` 笛卡尔积的 `resolvedJson` 执行同步 `JSON.stringify`，即使 `INSERT OR IGNORE` 命中已存在哈希不写行也白白序列化数 MB JSON。
5. **Why 5（根因）**：产品设计与模块设计将**控制面编译期工作（全目录语义扫描、事实索引构建、权限能力矩阵序列化）错误地放进了数据面每请求热路径**，且同代共享机制因缺少启动接线而形同虚设，导致数据面延迟与主线程停顿随源数 $O(N_{\text{sources}})$ 线性恶化。

---

### 链条二：为什么会出现“2–6 秒零空洞”以及 6.3–8.1 秒的致命主线程停顿？

1. **Why 1**：为什么 `event_loop_stall` 在 1.0–1.9s 有 120 次、2.0–6.0s 为 0 次、6.3–8.1s 突然跳出 19 次？
   - 因为 6.3–8.1s 并非连续分布的长尾，而是 **`5,000 ms` 固定离散等待 + `1.3–3.1 s` 链条一同步工作** 的叠加结果。
2. **Why 2**：这 `5,000 ms` 固定同步阻塞来自哪里？
   - 来自 `webui/server/trace/evidence.ts:192` 的 `prepareTraceDatabase()`：**强制为代理连接（`proxy/audit.ts:1135`）与管理连接（`admin/audit.ts:869`）设置 `PRAGMA busy_timeout = 5000`**。由于 `better-sqlite3` 是 C++ 同步阻塞驱动，主线程上的任意写操作一旦撞上 SQLite 写锁，**整个 Node.js 事件循环会原地冻结整整 5,000 ms**。
3. **Why 3**：在没有管理端写操作的稳态下，谁在频繁持有 `audit.sqlite` 写锁？
   - **主竞争源 A（`inferred-turn-maintainer.ts:72, 282`）**：每 **10 秒**轮询一次 `access_log`；只要稳态有新查询，`rebuildInferredTurnsUnlocked`（`proxy/audit.ts:3936`）就对该用户执行 **30 天全量删除 + 全量重建**（非增量！），通过单实例 `audit-rebuild-write-worker.mjs` 持续提交写事务，且**每片写入后执行 `PRAGMA wal_checkpoint(PASSIVE)`**（`:193`）。
   - **主竞争源 B（主线程多连接高频同步写 + DDL）**：同一进程内开着 2 个指向 `audit.sqlite` 的主线程连接，每笔 `lucy_query` 同步执行 `saveBudgetState().immediate()`、`registerInquiry().immediate()`、`writePermissionSnapshot`、`writeAccessLogSources`（无事务逐条自动提交）、`security projector` 投影事务，以及 `writeTraceEvent` **每次开头都同步执行 6 条 `CREATE INDEX IF NOT EXISTS` DDL**（`trace/evidence.ts:203, 300`）。
   - **主竞争源 C（1% 采样 `purgeTraceEvidence`）**：`mcp-proxy.ts:1615` 在每次工具调用后以 1% 概率在主线程触发清理；尽管 `REQ-0316` 给删除分片加了 `PURGE_BUSY_TIMEOUT_MS = 25`，但开头的 `ensureTraceEvidenceSchema`、`collectProtectedTraceIds`、`countTraceStoreRows`（全表 `COUNT(*)`）和 `collectDistinctTraceIds`（`MULTI-INDEX OR` + `USE TEMP B-TREE FOR ORDER BY`）仍使用 5,000ms 默认超时；且每次被杀重启后首次触发还需运行 `ensureAuxiliaryTraceBytesSeeded` 全扫 `trace_events`/`evidence_events`。
4. **Why 4**：为什么本地 SSD 压测不容易自发撞满 5s，但客户 K8s PVC 现场每小时稳定撞 4 次？
   - 本地 NVMe SSD 单次 fsync <0.1ms，worker 写片与 `wal_checkpoint` 在数十毫秒内释放锁；客户 K8s 云盘（PVC）IOPS 较低且 `audit.sqlite` 达 1.6 GB / 606 万行、`security.sqlite` 强制 `synchronous=FULL`（`security/store.ts:240`），一次 checkpoint 或 rebuild 写片持锁即可达数秒，直接让主线程在 `busy_timeout=5000` 上卡死（本报告实验 C1/C1b 已通过受控写锁竞争在本地 Docker 精确复现 `5,099ms` / `5,526ms` 阻塞与 `confirmed_stall` 强杀）。
5. **Why 5（根因）**：架构上把**高频在线事件循环**与**多写者本地 SQLite 同步阻塞 I/O（高 `busy_timeout=5000` + 每 10 秒 30 天全量重建 + 热路径 DDL）**硬耦合在同一进程，违背了 Node.js 单线程事件循环“永不在主线程做不可控同步阻塞等待”的第一性原理。

---

### 链条三：为什么一次 6.3 秒瞬时卡顿会被放大成 52–115 秒甚至 30 分钟的全站 502/503？

1. **Why 1**：为什么主线程卡顿 6–8 秒后没有自行恢复，而是导致全站 52–55 秒（甚至 111.9 秒 / 30 分钟）完全 502/503？
   - 因为父进程看门狗（`scripts/runtime/docker-entrypoint.sh:1262, 1429`）直接向 WebUI 进程发送了 **`SIGTERM` → 5 秒后 `SIGKILL (137)`**，将整个服务杀掉重建。
2. **Why 2**：为什么看门狗仅仅 6 秒就判定“必须杀进程”？
   - 看门狗每 **2 秒**执行 `curl --max-time 1 /api/internal/liveness-progress`；连续 `STALL_INTERVALS = 3` 次（约 **6 秒**）超时即判定 `eventLoopUnschedulableConfirmed`（`authorization-write-liveness.ts:694`），**没有任何退避、去抖或与 `busy_timeout=5000` 的安全裕度对齐**。更糟的是，父 shell 每 2 秒在同一 2C 容器内串行拉起 `curl` + `node`（tick）+ `node -e`（JSON 解析），自身制造周期性 CPU 尖峰。
3. **Why 3**：为什么杀进程时几乎必然走到 `SIGKILL (137)` 且空窗长达 52–55 秒？
   - **宽限期冲突（缺陷 F4）**：父脚本 `lucy_stop_webui_for_replace` 给 `SIGTERM` 的宽限只有 **5 秒**（`docker-entrypoint.sh:1206`），远小于子进程 `process-drain.ts:23` 的 **20 秒 drain 预算**；只要有在途 MCP 请求或正在释放阻塞，子进程必被 `SIGKILL` 腰斩。
   - **冷启动成本叠加（缺陷 F5）**：重启后新进程在 3,400 源规模下必须重走全量 `commitEffectivePolicy`、`reloadCatalog`、`baselineReconciler`、`prewarmDisplaySnapshots` 和 `proxy.listen`，冷启动实测 42–55 秒（期间网关返回 502/503）；若超过 55 秒硬截止（`docker-entrypoint.sh:1424`）还会触发 `startup_deadline` 二次强杀，空窗直接翻倍至 **110+ 秒**。
4. **Why 4**：为什么替换预算（30 分钟 3 次）耗尽后故障反而更严重？
   - 在 `v0.44.0–0.44.2`（LUCY-051），预算拒绝分支仍执行 `lucy_stop_webui_for_replace` 杀掉 WebUI 且不拉起，直到 kubelet liveness（30s×3）重启容器（111.9s 空窗）或空等 30 分钟冷却（`docker ps` 甚至仍显示 `healthy`）。
   - 在 `v0.45.0`（`REQ-0316`）虽改为 `budget_denied_hold`，但存在 **冷却恢复逻辑缺陷（缺陷 F2）**：冷却分支固定传 `upstream_ok=0`（`docker-entrypoint.sh:1358`），导致业务 stall 立即被误判为 `recovered_during_cooldown` → 6 秒后再次撞预算 → 每 8–10 秒冷启一次 `tsx` 预算 CLI（`:1233`）持续空烧 CPU；且 `attempt` 在动手前即落盘，失败也会吃光配额。
5. **Why 5（根因）**：看门狗设计与系统真实延迟画像严重失配——**把 6 秒级本地拥塞误当作不可逆进程死锁来用 SIGKILL 处置**，且存在父/子两套看门狗策略对立（进程内 `self-heal.ts:187` 在本地拥塞时主动抑制重启，父看门狗却在 6 秒直接强杀），反而成为生产 502/503 的最大放大器。

---

### 链条四：为什么 WebUI 与 MCP 总是同时雪崩，且每次恢复后伴随 `/mcp 404` 风暴与 `execution.status = unknown`？

1. **Why 1**：为什么管理端操作或后台清理卡顿会把 MCP 问数服务一起打挂？
   - 因为生产默认仍是**单 Node 进程合体架构**（`webui/server/index.ts:5378, 5492`）：Fastify 管理面（5174）、MCP Proxy（7879）、SQLite 读写/清理、语义与策略编译、KTX CLI 子进程管理全部挤在同一个事件循环与 V8 堆中。父看门狗一次 `KILL 137` 同时切断 5174 与 7879 两个端口。
2. **Why 2**：为什么每次重启后立刻爆发数百次 `GET /mcp` 404（12-29 窗口 377 次，12-25 窗口 652 次）？
   - 上游会话表 `ownedSessions`/`defaultSessions` 仅存于进程内存 Map（`proxy/upstream-session.ts:36-38`），进程被杀后全部丢失。
   - **生产未接线缺陷**：`REQ-0319` 虽实现了 `buildMcpSessionExpiredPayload` / `executeWithSingleSessionReinit`（`mcp-session-resilience.ts:53, 504`），但生产代码从未接线到 `GET /mcp`；旧会话重连时 `ownsUpstreamSession` 返回 false，落入 `handlePassthrough`（`mcp-proxy.ts:16608, 15677`）直接把 KTX 原始 `404 Unknown MCP session` 透传给客户端。
3. **Why 3**：为什么重启后 `/api/health` 的 `execution.status` 长期停留在 `unknown`？
   - 连接级执行证据 `ExecutionRuntimeObservation` 同样是纯内存 Map（`mcp-runtime-state.ts:15`），重启即清空；而磁盘 `.ktx-ui/ktx-reload.state.json` 仍保留旧的 `verification.detail`（“已加载 15 个连接”），且无启动期悬挂 `running` 状态收敛。
4. **Why 4**：为什么非重启期间也会出现业务级 503？
   - 经 `ksxc` 全量代码目录审计，`webui/server/` 中存在 **40+ 处显式 503 出口**，其中 3 处结构性放大器最突出：
     1. **MCP 重载全局门（缺陷 F6）**：`v0.45.0` 把 `waitForReloadAdmission` 扩大到所有 reload 源及 GET/POST `/mcp`，但等待上限从 10s 缩到 **4s**（`mcp-process-work.ts:43`），reload 本身最长 60s → 任何配置写入只要触发重载超 4s，全 MCP 面即返回 `503 EXECUTION_RUNTIME_RELOADING`；
     2. **重活容量过度集中（缺陷 F9）**：`HEAVY_MAX_RUNNING_TOTAL=2`、`PER_CLASS=1`、`WAIT_DEADLINE=5s`（`heavy-work-capacity.ts:13`），且多类管理/审计页面共享同一槽位并混用 503（`AUDIT_QUERY_BUSY`）与 429，叠加 `audit-trace-read-worker` 8s 超时（`503 AUDIT_TRACE_READ_TIMEOUT`）；
     3. **Durable-first 响应门（缺陷 F7）**：`response-commit.ts:282, 397` 要求每笔响应先写 `synchronous=FULL` 的 `security.sqlite` 账本，存储一抖即全量 `503 AUDIT_UNAVAILABLE`。
5. **Why 5（根因）**：`REQ-0344`（可扩展运行时拓扑总纲）已经正确指出了 `control` / `query` / `worker` 分离与 `StateStore` / `ArtifactStore` 外置的解药，但目前仍停留在 `S1` 草案态；在物理隔离落地前，所有局部止血补丁都在同一个事件循环和同一把 SQLite 锁上互相掣肘。

---

## 4. PDCA 隔离 Docker 复现与控制变量 A/B 实验结果

### 4.1 实验环境与规模夹具

- **镜像**：本地干净构建 `project-lucy:local-p0-1229`（`Lucy 0.45.0`，commit `1e236d979`），**零代码改动**。
- **隔离拓扑**：`docker compose -f deploy/compose/docker-compose.demo.yml -f scratch/docker-compose.rca-override.yml -p lucy-rca-exp`，容器限额 **`2 CPUs / 4 GiB RAM`**（对齐 T1 与生产节流环境），独立端口 `55276`（WebUI）/ `57981`（MCP）。
- **规模夹具**（精准对齐 12-29 生产几何）：
  - **3,400 个合法 KTX 语义 YAML 文件**（`18.52 MiB`，刚好越过 `catalog-yaml-cache.ts` 的 `16 MiB` LRU 上限）；
  - **`audit.sqlite` = 425.15 MiB**（`120,017` 行 28 天 `access_log` + `120,026` 行 `trace_events` + `120,026` 行 `evidence_events`）。
- **统一压测载荷**：2 并发持续发起真实有效的 `POST /mcp` (`tools/call data_query_run` 查询 `demo-mysql.superstore_orders` 返回真实聚合行，每轮 60s）+ 500ms 间隔持续探活 `/api/livez` 与 `/api/readyz`。

### 4.2 PDCA 控制变量 A/B 对比总表（`B0–B4` + `C2`）

| 实验臂 | 源数 | `QUERY_GUARDRAILS` | `INFERRED_MAINTAINER` | `PURGE_RATE` | 冷启 `readyWait` | MCP 吞吐 (60s, 0错) | MCP P50 / P95 / Max (ms) | `/api/livez` P95 / P99 / Max (ms) | `/api/readyz` P95 / Max (ms) | **EventLoop `p99 / max` (ms)** |
|---|---:|---|---|---|---:|---:|---|---|---|---|
| **`B0-baseline`**（生产默认） | **3,400** | `on` | `on` | `0.01` | 15s | **17** | **5,100 / 18,369 / 18,369** | **67 / 272 / 282** | **7 / 104** | **96.6 / 2,181.0** |
| **`B1-no-guardrails`**（剥离 H1） | 3,400 | **`off`** | `on` | `0.01` | 13s | **26 (+53%)** | **3,898 / 9,363 (-49%) / 13,774** | **47 / 106 (-61%) / 181** | 4 / 64 | 87.3 / 2,401.2 |
| **`B2-no-inferred`**（剥离 H2） | 3,400 | `on` | **`off`** | `0.01` | 14s | **20 (+18%)** | 4,746 / 16,235 (-12%) / 16,235 | 138 / 276 / 477 | 4 / 73 | 107.2 / 2,439.0 |
| **`B3-force-purge`**（单测 H3） | 3,400 | `off` | `off` | **`1.0`** | 12s | 27 | 3,811 / 7,526 / 11,710 | 8 / 74 / 344 | 2 / 14 | 76.1 / 2,178.9 |
| **`B4-all-mitigated`**（H1+H2+H3 全关） | 3,400 | **`off`** | **`off`** | **`0`** | 12s | **27 (+59%)** | **3,852 / 7,459 (-59%) / 11,380** | **28 / 64 (-76%) / 317** | 2 / 80 | **80.6 / 2,218.8** |
| **`C2-5sources-clean`**（小目录对照） | **2** | `on` | `on` | `0.01` | **7s (-53%)** | **28 (+65%)** | **4,210 / 5,412 (-71%) / 5,439** | **2 / 51 (-81%) / 66** | **1 / 4 (-96%)** | **52.2 / 168.95 (-92.3%!)** |

> [!IMPORTANT]
> **A/B 实验核心定量发现**：
> 1. **仅关闭 `LUCY_QUERY_GUARDRAILS`（`B1` vs `B0`）** 即让 MCP 吞吐飙升 **+53%**、P95 延迟腰斩 **-49%**（18.37s → 9.36s）、`/api/livez` P99 下降 **-61%**（272ms → 106ms），实锤证明 `setManagedContentFenceVerifier` 未接线导致的每请求 3,400 文件严格扫描是核心热路径瓶颈。
> 2. **把 3,400 源降为 2 源（`C2` vs `B4`）** 使主线程 `EventLoop maxMs` 从 **2,218.8 ms 骤降 12.9 倍至 168.95 ms**（**-92.3%**）——即使 `B4` 已同时关闭 guardrails/inferred/purge，3,400 源下仍有 2.2s 级阻塞，实锤证明独立于 guardrails 的 **`sourceAmbiguityGate`（`buildMatchableSourcesForGate` + `listSources`）** 在每笔查询上贡献了约 2 秒的同步/目录扫描税负。
> 3. **本地 NVMe 与云盘差异解释**：在本地 NVMe SSD（<0.1ms fsync）上，`B0` 未自发触发 5s `busy_timeout`；实验 `C1`/`C1b` 补齐了云盘慢写锁竞争的闭环实证。

### 4.3 PDCA 故障闭环复现实验（`C1` & `C1b`：SQLite 写锁竞争 → `confirmed_stall` KILL 137 → 全站 502/503）

| 实验 | 注入条件（模拟云盘 `audit-rebuild-write-worker` / WAL checkpoint 持锁） | 主线程 `event_loop_stall` | 父看门狗动作（Docker 原始日志） | 业务面影响 | 恢复后状态 |
|---|---|---|---|---|---|
| **`C1`** | `audit.sqlite` 持有 `BEGIN IMMEDIATE` 写锁 8.5s | **`5,526 ms`**（精准吻合 `busy_timeout=5000ms + 526ms`） | 未跨 3 拍阈值（2 拍超时） | `/api/livez` 2 次超时、`/api/readyz` 1 次超时、`POST /mcp` **1 次 HTTP 503** | 进程存活 |
| **`C1b`** | `audit.sqlite` 持有 `BEGIN IMMEDIATE` 写锁 11.0s（连续撞 2 次 `busy_timeout`） | **`5,099 ms`**（随后立即被杀） | **`webui-replace: TERM pid=341` → `KILL pid=341` → `status=137 action=confirmed_stall parentSignal=KILL` → `started pid=4848 generation=2`** | `/api/livez` 10 次失败、`/api/readyz` 11 次失败（**11.1s 全站空窗**，生产 3,400 源冷启放大至 52–55s）、**30 次 MCP 请求中断** | **`execution.status = "unknown"`**（与现场完全一致！） |

实验 `C1b` 捕获到的容器原始退出日志（与 2026-12-29 生产现场 `runtime-exits.json` 逐字段一致）：

```text
[lucy] webui-replace: TERM pid=341
[lucy] webui-replace: KILL pid=341
/app/scripts/runtime/docker-entrypoint.sh: line 1196:   341 Killed                  LUCY_WEBUI_PARENT_SUPERVISED=1 node --import "${APP_ROOT}/scripts/runtime/webui-exit-monitor.mjs" --import tsx server/index.ts
[lucy] webui-exit: pid=341 generation=000000001 status=137 action=confirmed_stall parentSignal=KILL
[lucy] webui-replace: started pid=4848 generation=2 reason=confirmed_stall
```

---

## 5. 分层治理与根治路线图（仅建议，未改任何代码）

### P0：立即止血（切断 4.0 次/小时 `confirmed_stall` 强杀循环，最低改造成本）

1. **接通同代共享目录缓存，消除每请求 3,400 文件重复扫描**：
   - 在启动路径正确注册 `setManagedContentFenceVerifier`（修复 `ambiguity-catalog-share.ts:630` 零调用点缺陷），使 `assessPublishReuse` 在已证明代次下真正走共享单飞表；
   - 将 `sourceAmbiguityGate`（`buildMatchableSourcesForGate`、`listSourcesWithManifests`）与 `loadSourceMap`（`acl.ts:543`）统一收敛到同一份**代次绑定只读内存快照**，彻底移除每请求 `glob` / 3,400 次 `stat` / 重建 `CatalogFactIndex`；
   - 按源数/字节动态扩充 `catalog-yaml-cache.ts` 上限（或只缓存合并后的轻量元数据而非完整 YAML AST），消除 16 MiB LRU 抖动。
2. **解耦主线程 SQLite `busy_timeout=5000` 同步冻结与 10 秒 30 天全量重建**：
   - 将 `inferred-turn-maintainer` 从“每 10 秒对活跃用户全量删除+重建 30 天”改为**按 `id` 水位增量追加**，并大幅降低 `audit-rebuild-write-worker.mjs:193` 的 `wal_checkpoint(PASSIVE)` 频率；
   - 将主线程热路径的 `audit.sqlite` 写操作（`writePermissionSnapshot`、`writeAccessLogSources`、`writeTraceEvent`、`saveBudgetState`）**全部收口到异步写队列/独立写线程**，并把主线程连接 `busy_timeout` 从 `5000ms` 下调至 `<100ms`；
   - 用 `WeakSet<Database>` 缓存 `ensureTraceEvidenceSchema` 与 `ensureInquirySerialSchema`，**禁止在每次 MCP 请求热路径上执行 `CREATE TABLE/INDEX IF NOT EXISTS` DDL**；
   - `writePermissionSnapshot` 在 `JSON.stringify(resolvedJson)` 之前先按内存 Set 检查 `snapshotHash` 是否已入库，消除每请求数 MB 无效序列化；
   - 将 1% 惰性 `purgeTraceEvidence` 从 `mcp-proxy.ts:1615` 迁至独立定时 Worker，且 `selectPurgeCandidates` 改写为 SQLite Row-Value 比较 `(created_at, trace_id) > (?, ?)` 以避免 `MULTI-INDEX OR` + `TEMP B-TREE`。
3. **修复父进程看门狗敏感扳机与预算/冷却缺陷**：
   - 拉大 `confirmed_stall` 判定窗口（例如探测超时 2s、连续失败阈值 ≥6 次或 15–20s 确认）并取消每 2s 重复 fork `node -e` 的 CPU 争抢；
   - 统一 `lucy_stop_webui_for_replace` 的 TERM 宽限期与 `process-drain.ts` 的 20s drain 预算；
   - 修复 `docker-entrypoint.sh:1358` 冷却期固定传 `upstream_ok=0` 导致的假恢复振荡与 `attempt` 先记账后动手问题；将 `webui-replace-budget.ts` 预编译为 bundle（不再冷启 `tsx`）；
   - 将 `/api/internal/liveness-progress` 加入 `daily-writer.ts:84` 豁免列表。

### P1：消除重启级联放大与状态分裂

4. **补齐 `GET /mcp` 会话自愈接线**：将已实现的 `buildMcpSessionExpiredPayload` / `executeWithSingleSessionReinit`（`mcp-session-resilience.ts:53, 504`）接入 `GET /mcp` 与 `handlePassthrough`，终结重启后 404 风暴。
5. **执行层状态与重载状态机启动期收敛**：WebUI 启动/替换时将 `.ktx-ui/ktx-reload.state.json` 中悬挂的 `running` 收敛为终态，重启后主动探测并刷新 `ExecutionRuntimeObservation` 而非长期停在 `unknown`。
6. **收敛重活容量与 503/429 口径**：拆分 `heavy-work-capacity.ts` 中共享同一槽位的不同管理页面，统一限流状态码；适当放宽 `waitForReloadAdmission` 4s 默认等待或改为按连接细粒度重载，避免单连接变更拖垮全 MCP 面。

### P2：架构级根治（落地 `REQ-0344`）

7. **按 `REQ-0344` Wave 1 将 `control`（5174 WebUI）、`query`（7879 MCP Proxy）、`worker`（审计留存/推断重建/治理发现）物理拆分为独立进程/容器**：彻底切断管理面与问数面的事件循环、V8 堆、CPU cgroup 共享；
8. **按 `REQ-0344` Wave 2 在大企业档（T2/T3）外置 `StateStore`（PostgreSQL）与 `ArtifactStore`（S3/MinIO）**：从根本上消除单机 SQLite 多写者锁竞争、`audit.sqlite` 1.6 GB 膨胀与进程内会话/执行证据易失问题。

---

## 6. 支撑性材料清单

所有原始审计报告、实验脚本、量化 JSON 与容器日志均已保存在本次会话工作目录（未污染仓库工作树）：

| 类别 | 文件路径 | 说明 |
|---|---|---|
| `ksxc` 代码审计 1 | [ksxc-eventloop-stalls.md](ksxc-eventloop-stalls.md) | 主线程 1–2s 与 6.3–8.1s 阻塞全链路审计、`event_loop_stall` 成对日志机制、`v0.45.0` vs `HEAD` 差异 |
| `ksxc` 代码审计 2 | [ksxc-supervisor-and-502-503.md](ksxc-supervisor-and-502-503.md) | 父看门狗阈值/版本演进、全库 502/503 产生点完整目录、F1–F10 放大器缺陷 |
| `ksxc` 代码审计 3 | [ksxc-architecture-and-mcp-stability.md](ksxc-architecture-and-mcp-stability.md) | 单进程合体耦合、SSE 生命周期与监听器分布、`GET /mcp` 404 与执行层 `unknown`、对照 `REQ-0344`/`0310`/`0316`/`0319` |
| Docker A/B 量化结果 | [arm-B0-baseline.json](evidence/arm-B0-baseline.json) · [B1](evidence/arm-B1-no-guardrails.json) · [B2](evidence/arm-B2-no-inferred.json) · [B3](evidence/arm-B3-force-purge.json) · [B4](evidence/arm-B4-all-mitigated.json) · [C2](evidence/arm-C2-5sources-clean.json) | 6 组隔离 Docker 控制变量 A/B 实测原始 JSON |
| 锁竞争强杀复现证据 | [exp-C1-lock-stall.json](evidence/exp-C1-lock-stall.json) · [exp-C1b-confirmed-stall-kill.json](evidence/exp-C1b-confirmed-stall-kill.json) · [exp-C1b-docker-signals.log](evidence/exp-C1b-docker-signals.log) | SQLite `busy_timeout=5000` → `confirmed_stall` `KILL 137` → 全站空窗与 `execution.status=unknown` 完整取证 |
| 复现与压测脚本 | [docker-compose.rca-override.yml](harness/docker-compose.rca-override.yml) · [seed-scale-fixture.mjs](harness/seed-scale-fixture.mjs) · [run-ab-arm.mjs](harness/run-ab-arm.mjs) · [run-exp-c1-lock-stall.mjs](harness/run-exp-c1-lock-stall.mjs) | 可随时一键重放的隔离复现与 A/B 压测套件 |
