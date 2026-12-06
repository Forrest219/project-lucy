# 启用表范围进入性能 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 启用表范围进入性能 Plan |
| 文档类型 | Plan |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-enabled-tables-enter-perf-spec.md) v1.0；审阅 R1–R5；委托人「授权定稿」 |
| 适用范围 | 终稿。配对 Spec 为 S2。委托人 2026-12-02 明示「授权定稿」；开发授权未获得。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261202-enabled-tables-enter-perf-plan.md |
| 稳定 ID | REQ-0158 |
| 状态 | S5.func｜v1.0；功能合同已收口（2026-12-05）。UAT **PASS**（ete-r1＋r2）；[收口](../reviews/2026-12-05-req0158-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | 本轮开发授权已获得（2026-12-02）。浏览器验证／UAT 未跑 |
| 验收 | SC-01 至 SC-08（暖进入须 SC-01∧SC-02）。测试台未跑 |

> **For agentic workers（开发授权之后）:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development（推荐）或 executing-plans。未获开发授权不得执行下列改代码步骤。

**Goal:** 让规模档下 `/connections/enabled-tables` 同筛选暖进入亚秒级可读且网络可打假，并避免写路径脏读与同连接 catalog 并发重复扫盘。

**Architecture:** 仅在 `GET .../tables` 读入口外包 Map 键 `(projectRoot,connId)`＋条目内 digest＋TTL≤60s＋进程内单飞；写／迁移强制 `bypassCache`；禁负缓存、返回隔离副本、容量上限；前端共享 queryOptions `staleTime≥60s`；**不**按筛选缩减 `useQueries`。

**Tech Stack:** Fastify（`webui/server/enabled-tables.ts`／`index.ts`／`ops/ops-ktx-batch.ts`）、React Query（`TableWhitelist.tsx`＋可选 `lib/*QueryOptions`）、Docker 规模档。

## Global Constraints

- 主路径可用性优先：合法治理用户仍能打开启用表范围并配置／保存。
- 验收必须在 Docker **规模档**且连接数 ≥ 8；浏览器与 API 耗时分列。
- 暖进入通过 = SC-01∧SC-02；单独壳就绪不算。
- 导航不改；P1-80 三态诚实不改；启用表写语义不改；连接筛选保持纯前端过滤。
- 术语遵守 `webui/docs/00-product-terminology-standard.md`。
- 未获开发授权不得改运行代码。

---

## 目标

暖进入 primaryReady p50≤800ms **且** 暖网络 0 条 `/tables` 或全部 ≤300ms；同连接 5 并发扫盘 ≤1 次且 health 存活；冷启动网络落定 p50≤2000ms／浏览器 p50≤2500ms；写路径旁路；诚实态与保存主路径守恒。

## 开工前置

- 终稿确权已发生（2026-12-02「授权定稿」）；仍须获得开发授权后，才可改运行代码。
- 验收使用本机 Docker 规模档（`uat:scale-baseline` 退出 0；连接 ≥ 8）。
- 不改导航。

## 实施顺序（授权后）

1. **红灯夹具**：catalog 读缓存可注入时钟／断言扫盘次数；同键 hit、digest 变化 miss、并发 single-flight、**失败不入缓存**、inflight finally 清理、返回体隔离（改副本不影响缓存）、maxEntries 淘汰。
2. **读入口包装**：实现 Map`(projectRoot,connId)`→`{digest,body,expiresAt}`；仅 `GET /api/connections/:connId/tables` 走缓存；TTL≤60s；容量上限。
3. **写旁路**：`PUT .../enabled-tables`、`ops-ktx-batch`、`planEnabledTablesMigration` 调用 `scannedTableCatalog(..., { bypassCache: true })`（或等价不经缓存）。
4. **前端共享 options**：新增或扩展 `connectionsQueryOptions`／`connectionTablesQueryOptions`（`staleTime: 60_000`）；`TableWhitelist` 改用；`ConnectionTest` 等复用 connections options 或注释标明后续对齐。`useQueries` 仍对全部连接 `enabled: true`。
5. **P1-80 回归**：扩展或复跑诚实态单测。
6. **浏览器验证**：规模档按 SC-01∧SC-02／05／07；强制 miss 口径 a/b/c 写入跑次；SC-03 压同连接并发并查 health。

## 主要文件

- Modify: `webui/server/enabled-tables.ts`（缓存模块／bypass／digest／上限）
- Modify: `webui/server/index.ts`（GET tables 走缓存；PUT enabled-tables bypass）
- Modify: `webui/server/ops/ops-ktx-batch.ts`（bypass）
- Modify: `webui/src/pages/connections/TableWhitelist.tsx`（共享 queryOptions）
- Create or Modify: `webui/src/lib/` 下 connections／tables queryOptions（若抽取）
- Test: `webui/server/__tests__/` catalog 缓存／旁路／单飞
- Test: `webui/src/__tests__/table-whitelist-load-state-honesty.test.tsx`

## 验收

对应 Spec SC-01 至 SC-08；测试台 `UAT-SUITE-ENABLED-TABLES-ENTER-PERF` 的 ETE-01 至 ETE-08。暖进入须 ETE-01∧ETE-02。未跑完不得写成通过。

## 完成定义

- 暖进入 SC-01∧SC-02 同时绿。
- 同连接 5 并发扫盘 ≤1 次；health 连续 200。
- 写路径 bypass；禁负缓存；清单 miss／hit 守恒。
- 冷启动网络 p50≤2000ms、浏览器 p50≤2500ms；强制 miss 口径可复查。
- P1-80 与保存／预览主路径仍可用；一次已授权问数成功。

## 风险

| 风险 | 缓解 |
|---|---|
| SC-01 假阳性（仅壳就绪） | 暖进入联合门禁 SC-01∧SC-02；UAT 同步 |
| 写路径脏读 | 强制 bypass；SC-04／SC-06 |
| digest 拼进 Map 键导致膨胀 | Spec 冻结条目内 digest＋原地覆盖＋上限 |
| sources DisplayDegradedNotice 干扰计时 | primaryReady 不计该 notice；测量窗建议 30s |
| 误以为切筛选会少打 `/tables` | Spec／本 Plan 明示不改 useQueries；SC-02／SC-07 |
| 只做前端 staleTime | SC-03 强制单飞／存活 |

## 浏览器验证

- 路由：/connections/enabled-tables
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-02 | S1 草稿 Plan |
| v0.2 | 2026-12-02 | 吸收审阅 R1–R5：联合暖门禁、写旁路、SC-05 收紧、强制 miss、共享 queryOptions |
| v1.0 | 2026-12-02 | 委托人明示「授权定稿」；配对 Spec v1.0 |

## 关联

- Spec：[lucy-20261202-enabled-tables-enter-perf-spec.md](../specs/lucy-20261202-enabled-tables-enter-perf-spec.md)
- UAT：[UAT-SUITE-ENABLED-TABLES-ENTER-PERF](../qa/uat/suites/enabled-tables-enter-perf/suite.md)
- 需求：[REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md)
