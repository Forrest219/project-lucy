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

Status: Verified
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
2026-12-27 [REQ-0215 双视口复核](../../qa/uat/suites/help-center-quick-wins/runs/2026-12-27/report.md)。审阅补强：不能只改 `HelpCenter.tsx` 一处，须覆盖 `breadcrumbs.ts`、legacy 视图与测试断言。

## UX-HELP-006: 文章标题与导语在文章头和正文中重复

Status: Verified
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
2026-12-27 [REQ-0215 双视口复核](../../qa/uat/suites/help-center-quick-wins/runs/2026-12-27/report.md)。

## UX-HELP-007: 搜索摘要以“深链：/help?section=…”开头

Status: Verified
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
2026-12-27 [REQ-0215 双视口复核](../../qa/uat/suites/help-center-quick-wins/runs/2026-12-27/report.md)。

## UX-HELP-008: 页头并列来源路径与 llms.txt，信息密度偏高

Status: Verified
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
2026-12-27 [REQ-0215 双视口复核](../../qa/uat/suites/help-center-quick-wins/runs/2026-12-27/report.md)。

## UX-HELP-009: 搜索空态缺少可执行下一步

Status: Verified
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
2026-12-27 [REQ-0215 双视口复核](../../qa/uat/suites/help-center-quick-wins/runs/2026-12-27/report.md)。

## UX-HELP-010: 排障筛选与客户端模板切换使用原生 `<select>`，视觉不协调

Status: Verified
Verified: 2026-12-28 (`HelpHomePortal.tsx` 与 `HelpToolsMatrix.tsx` 替换为水平分段 Tabs `role="tablist"`/`role="tab"`，支持 `ArrowLeft`/`ArrowRight`/`Home`/`End` 键盘导航；`help.css` 新增 `.pl-docs-tabs*` 样式)
Route: `/help/troubleshooting`, `/help/mcp-integration`
Area: Interactive selector / filter controls
Severity: P2
Reported: 2026-12-28

### Feedback
`/help/troubleshooting` 的「按现象排查」与 `/help/mcp-integration` 的「选择客户端」均使用浏览器原生 `<select>`，聚焦时出现突兀的系统粗蓝框与原生下拉箭头，与整体文档站设计语言不协调。

### Evidence
- 代码：`webui/src/pages/help/HelpHomePortal.tsx`（L101–107）与 `webui/src/pages/help/HelpToolsMatrix.tsx`（L78–83）直接使用 `<select>`（各 6 个离散选项）。
- 样式：`webui/src/styles/features/help.css`（L61）仅定义基础 border/padding，未做自定义外观或 Tabs 替换。
- 对标：Anthropic（`code.claude.com/docs`）、MiniMax（`platform.minimax.io/docs`）及 Kaelio Docs（`docs.kaelio.com/ktx/docs`）对 3–6 个离散切换项均采用水平行内 Tabs / 分段标签，不使用原生 `<select>`。

### Expected
两处 6 选项切换均替换为水平 Tabs / Pill 分段按钮组（支持键盘左右方向键与 `aria-selected` / `role="tablist"`），视觉严格复用设计系统 token；彻底消除帮助页内突兀的原生 `<select>` 控件。

### Browser Check
1. Open `/help/troubleshooting` and `/help/mcp-integration`.
2. Verify symptom filter and client template switcher render as horizontal segmented tabs/pills with no native `<select>` chrome or thick system focus ring.
3. Verify switching each tab updates the corresponding guidance/template and copy actions still work.

## UX-HELP-011: 架构拓扑与流程仍为纯文本 ASCII 字符画，缺少可视化渲染

Status: Verified
Verified: 2026-12-28 (新增零依赖声明式 SVG 组件 `HelpDiagram.tsx` 并接入 `MarkdownPreview.tsx` 白名单 `diagram:*` 围栏；`SYSTEM_HANDBOOK.md` 三处拓扑/流程图升级为 `diagram:lucy-architecture`、`diagram:mcp-query-flow`、`diagram:access-setup-order`，保留纯文本 `.md`/`llms.txt` 可读性)
Route: `/help/system-overview`, `/help/access-governance`
Area: Architecture diagram visualization
Severity: P2
Reported: 2026-12-28

### Feedback
`1.2 架构拓扑` 等章节直接展示粗糙的纯文本 ASCII 字符画代码块，未做可视化图形渲染，阅读体验与现代技术文档站差距明显。

