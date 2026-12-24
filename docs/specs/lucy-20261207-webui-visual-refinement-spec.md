# Lucy 0.45 WebUI 28 入口视觉精修 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.2** |
| 日期 / 目标版本 | 2026-12-25（初稿 2026-12-07）／`v0.45.0` |
| 功能编号 / 优先级 | `REQ-0214`（伞形子项 4/4）／`P1` |
| 前置基座 | [REQ-0214 1/4 设计基座 v0.2 S2](lucy-20261207-ux-foundation-and-tokens-spec.md) · [REQ-0214 2/4 壳层与原语 v0.2 S2](lucy-20261207-global-shell-and-primitives-spec.md) · [REQ-0214 3/4 旅程体验 v0.2 S2](lucy-20261207-journey-ux-unification-spec.md) |
| 台账号 | 无 |
| 阶段 | **S2** |
| 状态 | S2｜v0.2 终稿已确权（2026-12-25 独立对抗评审通过，报告见 [`2026-12-25-req0214-4of4-s2-independent-review.md`](../reviews/2026-12-25-req0214-4of4-s2-independent-review.md)）。未获开发授权；**≠ S3 开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 授权边界 | 仅终稿确权（S2）；不得修改运行代码、导航 IA、设计系统正文或页面实现。未来施工须另获委托人 S3 开发授权 |
| 夹具与验证边界 | 最低充分档 **lean**（复用已有 Docker 卷与真实浏览器 1440×900／1280×800，水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)） |
| 需求来源 | [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) · [0.45 UX/UI Roadmap](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) |
| 配对 Plan | [lucy-20261207-webui-visual-refinement-plan.md](../plans/lucy-20261207-webui-visual-refinement-plan.md) |
| 测试台 | `UAT-SUITE-WEBUI-VISUAL-REFINEMENT`（待建；当前 NOT RUN；本 Spec 不主张 UAT PASS） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在冻结现有 7 分组／28 入口 IA（以 `webui/src/app/navigation.ts` 为单一事实源）的前提下，把 28 个入口的视觉细节统一到现有 Lucy 设计语言，做到同类页面同一层级、同一密度、同一间距、同一动作层级与同一状态表达。
- 本条出口：SC-01–SC-08。
- 不在本条出口：新增产品能力、导航 IA 变更、整库发布取证、客户环境、移动窄屏。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None。`视觉精修`、`密度`、`层级`、`动作层级` 为设计与验收工程术语，不新增用户可见产品术语。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/01-foundations-color.md`
- `webui/docs/design-system/02-foundations-grid-spacing.md`
- `webui/docs/design-system/03-foundations-typography.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/12-components-metric-card.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 保持现有 Lucy 视觉方向，不采用 Readdy 蓝灰视觉语言。
- [ ] 同类页面复用同一页面骨架、指标卡、表格、按钮层级与状态表达。
- [ ] 视觉值只从 token 取值；不硬编码第二套颜色、间距或字号。
- [ ] 每个页面改动由独立 Plan 写交互合同与浏览器验证。

### Exceptions (If Any)

- 无。若某页因业务对象特殊需要保留例外，在该页 Plan 写明原因、范围与升级期限。

### Follow-up Needed

- 逐页 Plan 补齐交互合同、元素清单与浏览器验证。
- 视觉精修中发现的新模式先补设计系统章节，再落代码。

## 交互合同豁免

- 原因：本 Spec 仅定义 28 入口视觉精修规则，不改变用户可见 WebUI 表面；具体页面改动由子 Plan 承载交互合同。
- 不改变：现有路由、导航项、页面元素与交互结构。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 结果与拒绝文案的视觉层级不稳定 | 结果、状态与下一步的层级更清晰 | ↑ | SC-03／SC-06 | 不改业务路径与拒绝语义 |
| P2 治理方 | 同类页面密度、间距、动作层级不一致 | 同类页面同一骨架与动作层级，减少重学 | ↑ | SC-01／SC-02 | 存量页面分批迁移 |
| P3 运维方 | 运行观察页信息密度不稳定 | 观察页层级与表格密度统一 | ↑ | SC-04／SC-07 | 不改变入口与路由 |
| P4 管理层 | 概览与摘要页视觉层级不一致 | 概览、评测、审计摘要同一层级模型 | ↑ | SC-05／SC-08 | 不改变指标定义 |

## 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。只精修视觉，不改业务路径。 |
| 2 | 若增加门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。视觉门禁不新增拒绝；合法路径由逐页 Plan 覆盖。 |
| 3 | 验收是否同时覆盖“约束触发”与“合法路径成交”？ | 是。SC 既验视觉一致性，也验页面主任务仍可完成。 |
| 4 | 是否避免把宿主缺席／凭据缺席记成 BLOCKED 冒充收口？ | 是。本条不依赖 Agent 宿主或客户凭据。 |

## 核心流程（伪代码）

