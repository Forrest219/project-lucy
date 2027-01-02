# Lucy WebUI Design System

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI Design System |
| 文档类型 | Spec |
| 版本 | v1.4（现行）· v2.0（视觉探索稿） |
| 撰写日期 | 2026-08-04（v1.4：2027-01-01；v2.0 评审稿：2027-01-02） |
| 撰写人 | Codex |
| 委托人 | zhangxingchen |
| 基于材料 | `docs/ui-ux-feedback/README.md`、`webui/src/app/app.css`、按钮一致性修复需求、REQ-0214 B1 设计总纲评审稿 |
| 适用范围 | Lucy WebUI 设计规范总入口与章节导航 |
| 输出位置 | `webui/docs/design-system/README.md` |
| 当前状态 | v2.0 评审稿，未经终审；v1.4 继续有效；未实装 |

本目录沉淀 Lucy WebUI 的长期设计规范，分为 Foundations、Components、Patterns 和 Governance 四层。

## 当前版本状态（v2.0 评审稿）

2027-01-03 评审澄清：按第 99 章，v0.46.5 只计划兼容增量。v2.0 是探索稿名称，不构成主版本升级或 token 迁移。下列候选验收只约束工作流、信息层级、状态、可达性和指定夹具的几何目标。现行 01–03、11 的 token、H1 16/24、表头及正文 12/16 继续约束实现。章末色样、字号、阴影和密度仅供比较，严禁按图取裸值。若拟变更须先修订对应规范与测试，再获独立批准。

- **来源与状态**：本版对应 REQ-0214 的 3/4 旅程体验与 4/4 视觉精修，候选版本 v0.46.5；2027-01-02 委托人批准按 B1 修订，仍待 S2/S3，未经终审。
- **存量现状**：v1.4 为现行有效规范；REQ-0123 原语与既有门禁、1/4 与 2/4 验收、REQ-030-045 的 UXR-01～15 已有裁决继续有效，未决项仍待裁决。沿用 7 组 28 个主导航入口，冻结分组、菜单和分页 Tab 的名称、顺序及数量；保留既有视觉语言，尤其品牌标识、桌面侧栏、对象术语及风险语义。
- **目标**：先解决错误判断与任务中断，再优化阅读顺序与视觉密度。用户进入任一管理页面，应能看清正在处理的对象、当前状态、下一步和返回路径。
- **边界**：无导航 IA、运行代码、API、权限、数据口径、MCP、KTX、发布或写入行为变更；不新增 token，不另造标准或门禁；不宣称实装。B1 中的样板数值仅用于评审，未改产品 token。
- **本轮修订**：`00-principles.md` 补入任务优先与可用性；`20-patterns-page-layout.md` 补入信息去重、紧凑统计、筛选与返回、Agent 三态验收。样板参数及验收见 01–03、10–12、16、30 章末。公开页与图表继续执行 21/22。参见[审计与三态对比](../../../docs/reviews/2027-01-02-req0214-ux0465/README.md)。
- **设计预判（未实装验证）**：P1 问数方预期持平，纯 MCP 不增加界面依赖；P2 治理方、P3 运维方、P4 管理层预期改善，分别验证筛选/修改/返回、故障影响与定位、时间窗/数据缺失/真实零。引入额外展开的代价由异常摘要常显、键盘可达和关闭还焦补偿。

## 全局适用范围

- 本目录是 Lucy WebUI **所有可见面**的唯一全局设计基线，不按 `0.45` 的 28 个主导航入口收窄。
- 管理台与共享原语执行 `00`–`20`；数据可视化（图表、关系图、流带图、仪表与指标可视化）另执行 `22-patterns-data-visualization.md`；公开文档站 `/help` 执行 `21-patterns-docs-site.md`，并共同消费 token、对比度与可访问性规则；`/start` 公开接入首页执行 `99-governance.md` 的独立落地页例外。
- `docs/roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md` 记录 v0.45 基座与 v0.46.5 候选余量的分波计划，`docs/specs/lucy-20261114-webui-uiux-remediation-spec.md` 是存量整改台账；两者都引用本目录，不替代全局设计标准。

## 目录

