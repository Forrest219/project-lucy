# 产品架构框架与 roadmap 对齐

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Roadmap（全产品架构框架与总纲索引） / v1.2 |
| 日期 | 2026-12-12（2026-12-30 v1.2 接入 L0 顶层总纲 `REQ-0368` 并补齐第五至七份 L1 同级总纲 `REQ-0369`/`0370`/`0371`，形成 1 份 L0 + 7 份 L1 完整版图） |
| 关联需求 | [REQ-0258](../backlog/entries/REQ-0258-permission-authorization-blueprint.md) · [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) · [REQ-0368](../backlog/entries/REQ-0368-product-blueprint-positioning-master.md) · [REQ-0369](../backlog/entries/REQ-0369-ui-ux-experience-architecture-master.md) · [REQ-0370](../backlog/entries/REQ-0370-semantic-context-data-readiness-master.md) · [REQ-0371](../backlog/entries/REQ-0371-observability-audit-flywheel-master.md) |
| 状态 | 设计基线已确权并发布（2026-12-12，Codex CLI R2：READY）；作为产品迭代roadmap共同架构依据，各总纲原批准范围分别保留 |
| 授权边界 | 委托人批准[蓝图计划](lucy-20261212-permission-authorization-blueprint.md)，并明确这批总纲是未来整个产品体系迭代 roadmap 的核心框架，要求架构协调一致。本次只调整设计正文归属、引用与评审接入 |
| 正文所有者 | 本文持有总纲关系、架构接口、roadmap 接入和冲突处理流程；具体能力、授权和治理执行语义分别由下表正文持有 |
| 核对记录 | [设计交叉核对与发布记录](../reviews/2026-12-12-permission-authorization-blueprint-review.md) |

## 1. 共同框架及各自效力

产品迭代先在共同架构下描述目标，再拆成需求、Spec、Plan和验收。版本 roadmap 决定本列车选择哪些工作；总纲约束这些工作的边界和协作方式。框架不另建需求池、开发台或测试台，不替各版本做优先级裁定。

