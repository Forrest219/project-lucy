# 访问日志（traceSchema=1）SQL 下推分页去 5 万行上限与全站大窗口隐患治理 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.0 |
| 稳定 ID | `REQ-0314` |
| 阶段 | S3 |
| 日期 | 2026-12-25 |
| 目标版本 | `v0.45.0` |
| 架构对齐 | 治理面 §3 · 治理面 §4 · 治理面 §5 |
| 状态 | S3｜v1.0 终稿已确权，开发授权已获得（PR1 Wave 1–2 `72c10c48` 与 PR2 Wave 3 `3396c511` 均已完成隔离 scale UAT 与真实前台 Chrome `E1`–`E18` 验收，测试台判定 `PASS WITH GAP`；仅余 PR3 Wave 4 `ASPG-12` P2 长尾清理；≠ 可上线） |
| 授权边界 | 已取得委托人 S2 终稿确权与 S3 开发授权，按 PR1→PR2→PR3 串行实施与隔离 UAT；不改导航 IA；≠ 可上线 |
| 验收 | 对齐配对 Spec `SC-01`–`SC-14` 与测试台套件 [`UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`](../qa/uat/suites/req0314-audit-sql-pagination/suite.md)（`ASPG-R0`、`ASPG-01`–`ASPG-12`）；`lean` 功能等价单测 + `scale`（2C/2Gi，复用 100 万审计行卷，30 天 ≥ 200,000 行）Day-0 快验与第二梯队 5 分钟并发稳态压测，`/api/livez` P99 < 200ms、无 OOM、前端 1920×1080 浏览器分列计时全通过 |
| 关联 | [REQ-0314 正文](../backlog/entries/REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) · [REQ-0314 Spec](../specs/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md) · [R1 交叉审阅](../reviews/2026-12-25-req0314-spec-suite-cross-review.md) · [S2/S3 确权](../reviews/2026-12-25-req0314-s2-s3-confirmation.md) · [UAT 套件](../qa/uat/suites/req0314-audit-sql-pagination/suite.md) · [v0.45.0 发版范围单](../releases/v0.45.0-scope.md) · 前序基线：[REQ-0301 Plan](lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) · [REQ-0296 Plan](lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-plan.md) · [REQ-0153 Plan](lucy-20261201-admin-audit-turns-first-page-plan.md) |

## 目标

1. **彻底消除 `/admin/audit` 30 天超过 5 万行报错与前端翻页 400 缺陷**：将 `traceSchema=1` 的 `calls` 与 `turns` 列表读模型从“全窗 `.all()` 加载到 Worker 内存再 JS 过滤分页（`O(window_rows)`）”重构为“SQL 下推过滤与分页 + 仅对当前页做丰富化（`O(pageSize)`）”，移除主路径 `TRACE_WINDOW_MAX_ROWS_DEFAULT = 50_000` 硬熔断，修复 `operation_id` 无时间窗 `LIMIT 20000` 静默误判 Bug，并补齐前端翻页携带首屏 `readToken` 与冻结时间窗。
2. **解耦统计与前端容错**：`GET /api/admin/audit/facets` 原生/可联表 7 维改为 SQL `GROUP BY` 聚合、`deliveryState` 走预算降级并保持既有 `status: "unavailable"` 契约；`p95LatencyMs` 加缓存；前端补齐双视图（`turnsQuery` + `callsQuery`）错误横幅、`retry: false` 与不可重试 400 停轮询。
3. **分波治理全站大窗口与隐形扫描隐患**：按 PR1（Wave 1–2）→ PR2（Wave 3：P0/P1）→ PR3（Wave 4：P2）消除 `/admin/access-map`、`/api/admin/audit/sources`、流式 CSV/ZIP 导出、`/api/eval/monitor/field`、`/api/admin/governance/overview`、`/admin/audit-reconciliation` 等全站隐患。

## 开工前置

1. 已关闭 `OQ-1`–`OQ-3`（2026-12-25 委托人全部采纳方案 A：原生已有列 SQL 下推 + `deliveryState`/`shape` 有界流式批扫；小表启动幂等建索引 + `access_log(call_access_class, ts)` 后台维护 Worker 非阻塞错峰创建；PR1→PR2→PR3 分批合入）。
2. 完成 Spec 交互评审 Q1–Q6 签字与 S2 终稿确权，并取得委托人针对 `v0.45.0`（或 PR1 优先）的 S3 开发授权。
3. 复用既有 `scale` 档 100 万审计行隔离卷（`lucy-w1a-scale_lucy-demo-data`，2C/2Gi），确认 30 天时间窗内有效审计行 ≥ 200,000 行作为改前/改后对照基线（不无故重灌）。

