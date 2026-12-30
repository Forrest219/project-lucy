# UI/UX 体验与界面架构总纲（提案草稿）

| 元数据 | 内容 |
| :--- | :--- |
| 文档名称 | UI/UX 体验与界面架构总纲（UI/UX Experience & Surface Architecture） |
| 文档类型 / 版本 | Architecture & Experience Specification（全平台第五份 L1 同级总纲） / v0.1-draft |
| 日期 | 2026-12-30 |
| 关联需求 | [REQ-0369](../backlog/entries/REQ-0369-ui-ux-experience-architecture-master.md)（架构总纲统筹，无独立功能 Spec） |
| 状态 | **v0.1-draft（初稿落盘）**；待跨域交叉核对、ADJ 差集登记与 S2 独立终审；不构成运行代码开发或导航变更授权 |
| 授权边界 | 2026-12-30 委托人批准全局总纲版图并分批补全。本文定义跨表面的产品级体验不变量与界面架构边界；不改运行页面、不批准任何导航 IA 变更、不覆盖 `webui/docs/design-system/` 已确权组件细则 |
| 框架入口 | [产品架构框架与 roadmap 对齐](../roadmap/lucy-20261212-product-architecture-framework.md)（第五份 L1 同级总纲，承接 [L0 产品蓝图与定位总纲](../governance/vision.md) `PROD-02` / `PROD-06` / `PROD-08`） |
| 下层唯一细则正文 | [Design System](../../webui/docs/design-system/README.md) · [导航 IA](../../webui/docs/06-navigation-ia.md) · [产品术语标准](../../webui/docs/00-product-terminology-standard.md) · [四用户画像](../governance/user-personas.md) |
| 关联版本路线 | [0.45 UX/UI 统一路线图](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) · [存量 UXR 整改 Spec](../specs/lucy-20261114-webui-uiux-remediation-spec.md) · [发版前 UX 检查 Spec](../specs/lucy-20261030-webui-release-ux-review-spec.md) |

---

## 1. 背景、定位与所有权边界

### 1.1 为什么必须升格为 L1 同级总纲

Lucy 早期将 UI 规范放在子模块目录 `webui/docs/design-system/` 中，服务于“单一管理后台”的组件一致性。随着产品演进，Lucy 已同时演化出**管理台（28 入口 7 分组）、公开文档站（`/help`）、公开接入页（`/start`）、未来加工空间与托管看板（`REQ-0304` / Live Report）以及纯 MCP 无头体验**五类表面。

若继续缺少 L1 级 UI/UX 总纲，会产生三类结构性滞后：
1. **多表面靠打补丁**：每新增一类非管理台表面，只能在 `99-governance.md` 挂“临时例外”，缺乏正式的表面分层契约；
2. **体验要素割裂**：视觉组件、导航 IA、术语防御、四画像、版本精修计划分属 6 处文档，缺少统一的跨域体验不变量编号；
3. **与后端/安全总纲断层**：权限拒绝怎么给逃生、异步任务和热重载如何反馈、托管看板如何避免滑向传统拖拽 BI，散落在各业务 Spec 里各自发明。

### 1.2 与上下游文档的所有权边界（`AR-01`）

| 文档 | 唯一负责的主题 | 明确不拥有 |
| :--- | :--- | :--- |
| **L0 产品蓝图与定位总纲** | 产品定位、WebUI 收敛为人类监督/审批平面的战略边界（`PROD-02`）、战略带宽顺位（`PROD-08`） | 表面架构分层、具体 UX 不变量 |
| **本总纲（L1）** | **五类产品表面分层、十条产品级 UX 不变量（`UX-01`–`UX-10`）、人机协同交互原则、与其余 L1 总纲的跨域界面契约** | 颜色/字号/按钮/表格/浮层 CSS 细则、具体 28 入口列表、具体版本排期 |
| **`webui/docs/design-system/`（下层细则）** | Foundations（颜色/网格/字体）、Components（按钮/表格/指标卡/Toast/筛选/浮层）、Patterns（页面骨架/文档站/状态态/新页蓝图）与 PR 合规模板 | 跨表面产品定位、后端权限/拓扑语义 |
| **`06-navigation-ia.md` / `00-product-terminology-standard.md` / `user-personas.md`** | 现行主导航事实表、全系统术语词表与翻译防御清单、P1–P4 四类人类画像定义 | 多表面架构与跨域界面契约 |

---

## 2. 五类产品表面分层（Surface Architecture）

Lucy 所有用户可见面与无头交互面统一归入以下五类表面，**新增页面或可见面立项前必须先声明所属表面类别**，不再默认硬套管理台骨架或随意在 `99-governance.md` 挂临时例外：

