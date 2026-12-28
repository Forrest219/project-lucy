# Lucy WebUI 文档站设计规范（Patterns · /help）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI 文档站设计规范（Patterns · /help） |
| 文档类型 | Spec |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | `webui/docs/design-system/README.md`、`00-principles.md`、`02-foundations-grid-spacing.md`、`03-foundations-typography.md`；`docs/SYSTEM_HANDBOOK.md`；`webui/src/styles/features/help.css`、`webui/src/styles/base.css`；`docs/ui-ux-feedback/pages/help.md`（`UX-HELP-010`～`015`）；MiniMax Docs `https://platform.minimax.cn/docs/guides/models-intro` 视觉基线 |
| 适用范围 | `/help` 独立文档站：`HelpLayout`、`HelpCenter`、`HelpArticleView`、`HelpHomePortal`、`HelpToolsMatrix`、`MarkdownPreview` 的 help 作用域 |
| 输出位置 | `webui/docs/design-system/21-patterns-docs-site.md` |

## 1. 定位与边界

- 本目录是 Lucy WebUI **所有可见面**的全局设计基线，不按 `0.45` 的 28 个主导航入口收窄。
- 本章是 `/help` 文档站的正式专门章节，不是“例外”：颜色、状态、对比度、焦点、点击区与无裸色值约束仍服从 `01`、`03` 与 `99`。
- 管理台页面继续执行 `02-foundations-grid-spacing.md` 的桌面最小可读宽度锁定；`/help` 文档站不适用该锁定，按本章 §5 的 docs-site 断点重排。该 docs-site 例外不扩散到管理台。
- `/start` 公开接入首页继续按 `99-governance.md` 的独立落地页例外处理，不套用本章。
- 版本规划与存量整改台账（如 `docs/roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md`、`docs/specs/lucy-20261114-webui-uiux-remediation-spec.md`）只引用本目录，不替代全局设计标准。

## 2. 视觉方向

- 基线参考 MiniMax Docs（`platform.minimax.cn/docs/guides/models-intro`）的文档阅读节奏：白底、细灰线、高留白、轻卡片、低阴影、稳定的字号层级。
- 保留 Lucy 的语义 token 与品牌强调；不引入第二套调色板，不使用渐变、点阵或装饰性背景替代内容层级。
- 文档站不使用管理台的重卡片包裹：文章正文去外框，目录不画成悬浮卡片，主视觉由标题、留白和分隔线承担。
- 颜色只引用 `webui/src/styles/tokens.css` 的语义 token；无裸 hex／rgb／hsl。需要透明度时使用 token 派生的 `color-mix()`。
- 字体使用 `--font-sans`（Inter 优先、系统无衬线兜底）与 `--font-mono`；不依赖运行时下载字体。

## 3. 版式与字阶

本章字阶用于 `/help` 文档站，不改变 `03-foundations-typography.md` 的管理台字阶。

| 元素 | 规格 | 约束 |
|---|---|---|
| 门户视觉标题 | 36px / 1.2 / 600 / `-0.025em` | ≤640px 降为 30px |
| 文章视觉标题 | 36px / 1.2 / 600 / `-0.025em` | `h2.pl-help-article-title`；外层 `PageHeader` 保留唯一语义 H1（sr-only）、面包屑与搜索 |
| 分组 eyebrow | 13px / 600 | `text-brand-strong`，不使用 pill 底色 |
| 导语 | 17px / 1.7 / 400 | `text-fg-muted`；≤640px 降为 16px |
| 章节 H2 | 26px / 1.35 / 600 / `-0.02em` | 无下边线；节间由文章流 40px 间距承载 |
| 章节 H3 | 20px / 1.4 / 600 / `-0.015em` | 首元素顶距归零 |
| 章节 H4 | 17px / 1.45 / 600 | 首元素顶距归零 |
| 正文 / 列表 | 16px / 1.75 / 400 | `text-fg-body`；段落与块级元素间距 16px |
| 行内代码 | 0.875em / 500 | 细边框、`bg-bg-subtle`、等宽字体；不完全依赖背景色区分 |
| 代码块 | 13.5px / 1.7 | 深色终端 surface；头部语言标签与复制按钮 12px |
| 表格 | 14px / 1.55 | 仅横向分隔线；表头 600；无斑马纹；外框 12px 圆角 |
| 左侧目录 / 右侧本页目录 | 14px / 24px | 次行信息 13px；最小 UI 字号 12px |