## 1. 实施波次与任务拆解

### PR1（Wave 1–2）：`/admin/audit` 根治（T1–T5）

#### T1：Calls 视图 SQL 下推分页与不可直推派生筛选流式批扫
- **目标文件**：
  - `webui/server/admin/audit-inquiry-trace-query-core.ts`（`runTraceCallsQueryCore`、`buildCallsWhere`、`loadAuthFailures`）
  - `webui/server/admin/audit-inquiry-trace-read.ts`
- **改造内容**：
  - 复用 `access_log` **已有列**（`call_access_class`、`outcome`/`primary_status`、`response_truncated`、`sql_sent`、`sql_exec`）及 `LEFT JOIN conversation_turns`（`questionState`）下推至 `WHERE`；按 `ORDER BY ts DESC, id DESC LIMIT @limit OFFSET @offset`（利用既有 `idx_al_ts` 反向扫描）仅取当前页 `<= limit` 行，再仅对当前页做问询归属与 `security.db` 权威投递回查（遇极少数 `futureOnly` 行按 keyset 向后补齐）。
  - `loadAuthFailures` 改为 SQL `LIMIT @limit OFFSET @offset` + 单独 `COUNT(*)`；`wantsStep` 按主键 `O(1)` 直查；主列表 `summary` 走 SQL 聚合/缓存，不再遍历全窗 `matchedLites`。
  - 对不可直推的 `deliveryState` 筛选，按 `(ts DESC, id DESC)` keyset 游标分批读取（每批 500–1,000 行），凑满 `offset + limit` 行即退出；触及扫描行/耗时预算返回 `partialScan: true`、`hasMore: true`、`totalExact: false`。
  - 移除 Calls 主列表 5 万行 `assertTraceWindowWithinCap` 硬熔断，保持 `AUDIT_MAX_WINDOW_DAYS = 31`。

#### T2：Turns 视图 SQL 分页、`LIMIT 20000` 静默 Bug 修复与 `p95` 缓存
- **目标文件**：
  - `webui/server/admin/audit-inquiry-trace-query-core.ts`（`runTraceTurnsQueryCore`、`p95LatencyMs`）
  - `webui/server/admin/audit.ts`（`/api/admin/audit/turns` 补齐 31 天校验，参考 `listAuditTurnEntriesPagedSql`）
- **改造内容**：
  - 在 SQL 层以 `conversation_turns UNION ALL inferred_turns` 完成时间窗、水印、原生列、`questionState`、`accessClass`（`inquiry_base_access_class` + `EXISTS(... call_access_class='probe')`）及调用维度过滤，按 `ORDER BY started_at DESC, id DESC LIMIT @limit OFFSET @offset` 取当前页 `<= limit` 条问询；`shape` / `deliveryState` 走同构有界流式批扫。
  - **修复静默正确性 Bug**：彻底删除 `audit-inquiry-trace-query-core.ts:2405,2721` 无时间窗 `SELECT DISTINCT operation_id ... LIMIT 20000`，改为仅按当前页关联 `access_log` 收集非空 `operation_id` 精确查询 `security.db`。
  - `hiddenCounts` / `kindCounts` / `summary` 在 SQL 快路径改走 SQL `GROUP BY` 聚合；`p95LatencyMs` 引入 30s TTL 缓存，消除每次请求全排序 30 天 `duration_ms`。
  - `/api/admin/audit/turns` 补齐 `AUDIT_MAX_WINDOW_DAYS = 31` 校验（精确深链与带 `readToken` 续页豁免）。

#### T3：SQLite 索引精简补齐与大库防阻塞迁移
- **目标文件**：`webui/server/admin/audit.ts`、`webui/server/proxy/audit.ts`
- **改造内容**：
  - 复用既有 `idx_al_ts ON access_log(ts)` 反向扫描（**不建冗余 `idx_al_ts_id_desc`**）；
  - 幂等补齐小表索引：`idx_ct_created ON conversation_turns(created_at)`，并核对 `admin/audit.ts` 对齐 `idx_it_started ON inferred_turns(started_at)`；
  - 按已裁定 `OQ-2` 方案 A，在后台维护 Worker 非阻塞错峰创建 `idx_al_access_class_ts ON access_log(call_access_class, ts)` 并记录耗时日志，未就绪前优雅回退既有 `idx_al_ts`，确保不阻塞冷启动 `readyz`。