| 入口 | 当前版本（lint 事实源） | 唯一负责的主题 | 仍由其他合同拥有 | 本次批准边界 |
|---|---|---|---|---|
| [L0 产品蓝图与定位总纲](../governance/vision.md) | v2.0（2026-12-30） | **L0 顶层总纲**：全产品定位（`Data for AI` × Agent 一等公民）、只读双通道与 Lucy×Moz 分工、明确不做边界、战略带宽顺位、全景能力蓝图与产品级不变量（`PROD-01`–`PROD-08`） | 各域架构细节、接口与实施合同由下层 7 份 L1 总纲与专项 Spec 持有；版本现值归发版台账与测试台 | 2026-12-30 委托人批准全局总纲版图并升格为 L0（[REQ-0368](../backlog/entries/REQ-0368-product-blueprint-positioning-master.md)）；继承既有 §1／§5／§6 批准口径，不产生运行代码开发授权 |
| [MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) | v0.10-draft（2026-12-17） | 产品能力域、协议原语、工具粒度、命名、注册与兼容接口（后续按 L0 双模定位自然扩围承接无状态 Semantic Data API `REQ-0198` 与通道 B `REQ-0207` 契约） | 身份职责和通用权限归权限总纲；执行资源合同归治理面及专项 | 整稿仍草稿；原职责原则已批准并迁入权限总纲；2026-12-17 委托人确认 `v0.44.0` 排期及 ADR-01～04／默认 `canonical` 无感升级裁决（ADJ-004／005），具体运行实现仍按各专项 Spec 终稿确权与开发授权办理 |
| [权限与授权体系总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) | v1.0（2026-12-12） | 身份职责、执行授权、数据／知识范围、组合、发权／撤权及跨通道安全不变量 | 具体字段、错误码、写事务及 UAT归专项；注册结构归MCP | 继承已有合同；本轮归属整理与跨域设计终审后作为设计基线 |
| [治理面统一架构合同](lucy-20261209-governance-plane-unified-architecture.md) | v1.1（2026-12-09） | Agent／角色／令牌读写模型、提交／发布、准入、容量与反乘法资源规则 | 全平台权限语义归权限总纲；其他域执行协议仍由原专项拥有 | 现有合同层已确权；§12未完成终审的附录仍保留原限制，不扩成所有域通用执行引擎 |
| [可扩展运行时拓扑与进程角色架构总纲](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) | v0.2-draft（2026-12-30） | 全平台进程角色划分（`gateway`/`control`/`query`/`worker`/`workspace`）、单机到多节点横向集群演进（T1–T3）、`StateStore`/`ArtifactStore` 双层存储抽象、不可变产物分发、任务租约调度与故障隔离不变量（`TOPO-01`–`TOPO-08`） | 能力域与命名归 MCP 总纲；身份与权限语义归权限总纲；三页读写合同归治理面合同 | 2026-12-30 委托人批准新增为第四份同级总纲（统筹需求 [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md)）并批准三总纲[交叉核对](../reviews/2026-12-30-req0367-topology-master-cross-review.md)修正及 `ADJ-015`–`ADJ-018`；整稿仍 `v0.2-draft`，待 S2 独立终审，不产生运行代码开发授权 |
| [UI/UX 体验与界面架构总纲](../design/design-2026-12-30-ui-ux-experience-architecture-spec.md) | v0.1-draft（2026-12-30） | 五类产品表面分层（`S-ADMIN`/`S-DOCS`/`S-PUBLIC`/`S-HOSTED`/`S-HEADLESS`）、十条产品级体验不变量（`UX-01`–`UX-10`）与跨总纲界面呈现契约 | token/组件/骨架细则归 `webui/docs/design-system/`；主导航事实表归 `06-navigation-ia.md`；术语词表归 `00-product-terminology-standard.md` | 2026-12-30 委托人批准全局总纲版图并分批补全为第五份 L1 同级总纲（[REQ-0369](../backlog/entries/REQ-0369-ui-ux-experience-architecture-master.md)）；初稿待跨域交叉核对与 S2 独立终审，不改运行导航或代码 |
| [语义资产、上下文编译与数据就绪总纲](../design/design-2026-12-30-semantic-context-data-readiness-architecture-spec.md) | v0.1-draft（2026-12-30） | 四类 Context Pack 边界、Manifest/Overlay/指标清单分层、数据就绪与上下文编译管线、十条语义准确度与多源只读不变量（`SEM-01`–`SEM-10`）及 KTX/Moz 边界 | 各引擎实机等级归 `database-support-matrix.md`；KTX 补丁细节归 `ktx-and-semantic-layer.md`；具体字段/错误码归各专项 Spec | 2026-12-30 委托人批准全局总纲版图并分批补全为第六份 L1 同级总纲（[REQ-0370](../backlog/entries/REQ-0370-semantic-context-data-readiness-master.md)）；初稿待跨域交叉核对与 S2 独立终审，不产生运行代码开发授权 |
| [审计留痕、可观测与质量飞轮总纲](../design/design-2026-12-30-observability-audit-flywheel-architecture-spec.md) | v0.1-draft（2026-12-30） | 三层观测模型（义务账本 / 全链路问询与消费计量 / 运行时遥测与 Canary 评测）、八条不变量（`OBS-01`–`OBS-08`）、主线程隔离与大窗口预算、OTel 异步导出及 Trace→Eval→语义记忆闭环 | 具体表结构/分页参数/单次评测脚本归各专项 Spec；运行权限裁决归权限总纲 | 2026-12-30 委托人批准全局总纲版图并分批补全为第七份 L1 同级总纲（[REQ-0371](../backlog/entries/REQ-0371-observability-audit-flywheel-master.md)）；初稿待跨域交叉核对与 S2 独立终审，不产生运行代码开发授权 |
| 本文 | v1.2（2026-12-30） | 总纲分工、共同接口、roadmap映射与冲突处理 | 第一性原理、阶段、三台账、导航审批及术语仍归DEVELOPMENT等既有治理 | 按委托人批准维护（2026-12-12 v1.0 建账；2026-12-30 v1.1 登记 `REQ-0367`；v1.2 接入 L0 并补齐第五至七份 L1 总纲）；不产生运行实施授权 |