节奏约束：

- 文章头到正文 32px，章节之间 40px；段落、列表、表格、代码块、结构图之间使用 16px 基线，不逐块随意跳变。
- 列表使用自定义圆点（6px，`fg-subtle`）或有序数字；嵌套列表缩进递增，单项行高与正文一致。
- 表格与代码块必须保留自身横向滚动；不得把页面整体撑出横向滚动条。
- SVG 结构图内部标注按图形文字处理，当前 11–11.5px 的现状在 `03-foundations-typography.md` 的 `TY-EX-06` 登记，不得用于正文或控件文案。

## 4. 布局与组件

### 4.1 文档站壳层

- 顶栏高 64px，粘性 `top: 0`，白底细灰边；品牌、主题导航、版本、返回系统概览保持单行。
- 内容容器最大宽度 1564px，左右内边距 32px，主体上下内边距 32px。
- 1440px 基准三栏：左侧文档目录 288px、中间正文 `minmax(0, 1fr)`、右侧本页目录 264px；列间距 32px。
- 文章正文最大宽度 760px；侧栏与右侧目录 `sticky top: 88px`，最大高度按视口余量约束，内部可滚动。
- 文档站不挂载管理台侧栏、账号菜单、命令面板或管理浮层。

### 4.2 门户

- 门户内容最大宽度 1080px，不套彩色渐变、点阵或重卡片；标题下直接给出主搜索框。
- 主搜索框高 48px、最大宽 660px；文章顶栏内联搜索 40px；输入框圆角 12px，聚焦使用 `accent` 环。
- 三张任务卡使用 12px 圆角、细边框、24px 内边距；卡片内部主链接 15px，辅助链接 13px；不使用重阴影。
- 高频任务使用上下分隔线而非实心色块；常见问题与完整目录按 24px 章节标题组织。

### 4.3 文章与阅读区

- 文章正文不套卡片外框；文章头部由“分组 eyebrow + 视觉标题 + 导语 + 操作区”组成，外层 `PageHeader` 只保留紧凑面包屑、搜索与唯一语义 H1。
- `Copy Markdown` 与 `.md` 操作高 36px、圆角 12px、13px 文案；与页面主任务不争抢主色。
- 左侧目录：分组间距 28px；分组标题 14px / 24px / 600；链接行高 36px、12px 圆角；当前项使用 7.5% 深色混合浅底与 600 字重，不使用左侧强调条。
- 右侧本页目录：14px / 24px，条目不使用左侧色条；当前项加深并使用中等字重；层级按 0 / 12 / 24px 缩进。
- 表格：外框 12px 圆角与细边，单元格 `12px 16px`，只保留横向分隔线；悬停行使用 3% 浅混合，不使用斑马纹。
- 代码块：深色终端 surface、12px 圆角；头部语言标签与复制按钮 12px，代码正文 13.5px / 1.7；复制成功反馈必须可见。
- 架构图：白底画布、无点阵背景，细边框 12px 圆角；图内 SVG 保留声明式节点与连接线，最大宽度 880px。
- 引用块：左侧 2px 强边框、无填充底色、15px / 1.7 斜体；分隔线只用于真正分节，不堆叠装饰线。

### 4.4 选择与搜索