#### T4：Facets 8 维 SQL `GROUP BY` 与既有降级契约对齐
- **目标文件**：
  - `webui/server/admin/audit-inquiry-trace-query-core.ts`（`runTraceFacetsQueryCore`）
  - `webui/src/components/AuditTrace.tsx`（增补 `budget_exceeded` 中文文案）
- **改造内容**：
  - 移除 facets 路径的 5 万行硬拦截；
  - 沿用既有 8 维单 facet 契约（`accessClass`、`outcome`、`tool`、`questionState`、`truncated`、`sqlSent`、`sqlExec`、`deliveryState`）：前 7 维改为 SQL `GROUP BY`（`O(distinct)`）；`deliveryState` 走 `TRACE_FACET_BUDGET_MS = 2_000` 有界预算，超预算返回既有 `status: "unavailable", reason: "timeout" | "budget_exceeded"`。

#### T5：前端 `Audit.tsx` 翻页 `readToken` 修复、双视图错误横幅与停轮询
- **目标文件**：`webui/src/pages/admin/Audit.tsx`、`webui/src/components/AuditTrace.tsx`
- **改造内容**：
  - 修复 `turnsQuery` 与 `callsQuery` 在 `page > 0` 时携带首屏 `traceRead.readToken` 与 `traceRead.filters` 中冻结 `since`/`until`；筛选/时间窗/Tab 变更清零 `page` 与令牌；遇 `409 VIEW_EXPIRED/VIEW_INVALIDATED` 提供一键刷新重置第 1 页；
  - `turnsQuery` 补齐 `retry: false`，并在两查询收到不可重试 `400` 业务错误时暂停 `30_000ms` 自动轮询；
  - `audit-query-error-notice` 同时覆盖 `turnsQuery.error` 与 `callsQuery.error` 全部已知业务错误码，补齐快捷「切回 7 天」按钮及 `partialScan: true` 温和弱提示条。

### PR2（Wave 3）：全站 P0 / P1 大窗口隐患治理（T6–T9）

#### T6（P0）：访问关系图 `/admin/access-map` 消 N+1、Worker 化与截断披露
- **目标文件**：`webui/server/admin/access-map.ts`、`webui/server/admin/access-map-hourly-detail.ts`、`webui/src/pages/admin/AccessMap.tsx`
- **改造内容**：
  - 消除逐 `callId` `resolveTurn()` 的 N+1 查库，改为批量 SQL `LEFT JOIN` / 分块查询；
  - 将访问关系图读查询与 `banded` 守恒聚合整体迁入受 `P1-62` 保护的只读 Worker，隔离主线程事件循环；
  - 小时明细 `ACCESS_MAP_DETAIL_MAX_LIMIT = 2000` 与 `COLUMN_NODE_CAP = 24` 截断在响应中返回 `truncated: true` 与实际/上限计数，前端可见。

#### T7（P0）：`/api/admin/audit/sources` 消除无窗全表扫描
- **目标文件**：`webui/server/admin/audit.ts`（L4702–4770）
- **改造内容**：
  - 强制时间窗（默认 30 天，上限 31 天，回显 `effectiveWindow`），保留 `{ connections, schemas, tables }` 完整 `calls`/`denied` 计数及窗内无 `access_log_sources` 历史行的 `access_log.tables` 回退；主体聚合改走 SQL `GROUP BY` + 30s TTL 缓存 + 只读 Worker。

#### T8（P1）：审计导出流式化（CSV Chunked + ZIP 流式写临时文件）
- **目标文件**：`webui/server/admin/audit.ts`、`webui/server/admin/audit-export-v2.ts`、`webui/server/proxy/zip-store.ts`
- **改造内容**：
  - CSV 导出（`/api/admin/audit/turns/export` 等）改用 keyset 游标分块 HTTP chunked 流式响应，移除 `paginate: false` 全量加载；
  - `zip-store.ts` 扩展流式写临时文件 writer（边写边算 CRC32 与 SHA-256，末段写 `manifest.json` 与 Central Directory，`createReadStream` 响应并清理临时文件），覆盖 v1 `export-pack`、v2 `/api/admin/audit/export-pack-v2` 与 `export-inquiry-pack`；移除 v1 10,000 行硬截断，严守 64 MiB → `413` 体积上限与 `as-of S` 完整性证明。

#### T9（P1）：评测监控、治理总览 `p95` 与审计对账减负
- **目标文件**：`webui/server/eval/monitor.ts`、`webui/server/admin/governance-observability.ts`、`webui/server/admin/reconciliation.ts`、`webui/server/admin/audit-reconciliation-routes.ts`
- **改造内容**：
  - `/api/eval/monitor/field`：SQL `GROUP BY user_agent, outcome` 返回少量 distinct 聚合行后由 JS `clientFamily()` 折叠为 3 个桶；
  - `/api/admin/governance/overview`（`/admin/usage`）：`p95ByUser` 迁入只读 Worker 或加 30s TTL 缓存；`hours > 720` 时显式返回 `windowClamped: true, effectiveHours: 720`；
  - `/admin/audit-reconciliation`：`selectAccessLogRows` 与 `collectUnplaceableRows` 改为 keyset 分批游标拉取与流式 `as-of S` 证明。