伪代码豁免：本 Spec 定义逐页视觉精修规则与验收，不引入运行时算法；落地流程由逐页 Plan 描述。

## 1. 背景

现有 28 个入口（以 `webui/src/app/navigation.ts` `main @ 2a8feae9` 为唯一事实源，`4+2+4+2+5+8+3 = 28`）覆盖运行状态、数据接入、业务上下文、语义发布、质量评测、访问治理、系统设置 7 个分组。虽然已有设计系统，但不同页面在密度、层级、间距、按钮层级、表格列宽和状态表达上仍有差异。本 Spec 只处理视觉精修，不处理 IA、产品能力或后端逻辑。

## 2. 精修范围

| 层 | 内容 |
|---|---|
| 页面骨架 | 列表、概览、配置、编辑、详情五类 |
| 信息层级 | H1、说明、主操作、面板标题、辅助文字 |
| 密度 | 表格行高、卡片内边距、面板间距、列表行间距 |
| 动作层级 | primary／secondary／ghost／danger；页头与页内 action group |
| 表格 | 列宽、对齐、换行、滚动区、操作列 |
| 状态 | 空、加载、错误、0 条、成功、部分 |
| 视觉细节 | 圆角、分隔线、阴影、图标尺寸、空态面板 |

## 3. 28 入口清单

| 分组 | 入口（共 28 项，与 `webui/src/app/navigation.ts` 一一对应） |
|---|---|
| 运行状态（4） | 系统概览、调用监控、使用概况、运维步骤 |
| 数据接入（2） | 连接概览、启用表范围 |
| 业务上下文（4） | 语义资产、业务 Wiki、业务 Skill、指标清单 |
| 语义发布（2） | 发布工作台、发布记录 |
| 质量评测（5） | 评测用例、运行历史、趋势监控、现场提问、安全评测候选 |
| 访问治理（8） | Agent、Token 凭据、角色权限、行权限视图、访问关系图、访问日志、MCP 调试台、配置审计 |
| 系统设置（3） | 品牌外观、登录账户、版本信息 |

## 4. 精修规则

1. 同一分组内，同类页面使用同一页面骨架与同一动作层级。
2. 页头动作 ≤ 3，同一 action group 至多一个 primary。
3. 表格统一 `pl-data-grid`；不在表格外再套横向滚动层。
4. 指标卡统一 `MetricCard`；同类页面 KPI 数量与顺序一致。
5. 空态必须在面板内写明原因，并给出可执行下一步。
6. 辅助文字与状态色达到设计基座的可读性要求。
7. 长 ID／哈希值不得被裁切；需要换行或可访问滚动容器。
8. 1280×800 下不得隐藏关键列或关键字段。
9. 不改变文案主术语、指标定义、权限语义与业务逻辑。
10. 不顺手改导航、路由、页内分页 Tab。

## 5. 验收

| 编号 | 条件 |
|---|---|
| SC-01 | 28 个入口均有精修清单：页面骨架、动作层级、表格、指标卡、状态 |
| SC-02 | 同类页面使用同一骨架与同一动作层级；页头动作 ≤ 3、primary ≤ 1 |
| SC-03 | 列表页统一 `pl-data-grid`、`MetricCard` 与共享筛选输入 |
| SC-04 | 空／加载／错误／0 条态在面板内写明原因，并有可执行下一步 |
| SC-05 | 长 ID／哈希值、关键列、关键字段在 1280×800 下不被裁切 |
| SC-06 | 28 个入口在 1440×900 与 1280×800 无阻断性溢出 |
| SC-07 | 视觉值只从 token 取值；`lint:design-system` 无新增违规 |
| SC-08 | 每条 `UX-*` 反馈走 Open → Fixed → Verified；浏览器复核后才写 Verified |

## 6. 非目标

- 不增删改一级分组、二级菜单项、路由或页内分页 Tab（冻结主导航分母为 28 入口；旅程涉及的表编辑器、登录页、帮助中心 3 个非主导航页沿用同一设计基座与共享原语，通过各自子 Plan 与 `UX-*` 台账承接）。
- 不新增产品能力、API、KTX 变更或指标口径变更。
- 不做移动窄屏。
- 不采用 Readdy 视觉语言。

## 7. 变更记录

| 版本 | 变更 |
|---|---|
| v0.2 | 2026-12-25：Batch 3 终稿确权（S2）；按 `main @ 2a8feae9` `webui/src/app/navigation.ts` 将 27 入口校准为 28 入口（`业务上下文` 补齐 `指标清单 /metrics`）；补齐 `(子项 4/4)`、钉死 `前置基座`（1/4、2/4、3/4 均 v0.2 S2）与 `夹具与验证边界`（lean），并明示 3 个非主导航页归属；独立对抗评审 `PASS WITH MINOR`（零 Major） |
| v0.1-draft | 2026-12-07：首版草案；只落盘，不授权代码 |
