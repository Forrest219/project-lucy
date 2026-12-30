# Lucy 产品蓝图与定位总纲（Product Blueprint & Positioning）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 产品蓝图与定位总纲（原：Lucy 产品愿景） |
| 文档类型 / 版本 | L0 顶层总纲（Product Blueprint & Positioning Master Spec） / v2.0 |
| 撰写日期 | 2026-06-18；v1.3–v1.8（2026-09-29 至 2026-12-13）演进确立「Agent 一等公民 × 企业 Data for AI」战略主线；v1.9（2026-12-30）对齐企业内部系统 AI 化「只读双通道」与 Lucy × Moz 双引擎分工；v2.0（2026-12-30）升格为 L0 顶层总纲：新增 `PROD-01`–`PROD-08` 产品铁律编号、将 §2 重构为跨版本稳定的产品能力全景蓝图并映射到 7 份 L1 同级架构总纲、§3 对齐五角色可扩展运行时拓扑 |
| 撰写人 | Claude / Gemini |
| 委托人 | zhangxingchen |
| 关联需求 | [REQ-0368](../backlog/entries/REQ-0368-product-blueprint-positioning-master.md) · [REQ-0334](../backlog/entries/REQ-0334-core-standards.md) |
| 框架入口 | [产品架构框架与 roadmap 对齐](../roadmap/lucy-20261212-product-architecture-framework.md)（L0 顶层总纲，统领 7 份 L1 同级架构总纲） |
| 适用范围 | Lucy 全产品定位、能力全景蓝图、明确不做边界、战略带宽裁决与下游 7 份 L1 总纲 / 需求拆解 / Spec 评审的顶层基线 |
| 输出位置 | `docs/governance/vision.md`（路径与 §1／§5／§6 章节编号保持兼容） |

---

## 1. 产品定位

Lucy 是**模型无关的企业 Data-for-AI 就绪与语义契约层 × 受治理 Agent 数据运行时**（`Enterprise Data-for-AI Readiness & Context Compiler + Governed Agent Data Runtime`）。

全系统围绕 **「企业 Data for AI」** 唯一主线构建，并将 **Agent 作为一等公民**（涵盖数据消费侧与数据治理侧双面一等公民）：

- **面向消费侧与自主工作流 Agent（受治理、高信噪比的数据供给底座）**：把混杂、易漂移的企业原始库修剪并编译为高信息密度、可核对、可自愈的受治理上下文与数据接口；既通过标准中性 MCP 服务交互式推理，也通过共享同一策略运行时的无状态 Semantic Data API 服务代码沙箱与自动化业务工作流，无缝融入 Claude Code、Codex、Cursor、Hermes 或企业自研 Agent 编排栈。
- **面向企业数据治理与人机协同（Agent 提案、人类签字的可信资产体系）**：把分散在数据库、BI、文档和人工经验里的业务口径与权限边界，编译为可执行、可授权、可审计、可回归的 Git/YAML 外部资产（Context-as-Code）；通过控制面无头原语让治理协作 Agent 承担万表探查、噪声修剪与口径/评测草稿生成，将 WebUI 收敛为**人类监督、Diff 审批与态势感知平面（Human-in-the-Loop Governance Plane）**，并在高可信底座之上可选扩展固化语义端点与 Agent Live Report 交付应用。

Lucy 解决的核心问题不是“再做一个传统 BI”或“再造一个独立封闭的 Data Agent”，而是打通企业 `Data for AI` 落地的三道生死关：

1. **供得净、查得准、跑得稳**：在把数据暴露给 AI 前先完成净表修剪与结构/形态防漂移校验；在 Agent 查询时强制执行表级 ACL、行级 Row Policy、口径绑定、表级与指标级歧义消歧、大表必选过滤列护栏（`query_guard`）、单连接并发舱壁与问询/成本预算窗口；
2. **双面原生、低损耗、可自愈**：消费侧通过运行时指导动态注入、可核对块（`answer_verifiability`）、空结果下一步指导（`next_step`）、中文失败自愈指引及「MCP 管推理 + 无状态 Data API 管沙箱批量取数」双模契约，最大化 Agent 单次成交率与 Token 效率；治理侧通过受控配置通道解开万表人工维护瓶颈；
3. **模型无关、可沉淀、飞轮自进化**：让企业口径、权限与认证查询记忆（`CertifiedQueryContract`）独立于模型权重与 Agent 框架之外持续复利演进，随真实 Agent 问询 Trace 自动暴露盲区、回归评测、反哺语义，不再上线即返工。

长期目标是成为企业推进 `Data for AI` 时的**标准数据就绪与语义契约底座**，以及各类企业 Agent 访问与消费业务数据的**默认受治理只读运行时**。

### 企业内部系统 AI 化的「只读双通道」承接与 Lucy × Moz 双引擎分工（2026-12-30 确立）

面对企业多内部系统（ERP/EBS、CRM、SRM、报销、资金、HR、OA 等）的全面 AI 化改造，Lucy 严守只读数据面边界，覆盖企业 **85%–90% 的只读数据与状态核验场景**，并与上游数据加工引擎 **Moz** 形成「入仓加工 × 语义治理」双引擎协同：

| 业务通道 | 典型场景 | 承接分工 | 核心边界 |
|---|---|---|---|
| **通道 A：分析型与跨系统取数（70%+）** | 跨系统经营分析、驾驶舱、对账、周期盘点 | **Moz**（声明式 API/业务库入仓、跨源建模与 DWD 静态脱敏）→ **Lucy**（语义契约、ACL/Row Policy、高密度 MCP + 无状态 REST 语义 API `REQ-0198`） | 解决裸 API 直连压垮业务库与口径漂移；由 Moz 承接跨源整合与静态脱敏，Lucy 承接唯一语义口径与动态行权 |
| **通道 B：高实时只读单据与状态核验（15%–20%）** | 单笔订单/凭证状态、实时库存、经营台最新日序列与暂估核验 | **Lucy `REQ-0207`**（上游只读 API 直连：固定操作 `data_api_run` + 受限语义查询 `data_query_run`） | 拒绝裸 API 透传与工具数随 URL 爆炸；权限裁剪先于模型可见，服务端凭据严格隔离 |
| **通道 C：业务写操作与流程审批（10%–15%）** | 报销审批、OA 流程推进、单据提交与写回 | **明确不做执行器**；Lucy 仅作为上游**只读筛单与事实核验底座**，写操作控制面（HITL/熔断/事务补偿）交由企业编排平台或外部 Action 网关 | 严守 100% 只读红线，不把 Lucy 改造成通用写操作执行网关或 Per-User 下游 Token Vault |

