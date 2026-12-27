# Lucy 0.45 设计基座与 Token 精修 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.2** |
| 日期 / 目标版本 | 2026-12-25／`v0.45.0` |
| 功能编号 / 优先级 | `REQ-0214`（伞形子项 1/4）／`P1` |
| 台账号 | 无 |
| 阶段 | **S5** |
| 状态 | S5｜功能合同已收口（2026-12-25 隔离 Docker `lean` 真实前台 Chrome `159.0.8154.113` 10/10 页面×视口 PASS；6/6 可触发浮层焦点合同通过，2 处 `/skills` 可选预检浮层 skipped；见[收口记录](../reviews/2026-12-25-req0214-ux-foundation-s5-closure-record.md)与[跑次](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md)）；≠ 可上线 |
| 授权边界 | 2026-12-25 已按[配对 Plan](../plans/lucy-20261207-ux-foundation-and-tokens-plan.md)获得子项 1/4 开发授权并完成实现与收口。此授权不延伸至 3/4、4/4、后续改版或导航 IA。3/4、4/4 余量已于 2026-12-27 推迟至 `v0.45.x`。 |
| 需求来源 | [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) · [0.45 UX/UI Roadmap](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) |
| 配对 Plan | [lucy-20261207-ux-foundation-and-tokens-plan.md](../plans/lucy-20261207-ux-foundation-and-tokens-plan.md) |
| 独立审阅 | [2026-12-25-req0214-ux-foundation-s2-independent-review.md](../reviews/2026-12-25-req0214-ux-foundation-s2-independent-review.md) |
| 测试台 | [`UAT-SUITE-UX-FOUNDATION`](../qa/uat/suites/ux-foundation-and-tokens/suite.md) **PASS**（[2026-12-25 跑次](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md)；范围及跳过项见状态行） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在保持现有 Lucy 视觉方向的前提下，给出一套可执行、可验收的设计基座规则，使颜色、对比度、字号、间距、点击区、焦点与状态色不再由页面各自发明。
- 本条出口：SC-01–SC-08。
- 不在本条出口：整库旅程、Agent 路径、跨模块或系统级故障演练、证据等级、逐页浏览器走查。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None。`token`、`对比度`、`最小字号`、`点击区` 均为设计与验收工程术语，不新增用户可见产品术语。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/01-foundations-color.md`
- `webui/docs/design-system/02-foundations-grid-spacing.md`
- `webui/docs/design-system/03-foundations-typography.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/12-components-metric-card.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [x] 颜色、间距、字号、圆角与状态色只从现有 token 取值；不新增第二套视觉 token。
- [x] 保持 Lucy 品牌色与现有灰阶方向，不采用 Readdy 原型的蓝灰视觉语言。
- [x] 新增或修订视觉规则先落设计系统章节，再落页面；临时决策必须有升级期限。
- [x] 每个落地页面在 PR／交付说明中写 `Design System Compliance`，说明引用章节与遵循点。

### Exceptions (If Any)

- 当前无豁免。WCAG 2.2 AA 对比度、12px 最小辅助字号（例外须登记期限）与 24×24px 最小行内点击区已于 2026-12-25 获委托人整包确认。

### Follow-up Needed

- 1/4 已完成设计系统章节补强、共享 token／点击区／焦点修复，以及 5 个基准页真实前台浏览器复核与计时留证。其余入口的逐页迁移由 3/4、4/4 承接。

## 交互合同豁免

- 原因：本 Spec 仅定义设计基座与 token 规则，不改变用户可见 WebUI 表面；1/4 已授权范围内的共享层与 5 个基准页落地不改变路由与导航 IA。其余页面改动由 3/4、4/4 子 Plan 承载交互合同。
- 不改变：现有路由、导航项、页面业务操作与交互结构。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 结果可读性依赖各页自行实现 | 结果页与错误文案遵循同一可读性基线 | ↑ | SC-02／SC-06 | 若对比度调整导致视觉变化，先做基准页浏览器复核 |
| P2 治理方 | 同一视觉问题在多个页面重复出现 | 共享 token 与规则减少逐页返工 | ↑ | SC-01／SC-07 | 存量页面只减不增，按批次迁移 |
| P3 运维方 | 运行观察页字号、状态色不一致 | 状态与告警语义更稳定 | ↑ | SC-03／SC-05 | 状态色变更须保留文字标签，不只靠颜色 |
| P4 管理层 | 概览与摘要的层级不稳定 | 同一指标卡与页头层级更可扫读 | ↑ | SC-04／SC-08 | 不改变指标口径与数据来源 |

## 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条只统一视觉基座，不改业务路径。 |
| 2 | 若增加门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。视觉门禁只影响页面呈现；合法操作路径由逐页 Plan 的浏览器验证覆盖。 |
| 3 | 验收是否同时覆盖“约束触发”与“合法路径成交”？ | 是。SC 既验 token／lint 约束，也验基准页仍可完成主任务。 |
| 4 | 是否避免把宿主缺席／凭据缺席记成 BLOCKED 冒充收口？ | 是。本条不依赖 Agent 宿主或客户凭据。 |

## 核心流程（伪代码）

