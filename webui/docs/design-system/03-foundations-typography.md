# Lucy WebUI 排版规范（Foundations）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI 排版规范（Foundations） |
| 文档类型 | Spec |
| 版本 | v1.2 |
| 撰写日期 | 2026-08-04（v1.1：2026-12-25；v1.2：2026-12-28） |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | 现有页面排版实践、字重一致性反馈、`REQ-0214`（OQ-02 已闭合：常规最小字号 12px，例外须登记场景与期限） |
| 适用范围 | Lucy WebUI 全局标题、正文、辅助信息与交互文本排版 |
| 输出位置 | `webui/docs/design-system/03-foundations-typography.md` |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-08-04：初稿，排版层级、字重与可读性约束 |
| v1.1 | 2026-12-25：写入 12px 最小字号标准（OQ-02）；补 font-size/line-height/token 对照表；建立 <12px 例外登记表（含场景与到期期限）；基座与 5 个基准页已完成升级 |

## 排版层级

- 标题层级：`H1/H2/H3` 对应页面、模块、子模块标题语义。
- 正文层级：正文、次级说明、注释文案分层明确。
- 交互层级：按钮、链接、表格操作文案保持可读但不过度强调。

## 字号与行高对照表（v1.1）

| 层级 | 字号 / 行高 | Tailwind / 实现 | 使用场景 |
|---|---|---|---|
| 页面标题 H1 | 16px / 24px | `pl-page-header-title` | PageHeader 标题（`font-semibold`） |
| 页面说明 | 13px / 20px | `pl-page-header-description` | PageHeader 描述、上下文行 |
| 正文 / 按钮 / 输入 | 14px / 20px | `text-sm`、`.pl-btn`、`.pl-input` | 正文、表单、按钮、导航项 |
| 辅助文字 / 徽章 / 表格 / 代码 | **12px** / 16px | `text-xs`、`.pl-data-grid`、`.pl-status-badge` | 表格单元格、状态徽章、辅助说明、元信息、代码 |
| 面板标题 | 16px / 24px | `pl-panel-title` | 卡片/面板标题 |
| 指标卡主值 | 20px / 28px | `.pl-metric-card strong` | List KPI 主值（`font-semibold`） |
| 详情标题 | 20px / 24px | `text-xl` | 详情/抽屉内二级标题 |
| 详情大标题 | 24px / 32px | `text-2xl` | Skill 详情/编辑头部标题 |
| 终端日志 | 12px | `.pl-raw-log-frame`、`.pl-log-section pre` | 原始日志、代码块 |

### 文档站 `/help` 字阶（v1.2）

公开文档站不套用上表的管理台字阶，按 `21-patterns-docs-site.md` 执行独立 docs-site 字阶：文章标题 36px / 1.2、正文与列表 16px / 1.75、章节 H2 26px、H3 20px、H4 17px、表格 14px / 1.55、代码块 13.5px / 1.7、左侧目录与右侧本页目录 14px / 24px。管理台页面（28 个主导航入口）继续使用上表，不因本章新增的文档站字阶而改字号。`/help` 的 UI 文本仍遵守 12px 最小字号，唯一例外见下表 `TY-EX-06`。

## 最小字号（OQ-02，强制）

- **常规最小字号：12px**。正文、辅助文字、表格、徽章、代码、按钮、状态文字均不得小于 12px。
- 不再使用 `text-[10px]`、`text-[11px]` 等任意小于 12px 的字号；现有微标签要么升级到 `text-xs`（12px），要么按下方例外登记表保留。
- 例外必须同时满足：① 登记在本文档「<12px 例外登记表」；② 写明场景与文件范围；③ 写明到期期限；④ 到期后必须升级或重新经委托人确认延期。
- 本次（`REQ-0214`）已升级到 12px 的范围：
  - 共享基座：`base.css`（命令面板、键帽、帮助目录等全部微型文本）、`primitives.css`（步骤编号、排序箭头、更多箭头、日志分组标题、meta badge、overlay badge）、`StatusPill` `size="xs"`。
  - 基准页：Token（`/admin/tokens`）、语义资产（`/catalog` 及 `CatalogBatchPanel`）、业务 Skill（`/skills`）、启用表范围（`/connections/enabled-tables`）、Agent 列表（`/admin/agents` 及新建 Agent 弹窗）。
  - 基准页相关 feature 样式：`catalog.css`、`connections.css`、`skills.css`、`admin.css` 中用于上述页面的微型文本。