### 定位对照：为什么既不是“薄连接器”，也不做“重型独立 Data Agent”

| 维度 | 纯数据连接器 | Lucy（企业 Data-for-AI 就绪 × 受治理 Agent 运行时） | 独立重型 Data Agent（明确不做） |
|---|---|---|---|
| 核心职责 | 透传查询、返回原始结果 | 数据去噪修剪与防漂移、编译企业语义契约、强约束执行、双模数据供给与自进化飞轮 | 端到端聊天界面、意图规划与封闭应用交付 |
| 控制循环归属 | 外部 Agent | 外部 Agent（BYO Agent；消费面与控制面均提供领域中性的确定性无头原语） | 内置封闭 Agent Runtime |
| 准确率与可信度 | 裸 Schema + 脏宽表噪声，极易选错表 / 算错口径 | AI 数据就绪修剪 + 四类 Context Pack + 口径绑定 / 指标消歧 + 质量评测回归 + 语义记忆 | 依赖内部黑盒提示词调优，换模型即失效 |
| 生产安全性与身份 | 依赖外部 Agent 自觉 | 只读隔离、一等 Agent 身份与预算配额、表级 ACL / 行级 Row Policy、大表护栏、并发舱壁与全链路留痕 | 依赖自身封闭权限体系，难以跨宿主统一治理 |
| 护城河与壁垒 | 低（易被数仓或模型平台官方 MCP 替代） | 高（独立于模型的企业语义契约 + 生产级信任边界 + Agent 消费与治数双闭环飞轮） | 中高（但与通用大模型及 Agent 底座正面竞争） |

### 四大核心能力支柱

1. **AI Data Readiness & Context Compiler（面向 AI 的数据就绪度工程与上下文编译器）**：拒绝把未清洗的原始物理库裸露给 AI。先完成受控样本探查、字段非空率/基数画像、百列宽表噪声字段修剪、物理新鲜度合同与结构/粒度漂移检测；再将企业数据资产编译为四类可版本化、可迁移的 Context Pack 与独立指标清单（`/metrics`），底层保持 Git/YAML 友好，上层支持批量校验、发布门禁与整批回滚。
2. **Governed Agent Data Runtime（一等 Agent 身份与确定性受控执行面）**：所有 Agent 数据访问统一经由数据面网关（MCP Proxy 与同源受治理 Data API）入站，严禁绕过治理直连数据库或调用原始 SQL / `sl_query`；面向**委托型 Agent、自主常驻工作流 Agent、治理协作 Agent** 建立分类身份、作用域、单连接并发舱壁、短期熔断退避与周期问询/成本预算控制；在执行前零上游拦截越权、偏离绑定口径、未消歧义与缺失必选过滤列的大表扫描，并支持不重启容器的执行层热重载。
3. **Dual-Plane Agent Ergonomics（消费与治理双面 Agent 交互工程）**：
   - **数据消费双模契约（Data Plane）**：采用与客户品牌解耦的领域中性协议契约。交互式推理与语义发现走**高信息密度 MCP**（运行时 `initialize` 指令动态注入、按角色动态裁剪工具与字段、强制 `answer_verifiability` 可核对块、空结果结构化 `next_step`、中文失败解释与恢复指引、接入 Skill 破冰）；代码沙箱分析与自动化工作流批量取数走**共享同一 Policy Runtime 的无状态只读 Semantic Data API（`/api/v1/data/*`）与受控分页契约**，避免大结果集撑爆 Agent Context Window。
   - **人机协同治数契约（Control Plane）**：控制面优先向治理协作 Agent 开放受控只读探查与配置提案通道（Ops / Config MCP，`preview → diff → human approve → commit`），让 Agent 代办建草稿、推断关联基数、修补口径与沉淀同义词；WebUI 聚焦于人类治理方的可视化监督、影响面预览、Diff 签字审批与应急逃生放行。
4. **Trace, Eval & Memory Flywheel（全链路留痕、质量评测与语义记忆飞轮）**：全链路采集问询原文、追问关系、完整 IO、实际 SQL、交付终态与企业 Agent 数据消费计量，支持只读平台审计自省连接与自动化 Canary 质量评测（含多模型「单次正确答案成本」核算）；将验证通过的高置信问答沉淀为 `CertifiedQueryContract` 语义记忆，并在此底座上向固化语义端点与 Agent Live Report 托管交付平滑延伸。

Lucy 的 context compiler 最小交付单元由「数据就绪契约 + 四类 Context Pack」组成：

| Context Pack | 内容 | 目的 |
|---|---|---|
| Semantic Pack | 经修剪的净表 schema、字段画像、grain、measures、dimensions、segments、带基数与防扇出标注的 joins、freshness 与 query_guard | 让 Agent 在高信噪比上下文中理解“有什么干净数据、怎么算、怎么安全关联” |
| Knowledge Pack | 业务 Wiki、业务口径、业务 Skill 规程、同义词与消歧偏好、owner/caveat、使用禁区 | 让 Agent 理解“业务语境是什么、同名指标如何区分、哪里容易踩坑” |
| Query Pack | 独立指标清单（`/metrics`）、经认证的 `CertifiedQueryContract` 语义记忆、可复用查询范式、固化端点与报告绑定的逻辑查询契约 | 让 Agent 直接命中已签字的可复用查询路径，降低推理轮次与 Token 成本 |
| Quality Pack | 评测用例（eval cases）、选表与安全回归、问询 Trace 与消费计量账本、结构漂移告警、失败与纠错回流草稿 | 让回答准确率、单次正确答案成本、安全边界与修正经验可量化回归 |