| 表面代号 | 表面类型 | 代表落点 | 目标受众 | 布局与视口策略 | 认证与权限边界 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`S-ADMIN`** | **企业治理管理台** | 7 分组 28 入口（`navigation.ts`） | P2 治理方、P3 运维方、P4 管理层 | 桌面优先（`MacBook 13"/14"` 基线），低宽锁定最小宽度并横向滚动，**不做移动窄屏重排**；严格执行 `PageHeader` + 侧栏 + 三类页骨架 | 管理员会话认证，受职责分授（`REQ-0251`）与 Role-first 治理权限约束 |
| **`S-DOCS`** | **公开文档子站** | `/help`（`REQ-0326`） | P1–P4 全画像、外部集成者 | 按 `21-patterns-docs-site.md` 执行文档站多栏响应式（1024/1240 断点），独立于管理台侧栏锁定 | 免登录只读公开访问，支持深链定位；严禁泄露实例敏感配置或内部凭据 |
| **`S-PUBLIC`** | **公开接入与落地页** | `/start`（`REQ-0320`）及未来同类公开引导页 | 首次接入的 P1 问数方、宿主集成者 | 允许采用独立版式节奏，不强套管理台侧栏与 `PageHeader`；**必须**复用共享语义 token、对比度、按钮与焦点规则 | 免登录只读；只输出占位配置与安全引导，不暴露真实 Token 或业务数据 |
| **`S-HOSTED`** | **托管业务消费与成果面** | 加工空间/声明式看板（`REQ-0304`）、远期 Live Report（`v0.50+`） | P1/P4 业务查看方、授权审阅者 | 聚焦**人读 Agent 写**的成果展示与只读消费；**明确不做传统拖拽式自助 BI 画布** | 独立 Viewer 会话登录，禁匿名公开链接与管理员会话混用；复用同一权限域与授权摘要即时撤回 |
| **`S-HEADLESS`** | **无头 Agent 消费与治数面** | 纯 MCP（Cursor/Claude/Codex）、Semantic Data API、Ops/Config MCP | 消费侧与治理侧 Agent（一等公民） | 无浏览器 UI；以结构化响应、`answer_verifiability`、`next_step`、中文自愈指引作为“机器界面” | Bearer Token / 个人 Token + Policy Runtime；**禁止强迫纯 MCP 主路径用户必须登录 WebUI 才能完成原任务** |

> **治理收口**：本总纲经 S2 终审生效后，`/start` 归入 `S-PUBLIC` 正式表面类别，不再作为 `99-governance.md` 中的临时“落地页例外”存在（仍保留其细则边界声明）。

---

## 3. 十条产品级 UI/UX 不变量（`UX-01`–`UX-10`）

| 规则 | 主题 | 核心要求 | 可核对出口 |
| :--- | :--- | :--- | :--- |
| **UX-01** | 单一事实源与先规范后代码 | 颜色、字号、间距、状态色、共享组件原语只来自 `webui/docs/design-system/`；禁止页面硬编码裸色值或另发明第二套组件类名族；新增模式先补规范或登记带到期日的临时决策（TD） | `npm --prefix webui run lint:design-system` · `ds-td-expiry` · PR Design System Compliance |
| **UX-02** | 多表面共性底线与差异隔离 | `S-ADMIN` / `S-DOCS` / `S-PUBLIC` / `S-HOSTED` 强制共享五项底线：**语义 Token、WCAG 对比度、≥12px 最小字号、键盘可达与焦点归还、术语与翻译防御**；仅布局骨架与响应式断点按表面类别隔离 | 各表面专项 Spec 验收与 `design-system` 章节引用 |
| **UX-03** | 主路径可用性与四画像补偿 | 承接 `DEVELOPMENT.md` 第一性原理与 `user-personas.md`（P1–P4）：任何新约束、空态、错误态或权限拒绝不得制造无逃生死路，必须给出**当前角色可执行的下一步动作**；任一画像判 `↓` 必须有显式补偿路径与验收编号 | Spec 四画像表 + 正反验收用例 |
| **UX-04** | 人机协同治数优先（反繁重填表） | 遵循 `PROD-02`：WebUI 管理台优先强化**影响面预览、Diff 对比、签字审批、异常诊断与应急逃生**；面对万表/高重复配置场景优先承接 Agent 提案流（`preview → diff → approve`），避免为低频复杂操作堆砌繁重手工表单 | 治理面与新功能 Spec 的产品取舍说明 |
| **UX-05** | 导航 IA 冻结与委托人独立确认 | 增删改一级分组、二级菜单项或进入 URL/主导结构的页内分页 Tab，**必须获委托人针对当次清单的独立明示确认**；终稿确权、开发授权与门禁绿灯均不代替人工确认 | `lint:ia-boundary` + `06-navigation-ia.md` + 独立确认记录 |
| **UX-06** | 术语统一、翻译防御与品牌解耦 | 全界面（含 API 用户可见错误文案、Toast、空态）严格遵守 `00-product-terminology-standard.md`；专业术语、表名、字段名、角色 ID 等机器标识 DOM 必须加 `translate="no"` 与 `notranslate`；品牌展示由 `branding.yaml` 单一事实源驱动，不泄露内部代号 | `lint:terminology` + 翻译防御组件断言 + Branding v2 检查 |
| **UX-07** | 全状态机诚实可见 | 所有异步区域与关键操作必须显式覆盖 **首访 / 加载 / 空 / 0 条结果 / 部分成功 / 权限拒绝 / 失败可重试 / 后台执行中或重载滞后** 状态；严禁静默吞错、用空白掩盖失败、或把“已提交草稿”伪装为“已运行生效” | `16-patterns-states.md` + 交互合同四段式 |
| **UX-08** | 规模体感与反主线程冻结 | 万表/大审计窗口场景下，页面严格消费服务端 O(页大小) 读模型投影、分页与时间窗预算，禁止前端全量拉取渲染或因慢接口拖死整页交互；慢加载须提供局部骨架/进度与安全取消或缩窗引导 | 前台浏览器实测首屏/主内容就绪计时 |
| **UX-09** | 视口与响应式显式边界 | `S-ADMIN` 严守桌面优先基线，默认不做移动窄屏重排与测试；`S-DOCS` 与 `S-PUBLIC` 按各自表面规范执行响应式断点验收，互不污染 | `02-foundations-grid-spacing.md` · `21-patterns-docs-site.md` |
| **UX-10** | 可见面真实浏览器与分列计时铁律 | 凡触及 WebUI 用户可见面的开发验证或测试台主张，**必须具备真实前台浏览器会话 + 端到端即时计时**（与同场景 API 耗时分列）；仅跑 API smoke / vitest 不得主张 WebUI PASS | Plan「浏览器验证」· UAT `runs/` · `DEVELOPMENT.md` 验证策略 |

