# REQ-0161 v0.4 交互合同评审

| 项目 | 记录 |
|---|---|
| 日期 | 2026-12-03 |
| 评审人 | Codex |
| 评审对象 | [已确权 Spec](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) · [实施 Plan](../plans/lucy-20261202-lucy-config-control-plane-role-plan.md) · [测试套件](../qa/uat/suites/lucy-config-control-plane-role/suite.md) |
| 基线 | `lucy-v0.40@8e04624b`，对照现行角色列表、详情和确认面 |
| 结论 | Q1–Q6 全部通过，已登记到 Spec。开发台 S2，待开发授权。浏览器验收待实现后执行。 |

| 问项 | 结论与依据 |
|---|---|
| Q1 主任务可达 | 已有「角色权限」入口。实例有同 ID 正式 Role 时，从正式行进入「基于此新建」。模板路径从现有「参考模板」筛选或模板详情进入。两个来源进入同一复制模式的「基本信息」，随后使用既有保存与确认。覆盖 E1、E4、E6、E9。[角色列表](../../webui/src/pages/admin/RoleList.tsx) · [复制页](../../webui/src/pages/admin/RoleDetail.tsx) |
| Q2 动作层级 | 角色列表页头沿用单一「新建 Role」，复制在行内菜单。模板详情仅有复制主动作。复制表单的保存与确认抽屉各自成组，每组至多一个主动作。覆盖 E4、E9。[按钮规范](../../webui/docs/design-system/10-components-button.md) · [现有确认抽屉](../../webui/src/components/RolePermissionReviewDrawer.tsx) |
| Q3 状态与失败恢复 | 列表沿用现有空态和筛选零结果，复制整体提交。复制表单区分未选、无候选、读取失败、无效连接与非所有者限制，保留可用草稿并给出对应下一步。覆盖 E2、E7、LCR-06 和 LCR-09。[Spec 交互合同](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#交互合同) |
| Q4 决定信息 | 来源、两项工具及子操作、实际授权连接和保存资格在对应步骤可核对。列表摘要允许省略，完整连接 ID 和操作范围须在现有详情和确认面可读。覆盖 E5、E8、E10。[Spec 复制与保存](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#53-复制和保存) |
| Q5 控件复用 | 列表、详情和确认继续使用现行管理页的页头、状态组件、行操作及审阅抽屉。Plan 指向现有设计系统的表单与确认模式。覆盖 E1–E10。[页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [现有管理列表](../../webui/src/pages/admin/AgentList.tsx) |
| Q6 术语 | 「配置运维」「控制面授权」「授权连接」已在 Spec 登记。正式 Role、参考模板、所有者、运维与 Token 术语沿用标准。标识符及错误码应用浏览器翻译防御。[术语标准](../../webui/docs/00-product-terminology-standard.md) · [Spec 术语](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#8-terminology-compliance) |

本次补明现有交互合同中连接不可选时的反馈和完整授权可读要求，沿用原验收编号。LCR-09 实施后按 E1–E10 记录真实前台结果，浏览器计时与 API 耗时分列。
