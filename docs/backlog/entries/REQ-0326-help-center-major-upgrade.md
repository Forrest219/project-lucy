# REQ-0326：Help Center `/help` 体验升级与角色化门户改造

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**S1 草稿**，**不构成**开发授权 |
| 稳定 ID | `REQ-0326`（避开 `origin/main` 既有 `REQ-0320` 及活跃 worktree 占用 `REQ-0321`～`0325`） |
| 类型 | `需求`（产品体验升级 + 架构与路由缺陷修复） |
| 优先级 | `P1` |
| 阶段 | `S1`（Spec 套件草稿完成，待评审与 S2 终稿确权） |
| 目标版本 | `v0.45.0`（或下一迭代列车，视评审排期确认） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。当前仅起草 Spec 套件草稿，不得直接修改运行代码；实施前需完成三账登记、S2 终稿确权与开发授权。 |
| 关联基准 | 继承并收口 `REQ-0188`（S5 三栏 AI-Native 底座）与 `REQ-0215`（S2 五项快赢 `UX-HELP-005`～`009`） |
| 配对 Spec／Plan | [Spec](../../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../../plans/lucy-20261227-help-center-major-upgrade-plan.md) |

## 来源与背景

- **提出日期／来源**：2026-12-27，委托人；基于 `/help` 现状代码探查及对标 Claude / OpenAI / MiniMax 前沿 AI 产品帮助中心的最佳实践分析。
- **核心痛点**：
  1. **免登录子路径缺陷**：`webui/src/lib/publicAccess.ts` 仅放行 `pathname === "/help"`，未放行 `/help/` 前缀，导致未登录用户直接访问 `/help/:pageId` 被鉴权拦截；`HelpButton.tsx` 与 `SidebarAccountMenu.tsx` 同样只做精确匹配导致子路径高亮丢失。
  2. **首屏信息噪声未清（`REQ-0215` 待落地）**：面包屑混用「系统帮助 / 系统手册」；文章头与正文重复标题和导语；搜索摘要混入 `深链：/help?section=…`；页头开发向元信息过密；搜索空态无可执行下一步。
  3. **心智停留在「长手册切页器」**：默认落到 `faq-quick-reference` 纯文本页，缺乏角色化门户与任务引导；`docs/SYSTEM_HANDBOOK.md` 与 `docs/user-guide/`（24 项 HTML/JSON 可视化指南与源码下载）双轨割裂；MCP 接入缺少可抄即用的多客户端 Tools 矩阵；排障缺乏场景标签筛选。
- **用户价值目标**：让业务用户、管理员与 Agent 接入开发者进入 `/help` 后，能在 **10 秒内定位自身路径**、**1 分钟内完成首次接入配置或问题定位**，同时保留并强化面向编码 Agent 的 `llms.txt` / `.md` / `Docs MCP` 机器可读能力。

## 期望方向（非实现承诺）

1. **P0 底座修复与快赢去噪**：修复 `/help/` 免登录白名单与侧栏高亮 bug；完整合入并落地 `REQ-0215` 五项快赢（`UX-HELP-005`～`009`）。
2. **角色化帮助门户首页**：`/help` 默认渲染轻量门户首页，按「业务问数与口径理解」「管理员部署与权限治理」「Agent / 客户端接入」三条主路径分流，并收编 `docs/user-guide/` 的架构图与术语表。
3. **Tools 接入矩阵**：将 MCP 客户端接入改造为 Tab 化 4 步可抄卡片（Claude Code / Codex / Cursor / Hermes / Python / Java），内嵌一键复制配置与自检命令。
4. **阅读闭环与场景排障**：文章底部增加结构化 `下一步推荐（Next steps）`；排障页支持按主题标签筛选；搜索升级为支持分组筛选、同义词/报错码映射与键盘导航。
5. **AI-Native 能力进阶（分期）**：预留「问手册（Ask Docs）」弹窗/抽屉与只读 `Docs MCP` 端点说明（以 `llms.txt` 与 `/api/help/pages/*.md` 为统一语料底座）。

## 非目标与边界

- 不改变 `docs/SYSTEM_HANDBOOK.md` 作为核心运维/治理手册单一真源（SSOT）的地位，不引入第二套独立文档 CMS 或外部静态站点构建链路。
- 不改变 MCP 运行时问数工具行为、权限裁决模型或审计账本。
- 一期不强绑定外部 LLM 调用：Ask Docs 问答与 Docs MCP 在二期按权限/部署策略独立开关。
- 当前为 S1 草稿，不修改运行代码。

## 关联

- 常青需求池：`docs/backlog/README.md`
- 历史需求：`REQ-0188-help-center-ai-native-docs.md`（S5）、`REQ-0215-help-center-quick-wins.md`（S2）
- UI/UX 反馈台账：`docs/ui-ux-feedback/pages/help.md`（`UX-HELP-001`～`009`）
- 行业对标参考：Claude Docs、OpenAI Developers、MiniMax API Docs（详见配对 Spec §2）
