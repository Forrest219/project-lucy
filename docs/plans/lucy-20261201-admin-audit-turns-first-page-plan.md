# 访问日志问询列表第一页打开 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问日志问询列表第一页打开 Plan |
| 文档类型 | Plan |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-admin-audit-turns-first-page-spec.md) |
| 适用范围 | 功能合同实施 Plan（v1.0 终稿已确权 2026-12-01）。开发授权已获得，步骤 1–5 已实现。≠ UAT PASS；≠ 可上线 |
| 输出位置 | docs/plans/lucy-20261201-admin-audit-turns-first-page-plan.md |
| 稳定 ID | REQ-0153 |
| 状态 | S5.func｜v1.0；功能合同已收口（2026-12-05）。规模档 UAT PASS（[aat-r13](../qa/uat/suites/admin-audit-turns-first-page/runs/2026-12-02-cursor-aat-r13.md)）；[收口](../reviews/2026-12-05-req0153-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | 终稿确权与开发授权均已发生（均 2026-12-01 委托人明示）。UAT 取证未授权执行（本轮约定不做 docker 重建，规模档浏览器取证留待后续跑次） |
| 验收 | SC-01 至 SC-08。测试台未跑 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 让 `/admin/audit` 问询第一页在规模档默认 7 天下亚秒级可用，并让 `turnId` 侧栏不依赖全窗列表扫描。

**Architecture:** 改 `listAuditTurnEntries` 的分页路径：先轻量计数／切页 id，再只对本页 `loadTurnFactBundle`；导出与 `paginate:false` 可保留重路径。前端深链侧栏以 turn detail 为准，不把「列表 pending」当成侧栏阻塞条件。

**Tech Stack:** WebUI Fastify admin audit（`webui/server/admin/audit.ts`）、better-sqlite3、React Query、`Audit.tsx` 问询表／`TurnDetailDrawer`。

## Global Constraints

- 主路径可用性优先：合法治理用户仍能打开访问日志、搜索问询、看详情。
- 默认时间窗保持 7d 可达标；禁止用改默认 24h 代替真分页。
- 导航不改。
- 验收必须在 Docker **规模档**，浏览器与 API 耗时分列。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。

---

## 目标

问询列表第一页只 enrich 当前 50 行；`total`／`kindCounts` 轻量；深链侧栏详情独立就绪。

## 开工前置

- 终稿确权已发生（2026-12-01）；仍须获得开发授权后，才可改运行代码。
- 验收使用本机 Docker 规模档，且默认 7 天窗口 `inferred_turns ≥ 10_000`。
- 不改导航。

## 实施顺序（授权后）

1. **探测／回归夹具**：为 `listAuditTurnEntries` 增加可断言「本页 enrich 次数／id 集合大小」的单测或探针（失败先写红）。
2. **分页读路径**：`paginate:true` 时先按筛选得到有序 turn id 页与 total／kindCounts，再对本页调用 `loadTurnFactBundle`／`enrichTurnEntry`。禁止 `.all()` 全窗后再 `slice` 作为完成态。
3. **汇总轻量路径**：`kindCounts`／`total` 用 SQL 或预存字段聚合；不得为计数 enrich 全窗 access_log。
4. **导出隔离**：`paginate:false`／export／inquiry-pack 可继续全量，但须走重任务容量或既有 `runAuditExportHeavy`，且不得被列表第一页路径误用。
5. **前端侧栏解耦**：`TurnDetailDrawer` 仅依赖 turn detail／revisions；深链时列表 `AsyncRegion` 不得挡住抽屉 content 的展示条件。
6. **浏览器验证**：按 Spec SC-01／05／06 在规模档记 wall 与 API 分列。

## 主要文件

- Modify: `webui/server/admin/audit.ts`（`listAuditTurnEntries`、`loadTurnFactBundle` 调用点）
- Modify: `webui/src/pages/admin/Audit.tsx`（抽屉与列表加载耦合，若存在）
- Test: `webui/server/__tests__/audit-a1-turns.test.ts` 及／或新增分页专用单测
- 对照：`docs/qa/uat/scale-baseline.md`

## 验收

对应 Spec SC-01 至 SC-08；测试台 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 的 AAT-01 至 AAT-08。未跑完不得写成通过。

## 完成定义

- 规模档默认 7 天第一页 API p50 ≤ 800ms，浏览器进页 p50 ≤ 1500ms。
- 可证明未对 ≥10_000 问询做与本页同级 enrich。
- 搜索命中第 51 条之后并可开详情。
- 深链 meta ≤ 500ms；点行 ≤ 200ms。
- 一次已授权问数成功；导出入口仍在。

## 风险

- 若 `kindCounts` 仍全窗 enrich，进页预算打不满 SC-01。
- 等价守卫（P1-32／33）可能要求分页结果与旧全量切片在「本页行集合」上一致；改排序或过滤顺序会红。
- 服务端 SQLite 缺索引时，即使真分页仍可能慢——实现中按 EXPLAIN 补 `started_at`／筛选相关索引，但不把「只加索引、仍全窗 enrich」当成完成。

## 浏览器验证

- 路由：/admin/audit
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 场景跑次

[aat-r13](../qa/uat/suites/admin-audit-turns-first-page/runs/2026-12-02-cursor-aat-r13.md) 记录 AAT-01–08 的浏览器、接口和 MCP 取证。上述交互清单的逐项 E 编号未单独记录。

## 关联

- Spec：[lucy-20261201-admin-audit-turns-first-page-spec.md](../specs/lucy-20261201-admin-audit-turns-first-page-spec.md)
- UAT：[suite](../qa/uat/suites/admin-audit-turns-first-page/suite.md)
