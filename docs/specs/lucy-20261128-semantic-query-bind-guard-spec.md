# 语义配置与 MCP 问询绑定护栏 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 语义配置与 MCP 问询绑定护栏（Query-Bind Guard）Spec |
| 文档类型 / 版本 | Spec（功能合同）／**v1.0** |
| 日期 / 目标版本 | 2026-11-28／可调（默认不强制挂 `v0.35.0` 列车） |
| 功能编号 / 优先级 | **REQ-0126**／**P1**（治理配置质量＋问数主路径可用性）。**不入核心分母** |
| 台账号 | 无。常青需求池 `REQ-0126` |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.0。功能合同已收口（[2026-11-28 收口记录](../reviews/2026-11-28-req0126-s5-closure-record.md)）；测试台 **PASS**（[wave12](../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave12.md)＋[gapclose](../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave2-gapclose.md)）；对抗 [Approve with nits](../reviews/2026-11-28-req0126-query-bind-adversarial-review.md)；本条收口不表示可上线 |
| 需求来源 | 用户报告：错误语义 YAML 上传未拦截 → MCP 查本表失败；委托人 2026-11-28 裁定门禁 B、仓侧漂移爆炸半径底线、真实压测验收 |
| 实施主体 | Lucy：`webui/server/semantic-checks.ts`（唯一注入）、`semantic-assets.ts`、`catalog-assets.ts`、单表 PUT／import 写路径、发布工作台确认控件、MCP 删对象提醒文案（不得 Schema 熔断）、`webui/docs/03-api-spec.md`、`scripts/lint-query-bind-contract.mjs`、CI／pre-push、测试台套件。不改 KTX 源码；**不改导航 IA**（仅扩展既有 `/publish/workbench` 确认控件） |
| 配对计划 | [`docs/plans/lucy-20261128-semantic-query-bind-guard-plan.md`](../plans/lucy-20261128-semantic-query-bind-guard-plan.md) |
| 测试台 | [`UAT-SUITE-QUERY-BIND-BLAST`](../qa/uat/suites/query-bind-blast/suite.md)（**PASS**） |
| 设计稿 | [`docs/design/design-2026-11-28-semantic-query-bind-guard.md`](../design/design-2026-11-28-semantic-query-bind-guard.md) v0.2 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-11-28 **终稿确权（S1→S2）**＋同日 **开发授权（S2→S3）**＋同日 **功能合同收口（S3→S5）**：Kimi 两轮对抗后定稿；开发＋UAT lean PASS；[收口记录](../reviews/2026-11-28-req0126-s5-closure-record.md)。 |
| v1.0-s2 | 2026-11-28 终稿确权时点：开发未授权；测试台 NOT RUN。 |
| v0.2-draft | 2026-11-28 Kimi R1 修订：B1–B7——suite-faces／索引文法；SC-05/06→UAT-QB-08；SC-12 必做；SC-14 冻结并发三元；SC-15–19；lint 落点；`QUERY_BIND_ACK_REQUIRED`；交互合同 `/publish/workbench`。 |
| v0.1-draft | 2026-11-28 初稿。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：维护期 query-bind 预警＋方案 B 确认；仓侧漂移爆炸半径；Wave 1＝lint＋hook／CI＋确认链（含 WebUI）；Wave 2＝L2＋真实 MCP 压测。
- 本条出口：SC-01–SC-19；UAT-R0／UAT-QB-01–09。
- 不在本条出口：改 KTX；Wave 3 smoke 硬门禁；改 IP 自动 L2；完整度硬拦；导航 IA；默认硬拦库差；问询期 MCP 失败与 `QUERY_BIND_*`／digest 同码追溯（另立 [REQ-0126](lucy-20261128-query-bind-runtime-failure-trace-spec.md)）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- Query-Bind／`queryBindRisks`／`acknowledgeQueryBindRisk`／`QUERY_BIND_ACK_REQUIRED`（API 与发布工作台确认；非一级菜单名）
- Warning codes：`QUERY_BIND_REF_UNKNOWN`、`QUERY_BIND_MANIFEST_EXPR`、`QUERY_BIND_DIALECT_HINT`、`QUERY_BIND_IMPORT_DROPPED`、`QUERY_BIND_TABLE_MISSING`、`QUERY_BIND_COLUMN_MISSING`
- 继续使用「Schema Manifest」、物理 `table:`；禁止把 Manifest 译作「清单／舱单」

## 交互合同

