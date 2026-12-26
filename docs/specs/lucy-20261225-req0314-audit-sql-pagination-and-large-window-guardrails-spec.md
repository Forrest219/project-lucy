# 访问日志（traceSchema=1）SQL 下推分页去 5 万行上限与全站大窗口隐患治理 规格说明（Spec）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.0 |
| 稳定 ID | `REQ-0314` |
| 阶段 | S5 |
| 日期 | 2026-12-25 |
| 目标版本 | `v0.45.0`（同列车非核心跟踪；不入既有核心分母） |
| 架构对齐 | 治理面 §3 · 治理面 §4 · 治理面 §5 |
| 状态 | S5｜v1.0 UAT PASS 已收口（PR1 Wave 1–2 `72c10c48`、PR2 Wave 3 `3396c511`、PR3 Wave 4 `a52e44f9` 全波次完成并通过 `ASPG-R0`/`ASPG-01`–`ASPG-12` 与真实前台 Chrome `E1`–`E18` 验收；≠ 可上线） |
| 授权边界 | 已完成 S2 终稿确权并取得委托人 S3 开发授权，允许按 PR1（Wave 1–2）→ PR2（Wave 3）→ PR3（Wave 4）修改运行代码并执行隔离 UAT；不改导航 IA；≠ 可上线 |
| 需求正文 | [REQ-0314 正文](../backlog/entries/REQ-0314-audit-sql-pagination-and-large-window-guardrails.md) |
| 配对 Plan | [REQ-0314 Plan](../plans/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-plan.md) |
| 测试台套件 | [`UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`](../qa/uat/suites/req0314-audit-sql-pagination/suite.md)（`PASS`） |
| 评审与确权记录 | [R1 交叉审阅](../reviews/2026-12-25-req0314-spec-suite-cross-review.md) · [S2 确权与 S3 授权](../reviews/2026-12-25-req0314-s2-s3-confirmation.md) |
| 关联基线 | [REQ-0301 Spec](lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) · [REQ-0296 Spec](lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) · [REQ-0153 Spec](lucy-20261201-admin-audit-turns-first-page-spec.md) · [v0.45.0 范围单](../releases/v0.45.0-scope.md) |

## 交互合同

- 路由：/admin/audit、/admin/access-map
- 基准页：/admin/agents
- 一件事：管理员在访问日志选择 30 天大时间窗（超过 5 万行）或查看访问关系图时，能够流畅浏览、筛选、翻页并获知有界降级或截断边界，不再触发 5 万行硬报错、静默翻页失败或隐蔽丢数。
- 状态：首访：默认按既有窗口加载问询记录或访问关系图拓扑并建立读水印；空：当前时间窗与筛选条件下无匹配记录或访问边时展示空态说明并引导放宽筛选或调整窗口；加载：列表与筛选计数或拓扑聚合独立加载，计算期间展示局部加载态且不阻塞页面交互；错误：时间窗超 31 天等不可重试 400 错误在顶部横幅展示中文原因与快捷收缩时间窗动作，并暂停自动轮询、不静默重试；0 条：统计结果为 0 条时展示零计数并保留分页与筛选区，不误报接口异常；成功：30 天超过 5 万行窗口的问询与调用列表、翻页及原生筛选计数均正常返回并保持跨页一致；部分：遇到不可 SQL 直推的派生筛选触及扫描预算、单个筛选计数超时、或访问关系图触发 2,000 条明细或 24 列节点上限时，以温和弱提示条披露有界降级或截断计数，不以整页错误阻断主视图。
- 主动作：筛选条件与时间窗变更即自动查询（无独立查询按钮）；顶部错误横幅内的「切回 7 天」与分页按钮沿用次级样式，各 action group 最多一个 primary，本条不做新页面、不做新一级或二级导航、不放开无界全表内存加载。
- 决定信息：管理员依据当前生效时间窗、记录总数或有界扫描标记、筛选计数可用状态、错误横幅提示及访问关系图截断计数决定翻页、收缩时间窗或缩小筛选范围。
- 术语：已登记（访问日志、问询记录、调用流水、访问关系图、时间窗、接入类别、事件循环、探针）。
- 台账：无新台账
- 状态维度：时间窗超限（400 `AUDIT_TIME_RANGE_EXCEEDED`）、并发许可耗尽（503 `AUDIT_QUERY_BUSY`）、有界降级结果（200 附带 `partialScan: true` 或单个 facet `status: "unavailable"` 或访问关系图 `truncated: true`）与完整精确结果（200）互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/audit｜首访｜默认窗口加载问询记录或调用流水列表并保存首屏 `readToken` 与冻结筛选参数｜不触发 5 万行硬熔断报错
- E2｜/admin/audit｜空｜时间窗与筛选组合无匹配记录时在列表区展示空态提示｜保留筛选栏供放宽条件
- E3｜/admin/audit｜加载｜切换 30 天或翻页期间列表与筛选计数独立展示局部加载态｜不整页白屏且可中断切换
- E4｜/admin/audit｜错误｜`turnsQuery` 或 `callsQuery` 返回 400 不可重试业务错误或 503 时顶部横幅展示中文原因与快捷切回 7 天按钮｜暂停 30 秒自动轮询且禁止静默重试
- E5｜/admin/audit｜0 条｜筛选命中 0 条时显示共 0 条并保留分页区与筛选器｜不误报系统异常
- E6｜/admin/audit｜成功｜选择 30 天且超过 5 万行时首屏与携带 `readToken` 翻页均正常渲染，筛选计数原生维度正常展示｜跨页不重复不漏行且无 400 报错
- E7｜/admin/audit｜部分｜派生筛选触发有界扫描（`partialScan: true`）或单个筛选计数超预算时展示温和弱提示条｜不把主列表误判为整页失败
- E8｜/admin/audit｜主动作｜时间窗预设切换、筛选变更自动查询、翻页携带首屏 `readToken` 与冻结时间窗｜各按钮组主次关系符合基准页规范
- E9｜/admin/audit｜决定信息｜生效时间窗、总条数或有界扫描说明、筛选计数状态与错误横幅提示｜支持管理员准确判断数据范围与下一步操作
- E10｜/admin/access-map｜首访｜默认窗口通过只读 Worker 加载访问关系图拓扑｜不阻塞主线程与存活探针
- E11｜/admin/access-map｜空｜所选窗口内无已确认访问边时展示空态说明｜引导切换时间窗或检查授权范围
- E12｜/admin/access-map｜加载｜切换 30 天窗口计算拓扑或加载小时明细时展示加载态｜界面保持响应
- E13｜/admin/access-map｜错误｜时间窗非法或并发许可耗尽时展示中文错误提示与重试引导｜保留当前筛选条件
- E14｜/admin/access-map｜0 条｜筛选后命中 0 条小时明细时展示 0 条提示｜不误报异常
- E15｜/admin/access-map｜成功｜30 天超过 5 万行窗口下拓扑与小时明细正常渲染｜无主线程长阻塞与 N+1 查库抖动
- E16｜/admin/access-map｜部分｜小时明细超过 2,000 条或图列节点超过 24 列触发截断（`truncated: true`）时展示可见截断提示与实际和上限计数｜不静默丢数
- E17｜/admin/access-map｜主动作｜时间窗切换与节点下钻交互沿用既有控件组｜不新增导航项或冲突主按钮
- E18｜/admin/access-map｜决定信息｜当前时间窗、节点与边计数、截断标志及上限说明｜支持管理员判别是否为全量或截断视图

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 闭口层级

