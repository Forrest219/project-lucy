# REQ-0326 · 系统手册门户与免登录深链

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0326 |
| 类型／优先级 | 需求／P1 |
| 阶段 | S2｜v1.0 终稿已确权 |
| 目标版本 | v0.45.0 同列车非核心，沿用草稿目标，排期未承诺 |
| 授权边界 | 未获开发授权。仅修订文档与登记验收。 |
| 关联 | [Spec](../../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../../plans/lucy-20261227-help-center-major-upgrade-plan.md) · [测试套件](../../qa/uat/suites/req0326-help-center-major-upgrade/suite.md) · [审阅](../../reviews/2026-12-27-req0326-help-center-final-review.md) |

## 谁遇到什么问题

2026-12-27 委托人提出。没有管理会话的用户从登录页能打开手册，但刷新分享的单页地址可能被送回登录页。业务用户要从长目录找提问与口径说明，管理员要在权限和排障章节之间查找原因，接入协作者需要把手册与客户端指南对照使用。

## 交付边界

- 一期 W1 修复公开阅读、入口选中态和旧书签，按 [REQ-0215](REQ-0215-help-center-quick-wins.md) 五项合同验收去噪。W2 提供三条任务路径、六类客户端示例、排障筛选、检索建议与下一步。10 秒定位和 60 秒首个配置或排障任务的计时口径见 Spec SC-10。
- [REQ-0188](REQ-0188-help-center-ai-native-docs.md) 的按页阅读与机器接口继续可用。REQ-0215 独立授权、实施和收口，本条承接结果，不代改 [UX-HELP-005–009](../../ui-ux-feedback/pages/help.md)。[REQ-0320](REQ-0320-public-mcp-start-intro.md) 拥有实例地址展示，本条只提供占位模板。
- 不增导航或分页 Tab。手册正文仍由 `docs/SYSTEM_HANDBOOK.md` 维护，指南走既有白名单。Ask Docs、Docs MCP、治理页抽屉留作另案，无实现、端点或交付承诺。MCP 授权与问数流程保持原状。