### Evidence
- 手册：`docs/SYSTEM_HANDBOOK.md` 中 `1.2 架构拓扑`（L140–175）、`1.7 Q1` 问数链路（L286–302）、`3.5 推荐操作顺序`（L906–915）均使用 ```` ```text ```` ASCII 字符画。
- 渲染器：`webui/src/components/MarkdownPreview.tsx` 为轻量白名单解析器，所有代码块统一渲染为 `<pre><code>`，不支持 Mermaid 或声明式架构图组件渲染。
- 参考视觉：`https://www.kaelio.com/` 与 `https://docs.kaelio.com/ktx/docs/getting-started/quickstart` 的分层卡片拓扑、编号流程节点与轻量化连接线风格。

### Expected
引入白名单声明式架构图渲染（不引入 iframe 或任意 HTML 注入，保留 `.md` / `llms.txt` 纯文本可读性），参考 Kaelio 分层卡片与清晰连接线风格，将 `1.2 架构拓扑`、`1.7 Q1` 问数链路、`3.5 推荐操作顺序` 升级为高对比、响应式的 SVG / React 结构化架构图组件。

### Browser Check
1. Open `/help/system-overview` and inspect `1.2 架构拓扑` and `1.7 Q1`.
2. Verify diagrams render as crisp layered visual diagrams (not raw ASCII `<pre><code>` blocks) at 1440×900 and 1280×800 without horizontal overflow.
3. Verify `/api/help/pages/system-overview.md` and `Copy as Markdown` still output clean machine-readable text.

## UX-HELP-012: 顶部「无需登录即可查看」与精确到秒的「更新时间」角标冗余，不符合独立文档站 UI/UX

Status: Verified
Verified: 2026-12-28 (移除 `HelpCenter.tsx` 与 `HelpLegacyFallback.tsx` 中「无需登录即可查看」与「更新时间 …」角标；同步修订 REQ-0326 Spec v1.2 与单测)
Route: `/help`, `/help/:pageId`
Area: Page header metadata
Severity: P3
Reported: 2026-12-28

### Feedback
文章页右上角与首页展示的「无需登录即可查看」「更新时间 2026/12/27 14:46:26」角标属于早期后台内嵌期的遗留信息，在当前独立文档站布局下显得多余且破坏页头简洁度。

### Evidence
- 代码：`webui/src/pages/HelpCenter.tsx`（L343 首页、L351–363 文章页 `PageHeader` badges）与 `webui/src/pages/help/HelpLegacyFallback.tsx`（L114）渲染了上述文案。
- 对标：Kaelio Docs（`docs.kaelio.com/ktx/docs/getting-started/quickstart`）、Claude Code Docs、MiniMax Docs 的文章页头仅保留「分组标签 + H1 标题 + Copy as Markdown」，均不显示登录状态或精确到秒的 mtime 角标。

### Expected
移除 `/help` 首页、文章页及降级页的「无需登录即可查看」与「更新时间 …」角标；精简文章页顶部重复的 `PageHeader` 壳层，使文章页头对齐 Kaelio Docs 的「分组标签 + H1 + Copy as Markdown」极简结构。同步修订 `REQ-0326` Spec §3.1 / E7 与单测断言。

### Browser Check
1. Open `/help` and `/help/quick-start`.
2. Verify neither “无需登录即可查看” nor second-precision “更新时间 …” badges appear.
3. Verify article header cleanly shows group label, H1 title, and `Copy as Markdown` without redundant outer header chrome.

## UX-HELP-013: 手册「工具全集」与版本元数据失真，且工具面门禁存在规范工具名盲区

Status: Verified
Verified: 2026-12-28 (按 `main`/`0.45.0` 重写 `SYSTEM_HANDBOOK.md` `§4.3 工具全集` 全部 75 个可授予工具并统一版本/日期元数据；升级 `scripts/gates/handbook-tool-surface.mjs` 纳入 `tool-registry.ts` 规范名、重复行检测与计数一致性校验，18/18 门禁单测通过)
Route: `/help/mcp-integration`, `/help/handbook-baseline`
Area: Handbook content accuracy & lint gate
Severity: P1
Reported: 2026-12-28

### Feedback
`/help/mcp-integration`（`ops-governance-sources` 所在的 `4.3 可用工具面`）中「工具全集」既不符合当前 `main`（`0.45.0`），也不符合 `v0.44.2`，且手册多处版本号与日期自相矛盾。