- 层级：功能合同
- 本条承诺：（1）将 `/admin/audit`（`traceSchema=1`）的 Calls 与 Turns 主列表重构为 SQL 下推过滤与分页（仅对当前页 `<= pageSize` 行执行关联丰富化与 `security.db` 权威投递回查），彻底移除主路径 `TRACE_WINDOW_MAX_ROWS_DEFAULT = 50_000` 硬熔断并根除 `operation_id` 无时间窗 `LIMIT 20000` 静默误判 Bug，同时补齐 `Audit.tsx` 翻页携带 `readToken`、双视图错误横幅与不可重试 400 停轮询；（2）将 `GET /api/admin/audit/facets` 原生维度改为 SQL `GROUP BY` 聚合、派生维度按预算返回既有 `unavailable` 降级语义，并与 Summary 缓存/解耦口径对齐；（3）按 P0 → P1 → P2 波次治理全站同类大窗口全量加载与隐形全表扫描（`/admin/access-map`、`/api/admin/audit/sources`、流式审计导出、`/api/eval/monitor/field`、`/api/admin/governance/overview`、`/admin/audit-reconciliation` 及长尾清理），对截断边界实行显式披露。
- 本条出口：`SC-01`–`SC-14` 全部通过；最低充分夹具档：`lean`（功能等价、边界单测、契约与前端交互臂，复用已有卷）＋ `scale`（2C/2Gi 隔离容器，复用既有 100 万审计行卷 `lucy-w1a-scale_lucy-demo-data`，30 天有效行 ≥ 200,000 行，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；先执行第一梯队 Day-0 核心快验（含真实前台浏览器 1920×1080 与 API 分列计时），绿后再执行第二梯队 5 分钟并发稳态压测。
- 不在本条出口：放宽合理的输入防雪崩上限（提问成本汇总 365 天、评测 YAML 500 用例/2MB、安全候选 `LIMIT 200`、运维 24h 探针窗、`ingress-reconcile` 50,000 行续跑）；改变 `audit.db` / `security.db` 审计写入语义或削弱只读 Worker 安全隔离边界；修改 `P1-62` 全局并发上限（`HEAVY_MAX_RUNNING_TOTAL = 2`）；调整 WebUI 一级/二级导航 IA。
- 上线关系：本条收口不表示可上线。

---

## 1. 背景、源码实证与问题定义

### 1.1 源码实证（Grade A — 直接核对当前 `main` 工作区）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| `F-A1` | `webui/server/admin/audit-inquiry-trace-query-core.ts:1372,2401-2435,2576-2655,2715-2745` | `REQ-0301` 将 `traceSchema=1` 增强读迁入 256MB 堆上限、8s 超时的只读 Worker，但查询核仍采用 `loadCallRows().all()` / `loadTurnsBase().all()` 把全时间窗拉入 Worker 内存再做 JS 过滤与切片分页（`O(window_rows)`），被迫在 `293df476` 将 `TRACE_WINDOW_MAX_ROWS_DEFAULT` 收敛至 `50_000`。客户选择 `30d` 且窗口超过 5 万行时直接返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`。 |
| `F-A2` | `webui/server/admin/audit-inquiry-trace-query-core.ts:2405,2721` | `runTraceTurnsQueryCore` 与 `runTraceFacetsQueryCore` 的 turns 分支执行 `SELECT DISTINCT operation_id FROM access_log WHERE operation_id IS NOT NULL AND id <= ? LIMIT 20000` 时**缺少时间窗过滤**。历史累计超过 20,000 个 `operation_id` 后，最新问询的 `operation_id` 被静默截断，导致 `preparedDeliveryEvaluator` 将其静默误标为 `deliveryOutcome: unknown (legacy)`。 |
| `F-A3` | `webui/src/pages/admin/Audit.tsx:2466-2538,2876-2893`；`audit-inquiry-trace-read.ts:1245,1330` | （1）后端要求 `offset > 0` 必须携带首屏 `readToken`（否则返回 `400 AUDIT_TRACE_QUERY_INVALID`），但 `Audit.tsx` 翻页从未携带 `readToken` 与冻结 `traceRead.filters`；（2）`turnsQuery` 缺少 `retry: false`，且两查询遇到不可重试 `400` 错误仍每 `30_000ms` 持续轮询；（3）顶部错误横幅 `audit-query-error-notice` 仅检查 `callsQuery.error`，未覆盖默认首屏 Tab `turnsQuery.error`，也未包含 `AUDIT_TRACE_WINDOW_TOO_LARGE` / `AUDIT_TRACE_READ_TIMEOUT` / `AUDIT_TRACE_READ_OVERLOADED`。 |
| `F-A4` | `webui/server/proxy/audit.ts:682,722,730-731,771,1347,1359`；`admin/audit.ts:836` | `access_log` **已存在** `call_access_class`、`sql_sent`、`sql_exec`、`response_truncated`、`outcome`、`primary_status` 列及 `idx_al_ts ON access_log(ts)` 索引（SQLite B-Tree 反向扫描天然支持 `ORDER BY ts DESC, id DESC`）；`conversation_turns`/`inferred_turns` 已存在 `inquiry_base_access_class` 列；`inferred_turns(started_at)` 已在 `proxy/audit.ts:1359` 建索引。而 `access_log.delivery_status` 写于 `response_prepared` 之前，不等同于 `security.db` 按 `as-of` 水印结算的 `deliveryOutcome`。 |
| `F-A5` | `audit-inquiry-trace-query-core.ts:2181,2231,2653` | 隐蔽全窗开销：`p95LatencyMs` 在 30 天窗每次请求对 `access_log` 全排序 `ORDER BY duration_ms ASC`；`loadAuthFailures` 无 `LIMIT` 拉全窗再 JS `.slice()`；`runTraceCallsQueryCore` 在主列表响应中同步对全窗 `matchedLites` 执行 `summarizeCalls`。 |
| `F-A6` | `access-map.ts:2425-2457`、`access-map-hourly-detail.ts:129`、`audit.ts:4702-4770,5265,5615`、`zip-store.ts:44-107`、`audit-export-v2.ts:586-625`、`eval/monitor.ts:258-299`、`governance-observability.ts:70,520-555`、`reconciliation.ts:369-370`、`daily-question-kpi.ts:194-201`、`ui-usage.ts:575-580`、`live-tables.ts:86` | 全站同源大窗口与隐形扫描点：（P0）`/admin/access-map` 主线程全窗 `.all()` + 逐 `callId` `resolveTurn()` N+1 及未披露的 2,000/24 截断；`/api/admin/audit/sources` 无时间窗全表扫描 `access_log LEFT JOIN access_log_sources`；（P1）审计导出 v1 10,000 行 413 阻断、问询导出 `paginate: false`、`/api/admin/audit/export-pack-v2` 无分页 `.all()` 且 `buildStoredZip` 全内存拼装；`/api/eval/monitor/field` 365 天无 `GROUP BY` 全量拉回 JS `clientFamily()` 聚合；`/api/admin/governance/overview` `p95ByUser` 主线程窗口函数全排序且 `MAX_HOURS = 720` 静默截断；`/admin/audit-reconciliation` 无分页 `.all()`；（P2）`daily-question-kpi.ts` `reportedSessions` 无时间窗扫全表、`ui-usage.ts` JS 分桶、`live-tables.ts` 万表硬上限。 |

