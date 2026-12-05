# 语义配置与 MCP 问询绑定护栏 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划 / **v1.0** |
| 日期 / 功能编号 | 2026-11-28／**REQ-0126** |
| 状态 | S5.func｜v1.0。配对 Spec v1.0；功能合同已收口（[收口记录](../reviews/2026-11-28-req0126-s5-closure-record.md)）；UAT lean **PASS**；本条收口不表示可上线 |
| 授权边界 | **入池 ≠ 终稿确权 ≠ 开发授权**。开发授权已获得（2026-11-28）；实现须对齐 Spec SC／UAT |
| 验收 | Spec SC-01–SC-19；测试台 [`UAT-SUITE-QUERY-BIND-BLAST`](../qa/uat/suites/query-bind-blast/suite.md)（Wave 1 强制含 UAT-QB-07／08／09） |
| 关联 | [Spec](../specs/lucy-20261128-semantic-query-bind-guard-spec.md) · [设计 v0.2](../design/design-2026-11-28-semantic-query-bind-guard.md) · [REQ-0126](../backlog/entries/REQ-0126-semantic-query-bind-guard.md) |

## 目标

在**不改 KTX、不改导航 IA** 的前提下，把 query-bind 检查注入唯一入口 `runSemanticTableCheck`，实现 L1／L2 预警＋方案 B 确认链，并锁定仓侧漂移爆炸半径；Wave 1 交付 lint＋hook／CI；Wave 2 交付真实 MCP 压测 UAT。

**技术栈：** Node.js／TypeScript（`semantic-checks.ts`、`semantic-assets.ts`、`catalog-assets.ts`、写路径）、Vitest、既有 Spec 190 live probe、Docker demo、纯 MCP `:57881`。

## 开工前置

1. Spec／Plan／UAT 经 Kimi 两轮对抗并**终稿确权（S2）**。
2. 委托人明示**开发授权**后方可改运行代码。
3. 三台账已登记：需求池 REQ-0126、本 Spec／Plan、`UAT-SUITE-QUERY-BIND-BLAST`、`e2e-ledger`。
4. 全量检索：`executionEvidence`、`not_applicable`、`pendingConfirmations`、`runSemanticTableCheck`、`MANIFEST_SHADOW`。

## 文件影响面（预估）

| 文件 | 职责 |
|---|---|
| `webui/server/semantic-checks.ts` | L1／L2 检查、executionEvidence、风险摘要 |
| `webui/server/semantic-assets.ts` | validate 响应字段、publish `acknowledgeQueryBindRisk`、snapshot digest |
| `webui/server/semantic-batch-routes.ts`／`semantic-batch-service.ts` | batch 计划摘要可见 `queryBindRisks`（SC-19／UAT-QB-09）；OQ-1 不单独 409 |
| `webui/server/catalog-assets.ts` | Manifest 上传后对受影响表调用同一检查 |
| 单表 PUT／import 路由／`semantic-layer.ts` | OQ-2 确认布尔 |
| `scripts/lint-*.mjs` 或扩展现有 lint | SC-13 契约 |
| CI／hook 配置 | Wave 1 阻断合入 |
| `webui/docs/03-api-spec.md` | API 契约 |
| 可选：校验面板 React | SC-12 |
| 可选：MCP 错误文案（最小） | 删对象提醒；禁止 Schema 熔断 |

## 任务分解

### Task 1：L1 静态检查（TDD）— Wave 1

- **文件**：`semantic-checks.ts`＋单测。
- **内容**：REF_UNKNOWN、MANIFEST_EXPR、DIALECT_HINT、IMPORT_DROPPED；severity=warning；不单独 fail verdict（除非叠加既有 blocking）。
- **验收**：SC-01／SC-02。

### Task 2：确认链与 snapshot＋batch 摘要（TDD）— Wave 1

- **文件**：`semantic-assets.ts`（及 OQ-2 写入口）；`semantic-batch-routes.ts`／`semantic-batch-service.ts`。
- **内容**：`queryBindRisks`／`riskDigest`；`acknowledgeQueryBindRisk`；组合 `pendingConfirmations`；保留 snapshot；审计字段；**batch validate／计划摘要必须可见 `queryBindRisks`（SC-19）**，batch publish 不因 query-bind 单独 409（OQ-1）。
- **验收**：SC-05／SC-06／SC-19；跑次 UAT-QB-08／UAT-QB-09。