---

## 1.1 平台双层数据飞轮

围绕 `Data for AI` 主线，平台飞轮不再依赖“必须先做成人类看板才能闭环”，而是由**内层高频自进化的 Agent 主飞轮**与**外层面向业务持续交付的扩展飞轮**共同构成：

### 1. 主飞轮：Agent 数据就绪与准确率飞轮（Core Data-for-AI Flywheel，`v0.42–v0.45` 主干闭环）

每一次外部 Agent 的真实问询、报错、消歧与沙箱取数，都是喂养企业语义层进化的直接燃料：

```text
数据就绪与契约资产（净表修剪 / 语义 / 指标清单 / Wiki & Skill / ACL & Row Policy）
        │
        ▼
  消费侧 Agent 经受治理运行时查数（高密度 MCP 交互 + 无状态 Semantic Data API 批量消费）
        │
        ▼
  全链路问询 Trace 与消费计量留痕（捕获失败分类 · 口径歧义 · 空结果 · 表结构/形态漂移）
        │
        ▼
  治理协作 Agent（CoModel + Ops/Config MCP）自动起草口径/Join/同义词 Diff 与脱敏评测用例
        │
        ▼
  治理方在 WebUI 审阅影响面与 Diff 签字发布 → Canary 质量评测回归 & 沉淀 Certified Query 语义记忆
```

主飞轮成立的四个支点：

- **真实留痕无盲区**：完整捕获真实宿主与纯 MCP 的问询原文、追问、工具调用链路、失败归因与消费成本，不丢失失败现场；
- **人机分工不堵车**：把最耗时的探表、列修剪、Join 基数推断、错题转评测用例交给治理协作 Agent 提草稿，人类治理方只做高价值的口径裁决与审批放行；
- **评测门禁可量化**：语义或 Skill 变更及每日定时巡检自动触发质量评测，用客观选表正确率与单次正确答案成本看住底线；
- **认证记忆可复利**：签字确认的高频问法沉淀为受角色与版本摘要保护的 `CertifiedQueryContract`，让同一歧义只问一次、同类问题越查越准越省 Token。

### 2. 扩展飞轮：固化端点与 Agent Live Report 交付飞轮（Extended Delivery Flywheel，`v0.50+` 放大层）

当主飞轮将 `CertifiedQueryContract` 锤炼成熟后，企业可将一次性会话价值进一步固化为两类持续交付形态，把更广泛的业务消费信号反哺回主飞轮：

1. **面向系统与常驻工作流 Agent 的固化语义端点（Named Semantic Endpoints）**：将高频认证查询发布为受治理的参数化只读 API，供下游自动化业务流零 LLM 幻觉、低延迟调用。
2. **面向人类业务消费方的 Agent Live Report 托管平面**：把 Agent 生成的报告与看板托管在 Lucy 同一信任域内，经共享 Policy Runtime 自动 / 定时刷新。该扩展平面严格遵守四项安全充要条件：**同源托管**（防口径与凭据漂移）、**受控刷新**（内部 Worker principal 映射报表专用 SA 进入同一 Policy Runtime，不伪装外部 MCP 客户端、不直连数据库）、**人读 Agent 写**（不做传统拖拽 BI 建模）、**分发可立即撤回 & 消费回流**（授权摘要变化立即停止返回历史快照，刷新失败与口径争议回流 Quality Pack）。

---

## 1.2 差异化主张：模型之外的 Data-for-AI 契约层

§1 说明 Lucy「是什么」；本节说明 Lucy「凭什么不可替代」。本节是**定位层**边界，能力层的明确不做清单见 §5。

### 主张

**净表、口径、权限、语境与认证查询记忆是模型之外的企业资产。模型换代、Agent 换壳，它们不变且持续增值。**

企业 AI 的技术栈正在快速演进——从昂贵的闭源前沿大模型切向高性价比开源权重模型或垂直微调模型，宿主工具也在 Claude Code、Codex、Cursor 与自研多 Agent 编排器之间不断轮换。决定企业 AI 成败的不是模型本身，而是**企业能否向 AI 持续供给干净、唯一可信、带权限护栏的结构化数据上下文**。Lucy 把「这家企业的数据就绪状态与业务逻辑」沉淀为**可执行、可授权、可审计、可回归的外部契约资产**，而不是绑死在某一代模型权重或某一个封闭 Agent 应用里的隐式提示词。

三条推论：

1. **模型与宿主不是锁定点，而是受益方。** 换模型、换 Agent 宿主或接入新自动化工作流，企业的语义资产原地复用；借助高确定性语义契约，企业可以用高性价比模型拿到媲美顶级前沿模型的数据准确率，无需在数据层重复绑定一套 LLM 路由计费。
2. **价值单位是「数据供给是否唯一可信且高信噪比」，不是「聊天回答是否流畅」。** 未经修剪的脏宽表和说不清口径来源与授权范围的数据答案，对企业 Agent 是毒药和负债，而不是资产。
3. **对客户的核心承诺是「Agent 放进生产敢用、用得起、上线后不返工」**，不是演示环境里脆弱的单次 Text-to-SQL 炫技。

### 自建 / 外购判据

判据只有一条：**这件事是否唯一到「这家企业面向 AI 的语义与信任结构」**。唯一到该企业的自建；多家公司普遍需要的复用成熟上游或外部生态。

| 判定 | Lucy 承担 |
|---|---|
| **自建**（唯一到企业 Data-for-AI 契约，不可外购） | AI 数据修剪与结构漂移契约、指标与业务口径定义、口径 ↔ 权限 ↔ 语境的绑定、一等 Agent 身份/预算/零上游拦截护栏、双面 Agent 交互契约（MCP + Semantic Data API + Config/Ops MCP）、现场 Trace 沉淀的评测用例与 `CertifiedQueryContract` 语义记忆 |
| **外购 / 依赖现成**（多家公司通用） | 底层语义查询执行引擎（KTX 等上游能力，严守依赖边界不私改上游源码仓库）、通用大模型推理与 Agent 宿主编排、通用企业文档存储（Confluence / Notion 等）、通用向量/嵌入底座 |
| **边界线** | 文档存储与底层 SQL 方言引擎属通用层；但「净表暴露 ↔ 业务口径 ↔ 细粒度权限 ↔ Agent 可自愈反馈」的绑定与运行时裁决属核心差异 → **复用执行与存储，自建契约、护栏与飞轮** |

