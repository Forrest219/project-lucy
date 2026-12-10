# Help Center Feedback

本页记录 `/help`（系统手册）相关 UI/UX 反馈。

## UX-HELP-001: 系统手册页头未复用统一 PageHeader 组件

Status: Fixed
Route: `/help`
Area: Header implementation consistency
Severity: P3
Reported: 2026-08-05

### Feedback
`/help` 页头仍在 `HelpCenter.tsx` 内手写 `pl-page-header` 结构，未复用 `PageHeader` 组件；虽然当前无冗余条数 badge，但组件实现路径与全站一级/二级页面不一致，后续样式演进存在漂移风险。

### Evidence
- 代码：`webui/src/pages/HelpCenter.tsx` 使用 `<header className="pl-page-header">` 手写 breadcrumbs/badges/title/actions。
- 检查结论：右上角为“来源路径 + 更新时间”上下文信息，不属于纯计数冗余。

### Expected
后续 wave 评估是否收敛到统一 `PageHeader` 组件，或明确将 `/help` 作为特殊页保留手写实现并补充维护规则。

### Browser Check
1. Open `/help`.
2. Verify header contains title/description/context/actions and no count badge.
3. Verify no duplicate page-title chips in top-right corner.

### Notes
Spec 92 / `wo-202608-25` 已落地：`HelpCenter.tsx` 改为复用 `PageHeader` 组件（本轮不做浏览器验证，仅 code review）。

## UX-HELP-002: 面包屑末项与 H1 重复（“系统手册”双重出现）

Status: Fixed
Route: `/help`
Area: Header information hierarchy
Severity: P2
Reported: 2026-08-05

### Feedback
页头同时出现 `系统帮助 / 系统手册` 与 H1 `系统手册`，末项与标题重复，形成可见冗余。

### Evidence
- 代码：`HelpCenter.tsx` 手写 breadcrumbs 末项固定为“系统手册”，且 H1 也是“系统手册”。
- 统一规则参考：`PageHeader` 标准中同名末项应抑制 breadcrumbs，避免标题重复。

### Expected
二选一：
1. 复用统一 `PageHeader` 并使用同名抑制规则；
2. 保留手写实现但删除末项同名 breadcrumb（或只保留“系统帮助”单项）。

### Browser Check
1. Open `/help`.
2. Verify header no longer shows duplicated “系统手册” at both breadcrumb tail and H1.

### Notes
Spec 92 / `wo-202608-25` 已落地：breadcrumbs 收敛为单项“系统帮助”，去除末项同名重复（本轮不做浏览器验证）。

## UX-HELP-003: 顶部返回动作语义与落点不一致

Status: Fixed
Route: `/help`
Area: Header action semantics
Severity: P3
Reported: 2026-08-05

### Feedback
按钮文案为“返回工作台”，但路由跳转到 `/`（当前会重定向到 `/catalog`），与全局“系统概览 /overview”心智不一致；用户容易误解为返回首页总览。

### Evidence
- 代码：`HelpCenter.tsx` 使用 `<Link ... to=\"/\">返回工作台</Link>`。
- 现网导航：品牌区主返回是“返回系统概览”，help 页动作语义与其不一致。

### Expected
明确统一策略：
1. 若期望返回总览：文案/路由统一到“返回系统概览”→`/overview`；
2. 若期望返回语义资产：文案明确“返回语义资产”→`/catalog`。

### Browser Check
1. Click header action on `/help`.
2. Verify destination matches button text semantics.

### Notes
Spec 92 / `wo-202608-25` 已落地：动作改为“返回系统概览”并跳转 `/overview`（本轮不做浏览器验证）。

## UX-HELP-004: 系统手册缺少关键词搜索，连接 KPI 术语无处可查

Status: Fixed
Route: `/help`
Area: Handbook search / connection KPI glossary
Severity: P2
Reported: 2026-08-05

### Feedback
`/help` 仅有 TOC 跳转，无法按 UI 文案搜索。连接概览「已发现表数」等 KPI 术语不在手册字面中，用户不知道去哪里查。

### Expected
1. `/help` 支持手册内关键词搜索，结果跳转 `?section=`。
2. 手册写明「已发现表数 / 已启用表数 / 服务器目录已发现表 / 未启用表」含义。

### Notes
Spec 111 / `wo-202608-44` 已落地：`GET /api/help/search` + HelpCenter 搜索 UI + 手册「连接概览指标说明」（本轮不做浏览器验证，仅 code review）。

## UX-HELP-005: 面包屑仍使用“系统帮助”，与 H1“系统手册”不一致

Status: Fixed
Route: `/help`
Area: Header information hierarchy
Severity: P2
Reported: 2026-12-07

### Feedback
H1 已统一为“系统手册”，但面包屑仍显示“系统帮助 / 快速开始”，主术语出现两套。

### Expected
面包屑改为“系统手册 / 当前分组”，不再出现“系统帮助”；同步 `webui/src/lib/breadcrumbs.ts`、legacy 视图与测试。未加载或 legacy 视图下同名单项面包屑被 `PageHeader` 抑制隐藏，属于既有规则的预期行为。

