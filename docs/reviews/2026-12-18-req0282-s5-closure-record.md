# REQ-0282 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0282` |
| 标题 | `lucy_read_source` 对已授权物理表名（库名.表名）跳过别名转换导致读表结构失败 |
| 目标版本 | `v0.43.0`（发版阻断项；主路径可用性优先） |
| 日期 | 2026-12-18（S5 收口；记录随 PR #145 合入落盘） |
| 闭口层级 | 功能合同（S5｜功能合同已收口；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS** |
| 候选提交 | 实现已合入 `main`／`v0.43.0`：PR #131（merge `c3a833a3`）、PR #132（merge `3d23ba3e`，含 SC-09 发现的 Hive `partitionKeys` 投影修复 `19e8342e`）；SC-01–SC-08 跑次候选 `2062db43408861371c8540ebe603c7d1db15d797`（`gitDirty=false`）；SC-09 联合跑次候选 `93c5a3c831fd7d4eaa26979b9f14da9bac5459d2`（两栈 `/api/health` 同值，`gitDirty=false`） |
| 候选镜像 | KTX：`project-lucy:demo`（`sha256:85f56a61be3054dfc470a8aa06fc0badec4f819d0169a1aee15aabcb18362033`）；Hive：`project-lucy:hive-demo`（`sha256:6c403a512b13b02d2b0532c9f9294d4e1394ae0b5e4269e6f6ce2150b7b1aa5d`） |
| Spec / Plan | [Spec](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md)（v1.2） · [Plan](../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md)（v1.2） |
| UAT 证据 | [UAT-SUITE-REQ0282-READ-SOURCE-ALIAS](../qa/uat/suites/req0282-read-source-alias-resolution/suite.md) · [2026-12-17 lean 纯 MCP](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-lean/report.md) · [2026-12-18 SC-09 联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md) · [evidence.json](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/evidence.json) |

## 1. 验收逐项核对（SC-01–SC-09）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 离线复现回归与五组件快照束构建期／投影期同代一致性（真实 `buildVisibleSourceGrant`） | 定向单测 `req0282-read-source-resolution.test.ts` 17/17（2026-12-17 lean 跑次记录）；2026-12-18 同候选定向单测 37/37＋typecheck | **PASS** |
| SC-02 | `conn.source`、通配 `*`、大小写／引号、SQL Server 三段名与方括号边界 | 定向单测＋代理集成；lean 跑次 SC-08-physical／SC-08-conn-source PASS；KTX＋Hive 联合臂 physical／`conn.source` PASS | **PASS** |
| SC-03 | 极端组合撞名与 `nameKind` 必达逃生、Schema 严格绑定 | 定向单测；lean 跑次 namekind-source／namekind-table／schema-miss PASS；KTX＋Hive 联合臂 nameKind 双向 PASS | **PASS** |
| SC-04 | 真实 `SourceMap`／ACL 编译链路下的不可区分配对、隐藏候选隔离、重名编译阻断脱敏与权限快照不可用 | 定向单测；lean 跑次 SC-08-unknown／unknown-category／schema-miss PASS（零名称回显）；KTX＋Hive 联合臂 unknown／schema-miss 一致 | **PASS** |
| SC-05 | 多别名键与 `nameKind` 校验、执行参数完整对象净化与分场景审计 | 定向单测；lean 跑次 SC-08-bad-namekind／SC-08-conflict → `invalid_arguments`、零上游 | **PASS** |
| SC-06 | 同代完整鉴权、同物理表多源投影、Hive 执行参数绑定与恢复重验 | 定向单测与代理集成；KTX／Hive 双出口五种写法响应体 `uniqueBodies=1`（含隐藏列投影） | **PASS** |
| SC-07 | 既有回归测试与 `lucy_query` 零退化 | lean 跑次 SC-07-lucy-query PASS；全量 server 套件 7361 通过（2 个既有 flaky 复跑通过）；`query-guardrails` 等 80/80 | **PASS** |
| SC-08 | 隔离 Docker（`lean` 档＋专属夹具）纯 MCP 端到端对照＋受影响场景 MIP | [2026-12-17 lean 跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-lean/report.md) 16/16 PASS（`mip: local` 局部对照见报告 §4）；2026-12-18 联合跑次补齐 KTX＋Hive `row_access: scoped` 出口 | **PASS** |
| SC-09 | 与 `REQ-0278` 行权限受限源联合安全回归 | [2026-12-18 联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md) 42/42 PASS：KTX 名称解析 10/10、KTX 隐藏列＋并发 12/12、Hive 名称解析 11/11、Hive 隐藏列＋并发 9/9；零行/样本泄露、五种写法同一响应体、并发零混代、未授权强拒 | **PASS** |

