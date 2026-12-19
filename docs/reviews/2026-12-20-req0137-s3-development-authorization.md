# REQ-0137 S3 开发授权记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0137 RLS 受保护表分析型查询形态受控扩展 S3 开发授权记录 |
| 文档类型 | Review（开发授权记录；非功能合同收口、非上线放行） |
| 版本 | v1.0 |
| 授权日期 | 2026-12-20 |
| 委托人 | xingchen |
| 授权对象 | [REQ-0137 Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.1） · [Plan](../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v1.1） · `docs/reviews/2026-12-19-req0137-security-owner-signoff-checklist.md`（核查单，落盘于 PR #162） · [Security Owner 签字记录](2026-12-20-req0137-security-owner-signoff-record.md) |
| 目标版本 | v0.44.0（主干 `origin/main`） |
| 当前阶段 | `S4.1｜v1.1`（代码随 PR #160 合入 `main`；UAT NOT RUN） |

## 1. 授权内容

2026-12-20 委托人（xingchen）明示：补录 `REQ-0137` 的 **S3 运行代码开发授权**并确认 Security Owner 签字，同时授权刷新三台账至 `S4.1｜v1.1`、推送台账同步 PR，并在 Docker 环境执行 Phase 0A–0D 实机实证与 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`（`RAS-R0` + `RAS-01`–`RAS-16`）。

允许事项：

1. 按 Spec／Plan 执行 Phase 0A–0D 实证，并把实测证据落盘至 `docs/access-control/evidence-scoped-analytical-shapes.md`；
2. 在 Docker `lean` 隔离栈上执行 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 与 `mip linked`，落盘跑次与结论；
3. 以 PR #160（merge `c4cca01f`，2026-12-19 23:15）已落地的 Task 1–8 代码、单测、合同同步与 KTX 版本锁 CI 为基线，继续推进功能合同收口。

## 2. 补录时序说明

- 实现代码先于本授权记录随 PR #160（`feat/req0137-rls-analytical-shapes`）合入 `main`（merge `c4cca01f`）。
- 本记录 2026-12-20 补录，**追认**上述既有合入并明确后续门禁；不改变 2026-12-19 `S2｜v1.1` 终稿确权的合同内容。
- 本记录**不是**功能合同收口，**不等于** UAT PASS，**不等于**可上线。

## 3. 范围与不可退让边界

- 四把 Kill-Switch（`LUCY_RLS_CONTROLLED_EXPR_ENABLED`、`LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED`、`LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED`、`LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED`）与四把 Phase 0 证明标志（`LUCY_RLS_PHASE0_A_PROVEN`、`LUCY_RLS_PHASE0_B_PROVEN`、`LUCY_RLS_PHASE0_C_PROVEN`、`LUCY_RLS_PHASE0_D_PROVEN`）**默认均为 `false`**，逐请求读取环境变量。
- 对应 Phase 0 实证未落盘并经复核前，不得置 `true`；Phase 0A–0D 实机实证与 UAT 未完成前，不得宣称功能合同收口或可上线。
- 不修改 KTX 上游源码；不放开永久禁区（raw SQL、`not`/`expr`/`sql` 过滤键、子查询、窗口函数 `OVER`、自连接、≥3 张受保护表）；不弱化 0 跨行／0 跨表／0 隐藏列泄露断言。
- 后续运行时新增改动继续走单任务短分支、PR 回 `main`，并同步更新证据台账。

## 4. 签署

| 角色 | 身份 | 日期 | 说明 |
|---|---|---|---|
| 委托人（S3 开发授权） | xingchen | 2026-12-20 | 明示补录 S3 开发授权并确认 Security Owner 签字；授权执行 Docker 实证与 UAT 验证 |