### Evidence
- 手册 `docs/SYSTEM_HANDBOOK.md`（L3808 `#### 工具全集`）：正文宣称 37 个、下一小节又写 34 个；表格实有 53 行（52 个去重名，`lucy_fetch_detail` 重复 2 行）。
- 代码对比：`main`（`0.45.0`，`349b23b46`）运行时实际可授予 **75 个**工具（含 `tool-registry.ts` 38 个规范名、28 个控制面工具），手册漏列全部 **23 个规范名**；`v0.44.2` 运行时实际为 **61 个**工具，手册既漏列其 22 个规范名，又混入了 `main` 新增的 13 个 `gov_*` / `ops_semantic_publish` 工具。
- 门禁盲区：`scripts/gates/handbook-tool-surface.mjs` 仅正则提取 `acl.ts` 字面量行与 `control-plane.ts`，完全忽略 `...CANONICAL_*_TOOLS` 展开，且未校验表格重复行与正文计数一致性。
- 版本元数据失真：顶部日期 `2026-10-19`、§0.0 `0.45.0`/`0.42.x`/`2026-11-09`、§0.4 正文 `0.44.2`/`0.2.9` 与下方表格 `0.45.0`/`0.2.10` 冲突、§1.7 仍写 `lucy-v0.40`。

### Expected
1. 升级 `scripts/gates/handbook-tool-surface.mjs`：同时纳入 `webui/server/mcp/tool-registry.ts` 的全部规范工具名、校验表格零重复行、校验正文计数与表格行数一致（或移除易漂移的手写数字）。
2. 以当前 `main`（`0.45.0`）代码为唯一事实源，重写 `4.3 可用工具面` 工具全集（区分规范名 / 传统别名 / 控制面归属与生效条件），消除 `lucy_fetch_detail` 重复行。
3. 统一全篇 `SYSTEM_HANDBOOK.md` 版本基线、Chart 版本与审计日期，消除自相矛盾。

### Browser Check
1. Open `/help/mcp-integration#ops-governance-sources` and scroll to `4.3 可用工具面`.
2. Verify tool table has zero duplicate rows, clearly lists canonical + legacy/control-plane tools matching `main`, and matches `npm run lint:handbook-tool-surface`.
3. Open `/help/handbook-baseline` and verify version/date metadata is internally consistent.

## UX-HELP-014: 字体层级、目录缩进、行间距与段间距未统一，中文阅读节奏偏紧

Status: Verified
Verified: 2026-12-28 (在 `webui/src/styles/features/help.css` 的 `.pl-docs-site` 作用域内统一中文正文、H2/H3/H4 层级间距、左右目录 L2/L3/L4 阶梯缩进并移除中文分组标题 `uppercase tracking-wider`；当轮初版为 15px / 1.78，同日经 MiniMax Docs 对标后的最终字阶与布局见 `UX-HELP-015` 与 `webui/docs/design-system/21-patterns-docs-site.md`)
Route: `/help`, `/help/:pageId`
Area: Chinese typography, TOC indentation & vertical rhythm
Severity: P2
Reported: 2026-12-28

### Feedback
帮助中心的字体大小层级、左右目录缩进、行间距与段间距缺乏统一规范，中文长文阅读节奏偏挤；需统一排版比例与留白，参考 MiniMax 中文文档（`platform.minimaxi.com/docs`）的中文排版习惯。

### Evidence
- **标题与正文字号塌陷**：`webui/src/styles/primitives.css`（L1434–1453）与 `webui/src/styles/base.css`（L523–531）中 `.pl-markdown-preview` 的 `h2` 仅 `text-base`（16px），`h3` / `h4` / `p` / `li` 全为 `text-sm`（14px），中文长文下 H3/H4 与正文同字号、层级不清。
- **段间距与标题顶距缺失**：`.pl-markdown-preview` 统一用 `grid gap-2`（8px）或 `.pl-help-section` 的 `gap-3`（12px），段落、H2、H3、列表、代码块、表格之间等距排列，缺少「节前大间距、节内小间距」的节奏。
- **行高混用**：正文 `leading-relaxed`（1.625）、导语 `leading-6`（1.5）、右侧 TOC `leading-snug`（1.375）、左侧 TOC `line-height: 1.35`、搜索摘要 `leading-5`（1.25），各区域不统一。
- **目录缩进错位**：右侧「本页目录」`.pl-help-otp-link--level-3`（L688）与 `.pl-help-otp-link--level-4`（L692）同为 `pl-4`（16px），L3 与 L4 无层级缩进区分；左侧 `.pl-help-nav-group-toggle`（L571）保留了不适用于中文的 `uppercase tracking-wider`，且子项缩进（`pl-1`）与旧 TOC（`pl-5` / `pl-8`）体系割裂。

