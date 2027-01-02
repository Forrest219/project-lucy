# Lucy WebUI 颜色规范（Foundations）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI 颜色规范（Foundations） |
| 文档类型 | Spec |
| 版本 | v1.3 |
| 撰写日期 | 2026-08-04（v1.3：2027-01-01） |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | 现有 `webui/src/styles/tokens.css` 色彩 token、`REQ-0214`（`docs/specs/lucy-20261207-ux-foundation-and-tokens-spec.md` v0.2，OQ-01 已闭合）与 UI/UX 反馈 |
| 适用范围 | Lucy WebUI 全局颜色语义、对比度、状态色与焦点色基线 |
| 输出位置 | `webui/docs/design-system/01-foundations-color.md` |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-08-04：初稿，语义色分层、状态映射与基础使用约束 |
| v1.1 | 2026-12-25：按 `REQ-0214` OQ-01 写入 WCAG 2.2 AA 硬标准（正文 ≥ 4.5:1、大字与图形 ≥ 3:1）；新增状态色 strong token 文字规则；登记 `--token-color-brand-strong`；明确 `fg-subtle` 仅用于图形；补焦点环与浮层焦点归还规则；补 `:root` token 调整记录 |
| v1.2 | 2027-01-01：经委托人批准将临时决策 `TD-187-01`（访问关系图 `series/grant`、`series/access` 双系列与信号样式）升格为正式规范章节 |
| v1.3 | 2027-01-01：按 `REQ-0400` B1 收窄本章职责：移出访问关系图业务状态与强制双系列（原 v1.2 节已替代，去向见下节迁移记录与 [22-patterns-data-visualization.md](22-patterns-data-visualization.md)），不新增四个专用 token；保留语义色、禁止裸色、危险色有确证依据、非纯色识别及必要图形对比度 ≥ 3:1 |

## 语义色分层

禁止业务组件直接绑定“色值含义”，统一使用语义层（唯一来源：`webui/src/styles/tokens.css` 的 `:root`）：

- `bg/*`：页面背景、容器背景
- `fg/*`：正文、次要文本、反色文本
- `border/*`：边框、分割线、焦点环辅助层
- `brand/*`：品牌主色与交互强调
- `accent`：链接与交互强调
- `success/warning/danger/info/*`：状态语义色

`:root` 是 token 的唯一修改点（主题/租户覆盖也只改这一层）。页面与组件只引用 token 或语义 class；**不得**在 `src/pages`、`src/components`、`src/styles` 的页面/组件样式中写裸 hex/rgb/hsl 值（`REQ-0214` SC-06；`lint:design-system` 拦截）。

## 状态映射

每类可交互颜色至少提供：

- `default`
- `hover`
- `active`
- `disabled`
- `subtle`（用于弱提示背景/边框）

状态语义同时提供 `*-strong` 文字色（见下节）。

## Token 对照表（v1.1）