因此 Lucy 的自建重心始终聚焦于**面向 AI 的数据就绪、确定性绑定与闭环可验证**，绝不滑向自研大模型推理或传统重型 BI。

### 差异化边界（定位层）

- **坚持 BYO Agent 与一等机器契约，不做封闭重型 Data Agent。** 通用推理与任务编排由模型生态演进；Lucy 为所有 Agent 提供一等公民级的数据消费与辅助治数原语。
- **超越薄连接器，拒绝裸库直连透传。** 纯连接器把脏宽表噪声、口径歧义与慢查询风险原样甩给 LLM，无法在生产环境存活。
- **不做通用文档搬运知识库。** 无绑定的散落文档是商品；只有与物理表、指标口径、权限策略和评测回归绑定的上下文才构成 `Data for AI` 资产。
- **不把「快」做成「薄语义」，也不用繁重手工后台绑架治理方。** 口径裁决必须严，但探查起草靠治理 Agent 提速，上线后靠评测与漂移门禁保证不返工。

### 衡量口径

北极星不是「通用基准集上的单次回答流畅度」，而是企业 `Data for AI` 供给质量与 Agent 生产运行效能的可核对指标：

| 口径 | 含义 |
|---|---|
| 口径对齐周期 | 从业务/Agent 现场提问暴露盲区，到经 Agent 辅助起草、治理方签字定稿口径与评测用例的时长 |
| 首次可信回答时间 | 从新数据源接入、净表修剪到外部 Agent 首次给出与业务签字口径完全一致答案的时长 |
| 数据就绪与语义覆盖 | 已完成噪声修剪与口径化建模的核心表/指标占比（衔接 WebUI `/overview` 与指标清单健康巡检口径） |
| 口径用例通过率与单次正确答案成本 | 以业务口径锚定的质量评测通过率（含选表正确率与零误报拦截率），以及达成单个正确答案所消耗的端到端 Token/查询成本（`Cost per Correct Answer`） |
| Agent 单次成交率与自愈率 | 零人工介入下的合法问询一次成交比例、零上游护栏拦截准确率，以及触发结构化错误/消歧指引后 Agent 自主修正恢复的成功率 |
| 客户侧业务结果指标 | 以客户生产环境中真实 Agent 工作流的采纳率与业务结果为主指标；外部公开基准仅作辅助参照 |

### 外部参照

1. **The a16z Show 第 1159 期《How Enterprise AI Really Gets Deployed》**（Decagon 联合创始人访谈）：唯一到自家业务结构的数据契约、评测与护栏基建必须自建，通用能力外购，落点是把最合适的模型安全、低成本推上生产。
2. **《AtScale for AI: Technical Overview》与 Anthropic 数据团队实证**：纯靠手工维护静态提示词/Skill 文件在数据模型演进 1 个月后准确率会因漂移大幅衰减；唯有通过「净表修剪 → 辅助建模（CoModel）→ 评测门禁（Canary）→ 认证语义记忆（Certified Query）」形成受治理语义层，才能支撑企业自由切换高性价比模型而不丢准确率。

---

## 1.3 产品级不变量（`PROD-01`–`PROD-08`）

以下八条为 L0 顶层产品铁律，统领下游 7 份 L1 同级架构总纲与所有版本范围单；任何下层总纲、路线图或功能 Spec 不得隐式突破，确需调整须经委托人裁定并同步更新本文与 [架构冲突裁定台账](arch-decisions.md)：

| 规则 | 主题 | 核心不变量 | 主要承接 L1 总纲 |
|---|---|---|---|
| **PROD-01** | Data-for-AI 唯一主线与模型无关 | Lucy 是企业语义契约编译器与受治理只读数据运行时；净表、口径、权限、语境与认证查询记忆必须作为外部可迁移资产独立于模型权重与 Agent 宿主存在，绝不内置封闭大模型推理或重型独立 Data Agent | 语义与数据就绪总纲 · MCP 能力总纲 |
| **PROD-02** | 双面 Agent 一等公民与人机分离 | 消费面与治理面均以 Agent 为一等公民；治理面坚持 `Propose`（Agent 提案）与 `Activate`（人类校验审批）权责分离，WebUI 收敛为人类监督、Diff 审批与态势感知平面 | MCP 能力总纲 · 治理面合同 · UI/UX 总纲 |
| **PROD-03** | 100% 只读数据面与只读双通道 | 严守对业务数据源 100% 只读红线；聚焦通道 A（语义查数 + REST 语义 API）与通道 B（上游只读 API 直连），明确不做通道 C 业务写操作控制面与 Per-User 下游 Token Vault | 权限总纲 · 语义与数据就绪总纲 · MCP 能力总纲 |
| **PROD-04** | Lucy × Moz 双引擎正交分工 | 跨系统入仓、跨源加工建模与 DWD 静态脱敏归上游 Moz；语义契约、动态行权/表权、高密度消费供给与质量飞轮归 Lucy；双方通过只读 SPI 与暂存提交契约松耦合协作，关闭增值模块时 Lucy 主路径零退化 | 语义与数据就绪总纲 · 运行时拓扑总纲 |
| **PROD-05** | 唯一治理内核与单一权限域 | 无论 MCP、无状态 Semantic Data API、上游只读 API、加工空间还是托管看板，一律复用同一套 Role / 表级 ACL / 行级 Row Policy 与共享 Policy Runtime，严禁旁路直连数据库或另造第二套平行权限域 | 权限总纲 · 运行时拓扑总纲 |
| **PROD-06** | 品牌展示与协议契约正交解耦 | 外部可见品牌面由可配置品牌层单一事实源驱动；面向 Agent 与程序的协议契约（工具名、URI、错误码、YAML Schema）保持领域中性，严禁内部立项代号扩散 | MCP 能力总纲 · UI/UX 总纲 |
| **PROD-07** | 单组织私有化与单机起步底线 | 聚焦企业单组织私有化部署（Docker / K8s），不做公有云多租户 SaaS；支持向多节点按角色横向扩展，但不得抬高中小企业单机起步底线（`2C / 4Gi`、零外部重型中间件依赖） | 运行时拓扑总纲 · 治理面合同 |
| **PROD-08** | 战略带宽三顺位裁决 | 容量冲突时严格按「① 生产稳定/安全底线 + Agent 查准与集成主干 → ② 服务主干的治理面与 UI/UX → ③ 底座成熟后的扩展交付面（Live Report 等）」顺序裁决，不以表面改版挤占核心契约带宽 | 全部 L1 总纲 · 版本范围单 |