- 3–6 个离散选项使用水平分段 Tabs（`role="tablist"` / `role="tab"`），不复用原生 `<select>` 外观。
- 分段容器使用 12px 圆角、细边框、`bg-bg-subtle`；选中项使用白底、细边与 600 字重；键盘支持左右方向键、Home、End。
- 搜索结果区分标题、分组徽标与纯文本摘要；空结果必须给出“清除关键词 / 常见问题速查 / 快速上手”可执行下一步。
- 技术术语、路径、代码、URL 与品牌隔离继续遵守 `webui/docs/00-product-terminology-standard.md` 与 `translate="no"` 防御。

## 5. 响应式

`/help` 文档站的响应式是本规范显式允许的 docs-site 行为，不属于管理台页面重排；管理台继续遵守 `02` 的桌面锁定。

以 CSS 视口宽度 w（px）计算，先按前三行确定唯一栏数。最末行仅叠加小屏细节。

| 视口 | 栏数 | 行为 |
|---|---|---|
| w > 1240 | 3 | 三栏：288 / `minmax(0, 1fr)` / 264，列距 32px |
| 1024 < w ≤ 1240 | 2 | 两栏：240 / `minmax(0, 1fr)`，列距 24px；隐藏右侧本页目录 |
| w ≤ 1024 | 1 | 文档站单列；顶栏变为静态多行；左侧目录转为可滚动卡片（最大高度 320px）；正文最大宽度放开 |
| ≤640px | 继承 | 门户与文章标题 30px；文章顶层 `PageHeader` 改为单列、搜索框满宽；上下篇卡片单列 |

硬约束：

- 任一断点下文档级 `scrollWidth` 不得大于 `clientWidth`。
- 表格、代码块、结构图只在自身容器内横向滚动。
- 不能通过隐藏正文、搜索或关键导航来伪造窄屏适配。

## 6. 可访问性与交互

- 每个路由保留唯一语义 H1；可交互元素使用 2px `primary` 焦点环，焦点不因粘性栏或目录滚动丢失。
- 导航与目录当前项使用 `aria-current`；分页 Tabs 使用 `aria-selected` 与可管理的 `tabIndex`。
- 链接、按钮、目录项和小型图标操作维持至少 24×24px 点击区；主要控件按 36–48px 节奏。
- 正文、辅助信息、链接与状态文字满足 `01-foundations-color.md` 的对比度下限；不使用仅限图形的 `fg-subtle` 承载正文。
- 搜索、复制、Tabs 切换和目录跳转必须有可见反馈；失败给出手动选择与重试路径。
- 主题、品牌与版本信息在校验失败时保留默认回退，不阻塞手册阅读。

## 7. 验收

- 视觉与交互：`npm --prefix webui run lint:design-system` 无新增违规；变更说明引用本章与 `30-pr-compliance-template.md`。
- 内容与工具面：`npm run lint:terminology`、`npm run lint:handbook-baseline`、`lint:handbook-anchors`、`lint:handbook-coverage`、`lint:handbook-tool-surface`。
- 浏览器：`/help`、`/help/:pageId`、`/help/tools` 在 1440×900、1024×768、640×900 下无文档级横向溢出、无控制台错误；实际验证搜索、Tabs 切换、目录滚动定位与复制反馈。
- 新增或修改 `webui/src/styles/features/help.css`、`webui/src/styles/base.css`、`HelpLayout.tsx`、`HelpCenter.tsx`、`MarkdownPreview.tsx` 的改版必须回到本章核对字阶、三栏、表格/代码块与响应式边界。

## 8. 变更记录

| 版本 | 变更 |
|---|---|
| v1.1 | 2026-12-28 委托人确认 REQ-0334 SC-10 边界。静态检查 1024、1025、1240、1241px 分别为单、双、双、三栏，不代替页面计时。 |
| v1.0 | 2026-12-28：首次将 `/help` 文档站纳入全局设计系统；对标 MiniMax Docs 明确三栏、字阶、表格、深色代码块、目录、搜索与 docs-site 响应式边界。 |