- 路由：/catalog
- 基准页：/catalog
- 一件事：从 Catalog 上传／校验进入发布确认时，对 query-bind 风险完成显式确认（工作台沿用同一确认控件族），不得无声卡死也不得静默放行。
- 状态：首访：不适用：本条不改 Catalog 首访布局；空：不适用：本条不改空目录；加载：不适用：本条不改加载骨架；错误：publish／确认因 query-bind 未确认返回 409 时，校验／确认面展示风险摘要与 `pendingConfirmations`，提供确认勾选与 `nextSteps`；0 条：不适用：本条不改 0 条态；成功：确认后可成交并披露「已确认风险」；部分：不适用：本条不引入部分发布勾选
- 主动作：确认／发布仍为唯一 primary；`acknowledgeQueryBindRisk` 勾选为确认前置，不做第二 primary。
- 决定信息：用户能看见将确认的物理名／未知列摘要，并理解确认≠已验证可问询。
- 术语：本条新增术语已写在 Terminology Compliance。
- 台账：无新台账
- 状态维度：错误（待确认）与成功（已确认成交）在同一状态维度不得互相否定。

## 元素清单

- E1｜/catalog｜错误｜上传／校验面板｜query-bind 409 展示风险摘要＋pendingConfirmations
- E2｜/catalog｜主动作｜上传／确认区｜发布确认为唯一 primary；acknowledgeQueryBindRisk 为勾选前置
- E3｜/catalog｜决定信息｜校验面板｜展示物理名与未知列／表缺失列表
- E4｜/catalog｜成功｜确认区｜确认成交后可见已确认风险披露（非「已验证可查」）

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 错配／漂移常到 `lucy_query` 才爆；删对象无产品级提醒 | 维护期更少静默坏配置；删对象有提醒；兄弟表不被连坐 | ↑ | SC-07–SC-11、UAT-QB-01–06 | — |
| P2 治理方 | validate「过了」≠ 可问询；WebUI 无确认逃生 | warning＋确认链；工作台可确认 | ↑ | SC-01–SC-06、SC-12、UAT-QB-07／08 | 方案 B |
| P3 运维方 | 探针与发布门禁脱节 | L2＋lint／hook／UAT 可回归；不可达不伪造成配置错 | ↑ | SC-13、SC-17、SC-18 | — |
| P4 管理层 | — | 无导航／概览变更 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。无风险零确认；好表不得因坏表系统性失败 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 是。API＋`/publish/workbench` 勾选确认；snapshot 保留 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。含 UAT-QB-08 确认链与 QB-01–06 兄弟成交 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。探针不可达不强制确认；UAT 在 Docker 实况执行 |

## 1. 背景与已核实事实

| # | 事实 | 影响 |
|---|---|---|
| F1 | `runSemanticTableCheck` 执行证据为 `not_applicable` | 上传过 ≠ MCP 可查 |
| F2 | `table:` 格式合法但对象错可通过 | 问询期才爆 |
| F3 | 字段引用／Manifest `expr` 未对照列集 | Unknown column |
| F4 | Spec 190 未挂发布门禁 | 漂移可观测不护 MCP |
| F5 | P1-91 `pendingConfirmations` 可扩展 | 复用确认协议 |
| F6 | 问询按 source；默认不连坐 | 须显式验收爆炸半径 |

## 2. 需求摘要

### 2.1 功能需求

**D1 — 唯一注入**：`runSemanticTableCheck`。

**D2 — L1 warning**：`QUERY_BIND_REF_UNKNOWN`／`MANIFEST_EXPR`／`DIALECT_HINT`／`IMPORT_DROPPED`；不单独 `valid:false`。

**D3 — L2 warning**：`TABLE_MISSING`／`COLUMN_MISSING`；加对象不阻断旧 source；删对象点杀提醒。

**D4 — 确认（B）**：未确认 → `409 QUERY_BIND_ACK_REQUIRED`（可与 overwrite／shadow 组合）；`pendingConfirmations` 含 `acknowledgeQueryBindRisk`；`riskDigest` TOCTOU；确认不禁用兄弟 source。优先级：与 P1-91 一致——shadow 冲突码优先于 overwrite；query-bind 可并列于 `pendingConfirmations`。`riskDigest` 与既有 snapshot TOCTOU 复验并列校验；batch 仍用既有 `planDigest`，query-bind 风险仅进入摘要可见段、不另开独立 digest 门（OQ-1／SC-19）。

**D5 — 爆炸半径**：加不伤旧；删点杀**禁止连坐**同 Schema 未改路径；join 仅该次失败（OQ-5）。