### Browser Check
1. Open `/help`.
2. Verify breadcrumb starts with “系统手册” and contains no “系统帮助”.

### Notes
`REQ-0215` 已落地：同步更新 `HelpCenter.tsx`（V2 与 legacy 视图）、`webui/src/lib/breadcrumbs.ts` 及单测；单测与 lint 全绿，待独立浏览器复核（SC-08）。

## UX-HELP-006: 文章标题与导语在文章头和正文中重复

Status: Fixed
Route: `/help`
Area: Article header / content hierarchy
Severity: P2
Reported: 2026-12-07

### Feedback
文章头显示“常见问题速查”，正文又出现“0. 常见问题速查”；文章头导语与正文首段重复。

### Expected
标题只出现一次；导语不与正文首段重复；同名首个 H2 不再重复渲染；页面 id 锚点保留。导语去重须在服务端用与 `extractPageDescription()` 相同的纯文本归一化口径判断，避免前端前缀比对因 Markdown/140 字截断失效；`page.description` 不得清空，继续供 `llms.txt`、导航树与 AI Resources 任务路由表使用，只补 `descriptionDuplicatesLead` 布尔位控制展示。

### Browser Check
1. Open `/help`.
2. Verify “常见问题速查” appears once as the article title and not again as a leading H2.
3. Verify the lead paragraph is not repeated at the start of the body.

### Notes
`REQ-0215` 已落地：服务端 `help-pages.ts` 保留 `description` 并新增 `descriptionDuplicatesLead` 布尔位；前端 `HelpCenter.tsx` 隐藏重复导语与同名首个展示标题并保留 `id={page.id}` 锚点；单测全绿，待独立浏览器复核（SC-08）。

## UX-HELP-007: 搜索摘要以“深链：/help?section=…”开头

Status: Fixed
Route: `/help`
Area: Search result snippet
Severity: P2
Reported: 2026-12-07

### Feedback
搜索 `token` 时，多条结果摘要以“深链：/help?section=…”开头，技术噪声占用首屏文字。

### Expected
摘要只保留业务描述，不出现“深链：”或 `/help?section=`；正常“入口：/overview”等业务文案不得误删。搜索匹配、计分与摘要须使用同一份清洗文本。

### Browser Check
1. Open `/help?q=token`.
2. Verify result snippets contain no “深链：” or `/help?section=`, while normal “入口：/overview” guidance remains.

### Notes
`REQ-0215` 已落地：`help-pages.ts` 新增 `stripDeepLinkTemplates()` 并在 `searchHelpSlicesV2()` 统一使用同一份清洗文本执行匹配、计分与摘要生成，同时保留正常“入口：/overview”指引；单测全绿，待独立浏览器复核（SC-08）。

## UX-HELP-008: 页头并列来源路径与 llms.txt，信息密度偏高

Status: Fixed
Route: `/help`
Area: Page header metadata
Severity: P3
Reported: 2026-12-07

### Feedback
页头同时展示“无需登录 / 来源 docs/SYSTEM_HANDBOOK.md / 更新时间 / llms.txt”，对普通读者偏开发向。

### Expected
页头只保留“无需登录”与格式化更新时间；来源迁到 AI Resources 文章信息区，`llms.txt` 下载迁到 AI Resources 文章操作区并仍走 `ApiDownloadLink` 且可点击。该调整对 REQ-0188 E6/E7/SC-04 发起受控修订，须同步 `download-surfaces.manifest.json`（`help-llms-txt` 路由 `/help/ai-resources`）与测试。

### Browser Check
1. Open `/help`.
2. Verify header no longer shows the source path or `llms.txt` button.
3. Verify AI Resources article info area exposes the source path and its article action area has a clickable `llms.txt` download.

### Notes
`REQ-0215` 已落地：所有页头移除来源路径与 `llms.txt`，仅保留“无需登录即可查看”、格式化更新时间与 `secondary` 返回系统概览；来源路径与 `ApiDownloadLink` 迁入 AI Resources 文章信息区与文章操作区，并同步 `download-surfaces.manifest.json` 与 REQ-0188 受控修订登记；单测与门禁全绿，待独立浏览器复核（SC-08）。

## UX-HELP-009: 搜索空态缺少可执行下一步

Status: Fixed
Route: `/help`
Area: Search empty state
Severity: P2
Reported: 2026-12-07

### Feedback
搜索无结果时只有“未找到与…相关的手册内容”，没有清除关键词、回常见问题速查或快速上手的下一步。

### Expected
空态给出至少两条可执行下一步：清除关键词、查看常见问题速查、进入快速上手。AI Resources 保留在左侧边栏底部，不放进普通搜索空态。

### Browser Check
1. Open `/help?q=完全不存在的关键词xyz`.
2. Verify empty state offers clear-search, “查看常见问题速查”, and “进入快速上手” next steps; no AI Resources in the empty state.

### Notes
`REQ-0215` 已落地：搜索空态（V2 与 legacy 视图）在 `pl-notice` 内提供“清除关键词”“查看常见问题速查”“进入快速上手”三条互斥动作，不含 AI Resources 文案；单测全绿，待独立浏览器复核（SC-08）。
