# 管理端审计 30d 汇总（`includeSummary=1`）超时降级、主线程回退与缓存穿透治理 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 版本 | v1.1 |
| 日期 | 2026-12-26 |
| 状态 | S4.2｜UAT FAIL 返工（v1.1，T1–T3 代码与 53/53 单测通过；2026-12-26 隔离 `scale` 首轮 UAT FAIL，待原生速率 2C/2Gi 复验与既有分页缺口收口） |
| 稳定 ID | [REQ-0321](../backlog/entries/REQ-0321-admin-audit-30d-summary-timeout-degradation.md) |
| 目标版本 | 待排期（不入既有核心分母） |
| 架构对齐 | 治理面 §4 · 治理面 §5 · 治理面 §6 |
| 授权边界 | 2026-12-26 已获委托人 S3 开发授权并完成代码实现、CR 与首轮隔离 Docker `scale` UAT；首轮 UAT 实测判定 FAIL（不洗绿标 S5），登记为 `S4.2`。 |
| 验收 | [Spec](../specs/lucy-20261225-req0321-admin-audit-30d-summary-timeout-degradation-spec.md) SC-01 至 SC-10 · [独立终审](../reviews/2026-12-25-req0321-s2-independent-review.md) · [2026-12-26 跑次](../qa/uat/suites/req0321-audit-30d-summary-timeout/runs/2026-12-26-req0321-scale-day0/report.md) |

## 目标

在保留 `REQ-0296` 既有 31 天时间窗护栏、5s 超时降级与 `heavy-work-capacity` 并发上限的前提下，彻底解决 `REQ-0317`（`UGCG-03`）在 100 万行 `scale` 规模下暴露的 30d 审计汇总超时降级（`7,175ms`）、超时回落主线程同步 `countSql` 阻塞 `/api/livez`（P99 `1,454ms`）以及 Worker 冷启＋缓存穿透引发并发 `503 AUDIT_QUERY_BUSY` 问题。

## 开工前置

1. **授权门禁**：2026-12-26 已获委托人 S3 开发授权。
2. **代码基线核对**：已对齐 `origin/main` 与 `6534318e` 基线。
3. **夹具与环境前置**：按 [scale-baseline.md](../qa/uat/scale-baseline.md) §0 选用 `scale` 档位（隔离项目 `lucy-req0321-scale`，`2C/2Gi`，`check-uat-scale-baseline.mjs` 退出码 `0`）。

## 实施顺序与退出条件

| 步骤 | 改动文件与核心工作 | 当前状态 |
|---|---|---|
| T1 覆盖索引与单趟聚合 SQL | `webui/server/admin/audit.ts`：在 `getAuditDb()` 启动预热中幂等新增 `idx_al_ts_summary_cover`；将 `sumSql`、`groupBySql`、`countSql` 合并为单趟分组聚合 SQL 并在内存累加得到等价结果；验证 `EXPLAIN QUERY PLAN` 命中 `COVERING INDEX`。 | 已完成（SC-01、SC-02 单测与实机索引计划均通过） |
| T2 切断主线程回退与诚实降级 | `webui/server/admin/audit.ts`、`webui/src/lib/types.ts`（`AuditResponse` 放宽 `total: number \| null`、`summary?: ... \| null`、新增 `totalDegraded?: boolean`）、`webui/server/__tests__/admin-audit-worker-permit.test.ts`、`webui/src/__tests__/req0296-audit-guardrails.test.tsx`。 | 已完成（SC-04、SC-08 单测与 `tsc` 全绿） |
| T3 常驻只读 Worker、分桶、单飞与短冷却 | `webui/server/admin/audit-summary-worker-client.ts`、`webui/server/admin/audit-summary-worker.mjs`、`webui/server/admin/audit.ts`、`webui/server/runtime/heavy-work-capacity.ts`、`webui/server/index.ts`、`webui/server/__tests__/admin-audit-worker-real.test.ts`、`webui/server/__tests__/req0321-audit-30d-summary.test.ts`。 | 已完成（6 套件 53/53 单测通过；CR 补齐 `roundedSpan` 1–2ms 漂移归一） |
| T4 隔离 Docker `scale` 规模与真实浏览器验收 | 登记 `UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT`，在隔离 `scale` 栈完成 `AST-R0` + `AST-01`–`AST-06` 实测并落盘 `runs/2026-12-26-req0321-scale-day0/`。 | **首轮 FAIL（S4.2）**：功能/字段/诚实降级/恢复通过；绝对时延门禁受本机 OrbStack 容器 10–30× CPU 降速阻塞，AST-06 降级分页受既有 `Audit.tsx` `traceSchema=1` 页 2 缺 `readToken` 阻断；待原生速率 2C/2Gi 复验后推进 S5 |

## 浏览器验证

不适用：无新增页面元素与交互合同，不改变 `/admin/audit` 页面结构与交互文案。
已在 2026-12-26 使用真实桌面焦点 Chrome（`headless=false`、`1440×900`、`hasFocus=true`）实测 `/admin/audit` 正常态与降级态并分列记录前台耗时与 API 耗时（见 `runs/2026-12-26-req0321-scale-day0/report.md` §4）。

## 验收与完成定义

1. **代码与测试门禁**：TypeScript 编译、6 套件 53/53 单测、`lint:spec`、`lint:spec-docs`、`lint:uat-verdict`、`lint:e2e-ledger` 全部通过。
2. **真实验证闭环**：首轮隔离 Docker `scale` UAT 已完整落盘（判定 **FAIL**，如实登记 `S4.2`，不洗绿标 `S5`）；待在非降速原生 2C/2Gi 环境复验 `AST-02/03/04` 并明确 `Audit.tsx` 既有 `readToken` 分页缺口处置后，再推进至 `S5`。
3. **三台账同步**：已同步更新需求台（`docs/backlog/README.md` 与 `REQ-0321` 正文）、开发台（本 Spec／Plan 头部状态）与测试台（`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`）。

## 风险与回退

- **覆盖索引构建耗时与磁盘开销**：已在 100 万行 `scale` 卷实测启动预热自动重建 `idx_al_ts_summary_cover` 并确认命中 `COVERING INDEX`。
- **常驻 Worker 状态污染或连接泄漏**：已实现单任务串行互斥、`ctx.registerSettle` 落停跟踪、超时即 `terminate()` 重建与 `onClose` 钩子 `closeAuditSummaryWorker()`。
- **短冷却误伤瞬时抖动**：降级短冷却默认 10s，支持 `LUCY_AUDIT_SUMMARY_DEGRADED_TTL_MS=0` 一键关闭。