「当前版本」列是 Spec／Plan 头部「架构对齐」字段与总纲基线漂移复核的事实源（见 [DEVELOPMENT 落盘清单第 24 条](../governance/DEVELOPMENT.md)；`lint:spec-docs` 规则 `arch-align`）。总纲修订时必须同批更新本列，并在其修订记录登记「新增／变更／废止契约」影响面清单及受影响 REQ。

总纲同级协作，按主题确定所有者。不得以文档日期、标题含“总纲”或设计更新为由覆盖另一个已确权合同。已有生效替代条款按其具体范围应用；新草稿不能改写批准记录或运行事实。

```mermaid
flowchart TD
  L0["L0 产品蓝图与定位总纲 (vision.md · PROD-01–08)"]
  L0 --> F["产品架构框架：规则归属与共同接口 (AR-01–06)"]
  F --> M["1. MCP 能力总纲"]
  F --> A["2. 权限与授权总纲"]
  F --> G["3. 治理面统一架构合同"]
  F --> T["4. 可扩展运行时拓扑总纲"]
  F --> U["5. UI/UX 体验与界面架构总纲"]
  F --> SEM["6. 语义资产与数据就绪总纲"]
  F --> OBS["7. 审计留痕与质量飞轮总纲"]
  M --> S["专项 Spec：能力、权限、语义、体验、可观测与拓扑合同映射"]
  A --> S
  G --> S
  T --> S
  U --> S
  SEM --> S
  OBS --> S
  S --> R["版本 roadmap／范围视图：选择稳定 REQ"]
  R --> V["实施 Plan 与专项验收"]
```

这张图表达约束与承接关系，不改变“先入需求池”的工作顺序。任意功能都须检查三类接口；与某类无关时写明原因，不强行依赖所有域的未实施能力。

## 2. 六条架构协作规则

| 规则 | 共同要求 | 可核对出口 |
|---|---|---|
| AR-01 唯一正文 | 一条规范只有一个正文所有者；总纲提炼跨域不变量，专项保留实施细节；其他入口用编号和链接引用 | 规则—来源—专项—验收映射；历史正文与现行引用分开 |
| AR-02 接口完整 | 能力定义、授予意图、运行裁决、执行／发布、审计证据分别说明生产者与消费者 | 第3节接口表；复合能力不能丢授权、预算或失败语义 |
| AR-03 变化显式 | 新工具、合并、改名、知识依赖、数据范围、后台执行、派生物都检查跨域影响；域名／模板不自动扩权 | 明确差集、兼容和迁移；重大取舍按原治理确权 |
| AR-04 冲突有范围 | 逐条记录两侧原文、批准情况、适用范围、建议与承接；范围外保持原合同；不按文件新旧全局覆盖 | 第5节冲突流程与权限总纲C-*清单 |
| AR-05 双向可用 | 验越权约束，也验合法用户任务；纯MCP、兼岗／分授、恢复和原客户端兼容按场景承接 | 各Spec正反验收及补偿；体验仍按四画像规则 |
| AR-06 状态诚实 | 设计批准、目标设计、实现、实测、发布取证分别记录；产品版本与文档版本不绑定 | 现行状态仍读取Spec／需求台／测试台；不将总纲发布冒充产品能力上线 |

## 3. 三类共同接口

| 接口 | 生产者 → 消费者 | 必须保持 | 正文 |
|---|---|---|---|
| 能力声明 | ToolRegistry／端点声明 → ACL、路由、界面投影、协议适配 | 稳定能力／action／view、别名与对象范围解析；必要权限为组合；未知保护能力拒绝 | MCP §6.3、REQ-0252；权限 AUTH-06／12 |
| 授予与裁决 | 原身份／Role／对象ACL／委托事实 → 运行策略与执行入口 | 完整授权分支、身份／对象／策略版本；包名不发权；数据与知识分别裁决；站点与MCP不拼接 | 权限 AUTH-01–08；具体schema由专项 |
| 生效与证据 | 原写事务／执行器 → runtime ACK、治理读模型、回执、审计及测试 | 持久提交、执行生效、展示发布、输出送达各有真实终态；撤权不回退广权；重放只执行一次；预算和错误归原合同 | 治理面 §2／4／5、各写入Spec；权限 AUTH-08–10 |

