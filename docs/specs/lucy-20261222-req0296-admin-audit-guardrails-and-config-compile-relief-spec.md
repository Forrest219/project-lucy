# 管理端审计查询护栏、配置审计失败态可见性与大规模冷启动/编译防阻塞 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.2 |
| 需求 ID | REQ-0296 |
| 阶段 | S5 |
| 状态 | S5｜v1.2 测试台 PASS WITH GAP（2026-12-22，[跑次](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md)，[收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)）：lean 9/9（含 AAGC-03 超时降级、改订后 AAGC-07）、规模臂 AAGC-04（legacy 列表＋汇总，100 万行 P99 47ms）与 AAGC-06（3,515 源）通过，真实浏览器 E1–E18 复核通过；增强读 24h 视图 P99 153–318ms 缺口转 REQ-0301，并发新建 503 观察项转 REQ-0302。代码在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`，未提交、未合入 `main` |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 关联缺陷 | `LUCY-010`（P1，入口反复 503 与进程更替未定性） |
| 关联需求 | `REQ-0297`（黑匣子诊断与一键故障包）、`REQ-0171` / `REQ-0173`（展示快照与事件循环隔离） |
| 需求正文 | [REQ-0296 正文](../backlog/entries/REQ-0296-admin-audit-guardrails-and-config-compile-relief.md) |
| 配对 Plan | [REQ-0296 Plan](../plans/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-plan.md) |
| UAT 套件 | [`UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`](../qa/uat/suites/admin-audit-guardrails-compile-relief/suite.md)（**PASS WITH GAP**，[跑次](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md)） |
| S2 终审记录 | [2026-12-22 S2 独立终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md) |

## 交互合同

- 路由：/admin/audit、/admin/config-audit
- 基准页：/admin/agents
- 一件事：管理员在管理端查询调用审计或配置变更审计时，服务端强制收窄默认时间窗、将重聚合下沉到受限并发 Worker 避免阻塞事件循环并放开失败态配置审计过滤，同时在大规模源冷启动与高频配置写入下保持探针 `/api/livez` 可用。
- 状态：首访：默认按最近 24 小时时间窗快速加载调用审计列表与已提交配置审计；空：所选时间窗或 `writeStatus` 筛选无匹配记录时提示空态并说明当前过滤条件；加载：重聚合汇总与列表分离并在汇总计算期间展示局部加载态；错误：查询窗口超过 31 天返回 400 并说明上限，Worker 并发许可耗尽返回 503 并附带 `Retry-After`；0 条：统计结果为 0 条时正常展示零计数而不触发误报；成功：返回列表及可选汇总并回显实际生效时间窗与 `writeStatus`；部分：汇总计算超时或降级时仍优先返回分页列表并标记 `summaryDegraded: true`。
- 主动作：调用审计筛选与时间窗变更即自动查询（页面无独立「查询」按钮，v1.2 按现行实现更正）；配置审计「导出 CSV」保持其 action group 唯一 primary；本条不做新页面、不做新导航、不放开无界全表导出。
- 决定信息：管理员凭实际生效时间窗、分页总数是否降级（`summaryDegraded`）、`writeStatus` 过滤范围（`committed`/`failed`/`pending`/`rolled_back`/`all`）及 `errorReason` 决定缩小窗口、重试或定位失败配置写入。
- 术语：已登记（调用审计、配置审计、时间窗、事件循环、重聚合、探针）。
- 台账：无新台账
- 状态维度：窗口超限（400 `AUDIT_TIME_RANGE_EXCEEDED`）、增强读行数超限（400 `AUDIT_TRACE_WINDOW_TOO_LARGE`，v1.2）、并发许可耗尽（503 `AUDIT_QUERY_BUSY`）、列表成功且汇总降级（200 `summaryDegraded: true`）与完整成功（200）互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/audit｜首访｜默认填入最近 24 小时 `since`/`until` 时间窗并加载调用审计列表｜避免无界全表扫描拖垮主线程
- E2｜/admin/audit｜空｜当前时间窗与筛选条件下无调用记录时展示空态说明｜引导放宽筛选条件或调整时间窗（≤31 天）
- E3｜/admin/audit｜加载｜列表与汇总独立加载，汇总计算中展示骨架/加载态｜不阻塞分页列表首屏渲染
- E4｜/admin/audit｜错误｜时间窗超过 31 天返回 400 并提示上限，重查询许可耗尽返回 503 与重试建议｜保留用户已选筛选条件，禁止静默自动重试
- E5｜/admin/audit｜0 条｜时间窗内匹配 0 条调用时显示 0 并保留分页区｜不误报接口异常
- E6｜/admin/audit｜成功｜返回分页调用列表与可选汇总统计｜回显实际生效的 `since`/`until` 与缓存状态
- E7｜/admin/audit｜部分｜`includeSummary=1` 的重聚合超时或降级时仍返回列表并标记 `summaryDegraded: true`｜顶部提示「汇总统计暂缓，已先展示明细列表」
- E8｜/admin/audit｜主动作｜筛选／时间窗变更即自动查询（v1.2：页面无独立查询按钮）｜携带生效 `since`（自定义区间时含 `until`）发起 `GET /api/admin/audit`
- E9｜/admin/audit｜决定信息｜生效时间窗、记录数、`summaryDegraded` 与 `Retry-After`｜支持管理员判断是否缩小查询范围
- E10｜/admin/config-audit｜首访｜默认筛选 `writeStatus=committed` 展示配置变更审计｜保持既有管理页兼容视图
- E11｜/admin/config-audit｜空｜选定 `writeStatus`（如 `failed`）在时间窗内无记录时展示空态｜说明当前状态过滤范围
- E12｜/admin/config-audit｜加载｜切换状态或导出 CSV 期间显示加载态｜防止重复点击触发并发导出
- E13｜/admin/config-audit｜错误｜非法 `writeStatus` 返回 400 并列出允许枚举｜保持上一有效查询结果
- E14｜/admin/config-audit｜0 条｜无失败态或回滚态写入记录时展示 0 条｜帮助确认窗口内无失败配置操作
- E15｜/admin/config-audit｜成功｜按 `writeStatus` 返回含 `failed`/`pending`/`rolled_back` 在内的配置审计及 `errorReason`｜CSV 导出与列表采用同一过滤参数
- E16｜/admin/config-audit｜部分｜选择 `all` 时同时展示已提交与非提交记录并区分状态徽标｜不隐藏失败写入原因
- E17｜/admin/config-audit｜主动作｜既有查询与导出 CSV 按钮（各自 action group 唯一 primary）｜传递 `writeStatus` 至 `/api/admin/config-audit` 与 `/export.csv`
- E18｜/admin/config-audit｜决定信息｜`writeStatus` 状态徽标、`errorReason`、`actor`、`action`、`target`｜支持运维与管理员还原配置写入引发的重载失败时间线

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 闭口层级

- 层级：功能合同
- 本条承诺：完成四项协同防阻塞与可见性改造：（1）`GET /api/admin/audit` 强制默认 24h 时间窗与最大 31 天上限、列表与重聚合统计解耦（`includeSummary=1` + 短 TTL 缓存）、重聚合下沉只读 Worker 并受 `withHeavyWorkPermit`（扩展 `HeavyWorkClass` 新增 `"audit_summary"`）保护；（2）`GET /api/admin/config-audit` 与 `/export.csv` 放开 `writeStatus` 过滤（默认 `committed`，支持 `all`/`failed`/`pending`/`rolled_back`）并补齐 `SELECT error_reason` 脱敏透出；（3）大规模源（3,378+ 源）冷启动装载分片让出事件循环，保障 `/api/livez` 稳定响应；（4）高频配置写入中可合并的策略编译接入短窗口防抖合并（v1.1：以分片让出＋合并替代编译 Worker 化，见 D4）。
- 本条出口：SC-01–SC-08 全部通过，后端/前端单测与压力基准回归全绿，覆盖无界调用审计拦截、3,378 源冷启动 `/api/livez` P99、以及 `config-audit` 失败态过滤与 CSV 导出一致性。最低充分夹具档：功能臂 `lean`（复用已有卷＋小批量自建）、百万行审计与 3,500 源冷启动压测臂 `scale`（独立隔离卷，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：重构底层 SQLite 审计表存储引擎；修改 MCP 鉴权/ACL 逻辑；替代 K8s/Nginx 基础设施侧日志（由 `REQ-0297` 提供应用侧黑匣子补齐）。
- 上线关系：本条收口不表示可上线。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对当前仓库代码）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/admin/audit.ts` | `GET /api/admin/audit` 未强制要求 `since`/`until` 时间窗，单次请求会执行 3 次同步 `better-sqlite3` 全表扫描/聚合（`COUNT(*)`、`SUM(CASE WHEN ...)`、`GROUP BY`）；仅调用 `notePublicEntryHeavyWork("heavyAuditScans")`，未使用 `withHeavyWorkPermit` 做并发准入保护。 |
| F-A2 | `webui/server/admin/audit.ts:4319-4466` | `GET /api/admin/config-audit`（~4319 行）与 `GET /api/admin/config-audit/export.csv`（~4411 行）均硬编码 `conditions.push("write_status = 'committed'")`，导致 `failed`/`pending`/`rolled_back` 状态的配置变更写入对排障不可见。 |
| F-A3 | `webui/server/runtime/` | 仓库已具备可复用原语：`heavy-work-capacity.ts`（`withHeavyWorkPermit`）、`latest-coalescer.ts`（防抖合并）、`wal-role-commit-worker.ts`（Worker 模式参照）、`event-loop-delay.ts` 与 `probe-fast-path.ts`。 |
| F-A4 | `webui/server/admin/yield-slices.ts` | 仓库已存在 `yield-slices.ts` 分片让出工具，但冷启动全量源装载未全面接入分片让出保护事件循环。 |
| F-A5 | `webui/server/index.ts:1419` | `app.get("/api/livez", { logLevel: "silent" }, async () => ({ ok: true }))` 与业务/管理请求共享 Node.js 单线程事件循环；主线程阻塞 >5–11s 会直接饿死存活探针。 |