| 角色 | Token（`:root`） | 值 | 使用场景 |
|---|---|---|---|
| 页面背景 | `--token-color-bg-base` | `#ffffff` | 页面底色、卡片内白底 |
| 容器背景 | `--token-color-bg-surface` | `#ffffff` | 面板、抽屉、对话框 |
| 弱背景 | `--token-color-bg-subtle` | `#f9fafb` | 指标卡、空状态、分组行 |
| 中性背景 | `--token-color-bg-muted` | `#f3f4f6` | 徽章、hover、轨道 |
| 选中背景 | `--token-color-bg-selected` | `#f2f3f5` | 选中行、命令面板当前项 |
| 正文 | `--token-color-fg-default` / `--token-color-fg-body` | `#030711` / `#18181b` | 正文、表格、标题 |
| 辅助文字 | `--token-color-fg-muted` | `#5b6472` | 说明、元信息、表头、辅助文案 |
| 图形专用 | `--token-color-fg-subtle` | `#727b88` | 仅图标/装饰（如 chevron）；**不得**用于正文或辅助文字 |
| 主色 | `--token-color-primary` | `#181e25` | 主按钮、焦点环、链接强调 |
| 链接/强调 | `--token-color-accent` | `#1d5fd1` | 链接、可点击文本、交互强调（已满足正文对比度） |
| 品牌色 | `--token-color-brand` | `#ff5a3d` | 装饰性品牌图形（不得直接作小号正文） |
| 品牌文字/标记 | `--token-color-brand-strong` | `#c93b1f` | 品牌文字、导航选中标记、品牌软底上的可读前景 |
| 品牌软底 | `--token-color-brand-soft` / `--token-color-nav-active-bg` | `#fff0ec` | 导航选中底色、品牌标记底色 |
| 导航选中标记 | `--token-color-nav-active-marker` | `var(--token-color-brand-strong)` | 导航选中态左侧 3px 标记（图形 ≥ 3:1） |
| 成功文字 | `--token-color-success-strong` | `#166534` | 成功语义文字、按钮/徽章文字 |
| 成功图形/填充 | `--token-color-success` / `--token-color-success-soft` | `#16a34a` / `#dcfce7` | 状态点、进度、浅底 |
| 警告文字 | `--token-color-warning-strong` | `#92400e` | 警告语义文字、徽章文字 |
| 警告图形/填充 | `--token-color-warning` / `--token-color-warning-soft` | `#c2410c` / `#fff7ed` | 状态点、进度、浅底 |
| 危险文字 | `--token-color-danger-strong` | `#b42318` | 危险语义文字、错误提示、危险按钮文字 |
| 危险图形/填充 | `--token-color-danger` / `--token-color-danger-soft` | `#ef4444` / `#fee2e2` | 状态点、浅底 |
| 信息文字 | `--token-color-info-strong` | `#1e40af` | 信息语义文字、semantic-pending 徽章 |
| 信息图形/填充 | `--token-color-info` / `--token-color-info-soft` | `#3c83f6` / `#eff6ff` | 信息状态点、浅底 |
| 终端表面 | `--token-color-terminal-bg/fg/muted` | `#020617` / `#f1f5f9` / `#94a3b8` | 原始日志 |
| 中性徽章 | `.pl-badge` | — | 中性元信息徽章（`bg-bg-muted` + `text-fg-default`） |

本次 `:root` 调整记录（`REQ-0214`）：`fg-muted` `#6b7280 → #5b6472`（保证在 `bg-muted` / `bg-selected` 上仍 ≥ 4.5:1）；`fg-subtle` `#86909c → #727b88`（图形在全部表面 ≥ 3:1，仍明确禁止作文本）；`accent` `#3c83f6 → #1d5fd1`（链接文字 ≥ 4.5:1）；`warning` `#ff8f1f → #c2410c`（状态图形 ≥ 3:1）；新增 `brand-strong` `#c93b1f`。

## 对比度基线（OQ-01 / WCAG 2.2 AA，强制）

采用 WCAG 2.2 AA 作为硬标准，所有前景/背景组合按 WCAG 相对亮度公式计算（alpha 先与背景合成）：

| 文本/元素类型 | 最低对比度 | 判定口径 |
|---|---|---|
| 正文、辅助文字、链接、状态文字、按钮文字 | **≥ 4.5:1** | 正常字号（< 24px，或 < 18.66px 粗体）的所有可见文本 |
| 大字（≥ 24px 常规 / ≥ 18.66px 粗体） | **≥ 3:1** | 仅限大字号文本 |
| 非文本图形 | **≥ 3:1** | 焦点环、承载信息的状态指示点/图标、必需的表单控件边界 |

当前 token 实测基线（`webui/src/__tests__/ux-foundation-tokens.test.tsx` 守护）：

| 前景 | 背景 | 对比度 | 结论 |
|---|---|---|---|
| `fg-body` `#18181b` | `bg-base` `#ffffff` | 17.72:1 | 通过 |
| `fg-muted` `#5b6472` | `bg-base` / `bg-subtle` / `bg-muted` / `bg-selected` | 5.98 / 5.72 / 5.44 / 5.39 | 通过 |
| `accent` `#1d5fd1` | `bg-base` / `bg-subtle` / `bg-muted` | 5.82 / 5.57 / 5.29 | 通过 |
| `brand-strong` `#c93b1f` | `bg-base` / `brand-soft` | 5.09 / 4.58 | 通过 |
| `success-strong` `#166534` | `bg-base` / `success-soft` | 7.13 / 6.49 | 通过 |
| `warning-strong` `#92400e` | `bg-base` / `warning-soft` | 7.09 / 6.68 | 通过 |
| `danger-strong` `#b42318` | `bg-base` / `danger-soft` | 6.57 / 5.38 | 通过 |
| `info-strong` `#1e40af` | `bg-base` / `info-soft` | 8.72 / 8.01 | 通过 |
| `primary-fg` `#ffffff` | `primary` `#181e25` | 16.78:1 | 通过 |
| `fg-inverse` `#ffffff` | `danger-strong` `#b42318`（危险按钮 hover） | 6.57:1 | 通过 |
| 图形：`fg-subtle`、`accent`、`success`、`danger`、`info`、`warning`、`brand-strong` | 主要表面 | 均 ≥ 3.0:1 | 通过 |