**D6 — executionEvidence 诚实化**。

**D7 — 压测**：SC-14 已冻结；Wave 2 强制 UAT。

### 2.2 非功能

| 维度 | 要求 |
|---|---|
| 安全 | 审计无凭据／绝对路径 |
| 性能 | 单表 probe 超时默认 10s，合法区间 **[2s, 30s]**；压测好表失败率＝0 |
| 兼容 | 无风险路径与今日一致；KTX 不变 |
| 部署 | Docker demo；API＋MCP＋既有发布工作台 |

### 2.3 OQ（定稿冻结）

| OQ | 冻结 |
|---|---|
| OQ-1 | batch：warnings＋计划摘要可见风险；无 query-bind 单独 409（SC-19） |
| OQ-2 | PUT／import／单表正式写同确认布尔（UAT-QB-08） |
| OQ-3 | 方言 hint 仅已知引擎（SC-15） |
| OQ-4 | Wave 3 smoke 另 REQ |
| OQ-5 | Join 仅该次查询失败披露 |
| OQ-6 | 默认 N≥3 好表、并发≥4；SC-14 三元并发判定；可随 scale baseline 上调 |

## 3. 验收标准（SC）

| ID | 断言 | 证据 |
|---|---|---|
| SC-01 | L1 未知列 → `QUERY_BIND_REF_UNKNOWN`；`valid` 可 true | 单测 |
| SC-02 | Manifest `expr` → `QUERY_BIND_MANIFEST_EXPR` | 单测 |
| SC-03 | L2 表缺失 → `QUERY_BIND_TABLE_MISSING`；探针失败不伪造成该 code | 单测＋UAT-QB-03 |
| SC-04 | L2 列缺失 → `QUERY_BIND_COLUMN_MISSING` | 单测＋UAT-QB-04 |
| SC-05 | 无确认 publish → `409 QUERY_BIND_ACK_REQUIRED`；确认＋`riskDigest` 成交；审计 `queryBindAcknowledged` | 单测＋**UAT-QB-08** |
| SC-06 | 与 overwrite／shadow 组合一次列齐 | 单测＋UAT-QB-08 |
| SC-07 | 加表：旧表 query 成功 | UAT-QB-01 |
| SC-08 | 加列：旧 measure 成功 | UAT-QB-02 |
| SC-09 | 删表：坏表不可查；≥3 好表成功 | UAT-QB-03 |
| SC-10 | 删字段：引用失败；兄弟成功 | UAT-QB-04 |
| SC-11 | join 已删：仅该查询失败 | UAT-QB-05 |
| SC-12 | `/catalog` 上传／确认面必做（可深链工作台）；浏览器＋计时 | **UAT-QB-07** |
| SC-13 | `npm run lint:query-bind-contract`（`scripts/lint-query-bind-contract.mjs`）；挂 pre-push 与 CI `query-bind-contract` | lint 绿 |
| SC-14 | 在飞≥4 **且** ≥30s **且** 好表成交≥40；失败率＝0（瞬时错误须归因＋重试成交） | UAT-QB-06 |
| SC-15 | 方言 hint 已知引擎触发／未知不误报 | 单测 |
| SC-16 | import 丢键 → `QUERY_BIND_IMPORT_DROPPED` | 单测＋UAT-QB-08 |
| SC-17 | probe 失败 → `blocked_evidence`／`unknown`，不进确认项；超时预算 [2s,30s] 默认 10s | 单测 |
| SC-18 | 禁止「本期不要求实库」掩盖已实现 L2 | 单测 |
| SC-19 | batch 计划摘要可见 `queryBindRisks`；不因 query-bind 单独 409 | UAT-QB-09 |

## 4. 核心流程（伪代码）

```text
check = runSemanticTableCheck(...)  # L1/L2 → warnings; blocking unchanged

on publish(snapshot, request):
  risks = snapshot.queryBindRisks
  pending = []
  if risks.nonEmpty and not request.acknowledgeQueryBindRisk:
    pending.append("acknowledgeQueryBindRisk")
  # + confirmOverwrite / allowManifestShadow (P1-91)
  if pending:
    throw 409 QUERY_BIND_ACK_REQUIRED (or combined code) with pendingConfirmations
    keep snapshot
  if hash(risks) != snapshot.riskDigest: require re-validate
  promote; audit queryBindAcknowledged + riskDigest
```

## 5. 关联

- 设计 v0.2；P1-91／P1-89／P1-90；Spec 190；对抗评审本条
- ~~开发授权未获得~~ **已获得**（2026-11-28）