伪代码豁免：本 Spec 定义设计基座规则与验收，不引入运行时算法；落地流程由配对 Plan 描述。

## 夹具与验证边界

- 最低充分档：`lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，无需万表造数或独立重灌数据。
- Compose 生命周期：按 `docker compose -f deploy/compose/<file>.yml -p <project>` 管理，验证结束执行 `down` 保留卷。
- 浏览器与计时约束：SC-02／SC-05／SC-08 须在 5 个基准页执行真实前台浏览器复核并分列记录页面 primaryReady 耗时与 API 耗时。

## 1. 背景

Lucy WebUI 已有一套设计系统和共享原语，但存量页面仍存在对比度、字号、点击区、状态色、焦点与页面骨架不一致。Readdy 原型只能作为局部视觉参考，不能替代现有 token 与设计系统。本 Spec 处理基座规则，并在已授权范围内完成共享层与 5 个基准页落地；其余入口不在本条出口。

## 2. 合同范围

| 范围 | 内容 |
|---|---|
| Token | 背景、前景、边框、品牌、强调、成功／警告／危险、导航选中态 |
| 对比度 | 正文、辅助文字、链接、状态文字、按钮文字 |
| 字号 | 正文、辅助文字、徽章、表格、代码 |
| 间距与圆角 | 页面栅格、卡片内边距、表格密度、浮层圆角 |
| 点击区 | 行内操作、图标按钮、分段控件、关闭按钮 |
| 焦点 | `:focus-visible` 可见、浮层焦点进入与归还 |
| 状态色 | 成功／警告／危险只用于语义，不用于装饰 |

## 3. 基座规则（已冻结标准）

1. 正文与背景对比度目标 ≥ 4.5:1；大字与图形目标 ≥ 3:1。
2. 正文与辅助文字最小字号 12px；更小字号必须登记例外并说明场景。
3. 独立操作点击区 ≥ 24×24px；不改变视觉尺寸时用 padding 或伪元素扩大。
4. token 是唯一来源；页面不得硬编码裸 hex／rgb。
5. 状态色用于文字时必须使用对应的 strong token；不得用浅色状态色直接渲染小号文字。
6. 浮层打开后焦点进入；`Esc` 可关闭（提交中除外）；关闭后焦点归还。
7. 同一状态维度不得互相否定；同一页面只允许一个主操作。

## 4. 验收

| 编号 | 条件 |
|---|---|
| SC-01 | 设计系统与页面均只使用现有 token；新增 token 必须先登记章节 |
| SC-02 | 基准页正文／辅助文字／链接／状态文字达到约定的对比度阈值 |
| SC-03 | 正文与辅助文字达到最小字号；例外有登记与期限 |
| SC-04 | 独立操作点击区达到最小尺寸；视觉尺寸不变 |
| SC-05 | 浮层键盘关闭、焦点进入与归还通过真实浏览器验证 |
| SC-06 | 页面源码无裸 hex／rgb；`lint:design-system` 无新增违规 |
| SC-07 | `lint:terminology`、`lint:ia-boundary`、`lint:url-driven-input` 通过 |
| SC-08 | 至少 5 个基准页——Token（`/admin/tokens`）、语义资产（`/catalog`）、业务 Skill（`/skills`）、启用表范围（`/connections/enabled-tables`）、Agent 列表（`/admin/agents`）——完成真实前台浏览器复核与计时留证（路由已按 `webui/src/app/App.tsx` 与 `navigation.ts` 核实） |

## 5. 非目标

- 不重做页面布局与信息架构。
- 不新增产品能力、API 或数据口径。
- 不采用 Readdy 蓝灰视觉语言。
- 不做移动窄屏。

## 6. 终稿裁定记录（原 OQ-01–OQ-03 已闭合）

| 编号 | 问题 | 最终裁定（2026-12-25 委托人确认） |
|---|---|---|
| OQ-01 | 是否采用 WCAG 2.2 AA 作为硬标准 | **已闭合：采用**（正文 ≥ 4.5:1，大字与图形 ≥ 3:1） |
| OQ-02 | 辅助文字最小字号是否 12px | **已闭合：采用**；更小字号例外须登记场景与期限 |
| OQ-03 | 行内操作最小点击区是否 24×24px | **已闭合：采用**；不改视觉尺寸时以 padding 或伪元素扩大 |

## 7. 变更记录

| 版本 | 变更 |
|---|---|
| v0.2 登记校准 | 2026-12-27：按 2026-12-25 配对 Plan、跑次与收口记录，对齐授权边界、测试台指针与已完成 Follow-up。阶段、范围与验收判定保持 S5。同日注明 3/4、4/4 余量推迟至 `v0.45.x`，本条目标版本仍为 `v0.45.0`。 |
| v0.2 | 2026-12-25：闭合 OQ-01–OQ-03（委托人整包采纳）、补齐最低充分夹具档（`lean`）与 SC-08 五个基准页现行路由（含 `/catalog` 规范化）；独立终审 `READY` 并推进 **S2（终稿已确权）**，未获开发授权 |
| v0.1-draft | 2026-12-07：首版草案；只落盘，不授权代码 |