### B. 现场取证（Grade B — 2026-12-21 `forrest-20261221-2328-审计日志导出`）

- 环境：Lucy `0.43.0` / SHA `b6ee54b1f43b343508853f4d3607d60f35bddfd6` / KTX `0.16.0`。
- 已排除项：主故障窗（18:00–19:30 CST）共 504 条调用、123 轮问询，MCP 峰值仅 21 行/分钟（19:03）；`mcpCapacity.global.peak=1`、`selfHeal.phase="normal"`、`displayBusy.busy=0`，排除 MCP 并发过载、`StuckWatchdog` 与 `DISPLAY_SNAPSHOT_BUSY`。
- **无界审计查询现场复现（23:25–23:27 CST）**：
  - `23:25:56` 带 `since`/`until` 的 `GET /api/admin/audit?since=...&until=...&limit=1` 返回 `200`（`total=504`）。
  - `23:26:23` 无界 `GET /api/admin/audit?limit=1&includeProtocol=true&accessGrade=all` 直接触发 `HTTP 502`，紧随 `23:26:25`/`23:26:27` 502 与 `23:26:41` nginx `503`（`/api/version`）；`23:27:22` `/api/health` 显示 `uptimeS=66`（进程约在 `23:26:16–17` 重启）。
- **高频配置写入与大规模源冷启动毛刺**：
  - `config-audit` 仅导出 `committed` 记录，显示 `mjlucy` 在 `18:31–19:29` 连续写入（`catalog_asset_upload_api`、`semantic_table_import`、`enabled_tables_update` 132→136、`policy_scope_expanded` 3,374→3,378 源、`semantic_table_save`、`row_policy_update`），`19:07:41` 重载失败。
  - 18:46–19:04 期间出现 5 次重启（18 分钟内），但 `config-audit` 为空白，因失败态/未提交写入被过滤。
  - 冷启动期（`uptimeS=34–66s`）反复出现 5.6–11.3s 事件循环停顿：`18:40:47`（`5666ms`）、`18:57:32`（`5783ms`）、`19:03:24`（`11349ms`）、`23:27:22`（`11215.57ms`）；稳态（`uptimeS=170s`）回落至 `1228.93ms`。