---

## 2. 目标与非目标

### 2.1 目标
- **G1（消除 5 万行天花板与翻页缺陷）**：`/admin/audit`（`traceSchema=1`）的 `calls` 与 `turns` 主列表内存复杂度从 `O(window_rows)` 降至 `O(pageSize)`，在 31 天时间窗内无论行数超过 5 万、20 万还是 100 万，首屏与携带 `readToken` 翻页均返回 `200`，不再触发 `AUDIT_TRACE_WINDOW_TOO_LARGE` 或前端翻页 `400 AUDIT_TRACE_QUERY_INVALID`。
- **G2（修复静默正确性缺陷）**：彻底根除 `LIMIT 20000` `operation_id` 无时间窗截断 Bug，交付态回查严格限定于当前页/流式批记录，并保持 `REQ-0220` `as-of` 水印语义 100% 不变。
- **G3（统计解耦与标准降级）**：`GET /api/admin/audit/facets` 8 个既定维度中 7 个原生/可联表维度走 SQL `GROUP BY`，`deliveryState` 走有界预算并复用既有 `status: "unavailable"` 契约；`p95LatencyMs` 与 Calls Summary 解耦/缓存，永不拖垮主列表或主线程。
- **G4（全站大窗口分波闭环）**：按 P0 → P1 → P2 分波消除已识别的全窗 `.all()`、N+1 查库、全内存 ZIP 拼装与无窗全表扫描；对合理截断边界实施显式披露。

### 2.2 非目标
- 不放宽输入防雪崩上限：`question-cost-summary.ts`（365 天，已走 SQL 聚合 + `LIMIT 101`）、`eval/suite-schema.ts`（500 用例 / 2 MB）、`eval/security-candidates.ts`（`LIMIT 200`）、`ops/probes/diagnose.ts`（24h）、`ops/probes/wiki-inventory.ts`（2,000 行）、`proxy/ingress-reconcile.ts`（50,000 行显式 `pending` 续跑）。
- 不修改 `audit.db` 与 `security.db` 的既有审计写入语义、不削弱只读 Worker 安全隔离边界（严禁将 HMAC 密钥或 `SecurityStore` 写句柄传入 Worker）、不修改 `P1-62` 全局并发上限（`HEAVY_MAX_RUNNING_TOTAL = 2`、`HEAVY_MAX_RUNNING_PER_CLASS = 1`）。
- 不改变 `/admin/audit`、`/admin/access-map`、`/admin/usage` 等页面的导航 IA 与一级/二级菜单结构。

---

## 3. 核心架构与行为合同

### 3.1 `/admin/audit` Calls 视图（`runTraceCallsQueryCore`）
1. **SQL 下推过滤与分页（默认快路径）**：
   - 时间窗（`since`/`until`）、只读事务快照水印（`id <= watermark.maxCallId`）及全部原生表列筛选——包括 `buildCallsWhere` 既有条件以及 `access_log` **已有列**（`call_access_class`、`outcome`/`primary_status`、`response_truncated`、`sql_sent`、`sql_exec`）——必须全部下推至 SQLite `WHERE` 子句；`questionState` 筛选通过 `LEFT JOIN conversation_turns` 下推至 SQL。
   - 列表查询采用 `ORDER BY ts DESC, id DESC LIMIT @limit OFFSET @offset`（利用既有 `idx_al_ts` 反向扫描），单次仅取当前页 `<= limit` 行（默认 50，上限 500）。
   - 问询归属反查（`attachInquiryAttribution`）、`security.db` 只读交付态回查（`preparedDeliveryEvaluator`）与 DTO 投影**仅对当前页命中的 `<= limit` 行**执行；若页内极少数行命中 `futureOnly`（`firstSeq > maxLedgerSeq`），按需向后补读缺口行以确保页满（或耗尽窗口）。
   - `loadAuthFailures` 同步改为 SQL `ORDER BY ts DESC, id DESC LIMIT @limit OFFSET @offset` + 独立 `COUNT(*)`，消除无 `LIMIT` 全窗加载。
   - 精确单步详情模式（`wantsStep === true`）直接按主键 `id = @stepEventId AND id <= @maxCallId` 单行查询并验证筛选条件，复杂度 `O(1)`。
2. **不可直推派生筛选（`deliveryState`）的有界流式批扫**：
   - `deliveryState` 依赖跨库 `security.db` + 内存 `liveOperationIds` + `as-of` 水印，**禁止将其物化为破坏水印一致性的写入期静态列**（见 `OQ-1`）。
   - 当请求携带 `deliveryState` 筛选时，禁止一次性 `.all()` 全窗加载；改为按 `(ts DESC, id DESC)` keyset 游标分批读取（每批 `BATCH_SIZE = 500`–`1,000` 行），逐批做批量 `security.db` 交付态评估与过滤，凑满 `offset + limit` 行即提前退出。
   - 设定单次流式扫描预算（默认上限 `MAX_STREAM_SCAN_ROWS = 50_000` 行或 `MAX_STREAM_SCAN_MS = 4_000` ms，可环境变量覆写）：触及预算时返回已收集到的当前页并附带增量可选字段 `partialScan: true`、`hasMore: true`、`totalExact: false`、`scannedRows`，**绝不返回 400 阻断整页**。
3. **总数与 Summary 口径**：
   - SQL 快路径：走索引 `COUNT(*)` 返回精确 `total` 与 `totalExact: true`。
   - 流式扫描路径：返回已命中上界估算值与 `totalExact: false`、`hasMore`，禁止为算精确 `total` 强扫全窗。
   - Calls 主列表响应中的 `summary` 字段在 SQL 快路径下改为单次 SQL 聚合（或当未请求汇总/超预算时复用 `audit_summary` 30s TTL 缓存，超时降级返回 `summaryDegraded: true`），不再在 JS 内存中遍历全窗 `matchedLites`。
4. **移除 5 万行硬熔断**：
   - Calls 主列表移除 `assertTraceWindowWithinCap` 5 万行硬拦截；统一以 `AUDIT_MAX_WINDOW_DAYS = 31` 为时间窗硬边界（精确数字 `eventId` 深链豁免保持不变）。

