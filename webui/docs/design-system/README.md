# Lucy WebUI Design System

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI Design System |
| 文档类型 | Spec |
| 版本 | v1.4 |
| 撰写日期 | 2026-08-04（v1.4：2027-01-01） |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | `docs/ui-ux-feedback/README.md`、`webui/src/app/app.css`、按钮一致性修复需求 |
| 适用范围 | Lucy WebUI 设计规范总入口与章节导航 |
| 输出位置 | `webui/docs/design-system/README.md` |

本目录沉淀 Lucy WebUI 的长期设计规范，分为 Foundations、Components、Patterns 和 Governance 四层。

## 全局适用范围

- 本目录是 Lucy WebUI **所有可见面**的唯一全局设计基线，不按 `0.45` 的 28 个主导航入口收窄。
- 管理台与共享原语执行 `00`–`20`；数据可视化（图表、关系图、流带图、仪表与指标可视化）另执行 `22-patterns-data-visualization.md`；公开文档站 `/help` 执行 `21-patterns-docs-site.md`，并共同消费 token、对比度与可访问性规则；`/start` 公开接入首页执行 `99-governance.md` 的独立落地页例外。
- `docs/roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md` 是 v0.45 的版本范围与分波计划，`docs/specs/lucy-20261114-webui-uiux-remediation-spec.md` 是存量整改台账；两者都引用本目录，不替代全局设计标准。

## 目录

- `00-principles.md`：设计原则与验收基线
- `01-foundations-color.md`：颜色语义、对比度与状态色 strong token（v1.3，`REQ-0214`；按 `REQ-0400` B1 收窄：移出业务状态与强制双系列，不新增四个专用 token；`TD-187-01` 升格史保留，见下节）
- `02-foundations-grid-spacing.md`：网格、间距与断点
- `03-foundations-typography.md`：字体层级、12px 最小字号与例外登记（v1.1，`REQ-0214`）
- `10-components-button.md`：按钮组件规范（v1.5：选中分离、Header 预算、`pl-icon-btn`、24×24 点击区、焦点与浮层合同）
- `11-components-data-grid.md`：数据网格规范（字体、对齐、列宽、密度、测试契约）
- `12-components-metric-card.md`：列表页 KPI Metric Card（Connections 基准、必有 ⓘ；见 Spec 103）
- `13-components-toast.md`：Toast 落点与语义（默认 `bottom-right`，避让 PageHeader；见 Spec 120）
- `14-components-filter-input.md`：筛选栏文本输入框（`value` 源、URL 跟随、清除动作 `reset`、INV-1–INV-3）
- `15-components-overlay.md`：浮层规范（Drawer / Dialog 选型、统一 Radix 基座与类名族、可达性；存量迁移目标见 §2）
- `20-patterns-page-layout.md`：页面布局模式骨架（列表页/概览页/配置页；含 AsyncRegion、发布工作台三栏、侧栏账户菜单）
- `21-patterns-docs-site.md`：公开文档站 `/help` 的布局、字阶、目录、表格、代码块、搜索、响应式与验收（v1.1，`REQ-0326`／`UX-HELP`；MiniMax Docs 对标）
- `22-patterns-data-visualization.md`：数据可视化通则（定量与示意尺度分列、图例与图形一一对应、可访问替代、缺数与零分开；v1.0，`REQ-0400` B1 承接 `TD-187-01`）
- `16-patterns-states.md`：空状态、加载态、错误态
- `25-new-page-blueprint.md`：新建／改版页蓝图（三类骨架、路由同步清单、提示词规范；`REQ-0123`）
- `30-pr-compliance-template.md`：PR 的 Design System Compliance 模板
- `99-governance.md`：规范变更流程与执行要求

## TD-187-01 升格史与替代去向

- 2027-01-01：临时决策 `TD-187-01` 经委托人批准升格至 `01-foundations-color.md`（v1.2）；升格史保留于 [`99-governance.md`](99-governance.md)「已升格临时决策」，不再延期。
- 2027-01-01（`REQ-0400` B1）：按 [REQ-0400 Spec](../../../docs/specs/lucy-20270101-access-map-evidence-spec.md)「现行依据与拟替代范围」，颜色章节移出访问关系图业务状态与强制双系列（不新增四个专用 token）；数据可视化通则迁至 [`22-patterns-data-visualization.md`](22-patterns-data-visualization.md)；访问优先、证据等级、降级与展示范围由 REQ-0400 合同承接。历史升格记录与原判定保留。

## 使用方式

- 开发前：先定位需求涉及的规范章节（如按钮、颜色、网格）。
- 开发中：禁止在组件里绕开规范直接硬编码视觉值。
- 提交前：在 PR/交付说明中增加“Design System Compliance”小节，说明本次遵循了哪些章节。
- 规范缺失：在 [治理规范](99-governance.md) 登记临时决策，到期前复核其适用范围、实际使用和后续处置。

## Viewport Policy（桌面基线）

- 基线设备：`MacBook 13"` 为最低可读保障，`MacBook 14"` 为主设计靶点。
- 默认策略：管理台页面为桌面优先，不要求移动端重排；`/help` 文档站按 `21-patterns-docs-site.md` 做 docs-site 响应式重排，不受本节锁定约束。
- 约束策略：当窗口宽度低于“桌面最小可读宽度”时，管理台页面应锁定桌面布局最小宽度，并通过横向滚动承载，不得继续压缩核心内容区。
- 细则定义：阈值与容器规则见 `02-foundations-grid-spacing.md`；页面级行为见 `20-patterns-page-layout.md`。