### C. 待验证假设（Grade C — 实施阶段实测确认）

- H1：23:26 无界 `GET /api/admin/audit` 与 18:38/18:41 重启在无 `SERVICE_DRAINING` 下的确切内核终止原因（`OOMKilled` 还是 `Liveness probe failed`）因现场无法取得 K8s Pod Events 未能定性，需配合 `REQ-0297` 黑匣子在后续事件中直接落盘证实。

---

## 2. 第一性原理、范围边界与关键权衡

### 2.1 第一性原理

1. **保护共享单线程事件循环**：Node.js 主线程同时承载 `/api/livez` 存活探针、MCP 请求与管理端 API。任何同步全表 SQLite 扫描（无时间窗 `COUNT`/`GROUP BY`）或大规模源同步编译，只要阻塞事件循环超过探针超时窗口，就会被 K8s/网关判定为失活并触发级联 502/503 与重启风暴。
2. **故障取证不能只记录成功态**：仅暴露 `write_status = 'committed'` 会抹掉导致重启或重载失败的关键配置写入证据，制造排查盲区。

### 2.2 范围边界

- **In Scope**：
  - `GET /api/admin/audit` 默认时间窗（24h）、上限（31 天）、列表与重聚合解耦（`includeSummary=1` + TTL 缓存）、只读 Worker + `withHeavyWorkPermit`。
  - `GET /api/admin/config-audit` 与 `/export.csv` 放开 `writeStatus` 参数及 `errorReason` 输出。
  - 3,378+ 源冷启动装载分片让出（复用 `yield-slices.ts`）。
  - 高频配置写入触发的可合并 `acl_policy_compile` / reload 接入短窗口防抖合并（v1.1 不做编译 Worker 卸载，见 D4）。
