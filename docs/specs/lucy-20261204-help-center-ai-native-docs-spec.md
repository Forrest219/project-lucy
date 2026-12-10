# Help Center 三栏按页阅读与 AI-Native 文档端点优化 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品功能合同 / v1.0 |
| 日期 / 需求 | 2026-12-04 / REQ-0188，P1，不入既有核心分母 |
| 阶段 | S5 |
| 状态 | **S5｜功能合同已收口（2026-12-05）**。UAT **PASS WITH FINDINGS**（[跑次](../qa/uat/suites/help-center-ai-native-docs/runs/2026-12-05-cursor-hn.md)）· [收口](../reviews/2026-12-05-req0188-s5-closure-record.md)。F1（未知 `.md` 404 形态）外挂。**≠ 可上线** |
| 收口范围 | 功能合同 SC-01–SC-08。F1 已知差异不阻塞；不含可上线 |
| 事实基线 | `lucy-v0.40` HEAD `379be24d`；单一内容真源 `docs/SYSTEM_HANDBOOK.md`；不纳入工作区其他在途 UAT/cutover 改动 |
| 实施计划 | [Plan](../plans/lucy-20261204-help-center-ai-native-docs-plan.md) |
| 测试台 | [UAT-SUITE-HELP-AI-NATIVE-DOCS](../qa/uat/suites/help-center-ai-native-docs/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：用户访问 `/help` 与 `/help/:pageId` 时以三栏按页方式轻量阅读系统手册，既有 `?section=` 与历史 section id 深链保持可达；编码工具与脚本可通过 `/api/help/llms.txt`、`/api/help/pages/:pageId.md` 与 `/api/help/llms-full.txt` 免登录拉取纯文本 Markdown。
- 本条出口：SC-01–SC-08，包含服务端／前端自动化、WebUI 全部静态规范门禁以及独立 Docker 环境真实前台浏览器实测（含浏览器与 API 分列计时）。
- 不在本条出口：主导航 IA 变更、MCP 问数运行时验收、客户部署出包与其他在途任务。
- 上线关系：本条收口不表示可上线

## 受影响画像

| 画像 | 判定 | 变更前后与依据 |
|---|---|---|
| 问数方 | ↑ | 从 300 KB 整本长页滚动升级为按主题分栏阅读、多词高亮检索与一键复制示例；SC-01／03／04 |
| 治理方 | ↑ | 可直接通过 `/help/:pageId` 分享单页链接，并在右侧本页目录快速定位权限与规范小节；SC-01／02／05 |
| 运维方 | ↑ | 新增 `llms.txt`、`.md` 单页直出与 `ETag` 304 缓存，便于排障与编码工具精准查阅；SC-02／04／06 |
| 管理层 | ＝ | 既有概览与手册内容保持不变，不改变业务口径或治理权限；SC-05／07 |

## 合同与验收

| ID | 必做验收 |
|---|---|
| SC-01 | `GET /api/help/nav` 返回按主题分组的导航树、`defaultPageId`、`sectionToPage`、`legacySectionMap` 与 `etag`；基于手册文件 `(mtimeMs, size)` 内存缓存，携带匹配 `If-None-Match` 返回 HTTP 304 |
| SC-02 | `GET /api/help/pages/:pageId` 返回单页 JSON（含 `headings`、`prev`/`next`、`canonicalPath`、`markdownUrl`）；以 `.md` 结尾时返回 `text/markdown; charset=utf-8` 纯文本 Markdown；支持通过既有 section id 与 legacy section id 解析目标页；未知页面返回 404 `ERR_HELP_PAGE_NOT_FOUND` |
| SC-03 | `GET /api/help/llms.txt` 与 `GET /api/help/llms-full.txt` 免登录返回 `text/plain; charset=utf-8` 索引与全量语料，并支持 `ETag` 304；`GET /api/help/search` 支持多关键词与标题优先排序，返回 `pageId`、`groupTitle` 与纯文本摘要 |
| SC-04 | `/help` 与 `/help/:pageId` 渲染三栏布局（左栏分组折叠目录＋`/` 聚焦搜索、中栏聚焦单页正文＋Copy as Markdown＋代码块复制＋上下篇切换、右栏本页目录 ScrollSpy）；复制走 `copyTextWithToast`，`llms.txt` 走 `ApiDownloadLink` |
| SC-05 | 既有 `/help?section=<id>`、历史 `legacySectionMap` 深链、跨页 `#anchor` 点击与旧后端回退路径（`/api/help/nav` 失败时自动回退 `/api/help/handbook`）全部保持可用 |
| SC-06 | `webui/docs/03-api-spec.md` 登记全部 4 个新增 `/api/help/*` 端点并通过 `npm run lint:spec`；`copy-surfaces.manifest.json` 与 `download-surfaces.manifest.json` 登记同步通过 |
| SC-07 | `lint:terminology`、`lint:ia-boundary`、`lint:url-driven-input`、`lint:copy-surfaces`、`lint:button-feedback`、`lint:design-system`、`/help` 单测与组件测试及前端生产构建全部通过；无新增一级／二级主导航或 Tab |
| SC-08 | 独立 Docker 环境中完成真实前台浏览器验证（1440×900），记录首屏与切页浏览器耗时及 `/api/help/nav`、`/api/help/pages/:pageId`、`/api/help/search` 独立 API 计时；核对 `ETag` 304、搜索点击跳转、旧深链与复制反馈 |

## 核心流程（伪代码）

```text
function readHelpDocsModel(appRoot):
  statResult = stat(appRoot / "docs/SYSTEM_HANDBOOK.md")
  if ENOENT -> throw HelpDocNotFoundError (404)
  if cache.hit(path, statResult.mtimeMs, statResult.size):
    return cache.model

  handbook = readHelpHandbook(appRoot)
  slices = splitHandbookSections(stripLeadingHandbookPreface(handbook.markdown), handbook.toc)
  pages = assembleGroupedPages(slices, HELP_GROUP_BLUEPRINTS) + buildAiResourcesPage(pages)
  linkPrevNext(pages)
  sectionToPage = indexAllPageAndHeadingIds(pages)
  model = { handbook, nav, pagesById, searchSlices, llmsTxt, llmsFullTxt }
  cache.set(path, statResult.mtimeMs, statResult.size, model)
  return model

route GET /api/help/nav | /api/help/pages/:pageId | /api/help/llms.txt | /api/help/llms-full.txt:
  data = readFromModel(...)
  if request.headers["if-none-match"] matches quoted(data.etag):
    return 304 Not Modified
  return JSON envelope or text/markdown or text/plain with ETag + Cache-Control

frontend HelpCenter(/help, /help/:pageId):
  nav = useQuery("/api/help/nav")
  if nav.isError -> fallback to legacy full-handbook query("/api/help/handbook")
  (resolvedPageId, resolvedAnchorId) = resolveFromRouteAndQuery(nav, pageId, ?section=)
  page = useQuery("/api/help/pages/" + resolvedPageId)
  render 3-column shell (SidebarNav | FocusedPageOrSearchResults | OnThisPageScrollSpy)
```

## 交互合同

- 路由：/help、/help/:pageId
- 基准页：/skills
- 一件事：在免登录只读文档站中按主题高效检索、阅读并复制系统手册内容。
- 状态：首访：自动加载默认页（faq-quick-reference）与左右目录；空：不适用：内置手册为随包静态真源，不存在用户自建空态；加载：通过 AsyncRegion(status="pending") 占位呈现；错误：导航失败回退整本手册，单页失败面板内提示并支持重试；0 条：搜索无命中时面板内提示未找到相关内容；成功：展示单页正文、本页目录、复制与上下篇导航；部分：不适用：纯只读文档页无部分提交状态
- 主动作：沿用现有只读搜索 primary 及按页切换、Copy as Markdown、代码块复制与 llms.txt 下载；不做任何写入、发布或授权修改。
- 决定信息：文档来源路径、更新时间、当前分组面包屑、本页小节标题与上下篇指引可见。
- 术语：已登记既有产品术语；llms.txt、.md、代码片段与路径均加 translate="no" 与 notranslate 防御。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定；复制操作仅在共享剪贴板 helper 返回 ok === true 后切换已复制反馈，失败时 Toast 报错。

## 元素清单

- E1｜/help｜首访｜左侧分组目录与搜索框｜分组可折叠、`/` 键聚焦搜索、支持 hover/focus 预取单页
- E2｜/help｜加载｜导航与默认页占位｜通过 `AsyncRegion(status="pending")` 占位呈现，120ms 后展示加载提示
- E3｜/help｜错误｜导航降级与错误重试｜`/api/help/nav` 失败自动回退整本手册，手册均失败时展示重试按钮
- E4｜/help｜0 条｜搜索无结果空态｜展示「未找到与『关键词』相关的手册内容」并提供一键清除搜索
- E5｜/help｜成功｜三栏默认页与搜索结果｜首访渲染默认页正文与目录；搜索时展示关键词高亮与分组标签
- E6｜/help｜主动作｜检索与下载入口｜只读搜索、点击结果直达与页头 `llms.txt`（`ApiDownloadLink`）
- E7｜/help｜决定信息｜手册元数据与来源｜页头展示免登录提示、来源路径 `docs/SYSTEM_HANDBOOK.md` 与更新时间
- E8｜/help/:pageId｜首访｜指定页面直达与深链｜支持 `/help/:pageId` 与 `?section=`、旧 `legacySectionMap` 深链定位
- E9｜/help/:pageId｜加载｜单页切换占位｜切换未预取页面时主栏以 `AsyncRegion(status="pending")` 占位
- E10｜/help/:pageId｜错误｜单页加载失败面板｜未知或异常页面在主栏展示错误原因与重试按钮
- E11｜/help/:pageId｜0 条｜无搜索命中空态｜在任意单页触发搜索无命中时统一展示空态提示与清除按钮
- E12｜/help/:pageId｜成功｜单页正文与右侧本页目录｜展示分组眉标、标题摘要、Markdown 正文、上下篇导航与本页目录 ScrollSpy
- E13｜/help/:pageId｜主动作｜复制与纯文本入口｜`Copy as Markdown` 与代码块复制走 `copyTextWithToast`，`.md` 直出纯文本
- E14｜/help/:pageId｜决定信息｜当前页面归属与上下篇｜面包屑标明所属主题分组，页底提供上一篇／下一篇卡片

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增受控产品业务术语。新增技术入口标签 `llms.txt`、`.md`、`AI Resources` 均用于只读帮助文档面，并在 DOM 与 Markdown 代码块中统一添加 `translate="no"` 与 `className="notranslate"` 翻译防御。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

复用 `PageHeader`、`AsyncRegion`、`ApiDownloadLink`、`MarkdownPreview` 与 `copyTextWithToast` 共享原语；新增样式集中于 `webui/src/styles/base.css` 的 `.pl-help-*` 命名空间，并通过 `npm run lint:design-system`（`DS-R1`–`DS-R5` 全为 0）。

### Exceptions (If Any)

无。

### Follow-up Needed

在独立 Docker 环境中执行 `UAT-SUITE-HELP-AI-NATIVE-DOCS`（HN-01–HN-05）真实前台浏览器与分列计时验收，并视情况将 `copy-surfaces.manifest.json` 与 `download-surfaces.manifest.json` 中的 `helper-only` / `not-run` 项升级为实测点击覆盖。

## 受控修订记录

- **2026-12-10（`REQ-0215` / [Help Center 快赢优化 Spec](lucy-20261207-help-center-quick-wins-spec.md)）**：对本 Spec 的 E6、E7、SC-04 生效受控修订——`docs/SYSTEM_HANDBOOK.md` 来源路径从全局页头迁入 AI Resources 文章信息区，`llms.txt` 下载入口（仍使用 `ApiDownloadLink`）从全局页头迁入 AI Resources 文章操作区（与 `Copy as Markdown` / `.md` 并列），同步更新 `webui/scripts/download-surfaces.manifest.json` 中 `help-llms-txt` 路由为 `/help/ai-resources`。
