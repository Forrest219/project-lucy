# Plan：Help Center `/help` 体验升级与角色化门户改造

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 实施计划（Plan） |
| 关联需求／Spec | `REQ-0326` · [Spec](../specs/lucy-20261227-help-center-major-upgrade-spec.md) |
| 阶段 | S1 |
| 版本 / 状态 | `v0.1-draft`（草稿，**未获开发授权**） |
| 创建日期 | `2026-12-27` |
| 预估工作量 | 一期（W1–W2）：约 4–5 人日；二期（W3，可选）：约 3–4 人日 |

## 1. 阶段划分与任务清单

### Wave 1：底座修复与 `REQ-0215` 快赢清零（约 1.5–2 人日，必做）
- [ ] **W1-1** 修复 `webui/src/lib/publicAccess.ts`：`isPublicUiPath` 放行 `/help/` 前缀，并补充单测覆盖未登录访问 `/help/:pageId`。
- [ ] **W1-2** 修复 `webui/src/components/HelpButton.tsx` 与 `SidebarAccountMenu.tsx` 子路径激活态匹配。
- [ ] **W1-3** 落地 `UX-HELP-005`：统一面包屑为「系统手册 / 当前分组」（同步 `breadcrumbs.ts`、legacy 视图与测试）。
- [ ] **W1-4** 落地 `UX-HELP-006`：`help-pages.ts` 增加 `descriptionDuplicatesLead` 布尔位，前端抑制重复标题与首段导语（保留 `page.description` 供 `llms.txt` 与路由表）。
- [ ] **W1-5** 落地 `UX-HELP-007`：统一搜索清洗文本，剥离 `深链：/help?section=…` 与 `/help?section=…`，保留「入口：/overview」等业务描述。
- [ ] **W1-6** 落地 `UX-HELP-008`：精简 `PageHeader`（只保留「无需登录」与更新时间），将来源路径与 `llms.txt`（走 `ApiDownloadLink`）迁至 `/help/ai-resources`，同步 `download-surfaces.manifest.json`。
- [ ] **W1-7** 落地 `UX-HELP-009`：补全搜索空态三条可执行下一步（清除关键词 / 常见问题速查 / 快速上手）。

### Wave 2：角色化门户、Tools 矩阵与排障升级（约 2.5–3 人日）
- [ ] **W2-1** 拆分 `HelpCenter.tsx`（抽离 `HelpLegacyFallback`、`HelpArticleView`、`HelpSearchPanel`）。
- [ ] **W2-2** 实现 `HelpHomePortal.tsx` 作为 `/help` 默认门户页：3 条角色主路径卡片 + 收编 `docs/user-guide/` 架构图与术语表入口 + 精简版 FAQ 速查。
- [ ] **W2-3** 实现 `HelpToolsMatrix.tsx`（`/help/tools`）：Claude Code / Codex / Cursor / Hermes / Python / Java 六类客户端 4 步可抄卡片与源码下载按钮。
- [ ] **W2-4** 扩展 `help-pages.ts` 为页面元数据补充 `nextSteps`，在 `HelpArticleView` 底部渲染结构化 `下一步推荐` 卡片。
- [ ] **W2-5** 升级排障页 `/help/troubleshooting` 增加故障域标签筛选（`权限拒绝` / `连接失败` / `SQL与口径` / `发布与索引` / `客户端接入`）。
- [ ] **W2-6** 增强搜索交互：分组筛选、基础同义词/报错码映射、键盘 `↑/↓/Enter/Esc` 导航。

### Wave 3（二期可选）：Ask Docs、Docs MCP 与上下文帮助抽屉（约 3–4 人日）
- [ ] **W3-1** 设计并实现页内右侧帮助抽屉组件，在 `AdminAccounts`、`Audit` 等高频治理页支持不跳转查看对应手册锚点。
- [ ] **W3-2** 评估并实现轻量 `Ask Docs` 问答弹窗（基于 `/api/help/pages/*.md` 检索切片 + 强制引用锚点；无 LLM 配置时自动隐藏）。
- [ ] **W3-3** 在 `/help/ai-resources` 增补只读 `Docs MCP` 接入说明与示例配置。

## 2. 验证与门禁矩阵

| 验证层面 | 命令 / 套件 | 重点校验 |
| --- | --- | --- |
| **服务端单测** | `help.test.ts`、`help-pages.test.ts` | `descriptionDuplicatesLead`、搜索清洗、`SECTION_ID_CONTRACT` 与 `LEGACY_SECTION_IDS`、ETag 304、`llms.txt` |
| **前端单测** | `help-center.test.tsx`、`help-center-v2.test.tsx`、`login-public-help.test.tsx` | 免登录访问 `/help/:pageId`、门户卡片跳转、Tools Tab 切换与复制、排障筛选、搜索空态、面包屑术语 |
| **浏览器 UAT** | `help-center-ai-native-docs` 套件 + 新建改版用例 | 首屏清晰度、无重复标题/导语、深链平滑滚动、`llms.txt` 下载成功、窄屏三栏折叠布局 |
| **三账一致检查** | `docs/backlog/README.md`、`docs/specs/`、`docs/plans/` | 已分配正式 `REQ-0326` 并同步台账；`docs/ui-ux-feedback/pages/help.md` 中 `UX-HELP-005`～`009` 随施工置为 Fixed |

## 3. 待评审确认项（S1 → S2 准入前）

1. **编号分配**：已分配 `REQ-0326`（避开 `origin/main` `REQ-0320` 与活跃 worktree `REQ-0321`～`0325`）。
2. **版本归属**：确认 W1+W2 是否整体进入 `v0.45.0`，还是 W1 先入补丁列车、W2 入 `v0.45.0`。
3. **二期范围**：确认 W3（`Ask Docs`、`Docs MCP`、页内抽屉）是否拆为独立 `REQ-` 立项。
4. **`docs/user-guide/` 收编策略**：确认 `asking-better.html`、`glossary.html`、`lucy-architecture-diagram.html` 等页面是保留白名单 iframe/直链嵌入，还是逐步迁移至 Markdown 真源。
