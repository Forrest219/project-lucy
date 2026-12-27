# REQ-0311 自助工作台 v0.2 终稿确权记录

2026-12-24 · **S2 终稿已确权，设计冻结，待开发授权**。目标版本 v0.46.0。

## 终审依据与结论

[初审](2026-12-24-req0311-s1-review.md)提出的 B1–B5 和后续两处用例矛盾已在[第二轮独立复审](2026-12-24-req0311-s1-v02-review.md)中闭合。委托人在本次对话中明确确认 v0.2 全部设计取舍并授权完成 S2。沿用该版本，保留原审阅记录作为历史证据。无遗留文档阻断项。

冻结范围包括[需求](../backlog/entries/REQ-0311-user-self-service-portal.md)、[Spec](../specs/lucy-20261224-req0311-user-self-service-portal-spec.md)、[Plan](../plans/lucy-20261224-req0311-user-self-service-portal-plan.md)与[验收套件](../qa/uat/suites/user-self-service-portal/suite.md)。独立门户身份及 WAL 迁移、1:1 绑定批次、个人凭证与日志归属、高权变更和提交屏障均按 Spec §3–4 执行。每 Agent 最多 5 枚有效 Token，默认 30 天，上限 90 天。operator 保留原控制台公开列表，不能查看门户账号及绑定信息。

## 导航 IA 独立确认

委托人于 2026-12-24 单独明示确认 Spec §5 全部清单。独立门户依次展示概览 `/me`、我的凭证 `/me/tokens`、我的权限 `/me/permissions`、我的访问日志 `/me/audit` 和复用的帮助 `/help`。我的权限页内 Tab 依次为数据权限、工具权限。无视角切换，不增加管理分组，原 `/admin/accounts` 仅扩展页面。成员进入控制面回 `/me`，管理员进入门户回 `/overview`。已将确认写入[导航批准记录](../../webui/docs/06-navigation-ia.md)，运行事实表随授权实施同步。

## 授权与验证边界

本次仅冻结设计及验收标准。未获 S3 开发授权，未改运行代码、配置或运行导航。16 条成功标准、45 个交互元素和 18 个用例保留原范围。UAT 为 NOT RUN，Q1–Q6、浏览器计时、真实 MCP 与关联 MIP 均待实测。未宣告功能收口或上线。

本轮 Spec 与 Plan 单文件严格校验、全库 `lint:spec-docs`、`lint:inventory-stage`、`lint:e2e-ledger`、`lint:ia-boundary` 及 `git diff --check` 均通过。E2E 台账 196 行、0 违规。已核对五处索引的 S2 现值、文档回链、16 条成功标准与 18 个用例的双向映射及 45 个交互元素。