- **Out of Scope**：
  - 不修改 SQLite 审计库历史数据与表结构。
  - 不改动 K8s 探针阈值配置（应用侧保证事件循环不饿死即可）。
  - 不在本条实现进程退出黑匣子与全局 HTTP 访问日志（见 `REQ-0297`）。

### 2.3 关键设计权衡

| 编号 | 权衡问题 | 正式决策 |
| --- | --- | --- |
| D-Q1 | `GET /api/admin/audit` 缺少 `since`/`until` 时直接报 400 还是自动套默认时间窗？ | 自动套用默认最近 24h 时间窗并在响应中回显 `effectiveWindow`，兼容现有调用方；仅当显式传入范围超过 31 天时返回 `400 AUDIT_TIME_RANGE_EXCEEDED`。 |
| D-Q2 | `GET /api/admin/config-audit` 默认 `writeStatus` 取 `committed` 还是 `all`？ | 默认保持 `committed` 以兼容既有审计口径；排障场景显式传 `writeStatus=all` 或 `failed`/`pending`/`rolled_back`。 |
| D-Q3 | 重聚合统计是否每次分页请求都实时执行？ | 否。默认分页列表跳过重聚合；仅当 `includeSummary=1` 时走短 TTL 缓存（默认 30s）与只读 Worker + `withHeavyWorkPermit`，超时降级为 `summaryDegraded: true`。 |
| D-Q4 | 高频配置写入期间如何避免编译风暴？ | 复用 `latest-coalescer` 对连续写入做短窗口合并（如 300–500ms），保证仅执行最新一次快照编译；v1.1 起不将编译移入 Worker，以分片让出＋合并为准，若 SC-06/SC-07 实测仍超标再另立项。 |

---

## 3. 关键设计

### D1：`GET /api/admin/audit` 时间窗护栏、列表/统计解耦与 Worker 化

