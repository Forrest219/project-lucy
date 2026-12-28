# REQ-0326 · 系统手册独立子站与免登录深链

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0326 |
| 类型／优先级 | 需求／P1 |
| 阶段 | S5｜v1.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；v1.1 全量 + v1.2 增量） |
| 目标版本 | v0.45.0 同列车非核心，沿用草稿目标，排期未承诺 |
| 授权边界 | 开发授权已获得。2026-12-27 委托人批准同域独立子站设计，授权分阶段开发，REQ-0215 单独验证；2026-12-28 批准 UX-HELP-010..014 修复与文档对齐，并批准复盘与 S5 推进。 |
| 关联 | [Spec](../../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../../plans/lucy-20261227-help-center-major-upgrade-plan.md) · [测试套件](../../qa/uat/suites/req0326-help-center-major-upgrade/suite.md) · [UAT 报告](../../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../../reviews/2026-12-28-req0326-0320-s5-closure.md) |

## 谁遇到什么问题

2026-12-27 委托人提出。没有管理会话的用户从登录页能打开手册，但刷新分享的单页地址可能被送回登录页。业务用户要从长目录找提问与口径说明，管理员要在权限和排障章节之间查找原因，接入协作者需要把手册与客户端指南对照使用。

## 交付边界

- 一期 W1 将公开阅读移出管理壳和登录初始化，保留旧书签及主系统入口，按 [REQ-0215](REQ-0215-help-center-quick-wins.md) 五项合同验收去噪。W2 在独立顶栏下提供门户、文章三栏、三条任务路径、六类客户端示例、排障筛选、检索建议与下一步。10 秒定位和 60 秒首个配置或排障任务的计时口径见 Spec SC-10。
- [REQ-0188](REQ-0188-help-center-ai-native-docs.md) 的按页阅读与机器接口继续可用。REQ-0215 独立授权、实施和收口，本条承接结果，不代改 [UX-HELP-005–009](../../ui-ux-feedback/pages/help.md)。[REQ-0320](REQ-0320-public-mcp-start-intro.md) 拥有实例地址展示，本条只提供占位模板。
- 共享域名、服务、镜像和版本。主系统默认新标签打开手册，子站独立搜索，保留返回系统入口。不增管理导航或分页 Tab。手册正文仍由 `docs/SYSTEM_HANDBOOK.md` 维护，指南走既有白名单。Ask Docs、Docs MCP、治理页抽屉留作另案，无实现、端点或交付承诺。普通用户可免登录浏览，能访问 WebUI 地址的 HTTP 客户端可直接检索与读取 Markdown。现有 Lucy MCP 的业务 Wiki、Skill 与系统手册分开，纯 MCP 本期不增加手册检索。