### 3.2 `/admin/audit` Turns 视图（`runTraceTurnsQueryCore`）与 `LIMIT 20000` 修复
1. **SQL 侧分页与排序键冻结**：
   - 复用并扩展 `audit.ts` 中 `listAuditTurnEntriesPagedSql`（`REQ-0153`）模式：在 SQL 层以 `conversation_turns UNION ALL inferred_turns` 完成时间窗过滤（`created_at` / `started_at`）、水印上界（`inquiry_no IS NULL OR inquiry_no <= @maxInquiryNo`）、`user_id`、`source`、`turnId`/`key`、`q`（文本检索）、`inquiryKind`、`questionState` 与 `accessClass`（`inquiry_base_access_class` 结合 `EXISTS (SELECT 1 FROM access_log ... WHERE call_access_class = 'probe')`）及调用维原生列筛选（`EXISTS` 半连接 `access_log` 匹配 `tool`/`outcome`/`truncated`/`sql_sent`/`sql_exec`/`tableSearch`）的过滤，并执行 `ORDER BY started_at DESC, id DESC LIMIT @limit OFFSET @offset`。
   - **排序键冻结**：SQL 分页统一以 `conversation_turns.created_at` 与 `inferred_turns.started_at` 配合 `id DESC` 作为稳定排序键，保证跨页翻页不漂移；仅对当前页命中的 `<= limit` 条问询批量反查关联 `access_log`、`access_log_sources` 与 `security.db` 交付事件。
   - 当请求包含不可 SQL 直推的 Turns 派生筛选（`shape` 或 `deliveryState`）时，沿用 §3.1 同构的有界流式批扫（按问询每批 200–500 条分批丰富化，凑满 `offset + limit` 即止，超预算返回 `partialScan: true`、`hasMore: true`、`totalExact: false`）。
2. **根除 `LIMIT 20000` 静默 Bug**：
   - 彻底删除 `audit-inquiry-trace-query-core.ts:2405,2721` 无时间窗过滤的 `SELECT DISTINCT operation_id FROM access_log WHERE operation_id IS NOT NULL AND id <= ? LIMIT 20000`。
   - 改为仅收集当前页（或流式批）关联 `access_log` 中的非空 `operation_id` 集合，分块 `IN (...)` 精确查询 `security.db` 与 `security_operation_projection`；当历史库存在 > 20,000 个 `operation_id` 时，最新问询 `deliveryOutcome` 仍 100% 准确。
3. **关联聚合字段去全窗扫描**：
   - `hiddenCounts`、`kindCounts`、`summary`（`reportedCount`/`inferredCount`/`reportedShare`）在 SQL 快路径下改为 SQL `GROUP BY` / `COUNT` 直接聚合（内存 `O(1)`）；流式扫描路径下按已扫集合或有界预算降级标记。
   - `p95LatencyMs(database, windowHours, asOfMs)` 改为带 30s TTL 缓存（按 `windowHours` 缓存，且配合预算/超时降级，不再在 30 天 20 万行下每次请求同步排序全窗 `duration_ms`）。
4. **时间窗校验对齐**：
   - `GET /api/admin/audit/turns` 补齐 `AUDIT_MAX_WINDOW_DAYS = 31` 校验（超限返回 `400 AUDIT_TIME_RANGE_EXCEEDED`），与 `GET /api/admin/audit` 口径一致；对携带 `readToken` 的续页请求及精确 `turnId`/`key` 深链保持豁免。

### 3.3 Facets 解耦与既有契约对齐（`runTraceFacetsQueryCore`）
1. **严格沿用既有 8 维单 facet 契约**：
   - `GET /api/admin/audit/facets` 保持既有入参（`traceSchema=1`、`view=calls|turns`、`facet ∈ TRACE_FACET_NAMES`、`readToken` 及规范化 `filters`）与响应信封 `TraceReadFacetResponse`（`status: "ready" | "unavailable"`、`values`、`reason`、`observedAt`）。
   - 移除 facets 路径的 5 万行 `assertTraceWindowWithinCap` 硬拦截。
2. **SQL `GROUP BY` 优先 + 派生维度有界降级**：
   - **Calls 视图**：`accessClass`（`call_access_class`）、`outcome`（`outcome`/`primary_status`）、`tool`、`truncated`（`response_truncated`）、`sqlSent`（`sql_sent`）、`sqlExec`（`sql_exec`）6 维直接走 SQL `GROUP BY`（内存 `O(distinct_values)`）；`questionState` 通过 `LEFT JOIN conversation_turns` 走 SQL `GROUP BY`；仅 `deliveryState` 走有界预算流式扫描（严守 `TRACE_FACET_BUDGET_MS = 2_000` 与扫描行上限）。
   - **Turns 视图**：在无 `shape`/`deliveryState` 过滤条件下，`accessClass`、`questionState` 及调用关联维度通过 SQL `GROUP BY` / 半连接聚合计算；当涉及 `deliveryState` 或 `shape` 派生计算时，在单次 `TRACE_FACET_BUDGET_MS = 2_000` 预算内分批计算。
   - 超时或超扫描预算时，仅该 facet 返回 `200` + `{ status: "unavailable", values: null, reason: "timeout" | "budget_exceeded" }`，不影响其余 7 个维度与主列表正常展示。

### 3.4 SQLite 索引现状与平滑升级（`audit.ts` & `proxy/audit.ts`）
1. **复用既有索引，不建冗余索引**：
   - 核实 `idx_al_ts ON access_log(ts)` 与 `idx_it_started ON inferred_turns(started_at)` 已存在；SQLite B-Tree 反向扫描直接覆盖 `ORDER BY ts DESC, id DESC` 与 `ORDER BY started_at DESC, id DESC`，**不新增冗余 `idx_al_ts_id_desc`**。
2. **精确补齐缺失索引**：
   - `idx_ct_created ON conversation_turns(created_at)`（表体积远小于 `access_log`，启动幂等创建，支撑 Turns 时间窗分页）；
   - 确保 `admin/audit.ts` 与 `proxy/audit.ts` 均幂等持有 `idx_it_started ON inferred_turns(started_at)`；
   - 新增组合索引 `idx_al_access_class_ts ON access_log(call_access_class, ts)`（按已裁定 `OQ-2` 方案 A，由后台维护 Worker 非阻塞错峰创建）。
3. **大库冷启动护栏（已裁定 `OQ-2` 方案 A）**：
   - SQLite `CREATE INDEX` 持有写锁且同步执行会阻塞主线程事件循环与 `readyz`。对 100 万行存量库，新增 `access_log(call_access_class, ts)` 索引**严禁在主进程 HTTP 监听前同步阻塞执行**，统一在后台维护 Worker 非阻塞错峰创建并记录耗时日志；索引未就绪前，查询自动优雅回退既有 `idx_al_ts` 反向扫描。

