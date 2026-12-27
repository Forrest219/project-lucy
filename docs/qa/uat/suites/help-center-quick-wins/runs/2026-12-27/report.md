# REQ-0215 保留 FAQ 的独立候选

**PASS**，范围为 /help、/help/:pageId 的五项体验改动。

2026-12-27 · [用例](../../cases.md) · 基线 efbd44c94，移植 9b4e753e 后独立修订。前端生产构建 index.html SHA-256 `b6e71b0257d7ea5c91b8583c4f3f3a67d24cd112f5996e94d6adb8055bb5f4ba`。本机隔离临时项目，Fastify buildServer 与生产静态资源，development open，真实前台 Chrome。未测容器与客户环境。

1440×900 首开 /help 至正文标题，API 列为导航请求。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 128 ms | 12 ms |

| 页面 | 视口 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| /help | 1440×900 首开 | 128 ms | nav 12 ms，FAQ 2 ms |
| /help/quick-start | 1440×900 | 44 ms | nav 4 ms，文章 2 ms |
| /help | 1280×800 首开 | 119 ms | nav 3 ms，FAQ 2 ms |
| /help/quick-start | 1280×800 | 45 ms | nav 4 ms，文章 3 ms |
| /help 输入 401 | 1440 / 1280 | 从导航至命中可见 344 / 343 ms | 搜索 11 / 6 ms |

- SC-01/02，E1：通过，E8：通过。系统手册 H1，默认 FAQ，目录切到快速上手，唯一标题锚点，首段保留。单测覆盖面包屑、legacy 和 description。
- SC-03/05/06，E4：通过，E5：通过，E11：通过，E12：通过。两视口分别在根与文章搜索 401 命中 11 条，无深链模板。无命中时逐一操作清除、FAQ、快速上手，均返回正文。高亮与选中对比度 18.15，选中有 3 px 指示条。
- SC-04/08，E6：通过，E7：通过，E13：通过，E14：通过。头部无下载，AI Resources 来源与下载可达，下载 llms.txt 5028 字节并含 quick-start。返回 /overview。以上视口无横向溢出。
- E2：通过，E3：通过，E9：通过，E10：通过。分别拦截实际 FAQ、quick-start 请求并延迟 450 ms 返回中文 404，加载时无伪正文。原默认重试后手动恢复，1440 端到端 8989 / 8962 ms（成功 API 4 / 8 ms），1280 为 9005 / 8951 ms（3 / 5 ms）。后续子站去除长自动重试。
- SC-07。移植前 8 败，修正后针对性 44 项通过，含升级 JSON 与 Markdown 交叉标签。六项前端 lint 与生产构建通过。旧新服务固定手册、mtime、品牌双向 GET，quick-start JSON 交叉 200、自身 304，未变的 Markdown、nav、两种 llms 交叉及自身均 304。先前 mtime 不同时旧标签可复用，更新日期差异不影响正文，保留该既有局限。
- 首次使用无账户 customer 环境点击文章回 /login，复现既有管理壳问题，独立快赢未修改登录，交 REQ-0326 W1a 复验。本结论只覆盖原五项，不签子站或发布。
