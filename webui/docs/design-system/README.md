# Lucy WebUI Design System

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI Design System |
| 文档类型 | Spec |
| 版本 | v1.1 |
| 撰写日期 | 2026-08-04（更新于 2026-12-28） |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | `docs/ui-ux-feedback/README.md`、`webui/src/app/app.css`、按钮一致性修复需求 |
| 适用范围 | Lucy WebUI 设计规范总入口与章节导航 |
| 输出位置 | `webui/docs/design-system/README.md` |

本目录沉淀 Lucy WebUI 的长期设计规范，分为 Foundations、Components、Patterns 和 Governance 四层。

## 覆盖范围

本目录是全部 WebUI 可见面及共享组件的设计基线。管理台遵循桌面规则，公开文档站见第 21 章，独立接入页见第 99 章。版本路线图和存量整改清单只确定批次与证据，主导航入口数量不限制适用范围。

## 目录

- `00-principles.md`：设计原则与验收基线
- `01-foundations-color.md`：颜色语义、对比度与状态色 strong token 规则（v1.1，`REQ-0214`）
- `02-foundations-grid-spacing.md`：网格、间距与断点
- `03-foundations-typography.md`：字体层级、12px 最小字号与例外登记（v1.1，`REQ-0214`）
- `10-components-button.md`：按钮组件规范（v1.5：选中分离、Header 预算、`pl-icon-btn`、24×24 点击区、焦点与浮层合同）
- `11-components-data-grid.md`：数据网格规范（字体、对齐、列宽、密度、测试契约）
- `12-components-metric-card.md`：列表页 KPI Metric Card（Connections 基准、必有 ⓘ；见 Spec 103）
- `13-components-toast.md`：Toast 落点与语义（默认 `bottom-right`，避让 PageHeader；见 Spec 120）
- `14-components-filter-input.md`：筛选栏文本输入框（`value` 源、URL 跟随、清除动作 `reset`、INV-1–INV-3）
- `15-components-overlay.md`：浮层规范（Drawer / Dialog 选型、统一 Radix 基座与类名族、可达性；存量迁移目标见 §2）
- `20-patterns-page-layout.md`：页面布局模式骨架（列表页/概览页/配置页；含 AsyncRegion、发布工作台三栏、侧栏账户菜单）
- `16-patterns-states.md`：空状态、加载态、错误态
- [`21-patterns-docs-site.md`](21-patterns-docs-site.md)：公开文档站分栏与断点
- `25-new-page-blueprint.md`：新建／改版页蓝图（三类骨架、路由同步清单、提示词规范；`REQ-0123`）
- `30-pr-compliance-template.md`：PR 的 Design System Compliance 模板
- `99-governance.md`：规范变更流程与执行要求

## 使用方式

- 开发前：先定位需求涉及的规范章节（如按钮、颜色、网格）。
- 开发中：禁止在组件里绕开规范直接硬编码视觉值。
- 提交前：在 PR/交付说明中增加“Design System Compliance”小节，说明本次遵循了哪些章节。
- 规范缺失：先在 `99-governance.md` 记录临时决策，再补齐对应章节。

## Viewport Policy（桌面基线）

- 基线设备：`MacBook 13"` 为最低可读保障，`MacBook 14"` 为主设计靶点。
- 默认策略：管理台为桌面优先，不要求移动端重排。
- 约束策略：当窗口宽度低于“桌面最小可读宽度”时，页面应锁定桌面布局最小宽度，并通过横向滚动承载，不得继续压缩核心内容区。
- 细则定义：阈值与容器规则见 `02-foundations-grid-spacing.md`；页面级行为见 `20-patterns-page-layout.md`。