- **修改点**：`webui/server/admin/audit.ts`（配合 `webui/server/runtime/heavy-work-capacity.ts`）。
- **行为规则**：
  1. **强制默认时间窗**：未传 `since`/`until` 时，服务端默认收敛为 `[now - 24h, now]`；响应体增量回显 `effectiveWindow: { since, until, defaulted: boolean }`。显式时间窗跨度 > 31 天时拒绝并返回 `400`：
     `{ ok: false, error: { code: "AUDIT_TIME_RANGE_EXCEEDED", message: "单次审计查询时间窗不能超过 31 天，请缩小时间范围后重试。", detail: { maxDays: 31, requestedDays } } }`。
  2. **列表与汇总解耦**：默认列表请求仅执行带时间索引与 `LIMIT` 的轻量分页查询，不再在同一请求内同步运行全表 `COUNT(*)` / `SUM(CASE WHEN ...)` / `GROUP BY primaryStatus`。显式传 `includeSummary=1` 时才计算汇总统计，并命中 `(since, until, filterHash)` 维度短 TTL 缓存（默认 30s，支持 `LUCY_AUDIT_SUMMARY_CACHE_TTL_MS` 配置）。
  3. **只读 Worker 与并发许可**：将 `includeSummary=1` 的重聚合查询卸载至只读 SQLite Worker 线程（`readonly: true` 打开 DB，禁止写操作）；在 `webui/server/runtime/heavy-work-capacity.ts` 扩展 `HeavyWorkClass`（及 `CLASS_ORDER`）新增 `"audit_summary"`，以标准对象签名 `withHeavyWorkPermit({ class: "audit_summary", identity, deadlineMs: 5000, signal, run })` 限流（同时保留既有 `notePublicEntryHeavyWork("heavyAuditScans")` 计数）；路由层捕获 `WorkloadCapacityBusyError` 映射为 `503 AUDIT_QUERY_BUSY`（附带 `Retry-After`）；汇总超时（默认 5s）时降级返回 `summaryDegraded: true` 与已取回的分页列表；Worker 出错或超时即终止线程。
  4. **适用面（v1.1 补充）**：仅缺 `since` 时按 `until`（缺省为 now）向前收窄 24h 并标 `defaulted: true`；只传 `since` 时 `until` 取 now（开放终点，不算收窄）。时间窗护栏同样作用于 `traceSchema=1` 列表路径（携带续页 `readToken` 的请求沿用令牌内时间窗）与 `GET /api/admin/audit/export`；精确数字 `eventId` 且未显式传 `since`/`until` 时按主键直查、不套默认 24h 窗，保障调用链深链可达；显式传时间窗时仍按窗过滤。列表总数 `COUNT(*)`：带 `includeSummary=1` 时随汇总在只读 Worker 内计算并同缓存（v1.2；100 万行夹具 30 天窗主线程实测约 90ms，含协议与接入等级逐行表达式）；不带汇总时仍在主线程执行，Worker 超时或降级时回退主线程计算。
  6. **增强读行数上限（v1.2）**：`traceSchema=1` 的调用列表、问询列表与 facets 会把时间窗内全部调用读入内存并在主线程逐行计算。读取前先按时间／Agent／工具索引计数，超过 20,000 行（`LUCY_AUDIT_TRACE_MAX_ROWS`）即拒绝：列表返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`（`detail: { rows, maxRows }`，文案提示缩小时间范围或增加 Agent／工具筛选），facets 返回 `unavailable`（`window_too_large`）。带会话、轮次、事件等收窄筛选且索引计数超限时按完整条件精确计数，保证精确深链可达。该上限只防崩溃；24h 视图在高密度部署下的主线程开销另立 [REQ-0301](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md)。
  5. **许可池权衡（v1.1 补充）**：`audit_summary` 与 `diagnostic_bundle` 共用 `HEAVY_MAX_RUNNING_TOTAL=2` 全局重任务池，汇总可能因其他重任务占用返回 503（带 `Retry-After`）；前端汇总区展示该错误，列表不受影响。

### D2：`config-audit` 失败态可见性与导出一致

- **修改点**：`webui/server/admin/audit.ts:4319-4466`（`GET /api/admin/config-audit` 与 `GET /api/admin/config-audit/export.csv`）。
- **行为规则**：
  1. 新增查询参数 `writeStatus`，允许枚举：`committed`（默认）、`failed`、`pending`、`rolled_back`、`all`；非法值返回 `400 INVALID_WRITE_STATUS`。
  2. 移除硬编码的 `conditions.push("write_status = 'committed'")`：仅当 `writeStatus !== "all"` 时按参数值绑定过滤（参数化 SQL）。
  3. 补齐 `GET /api/admin/config-audit`（当前 4345 行 `SELECT` 缺该列）与 `/export.csv` 的 `error_reason` 列查询，列表 JSON 与 `/export.csv` 均统一输出 `writeStatus` 与脱敏后的 `errorReason`（截断至合理长度，禁止泄露密钥/凭证），保证导出文件与页面筛选结果严格一致。

### D3：大规模源（3,378+ 源）冷启动分片让出保 `/api/livez`

- **修改点**：启动期源清单加载与语义索引预热路径（复用 `webui/server/admin/yield-slices.ts`）。
- **行为规则**：
  1. 冷启动批量加载/解析源对象时按固定批次（例如每批 50–100 源或每 20ms 时间预算）调用 `yieldToEventLoop` 让出事件循环。
  2. 避免在启动关键路径同步一次性解析数千个 YAML/策略对象，使 `/api/livez` 在 3,378+ 源冷启动期间持续获得事件循环调度（目标单次停顿 < 500ms，不触发 5–11s 长停顿）。

### D4：高频配置写入防抖合并（v1.1：分片让出＋合并，替代编译 Worker 化）

- **修改点**：配置写入触发策略编译/重载编排路径（`webui/server/proxy/policy-compile-coalescer.ts`，基于 `latest-coalescer` 语义；入口 `scheduleCoalescedPolicyCompile()`）。
- **行为规则**：
  1. **可合并触发点**：仅「无参全量重编译」且不在写锁内的写入后编译接入合并——连接创建（`catalog_asset_upload_api`）。合并窗口默认 300ms（环境变量 `LUCY_POLICY_COMPILE_COALESCE_MS`），窗口内多次请求只执行最后一次全量编译，每次写入回执最多多等一个窗口。该路由在编译前先等执行层重载；重载为既有单飞，1 秒内并发新建会在编译前得到 `503 EXECUTION_RUNTIME_NOT_LOADED`（配置已保存），合并在此触发点实际只在间隔接近重载时长的连续写入间发生；503 后策略未重编译另立 [REQ-0302](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md)。ktx.yaml 启用表更新（`enabled_tables_update`）的编译在 ktx.yaml 写锁与单飞写槽内执行，同类写入本已串行，合并窗口只会延长持锁时间，故保持直接编译。
  2. **不合并的触发点**：行级策略更新（`row_policy_update`）等按暂存 `access.yaml` 字节编译的路径（`commitEffectivePolicy(staged)`）必须逐次编译，合并会丢弃暂存内容；`ops-ktx-batch` 非 WAL 回退路径保持逐字节既有行为；`semantic_table_import` / `semantic_table_save` 不触发策略编译或走 WAL 自身生效通道。
  3. **不做编译 Worker 化**（委托人 2026-12-22 确认修订）：编译仍在主线程，靠 D3 的 20ms 外层让出与本条合并降低单次与叠加停顿；以 SC-06/SC-07 的 `/api/livez` 与事件循环停顿实测为判据，不达标再另立 Worker 化需求。

### D5：向后兼容性与降级契约

- 旧客户端不传 `since`/`until` 调用 `GET /api/admin/audit` 时仍获 `200 OK`（自动收窄至最近 24h 并回显 `effectiveWindow`）。
- 旧客户端调用 `GET /api/admin/config-audit` 不传 `writeStatus` 时维持 `committed` 语义不变。
- `503 AUDIT_QUERY_BUSY` 与 `400 AUDIT_TIME_RANGE_EXCEEDED` 均沿用 `{ ok: false, error: { code, message, detail } }` 标准信封。

## 核心流程（伪代码）

```text
# D1: GET /api/admin/audit 护栏与解耦
function handleAdminAudit(req, reply):
  window = resolveWindow(req.query.since, req.query.until, defaultHours: 24)
  if spanDays(window) > 31:
    return errorEnvelope(400, "AUDIT_TIME_RANGE_EXCEEDED", { maxDays: 31, requestedDays: spanDays(window) })
  items = queryAuditPageLightweight(window, req.query.filters, req.query.limit, req.query.cursor)
  summary = null
  summaryDegraded = false
  if req.query.includeSummary === "1":
    cached = summaryCache.get(cacheKey(window, req.query.filters))
    if cached:
      summary = cached
    else:
      try:
        summary = await withHeavyWorkPermit({
          class: "audit_summary",
          identity: trustedActorFromRequest(req).actorId,
          deadlineMs: 5000,
          signal: req.abortSignal,
          run: () => runInReadonlyAuditWorker(window, req.query.filters, timeoutMs: 5000)
        })
        summaryCache.set(cacheKey(window, req.query.filters), summary, ttlMs: 30_000)
      catch err:
        if err instanceof WorkloadCapacityBusyError:
          return errorEnvelope(503, "AUDIT_QUERY_BUSY", { retryAfterSeconds: 3 }, headers: { "Retry-After": "3" })
        if err instanceof TimeoutError:
          summaryDegraded = true
        else:
          throw err
  return { ok: true, items, effectiveWindow: window, summary, summaryDegraded }