### 3.5 前端翻页令牌、错误横幅与轮询收敛（`Audit.tsx` & `AuditTrace.tsx`）
1. **修复翻页缺少 `readToken` 缺陷（关键）**：
   - `Audit.tsx` 在 `turnsQuery` 与 `callsQuery` 首屏（`page === 0`）成功返回 `traceRead` 后，缓存当前筛选轮次对应的 `{ readToken, canonicalFilters }`；
   - 当用户点击「下一页 ›」或「‹ 上一页」且 `page > 0` 时，自动在请求查询串中携带 `readToken` 及 `traceRead.filters` 中冻结的规范化 `since`/`until`；
   - 任一筛选条件、时间窗或 Tab 变更时，重置 `page = 0` 并清空缓存的 `readToken`；
   - 当翻页收到 `409 AUDIT_READ_VIEW_EXPIRED` 或 `AUDIT_READ_VIEW_INVALIDATED` 时，展示明确中文提示「访问日志已更新，请刷新以重新加载第 1 页」并提供一键刷新重置至第 1 页，不陷入死循环。
2. **止血前端无效重试与轮询风暴**：
   - `turnsQuery` 补齐 `retry: false`（与 `callsQuery` 对齐）；
   - 当 `turnsQuery` 或 `callsQuery` 遇到不可重试的 `400` 业务错误（`ApiError` 且 `status === 400` 或 `retryable === false`）时，自动暂停 `30_000ms` `refetchInterval` 轮询，直至用户修改筛选条件、时间窗或手动点击重试。
3. **双视图错误横幅与降级弱提示**：
   - 顶部错误横幅 `audit-query-error-notice` 同时覆盖当前激活 Tab 的 `turnsQuery.error` 与 `callsQuery.error`（不再只看 `callsQuery.error`）；
   - 覆盖全部已知业务错误码（`AUDIT_TIME_RANGE_EXCEEDED`、`AUDIT_TRACE_WINDOW_TOO_LARGE`、`AUDIT_TRACE_QUERY_INVALID`、`AUDIT_QUERY_BUSY`、`AUDIT_TRACE_READ_TIMEOUT`、`AUDIT_TRACE_READ_OVERLOADED`），展示规范中文说明，并在时间窗超限时提供一键「切回 7 天」按钮；
   - 当列表响应带 `partialScan: true` 时，展示温和的弱提示条（如「当前筛选已达单次扫描预算，仅展示已命中的有界结果，可缩小时间范围或补充筛选条件」）；`AuditTrace.tsx` 的 facet 面板同步把 `budget_exceeded` 映射为中文「超出扫描预算」。
4. **DTO 向后兼容**：
   - 旧版 `traceSchema=1` 字段保持 100% 兼容，新增字段均为可选：`totalExact?: boolean`、`partialScan?: boolean`、`hasMore?: boolean`、`scannedRows?: number`。

### 3.6 全站大窗口与隐形扫描治理合同（Wave 3–4）
1. **P0 — `/admin/access-map`（`admin/access-map.ts:2405-2470`、`access-map-hourly-detail.ts:129`、`AccessMap.tsx`）**：
   - 消除 JS 循环内对每个 `callId` 逐条调用 `resolveTurn()` 的 N+1 查库，改为批量 SQL `LEFT JOIN` / 分块 `IN (...)` 一次性解析关联问询与 `inquiryKind`；
   - 将访问关系图时间窗读查询与 `banded` 守恒聚合整体迁入受 `P1-62` 并发许可保护的只读 Worker（与主线程事件循环隔离），确保 30 天 >50,000 行下 `/api/livez` P99 < 200ms；
   - 当小时明细命中 `ACCESS_MAP_DETAIL_MAX_LIMIT = 2000` 或列节点命中 `COLUMN_NODE_CAP = 24` 时，在 API 响应中显式返回 `truncated: true` 及实际总数/上限计数，前端 `/admin/access-map` 展示可见截断提示。
2. **P0 — `/api/admin/audit/sources`（`admin/audit.ts:4702-4770`）**：
   - 移除无时间窗全表扫描；强制接受时间窗参数（默认 30 天，上限 31 天，响应回显 `effectiveWindow`）；
   - 保持 `{ connections, schemas, tables }` 完整计数（`calls`、`denied`）与无 `access_log_sources` 历史行的 `access_log.tables` 窗内回退语义不变；主体聚合改为 SQL `GROUP BY` 走 `access_log_sources` 索引 + 30s TTL 缓存 + 只读 Worker 隔离。
3. **P1 — 审计导出统一流式化（`audit.ts`、`audit-export-v2.ts`、`zip-store.ts`）**：
   - **CSV 类导出**（`/api/admin/audit/turns/export`、`/api/admin/audit/export`）：改为按 keyset 游标分块（每批 1,000–2,000 行）HTTP chunked 流式输出，移除问询导出 `paginate: false` 全量加载；
   - **ZIP 证据包导出**（v1 `/api/admin/audit/export-pack`、v2 `/api/admin/audit/export-pack-v2`、`/api/admin/audit/export-inquiry-pack`）：改造 `zip-store.ts` 支持流式写临时文件/流式 ZIP（逐批写入记录并增量计算 CRC32 与 SHA-256，末段写入 `manifest.json` 与 Central Directory，再通过 `fs.createReadStream` 响应并清理临时文件），移除 v1 10,000 行硬截断；保留 64 MiB 体积保护上限（超限返回 `413` 与按时间切片指引）及 v2 `as-of S` 完整性证明语义不变。
4. **P1 — 评测监控、治理总览与审计对账**：
   - `/api/eval/monitor/field`（`eval/monitor.ts:258-299`）：改为 SQL `GROUP BY user_agent, outcome` 返回少量 distinct 聚合行后，再在 JS 层通过既有 `clientFamily()` 折叠为 3 个固定桶（`脚本客户端`/`对话客户端`/`其他`），结果与原逻辑 100% 等价；
   - `/api/admin/governance/overview`（对应页面 `/admin/usage`，`governance-observability.ts:70,520-555`）：`p95ByUser` 迁入只读 Worker 或加短期 TTL 缓存（≥ 30s）避免主线程窗口函数全排序；当调用方传入 `hours > 720` 时在响应体显式标记 `windowClamped: true, effectiveHours: 720`；
   - `/admin/audit-reconciliation`（`reconciliation.ts:369-370`、`audit-reconciliation-routes.ts:89,196`）：`selectAccessLogRows` 与 `collectUnplaceableRows` 改为 keyset 分批游标拉取与流式 `as-of S` 证明，避免大窗口单次 `.all()` 内存暴涨。
5. **P2 — 长尾清理**：
   - `daily-question-kpi.ts:194-201`：`reportedSessions` 改用时间窗限定或 `EXISTS` 半连接，消除全表扫描历史 `conversation_turns`；
   - `ui-usage.ts:575-580`：`ui_page_views` 原始 `ts` 列改为 SQL `strftime` 分桶聚合；
   - `live-tables.ts:86`、`schema-structure.ts:215`、`admin/live-discovery.ts:71,405`：支持按 schema/库名分页或按需懒加载入口，缓解超万表数仓 `TABLE_LIST_TOO_LARGE` 阻断。

