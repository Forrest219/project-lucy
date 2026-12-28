# Lucy 0.45 全局壳层与共享原语统一 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.3** |
| 日期 / 目标版本 | 2026-12-25／`v0.45.0` |
| 功能编号 / 优先级 | `REQ-0214`（伞形子项 2/4）／`P1` |
| 台账号 | 无 |
| 阶段 | **S5** |
| 状态 | S5｜功能合同已收口（v0.3，2026-12-25 隔离 Docker `lean` 干净候选 `44eb84c3`/`gitDirty=false` 真实前台 Chrome 87/87 路由×视口与 10/10 浮层焦点闭环 PASS，页面与 API 分列计时留证，见[S5 收口记录](../reviews/2026-12-25-req0214-global-shell-s5-closure-record.md)与[跑次报告](../qa/uat/suites/global-shell-and-primitives/runs/2026-12-25-batch2-s3-browser/report.md)）；**≠ 伞形 REQ-0214 全量完成；≠ 可上线** |
| 前置基座 | [设计基座与 Token Spec (1/4, S5 v0.2)](lucy-20261207-ux-foundation-and-tokens-spec.md) · IA 冻结边界（`webui/src/app/navigation.ts` 7 分组／28 入口） |
| 独立审阅 | [2026-12-25-req0214-global-shell-s2-independent-review.md](../reviews/2026-12-25-req0214-global-shell-s2-independent-review.md) |
| 授权边界 | 委托人已批准 S3 开发，2/4 范围已完成实施与真实 Chrome UAT 收口；伞形其余页（3/4 与 4/4）另待授权，且余量已于 2026-12-27 推迟至 `v0.45.x`。未独立确认不得修改导航 IA |
| 需求来源 | [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) · [0.45 UX/UI Roadmap](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) |
| 配对 Plan | [lucy-20261207-global-shell-and-primitives-plan.md](../plans/lucy-20261207-global-shell-and-primitives-plan.md) |
| 测试台 | [`UAT-SUITE-GLOBAL-SHELL`](../qa/uat/suites/global-shell-and-primitives/suite.md) **PASS**（[2026-12-25 跑次](../qa/uat/suites/global-shell-and-primitives/runs/2026-12-25-batch2-s3-browser/report.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在冻结 `main @ 2a8feae9` 现有 7 个一级分组与 28 个导航入口（`webui/src/app/navigation.ts`，含 `运行状态` 下已落地的 `/admin/ops-steps` 运维步骤入口）的前提下，承接已 S5 收口的 `REQ-0214 (1/4)` 设计基座与 Token 合同，**冻结全局壳层与共享组件原语的统一规则，并在 S3 交付共享壳层／原语底座修复与 5 个基准页的原语收敛＋全站 28 入口壳层结构门禁**（其余 23 个入口的逐页存量浮层／视觉迁移由 3/4 与 4/4 分批承接）。
- 本条出口：SC-01–SC-08。
- 不在本条出口：其余 23 个入口的逐页像素级视觉精修与存量浮层清零（3/4 与 4/4 子项承接）、整库旅程、发布取证、客户环境。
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
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [x] 使用现有共享原语（`webui/src/components/PageHeader.tsx`、`MetricCard.tsx`、`AsyncRegion.tsx`、`CommandPalette.tsx`、`SidebarAccountMenu.tsx` 及 `webui/src/components/ui/{Button,DataGrid,ModalDialog,SideDrawer,ConfirmDialog,EmptyState,StatusPill}.tsx`），不新增并列组件类名族，颜色／字号／间距全部消费 `REQ-0214 (1/4)` v0.2 Token 合同。
- [x] 页头可见动作 ≤ 3，且同一 action group 至多一个 primary。
- [x] 列表页统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion` 与共享筛选输入。
- [x] 浮层统一使用 Radix Dialog／Drawer 基座，补齐焦点、`Esc` 与名称。
- [x] 侧栏继续使用 `webui/src/app/navigation.ts` 现有 7 分组与 28 入口；本 Spec 不改 IA。

### Exceptions (If Any)

- 无。若某页历史实现无法直接复用共享原语，在该页 Plan 记录例外、原因与升级期限。

### Follow-up Needed

- 逐页 Plan 落地时补齐交互合同、元素清单与浏览器验证。
- 设计系统缺口的临时决策按 99-governance 登记，收口后升格为正式章节。

## 交互合同豁免

- 原因：本 Spec 在合同层冻结壳层／共享原语规则，不改变用户可见 WebUI 表面；S3 实际触达 5 个基准页，其余 23 页由 3/4、4/4 实施子 Plan 承载交互合同与前台浏览器计时。
- 不改变：现有路由、导航项（7 分组／28 入口）、页面业务操作与交互结构。

## S3 交付边界说明

- **消除与 3/4、4/4 的重叠**：本条 S3 实施仅负责：① 修复共享原语／壳层自身缺陷（`PageHeader.tsx:55-61` ReactNode 标题同名面包屑抑制失效、`ui/ModalDialog.tsx` 补 `closeDisabled` 对齐 1/4 §3.6、`ui/StatusPill.tsx:31` `size="xs"` 从 `text-[10px]` 升级为 `12px` 对齐 1/4 最小字号、`MetricCard` 纳入 `ui/index.ts`）；② 完成 **5 个基准页**（`/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`）的非 Radix 手写浮层、旧 `StatusBadge.tsx`（仅 `Catalog.tsx` 使用，迁完即删）及局部状态标签／裸错误态收敛，并按 1/4 SC-08 执行 5 个基准页前台浏览器＋即时计时；③ 建立全站 28 入口壳层结构多视口门禁与存量非 Radix 浮层只减不增基线（其余 23 页逐页交互合同与存量迁移由 3/4、4/4 分批子 Plan 承载）。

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

Lucy WebUI 现行 `webui/src/app/navigation.ts`（`main @ 2a8feae9`）共有 7 个一级分组、28 个侧栏入口（运行状态 4、数据接入 2、业务上下文 4、语义发布 2、质量评测 5、访问治理 8、系统设置 3），横跨列表、概览、配置、编辑、详情五类页面。存量页面在页头动作、表格、指标卡、浮层、Toast、筛选输入和状态表达上仍有差异（例如 `StatusBadge.tsx` 与 `ui/StatusPill.tsx` 并存、部分页面仍使用局部筛选与非统一 Toast 落点）。Readdy 原型只能提供局部视觉参考，不能替代现有壳层与设计系统。本 Spec 承接已 S5 收口的 [REQ-0214 (1/4) v0.2](lucy-20261207-ux-foundation-and-tokens-spec.md)，统一壳层与原语规则，不改 IA。

## 2. 合同范围

| 层 | 内容与现行代码锚点（`main @ 2a8feae9`） |
|---|---|
| 全局壳层 | 侧栏 7 分组、28 入口（`webui/src/app/navigation.ts`）、品牌区（`BrandMark.tsx`，品牌 SVG 色值按设计系统显式豁免）、命令面板（`CommandPalette.tsx`）、账户菜单（`SidebarAccountMenu.tsx`）、`PageHeader.tsx`（S3 修复 `L55-61` ReactNode 标题面包屑抑制失效 Bug）、面包屑 |
| 路由分层边界 | ① **28 个侧栏主入口**：默认首屏须唯一 H1 且与 `navigation.ts` 侧栏同名（`/wiki` 同路由编辑态 `WikiEditor.tsx:1710-1718` 切为编辑态标题，SC-01 侧栏同名针对默认首屏视图）；② **6 个侧栏外独立／兼容功能页**（`/help`、`/connections/test`、`/admin/row-policy-templates`、`/admin/authorization-summary`、`/admin/audit-reconciliation`）与 **10 条详情／编辑子路由**：同样使用统一 `PageHeader`（唯一 H1）与无横向溢出，H1 按实体／页内语境命名，不强求与侧栏父项同名；③ **壳外认证页 `/login`**：不进 `AppFrame`／`PageHeader` |
| 5 个基准页（显式钉死） | Token 凭据（`/admin/tokens`）、语义资产（`/catalog`）、业务 Skill（`/skills`）、启用表范围（`/connections/enabled-tables`）、Agent 列表（`/admin/agents`）——与 1/4 SC-08 保持 1:1 一致；其中 4 页存量非 Radix 浮层（`Tokens.tsx:526`、`RenewTokenDialog.tsx:59`、`CatalogBatchPanel.tsx:170`、`TableWhitelist.tsx:1513`、`AgentList.tsx:506`）、`Catalog.tsx` 唯一旧 `StatusBadge.tsx` 及 `SkillList.tsx:327,365,392,536` 局部状态／裸错误态均纳入本条 2/4 S3 首批收敛 |
| 共享原语 | `ui/Button.tsx`、`ui/ModalDialog.tsx`（S3 补 `closeDisabled` prop 对齐 1/4 §3.6）／`ui/SideDrawer.tsx`／`ui/ConfirmDialog.tsx`、`ui/DataGrid.tsx`、`MetricCard.tsx`（S3 纳入 `ui/index.ts`）、`AsyncRegion.tsx`、`ui/EmptyState.tsx`、`ui/StatusPill.tsx`（**裁定：`size="xs"` 由 `text-[10px]` 升为 `12px`，消除与 1/4 最小字号冲突；迁完 `Catalog.tsx` 后删除 `StatusBadge.tsx`**）、**Toast 唯一宿主**（第三方 `sonner`，`webui/src/app/App.tsx:733` `<Toaster richColors position="bottom-right" />`，不另造 `Toast.tsx`）、**FilterInput 真实协议**（`webui/src/lib/useUrlMirroredField.ts` Hook + `.pl-input` 样式合同＋`lint:url-driven-input`，不强制新建第二套输入组件） |
| 存量债务基线（3/4 & 4/4 分批清零） | `main @ 2a8feae9` 实盘：17 个手写 `pl-drawer-backdrop`、7 个手写 `pl-modal-backdrop`、12 个 `pl-wiki-preflight-*` 及 5 处局部自写状态标签；本条 S3 在 `lint:design-system` 建立只减不增基线并先清零 5 个基准页，其余 23 页由 3/4、4/4 分批清零 |
| 状态表达 | 首访、空、加载、错误、0 条、成功、部分（对齐 `16-patterns-states.md`） |
| 动作预算 | 页头可见动作 ≤ 3；同一 action group 至多一个 primary |
| 可访问性 | 浮层名称、焦点进入与归还、键盘关闭（提交中 `closeDisabled` 除外）、无名称控件 |

## 3. 统一规则

1. 每个壳内路由恰好一个 H1 与一个 `PageHeader`；28 个侧栏主入口的默认首屏 H1 与 `webui/src/app/navigation.ts` 侧栏名称一致，且 `PageHeader` 对 string 与 ReactNode（带翻译防御 JSX）标题一致抑制末项同名面包屑。
2. 同类列表页统一使用 `pl-data-grid`（`ui/DataGrid.tsx`）、`MetricCard`、`AsyncRegion` 与 `useUrlMirroredField`（`.pl-input`）共享筛选输入合同。
3. 页头动作超过 3 个时下沉到页内 action group；不在页头堆按钮。
4. 浮层统一 Radix 基座（`ui/ModalDialog.tsx`、`ui/SideDrawer.tsx`、`ui/ConfirmDialog.tsx`）；打开后焦点进入，`Esc` 关闭（`closeDisabled` 提交通道除外），关闭后焦点归还；破坏性确认框必须有可访问名称。
5. Toast 统一通过 `sonner` 挂载于 `App.tsx:733` `<Toaster richColors position="bottom-right" />` 固定右下角落点，天然避让页头动作。
6. 状态标签收敛至 `ui/StatusPill.tsx` 语义 tone（`size="xs"` 统一 ≥ 12px，消费 `REQ-0214 (1/4)` v0.2 Token，零硬编码色值）；迁完 `Catalog.tsx` 后删除 `StatusBadge.tsx`；同一状态维度不得互相否定。
7. 空态必须在面板内使用 `ui/EmptyState.tsx`（对齐 `16-patterns-states.md`）写明原因，并给出可执行下一步。
8. 侧栏与路由保持 `webui/src/app/navigation.ts` 现有 7 分组／28 入口；禁止同数量下的重排、跨组挪动、未登记路由别名或 `CommandPalette`/面包屑标签漂移；由 `navigation.test.ts` + `e2e:release-ux` 共同锁定（不依赖仅查文案越界的 `lint:ia-boundary`）。

## 4. 验收

| 编号 | 条件 |
|---|---|
| SC-01 | 28 个侧栏主入口默认首屏均使用统一 `PageHeader`，唯一 H1 且与 `navigation.ts` 侧栏同名（含带翻译防御 JSX 的 `/admin/ops-steps` 与 `/admin/tokens` 不出现同名重复面包屑）；侧栏外 6 个独立功能页与 10 条详情子路由使用统一 `PageHeader` 与唯一 H1 |
| SC-02 | 28 个入口页头可见动作 ≤ 3，且同一 action group 至多一个 primary（由结构测试机检） |
| SC-03 | 5 个基准页列表／数据视图全部统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion` 与 `useUrlMirroredField` 共享筛选输入；全站存量偏差纳入只减不增基线 |
| SC-04 | 5 个基准页空／加载／错误／0 条态均在面板内写明原因（遵循 `16-patterns-states.md`），并提供可执行下一步 |
| SC-05 | 5 个基准页全部浮层（含 `Tokens`、`RenewTokenDialog`、`CatalogBatchPanel`、`TableWhitelist`、`AgentList.NewAgentModal`）收敛至 Radix `ui/{ModalDialog,SideDrawer,ConfirmDialog}`，具备可访问名称、焦点进入／归还、`Esc` 关闭与 `closeDisabled` 提交保护；全站非 Radix 手写浮层纳入 `lint:design-system` 只减不增基线 |
| SC-06 | 5 个基准页表单控件均有可访问名称；筛选输入通过 `lint:url-driven-input` 与 IME 组合安全校验 |
| SC-07 | `ui/StatusPill` `size="xs"` 升级为 ≥ 12px 且消费 1/4 Token，`StatusBadge.tsx` 迁移并移除；5 个基准页状态标签全收敛至 `StatusPill` 且同状态维度不互相否定 |
| SC-08 | 28 个侧栏入口（及 5 个基准页前台浏览器＋即时计时，页面与 API 耗时分列）在 `1440×900` 与 `1280×800` 视口下无文档级横向溢出；S3 扩展 `e2e:release-ux`（覆盖 `1920×1080` + `1440×900` + `1280×800`）并通过 `cd webui && npm run test -- src/__tests__/navigation.test.ts` 锁定 7 分组／28 入口零漂移 |

## 5. 非目标

- 不增删改一级分组、二级菜单项、路由或页内分页 Tab。
- 不做逐页像素级视觉重做；由 3/4 与 4/4 子项 Spec 承接。
- 不新增产品能力、API 或 KTX 变更。
- 不做移动窄屏。

## 6. 变更记录

| 版本 | 变更 |
|---|---|
| v0.3 登记校准 | 2026-12-27：按 2026-12-25 S5 收口与跑次，将前置基座由 1/4 S2 改为 1/4 S5。阶段、范围与验收判定保持 S5。同日注明 3/4、4/4 余量推迟至 `v0.45.x`，本条目标版本仍为 `v0.45.0`。 |
| v0.3 | 2026-12-25：按二轮源码级独立审阅（`main @ 2a8feae9`）闭合 4 项缺口：① 裁定 `ui/StatusPill.tsx:31` `size="xs"` 升为 ≥ 12px 对齐 1/4 Token、`ModalDialog` 补 `closeDisabled`、`PageHeader.tsx:55-61` 修复 ReactNode 标题面包屑抑制 Bug、`StatusBadge.tsx` 迁完 `Catalog.tsx` 即移除；② 显式锚定 Toast（`sonner` + `App.tsx:733`）与 FilterInput（`useUrlMirroredField.ts` + `.pl-input`）真实实现，补引 `16-patterns-states.md`；③ 明确 2/4 S3 交付边界（共享原语底座＋5 个基准页名单及自身 4 页非 Radix 浮层收敛＋全站 28 入口多视口结构门禁；其余 23 页存量债务由 3/4、4/4 分批清零），并界定侧栏外 6 页、10 条子路由、`/login` 与 `/wiki` 编辑态规则；④ 补齐 `navigation.test.ts` IA 冻结断言、`e2e:release-ux` 扩展 `1440×900`/`1280×800` 横向溢出与 `lint:design-system` 非 Radix 浮层只减不增基线；二轮独立终审裁决 READY 并维持 **S2 终稿确权**（未获 S3 开发授权） |
| v0.2 | 2026-12-25：对照 `main @ 2a8feae9` `webui/src/app/navigation.ts` 校准入口数（7 分组／28 入口，含 `/admin/ops-steps`）；衔接 `REQ-0214 (1/4)` v0.2 Token 合同；经一轮独立终审推进至 S2 |
| v0.1-draft | 2026-12-07：首版草案；只落盘，不授权代码 |