说明：

- 装饰性分割线、边框（`border-default` / `border-muted`）不属于信息图形，可按现有视觉方向保留；但**承载状态/交互含义**的图形（焦点环、状态点、选中标记）必须 ≥ 3:1。
- 文字不得叠加会降低有效对比度的透明度（如 `text-fg-muted/60`）；分隔符等纯装饰元素除外。

## 状态色文字 strong token 规则（强制）

状态色用于**文字**时，必须使用对应的 `*-strong` token；基础状态色只用于填充、边框、状态点或图标：

| 语义 | 文字 token（唯一允许） | 填充/图形 token（禁止作文本） | 推荐浅底 |
|---|---|---|---|
| 成功 | `text-success-strong` / `--token-color-success-strong` | `success` | `success-soft` |
| 警告 | `text-warning-strong` / `--token-color-warning-strong` | `warning` | `warning-soft` |
| 危险 | `text-danger-strong` / `--token-color-danger-strong` | `danger` | `danger-soft` |
| 信息 | `text-info-strong` / `--token-color-info-strong` | `info` | `info-soft` |

- 禁止 `text-danger`、`text-warning`、`text-success`、`text-info` 直接渲染小号文字（旧写法迁移目标见逐页 Plan；基座共享类与 5 个基准页已清零）。
- 链接/可点击强调使用 `text-accent`（值已保证 ≥ 4.5:1）或 `text-primary`；品牌文字使用 `text-brand-strong`，不得用 `text-brand` 渲染小号正文。
- 状态不得只靠颜色表达，必须带文字标签或图标语义（`16-patterns-states.md` §5）。
- 危险按钮 hover 填充使用 `danger-strong` + 反色文字，不得使用 `danger` 浅红配白字（< 4.5:1）。
- 安全提示等状态徽章使用强 token 组合，例如 `.pl-status-badge--semantic-pending` → `bg-info-soft text-info-strong`。

## 焦点与浮层颜色/可见性规则（OQ-01 / SC-05）

- `:focus-visible` 必须清晰可见：统一使用 2px `primary` 焦点环 + 2px offset（或 inset ring），不得被容器 `overflow` 裁切；不得仅靠颜色细微变化表达。
- 键盘焦点环颜色必须 ≥ 3:1（`primary` 对白色 16.78:1）。
- 不在 `:focus-visible` 上写 `outline: none` 而不提供替代 ring/outline。
- 浮层（`ModalDialog` / `SideDrawer` / `ConfirmDialog`：Radix Dialog 基座）打开后焦点进入浮层；`Esc` 可关闭（提交中除外，通过 `closeDisabled` / `pending` / `confirming` 阻止）；关闭后焦点归还触发入口。操作细则见 `10-components-button.md` §4 与 `15-components-overlay.md` §4。

## 数据可视化颜色通则（`TD-187-01` 升格史与替代去向）

