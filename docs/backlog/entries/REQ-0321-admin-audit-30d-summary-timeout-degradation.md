# REQ-0321：管理端审计 30d 汇总（includeSummary=1）超时降级、主线程回退与缓存穿透治理

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0321` |
| 类型 | `稳定性修复` |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | `S4.2`（2026-12-26 完成 v1.1 Spec 修订、T1–T3 代码实现与 53/53 单测通过；首轮隔离 Docker `scale` UAT 判定 FAIL，如实登记 `S4.2` 返工，待原生速率 2C/2Gi 复验与既有分页缺口收口后推进 S5） |
| 授权边界 | 2026-12-26 已获委托人 S3 开发授权并完成代码实现与首轮 UAT；按治理规则测试台 FAIL 登记 `S4.2`（≠ UAT PASS；≠ 可上线） |

## 来源与背景

- **提出日期 / 来源**：2026-12-25，源自 `REQ-0317`（UAT 防 503 洗绿与进程连续性硬门禁治理）套件 `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE`（用例 `UGCG-03`）在隔离 Docker `scale` 基线上的实测发现（Product Finding **`F-01`**）。
- **实测环境与基线（证据等级：`现场实测`）**：
  - 镜像与版本：`project-lucy:demo`（`lucyVersion=0.44.2`，`gitSha=88eb21271ca43aae44e07915f5e1ec0d1b33484e`，`gitDirty=false`）。
  - 数据规模：通过 [`docs/qa/uat/scale-baseline.md`](../../qa/uat/scale-baseline.md) 全量验收（`check-uat-scale-baseline.mjs` 退出码 `0`）：SQLite `access_log` 总行数 `1,001,238`，30d 窗口行数 `200,525`–`200,535`，活跃 Agent `499`，已执行 `wal_checkpoint(TRUNCATE)` 将 WAL 截断至 `109 KB`。
- **现象与对照数据（证据等级：`现场实测`）**：
  1. **空载单请求必现超时降级且无法缓存**：在**零并发（空闲单请求）**条件下，请求 `GET /api/admin/audit?limit=50&includeSummary=1`（30d 窗口）耗时 **`7,175ms`**（超过服务端 `5,000ms` 汇总超时预算），返回 `summaryDegraded: true`，且结果**不写入** `auditSummaryCache`；紧随其后的第二次完全相同的 30d 请求仍耗时 **`7,455ms`**。
  2. **同实例 `24h` / `7d` 对照正常**：在完全相同的 1,001,238 行数据集上，`24h`（冷查 `1,219ms` → 命中缓存 `73ms`）与 `7d`（冷查 `3,436ms` → 命中缓存 `102ms`）均可正常完成并命中缓存；将 `UGCG-03` 窗口限定为 `UAT_WINDOWS=24h,7d`（2 并发、45s、3 次双缓冲 Epoch 轮换）时，取得 **1,316 / 1,316 HTTP 200（`0 × 503`）**、`warmup.failureCount = 0`、`/api/livez` P99 **`110ms < 200ms`**。
  3. **并发级联影响**：在 `UGCG-03` 默认窗口 `24h,7d,30d`（4 并发、60s）下，每次 30d 请求均击穿缓存并独占 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 槽位超过 5s，导致 `9 / 765` 次 `503 AUDIT_QUERY_BUSY`（`1.18%`）、`3` 次 Epoch 预热失败，且 `/api/livez` P99 飙升至 **`1,454ms`**（全程 `processRunId` 恒定且 `uncleanExitCount = 0`，未发生进程重启）。

## 根因机制与代码定位（证据等级：`源码核对`）

核对主干代码（`origin/main`），上述现象由三条叠加机制共同导致：

1. **单次缓存未命中冷启一次性 Worker，并在缺少 `ts` 覆盖索引的情况下串行执行 3 次大窗回表扫描**：
   - [`webui/server/admin/audit-summary-worker-client.ts`](../../../webui/server/admin/audit-summary-worker-client.ts)（`runAuditSummaryInWorker`，L47–L67）：每次缓存未命中都新建一次性 `Worker("./audit-summary-worker.mjs")`，超时阈值取 `getSummaryTimeoutMs()`（默认 `5,000ms`，[`webui/server/admin/audit.ts`](../../../webui/server/admin/audit.ts) L495–L498），到期直接 `worker.terminate()` 并抛出 `AuditSummaryTimeoutError`。
   - [`webui/server/admin/audit-summary-worker.mjs`](../../../webui/server/admin/audit-summary-worker.mjs)（L5–L20）：Worker 启动即执行 `tsx/esm/api` `register()`，再打开只读 `better-sqlite3` 连接并串行跑完 3 条扫描同一 `[since, until]` 窗口的聚合 SQL：`sumSql`（`audit.ts` L5006–L5011，逐行求值 `PROTOCOL_CONDITION`）、`groupBySql`（`audit.ts` L5012–L5014，`GROUP BY primary_status, outcome`）及 `countSql`（`audit.ts` L4961，逐行求值 `NOT PROTOCOL_CONDITION` 与 `accessGradeSql() <> 'connect'`）。
   - [`webui/server/admin/audit.ts`](../../../webui/server/admin/audit.ts)（L833–L843）：`access_log` 上以 `ts` 为前导列的索引仅有 `idx_al_ts(ts)`（L836）与 `idx_al_ts_token(ts, token_hash_prefix)`（L841）；`idx_al_agent_window_cover`（L839–L840）以 `user_id` 为前导列，全局无 `user` 过滤时不可用。30d 约 20 万行因此需做 3 轮索引回表（累计约 60 万次回表与逐行表达式求值），空载单请求即击穿 `5,000ms` 预算。
2. **超时降级不写缓存且无并发合批，持续占满 `audit_summary` 单槽触发 `503`**：
   - [`webui/server/admin/audit.ts`](../../../webui/server/admin/audit.ts)（L488–L521、L4983–L5063）：`auditSummaryCache`（30s TTL，最多 64 条）仅在 Worker 成功返回后由 `setSummaryInCache` 写入（L5028）；捕获 `AuditSummaryTimeoutError` 时（L5055–L5056）仅标记 `summaryDegraded = true`，不缓存负结果或触发后台预聚合，且无同键 in-flight 合批。
   - [`webui/server/runtime/heavy-work-capacity.ts`](../../../webui/server/runtime/heavy-work-capacity.ts)（L13–L17）与 `audit.ts`（L5018–L5027）：`withHeavyWorkPermit({ class: "audit_summary", deadlineMs: 5000 })` 受 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 与 `HEAVY_WAIT_DEADLINE_MS = 5_000` 限制。每个 30d 未命中请求都霸占单槽 5s，导致并发的其余 `audit_summary` 请求排队超时并抛出 `WorkloadCapacityBusyError`，直接返回 HTTP `503 AUDIT_QUERY_BUSY`（`audit.ts` L5041–L5054）。
3. **超时降级后在主线程同步补跑 `countSql`，叠加 2s+ 延迟并阻塞 `/api/livez`**：
   - [`webui/server/admin/audit.ts`](../../../webui/server/admin/audit.ts)（L5055–L5067）：当 Worker 超时进入 `catch` 后，`total` 保持 `null`，控制流随即落入 L5065–L5067：`if (total === null) { total = (database.prepare(countSql).get(params) as { cnt: number }).cnt; }`，在**主线程事件循环上同步执行一次 20 万行 `countSql` 回表扫描**。
   - 该回退直接导致：① 空载 30d 请求总耗时达 `7,175ms`（`5,000ms` Worker 超时 + 约 `2.1s` 主线程同步 `countSql`）；② 并发混跑 30d 时主线程反复被秒级同步 SQL 卡住，使 `/api/livez` P99 从 `110ms` 劣化至 `1,454ms`（而 `24h`/`7d` 命中 Worker 返回 `workerResult.total` 后不会触发 L5066）。

## 受影响用户画像初步判断（立项前预评估）

按 [`docs/governance/user-personas.md`](../../governance/user-personas.md) 4 画像初步识别（正式 4 画像表与补偿路径待立项 Spec 阶段补全）：

- **P2 治理方（权限与审计核查）**：在百万行规模实例切换到 30d 视图查汇总时必现 `summaryDegraded: true`（汇总卡缺失）且单次等待 >7s，刷新复查同样无法命中缓存。
- **P3 运维方（运行观察面）**：30d 汇总持续占槽引发 `503 AUDIT_QUERY_BUSY` 与 Epoch 预热失败，同时超时回落主线程同步 `countSql` 把 `/api/livez` P99 拉至 `1,454ms`（远超 `200ms` 门槛），放大存活探针抖动风险。
- **P4 管理层（审计摘要消费）**：30d 月度周期无法稳定获取完整调用汇总口径。
- **P1 问数方（纯 MCP 主路径）**：间接风险——主线程被超时回退的同步 `countSql` 阻塞 2s+ 时，同进程承载的 MCP 问数代理延迟会受牵连抖动。

## 期望方向（非实现承诺）

以下为候选优化方向，具体取舍待独立 Spec 与架构评审裁定：

- **切断超时回落主线程同步扫描**：当 `includeSummary=1` 的汇总 Worker 超时或失败降级时，禁止在主线程同步补跑大窗 `countSql`（可考虑返回显式降级/近似标记或由受控异步路径承载），优先保住 `/api/livez` P99 < 200ms。
- **降低 30d 汇总单次查询成本至预算内**：评估单条 SQL 合并 `sumSql` / `groupBySql` / `countSql`（减少 3 轮回表为 1 轮）、增补 `ts` 前导覆盖索引（覆盖 `tool` / `outcome` / `primary_status` / `tables` 等高频汇总列），或引入按小时/日粒度的增量预聚合桶（rollup），使百万行级 30d 汇总在空闲与并发下均远低于 `5,000ms`。
- **消除一次性 Worker 冷启与缓存穿透**：评估复用常驻只读 Worker（避免每次未命中冷启 `Worker` + `tsx` loader）、增加同键 in-flight single-flight 合批、时间窗边界对齐（降低毫秒级 `until` 漂移导致的未命中率），以及对慢窗/超时结果采用短冷却或后台异步刷新，避免反复占满 `HEAVY_MAX_RUNNING_PER_CLASS = 1`。

## 非目标与边界

- **与 [`REQ-0296`](REQ-0296-admin-audit-guardrails-and-config-compile-relief.md)（S5 已收口）的边界**：`REQ-0296` 已确立默认 24h / 上限 31d 护栏、`includeSummary=1` Worker 卸载、30s TTL 缓存与 `withHeavyWorkPermit` 限流框架；本条目承接该框架在 100 万行 + 30d 规模下暴露的汇总超 5s、主线程同步 `countSql` 回退与缓存穿透问题，不回改 `REQ-0296` 的收口结论。
- **与 [`REQ-0301`](REQ-0301-audit-trace-read-off-main-thread.md)（S5 已收口）的边界**：`REQ-0301` 聚焦 `traceSchema=1` 增强读路径移出主线程，不覆盖 legacy `includeSummary=1` 汇总 Worker 与 `audit.ts` L5065–L5067 主线程 `countSql` 回退。
- **与 `REQ-0314`（独立在途条目，访问日志 `traceSchema=1` SQL 下推分页与全站大窗口隐患治理）的边界**：`REQ-0314` 核心解决 `traceSchema=1` 去 5 万行硬上限及全站无界 `.all()` 治理（其列表汇总侧仍依赖既有 `audit_summary` 缓存与降级机制）；本条目独立聚焦 `GET /api/admin/audit?includeSummary=1` 的 30d 汇总查询性能、索引/预聚合、超时不回退主线程及缓存穿透问题。后续立项时应与 `REQ-0314` 对齐共享索引与汇总核，避免重复建设。
- **与 `REQ-0317`（独立工程治理条目，UAT 防 503 洗绿与进程连续性硬门禁）的边界**：`REQ-0317` 仅治理测试门禁脚本、严禁改产品运行时代码；本条目作为 `REQ-0317` `UGCG-03` 发现 `F-01` 的独立产品侧需求承接，不混入工程治理门禁。
- 本阶段（`S4.2`）已完成 T1–T3 代码落地与 53/53 单测，首轮隔离 `scale` UAT 报告已落盘，待原生速率 2C/2Gi 复验后推进 S5。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 规模基线：[docs/qa/uat/scale-baseline.md](../../qa/uat/scale-baseline.md)
- 用户画像模型：[docs/governance/user-personas.md](../../governance/user-personas.md)
- 前序基线：[REQ-0296](REQ-0296-admin-audit-guardrails-and-config-compile-relief.md) · [REQ-0301](REQ-0301-audit-trace-read-off-main-thread.md)
- 关联在途条目（独立分支/待合入，以稳定 ID 互指）：`REQ-0314`（`traceSchema=1` SQL 下推分页与全站大窗口治理）· `REQ-0317`（`UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` / `UGCG-03` Finding `F-01` 来源）
- 关键源码位置：[`webui/server/admin/audit.ts`](../../../webui/server/admin/audit.ts) · [`webui/server/admin/audit-summary-worker-client.ts`](../../../webui/server/admin/audit-summary-worker-client.ts) · [`webui/server/admin/audit-summary-worker.mjs`](../../../webui/server/admin/audit-summary-worker.mjs) · [`webui/server/runtime/heavy-work-capacity.ts`](../../../webui/server/runtime/heavy-work-capacity.ts)
- 配对 Spec / Plan / 独立终审 / UAT：[Spec](../../specs/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-spec.md)（v1.1） · [Plan](../../plans/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-plan.md)（v1.1） · [S2 终审](../../reviews/2026-12-25-req0321-s2-independent-review.md) · [UAT 套件](../../qa/uat/suites/req0321-audit-30d-summary-timeout/suite.md) · [2026-12-26 跑次](../../qa/uat/suites/req0321-audit-30d-summary-timeout/runs/2026-12-26-req0321-scale-day0/report.md)
