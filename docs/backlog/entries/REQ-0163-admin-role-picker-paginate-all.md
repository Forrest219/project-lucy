# REQ-0163 角色选择器须翻页拉齐正式 Role

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec 终稿，**不构成**单独立项；本条开发授权见配对 Spec |
| 稳定 ID | `REQ-0163` |
| 类型 | `事故修复` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S5`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-02 已授权按评审意见修正并复测，范围见配对 Spec |

## 来源与背景

- 提出日期 / 来源：2026-12-02；本机规模档 demo：`/admin/agents/cscec8_jinan`（及 `cscec8_decor`）角色区显示 `cscec8_debt_branch · 当前绑定（已失效）`。
- 根因：REQ-0145 名单 API 默认只回第 1 页 50 行后，Agent／Wiki／Skill 等**角色选择器**仍单次请求、未按 `page.total` 翻页；业务 Role 落在后续页时被 `AgentRoleField` 误标 `unbound`。
- 角色本体健康：`GET /api/admin/roles/cscec8_debt_branch` → `invalid:false`；角色在第 5 页。

## 期望方向

- 凡「分配／勾选正式 Role」的选择器，必须按 REQ-0145 翻页约定拉齐正式 Role 全集（或等价全量），不得把仅因分页截断的绑定标成「已失效」。
- 五个治理**名单页**仍默认第一页 50 行（REQ-0145 不变）。
- 选择器只接受同一快照的完整分页。角色读取失败时保留 Agent 普通资料保存，允许在新建弹窗内重试并保留草稿。

## 非目标与边界

- 既有名册默认响应和每页 50 行保持原样，选择器显式请求快照版本。沿用现有菜单和页签。
- 不把「真不存在／真 invalid 的 Role」改成可保存。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261202-admin-role-picker-paginate-all-spec.md](../../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md)
- 配对 Plan：[lucy-20261202-admin-role-picker-paginate-all-plan.md](../../plans/lucy-20261202-admin-role-picker-paginate-all-plan.md)
- 上游：[REQ-0145](REQ-0145-admin-list-first-page.md)
- 测试台：[UAT-SUITE-ADMIN-ROLE-PICKER](../../qa/uat/suites/admin-role-picker-paginate-all/suite.md)。
- [功能合同收口记录](../../reviews/2026-12-02-req0163-s5-closure-record.md)