> **迁移记录（2027-01-01，REQ-0400 B1）**：v1.2 曾按委托人批准将临时决策 `TD-187-01` 的「数据可视化双系列与信号样式」升格为本节。该升格史保留在 [99-governance.md](99-governance.md)「已升格临时决策」与 [README.md](README.md)，不再延期。按 [REQ-0400 Spec](../../../docs/specs/lucy-20270101-access-map-evidence-spec.md)「现行依据与拟替代范围」，自 B1 生效起本章职责收窄：
>
> - **业务状态移出**：访问关系图的证据等级、状态样式、降级与展示范围不再由本章规定，以 [REQ-0400 Spec](../../../docs/specs/lucy-20270101-access-map-evidence-spec.md) 为现行判据（`overflow` 仅作内部枚举；`danger` 实线仅在调用时确证下出现，`warning` 虚线中线对应未确认差异）。
> - **通则迁出**：定量与示意尺度分列、图例与图形一一对应、可访问替代、缺数与零分开，迁至 [22-patterns-data-visualization.md](22-patterns-data-visualization.md)。
> - **不增专用 token**：不新增四个专用 token；不强制 `series/grant` ／ `series/access` 双系列，颜色用途仍经「Token 对照表」既有语义 token 表达。
>
> **历史原判（v1.2 节要点，仅供参考，不再作为现行规范）**：`series/grant`（授权层）与 `series/access`（访问层）各含 `default` ／ `subtle` 两档，禁止裸 hex；闲置授权流带使用 `series/grant` 的 `default`（状态由文字承担，见 [`lucy-20261030-access-map-quiet-reading-spec.md`](../../../docs/specs/lucy-20261030-access-map-quiet-reading-spec.md) §5.3 与 [`lucy-20261105-access-map-idle-grant-copy-spec.md`](../../../docs/specs/lucy-20261105-access-map-idle-grant-copy-spec.md)）；需复核使用 `warning` + 虚线，确凿越权／`overflow` 使用 `danger` + 实线；状态须同时有文字或线型，不只靠颜色，图形对比度 ≥ 3:1。

本章现只保留适用于数据可视化的颜色基线（通则细则见 [22-patterns-data-visualization.md](22-patterns-data-visualization.md)）：

- **语义色与禁止裸色**：图表、流带、图例与状态标记只引用语义层 token 或语义 class，不在组件或 SVG 属性中写裸 hex／rgb／hsl（见上文「语义色分层」「使用约束」）。
- **危险色有依据**：`danger` 仅用于有确证依据的危险语义，不得仅凭「与当前状态存在差异」、缺数或推测使用；业务上何时构成危险由对应业务合同判定（访问关系图见 [REQ-0400 Spec](../../../docs/specs/lucy-20270101-access-map-evidence-spec.md)），颜色规范不替代证据判定。
- **非纯色识别**：状态与风险必须同时以文字、线型（实线／虚线／轮廓）或形状区分，不得只靠颜色（见 [16-patterns-states.md](16-patterns-states.md) §5）。
- **必要图形对比度 ≥ 3:1**：承载信息或状态的图形（状态线型、轮廓、状态点、焦点环等）对相邻表面 ≥ 3:1；正文与辅助文字仍按上文 ≥ 4.5:1；透明叠色须按 alpha 合成后复算。

## 使用约束

- 不在组件内写裸 hex/rgb/hsl 值；统一经 token 或语义 class 引用。
- 危险色仅用于危险语义，不得用于普通强调。
- 文本与背景对比度必须满足上表；状态色文字只使用 strong token。
- 焦点态不可仅靠颜色变化；需要 outline/ring 共同表达。
- 新增 token 必须先登记本章节与 `tokens.css`，再在页面使用（SC-01）。

## 验收与例外

- 对比度例外：**当前无豁免**。如需例外，必须在本文档登记场景、对照值与到期期限，并同步到 UAT 套件。
- 自动守护：`npm run lint:design-system`（裸 hex/rgb）与 `ux-foundation-tokens.test.tsx`（token 对比度与 class 规则）。

## 待补充（后续版本）

- 明确各语义色的 token 对照表（Design token -> CSS class -> 使用场景）中的组件级细目
- 明确深浅主题切换策略（若后续引入 dark mode）

## 样板参数（v2.0 评审稿）

仅用于 REQ-0214 设计评审，实施前沿用现行规则。

| 维度 | 样板建议 | 约束 |
|---|---|---|
| 背景与文字 | 页面 #FFFFFF，侧栏 #F8FAFC，表头 #F4F6F9，正文 #1C2738，辅助 #56677D | 背景、留白、线条选最少的有效分隔。次要文字仍须可读 |
| 动作与品牌 | 主操作 #19283E 配白字，链接 #2056A5，浅选中 #EDF4FF 配 #164F99 | 珊瑚色保留品牌识别。链接悬停加下划线，选中有形状或标记，不只换颜色 |
| 语义色 | 提醒 #88420C / #FFF6E8，失败 #A52323 / #FFF1F1，成功 #14643E / #EAF7EF | 文字和图标共同说明。真实警告不能为了视觉简化而隐去，不将普通链接染成红色 |

先映射现有 token。文字至少 4.5:1，识别控件所需边界及焦点至少 3:1。弱分隔线仅装饰，最终状态逐对验证。
