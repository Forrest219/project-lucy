# REQ-0126：语义配置与 MCP 问询绑定护栏（上传／发布期预警）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0126` |
| 类型 | `需求`（治理方配置质量／问数方主路径） |
| 优先级 | `P1` |
| 阶段 | `S5`（Spec／Plan **v1.0**；功能合同已收口；UAT lean **PASS**；本条收口不表示可上线） |
| 目标版本 | `—`（可调；尚未强制挂发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-28／委托人（xingchen）；用户报告：错误语义 YAML 上传未被拦截，MCP 问询本表失败。
- 已核实：现行门禁绑 KTX 静态合法与形态／归属，**不**绑物理表存在、字段引用或 MCP 可问询；`executionEvidence` 合同为 `not_applicable`。
- 设计对话已确认：分层 L1＋L2；门禁方案 **B**；仓侧漂移爆炸半径底线；验收须 lint／hook／真实 UAT 压测。

## 期望方向（非实现承诺）

- 在 validate／publish／单表写／import／Catalog 上传共用 `runSemanticTableCheck` 上增加 query-bind 检查。
- L1：引用列、Manifest `expr`、方言段数 hint、import 丢键。
- L2：复用 Spec 190 live 表／列；连接不可达不强制确认。
- 确认链对齐 P1-91 组合 `pendingConfirmations`。
- **漂移底线**：加表／字段不得伤旧问询；删表／字段点杀提醒且不连坐同 Schema 未改路径。
- **验收**：Wave 1＝lint＋hook／CI；Wave 2＝另加真实 UAT 压测套件（并发好表＋坏表／坏列）。

## 非目标与边界

- 不改 KTX；不默认硬拦库差；完整度不硬拦；Wave 3 smoke 另立 REQ。
- 入池／设计稿不授权改运行代码。

## 关联

- 设计稿：[docs/design/design-2026-11-28-semantic-query-bind-guard.md](../../design/design-2026-11-28-semantic-query-bind-guard.md)（v0.2）
- Spec：[docs/specs/lucy-20261128-semantic-query-bind-guard-spec.md](../../specs/lucy-20261128-semantic-query-bind-guard-spec.md)
- Plan：[docs/plans/lucy-20261128-semantic-query-bind-guard-plan.md](../../plans/lucy-20261128-semantic-query-bind-guard-plan.md)
- UAT：[docs/qa/uat/suites/query-bind-blast/suite.md](../../qa/uat/suites/query-bind-blast/suite.md) · 跑次 [2026-11-28-cursor-qb-wave12](../../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave12.md)
- 相邻：REQ-030-112（P1-91）、REQ-030-110（P1-89）、REQ-030-111（P1-90）；Spec 190 live discovery
- 续作（问询期失败同码追溯，仅方向登记）：[REQ-0126](REQ-0128-query-bind-runtime-failure-trace.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