---

## 4. 与其余 L1 总纲的跨域界面契约

| 对接 L1 总纲 | 上游信号 / 规则 | UI/UX 必须履行的界面呈现契约 |
| :--- | :--- | :--- |
| **MCP 能力体系总纲** | 工具目录、能力裁剪、只读/写分类、可核对块与自愈指引 | 管理台与 Playground 忠实投影工具注册表真实可见面，不自造平行工具名；纯 MCP 可达逃生不强转 WebUI |
| **权限与授权体系总纲** | Role / 表级 ACL / 行级 Row Policy / 职责分授 / 撤权即时屏障 | 无权操作显式区分“隐藏入口”与“只读禁用 + 原因说明”；策略变更提交页展示有效授权范围预览；`S-HOSTED` 遇授权摘要失效立即中止展示历史快照 |
| **治理面统一架构合同** | `committed` / `runtime ACK` / `lagging` 真实终态、反乘法读模型 | 写操作成功后明确区分“已持久落盘”“已运行时生效”与“重载追赶中（`lagging`）”，不得把仅落盘报成“已生效”；列表与详情页严格复用治理面读模型 |
| **可扩展运行时拓扑总纲** | `T1`/`T2`/`T3` 部署档位、`worker` 异步任务租约、`workspace` 可选启停 | 按当前部署档位诚实呈现能力状态；异步导出/评测/刷新任务以非阻塞任务态呈现进度与可追踪 ID；`workspace` 停用时核心管理台与问数视图优雅降级 |
| **语义与数据就绪总纲** | 四类 Context Pack、净表修剪状态、新鲜度、大表 `query_guard` 提示 | 在 `/overview`、连接页、表编辑与 `/metrics` 统一呈现数据就绪度、覆盖率、漂移告警与护栏状态，沿用同一指标口径 |
| **审计留痕与质量飞轮总纲** | 问询追踪时间线、消费计量、大窗口预算截断、Canary 评测记分卡 | 访问日志与评测页对大窗口截断、脱敏字段与失败分类给出显式披露和钻取路径，支撑“错题 → 评测草稿 → 口径修订”闭环 |

---

## 5. 演进治理与与现有专项的衔接

1. **存量承接不重开**：已收口的 `v0.45.0` 设计基座（1/4）与全局壳层（2/4）以及 `REQ-0326`（`/help`）、`REQ-0320`（`/start`）均维持现行 S5 结论，不因本总纲建账而退回重审。
2. **在途与后续对齐**：`v0.45.x` 旅程统一（3/4）与 28 入口逐页精修（4/4）、`REQ-0304` 加工空间与看板托管 UI、以及后续所有触及 WebUI 的 Spec，在头部「设计章节」与「架构对齐」中引用本总纲 `UX-01`–`UX-10` 及对应的 `webui/docs/design-system/` 细则章节。
3. **跨总纲冲突处置**：遵循 [产品架构框架 §5](../roadmap/lucy-20261212-product-architecture-framework.md)，冲突逐条登记至 [ADJ 台账](../governance/arch-decisions.md)，不按文件新旧覆盖已确权合同。

## Terminology Compliance

This master spec follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增产品面向用户的业务术语。`S-ADMIN` / `S-DOCS` / `S-PUBLIC` / `S-HOSTED` / `S-HEADLESS` 与 `UX-01`–`UX-10` 为仓库架构治理编号，不直接暴露为产品界面文案或配置字段。
