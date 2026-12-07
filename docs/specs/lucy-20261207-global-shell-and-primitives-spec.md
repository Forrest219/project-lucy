# Lucy 0.45 全局壳层与共享原语统一 Spec（草案）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-07／`v0.45.0` |
| 功能编号 / 优先级 | `REQ-0214`（伞形子项）／`P1` |
| 台账号 | 无 |
| 阶段 | **S1** |
| 状态 | S1｜v0.1 草案。未终稿确权；未获开发授权；**≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 授权边界 | 仅文档起草与评审；不得修改运行代码、导航 IA、设计系统正文或页面实现。未来施工须逐项终稿确权与开发授权 |
| 需求来源 | [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) · [0.45 UX/UI Roadmap](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) |
| 配对 Plan | [lucy-20261207-global-shell-and-primitives-plan.md](../plans/lucy-20261207-global-shell-and-primitives-plan.md) |
| 测试台 | `UAT-SUITE-GLOBAL-SHELL`（待建；本 Spec 不主张 UAT PASS） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在冻结现有 7 个一级分组与 27 个导航入口的前提下，统一全局壳层与共享组件原语的使用规则，使同类页面使用同一套页头、导航、按钮、表格、指标卡、浮层、Toast、筛选输入和状态表达。
- 本条出口：SC-01–SC-08。
- 不在本条出口：27 个入口的逐页像素级视觉精修、整库旅程、发布取证、客户环境。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None。`全局壳层`、`共享原语`、`页头动作预算` 为设计与评审工程术语，不新增用户可见产品术语。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/12-components-metric-card.md`
- `webui/docs/design-system/13-components-toast.md`
- `webui/docs/design-system/14-components-filter-input.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 使用现有共享原语，不新增并列组件类名族。
- [ ] 页头可见动作 ≤ 3，且同一 action group 至多一个 primary。
- [ ] 列表页统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion` 与共享筛选输入。
- [ ] 浮层统一使用 Radix Dialog／Drawer 基座，补齐焦点、`Esc` 与名称。
- [ ] 侧栏继续使用现有 7 分组与 27 入口；本 Spec 不改 IA。

### Exceptions (If Any)

- 无。若某页历史实现无法直接复用共享原语，在该页 Plan 记录例外、原因与升级期限。

### Follow-up Needed

- 逐页 Plan 落地时补齐交互合同、元素清单与浏览器验证。
- 设计系统缺口的临时决策按 99-governance 登记，收口后升格为正式章节。

## 交互合同豁免

- 原因：本 Spec 仅定义全局壳层与共享原语规则，不改变用户可见 WebUI 表面；具体页面改动由子 Plan 承载交互合同。
- 不改变：现有路由、导航项、页面元素与交互结构。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 结果页与拒绝文案的呈现依赖各页实现 | 同一状态表达与可执行下一步 | ↑ | SC-04／SC-07 | 拒绝文案仍保留可引用重试路径 |
| P2 治理方 | 同类列表页按钮、表格、筛选不一致 | 同一页头、表格与筛选模型，减少重学 | ↑ | SC-01／SC-03 | 存量页面分批迁移 |
| P3 运维方 | 运行观察页的浮层与状态表达不统一 | 浮层可键盘关闭、状态可读 | ↑ | SC-05／SC-06 | 保持现有路由与入口不变 |
| P4 管理层 | 概览页头部与指标层级不稳定 | 同类页面同一层级与动作预算 | ↑ | SC-02／SC-08 | 不改变指标口径 |

## 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。冻结 IA，只统一壳层与原语。 |
| 2 | 若增加门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。合法操作路径由逐页 Plan 覆盖；不以门禁替代成交。 |
| 3 | 验收是否同时覆盖“约束触发”与“合法路径成交”？ | 是。SC 既验原语与动作预算，也验页面主任务仍可完成。 |
| 4 | 是否避免把宿主缺席／凭据缺席记成 BLOCKED 冒充收口？ | 是。本条不依赖 Agent 宿主或客户凭据。 |

## 核心流程（伪代码）

伪代码豁免：本 Spec 定义壳层与原语规则，不引入运行时算法；落地流程由配对 Plan 描述。

## 1. 背景

Lucy WebUI 的 27 个入口横跨列表、概览、配置、编辑、详情五类页面。存量页面在页头动作、表格、指标卡、浮层、Toast、筛选输入和状态表达上仍有差异。Readdy 原型只能提供局部视觉参考，不能替代现有壳层与设计系统。本 Spec 只统一规则，不改 IA。

## 2. 合同范围

| 层 | 内容 |
|---|---|
| 全局壳层 | 侧栏 7 分组、27 入口、品牌区、命令面板、账户菜单、PageHeader、面包屑 |
| 页面骨架 | 列表页、概览页、配置页、编辑页、详情页 |
| 共享原语 | Button、Dialog／Drawer、DataGrid、MetricCard、Toast、FilterInput、StatusPill |
| 状态表达 | 首访、空、加载、错误、0 条、成功、部分 |
| 动作预算 | 页头可见动作 ≤ 3；同一 action group 至多一个 primary |
| 可访问性 | 浮层名称、焦点进入与归还、键盘关闭、无名称控件 |

## 3. 统一规则（草案）

1. 每个路由恰好一个 H1 与一个 PageHeader；H1 与侧栏名称一致。
2. 同类列表页统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion` 与共享筛选输入。
3. 页头动作超过 3 个时下沉到页内 action group；不在页头堆按钮。
4. 浮层统一 Radix 基座；打开后焦点进入，`Esc` 关闭，关闭后焦点归还；破坏性确认框必须有可访问名称。
5. Toast 固定落点，避让页头动作。
6. 状态标签使用 `StatusPill` 语义 tone；同一状态维度不得互相否定。
7. 空态必须在面板内写明原因，并给出可执行下一步。
8. 侧栏与路由保持现有 27 项；任何 IA 变更不得在本 Spec 内顺手实施。

## 4. 验收

| 编号 | 条件 |
|---|---|
| SC-01 | 27 个入口均使用统一 PageHeader，唯一 H1，H1 与侧栏同名 |
| SC-02 | 页头可见动作 ≤ 3，且同一 action group 至多一个 primary |
| SC-03 | 列表页统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion` 与共享筛选输入 |
| SC-04 | 空／加载／错误／0 条态在面板内写明原因，并提供可执行下一步 |
| SC-05 | 浮层使用 Radix 基座，具备名称、焦点进入／归还与键盘关闭 |
| SC-06 | 表单控件均有可访问名称；筛选输入符合 URL 跟随与 IME 规则 |
| SC-07 | 状态标签与状态色语义一致；同状态维度不互相否定 |
| SC-08 | 27 个入口在 1440×900 与 1280×800 下无文档级横向溢出；壳层结构通过发版结构层 |

## 5. 非目标

- 不增删改一级分组、二级菜单项、路由或页内分页 Tab。
- 不做逐页像素级视觉重做；由视觉精修 Spec 承接。
- 不新增产品能力、API 或 KTX 变更。
- 不做移动窄屏。

## 6. 变更记录

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-07：首版草案；只落盘，不授权代码 |