## 2. 关键证据摘要

- 实现已随 PR #131／#132 合入 `v0.43.0`（同列车 `REQ-0278` 已先合入 `main`／`v0.43.0`）；SC-09 跑次中发现并修复 Hive `partitionKeys` 原生对象投影缺陷（`19e8342e`）。
- SC-09 联合跑次（2026-12-18，单候选 `93c5a3c8`，`gitDirty=false`，KTX `0.16.0`／HS2 `4.0.0`，隔离 Docker `lean`，两栈跑后 `docker compose down` 保留 named volume）：四臂 42/42 PASS。KTX 隐藏列＋并发臂 12/12（`mixed=0`，隐藏列 `customer_name` 五种写法一致剔除、`uniqueBodies=1`）；Hive 隐藏列＋并发臂 9/9（`coherent=20`／`failClosed=0`／`mixed=0`，`customer_id` 一致剔除）；两出口零行/样本泄露（响应体不含 `rows`／`sample_values`／`enum_values`／`distinct_values`）。

## 3. 历史跑次与作废说明

- 2026-12-17 的 `lean`、`sc09-ktx`、`sc09-hive`、`sc09-hidden` 四份跑次保留为历史记录（不改写跑次事实）：当时「SC-09 整体 NOT RUN／状态保持 S4.1」的判断已被本记录取代，不得当作现值；KTX 隐藏列臂当时 BLOCKED（SAG 口径绑定门禁），已在 2026-12-18 联合跑次中由恢复同会话 `lucy_begin_question` 的脚本 12/12 PASS 闭合。
- 2026-12-17 三个 SC-09 局部臂为分臂证据；最终收口判定以 2026-12-18 单候选 `93c5a3c8` 四臂联合跑次为准。

## 4. 收口门禁复核

（2026-12-19，合并最新 `origin/main` 后于分支 `test/req0282-s5-closure` 复跑）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（仅既有 `arch-align` 提示，无新增形态违规；含 `status-funnel`／`inventory-stage` 校验） |
| `npm run lint:status-vocab` | exit 0 |
| `npm run lint:status-funnel` | exit 0（Spec 阶段 `S5` 与状态行、Plan 状态行镜像一致） |
| `npm run lint:inventory-stage` | exit 0（常青需求池 `REQ-0282` 阶段 `S5｜` 与 Spec 一致） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 189；违规 0） |
| `npm run lint:uat-verdict` | exit 0（套件行 157；strict 违规 0；legacy 告警 37） |
| `npm run lint:evidence-redaction` | exit 0 |
| `npm run lint:spec-suite` | exit 0（套件行 157；strict 违规 0；勾连行 189；违规 0） |
| `npm run pm:gaps:check` | exit 0（`version=v0.43.0 blockers=5 hygieneErrors=0 liveGaps=2R/3Y`） |

## 5. 状态镜像（同批更新）

[Spec](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md)（v1.2／`S5`）· [Plan](../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md)（v1.2／`S5`）· [需求正文](../backlog/entries/REQ-0282-lucy-read-source-qualified-name-alias-resolution.md) · [常青需求池](../backlog/README.md) · [Spec 索引](../README.md) · [Plan 索引](../plans/README.md) · [测试台 INDEX](../qa/uat/INDEX.md) · [勾连总账](../governance/e2e-ledger.md) · [v0.43.0 范围单](../releases/v0.43.0-scope.md)。