# D2: GET /api/admin/config-audit & /export.csv
function buildConfigAuditConditions(query):
  writeStatus = query.writeStatus ?? "committed"
  if writeStatus not in ["committed", "failed", "pending", "rolled_back", "all"]:
    throw invalidWriteStatusError(writeStatus)
  if writeStatus !== "all":
    conditions.push("write_status = ?", writeStatus)

# D3: 冷启动分片让出
async function loadSourcesSliced(sources, sliceBudgetMs = 20):
  sliceStart = performance.now()
  for source in sources:
    parseAndRegister(source)
    if performance.now() - sliceStart >= sliceBudgetMs:
      await yieldToEventLoop()
      sliceStart = performance.now()

# D4: 高频写入防抖合并（主线程编译，分片让出）
const coalesced = createPolicyCompileCoalescer(() => queueEffectivePolicyCommit(), windowMs = 300)
on connectionCreate: coalesced.schedule()
on enabledTablesUpdate (ktx.yaml 写锁内): commitEffectivePolicy()   # 已串行，不合并
on rowPolicyUpdate(staged): commitEffectivePolicy(staged)   # 不合并
```

## 4. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 审计护栏 | 不传 `since`/`until` 调用 `GET /api/admin/audit` 自动按最近 24h 查询并返回 `200` 及 `effectiveWindow.defaulted === true`，不再触发无界全表扫描。 |
| SC-02 | 审计护栏 | 显式传入超过 31 天的时间窗调用 `GET /api/admin/audit` 返回 `400 AUDIT_TIME_RANGE_EXCEEDED`。 |
| SC-03 | 并发保护 | 并发压测 `GET /api/admin/audit?includeSummary=1` 时，`withHeavyWorkPermit` 生效，超限请求快速返回 `503 AUDIT_QUERY_BUSY` 与 `Retry-After`；同窗重复请求命中短 TTL 缓存；汇总超时时仍返回列表且 `summaryDegraded === true`。 |
| SC-04 | 探针保活 | 在 100 万级模拟审计行上执行 `includeSummary=1` 期间，`/api/livez` 持续返回 `200 OK` 且 P99 < 200ms。v1.2：判定于 legacy 列表＋汇总路径；页面增强读路径（`traceSchema=1`）以「不崩溃、超限可读拒绝」为本条判据，其 24h 视图 P99 缺口转 REQ-0301。 |
| SC-05 | 失败态审计 | `GET /api/admin/config-audit` 与 `/export.csv` 默认返回 `committed`，传 `writeStatus=failed` 仅返回失败记录且含 `errorReason`，传 `writeStatus=all` 返回全量状态；非法值返回 `400`。 |
| SC-06 | 冷启动保活 | 模拟 3,500 个源冷启动装载时，`/api/livez` 持续响应 `200 OK`，事件循环最大单次停顿显著低于现网基线（目标 < 1,000ms，无 5–11s 长停顿）。 |
| SC-07 | 编译合并 | 在可合并触发点（D4.1）连续触发 5 次配置写入（v1.2：间隔大于执行层重载时长）时，每次编译在 `causal-diagnostics.jsonl` 记录合并请求数、执行次数与编译耗时，运行时策略与第 5 次写入回执一致且不阻塞 `/api/livez`；1 秒内并发突发受既有重载单飞约束，记为观察项（REQ-0302）；合并语义由 `policy-compile-coalescer.test.ts` 判定。 |
| SC-08 | 兼容性 | 不传新增参数的现有调用方零破坏，既有审计导出/筛选测试全绿。 |

---

## 5. SC → 任务 → 证据追踪

| SC | 任务 | 单测/压测证据 |
| --- | --- | --- |
| SC-01 | T1（时间窗默认与回显） | `admin-audit-guardrails.test.ts` |
| SC-02 | T1（31 天上限拒绝） | `admin-audit-guardrails.test.ts` |
| SC-03 | T2（只读 Worker + permit + TTL 缓存 + 降级） | `admin-audit-worker-permit.test.ts` |
| SC-04 | T2（探针保活基准） | 大数据量并发基准脚本实测 `/api/livez` P99 |
| SC-05 | T3（`config-audit` 与 CSV `writeStatus` 参数化） | `config-audit-write-status.test.ts` |
| SC-06 | T4（3,500 源冷启动分片让出） | 冷启动压测脚本输出事件循环最大停顿与 `/api/livez` 延迟 |
| SC-07 | T5（防抖合并，v1.1 不做编译 Worker 化） | `policy-compile-coalescer.test.ts` |
| SC-08 | T1–T5（回归） | 既有 `audit.test.*` 与导出回归全绿 |

---

## 6. 风险与门禁

| 风险 | 影响 | 缓解措施与门禁 |
| --- | --- | --- |
| SQLite Worker 线程与主线程读写锁竞争 | 偶发 `SQLITE_BUSY` | Worker 必须以 `readonly: true` 打开且启用 WAL 模式；设置合理 `busy_timeout` 并对超时做降级（`summaryDegraded: true`）。 |
| 默认 24h 时间窗改变用户查看历史数据的习惯 | 误以为历史数据丢失 | 响应体与 UI 明确展示当前生效的 24h 时间窗并提供快捷切换（24h/7d/30d）。 |
| `config-audit` 的 `errorReason` 包含敏感凭证 | 信息泄露风险 | 输出前复用既有脱敏过滤器并限制最大长度。 |
| `latest-coalescer` 延迟触发导致写入返回后短暂读到旧策略 | 短暂一致性延迟 | 明确合并窗口（默认 300ms）并在管理端写回执返回编译状态或版本号。 |

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 当无界管理端审计查询或冷启动/配置编译阻塞事件循环时，MCP 入口与 WebUI 同遭 502/503 中断 | 事件循环受到时间窗、只读 Worker、分片让出与合并编译保护，问数面不再被管理端慢查询或冷启动误伤 | `P1·问数面 ↑／P1·报告面 ＝` | `SC-01`–`SC-04`、`SC-06`、`SC-07`；未触碰报告渲染语义 | — |
| P2 治理方 | 管理端审计查询可能因无界扫描触发超时；无法看到失败态配置变更记录 | 默认按 24h 快速返回列表且汇总降级不影响看明细；`config-audit` 支持查 `failed`/`pending`/`rolled_back`/`all` 并导出一致 CSV | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-01`、`SC-02`、`SC-05`、`SC-08` | 若需超过 31 天历史数据，可按 ≤31 天分段查询导出 |
| P3 运维方 | 现场难以区分失败配置写入导致的重载异常；冷启动期 `/api/livez` 易被 5–11s 长停顿拖死 | `config-audit` 失败态与 `errorReason` 可直接用于时间线对齐；`/api/livez` 在冷启动与重查询下保持稳定 | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-04`–`SC-07`；不改持久化 Schema 与部署脚本 | — |
| P4 管理层 | 依赖稳定的问数与管理端概览，受整站 503 中断影响 | 入口稳定性提升，概览指标口径不变 | `＝` | 未触碰概览指标计算与报告口径 | — |

---

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「调用审计」「配置审计」「时间窗」「探针」等既有术语；`AUDIT_TIME_RANGE_EXCEEDED`、`AUDIT_QUERY_BUSY`、`summaryDegraded`、`writeStatus`、`errorReason` 为接口机器字段，前端展示须使用规范中文文案）。

---

## 9. 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.2` | `2026-12-22` | S3→S4→S5：同日实施完成进入 UAT（S4），lean／scale／真实浏览器跑次判 PASS WITH GAP 后收口（S5），见 [收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)。UAT 中修订（委托人 2026-12-22 确认）：真实浏览器在 100 万行夹具上点「近 30 天」致增强读路径 JS 堆溢出、看护重启预算耗尽、WebUI 不可用；D1.6 新增增强读 20,000 行上限（`AUDIT_TRACE_WINDOW_TOO_LARGE`），主线程逐行计算移出另立 REQ-0301；D1.4 列表 `COUNT(*)` 随汇总入 Worker；SC-04 判定路径澄清；SC-07／AAGC-07 改为间隔大于重载时长的连续写入，并发突发记观察项（REQ-0302）；E8 与主动作按「筛选自动查询」现行实现更正。 |
| `v1.1` | `2026-12-22` | S3 实施中修订（委托人 2026-12-22 确认）：D4 以「冷启动 20ms 分片让出＋可合并触发点 300ms 防抖合并」替代编译 Worker 化，写明可合并（连接创建）与不可合并（启用表更新、暂存策略编译等）的触发点；D1 补充护栏覆盖 `traceSchema=1` 与 `/audit/export`、精确 `eventId` 深链豁免、`COUNT(*)` 同步执行实测依据、Worker 出错即终止；记录 `audit_summary` 与 `diagnostic_bundle` 共用重任务池的权衡。阶段仍为 S3。 |
| `v1.0` | `2026-12-22` | 委托人明示授予 S3 开发授权（S2→S3）：按配对 Plan T1–T6 在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` 实施；版本号不变；UAT NOT RUN；≠ 可上线。 |
| `v1.0` | `2026-12-22` | 完成 S2 独立终审（[终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md)）：闭环 `S2-F01`–`S2-F05`（对齐 `HeavyWorkClass` 新增 `"audit_summary"` 与 `withHeavyWorkPermit` 对象签名及 `WorkloadCapacityBusyError → 503 AUDIT_QUERY_BUSY` 映射；补齐 `config-audit` `SELECT error_reason`；补齐闭口层级夹具档与 `scale-baseline.md` §0 引用；补全 Backlog 正文与三台账勾连），正式推进至 `S2`（终稿已确权）。 |
| `v1.0-draft` | `2026-12-22` | 初版正式 Spec：基于 `LUCY-010` 2026-12-21 `forrest-20261221-2328-审计日志导出` 实证与源码核查，明确管理端审计护栏与 Worker 化、`config-audit` 失败态可见性、3,378 源冷启动分片让出与 `latest-coalescer` 防抖合并编译方案。 |
