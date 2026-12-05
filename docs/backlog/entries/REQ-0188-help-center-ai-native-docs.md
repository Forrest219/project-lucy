# REQ-0188：Help Center 三栏按页阅读与 AI-Native 文档端点优化

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID / 类型 / 优先级 | REQ-0188 / 需求 / P1（不入既有核心分母） |
| 阶段 | S5 |
| 授权边界 | 委托人 2026-12-04 指示推进 `/help` 优化；2026-12-05 批准并行收口 Plan 并收口（F1 外挂）。[收口](../../reviews/2026-12-05-req0188-s5-closure-record.md)。**≠ 可上线** |

## 来源与背景

既有 `/help` 首屏一次拉取并渲染整本 `docs/SYSTEM_HANDBOOK.md`（约 300 KB），长文 DOM 体积大、章节聚焦度弱，且缺少面向编码工具与自动化脚本的纯文本 Markdown 与 `llms.txt` 机器可读入口。

## 期望方向

1. 服务端基于既有单一事实源 `docs/SYSTEM_HANDBOOK.md` 派生按主题分组的轻量导航树（`/api/help/nav`）、单页按需内容与纯 Markdown 路由（`/api/help/pages/:pageId` 与 `.md`）、以及免登录机器可读入口（`/api/help/llms.txt`、`/api/help/llms-full.txt`），并支持基于文件元数据缓存与 `ETag` 304 条件请求。
2. 前端 `/help` 与 `/help/:pageId` 升级为三栏文档阅读体验（左侧分组折叠目录＋`/` 快捷键检索、中间单页聚焦阅读＋代码块复制＋Copy as Markdown＋上下篇导航、右侧本页目录 ScrollSpy），同时保留 `?section=`、旧版 `legacySectionMap` 深链兼容以及旧后端 `/api/help/handbook` 自动降级路径。
3. 所有复制与 API 下载入口严格遵守 `copyTextWithToast`、`ApiDownloadLink`、翻译防御与设计系统门禁。

## 非目标与边界

- 不增删改一级／二级运行主导航或二级分页 Tab。
- 不改变 `docs/SYSTEM_HANDBOOK.md` 的单一内容真源地位，不引入第二套独立文档站点或写操作。
- 不改变 MCP 问数运行时工具行为、权限模型或审计账本。

## 关联

- [需求台](../README.md)
- [Spec](../../specs/lucy-20261204-help-center-ai-native-docs-spec.md)
- [Plan](../../plans/lucy-20261204-help-center-ai-native-docs-plan.md)
- [UAT](../../qa/uat/suites/help-center-ai-native-docs/suite.md)
