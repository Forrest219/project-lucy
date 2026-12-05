# 用例

| ID | 操作与期望 | Spec |
|---|---|---|
| HN-01 | 前台浏览器（1440×900）免登录打开 `/help`，核对三栏布局（左栏分组目录、中栏默认页正文、右栏本页目录）可见，记录导航→主栏可见的浏览器墙钟时间，并与 `/api/help/nav`、`/api/help/pages/<defaultPageId>` 独立 API 耗时分列 | SC-01／04／08 |
| HN-02 | 在左侧目录切换不同主题页（如 `/help/quick-start`、`/help/ai-resources`）与页底上下篇卡片，核对 URL、面包屑、右侧本页目录 ScrollSpy 高亮与按页请求正常；验证携带 `If-None-Match` 请求 `/api/help/nav` 与 `/api/help/pages/quick-start` 返回 HTTP 304 | SC-01／02／04／08 |
| HN-03 | 使用 `/` 快捷键聚焦搜索框并输入多关键词（如 `llms`、`行权限 SQL`），核对命中结果展示所属分组与高亮片段，实际点击结果跳转到对应页面与锚点；核对无结果关键词展示空态提示且「清除搜索」可恢复正文 | SC-03／04／08 |
| HN-04 | 验证 `/help?section=mcp-technical-faq`、旧 `legacySectionMap` section id 深链以及页内／跨页 `#anchor` 点击均能定位到目标页与小节；验证点击「Copy as Markdown」、代码块复制按钮与页头 `llms.txt` 下载入口的真实反馈 | SC-04／05／08 |
| HN-05 | 通过 HTTP 直调 `GET /api/help/pages/quick-start.md`、`GET /api/help/llms.txt`、`GET /api/help/llms-full.txt` 与不存在页 `GET /api/help/pages/nonexistent-page.md`，核对 `Content-Type`、纯文本内容、304 缓存与 404 `ERR_HELP_PAGE_NOT_FOUND`；核对无新增一级／二级主导航或 Tab | SC-02／03／06／07 |

写操作授权、保存回执、运行时 SQL 查询、权限变更与 MCP 性能：不适用，本条仅覆盖只读帮助面。所有页面结论必须基于 HN-01–HN-04 的真实前台浏览器证据。