### PR3（Wave 4）：P2 长尾清理与规模验证（T10–T11）

#### T10（P2）：长尾接口清理
- `webui/server/admin/daily-question-kpi.ts`（L194–201）：`reportedSessions` 改用时间窗限定或 `EXISTS` 半连接；
- `webui/server/admin/ui-usage.ts`（L575–580）：`ui_page_views` 改为 SQL `strftime` 分桶；
- `webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/admin/live-discovery.ts`：支持按 schema/库名分页或按需懒加载。

#### T11：单测、黄金等价回归与 `scale` 档分层验收
- `lean` 档完成新旧 core 黄金等价单测、>20,500 `operation_id` 边界测、`readToken` 水印与翻页单测、`Audit.tsx` 组件测、查询次数与 `EXPLAIN QUERY PLAN` 断言。
- `scale` 档（2C/2Gi，复用 100 万审计行卷）先执行第一梯队 Day-0 快验（5–10 分钟，覆盖 30 天 ≥ 200,000 行首屏/翻页/facets/访问关系图/sources/流式导出与前台浏览器计时），再执行第二梯队 5 分钟并发稳态压测。

## 验收

- 功能合同逐条映射配对 Spec `SC-01`–`SC-14` 与测试台 [`UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`](../qa/uat/suites/req0314-audit-sql-pagination/suite.md)（`ASPG-R0`、`ASPG-01`–`ASPG-12`）。
- **第一梯队（Day-0，强制）**：修复进隔离 Docker `scale`（2C/2Gi 复用 100 万行卷）后立刻在 5–10 分钟内验证 30 天 ≥ 200,000 行核心主路径（`ASPG-R0`、`ASPG-01`–`ASPG-05`、`ASPG-07`–`ASPG-12`）与真实前台 Chrome 1920×1080 分列计时。
- **第二梯队（长周期稳态）**：Day-0 全绿后执行 `ASPG-06`（1–4 名管理员并发轮询 30 天视图 5 分钟，`/api/livez` P99 < 200ms、0 次 OOM/重启）。

## 浏览器验证

- 路由：/admin/audit、/admin/access-map
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：docs/reviews/2026-12-25-req0314-browser-verification.md

## 风险与回滚

| 风险 | 缓解与回滚 |
| --- | --- |
| 百万行存量库新增可选索引（`access_log(call_access_class, ts)`）持写锁阻塞写入或冷启动 `readyz` | 复用既有 `idx_al_ts` 反向扫描不建冗余主索引；可选索引在后台维护 Worker 错峰创建，未就绪前优雅回退 `idx_al_ts`，回滚时零数据破坏。 |
| SQL 下推筛选与旧 JS 投影逻辑在边界行（如 `futureOnly`、`legacy` 行、空值）出现语义偏差 | `lean` 夹具运行新旧双实现黄金对比测试，覆盖全筛选组合、`readToken` 水印与 `as-of` 交付态；异常可随时回退 PR。 |
| ZIP 流式写临时文件发生客户端中途断连导致磁盘残留 | `reply` `close`/`error` 钩子与 `finally` 双重清理临时文件，并限定单包 64 MiB 硬上限。 |
| 前端翻页启用 `readToken` 后遭遇 120s TTL 过期（`409`） | 前端显式捕获 `409 VIEW_EXPIRED/VIEW_INVALIDATED` 并提供一键刷新重新锚定第 1 页，不静默卡死。 |

## 完成定义

- 交互评审 Q1–Q6 通过、S2 终稿确权并取得 S3 开发授权（`OQ-1`–`OQ-3` 已关闭）；
- PR1–PR3 全部单测、黄金等价回归、`npm run lint:design-system` 与 `npx tsc --noEmit` 退出码均为 0；
- `scale` 档（2C/2Gi，100 万审计行）Day-0 与第二梯队压测报告及 1920×1080 真实前台浏览器 `E1`–`E18` 证据落盘至 `docs/qa/uat/suites/req0314-audit-sql-pagination/runs/`；
- 同步更新 `docs/backlog/README.md`、`docs/README.md`、`docs/plans/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md` 与 `docs/releases/v0.45.0-scope.md`。