- `00-principles.md`：设计原则与验收基线（v1.2：v2.0 评审稿同步，新增任务优先与可用性）
- `01-foundations-color.md`：颜色语义、对比度与状态色 strong token（v1.3，`REQ-0214`；按 `REQ-0400` B1 收窄：移出业务状态与强制双系列，不新增四个专用 token；`TD-187-01` 升格史保留，见下节）
- `02-foundations-grid-spacing.md`：网格、间距与断点
- `03-foundations-typography.md`：字体层级、12px 最小字号与例外登记（v1.1，`REQ-0214`）
- `10-components-button.md`：按钮组件规范（v1.5：选中分离、Header 预算、`pl-icon-btn`、24×24 点击区、焦点与浮层合同）
- `11-components-data-grid.md`：数据网格规范（字体、对齐、列宽、密度、测试契约）
- `12-components-metric-card.md`：列表页 KPI Metric Card（Connections 基准、必有 ⓘ；见 Spec 103）
- `13-components-toast.md`：Toast 落点与语义（默认 `bottom-right`，避让 PageHeader；见 Spec 120）
- `14-components-filter-input.md`：筛选栏文本输入框（`value` 源、URL 跟随、清除动作 `reset`、INV-1–INV-3）
- `15-components-overlay.md`：浮层规范（Drawer / Dialog 选型、统一 Radix 基座与类名族、可达性；存量迁移目标见 §2）
- `20-patterns-page-layout.md`：页面布局模式骨架（列表页/概览页/配置页；含 AsyncRegion、发布工作台三栏、侧栏账户菜单；v1.3：v2.0 评审稿同步，含信息去重、紧凑统计、筛选与返回、Agent 三态验收）
- `21-patterns-docs-site.md`：公开文档站 `/help` 的布局、字阶、目录、表格、代码块、搜索、响应式与验收（v1.1，`REQ-0326`／`UX-HELP`；MiniMax Docs 对标）
- `22-patterns-data-visualization.md`：数据可视化通则（定量与示意尺度分列、图例与图形一一对应、可访问替代、缺数与零分开；v1.0，`REQ-0400` B1 承接 `TD-187-01`）
- `16-patterns-states.md`：空状态、加载态、错误态
- `25-new-page-blueprint.md`：新建／改版页蓝图（三类骨架、路由同步清单、提示词规范；`REQ-0123`）
- `30-pr-compliance-template.md`：PR 的 Design System Compliance 模板
- `99-governance.md`：规范变更流程与执行要求

## TD-187-01 升格史与替代去向

- 2027-01-01：临时决策 `TD-187-01` 经委托人批准升格至 `01-foundations-color.md`（v1.2）；升格史保留于 [`99-governance.md`](99-governance.md)「已升格临时决策」，不再延期。
- 2027-01-01（`REQ-0400` B1）：按 [REQ-0400 Spec](../../../docs/specs/lucy-20270101-access-map-evidence-spec.md)「现行依据与拟替代范围」，颜色章节移出访问关系图业务状态与强制双系列（不新增四个专用 token）；数据可视化通则迁至 [`22-patterns-data-visualization.md`](22-patterns-data-visualization.md)；访问优先、证据等级、降级与展示范围由 REQ-0400 合同承接。历史升格记录与原判定保留。

## 评审稿章节归属

| 内容 | 承接章节 | 本轮状态 |
|---|---|---|
| 任务原则 | `00` / `20` / `25` | `00`、`20` 已同步；`25` 保持现有骨架 |
| 信息去重、紧凑统计、筛选与返回、Agent 三态验收 | `20`（细则引 `11`/`12`/`14`/`15`/`16`） | `11`、`12`、`16`、`20` 已补评审条款，`14`、`15` 沿用 |
| 颜色、间距、字阶、圆角阴影、列与密度 | `01`–`03`、`11`/`12`/`14` | 参数见 01–03、11 章末，未改产品 token |
| 按钮与状态 | `10` / `13` / `15` / `16` | 10、16 补充评审条款，13、15 沿用 |
| 公开页与图表 | `21` / `22` | 沿用现行规则 |
| 验收与放行 | `30` / `99` | 30 补充核验项，20 §16 补充样板合同，99 沿用 |

## 使用方式

- 开发前：先定位需求涉及的规范章节（如按钮、颜色、网格）。
- 开发中：禁止在组件里绕开规范直接硬编码视觉值。
- 提交前：在 PR/交付说明中增加“Design System Compliance”小节，说明本次遵循了哪些章节。
- 规范缺失：在 [治理规范](99-governance.md) 登记临时决策，到期前复核其适用范围、实际使用和后续处置。
- 既有门禁不变：`npm --prefix webui run lint:design-system`、`npm run lint:terminology`、`npm run lint:ia-boundary`，以及 `30`/`99` 的验收流程；本评审稿不新增门禁。

## 评审与放行要求（v2.0 评审稿）

- 样板方向已获批准，v0.46.5 仍为候选。下一步独立终审 Spec、Plan 和 UAT，开发另授权；未终审前不得把评审稿数值当作已落地 token。
- 施工后执行设计门禁、真实浏览器双视口、各旅程成功/空/错误、长值、键盘、限制与合法路径双向验证；沿用 lean、2C/4Gi，补齐正常授权角色、有评测记录和跨页夹具。
- 前台与 API 分列，故障仅在相关页面补测；未完成的正常数据态、身份矩阵与纯 MCP 回归不得写成 PASS。
- REQ-030-045 的 UXR-01～15 仍以原台账裁决为准：关联浮层 01–03、评测表格 04、筛选 05、术语 06、空与加载 08–09、对比度 10；07 继续按历史误报处理。不得据本稿批量关闭既有反馈。

## Viewport Policy（桌面基线）

- 基线设备：`MacBook 13"` 为最低可读保障，`MacBook 14"` 为主设计靶点。
- 默认策略：管理台页面为桌面优先，不要求移动端重排；`/help` 文档站按 `21-patterns-docs-site.md` 做 docs-site 响应式重排，不受本节锁定约束。
- 约束策略：当窗口宽度低于“桌面最小可读宽度”时，管理台页面应锁定桌面布局最小宽度，并通过横向滚动承载，不得继续压缩核心内容区。
- 细则定义：阈值与容器规则见 `02-foundations-grid-spacing.md`；页面级行为见 `20-patterns-page-layout.md`。
