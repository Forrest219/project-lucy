# 语义资产、上下文编译与数据就绪总纲（提案草稿）

| 元数据 | 内容 |
| :--- | :--- |
| 文档名称 | 语义资产、上下文编译与数据就绪总纲（Semantic Assets, Context Compiler & Data Readiness Architecture） |
| 文档类型 / 版本 | Architecture & Domain Specification（全平台第六份 L1 同级总纲） / v0.1-draft |
| 日期 | 2026-12-30 |
| 关联需求 | [REQ-0370](../backlog/entries/REQ-0370-semantic-context-data-readiness-master.md)（架构总纲统筹，无独立功能 Spec） |
| 状态 | **v0.1-draft（初稿落盘）**；待跨域交叉核对、ADJ 差集登记与 S2 独立终审；不构成运行代码开发授权 |
| 授权边界 | 2026-12-30 委托人批准全局总纲版图并分批补全。本文提炼全平台语义资产模型、上下文编译管线与查数准确度不变量；不覆盖既有专项 Spec 已确权字段/错误码合同，不授权任何运行代码改动 |
| 框架入口 | [产品架构框架与 roadmap 对齐](../roadmap/lucy-20261212-product-architecture-framework.md)（第六份 L1 同级总纲，承接 [L0 产品蓝图与定位总纲](../governance/vision.md) `PROD-01` / `PROD-03` / `PROD-04`） |
| 下层事实源 | [KTX 与语义层治理](../governance/ktx-and-semantic-layer.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · [AI 准确率飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) |
| 重点承接专项 | `REQ-0149`（Manifest 边界）· `REQ-0199`（数据修剪与画像）· `REQ-0207`（上游只读 API）· `REQ-0208`（大表护栏）· `REQ-0240–0242`（指标清单）· `REQ-0248–0250`（Moz 集成）· `REQ-0267`/`0299`/`0308`（原生明细直查） |

---

## 1. 定位与所有权边界

语义资产、上下文编译与数据就绪是 Lucy 作为 **Enterprise Data-for-AI Readiness & Context Compiler** 的第一支柱。此前相关规则散落在 20+ 篇独立 Spec 与治理笔记中，导致新源接入、明细直查、行权限裁剪与指标清单之间反复出现口径分叉。

| 归属主体 | 唯一负责的主题 | 明确不拥有 |
| :--- | :--- | :--- |
| **本总纲（L1）** | **四类 Context Pack 资产边界、Manifest/Overlay/指标清单分层、数据就绪与上下文编译管线、准确度与安全执行不变量（`SEM-01`–`SEM-10`）、多源只读与 KTX/Moz 边界** | MCP 工具命名与协议原语（归 MCP 总纲）、Role/ACL/行策略裁决语义（归权限总纲）、进程拆分与存储引擎选型（归运行时拓扑总纲） |
| **`database-support-matrix.md`** | 各数据库方言六级支持状态、已知协议差异与实机验证证据索引 | 跨源产品架构不变量 |
| **`ktx-and-semantic-layer.md`** | KTX 上游依赖边界、构建期补丁登记与本地目录操作约定 | 全平台语义资产与准确度合同 |
| **各专项 Spec** | 具体 YAML Schema 字段、错误码、SQL 改写细节、单测与 UAT 验收矩阵 | 跨专项全局不变量 |

---

## 2. 上下文编译模型：数据就绪契约 + 四类 Context Pack

Lucy 拒绝把未经清洗的物理表结构直接暴露给 LLM，而是通过确定性编译管线将企业数据资产组织为四个正交资产包：

```mermaid
flowchart LR
  Raw["只读数据源<br/>SQL 多引擎 / 视图 / 上游只读 API / Moz 成品"] --> Ready["1. 数据就绪层<br/>样本探查 · 字段画像 · 噪声修剪 · 漂移监测"]
  Ready --> Packs["2. 四类 Context Pack（Git/YAML 外部资产）<br/>Semantic · Knowledge · Query · Quality"]
  Packs --> Compile["3. 提交期编译门禁<br/>结构/口径/方言/越界校验 → 不可变 Semantic Bundle"]
  Compile --> Runtime["4. 受治理执行路由<br/>口径绑定 · 歧义消歧 · query_guard · 聚合/明细直查双轨"]
```

| 资产包 | 核心资产载体 | 权威职责 | 禁止混入 |
| :--- | :--- | :--- | :--- |
| **Semantic Pack** | `schema-manifest`（物理发现层）+ `semantic-layer` Overlay（业务语义层） | 净表白名单、字段画像、grain、dimensions/measures/segments、带基数与防扇出标注的 joins、freshness、大表 `query_guard` | 严禁在 Schema Manifest 中写入业务度量或口径定义（`REQ-0149`） |
| **Knowledge Pack** | 业务 Wiki、业务 Skill、同义词与消歧偏好、owner/caveat | 业务语境、同名指标区分、使用禁区与领域规程 | 严禁充当绕过 ACL/Row Policy 的隐式数据旁路 |
| **Query Pack** | 独立指标清单（`/metrics`）、`CertifiedQueryContract` 语义记忆、固化语义端点契约 | 可复用的已签字口径查询路径、低 Token 命中与参数化复用 | 严禁缓存脱离角色/策略摘要的跨权结果 |
| **Quality Pack** | Eval 评测用例、选表与安全回归集、漂移告警与错题回流草稿 | 量化守护准确率、单次正确答案成本与防退化（与可观测/飞轮总纲共治） | 严禁金标泄漏至在线提示词 |

---

## 3. 十条语义与数据就绪不变量（`SEM-01`–`SEM-10`）

| 规则 | 主题 | 核心要求 | 关联依据 |
| :--- | :--- | :--- | :--- |
| **SEM-01** | 数据就绪先行与双面暴露裁剪 | 不将脏宽表或未裁剪原始列直接暴露给 AI；通过字段非空率/基数快速画像与来源级字段暴露裁剪（配置面 + 运行面双面同步，禁半通），持续提升上下文信噪比 | `REQ-0199` · `REQ-030-012` |
| **SEM-02** | Manifest 与 Overlay 严格分层 | Schema Manifest 仅表达物理对象发现与技术元信息（表、视图、物理列、类型、分区）；业务度量、维度语义、计算口径、Join 业务解释与指标清单全部落在 Overlay 与 `/metrics`，发布门禁零容忍拦截越界写入 | `REQ-0149` · `REQ-0240` |
| **SEM-03** | 资产即代码与不可变编译产物 | 所有语义与知识资产保持 Git/YAML 可审阅、可 Diff、可整批回滚；控制面在提交期完成校验与编译，产出带单调 `generation` 的不可变 `Semantic/Policy Bundle` 供消费节点只读加载 | `PROD-01` · `TOPO-04` |
| **SEM-04** | 口径绑定与大表护栏零上游拦截 | 问题类型口径绑定偏离、指标绑定冲突、缺失大表 `query_guard` 必选过滤列或受保护源上用度量/派生列绕过谓词等错误，必须在进入业务数据库前于本地零上游拦截，并返回可执行修正或合法逃生指引 | `REQ-030-027` · `REQ-0208` |
| **SEM-05** | 表级与指标级歧义显式消歧 | 当用户问询命中多张候选表或同名异域指标时，禁止模型或引擎静默猜测；必须触发确定性歧义门闩，并在同一部署实况（含纯 MCP）提供可引用的钉选/确认逃生路径 | `REQ-030-024` · `DEVELOPMENT` 第一性原理 |
| **SEM-06** | 语义聚合与原生明细直查双轨边界 | 聚合分析统一走受治理语义查询路径；原生明细直查仅在满足表级 ACL、行级 Row Policy、未引用表达式列与重复行保真合同下放行，严禁成为绕过权限或执行任意裸 SQL 的暗道 | `REQ-0267` · `REQ-0299` · `REQ-0308` |
| **SEM-07** | 物理新鲜度与结构漂移诚实披露 | 物理新鲜度严格区分真实检查结果与 `not_checked`，禁止编造或缓存过期新鲜度结论；上游物理表结构、列名或粒度发生漂移时必须显式告警并映射受影响指标与评测用例 | `REQ-030-028` · `REQ-0250` |
| **SEM-08** | 多源只读边界与实机认证纪律 | 对接任何数据源一律坚持 100% 只读凭据（`PROD-03`）；SQL 方言（含视图/物化视图、外部 Catalog 分区表）仅在具备隔离 Docker 实机可复跑闭环证据后方可升格 `verified`；通道 B 上游只读 API 必须采用固定操作 + 服务端凭据隔离 + 权限先于模型可见裁剪，拒绝裸 URL 透传 | `database-support-matrix.md` · `REQ-0207` · `REQ-0293` |
| **SEM-09** | KTX 上游边界与 Lucy × Moz 双引擎正交 | 对 KTX 坚持“只引用不私改上游源码”，适配与护栏优先在 Lucy 代理/编译层收口；与 Moz 坚持“Moz 管入仓加工/跨源建模/DWD 静态脱敏 × Lucy 管语义契约/动态行权/消费供给”，通过只读 SPI 与暂存提交松耦合协同，模块关闭时零暴露零退化 | `ktx-and-semantic-layer.md` · `PROD-04` · `REQ-0248–0250` |
| **SEM-10** | 认证查询记忆与单源无联邦边界 | `CertifiedQueryContract` 语义记忆必须绑定角色范围、语义代次与授权摘要，授权或语义变化立即失效防陈旧串数；单次语义查询严守单数据源边界，不做跨连接实时联邦 Join（跨源副本受限加工仅归 `REQ-0304` 隔离空间） | `PROD-05` · `ADJ-006–014` |

---

## 4. 跨域接口映射

| 对接 L1 总纲 | 本总纲产出 / 消费 | 关键约束 |
| :--- | :--- | :--- |
| **MCP 能力体系总纲** | 产出：按角色裁剪后的语义目录、指标定义、新鲜度、护栏提示与可核对元数据 | 禁止暴露未授权表名/列名（含 Join 引用中的未授权对象，`REQ-0339`） |
| **权限与授权体系总纲** | 消费：Role / 表级 ACL / 行级 Row Policy / 授权摘要 | 语义发现、明细直查、指标查询与记忆命中均服从同一策略裁决，零绕过 |
| **治理面统一架构合同** | 对接：发布工作台门禁、草稿校验、热重载世代切换与整批回滚 | 校验失败或重载滞后必须显式披露 `semantic_execution_stale` 等可观测状态 |
| **可扩展运行时拓扑总纲** | 产出：不可变 `Semantic/Policy Bundle`；消费：`ArtifactStore` 分发与 `worker` 异步漂移/画像调度 | 多节点下消除重复编译风暴，保持单机 `2C/4Gi` 起步底线 |
| **审计留痕与质量飞轮总纲** | 消费：失败归因、空结果分布与错题 Eval 草稿；产出：受影响语义域与回归目标 | 形成“真实问询 → 漂移/盲区发现 → 语义修订 → Canary 回归”闭环 |

## Terminology Compliance

This master spec follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增面向用户的业务术语。`SEM-01`–`SEM-10` 为仓库架构治理编号，用于跨 Spec 引用与评审核对。