---

## 核心流程（伪代码）

```text
// 1. Calls 视图 SQL 下推分页 + 派生筛选有界流式扫（runTraceCallsQueryCore）
function runTraceCallsQueryCore(input):
  in auditDb.transaction(() => {
    watermark = resolveCoreWatermark(auditDb, input)          // fresh 建水印 / token 校代次
    if input.wantsStep:
      return fetchSingleStepById(auditDb, reader, input.stepEventId, watermark)

    where = buildCallsSqlWhere(auditDb, input.filters, watermark) // 含 call_access_class/outcome/truncated/sql_sent/sql_exec/questionState
    needsStream = hasUnpushableFilter(input.filters)          // 仅 deliveryState 等跨库水印派生条件

    if !needsStream:
      total = queryCount(auditDb, where)                      // 索引 COUNT(*), totalExact = true
      pageRows = queryPage(auditDb, where, "ORDER BY ts DESC, id DESC", input.limit, input.offset)
      enriched = enrichCurrentPageOnly(auditDb, reader, pageRows, watermark, input.liveOperationIds)
      // 若页内存在极少数 futureOnly 行，按 keyset 向后补齐至 limit 行
      authFailures = queryAuthFailuresPaged(auditDb, input.filters, watermark, input.limit, input.offset)
      summary = resolveCallsSummarySqlOrCache(auditDb, where, input.filters)
      return { total, totalExact: true, partialScan: false, entries: merge(enriched, authFailures), summary, traceRead }

    // 不可直推派生筛选：有界流式批扫（严禁全窗 .all()）
    matched = []; scanned = 0; cursor = null; partialScan = false; hasMore = false
    while matched.length < input.offset + input.limit + 1:
      if scanned >= MAX_STREAM_SCAN_ROWS || elapsedMs() >= MAX_STREAM_SCAN_MS:
        partialScan = true; hasMore = true; break
      batch = queryKeysetBatch(auditDb, where, cursor, BATCH_SIZE = 500)
      if batch.length == 0: break
      scanned += batch.length
      cursor = lastKey(batch)
      lites = enrichBatchWithReadonlySecurityDb(auditDb, reader, batch, watermark, input.liveOperationIds)
      for item in lites:
        if matchesDerivedFilters(item, input.filters):
          matched.push(item)
    pageItems = matched.slice(input.offset, input.offset + input.limit)
    hasMore = hasMore || matched.length > input.offset + input.limit
    return { total: matched.length, totalExact: !partialScan, partialScan, hasMore, scannedRows: scanned, entries: pageItems, ... }
  })

// 2. Turns 视图 SQL 分页 + 当前页 operation_id 精确回查（根除 LIMIT 20000）
function runTraceTurnsQueryCore(input):
  in auditDb.transaction(() => {
    watermark = resolveCoreWatermark(auditDb, input)
    needsStream = hasTurnsDerivedFilter(input.filters)        // shape / deliveryState
    if !needsStream:
      sqlSpec = buildTurnsUnionSql(auditDb, input.filters, watermark)
      total = queryCount(auditDb, sqlSpec)
      pageKeys = queryPage(auditDb, sqlSpec, "ORDER BY started_at DESC, id DESC", input.limit, input.offset)
      // 仅对当前页 <= limit 条问询反查关联 calls 与 operation_id（彻底删除全表 LIMIT 20000）
      linkedCalls = loadLinkedCallsForTurns(auditDb, watermark.maxCallId, pageKeys)
      pageOpIds = collectUniqueNonNullOperationIds(linkedCalls)
      evaluator = preparedDeliveryEvaluator(auditDb, reader, pageOpIds, watermark, input.liveOperationIds)
      entries = buildTurnEntries(pageKeys, linkedCalls, evaluator, cachedP95Ms)
      { hiddenCounts, kindCounts, summary } = queryTurnAggregatesSql(auditDb, input.filters, watermark)
      return { total, totalExact: true, partialScan: false, entries, kindCounts, summary, traceRead }
    else:
      return runTurnsBoundedStreamScan(auditDb, reader, input, watermark)
  })

// 3. Facets SQL GROUP BY + 有界降级（runTraceFacetsQueryCore）
function runTraceFacetsQueryCore(input):
  deadline = now() + TRACE_FACET_BUDGET_MS
  if isSqlGroupableFacet(input.view, input.facet, input.filters):
    values = queryFacetGroupBySql(auditDb, input.view, input.facet, input.filters, input.watermark)
    return validateCardinality(values)                        // O(distinct), 无 5 万行拦截
  return runBoundedFacetScan(auditDb, reader, input, deadline) // 超预算 -> { status: "unavailable", reason: "budget_exceeded" | "timeout" }

// 4. 前端翻页 readToken 绑定与 400 停轮询（Audit.tsx）
onFilterOrWindowOrTabChange():
  setPage(0)
  clearCachedReadToken()
  resumePollingIfNotPaused()

buildListQueryParams(page, cachedReadToken):
  if page > 0 && cachedReadToken != null:
    return { ...cachedReadToken.canonicalFilters, readToken: "<cached_read_token>", limit: 50, offset: page * 50, traceSchema: "1" }
  return { ...currentFilters, limit: 50, offset: 0, traceSchema: "1" }

useQuery({
  retry: false,
  refetchInterval: (query) => {
    if refreshPaused: return false
    if isNonRetryableBusinessError(query.state.error): return false   // 400 停止 30s 轮询
    return 30_000
  }
})

// 5. Wave 3 流式 ZIP 证据包（export-pack / export-pack-v2）
async function streamExportZipPack(db, filter, maxBytes = 64 MiB):
  tmpFile = createTempZipFile()
  writer = createStreamingZipWriter(tmpFile, maxBytes)        // 写入超 64 MiB 立即中止 -> 413
  cursor = null
  while (batch = fetchAccessLogKeysetBatch(db, filter, cursor, 1500)).length > 0:
    projected = projectAttributionAsOfS(db, batch, upperSeq)
    writer.appendCsvChunk("audit.csv", projected)             // 增量更新 CRC32 与 SHA-256
    cursor = lastKey(batch)
  writer.appendJson("manifest.json", buildManifestWithProof(writer.sha256("audit.csv")))
  await writer.finalizeCentralDirectory()
  reply.stream(fs.createReadStream(tmpFile)).on("close", () => unlinkSafe(tmpFile))
```

---

## 4. 验收标准（SC-01 至 SC-14）

