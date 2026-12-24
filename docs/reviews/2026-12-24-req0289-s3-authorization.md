# REQ-0289 · S3 开发授权登记

2026-12-24（上海） · [Spec v0.6](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [Plan v0.6](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) · [授权时间线](2026-12-24-req0289-authorization-history.md) · [v0.6 终稿确权与终审](2026-12-24-req0289-v06-review.md)

## 授权事实

委托人于 2026-12-24 明示：**「授权开发，推进到 s5」**。本记录据此把 REQ-0289 由 S4.2 推进到 **S3（开发授权已获得）**：

- 授权对象：v0.6 终稿（含 Spec §2.1–2.2、D1–D4、SC-01–SC-05、§8 R1–R4；Plan「v0.6 修复计划终稿」与 §2.3 五项执行约束 A–E；[增补用例](../qa/uat/suites/reconciliation-closure-pack/cases.md)与[夹具](../qa/uat/suites/reconciliation-closure-pack/fixtures.md)）。
- 允许：从 `main` 独立开工修改运行代码、共享调度／排空／权限路径与既有对账端点，补充单测与隔离 Docker 验证，按测试台 `PASS` 证据推进 S5。
- 仍受约束：不放宽 as-of S 证明与 fail-closed；不新增 ACL；不改导航 IA／WebUI 可见面；不改审计事实源、账本保留期与客户 profile；发布、出包、上传与 Latest 不自动执行。
- 开工基线：实现分支 `fix/req0289-v06-reconciliation`，由 `docs/req0289-r3-reconciliation-repair`（`e3587a4e`，v0.6 终稿文档）合入 `main`（`2a8feae9`）后的 `f824e664` 起算。
- 前轮失败保留：0.44.2 r3 源码复验与本地候选 FAIL 证据不回改；v0.6 增补用例此前未执行，本轮开始执行。

## 交接范围

按 Plan §3 门禁顺序：先在实现分支逐项对照 `ca8037ab`、`bd365701`、`a3c25537` 的差异并重新验证 SC-01a、SC-02a–d、SC-03a–d、SC-05a；再按 §2.1／§2.2 校准分档预算与 A/B 对照；最后跑 SC-04a–d 与 F01–F13。任何必测失败保留首败并回 S4.2，不以冒烟冒充全量，不以静态检查冒充 UAT PASS。
