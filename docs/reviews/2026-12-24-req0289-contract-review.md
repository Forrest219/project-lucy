# REQ-0289 合同评审 · 正式对账与证据包

2026-12-24 · [Spec](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [Plan](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) · [授权时间线](2026-12-24-req0289-authorization-history.md) · [历史证据](../qa/uat/suites/reconciliation-closure-pack/evidence.md)

## 0.44.2 复核后的现值

[本轮核查](2026-12-24-req0289-0442-repair-review.md)确认交付源码未满足冻结和连续读取。下文的撤权复验仅指账号停用，纯权限拒绝此前缺证。委托人已明确 SC-03 按现有管理员模型验收，纯权限 403 不适用，仍需验证真实会话撤销。v0.2 已确权，[v0.4 复审](2026-12-24-req0289-v04-review.md) 后修订为 [v0.5 草案](2026-12-24-req0289-v05-review.md)，[v0.6 终稿](2026-12-24-req0289-v06-review.md)已由委托人明示确权。当前仅完成本版 S2，暂不授权实施或实跑，保留 S4.2。以下各批结论按当时版本和授权范围留存。

## 第三批执行与复验 · 2026-12-24

三类 409、跨页冻结及撤权复验通过，SC-04 大集双入口第 23 组导出 503。详见[本次跑次](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-24-codex-lean/report.md)。S4.2，复验未通过，保留返工项。全量对账未完成，现场 P0–01 保持开放。本次没有追认历史授权或回改旧跑次。下方第二批及第一批保留当时结论，现值以 Spec 头部为准。

## 第二批 v0.2 终稿确权与授权登记 · 2026-12-24

委托人已按[两项独立答复](2026-12-24-req0289-authorization-history.md)明示确权并授权后续补缺。第一批所列设计选择已裁定。采用委托人确权路径，未将本次文档自审登记为独立终审。

**S2**。保留投影未追平、账本序号列不可用、按 S 重建失败三类 409，统一完整性解释。跨页固定上界和时间范围，`pagination_more.count` 是当页未覆盖数。SC-01～05 以 v0.2 为准，原稿统一单一码的要求已替换。

**仍须复验**。整列缺失时三端点丢失解释的静态偏差未修复。按同一 S 做跨页并发写入、权限复核、错配拒绝和去重对照。另核对原 D1 的 `covers.course`，当前[响应类型](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/reconciliation-completeness.ts#L47-L59)及[构造器](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/reconciliation-completeness.ts#L188-L202)均未列此字段。保留原要求，先核对字段含义和兼容性，不能默认为已交付。

**S3 与交付**。开发授权已获得，仅限本合同后续补缺与复验。已有实现 #174 合入，阶段 S4.1。按[测试用例](../qa/uat/suites/reconciliation-closure-pack/cases.md)核验，本批仅登记。原授权材料缺口及历史结果保留。

## 第一批评审原结论 · 仅作历史对照（`b48e3f44`）

**结论为需修订，保留 S1。** 以下为 `70c4ddc1` 静态核查及既有证据复核，未实跑，不构成 S2 终审或实测失败判定。认可 CC-2 的同端点、四维脱敏和无新增 WebUI 方案。

| 合同 | 实现与证据 | 评审结论与复核出口 |
|---|---|---|
| SC-01、03 正式拒绝 | [缺列分支](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L388-L400) 已附解释。[inquiries](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L984-L989)、[usage](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L1128-L1133)、[export](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L1304-L1309) 仅返回 code 和 message | **阻断**。整列缺失会丢失 D1 要求的 `error.detail.completenessExplanation`。单行序号为空走另一条证明失败路径，旧夹具不能覆盖。三端点分别验证正式与诊断模式 |
| SC-03 错误兼容 | [导出错误分派](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L1293-L1322) 分别使用 `RECONCILIATION_PROJECTION_NOT_COVERED`、`RECONCILIATION_LEDGER_SEQ_UNAVAILABLE`、`RECONCILIATION_AS_OF_S_UNPROVABLE` | 草案统一要求最后一个码。建议保留已有细分码、统一拒绝语义与解释结构，待裁定后再修订合同。同步验证权限拒绝、meta-audit 写失败和只读性 |
| SC-02、04 冻结范围 | [每请求计算时间和水位](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L328-L349)，[分页键](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/audit-reconciliation-routes.ts#L770-L784) 仅含时间和 ID。[分页计数](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/reconciliation-completeness.ts#L158-L165) 为总数减当页行数 | **待证**。单请求快照不能证明多页共用 S。须定义 count 是当页未覆盖数还是后续剩余数。跨页插入新事实，核对时间、S、快照、末页、无重漏和独立 SQL。当前没有观测到丢行的实测结论 |
| SC-02、04、05 输出及回归 | [证据包生成](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/admin/reconciliation-closure-pack.ts#L424-L428) 和历史摘要支持生成能力 | 复核同筛选 usage/export、表三元组、未知原因、多值成员、公式注入与脱敏。既有五类 CSV、三只读端点、v0.25 回归及脱敏观测需绑定候选。业务方逐项关单另记 |

应先明确错误码及固定 S 的兼容合同，再按[套件](../qa/uat/suites/reconciliation-closure-pack/suite.md)补齐缺口。复用可追溯证据时注明适用提交和场景，保留未覆盖项。