共享概念相同不意味着必须新建共享大服务。复用既有事实源与协议，注册表不得存实际主体grant，展示读模型不得成为执行权威，审计投影不得冒充安全账本。

## 4. roadmap 与专项设计接入

新需求先登记[常青需求池](../backlog/README.md)。进入版本roadmap、专项设计终稿或修改现有跨域行为前，附以下映射即可，不复制三份总纲正文：

| 字段 | 要回答的问题 |
|---|---|
| 稳定REQ与版本范围 | 谁承接、是否已有条目、属于哪个列车；不从总纲文档版本推导产品版本 |
| 能力与用户任务 | 服务哪类画像／职责、产出什么结果、使用哪些协议入口；无新MCP能力时写明 |
| 架构规则 | 关联哪些AUTH／AR／DUTY／TOPO规则及MCP章节；哪些治理面合同适用或不适用 |
| 依赖和所有者 | 上游产生什么、下游消费什么；字段／错误／预算／状态机的唯一正文在哪 |
| 差集与批准 | 是否改变已确权合同、是否存在待决提案；既有批准范围、迁移与补偿是什么 |
| 正反验收 | 约束触发与合法成交编号，原客户端／纯MCP／恢复边界；没有实测不得称通过 |

在途项先对齐明确命中的跨域条款，不因首版框架发布批量退回或重开原S5。原开发授权范围继续有效；新增实质变化须按其差集处理。版本scope引用共同框架即可，不抄写一份版本专属授权模型。

现有重点承接：REQ-0251职责隔离、REQ-0252注册表、REQ-0200鉴权顺序、REQ-0177／0178有限委托与行权限／知识授权后继；运行时拓扑总纲（REQ-0367）重点约束后续 REQ-0198（Semantic Data API）、REQ-0304（加工空间与看板托管）、REQ-0318（异步导出）及 Moz 治数调度。其现行阶段仍在原Spec；本文不将它们统一改成已授权或已完成。

## 5. 冲突与变更流程

```text
提出变化 -> 先查既有REQ与正文所有者
 -> 列能力／权限／执行三个接口的差集
 -> 等义重复：保留唯一正文、改引用
 -> 旧条款已替代：按明确替代范围修正现行入口，保留历史证据
 -> 已批准合同矛盾或新语义：列取舍、迁移、四画像与正反验收
 -> 按DEVELOPMENT确权，实质取舍由委托人裁定
 -> 同批更新所有者正文、必要消费者引用和审阅记录
 -> 各功能按原授权开发／验证，更新唯一现值
```

没有裁定前，冲突范围的新方案保持草稿；无关功能按有效合同推进。不能以“协调一致”为由取消最小权限、无审计释放敏感内容、恢复废止全开放，或迫使所有纯MCP用户登录WebUI。

已裁定的冲突逐条登记 [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md)（ADJ 台账）；Spec／Plan 头部「架构对齐」可引用 `ADJ-xxx`，`lint:spec-docs` 规则 `arch-align` 校验引用条目存在。

新增同级总纲时，先在本入口登记主题、正文所有者、依赖接口、批准状态和实施承接，并对现有总纲做交叉核对。已有总纲按新域拆分所有权时保留旧章节跳转与批准记录。首版不预设尚不存在的总纲，也不新增自动阻断的lint／CI；当前依靠审阅人工核对。

## 6. 本轮出口与后续维护

本轮按[计划](lucy-20261212-permission-authorization-blueprint.md)交付权限总纲、共同框架、规则归属／冲突与14组设计走查、必要索引与上位引用。终审范围和验证命令写入[核对记录](../reviews/2026-12-12-permission-authorization-blueprint-review.md)。

后续每次修改共同接口，由该主题正文维护者同步受影响消费者和映射；实施负责人仍更新原Spec／测试台。原职责批准、MCP待决ADR及治理面附录状态不得因为框架版本更新自动改变。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增产品术语。AR-*为仓库架构协作编号，“总纲”“共同接口”“正文所有者”用于设计治理，不新增用户角色或授权配置字段。
