# REQ-0321 管理端审计 30d 汇总超时降级、主线程回退与缓存穿透治理 S2 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-26（v1.1 复核修订），分支 `docs/req0321-audit-30d-summary-timeout-backlog`，基准 `6534318e` |
| 审阅对象 | [Spec](../specs/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-spec.md)（v1.1） · [Plan](../plans/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-plan.md)（v1.1） · [需求正文](../backlog/entries/REQ-0321-admin-audit-30d-summary-timeout-degradation.md) |
| 审阅方式 | 源码级独立对抗复核：逐条对照现网源码锚点（`audit.ts`、`audit-summary-worker-client.ts`、`audit-summary-worker.mjs`、`heavy-work-capacity.ts`、`usage-classification.ts`、`Audit.tsx`、`types.ts`、`ObjectDetailDrawer.tsx`）、真实 SQLite `3.53.2` `EXPLAIN QUERY PLAN` 实测、既有单测与 `scale` 压测脚本 |
| 终审结论 | **READY（v1.1 已闭合对抗性复核 4 项问题；2026-12-26 获委托人 S3 开发授权，现已完成实现与首轮 UAT 并如实登记 S4.2）** |
| 授权边界 | 2026-12-26 已获委托人 S3 开发授权；首轮隔离 Docker `scale` UAT 判定 FAIL，按治理纪律登记为 `S4.2`（≠ UAT PASS；≠ 可上线） |

## 1. 现网源码锚点核验

| 源码位置 | 核验事实 | 与 Spec／Plan 对齐判定 |
|---|---|---|
| `webui/server/admin/audit.ts:301-410` | `buildAccessLogFilter` 中 `conditions` 仅在 `baseConditions` 之上追加 `NOT ${PROTOCOL_CONDITION}` 与 `accessGradeSql()`，二者均只引用 `tool` 列 | 对齐（D2 单趟聚合 SQL 合并 `sumSql`／`groupBySql`／`countSql` 数学等价成立） |
| `webui/server/proxy/usage-classification.ts:238-243,355-368` | `protocolConditionSql()` 与 `accessGradeSql()` 均只读取 `tool` 列，不涉及其他表或非索引列 | 对齐（D2 覆盖索引仅需 `ts, tool, outcome, primary_status` 及 `tables` 非空判定） |
| `webui/server/admin/audit.ts:830-844` | 现有索引中无以 `ts` 为前导列覆盖汇总字段的索引；`idx_al_agent_window_cover` 已遵循 P1-58 D7 在 `getAuditDb()` 预热构建 | 对齐（D2 复用既有预热建索引时机，避免首次 UI 请求阻塞） |
| `webui/server/admin/audit.ts:488-521,4983-5067` | 缓存键使用原始 `${since}|${until}|${filterHash}`，无分桶、无单飞合并、无降级冷却；超时捕获后未阻断 `if (total === null)` 主线程同步 `countSql` | 对齐（D1 切断回退、D3 分桶／单飞／短冷却直击全部三条根因） |
| `webui/server/admin/audit-summary-worker-client.ts` & `audit-summary-worker.mjs` | 每次未命中新建 Worker 并调用 `tsx/esm/api` `register()`，串行执行三条 SQL | 对齐（D3 纯 ESM 常驻只读 Worker 消除冷启，超时脱离句柄并 `terminate()`） |
| `webui/server/runtime/heavy-work-capacity.ts` | `HEAVY_MAX_RUNNING_TOTAL = 2`、`HEAVY_MAX_RUNNING_PER_CLASS = 1`、`HEAVY_WAIT_DEADLINE_MS = 5_000` | 对齐（Spec 严禁调宽容量或超时掩盖慢查询，保留 `503 AUDIT_QUERY_BUSY`） |
| `webui/src/pages/admin/Audit.tsx:2548-2655,2878` & `webui/src/lib/types.ts:2049-2080` | 前端采用列表（`callsQuery`）与汇总（`callsSummaryQuery`）分离请求，已有 `audit-summary-degraded-notice` 降级提示 | 对齐（交互合同豁免成立；`types.ts` 中 `AuditResponse` 放宽 `total: number \| null`、`summary?: ... \| null` 并增选 `totalDegraded`） |

## 2. 四类画像五问复核（`user-personas.md` §6.1）

1. **是否同时核对了 P1／P2／P3／P4 四类画像？** 是，Spec `## 受影响画像` 完整覆盖四类画像并给出变更前后可观察体验与验收编号。
2. **是否有任一画像体验回退却无补偿路径？** 无回退（P1 ↑、P2 授权面 ＝／语义口径面 ↑、P3 运行与交付面 ↑、P4 ＝）。
3. **是否把 `total` 降级伪装成 `0` 或 `entries.length` 导致 P2／P4 误读？** 已显式禁止，D1 强制返回 `total: null` 与 `totalDegraded: true`，诚实披露降级。
4. **是否牺牲 P1 问数连续性或放宽权限／容量护栏换取通过？** 未放宽；未改权限分支、未放大 `heavy-work-capacity` 槽位、未调宽 5s 超时或 200ms 探针阈值。
5. **是否在无 UI 变更时仍保留真实浏览器验证？** 是，SC-10 与 Plan `## 浏览器验证` 要求真实桌面浏览器实测 `/admin/audit` 正常态与降级负控态并分列前台／API 耗时。

## 3. 2026-12-26 对抗性复核增补与终审裁决

2026-12-26 二次对抗性复核发现并闭合 4 项遗漏（已落入 Spec/Plan v1.1 与实现代码）：
1. **D3.2 开放 `until` 对齐方向修正**：由「向下对齐（floor）」改为「向上对齐（ceil）」，消除最近 0–10 秒写后即读漏算与同响应 `entries`/`total` 自相矛盾。
2. **D3.2 滚动近实时大窗显式毫秒兼容**：针对压测脚本（如 `UGCG-03` / `req0296-0297-scale-uat.mjs`）每请求传 `new Date().toISOString()` 的场景，对 `|until - now| <= BUCKET_MS` 且跨度 `>= 1h` 的滚动大窗按同桶向上对齐并做 `roundedSpan` 归一，防止单飞合并与缓存被 1–2ms 漂移击穿；同时收紧 SC-03 目标至 `≤ 800ms`（硬门禁 `≤ 1,500ms`）。
3. **D3.1/D3.3 并发与终止契约补齐**：明确 `worker.terminate()` 无法在同步 C++ `better-sqlite3` 中途立即释放 CPU，接入 `ctx.registerSettle(...)` 与客户端单任务串行互斥；补齐单飞共享 `AbortController` 向下游 `withHeavyWorkPermit` 传播及断连请求不误写降级冷却。
4. **类型与既有单测合同对齐**：修正 D1.4 类型锚点为 `webui/src/lib/types.ts` 的 `AuditResponse`（`total: number | null`、`summary?: ... | null`、`totalDegraded?: boolean`）；同步更新 `admin-audit-worker-permit.test.ts`、`admin-audit-worker-real.test.ts` 与 `req0296-audit-guardrails.test.tsx`；补齐 0 行空窗累加默认值。

**裁决：READY（v1.1）**。代码实现与 53/53 单测已通过 CR；首轮隔离 Docker `scale` UAT 已落盘（FAIL），按规则登记 `S4.2`，待原生速率 2C/2Gi 复验后推进 S5。