| 编号 | 验收条款 | 验证方式 |
| --- | --- | --- |
| `SC-01` | `/admin/audit`（`traceSchema=1`）Calls 视图在 30 天窗口含 >50,000 行（`scale` 档 ≥ 200,000 行）时首屏与携带 `readToken` 翻页均返回 `200`，不再返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`；小窗口下与旧实现黄金逐行等价，`loadAuthFailures` 走 SQL 分页 | Vitest 黄金等价单测 + `scale` Docker |
| `SC-02` | `/admin/audit`（`traceSchema=1`）Turns 视图在 30 天窗口含 >50,000 行调用时首屏与翻页均返回 `200`，Worker 内存峰值与窗口总行数解耦（堆 ≤ 256MB），`p95LatencyMs` 不再每次全排序 30 天行 | Vitest + `scale` Docker |
| `SC-03` | 当 `access_log` 历史累计 `DISTINCT operation_id > 20,000` 时，最新问询的 `deliveryOutcome` 仍 100% 准确，零静默 `unknown (legacy)` 误判 | Vitest 边界单测（构造 ≥ 20,500 条历史 `operation_id`） |
| `SC-04` | `readToken` 跨页分页在并发写入期间结果集不重复、不漏行；`Audit.tsx` 翻页正确携带首屏 `readToken` 与冻结时间窗；`AUDIT_MAX_WINDOW_DAYS = 31` 在 `/api/admin/audit` 与 `/api/admin/audit/turns` 行为一致（精确深链与带 `readToken` 续页豁免） | Vitest 契约与水印回归 + 前端组件单测 |
| `SC-05` | `GET /api/admin/audit/facets`（8 维既定契约）中 7 个原生/可联表维度全走 SQL `GROUP BY`，在 30 天 ≥ 200,000 行下返回 `200 ready` 且与 SQL 真值一致；`deliveryState` 等派生维度超预算时返回 `200` + `status: "unavailable", reason: "timeout" \| "budget_exceeded"` 不阻断主列表 | Vitest + `scale` Docker |
| `SC-06` | `scale` 档（100 万审计行，2C/2Gi 容器）1–4 名管理员并发访问 `/admin/audit` 30 天视图（`calls` + `turns` + `facets`），`/api/livez` P99 < 200ms，无主进程或 Worker OOM/重启 | `scale` Docker Day-0 + 第二梯队 5 分钟稳态压测 |
| `SC-07` | 前端 `Audit.tsx`：`turnsQuery` 与 `callsQuery` 均设 `retry: false`；收到不可重试 `400` 业务错误后停止 `30_000ms` 自动轮询；`audit-query-error-notice` 同时覆盖 `turnsQuery.error` 与 `callsQuery.error` 并展示中文提示与快捷收缩按钮；`partialScan: true` 展示弱提示条 | Vitest 组件测 + 真实前台 Chrome（1920×1080）实测 |
| `SC-08` | `/admin/access-map` 在 30 天 ≥ 200,000 行下迁入受 `P1-62` 保护的只读 Worker 且消除 N+1 `resolveTurn()` 查库，`/api/livez` P99 < 200ms；2,000 条小时明细或 24 列节点截断在响应（`truncated: true`）与 UI 显式披露 | Vitest 查询次数断言 + `scale` Docker + 真实前台 Chrome |
| `SC-09` | `/api/admin/audit/sources` 消除无窗全表扫描，保留 `{ connections, schemas, tables }` 完整计数与窗内历史回退，100 万历史行库下 P95 < 200ms | Vitest `EXPLAIN QUERY PLAN` + `scale` Docker |
| `SC-10` | CSV 导出（`/api/admin/audit/turns/export` 等）与 ZIP 证据包（v1 `export-pack`、v2 `/api/admin/audit/export-pack-v2`、问询导出）改为游标分块流式写出（ZIP 流式写临时文件），>10,000 行（且未超 64 MiB）返回 `200` 且主进程 RSS 增量有界；超 64 MiB 返回 `413` 与按时间切片指引 | Vitest + `scale` Docker |
| `SC-11` | `/api/eval/monitor/field` 改为 SQL `GROUP BY user_agent, outcome` + JS `clientFamily()` 折叠，365 天大窗下结果与原 JS 逐行统计 100% 一致 | Vitest 等价单测 |
| `SC-12` | `/api/admin/governance/overview`（`/admin/usage`）的 `p95ByUser` 不阻塞主线程且 `hours > 720` 时显式返回 `windowClamped: true, effectiveHours: 720`；`/admin/audit-reconciliation` 大窗口分批游标拉取与流式 `as-of S` 证明无内存暴涨 | Vitest + `scale` Docker |
| `SC-13` | P2 长尾清理：`daily-question-kpi.ts` `reportedSessions`、`ui-usage.ts` SQL `strftime` 分桶、`live-tables.ts` / `schema-structure.ts` / `live-discovery.ts` 按 schema 分页/懒加载全部通过单测且结果等价 | Vitest 回归 |
| `SC-14` | 零安全与权限回归：只读 Worker 保持 `{ readonly: true }`、不持有 HMAC 密钥或 `SecurityStore` 写句柄；既有 `audit-inquiry-trace-contract.test.ts`、`audit-inquiry-trace-watermark.test.ts`、`req0301-audit-trace-read-worker.test.ts` 100% 绿灯 | Vitest 全量回归 |

---

## 5. 已裁定开放问题（2026-12-25 委托人全部拍板关闭）

| 编号 | 议题 | 正式裁定（2026-12-25 委托人批准） | 状态 |
| --- | --- | --- | --- |
| `OQ-1` | 不可直推派生筛选（`deliveryState`、`shape`）的处理策略？ | **采纳方案 A**：`call_access_class`/`sql_sent`/`sql_exec`/`response_truncated` 直接复用现有列 SQL 下推，不新增重复列；`deliveryState` 与 `shape` 走有界流式批扫（每批 500–1,000 行，超预算返回 `partialScan: true`），100% 保持 `REQ-0220` `as-of` 水印语义，不静态物化 `delivery_outcome`。 | **已关闭** |
| `OQ-2` | 存量百万行库新增索引的建索引时机？ | **采纳方案 A**：复用既有 `idx_al_ts` 反向扫描（不建冗余 `idx_al_ts_id_desc`）；小表索引（`conversation_turns(created_at)`、`inferred_turns(started_at)`）启动幂等创建；百万行 `access_log(call_access_class, ts)` 由后台维护 Worker 非阻塞错峰创建并记录耗时，未就绪前优雅回退 `idx_al_ts`，保护 `readyz` 不超时。 | **已关闭** |
| `OQ-3` | Wave 1–4 合入拆批策略？ | **采纳方案 A**：同一 `REQ-0314` 下按三批串行 PR 合入 `v0.45.0`——PR1（Wave 1–2：`/admin/audit` SQL 分页、去 5 万行上限、修 `LIMIT 20000` 与前端 `readToken` 翻页）→ PR2（Wave 3：P0/P1 全站治理）→ PR3（Wave 4：P2 长尾清理）。 | **已关闭** |

---

## 6. 风险与回退边界

- **索引与兼容回退**：小表新增索引与可选大表索引均为幂等 `CREATE INDEX IF NOT EXISTS`，不破坏既有表结构与历史行可读性；紧急回退代码时旧版二进制可无缝直读 `audit.db`。
- **等价性门禁**：改造 `runTraceCallsQueryCore` / `runTraceTurnsQueryCore` / `runTraceFacetsQueryCore` 期间，以 `lean` 夹具运行新旧双实现黄金对比测试，确保过滤语义、排序稳定性、`as-of` 交付态与 `readToken` 水印零回归。
- **性能与内存红线**：不以放宽 Worker 256MB 堆上限或拉长探针超时掩盖问题；ZIP 证据包采用流式写临时文件并严守 64 MiB 上限与清理守恒；所有规模结论以 2C/2Gi 100 万行 `scale` 隔离容器实测为准。

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 管理员在 `/admin/audit`、`/admin/access-map`、`/api/admin/audit/sources` 或大窗口导出时触发主线程全窗扫描/N+1/内存尖峰，存在拖慢事件循环与 `/api/livez` 抖动连带影响 MCP 问数的风险 | 审计主列表下推 SQL 分页、访问关系图迁入受 `P1-62` 保护的只读 Worker、导出流式化，2C/2Gi 并发下 `/api/livez` P99 < 200ms 且无 OOM 重启，问数主路径免受管理端大窗口查询干扰 | `P1·问数面 ↑／P1·报告面 ＝` | `SC-06`、`SC-08`、`SC-09`、`SC-10`；未触碰 Live Report 渲染路径 | — |
| P2 治理方 | `/admin/audit` 切至 `30d` 且超 5 万行时直接报 `400 AUDIT_TRACE_WINDOW_TOO_LARGE` 整页不可用；点「下一页」因前端缺 `readToken` 报 400；历史 `operation_id` 超 2 万后交付态静默误标 `unknown`；`/admin/access-map` 超 2,000 条/24 列静默截断 | 30 天超过 5 万行甚至 20 万行均可正常打开、筛选与跨页翻页；最新问询 `deliveryOutcome` 零静默误判；错误横幅双视图可见并停止无效轮询；访问关系图截断与有界扫描均显式披露 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-01`–`SC-05`、`SC-07`、`SC-08`、`SC-10`；未触碰语义建模编辑路径 | — |
| P3 运维方 | 百万行审计库下 `/api/admin/audit/sources`、大窗口导出、对账与评测监控存在主线程内存暴涨与慢查询风险；`/admin/audit` 报错后前端持续每 30 秒轮询制造无效负载 | 全站大窗口接口完成 SQL 聚合、Worker 化或流式分块改造，只读 Worker 安全边界不变，`/api/livez` 稳定 < 200ms，不可重试 400 自动停轮询 | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-06`、`SC-09`–`SC-14`；不改持久化写入语义与容器部署形态 | — |
| P4 管理层 | 依赖治理总览（`/admin/usage`）与评测监控结果稳定性；不直接调用底层审计分页接口 | 数据与指标统计口径 100% 保持不变，大窗口查询稳定性提升 | `＝` | `SC-11`、`SC-12`、`SC-13`；未改变管理层指标定义与报告口径 | — |

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「访问日志」「问询记录」「调用流水」「访问关系图」「时间窗」「接入类别」「事件循环」「探针」等既有术语；`AUDIT_TIME_RANGE_EXCEEDED`、`AUDIT_TRACE_WINDOW_TOO_LARGE`、`AUDIT_QUERY_BUSY`、`partialScan`、`windowClamped`、`budget_exceeded` 为接口机器字段或错误码，前端展示一律采用规范中文文案）。

---

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 视觉层级与交互语义一致：错误横幅与有界降级弱提示条复用既有 `pl-notice` 语义样式，不新增高饱和色或冲突 `primary` 按钮。
- [ ] 选中态未误用 `primary` / `danger`：时间窗预设、Tab 与接入类别继续使用 `pl-segmented-control`。
- [ ] PageHeader 可见动作 ≤ 3，不新增导航入口或多余页头按钮。
- [ ] 颜色使用既有语义 token / class，无新增硬编码色值。
- [ ] 空态、错误态、0 条态与部分降级态（`partialScan` / `unavailable` / `truncated`）文案清晰且互斥。
- [ ] 专业术语与对象名继续保持 `notranslate` 与 `translate="no"` 翻译防御。

### Exceptions (If Any)

- 无。本条仅完善既有 `/admin/audit` 与 `/admin/access-map` 的错误横幅与有界降级/截断提示，不引入新视觉模式。

### Follow-up Needed

- S3 实施触及 `Audit.tsx`、`AuditTrace.tsx`、`AccessMap.tsx` 后，须运行 `npm run lint:design-system` 并在 `1920×1080` 真实前台浏览器完成 `E1`–`E18` 复核。

---

## 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.0` | `2026-12-25` | 2026-12-25 委托人明示批准 S2 终稿确权并授予 S3 开发授权（[确权记录](../reviews/2026-12-25-req0314-s2-s3-confirmation.md)），交互评审 Q1–Q6 全部签字通过；PR1（`72c10c48`）→ PR2（`3396c511`）→ PR3（`a52e44f9`）全波次实施并通过测试台 `ASPG-R0`/`ASPG-01`–`ASPG-12` 与真实前台 Chrome `E1`–`E18` 验收（`PASS`），推进至 `S5` 功能合同收口（≠ 可上线）。 |
| `v0.3-draft` | `2026-12-25` | 委托人明示采纳 `OQ-1`（A：复用已有列 SQL 下推 + `deliveryState`/`shape` 有界流式批扫）、`OQ-2`（A：小表启动幂等建 + `access_log(call_access_class, ts)` 后台维护 Worker 错峰建）、`OQ-3`（A：PR1→PR2→PR3 分三批合入），开放问题全部关闭；待委托人明示 S2 终稿确权、交互评审签字与 S3 开发授权。 |
| `v0.2-draft` | `2026-12-25` | 完成 R1 源码级交叉审阅（[审阅报告](../reviews/2026-12-25-req0314-spec-suite-cross-review.md)）并正式落盘：补齐全部治理必填小节（交互合同、元素清单 `E1`–`E18`、交互评审六问、闭口层级、核心流程伪代码、受影响 4 画像、Terminology Compliance、Design System Compliance）；修复 `B-01`–`B-09`（补齐 `Audit.tsx` 翻页携带 `readToken` 与 `turnsQuery.error` 横幅、修正 `OQ-1` 复用既有 `call_access_class` 且不静态物化破坏水印的 `deliveryOutcome`、修正 `Facets` 8 维单 facet 契约、修正 `OQ-2` 移除冗余 `idx_al_ts_id_desc` 与大库建索引防阻塞、修正 ZIP 导出流式临时文件方案与路由名 `/api/admin/audit/export-pack-v2`、修正 `/api/admin/audit/sources` 完整统计与 `/api/eval/monitor/field` `clientFamily()` 折叠、修正路由名 `/admin/usage`）；清除全部破损链接；阶段推进 `S0 → S1`。 |
| `v0.1-draft` | `2026-12-25` | 初始 Spec 草案。 |