### Expected
参考 MiniMax 中文文档排版规范，在 `/help` 子站作用域（`.pl-docs-site`）建立统一的中文文档排版体系（不破坏管理后台其它页面）：
1. **统一字体栈与字号阶梯**：中英文混排字体栈（系统中文无衬线 + `font-mono` 代码体）；正文/列表统一 `15px`、`line-height: 1.75`；H1 `28px`、H2 `20px`（带底部分隔线或清晰顶距）、H3 `17px`、H4 `15px font-semibold`。
2. **明确段间距与节间距节奏**：取消等距 `gap-2` 平铺；段落间距 `14px–16px`，列表项间距 `6px–8px`，代码块/表格/架构图上下留白 `20px`，H2 顶距 `32px` / H3 顶距 `24px`（首元素归零）。
3. **统一左右目录缩进与行高**：移除中文分组标题的 `uppercase tracking-wider`；左侧导航分组与子项统一 `14px` / 行高 `1.5` 与明确缩进；右侧「本页目录」按层级严格递增缩进（H2 `pl-3`、H3 `pl-6`、H4 `pl-9`）并统一 `13px` / 行高 `1.5`。

### Browser Check
1. Open `/help/system-overview` and `/help/mcp-integration` at `1440×900` and `1280×800`.
2. Verify H1 > H2 > H3 > H4/body typography scale, consistent Chinese line-height (~1.75), and clear vertical spacing before H2/H3 headings and around tables/code blocks.
3. Verify left sidebar group titles have no `uppercase tracking-wider` and right “On This Page” TOC visibly indents H2 < H3 < H4 with consistent line-height.

## UX-HELP-015: 文档站缺少全局 docs-site 设计规范，/help 三栏、字阶、表格与代码块无统一基线

Status: Verified
Verified: 2026-12-28 (新增 `webui/docs/design-system/21-patterns-docs-site.md`；同步设计系统 README/00/02/03/20/25/99、DEVELOPMENT 标准入口、存量整改台账与 0.45 Roadmap 规范层级；在 `webui/src/styles/features/help.css` 落地 288/760/264 三栏、36px 标题、16px/1.75 正文、26/20/17 章节字阶、14px 表格、13.5px 深色代码块、14/24 侧栏与右目录；Chrome 1440×900／1024×768／640×900 实测无横向溢出，搜索「401」返回 11 条约 288ms，Tabs 切换约 182ms，复制 Markdown 约 61ms)
Route: `/help`, `/help/:pageId`, `/help/tools`
Area: Global design-system coverage / docs-site visual system
Severity: P2
Reported: 2026-12-28

### Feedback
`/help` 已是独立文档站，但全局设计系统没有 docs-site 章节：`02-foundations-grid-spacing.md` 的桌面锁定规则把 Help TOC 列为禁止叠列的反例，`03-foundations-typography.md` 只有管理台字阶；0.45 Roadmap 与存量整改台账也不作为全局设计基线。结果是 `/help` 的三栏、字阶、表格、深色代码块与响应式无法在总纲中被核对。

### Evidence
- 规范缺口：`webui/docs/design-system/README.md` 原目录无 docs-site 章节；`02-foundations-grid-spacing.md` 的布局禁令列出 Help TOC；`03-foundations-typography.md` 仅定义管理台字阶。
- 总纲边界：`docs/roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md` 以 28 个导航入口为分母；`docs/specs/lucy-20261114-webui-uiux-remediation-spec.md` 仅在 UXR-15 保留 `/help` 表格溢出证据。
- 视觉基线：MiniMax Docs（`platform.minimax.cn/docs/guides/models-intro`）采用白底细线、高留白、大标题、14px 表格、深色代码块与轻量目录选中态。

### Expected
1. 在全局设计系统新增 docs-site 章节，定义 `/help` 的视觉方向、三栏宽度、字阶、表格、代码块、目录、搜索、响应式与可访问性。
2. 在 `02`、`03`、`20`、`25`、`99` 中登记 `/help` 的 docs-site 例外与引用关系，不与管理台桌面锁定混淆。
3. 明确全局设计基线、版本 Roadmap、存量整改台账三者的层级，使 `/help` 不再落在规范空白中。

### Browser Check
1. Open `/help` and `/help/data-access-connections` at 1440×900, 1024×768 and 640×900.
2. Verify no document-level horizontal overflow, no console errors, and the three-column / responsive layouts match `21-patterns-docs-site.md`.
3. Verify search, segmented tabs, directory navigation and Copy Markdown remain functional.

### Notes
2026-12-28 真实浏览器核对使用系统 Chrome；规范正文见 `webui/docs/design-system/21-patterns-docs-site.md`。