### Task 3：Catalog／写入口对齐 — Wave 1

- **文件**：`catalog-assets.ts`、PUT／import。
- **内容**：同一 `runSemanticTableCheck`；禁止旁路无确认成交（OQ-2）。
- **验收**：API 单测＋文档。

### Task 4：lint＋hook／CI — Wave 1

- **脚本**：`scripts/lint-query-bind-contract.mjs`；npm script：`lint:query-bind-contract`。
- **挂载**：git pre-push（与既有 lint 组并列）＋ CI job 名 `query-bind-contract`。
- **内容**：六 warning code＋`QUERY_BIND_ACK_REQUIRED`／`acknowledgeQueryBindRisk` 词表；禁止连接／Schema 级 query 熔断文案；实现期扩展扫描 `semantic-checks.ts`／proxy 禁 fuse API。
- **验收**：SC-13；`npm run lint:query-bind-contract` 绿。

### Task 4b：WebUI 确认控件 — Wave 1

- **文件**：发布工作台／语义资产发布抽屉（既有 `confirmOverwrite` 旁扩展）。
- **内容**：`acknowledgeQueryBindRisk` 勾选；409 展示风险摘要；浏览器验证 SC-12／UAT-QB-07。
- **验收**：SC-12。

### Task 5：L2 live＋executionEvidence — Wave 2

- **文件**：`semantic-checks.ts`；复用 Spec 190 probe／structure-diff。
- **内容**：TABLE_MISSING／COLUMN_MISSING；可达性分流；加对象不阻断旧 source；probe 超时预算 [2s,30s] 默认 10s（SC-17）。
- **验收**：SC-03／SC-04。

### Task 6：MCP／catalog 删对象提醒（最小）— Wave 2

- **内容**：对被删／缺失物理对象返回可归因文案；join 依赖仅该次查询失败（OQ-5）；**零** Schema 熔断。
- **验收**：SC-09–SC-11 文案抽查。

### Task 7：真实 UAT 套件跑次

- **Wave 1 强制跑次**：UAT-R0、**UAT-QB-07**（归 Task 4b）、**UAT-QB-08**／**UAT-QB-09**（归 Task 2）；缺任一不得主张 Wave 1 收口。
- **Wave 2 强制跑次**：UAT-QB-01–06（含并发 SC-14）；夹具坏表／坏列＋≥3 好表；INDEX 回填。
- **验收**：Wave 1＝SC-05／06／12／13／16／19＋对应 UAT；Wave 2＝SC-07–11／14＋QB-01–06；缺跑次不得主张对应 Wave 收口。

### Task 8：文档与收口材料

- `03-api-spec.md`、SYSTEM_HANDBOOK 交叉引用；收口记录模板。

## 浏览器验证

- 路由：/catalog
- 视口：1920×1080
- 状态：E1、E2、E3、E4
- 证据：未执行

## 验收

- SC-01–SC-19 均有证据类型（单测／lint／UAT 跑次）与 Plan 任务认领。
- Wave 1：A＋B＋UAT-QB-07／08／09；Wave 2：A＋B＋C＋UAT-QB-01–06（设计 §9）。
- `lint:spec-docs`／`lint:terminology`／`lint:query-bind-contract`／相关单测全绿后方可提请功能合同收口。

## 完成定义

~~终稿确权（S2）~~ **已完成** → ~~开发授权~~ **已完成** → Task 1–4b（Wave 1）→ Task 5–7（Wave 2）→ 委托人验收 → S5（功能合同收口）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| L2 拖慢 validate | 有界超时；并行上限；不可达不阻断 |
| 确认被当成「已验证可查」 | UI／API 文案强制风险披露；审计留痕 |
| 门禁连坐兄弟表 | D5＋UAT-QB-03/06；lint 禁全局熔断 |
| 与 P1-91 确认键冲突 | 同一 `pendingConfirmations` 数组扩展，不另开协议 |
