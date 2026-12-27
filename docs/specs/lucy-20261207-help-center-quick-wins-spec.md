# Lucy Help Center `/help` 快赢优化 Spec（终稿）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.3** |
| 日期 / 目标版本 | 2026-12-07／`v0.45.0`（2026-12-27 单项授权） |
| 功能编号 / 优先级 | `REQ-0215`／`P1` |
| 台账号 | 无（本条不挂台账号；`UX-HELP-005`–`009` 仅为反馈台账编号） |
| 阶段 | **S5** |
| 状态 | S5｜v0.3 终稿已确权（2026-12-07，委托人复核通过）；开发授权已获得，五项功能合同收口 · [收口](../reviews/2026-12-27-req0215-help-quick-wins.md) |
| 授权边界 | 2026-12-27 委托人单独授权五项改动补齐与验证，再与 REQ-0326 集成。旧线四条底座未全绿，保留原判定，本次只对本条单列放行。 |
| 需求来源 | [REQ-0215](../backlog/entries/REQ-0215-help-center-quick-wins.md) |
| 配对 Plan | [lucy-20261207-help-center-quick-wins-plan.md](../plans/lucy-20261207-help-center-quick-wins-plan.md) |
| 测试台 | `UAT-SUITE-HELP-CENTER-QUICK-WINS`[独立套件](../qa/uat/suites/help-center-quick-wins/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：在不改变 `/help` 三栏 IA、搜索接口和正文信息架构的前提下，完成五项首屏级快赢：统一“系统手册”术语、去掉重复标题/导语、清理搜索摘要深链噪声、把页头开发向信息收敛到 AI Resources、给搜索空态补可执行下一步。
- 本条出口：SC-01–SC-08。
- 不在本条出口：搜索分组筛选、角色卡、Readdy 原型、整库旅程、发布取证、客户环境。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None。`文档信息`、`搜索摘要`、`下一步去向` 为评审与实现术语；用户可见主术语沿用“系统手册”“快速开始”“搜索”“更新时间”。`AI Resources` 只在既有技术资源页使用，并继续加 `translate="no"` 与 `notranslate` 防御；本批不把它放进普通搜索空态。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/14-components-filter-input.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 继续复用现有 `PageHeader`、搜索输入、空态与三栏文档布局，不新增第二套页面骨架。
- [ ] 页头不新增 `primary`；“返回系统概览”保持 `secondary`；`llms.txt` 下载入口迁到 AI Resources **文章操作区**，仍走 `ApiDownloadLink`，不放在任何页头。
- [ ] 搜索空态使用既有 `pl-notice` / 空态表达，不引入插画或新视觉模式。
- [ ] 搜索高亮与选中态按正文 4.5:1 对比度复核；选中态必须同时有左侧指示条或下划线，不以颜色为唯一线索。

### Exceptions (If Any)

- 无。若实现中确需新增“文档信息”视觉模式，先在 `99-governance.md` 记录临时决策，再升级为正式章节。

### Follow-up Needed

- 本条对 REQ-0188 的 E6/E7/SC-04 发起受控修订；终稿确权时须一并确认该修订，未确认前不得实施。
- 执行后把 `UX-HELP-005`–`UX-HELP-009` 按台账规则更新到 Fixed / Verified。

## 与 REQ-0188 的关系

[REQ-0188／AI-Native Help Docs](lucy-20261204-help-center-ai-native-docs-spec.md) 已收口，其 SC-04、E6、E7 把页头 `llms.txt`（`ApiDownloadLink`）与来源路径列为验收合同。本条**显式发起受控修订**：

1. 来源路径从页头移除，迁到 AI Resources 页文章信息区可见。
2. `llms.txt` 下载能力保留，但入口从全局页头迁到 AI Resources **文章操作区**（与 Copy as Markdown／.md 并列）；仍使用 `ApiDownloadLink`，不再放在任何页头。
3. `webui/scripts/download-surfaces.manifest.json` 的 `HelpCenter.tsx` 触发点数量、`help-center-v2.test.tsx` 与 `help-center.test.tsx` 的断言同批更新。
4. 本修订在终稿确权前不生效；不得把本条草案当作已经覆写 REQ-0188。

## 交互合同

- 路由：/help、/help/:pageId
- 基准页：/skills
- 一件事：完成 `/help` 五项快赢：术语一致、标题/导语去重、搜索摘要降噪、页头开发向信息收敛到 AI Resources、搜索空态下一步。
- 状态：首访：可用；空：不适用：帮助页始终有默认页；加载：可用；错误：可用；0 条：可用；成功：可用；部分：不适用：无部分态
- 主动作：本页无 primary；“返回系统概览”保持 secondary；AI Resources 文章操作区保留 llms.txt 下载；本批不做新增 primary
- 决定信息：更新时间、当前分组、搜索关键词与结果数；来源路径与 llms.txt 在 AI Resources 页文章信息区与文章操作区可见
- 术语：已登记：系统手册、快速开始、搜索、更新时间
- 台账：`UX-HELP-005`、`UX-HELP-006`、`UX-HELP-007`、`UX-HELP-008`、`UX-HELP-009`
- 状态维度：同一状态维度不得互相否定

## 元素清单

- E1｜/help｜首访｜左侧目录与默认页｜默认页可见；H1 与面包屑统一为“系统手册”；未加载或 legacy 视图允许同名面包屑被 PageHeader 抑制隐藏
- E2｜/help｜加载｜文档内容区｜加载态不伪装成空页，保留页面结构
- E3｜/help｜错误｜文档内容区｜错误态为中文产品文案，并提供重试
- E4｜/help｜0 条｜搜索结果区｜搜索无结果时给出清除关键词、查看常见问题速查、进入快速上手的下一步
- E5｜/help｜成功｜搜索结果区｜每条结果只显示业务摘要，不出现“深链：”或 `/help?section=`
- E6｜/help｜主动作｜页头｜“返回系统概览”保持 secondary；本页无 primary；llms.txt 不出现在页头
- E7｜/help｜决定信息｜页头与文章头｜显示更新时间、当前分组、搜索关键词与结果数；来源路径与 llms.txt 在 AI Resources 页文章信息区与操作区可见
- E8｜/help/:pageId｜首访｜文章区｜文章标题只出现一次，导语不与正文首段重复；锚点 id 保留
- E9｜/help/:pageId｜加载｜文章区｜加载态不伪装成空页，保留页面结构
- E10｜/help/:pageId｜错误｜文章区｜页面不存在时给出中文错误与可重试/返回路径
- E11｜/help/:pageId｜0 条｜搜索结果区｜搜索无结果时给出清除关键词、查看常见问题速查、进入快速上手的下一步
- E12｜/help/:pageId｜成功｜搜索结果区｜每条结果只显示业务摘要，不出现“深链：”或 `/help?section=`
- E13｜/help/:pageId｜主动作｜页头与 AI Resources 文章操作区｜“返回系统概览”保持 secondary；AI Resources 文章操作区保留 llms.txt 下载；本批不做新增 primary
- E14｜/help/:pageId｜决定信息｜页头与文章头｜显示更新时间、当前分组、搜索关键词与结果数；来源路径与 llms.txt 在 AI Resources 页文章信息区与操作区可见

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 查拒绝原因时被页头技术信息干扰 | 页头更轻，搜索摘要更像业务描述 | ↑ | SC-01／SC-03 | 保留搜索与目录入口，不改问数路径 |
| P2 治理方 | 术语与重复标题造成阅读噪声 | 标题、导语、面包屑一致，查找更快 | ↑ | SC-01／SC-02 | 不改变正文与链接结构 |
| P3 运维方 | 排障时先看到来源路径与 `llms.txt` | 先看到更新时间与搜索入口；来源与 llms 在 AI Resources 文章区仍可达 | ↑ | SC-04 | 下载能力保留，仅迁移入口 |
| P4 管理层 | 同一页出现两套术语 | 统一为“系统手册” | ↑ | SC-01 | 不改变内容含义 |

## 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。只降噪与补下一步，不删搜索、目录、正文或返回入口；llms 下载只迁移入口。 |
| 2 | 若增加门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。搜索空态保留清除关键词、常见问题速查与快速上手三条互斥路径；AI Resources 文章区保留 llms 下载。 |
| 3 | 验收是否同时覆盖“约束触发”与“合法路径成交”？ | 是。SC 既验噪声移除，也验搜索、目录、返回系统概览与 llms 下载仍可用。 |
| 4 | 是否避免把宿主缺席／凭据缺席记成 BLOCKED 冒充收口？ | 是。本条不依赖 Agent 宿主或客户凭据。 |

## 核心流程（伪代码）

```text
buildHelpPage(page):
  markdown = page.markdown
  headings = page.headings

  # QW-2: description 始终保留，服务 llms.txt / nav / 任务路由表
  description = extractPageDescription(markdown, page.title)
  firstParagraph = plainText(firstBodyParagraph(markdown))
  descriptionDuplicatesLead = normalize(description) == normalize(firstParagraph)

  # 保留页面 id 锚点；只隐藏与 page.title 同名的首个展示标题
  if cleanTitle(headings[0].title) == page.title:
    firstSectionMarkdown = stripLeadingHeading(firstSectionMarkdown)

search(query):
  # QW-3: 匹配、计分、摘要使用同一份清洗文本
  cleanBody = stripDeepLinks(body)
  cleanBody = removeMarkdownMarkup(cleanBody)
  bodyLower = cleanBody.toLowerCase()
  firstIndex = bodyLower.indexOf(query)
  snippet = snippetFrom(cleanBody, firstIndex)

# QW-4: 页头只保留 secondary 返回；llms 下载迁到 AI Resources 文章操作区
renderHeader(page):
  return [secondary("返回系统概览")]

renderArticleActions(page):
  actions = [copyMarkdown(), markdownLink()]
  if page.id == "ai-resources":
    actions += ApiDownloadLink("/api/help/llms.txt")

renderEmptySearch():
  showSteps("清除关键词", "查看常见问题速查", "进入快速上手")
```

## 1. 背景

当前 `/help` 已是最新三栏文档站：左侧目录、中间正文、右侧 On this page；1440/1280 下无横向溢出，导航与搜索耗时均在数百毫秒内。剩余问题集中在信息层级与内容噪声。REQ-0188 已把页头 `llms.txt` 与来源路径纳入验收合同，因此本条的 QW-4 必须按受控修订处理，不能直接删入口。

## 2. 五项快赢

| 编号 | 快赢 | 现状 | 目标 |
|---|---|---|---|
| QW-1 | 术语与面包屑 | H1“系统手册”，面包屑“系统帮助 / 分组”；`breadcrumbs.ts` 与 legacy 视图也含“系统帮助” | 面包屑改为“系统手册 / 分组”；同步 `breadcrumbs.ts`、legacy 视图与测试；同名单项面包屑被抑制是预期行为 |
| QW-2 | 标题与导语去重 | 文章头与正文重复“常见问题速查”；导语重复首段 | 服务端保留 `description` 供 llms.txt / nav / 任务路由表使用，只补 `descriptionDuplicatesLead` 布尔位；前端据此隐藏导语；只隐藏同名首个展示标题，保留锚点 |
| QW-3 | 搜索摘要降噪 | 每条摘要以“深链：/help?section=…”开头 | 只剥离深链模板；保留正常“入口：”文案；匹配、计分、摘要使用同一清洗文本 |
| QW-4 | 页头信息降噪 | 页头并列来源路径与 `llms.txt` | 来源路径迁到 AI Resources 文章信息区可见；llms 下载入口迁到 AI Resources 文章操作区，仍用 `ApiDownloadLink`；显式修订 REQ-0188 E6/E7/SC-04 |
| QW-5 | 搜索空态下一步 | 只有“未找到与…相关的手册内容” | 补清除关键词、查看常见问题速查、进入快速上手三条互斥动作；AI Resources 留在左侧边栏底部，不放进普通空态 |

## 3. 验收

| 编号 | 条件 |
|---|---|
| SC-01 | H1 与面包屑统一为“系统手册”；`HelpCenter.tsx`、`breadcrumbs.ts`、legacy 视图不再把“系统帮助”作为面包屑；同名单项面包屑被抑制是预期行为并写入测试 |
| SC-02 | 文章页标题只出现一次；导语不与正文首段重复；`page.description` 始终保留供 llms.txt / nav / 任务路由表使用；首个同名 H2 不再重复渲染；页面 id 锚点保留 |
| SC-03 | 搜索结果摘要不含“深链：”或 `/help?section=`；正常“入口：/overview”等业务指引不被误删；匹配、计分、摘要使用同一清洗文本 |
| SC-04 | 所有页头不再展示来源路径与 `llms.txt`；AI Resources 文章信息区可见来源路径，文章操作区提供 `ApiDownloadLink` 下载；`download-surfaces.manifest.json` 的 `help-llms-txt` 路由改为 `/help/ai-resources` 并同步触发点；REQ-0188 修订显式登记 |
| SC-05 | 搜索空态给出清除关键词、查看常见问题速查、进入快速上手三条互斥下一步；不出现未登记的 AI Resources 文案 |
| SC-06 | 搜索高亮与选中态小号文字对比度 ≥ 4.5:1；选中态同时有左侧指示条或下划线，不以颜色为唯一线索 |
| SC-07 | `help-center.test.tsx`、`help-center-v2.test.tsx` 与 `webui/server/__tests__/help-pages.test.ts` 覆盖五项快赢；`lint:terminology`、`lint:url-driven-input`、`webui lint:design-system`、`webui lint:button-feedback` 通过 |
| SC-08 | 1440×900 与 1280×800 真实浏览器复核 E1–E14；无横向溢出；搜索、目录、返回系统概览与 AI Resources 下载均可用 |

## 4. 非目标

- 不新增搜索分组筛选、角色卡或新页面。
- 不改变三栏布局、导航项、路由、搜索接口或正文信息架构。
- 不引入 Readdy 视觉语言。
- 不做移动窄屏。

## 5. 变更记录

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-07：首版草案；只落盘，不授权代码 |
| v0.2-draft | 2026-12-07：按第一轮审阅意见修订 QW-1–QW-5：补 breadcrumbs/legacy/测试、服务端去重、搜索清洗同源、QW-4 受控修订 REQ-0188、空态去 AI Resources、按钮 primary/secondary 与视口语义修正 |
| v0.3-draft | 2026-12-07：按第二轮审阅意见修订：QW-2 改为保留 description + `descriptionDuplicatesLead` 布尔位；QW-4 下载入口落到 AI Resources 文章操作区；QW-5 改为清除关键词/常见问题速查/快速上手三条互斥动作；同步 manifest 路由与残余文案 |
| v0.3 | 2026-12-07：委托人复核通过，终稿确权（无 Codex 终审；委托人在对话中明示「认同通过，v0.3-draft 具备进入终稿确权条件」并选择执行终稿确权）。**终稿确权 ≠ 开发授权**；实现未开始；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
