# Spec：Help Center `/help` 体验升级与角色化门户改造

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 功能规格说明书（Spec） |
| 关联需求 | `REQ-0326` · 继承 `REQ-0188`（S5）与 `REQ-0215`（S2） |
| 阶段 | S1 |
| 版本 / 状态 | `v0.1-draft`（草稿，待评审与 S2 终稿确权） |
| 创建日期 | `2026-12-27` |
| 授权边界 | 仅文档设计；**未获开发授权**，不得修改运行代码 |
| 配对文档 | [Backlog 条目](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · [Plan](../plans/lucy-20261227-help-center-major-upgrade-plan.md) |

## 1. 背景与现状诊断

Project Lucy 的 `/help` 模块已在 `REQ-0188`（S5）完成三栏按页阅读与 AI-Native 端点建设（`/api/help/nav`、`/api/help/pages/:pageId[.md]`、`/api/help/llms.txt`、`/api/help/llms-full.txt`、ETag 304、ScrollSpy、`Copy as Markdown`），但真实代码与体验检查暴露出三类关键问题：

1. **路由与鉴权一致性缺陷（Bug）**
   - `webui/src/lib/publicAccess.ts` 第 10 行仅判断 `pathname === "/login" || pathname === "/help"`，**漏掉 `/help/` 子路径前缀**，未登录用户直接访问或刷新 `/help/:pageId` 会被鉴权拦截。
   - `webui/src/components/HelpButton.tsx` 与 `webui/src/components/SidebarAccountMenu.tsx` 同样使用精确相等判断，进入子路由后激活态高亮丢失。
2. **`REQ-0215` 五项体验噪声尚未落地（Open）**
   - `UX-HELP-005`（P2）：面包屑仍为「系统帮助 / 当前分组」，与 H1「系统手册」不一致。
   - `UX-HELP-006`（P2）：文章头与正文首部重复显示标题及导语。
   - `UX-HELP-007`（P2）：搜索摘要混入 `深链：/help?section=…` 技术噪声。
   - `UX-HELP-008`（P3）：页头同时堆叠 `来源 docs/SYSTEM_HANDBOOK.md` 与 `llms.txt` 按钮，普通读者信噪比低。
   - `UX-HELP-009`（P2）：搜索空态缺少可执行下一步（清除关键词 / 常见问题速查 / 快速上手）。
3. **心智模型与内容架构瓶颈**
   - 默认首页直接落到 `faq-quick-reference` 正文，缺乏面向不同角色的导航门户。
   - `docs/SYSTEM_HANDBOOK.md`（4,632 行 / 306 KB）与 `docs/user-guide/`（24 项 HTML/JSON 指南与客户端源码）双轨割裂。
   - MCP 接入与排障缺乏结构化 Tools 矩阵与场景标签筛选，检索仅支持子串 AND 匹配。

## 2. 行业对标与最佳实践（References）

本设计对标 **Claude / Anthropic**、**OpenAI**、**MiniMax** 三家前沿 AI 产品的文档与帮助中心，提炼可复用的页面组织与用户心智模式：

### 2.1 对标 URL 清单

| 标杆产品 | 页面 / 模块 | Reference URL | 重点借鉴机制 |
| --- | --- | --- | --- |
| **Claude / Anthropic** | Claude Code Docs 总览 | https://code.claude.com/docs/en/overview | 以 Overview / Quickstart 建立首屏心智模型 |
| **Claude / Anthropic** | Claude Code VS Code 指南 | https://code.claude.com/docs/en/vs-code | `Search (Ctrl+K)` + `Ask Assistant (Ctrl+I)`、右上角 `Copy page`、右侧 `On this page`、文末固定 `Next steps` |
| **Claude / Anthropic** | 文档机器可读索引 | https://code.claude.com/docs/llms.txt | 全局暴露 `llms.txt` 作为 Agent 探索文档的首选入口 |
| **Claude / Anthropic** | Claude Platform Get Started | https://platform.claude.com/docs/en/get-started | 极简安装与首个任务跑通路径（CLI / curl / 多环境 Tab） |
| **OpenAI** | OpenAI API Platform Docs | https://developers.openai.com/api/docs | 顶栏按产品/受众分流；多语言可复制 Quickstart Tab（curl / Python / Go / Java / C# / CLI）与 `Go live` 生产生命周期分组 |
| **OpenAI** | OpenAI API Playground | https://developers.openai.com/resources/playground | 「文档 + 交互试验场」闭环，边读边试 |
| **OpenAI** | Codex Developers Hub | https://developers.openai.com/learn/codex | 提供 `Docs MCP` 与开发者插件，把文档直接挂载给编码 Agent 使用 |
| **MiniMax** | API Overview / 索引 | https://platform.minimax.io/docs/api-reference/api-overview | 顶栏多视图 + `/docs/llms.txt` 机器可读索引 |
| **MiniMax** | Models Intro 导航结构 | https://platform.minimax.io/docs/guides/models-intro | 顶栏清晰区分 `Guides` / `API` / `M Plan` / `Pricing` / `Release Notes` |
| **MiniMax** | Model Invocation 指南 | https://platform.minimax.io/docs/guides/text-generation | 兼容多协议（Anthropic/OpenAI）等效调用示例 Tab 切换与清晰参数边界 |
| **MiniMax** | Other Tools 接入矩阵 | https://platform.minimax.io/docs/m-plan/other-tools | **极具借鉴价值**：按用户已装客户端（Claude Code / Codex / Cursor / Hermes Agent / Dify / Cherry Studio / Open WebUI 等）逐个给出 4 步可抄配置 |
| **MiniMax** | Cookbook / 场景筛选页 | https://platform.minimax.io/docs/solutions | 右侧 `Filter` 标签筛选实战案例 + 底部 `Quick Start / API Reference / Contact Us` 锚点 |

### 2.2 提炼的五大最佳实践原则

1. **任务与角色驱动，而非目录树驱动**：首屏帮不同角色回答「我该从哪一页开始」，而不是倾倒所有模块目录。
2. **「4 步可抄即用」的接入体验**：对 MCP / API 接入类文档，按客户端类型 Tab 化，固定节奏「前置条件 → 一键复制配置 → 最小验证 → 常见报错直跳」。
3. **Human-first & Agent-native 双轨同源**：普通用户界面保持低噪声、强引导；开发向元数据、`llms.txt`、`.md` 原文与 `Docs MCP` 集中收敛到 `AI Resources` / 页内轻操作区。
4. **阅读闭环（No Dead Ends）**：每篇文章右侧提供 `On this page`（ScrollSpy），文末提供语义化 `Next steps` 推荐，搜索空态必须提供可执行跳转。
5. **场景化排障与上下文联动**：排障手册支持按故障域标签过滤（`Filter`），并逐步与产品内操作页通过帮助抽屉打通，减少页面跳转割裂。

## 3. 目标信息架构（IA）与改造范围

### 3.1 路由与访问控制

| 路由 | 是否免登录 | 页面内容 |
| --- | --- | --- |
| `/help` | 是 | **帮助门户首页**（角色化路径卡片 + 高频任务入口 + 精简 FAQ 速查） |
| `/help/:pageId` | 是（**本轮修复 `publicAccess.ts`**） | 单页聚焦阅读视图，支持 `?section=<anchorId>` 深链平滑滚动 |
| `/help/tools` | 是 | MCP 客户端接入 Tools 矩阵页（Tab 化 4 步配置 + 源码下载） |
| `/help/troubleshooting` | 是 | 排障与 Cookbook 页（支持故障域标签筛选） |
| `/help/ai-resources` | 是 | 机器可读入口收敛页（`sourcePath`、`llms.txt` 下载、`.md` 任务路由表、`Docs MCP` 说明） |

**兼容约束**：所有既有 `?section=<id>`、`LEGACY_SECTION_IDS` 与旧版 SHA1 哈希 ID 深链必须继续解析并跳转到对应页面锚点，不得破坏登录页、账号页、审计页等现有内链。

### 3.2 模块级设计规格

#### M1. 底座修复与 `REQ-0215` 快赢收口（P0，必做）
- **免登录子路径修复**：`webui/src/lib/publicAccess.ts` 将 `isPublicUiPath` 更新为 `pathname === "/login" || pathname === "/help" || pathname.startsWith("/help/")`；同步排查服务端 `auth/guard.ts` 确保 `/api/help/*` 全部公开放行。
- **入口高亮修复**：`HelpButton.tsx` 与 `SidebarAccountMenu.tsx` 改为 `location.pathname === "/help" || location.pathname.startsWith("/help/")`。
- **落实 `UX-HELP-005`～`009`**：
  - 面包屑统一为「系统手册 / 当前分组」，移除「系统帮助」（同步 `breadcrumbs.ts`、legacy 视图与单测）。
  - 服务端增加 `descriptionDuplicatesLead` 布尔位（复用 `extractPageDescription()` 归一化口径），保留 `page.description` 供 `llms.txt` 与任务路由使用；前端抑制重复首个 H2 与重复首段导语。
  - 搜索清洗逻辑剥离 `深链：/help?section=…` 与 `/help?section=…`，保留「入口：/overview」等正常业务指引；匹配、计分与摘要共用同一份清洗文本。
  - `PageHeader` 仅保留「无需登录」与格式化更新时间；将 `来源路径` 与 `llms.txt`（继续使用 `ApiDownloadLink`）迁移到 `/help/ai-resources`。
  - 搜索空态提供三条可执行动作：「清除关键词」「查看常见问题速查」「进入快速上手」（不将 AI Resources 放进普通搜索空态）。

#### M2. 角色化帮助门户首页（`/help`）
- 顶部提供简洁标题、定位说明与主搜索框（复用 `/` 与 `⌘K` 快捷键心智）。
- **三条角色主路径卡片**：
  1. **业务问数与口径理解**：链接至 `asking-better`（如何更好提问）、`glossary`（术语表）、`metric-catalog`（指标清单）与 `business-wiki`。
  2. **管理员部署与权限治理**：链接至 `quick-start`、`data-access-connections`、`access-governance`、`row-level-policy` 与 `semantic-publish`。
  3. **Agent / 客户端接入**：直达 `/help/tools`（MCP 接入矩阵）、`available-tools` 与 `onboarding-self-check`。
- **可视化指南收编**：在导航分组内通过白名单/安全嵌入（或独立渲染路由）接入 `docs/user-guide/` 中的 `lucy-architecture-diagram.html`、`lucy-docs-flows.html`、`glossary.html` 与 `asking-better.html`，消除双轨文档割裂。
- 底部保留精简版「高频问题速查」（面向开发者 / 管理员 / 接入协作者各 3–4 条）。

#### M3. MCP 客户端接入 Tools 矩阵（`/help/tools`）
- 参考 MiniMax `Other Tools` 与 OpenAI Quickstart 设计，提供客户端切换 Tab：**Claude Code**、**Codex**、**Cursor**、**Hermes / 通用 HTTP**、**Python**、**Java**。
- 每个 Tab 固定四段式模板：
  1. 前置条件（Endpoint 地址、Token 获取入口）
  2. 一键复制配置（`.mcp.json` / HTTP Header / 代码片段，复用 `copyTextWithToast`）
  3. 最小自检命令（如初始化握手 / 工具发现验证）
  4. 常见错误直跳（401、权限拒绝、上游不可用）
- Python / Java Tab 直接复用 `GET /api/help/guide/lucy_mcp_client.py` 与 `LucyMcpClient.java` 下载入口。

#### M4. 阅读闭环与场景排障（`/help/troubleshooting`）
- 在 `HelpPage` 数据模型中增加可选 `nextSteps` 字段（由章节映射表或元数据派生），文章尾部渲染结构化 **Next steps** 卡片（2–3 个推荐动作）。
- 排障页增加轻量化 **Filter 标签栏**（`全部`、`权限拒绝`、`连接失败`、`SQL 与口径`、`发布与索引`、`客户端接入`），每条条目突出「现象/报错码 → 根因 → 排查路径/WebUI 跳转」。
- 增强搜索框交互：支持下拉/内联结果分组筛选、键盘 `↑/↓/Enter/Esc` 导航，以及基础同义词/报错码映射（如 `401`、`token`、`权限`、`fanout`、`join`、`超时`）。

#### M5. 进阶 AI-Native 能力预留（二期，可选）
- **Ask Docs（问手册）**：基于现有 `/api/help/pages/*.md` 与搜索切片构建轻量问答抽屉，每条回答强制附带对应章节链接与引用片段（无 LLM 配置时自动隐藏或降级为增强检索）。
- **Docs MCP 端点说明**：在 `/help/ai-resources` 中补充标准只读配置说明，使外部编码 Agent（Claude Code / Codex / Cursor）可直接查询 Lucy 手册。
- **页内上下文帮助抽屉**：将 `AdminAccounts`、`Audit` 等页面的 `?section=` 跳转支持可选的右侧抽屉预览，不打断当前治理工作流。

## 4. 代码拆分与可维护性约束

- 将当前近 1,000 行的 `webui/src/pages/HelpCenter.tsx` 拆分为职责清晰的组件：
  - `HelpCenter.tsx`（路由与状态编排）
  - `HelpHomePortal.tsx`（角色化门户首页）
  - `HelpToolsMatrix.tsx`（客户端接入 Tab 矩阵）
  - `HelpArticleView.tsx`（单页正文 + Copy as Markdown + Next steps）
  - `HelpSearchPanel.tsx`（搜索结果、分组筛选、空态引导）
  - `HelpLegacyFallback.tsx`（独立隔离旧后端降级逻辑，避免污染主路径）
- 保持 `docs/SYSTEM_HANDBOOK.md` 为正文真源，所有衍生索引继续走内存缓存与 ASCII-safe `ETag`。

## 5. 验收标准（AC）

| 编号 | 验收项 | 通过标准 |
| --- | --- | --- |
| **AC-01** | 免登录子路径可达 | 未登录状态下直接打开或刷新 `/help/quick-start`、`/help/tools`、`/help/ai-resources` 均返回页面且不跳转 `/login`；`HelpButton` 与账号菜单在子路径下保持激活态 |
| **AC-02** | `REQ-0215` 五项清零 | 面包屑无「系统帮助」；文章标题/导语不重复渲染；搜索摘要无 `深链：/help?section=`；页头无来源路径与 `llms.txt`（均可在 `/help/ai-resources` 正常访问下载）；搜索空态含 3 条可执行动作 |
| **AC-03** | 门户分流与深链兼容 | 访问 `/help` 展示 3 条角色路径卡片；既有 `?section=` 与 `LEGACY_SECTION_IDS`（含 SHA1 哈希 ID）全部精准跳转 |
| **AC-04** | Tools 矩阵可用 | 6 类客户端 Tab 均包含前置条件、一键复制配置、自检步骤与报错跳转；Python/Java 源码下载正常 |
| **AC-05** | 排障筛选与 Next steps | 排障页按标签筛选无报错；核心阅读页底部均展示 `Next steps` 卡片 |
| **AC-06** | 回归测试与门禁 | `help.test.ts`、`help-pages.test.ts`、`help-center.test.tsx`、`help-center-v2.test.tsx`、`login-public-help.test.tsx` 全部通过；`download-surfaces.manifest.json` 路由同步 |

## 6. 风险与回滚

- **风险 1**：迁移 `llms.txt` 至 `/help/ai-resources` 会影响 `REQ-0188` 原有契约与下载面清单。
  - **缓解**：同批更新 `download-surfaces.manifest.json`、测试断言与 `REQ-0188` 受控修订记录。
- **风险 2**：`docs/user-guide/*.html` 样式与主站设计系统可能不一致。
  - **缓解**：一期优先以结构化视图卡片/受控 iframe 或抽离正文方式嵌入，避免全局 CSS 污染。
- **回滚策略**：前端门户与新路由独立拆文件，保留 `/api/help/handbook` 兼容路由与 `LEGACY_SECTION_IDS`；若上线异常可仅回退前端路由入口至默认文档页。
