# REQ-0215：Help Center /help 快赢优化

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0215` |
| 类型 | `需求`（产品侧体验修复） |
| 优先级 | `P1`（`v0.40.0` 同列车非核心跟踪；不入五道闸分母） |
| 阶段 | `S1` |
| 目标版本 | `v0.40.0` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。当前只允许文档起草、评审与索引登记；不得修改运行代码。按 `v0.40.0` 同列车非核心准入，波次 1 四条核心底座测试台全绿前不发放开发授权 |
| 终稿确权 | 2026-12-07，委托人复核通过并明示执行终稿确权（[复核记录](../../reviews/2026-12-07-req0215-help-center-quick-wins-final-review.md)）；**未获开发授权** |
| 配对 Spec／Plan | [Spec](../../specs/lucy-20261207-help-center-quick-wins-spec.md) · [Plan](../../plans/lucy-20261207-help-center-quick-wins-plan.md) |

## 来源与背景

- 提出日期／来源：2026-12-07，委托人；基于对当前 `/help` 的真实浏览器探查。
- 现象或痛点：当前 `/help` 已是三栏文档站，性能与搜索均可用，但仍有五处首屏级噪声：术语“系统帮助/系统手册”不一致；文章标题与导语重复；搜索摘要带“深链：/help?section=…”技术噪声；页头并列来源路径与 `llms.txt`；搜索空态缺少下一步。
- 目标：用约 1.5–2 人日完成五项快赢，不改变现有三栏 IA、搜索能力与正文结构；QW-4 对 REQ-0188 的 E6/E7/SC-04 发起受控修订，保留 llms 下载能力并迁移到 AI Resources。

## 期望方向（非实现承诺）

- 统一 `/help` 的主术语与面包屑为“系统手册 / 当前分组”，移除“系统帮助”。
- 文章页只显示一次标题与一次导语；去掉与文章标题重复的首个 H2 与重复首段。`page.description` 继续保留供 `llms.txt`、导航树与 AI Resources 任务路由表使用，只补 `descriptionDuplicatesLead` 布尔位控制导语展示。
- 搜索摘要只剥离“深链：/help?section=…”模板和 `/help?section=…`，保留正常“入口：/overview”等业务文案。
- 页头只保留“无需登录”和格式化后的“更新时间”；来源路径迁到 AI Resources 文章信息区，`llms.txt` 下载迁到 AI Resources 文章操作区并仍走 `ApiDownloadLink`，同步 manifest 路由与测试。
- 搜索空态补“清除关键词 / 查看常见问题速查 / 进入快速上手”三条互斥下一步；AI Resources 留在左侧边栏底部，不放进普通空态。

## 非目标与边界

- 不新增搜索分组筛选、角色卡、Readdy 原型或新页面。
- 不改变三栏布局、导航项、路由、搜索接口或正文信息架构。
- 不改变指标口径、权限语义或 API。
- 不直接删除 `llms.txt` 下载能力；迁移入口须同批更新 REQ-0188 受控修订、`download-surfaces.manifest.json` 与测试。
- 当前不修改运行代码；未来施工须逐项取得终稿确权与开发授权。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 0.40 发版范围：[docs/releases/v0.40.0-scope.md](../../releases/v0.40.0-scope.md)
- Help 反馈台账：[docs/ui-ux-feedback/pages/help.md](../../ui-ux-feedback/pages/help.md)
- Help Center 体验 Spec：[lucy-20261031-help-center-experience-spec.md](../../specs/lucy-20261031-help-center-experience-spec.md)
- AI-Native Help Docs Spec：[lucy-20261204-help-center-ai-native-docs-spec.md](../../specs/lucy-20261204-help-center-ai-native-docs-spec.md)