---

## 2. 产品能力全景蓝图与 L1 总纲映射

本节定义 Lucy 跨版本稳定的**七大核心能力域全景蓝图**及各自对应的 L1 架构总纲所有权。**各版本当前实际交付状态与验收结论不在此处维护第二份流水账**，一律以 [发版台账](../releases/README.md)、各 Spec 头部、[数据库支持矩阵](database-support-matrix.md) 及 [测试台 INDEX](../qa/uat/INDEX.md) 为唯一事实源：

| 产品能力域 | 核心职责与代表能力 | 归属 L1 同级总纲 | 关键载体 / 下层事实源 |
|---|---|---|---|
| **1. 语义资产、上下文编译与数据就绪** | 净表探查与修剪（`REQ-0199`）、四类 Context Pack、Manifest/Overlay 分层、独立指标清单（`/metrics`）、口径绑定、歧义消歧、物理新鲜度、大表 `query_guard`、原生明细直查、多引擎方言与上游只读 API 数据源（`REQ-0207`）、`CertifiedQueryContract` 语义记忆 | [语义资产、上下文编译与数据就绪总纲](../design/design-2026-12-30-semantic-context-data-readiness-architecture-spec.md) | [`ktx-and-semantic-layer.md`](ktx-and-semantic-layer.md) · [`database-support-matrix.md`](database-support-matrix.md) |
| **2. 能力契约与双模消费协议** | 领域中性 MCP 工具注册表、协议原语、按角色动态裁剪、运行时 `initialize` 指导注入、可核对块与中文自愈指引、接入 Skill；后续扩围承接无状态 Semantic Data API（`REQ-0198`）与通道 B 固定操作（`REQ-0207`） | [MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) | `webui/config/data-qa-instructions.md` · `webui/docs/09-lucy-r1-mcp-tool-contract.md` |
| **3. 身份、权限与跨通道安全** | 委托/自主/治理三类 Agent 身份、Role-first 权限、表级 ACL、行级 Row Policy（含自定义 SQL 条件）、职责分授、有限委托、轻量 OIDC 入站映射（`REQ-0363`）、Log-Only 观测（`REQ-0364`）与撤权即时屏障 | [权限与授权体系总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) | [`docs/access-control/README.md`](../access-control/README.md) · `webui/docs/07-mcp-auth-proxy-spec.md` |
| **4. 控制面治理与人机协同提交** | Agent／角色／令牌读写模型、治理协作 Agent `preview → diff → human approve → commit` 通道、发布工作台门禁与整批回滚、准入配额与反乘法资源约束 | [治理面统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) | 控制面各专项 Spec 与 `webui/docs/03-api-spec.md` |
| **5. UI/UX 体验与多表面架构** | 管理台（28 入口 7 分组）、公开文档站（`/help`）、公开接入页（`/start`）、未来加工空间/托管看板（`REQ-0304`）与 Live Report 的多表面分层、四画像体验底线、IA 独立审批、术语与翻译防御、前台浏览器+计时验收 | [UI/UX 体验与界面架构总纲](../design/design-2026-12-30-ui-ux-experience-architecture-spec.md) | [`webui/docs/design-system/README.md`](../../webui/docs/design-system/README.md) · [`06-navigation-ia.md`](../../webui/docs/06-navigation-ia.md) · [`00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) · [`user-personas.md`](user-personas.md) |
| **6. 审计留痕、可观测与质量飞轮** | 问询原文/追问/完整 IO 留痕、审计追踪与大窗口时间预算、企业 Agent 消费计量、平台运维可观测与 Watchdog、OTel Span 导出（`REQ-0365`）、Canary 质量评测（单次正确答案成本）与 Trace→Eval→语义记忆闭环 | [审计留痕、可观测与质量飞轮总纲](../design/design-2026-12-30-observability-audit-flywheel-architecture-spec.md) | [`design-eval-monitoring.md`](../design/design-eval-monitoring.md) · 审计/评测专项 Spec |
| **7. 可扩展运行时拓扑与进程角色** | 五类标准进程角色（`gateway`/`control`/`query`/`worker`/`workspace`）、单机 `2C/4Gi`（T1）到多节点集群（T2/T3）演进、`StateStore`/`ArtifactStore` 抽象、不可变产物分发、跨节点撤权屏障与数据库租约调度 | [可扩展运行时拓扑与进程角色架构总纲](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) | [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) · [ADJ-015–018](arch-decisions.md) |

---

## 3. 系统架构

> **与 L1 运行时拓扑总纲的对齐（v2.0）**：下图展示逻辑分层与数据/控制/飞轮流向；物理进程角色拆分（`gateway` / `control` / `query` / `worker` / `workspace`）、单机到集群（T1–T3）演进及双层存储抽象的权威定义见 [可扩展运行时拓扑与进程角色架构总纲](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md)（`TOPO-01`–`TOPO-08`）。

```mermaid
flowchart TB
  subgraph ControlPlane["控制面：人机协同治数（Agent 提案 × 人类监督审批）"]
    GovAgent["治理协作 Agent<br/>CoModel / 探查修剪 / 口径与评测起草"] -->|"Ops & Config MCP<br/>只读画像 · preview · diff"| GovGate["受控配置门禁<br/>校验 · 影响面分析 · 发布审批"]
    Admin["治理方 / 管理员<br/>WebUI 监督 · Diff 审批 · 策略与逃生放行"] --> GovGate
  end

  GovGate --> Core["Lucy Core Services<br/>净表契约 / 语义资产 / 指标清单 / Wiki & Skill<br/>一等 Agent 身份与配额 / 质量评测 / Certified Query 记忆"]

  subgraph DataPlane["数据面：一等 Agent 双模消费（共享确定性护栏）"]
    ConsumerAgent["消费型 Agent / 宿主<br/>Claude Code / Codex / Cursor / 企业自研 Agent"] -->|"模式 A：高密度 MCP + Bearer Token<br/>语义发现 · 消歧 · 交互推理"| Gateway["Governance Gateway<br/>MCP Proxy & Data API 入站<br/>身份归因 · 预算/限流 · 连接并发舱壁 · 全链路留痕"]
    WorkflowAgent["代码沙箱 / 自主工作流 Agent<br/>Python 分析沙箱 / 定时巡检与自动化流"] -->|"模式 B：无状态 Semantic Data API<br/>受控分页 / 批量净数据消费"| Gateway
  end

  Gateway --> Policy["共享 Policy Runtime<br/>表级 ACL · 行级 Row Policy · 口径绑定<br/>歧义门闩 · 大表 query_guard · 授权摘要"]
  Policy --> KTX["KTX 语义查询执行层<br/>Semantic Query Path"]
  KTX --> DB[("企业数据源<br/>MySQL / PostgreSQL / ClickHouse / DuckDB / SQL Server / …<br/>只读数据库凭据")]

  Gateway --> Audit[("Trace · Audit · Consumption Ledger<br/>问询原文 / 完整 IO / 消费计量 / 漂移信号")]
  Policy --> Audit
  Audit -->|"失败归因 · 口径盲区 · 高频问法回流"| Flywheel["Canary 质量评测 & CoModel 飞轮引擎"]
  Flywheel --> Core
  Flywheel -.->|"脱敏错题与统计画像"| GovAgent

  subgraph ExtendedDelivery["扩展交付面（v0.50+ 可选放大层：固化端点 & Live Report）"]
    Scheduler["定时 / 事件刷新调度"] --> Worker["Report Worker<br/>内部 principal + 报表专用 SA（不持 MCP Token）"]
    Worker -->|"复用同一 Policy Runtime 与 CertifiedQueryContract"| Policy
    Worker --> Snapshot[("受授权摘要保护的 Snapshot Store")]
    Viewer["业务查看方（独立 Report Viewer 登录）"] --> Serving["Report Serving Plane<br/>当前授权摘要再验证 · 即时撤回"]
    Serving --> Snapshot
    Worker --> Audit
    Serving --> Audit
  end
```

### 架构核心拓扑与边界说明

1. **双面一等公民，唯一治理内核**：
   - **数据面权威顺序**始终是 **外部 Agent / 工作流 → Governance Gateway（MCP Proxy / Semantic Data API）→ 共享 Policy Runtime → KTX 语义查询执行层 → 只读数据源**。严禁把 KTX 暴露为网关上游入口，严禁任何消费侧或治理侧 Agent 直连业务数据库。
   - **控制面人机协同**：治理协作 Agent 通过受控 Ops / Config MCP 读取字段统计画像、审计高频错题与表结构快照，生成语义 Overlay、指标绑定、Join 关系或评测用例的 **Diff 提案**；生产态语义与权限的正式激活必须经过校验门禁与人类治理方确认（`Propose` 与 `Activate` 权责物理分离）。
2. **数据面双模消费契约（MCP 语义交互 + Semantic Data API 批量取数）**：
   - **MCP 通道**面向 LLM 上下文窗口优化，提供按角色裁剪的语义目录、指标检索、运行时动态规则注入、意图消歧与自愈引导；
   - **无状态 Semantic Data API（`/api/v1/data/*`）** 面向代码沙箱（Python/Node）与企业自动化工作流，100% 共享同一套 Policy Runtime、`forced_filters` 行策略与授权屏障，同时配置独立限流/并发池保护交互式 MCP 主路径，解决大结果集不进 LLM Context Window 的机器消费诉求。
3. **品牌与功能协议正交解耦**：
   - 外部可见品牌元素（产品名、Logo、控制台抬头、邮件与客户端默认标识）由可配置品牌层单一事实源驱动；
   - 面向 Agent 与程序的协议契约（MCP 工具名、Resource URI、HTTP 头、错误信封、内置权限与自省标识）坚持**领域中性、品牌无关**，不随品牌外观改名，不新增项目内部代号耦合。
4. **数据源与审计存储层**：
   - 数据源支持等级以 [`docs/governance/database-support-matrix.md`](database-support-matrix.md) 为唯一真源，一律强制只读数据库凭据与沙箱边界。
   - 审计与问询留痕采用 SQLite 热库（供即时追踪、消费计量与只读平台自省连接查询）+ 对象存储冷归档（保留 180 天–365 天合规义务记录），清理机制严格保护义务账本不被辅助 trace 容量回收误删。
5. **扩展交付平面（`v0.50+` Agent Live Report）**：
   - 构建在 `CertifiedQueryContract` 与共享 Policy Runtime 之上，而非另起一套旁路 BI 查询链。Report Worker 使用内部 principal 映射报表专用 SA 刷新快照；Report Viewer 使用独立会话登录只读已通过当前有效授权摘要核验的 Snapshot Set，不直连数据库，也不复用控制面管理员会话。完整设计基线见 [`docs/design/design-agent-live-report.md`](../design/design-agent-live-report.md)。

产品架构的配套可视化图见：

- [`docs/user-guide/lucy-architecture-diagram.html`](../user-guide/lucy-architecture-diagram.html)
- [`docs/user-guide/lucy-docs-flows.html`](../user-guide/lucy-docs-flows.html)

WebUI `/help?section=product-architecture-diagrams` 同步入口。

---

## 4. 关键设计决策

| 决策 | 内容 | 原因 |
|---|---|---|
| 一等 Agent 身份分类与受控配额 | 运行时区分**委托型 Agent**（代表具体员工提问）、**自主常驻 Agent**（工作流/定时巡检服务主体）与**治理协作 Agent**（只读探查与草稿提案）；首期凭据由管理员受控签发并绑定显式 Role、允许连接/表范围、并发舱壁及周期问询/成本预算窗口 | 企业规模化用 Agent 时，不同形态 Agent 的爆炸半径、审计归因与预算边界完全不同；既防止初期身份系统过度复杂，又为多 Agent 生产治理立住硬边界 |
| 控制面「Agent 提案」与「人类激活」分离 | 治理协作 Agent 可通过 Ops / Config MCP 执行受限样本探查并提交语义/口径/评测 Diff 草稿，但不得绕过校验门禁静默改写生产生效配置或放大自身权限 | 解开万表人工建模瓶颈的同时，确保企业核心业务口径与数据权限的最终签字权始终可审计、可追责、可一键回滚 |
| 双模数据消费契约 | 交互式推理走高信息密度 MCP；代码沙箱分析与业务工作流批量取数走共享同一 Policy Runtime 的无状态只读 Semantic Data API 与受控分页契约 | 单一会话式 MCP 无法兼顾“极省 LLM Token”与“沙箱拉取数万行净数据做统计建模/自动化流转”两类一等 Agent 场景 |
| 品牌与协议契约解耦 | 功能协议面（MCP 工具名、URI、错误码、YAML 契约）严格保持领域中性并冻结内部立项代号扩散；品牌展示面由 `branding.yaml` 独立驱动 | 保证面向 Agent 的工具契约长期稳定、专业可迁移，同时满足私有化客户品牌定制诉求 |
| Agent 绝不直连业务数据库 | 所有消费侧查询、控制面样本探查与扩展报告刷新必须经过治理裁决、只读守卫、护栏检查与审计留痕 | 保证权限边界、大表保护与问询计量 100% 闭合，杜绝暗道绕过 |
| 护栏拒绝必给自愈或逃生出口 | 任何因口径歧义、大表过滤护栏或语法/方言差异触发的拦截，必须向纯 MCP 与宿主 Agent 返回结构化原因、下一步恢复指引或合法钉选确认路径 | 贯彻「主路径可用性优先」第一性原理：安全护栏是为了帮合法 Agent 查对数，而不是把主路径堵成死胡同 |
| 质量评测「变更触发 + 定时巡检」双驱动 | 语义层、指标或 Skill 发布变更时自动触发受影响域评测；同时保留每日定时巡检与漂移探针兜底 | 变更触发提供即时回归反馈；定时巡检及时捕获上游物理表静默改结构或数据粒度漂移导致的隐性退化 |
| Audit 热冷分层与全链路留痕 | 问询原文、完整 IO、SQL 与消费计量写入 SQLite 热库供即时追踪与平台自省，历史数据归档至 S3 兼容对象存储并遵守保留期义务 | 兼顾单机免运维即时诊断性能、长周期合规审计与飞轮错题回流需求 |
| 多引擎实机 `verified` 认证纪律 | 新数据源必须具备隔离 Docker 实机可复跑证据、只读沙箱守卫、元数据发现与受治理问数全链路闭环方可升格 `verified`（如 StarRocks 未完成实机认证前维持 gated） | 杜绝用协议表面兼容或合成 mock 冒充生产级多引擎支持承诺 |
| 扩展交付面（Live Report）安全不变式 | `v0.50+` Live Report 坚持同源托管、人读 Agent 写、Report Viewer 独立登录（禁匿名链接与管理员会话混用）、Worker 内部 principal 绑定报表专用 SA（禁存对话 MCP Token）、服从现行 ACL 与 Row Policy、授权摘要变化立即停止历史快照分发 | 将看板定位为受治理运行时之上的扩展交付应用，决不因托管快照而撕开权限绕过或口径漂移缺口 |

---

## 5. 明确不做

> **可选扩展的适用范围（2026-12-27）**　[REQ-0304](../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md#decisions) 的 [ADJ-006–014](arch-decisions.md) 只适用于加工空间与看板托管设计。允许同一角色明确获准复制的不同来源副本，在隔离空间内用受限查询关联。源端提取与定时刷新仍经 Lucy 统一策略，保留单次语义查询单来源、禁止实时联邦及展示层跨源计算的边界。Agent 创作，平台托管声明式成果。该裁定不代表实现、版本承诺或开发授权。

以下能力明确不纳入 Lucy 当前及近期产品承诺范围，以防偏离 `Data for AI` 主线：

- **独立重型 Data Agent / 自建封闭 Chat UI**：不内置大模型推理，不与通用大模型厂商及 Agent 宿主生态竞争端到端对话界面与通用任务编排。
- **独立 CLI 二进制入口与无治理裸文件句柄倾倒**：不另起一套与 MCP / HTTP 并行的客户端 CLI 查询协议，也不向 Agent 暴露绕过权限摘要与审计的宿主机裸落盘文件句柄；代码沙箱与工作流的批量受治理取数统一由**无状态只读 Semantic Data API（`/api/v1/data/*`）与受控分页契约**承载。
- **跨源联邦 Join / 展示层跨源公式合并**：不支持跨不同数据连接的联邦 SQL 查询或计算合并，所有单次语义查询在单数据源内执行。
- **列级自动脱敏承诺**：当前不实现字段级动态 masking，也不把字段裁剪之外的未定义行为宣称为已脱敏（外部透出可核对 SQL 前须严格剥离行策略敏感字面量）；涉及跨系统敏感字段持久化脱敏的场景，由上游加工引擎（如 Moz DWD 层脱敏宏）在入仓阶段完成。
- **为扩展应用另造第二套权限域**：无论是 Semantic Data API 还是 `v0.50+` Live Report，一律复用核心 Role、表级 ACL 与行级 Row Policy，不维护平行割裂的第二套权限规则。
- **重型 IAM 联邦与 Per-User 下游 Token Vault**：不做面向下游个人归因系统的 Per-User OAuth Token Vault 代理与复杂多租户 IAM 联邦；面向中大型组织实名归因与防影子 MCP 的**轻量企业 OIDC 入站登录与组角色映射**（配合 `REQ-0311` 用户自助签发个人 MCP Token）作为独立需求（`REQ-0363`）按需排期，不阻塞单机核心运行。
- **SaaS 多租户公有云托管**：仅聚焦企业单组织私有化部署（Docker / Kubernetes），不做跨组织共享实例的多租户 SaaS。
- **传统拖拽式自助 BI / 第二个 Tableau**：不提供面向人工分析师的拖拽式图表构建器与探索式 BI 画布；WebUI 只服务于 `Data for AI` 治理、监督审批与可观测性，远期 Live Report 也严守“Agent 生成、受控刷新、人只读消费”。
- **业务数据源 DML 写操作**：对所接入的企业业务数据库严格保持 100% 只读边界，不支持任何业务库写入或变更操作。

---

## 6. 分阶段演进路线、带宽裁决原则与未决问题

### 战略带宽裁决原则（Agent-First & Data-for-AI 优先铁律）

当版本列车出现研发容量超载或排期冲突时，统一按以下优先级裁决取舍：

1. **第一顺位（不可压缩主干）**：生产稳定性与安全隔离底线（控制面/数据面解耦、大表与并发护栏、零串数权限边界）+ **直接决定 Agent 一次查准率、自愈率与集成体验的 `Data for AI` 核心契约**（数据修剪与防漂移、协议去代号标准化、全链路问询 Trace、质量评测飞轮、语义记忆与指标消歧、无状态 Semantic Data API、控制面协同治数通道）。
2. **第二顺位（服从并服务于主干）**：人类 WebUI 管理后台的交互与视觉演进。WebUI 改版必须服务于**降低人工填表负担、强化 Diff 审批可读性与问题诊断效率**，不得为固化繁重人工配置入口而挤占第一顺位 Agent 核心契约的研发与验收带宽。
3. **第三顺位（底座成熟后的放大层）**：Agent Live Report 托管平面等下游人类消费应用，必须在 `0.45` 准确率主飞轮与 `CertifiedQueryContract` 闭环落稳后再进入工程实施（`v0.50+`），避免把未闭环的易错查询提前推上固定看板。

### 分阶段演进路线（对齐版本列车）

- **v0.42（当前主线｜生产止血 × 指标清单底座 × Agent 接入破冰）**：落地大表 `query_guard` 与按连接并发舱壁隔离、多引擎方言兼容与分区明细路由修复、语义发布受控逃生、SQLite / ClickHouse / DuckDB / SQL Server 实机 `verified` 认证轨、轻量指标清单 `/metrics`（原生 Excel/CSV 校验导入 + 只读 MCP 指标发现 `metric_search` / `metric_get`）、协议冻名止血，以及客户端接入 Skill 真实宿主首次问数体验。
- **v0.43（下一列车｜全链路问询 Trace × 中文失败自愈 × Agent 消费计量底座）**：打通真实宿主与纯 MCP 的问询原文及追问采集、完整 IO 留痕与访问日志问询追踪视图；上线纯 MCP 中文失败解释与恢复指引；落地企业 Agent 数据消费计量采集底座与全链路可配置品牌外观 v2。
- **v0.45–0.46（准确率飞轮 × 双模语义 API × 上游只读 API 验证）**：坚守准确率飞轮主干不被通用网关需求挤占。`0.45` 收口评测骨架（`REQ-030-025`）与 UX 基座/壳层（按 [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) 分批验收）；`0.46` 落地净表探查与修剪（`REQ-0199`）、自动 Join 推断（`REQ-0116`）、用户自助门户（`REQ-0311`），并将**[受治理语义 API Phase 1（`REQ-0198`）](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 由弹性目标提升为高优必选**（承接通道 A REST 语义消费与通道 C 只读筛单），同步完成 `REQ-0207` 独立验证与修复。
- **v0.47–0.48（通道 B 正式落地 × Lucy × Moz 正向闭环 × 企业治理微特性）**：以 `REQ-0207`（上游只读 API 直连）为核心候选落地通道 B；优先评估前移 **Lucy × Moz 正向通道 A 闭环**（`REQ-0249` I2 成品暂存入驻 + `REQ-0250` I3 新鲜度/血缘透传优先于逆向 Handoff `REQ-0248`）；按波次评估轻量企业 OIDC 入站身份映射（`REQ-0363`）、策略 Log-Only 观测模式（`REQ-0364`）、OTel Span 审计导出（`REQ-0365`）与逻辑分域标签（`REQ-0366`）。
- **v0.50+（长期扩展｜固化语义端点 × 指标深层飞轮 × Live Report 托管交付）**：补齐指标评测自动回流与 OSI 标准导出、权限绑定的缓存加速与固化语义端点（Named Semantic Endpoints，`REQ-0198` Phase 2），并上线 Agent Live Report 托管与受控刷新平面，完成从「企业 Data-for-AI 标准运行时」向「全场景 Agent 数据交付生态」的扩展放大。

### 未决问题

- **画像与评审治理联动**：[`docs/governance/user-personas.md`](user-personas.md) 当前仅定义 P1–P4 四类人类画像；后续是否增补「Agent 契约体验判据（上下文信噪比、Token 损耗、单次自愈率）」作为新功能 Spec 评审的机器侧显式检查项（需委托人单独批准升版）。
- **容量复核**：后续调整须说明对准确率、运行隔离和 Agent 集成的影响，并在需求与范围单回链批准依据。2026-12-28 已裁定的分期见上节。
- **外部引擎与交付合规项**：是否追加真实外部 PostgreSQL 客户环境验收；StarRocks live certification 启动窗口（通过前维持 gated）；Release metadata 首版是否强制包含 SBOM；以及 `v0.50+` Live Report 载体细节（以 [`docs/design/design-agent-live-report.md`](../design/design-agent-live-report.md) v1.5 为准）。