### <12px 例外登记表

| 编号 | 场景 | 范围（文件） | 当前字号 | 到期期限 | 迁移目标 |
|---|---|---|---|---|---|
| TY-EX-01 | Wiki 编辑器/阅读器的键帽、路径标签与元信息微标 | `webui/src/styles/features/wiki.css` | 10–11px | 2027-03-31 | 迁移到 `text-xs` 或 `pl-meta-badge` |
| TY-EX-02 | 发布工作台流水线步骤副文 | `webui/src/styles/features/publish.css`（`.pl-pipeline-step__sub`） | 11px | 2027-03-31 | `text-xs` |
| TY-EX-03 | 引导/Onboarding 助手微标签（连接摘要、步骤提示） | `webui/src/components/onboarding/Step6ConnectAgent.tsx`、`Step3SelectTables.tsx`、`SetupAssistantModal.tsx` | 10–11px | 2027-03-31 | `text-xs` |
| TY-EX-04 | 治理明细/自检卡片微标（角色工具授权、语义资产自检、详情同步提示） | `webui/src/components/RoleToolGrants.tsx`、`semantic-assets/DetailReadinessSelfCheckCard.tsx`、`semantic-assets/DetailSyncGuidanceBanner.tsx` | 11px | 2027-03-31 | `text-xs` |
| TY-EX-05 | 审计/访问地图/指标页的辅助角标 | `webui/src/pages/admin/Audit.tsx`、`webui/src/components/admin/AccessMapCanvas.tsx`、`webui/src/pages/Metrics.tsx` | 11px | 2027-03-31 | `text-xs` |
| TY-EX-06 | `/help` 架构图 SVG 内部图形标注 | `webui/src/styles/features/help.css`（`.pl-diagram-*`） | 11–11.5px | 2027-03-31 | 图形内标注；放大需重新校核 SVG 布局，不用于正文、控件或目录 |

> 以上例外仅覆盖存量文件；**新代码与新建/改版页不得新增 <12px 字号**。基准页与共享基座已无例外。

## 字重约束

- 高密度数据区（表格、列表）默认正文级字重，避免“满屏粗体”。
- 仅标题和关键状态使用更高字重；可点击性优先靠颜色/下划线/hover，而非盲目加粗。
- 同一组交互文本保持字重一致，避免同组控件视觉失衡。

## 文案与可读性

- 文案尽量短句、动词开头，减少歧义。
- 中英文混排、术语、路径、数据库对象名遵循术语标准与 `notranslate` 规范。
- 文字密度高的区域需控制行长与行高，避免扫描成本过高。
- 文本颜色与背景对比度须满足 `01-foundations-color.md`（正文 ≥ 4.5:1）；辅助文字使用 `fg-muted`，不得使用仅限图形的 `fg-subtle`。

## 验收与自检

- `npm run lint:design-system` 对基座与页面执行静态门禁（含裸 hex/rgb）。
- 真实浏览器审计（`UAT-SUITE-UX-FOUNDATION`）检查 5 个基准页可见文本字号 ≥ 12px（除登记例外），并记录违规选择器与计算字号；`/help` 文档站另按 `21-patterns-docs-site.md` 的三视口与字阶复核。
- 新增 <12px 字号且未在例外表登记，视为 SC-03 失败。

## 待补充（v1.2）

- 标题、辅助文案、状态文本的统一示例库
- 表格/代码在不同密度档（标准 / 高密度）下的行高微调说明

## 样板参数（v2.0 评审稿）

仅用于 REQ-0214 设计评审，实施前沿用现行规则。

| 维度 | 样板建议 | 约束 |
|---|---|---|
| 字阶 | 页面 24/32 600，区块 16/24 600，正文及对象名 14/22 400 或 600，控件与表头 13/20 500，辅助 12/18 400 | 单位 px，依次为字号、行高、字重。现行 H1 16/24，此处提议调整。系统中文字体，ID、SQL、路径按需等宽，数值等宽数字 |
