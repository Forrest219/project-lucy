# MCP 能力体系架构设计规范（L0–L4 总纲）

| 元数据 | 内容 |
| :--- | :--- |
| 文档名称 | MCP 能力体系架构设计规范（L0–L4 总纲） |
| 文档类型 | Architecture & Governance Specification（顶层体系设计） |
| 版本 | v0.11-draft |
| 撰写日期 | 2026-12-11 |
| 本轮修订 | 2026-12-28 · 委托人确认 [REQ-0341](../specs/lucy-20261228-req0341-mcp-tool-names-spec.md) 四项全局开发约束，仅 §6.6 新增约束生效，运行改动另行授权 |
| 上轮修订 | 2026-12-17 v0.10：按委托人确认的架构与产品审阅裁决（[ADJ-004](../governance/arch-decisions.md)／[ADJ-005](../governance/arch-decisions.md)）完成 `v0.44.0` 无感升级收口——拍板 ADR-01～04（保持 `data_detail_fetch` 独立、`active` 口径绑定优先内联或兜底 `data_session_begin`、探针按同构与高敏边界 6 合 3 且空参按已授裁剪、MCP 错误信封层标识并入 `0.44`），冻结 6 个标准前缀白名单（补齐 `metric_`），明确标准会话默认 `canonical` profile、`instructions` 历史规程旧名映射桥、全响应面（含 `next_step`/`recovery`/`feedback`）工具名同源派生，以及 `data_catalog_list` 万表关键词分页与 `data_schema_get` 多表批量读取＋承接 `0.43` `REQ-0278`／`REQ-0282`；同日将 `REQ-0252`／`REQ-0200`／`REQ-0205` 自 `v0.45.0` 提前至 `v0.44.0`，并将无头运维先行项 `REQ-0264`／`REQ-0175` 自 `v0.43.0` 推迟至 `v0.44.0` |
| 仓库基线 | `project-lucy` `main`（主干开发规范 REQ-0275，当前 `VERSION=0.43.0`；控制面已落地 15 工具，指标发现已落地 `metric_search`／`metric_get`，`0.43` 已合入 `REQ-0278`／`REQ-0282` 元数据主路径合同） |
| 关联文档 | `webui/docs/00-product-terminology-standard.md`；`docs/governance/user-personas.md`；`docs/governance/arch-decisions.md`；`docs/design/design-2026-12-12-permission-authorization-architecture-spec.md`；`docs/design/design-2026-12-11-ops-agent-read-cud-capability-map.md` |
| 关联需求 | [REQ-0264](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md)（0.44 语义 Manifest MCP）；[REQ-0175](../backlog/entries/REQ-0175-ops-config-assistant-wiki-content.md)（0.44 Wiki MCP）；[REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md)（0.44 单一注册表与 MCP 工具去代号）；[REQ-0200](../backlog/entries/REQ-0200-mcp-tool-auth-guard-order-consistency.md)（0.44 授权门禁顺序）；[REQ-0205](../backlog/entries/REQ-0205-r1-smoke-contract-drift.md)（0.44 双 Profile 校验）；[REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)（0.45 职责分授）；[REQ-0265](../backlog/entries/REQ-0265-ops-skill-and-eval-domain-mcp.md)（0.50+ Skill/Eval MCP）；现有三档合同仍见 REQ-0170 |
| 输出位置 | `docs/design/design-2026-12-11-mcp-capability-architecture-spec.md` |
| 状态 | **v0.11 草稿；三档角色、职责分授及兼岗原则的原批准不变，其正文现归权限与授权总纲§3。2026-12-17 委托人批准将无头运维先行项 `REQ-0264`／`REQ-0175` 推迟至 `v0.44.0`，并确认将 `REQ-0252`／`REQ-0200`／`REQ-0205` 提前至 `v0.44.0`、批准 ADR-01～04 及 P1 问数无感升级架构裁决（ADJ-004／005）；各下位 Spec 终稿确权与运行代码开发授权仍按治理独立办理。** |
| 下位套件计划 | `v0.44.0`（P0 语义 Manifest + Wiki 无头运维，以及 MCP 工具注册表、统一分类去代号、鉴权顺序与双 Profile 校验：`REQ-0264`／`REQ-0175`／`REQ-0252`／`REQ-0200`／`REQ-0205`）／`v0.45.0`（[职责分授、非 MCP 去代号与治理闭环](../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)）／`v0.50+`（Skill 与 Eval 高阶域） |
| 授权边界 | 本次仅更新设计、Spec／Plan 与需求登记；不做实现或 UAT。未修改运行代码、配置或既有授权；职责包粒度的 WebUI 隔离尚未实现。REQ-0170 阶段及验收范围不变 |

---

**阅读路径：** 四类核心用户先看 §1.3 的人物与诉求，再按 §1.5.1–1.5.4 分别阅读 CIO 的权限／数据安全、系统运维的部署／升级／可用性、数据部门 Ops 的工作范围／维护量、Explorer 的任务／体验价值。§1.4 展示完整工作故事，架构与实现人员再用 §3 的授权规则及 DUTY 验收核对。场景中的“应能完成”是设计要求，实施进度和已验证范围以对应 Spec／测试台为准。

## 1. 背景、定位与现状基线

### 1.1 为什么要做顶层体系设计

MCP（Model Context Protocol）工具集是本系统面向外部 Agent 的核心产品形态。随着业务问数、业务知识（Wiki / Skill）、语义治理与运维探针能力持续叠加，当前暴露面已增长至 **41 个已登记工具（35 个活跃 + 6 个永久封禁）**，暴露出四类结构性问题：

1. **与暂定项目名强耦合**：35 个活跃工具中有 **27 个**硬编码 `lucy_` 前缀，另混杂客户前缀（`kx_catalog`）与上游语义层前缀（`sl_validate`）；更深层的问题在于 `acl.ts`、`mcp-proxy.ts`、`ops-tools.ts` 中存在大量 `startsWith("lucy_")` / `startsWith("lucy_ops_concept_")` 逻辑分支，系统角色 ID（`lucy_admin`、`lucy_ops_reader`）、内置连接 ID（`lucy-ops`）及 Resource URI（`lucy-skill://`）均与暂定项目名深度绑定。
2. **命名与入参规范分裂**：动宾（`lucy_read_source`）、宾动（`wiki_search`）、纯名词（`lucy_catalog`）混用；甚至在同一工具的输入 Schema 内，`targets[]` 字段使用 `camelCase`（`connectionId`、`enabledTables`），顶层字段使用 `snake_case`（`dry_run`、`idempotency_key`）。
3. **能力重叠与分类错位**：存在 100% 重复工具（`kx_catalog` === `lucy_catalog`）、严格子集（`connection_list` ⊂ `lucy_catalog`、`lucy_report_template` ⊂ `lucy_certified_route`）、上游无界透传冗余（`discover_data` / `dictionary_search` / `entity_details`），且实际执行查数并扣减预算的认证路由工具被错归为 `Meta`。
4. **多源清单漂移与粒度分裂**：工具清单分散在 `acl.ts`、`control-plane.ts`、`mcp-proxy.ts`、`admin/mcp-tools.ts`、`rolePermissionDraft.ts` 5 处，已出现漂移（`admin/mcp-tools.ts` 缺失 `lucy_fetch_detail` 及全部 7 个探针工具）；控制面部分工具高度聚合，部分又过度碎片化（概念 6 工具、探针 7 工具）。

### 1.2 与现有设计文档的关系

- 本文档为**MCP能力面的上位总纲（L0–L4）**，定义顶层定位、能力域划分、原语分工、去项目名化命名契约、拆并法则与准入治理；身份职责与通用授权模型引用同级权限总纲。
- `design-2026-12-11-ops-agent-read-cud-capability-map.md` 等专项规划为**下位域设计**，其后续波次（如 `REQ-0175~0178`、`REQ-0228` 切片 C、`eval` 质量评测域）在进入开发前，均须遵循本文档定义的命名、分层与注册表契约。
- 2026-12-12 已批准的职责分工正文已迁至[权限与授权总纲 §3](design-2026-12-12-permission-authorization-architecture-spec.md)，本文§3保留原锚点跳转；旧权限架构与OPS域稿共同引用该正文；独立实施合同、迁移与授权由 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md) 后续承接。现有运行权限仍按已实施合同裁决，不能以本稿宣称隔离已生效。

**共同框架：** 本文与[权限与授权总纲](design-2026-12-12-permission-authorization-architecture-spec.md)、[治理面统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)通过[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)协调。本文持有能力与协议结构；通用授权规则归权限总纲，资源准入／读写发布归各执行合同。未决方案按各自批准状态处理。

### 1.3 四类核心用户：张三、李四、王五与赵六

一家制造企业希望让业务人员获得可行动、可核对的答案，让数据部门减少重复取数并管住口径，同时能纳入 IT 的部署维护体系。企业指定 CIO 张三兼任平台所有者；李四负责系统运行；数据部门王五负责业务数据治理；采购专员赵六使用平台分析业务。

**四类都是核心用户。** CIO 需要可解释的权限与数据安全；系统运维需要可部署、可升级、可恢复的系统；数据部门 Ops 需要清楚且可承担的维护工作；Explorer 需要更省事地完成业务任务。总纲必须分别回应其疑虑和反对意见，不将全部问题都归成权限问答。

| 人物与主要诉求 | 角色与授权样例 | 应得到的实际收益 | 责任与边界 |
| :--- | :--- | :--- | :--- |
| **张三：CIO，兼平台所有者**；关心谁能访问什么、数据流向哪里、出事能否追责 | 样例为 Admin，负责账户治理与高危发权；本人执行运维或问数时另授范围 | 能说明授权责任、敏感数据暴露范围、模型侧数据流和撤权结果，掌握批准上线所需的证据 | CIO 岗位不自动等于 Admin；本企业是明确任命。Admin 不自动产生全局 MCP 权限，基础设施特权和第三方模型仍有各自安全边界 |
| **李四：系统运维人员**；关心环境依赖、安装升级、备份恢复和可用性 | 基础设施权限由企业管理；需要 Lucy 内技术能力时可获 Ops 站点档及系统运维职责包，主动动作另授 | 有明确环境与制品要求、可执行升级恢复路径和诊断依据，能判断方案是否满足企业的可用性要求 | 安装不自动成为 Admin；系统运维不是数据部门 Ops 的同义词。当前单实例单副本，不将部署在容器平台上说成已具备多副本高可用 |
| **王五：数据部门 Ops**；关心需要维护什么、工作量多大、重复劳动能否减少 | 样例为 Ops＋数据治理职责包，限指定连接与资产；本人问数另授相应数据范围 | 围绕实际业务问题维护可复用的结构、口径与必要知识，处理明确的变更和异常，减少同类问题重复取数与解释 | 不因数据治理职责接管宿主机部署／恢复；不是每张表都要维护所有资产类型。语义生成不代替业务确认，治理权不自动产生全部事实行读取权 |
| **赵六：采购业务人员／Explorer**；关心能做什么、是否更省事、答案能否用于工作 | Explorer＋采购业务所需数据、行列范围及知识授权，通常无控制台账户 | 用业务语言找出延迟交付的供应商、比较影响并继续追问，拿到可行动且可核对的依据 | 不要求先学 SQL、物理表名或治理配置；必要澄清围绕业务含义。无权、缺数和失败分别解释，合法路径有下一步 |

这是按企业诉求划分的四类读者，不新增第四站点角色，也不修改[既有四画像](../governance/user-personas.md)的定义：Explorer 主要对应问数方，数据部门 Ops 对应治理方，系统运维对应运维方，CIO 涉及管理层及授权治理。小企业可由一人兼任李四和王五，大企业可分团队；任命与授权由企业明确，不由岗位名称推导。

### 1.4 从部署到业务使用：八个工作故事

以下故事用 §3 的同一套权限规则说明成功路径和越界边界。工具名切换、发布 MCP 等未实施能力仍须经过对应合同；故事没有新增运行入口或审批制度。

**STORY-01 · 李四只维护系统，也能把故障定位清楚。**

“我是 IT 运维李四，早上需要确认系统是否正常，不需要知道谁领多少工资。”张三为其准备系统运维的明确授权。李四读取版本、就绪、运行状态与获授的脱敏诊断；缓存缺失时得到“未知／未就绪”和下一步，不因查看健康就暗中发起客户库查询。出现问题时，他可以判断影响的技术环节，再把数据口径问题交给王五。用同一身份查询工资、读取未授的查询原文或修改指标，应被拒绝，且不影响正常健康读取。

**STORY-02 · 王五查到自己的业务数据，也能解释为什么看不到另一部门。**

“我是财务数据负责人王五，要核对本月本部门费用。”除治理职责外，他的 Agent 已获指定费用表、部门行范围及规程知识。纯 MCP 应能完成目录／口径读取、费用查询与结果核对；查询其他部门或未授字段时，按对应范围拒绝或裁剪，不能把拒绝误报成“没有数据”。如果仅有治理权而没有业务行授权，系统应明确说明需要另授读取范围。普通 Explorer 也通过同一问数机制完成自己的范围内任务，无须领取数据治理职责包。

**STORY-03 · 口径错了，由懂数据的人修，IT 无须代签业务含义。**

“王五发现费用分类规则不准确，需要修正，而李四只看到系统运行正常。”王五在获授对象上读取语义和规程，预演变更、核对差异，再通过当次可用且已授权的写入／发布入口提交。发布 MCP 尚未具备合同与授权时，继续使用已有合法治理入口，不把草稿工具写成已可调用。修后用原获授的问数身份核对结果及未授部门的隔离；李四按授权检查技术状态。口径修复不要求给李四业务数据权限，也不要求给王五系统恢复权限。发布或验证失败时披露实际终态，不能把“文件已保存”当作“查询已采用新口径”。

**STORY-04 · 小团队一人兼岗，大团队分人，授权模型都能工作。**

“王五所在的小团队没有专职 IT，他还负责系统巡检。”张三明确追加必要的系统运维能力；王五可用现行合同允许的同一 Agent／Token 组合完成治理、健康读取和另授业务查询。主动 canary／reload 仍需独立动作授权，两包组合不自动变成 Admin，也不扩大业务行范围。组织扩大后将系统维护交给李四，只调整对应人员的授权，王五仍可完成财务治理和问数。若要把读写范围真正分给不同凭据，应使用有独立权限边界的 Agent 授权；同一 Agent 下改 Token 名称不产生不同权限。

**STORY-05 · 人员离职，停掉他的入口，其他人的工作继续。**

“李四离职，张三要收回其控制台和 MCP 能力。”张三分别处理登录账户以及相关 Agent／Token／授权；停用 WebUI 账户不能被当成已自动吊销全部 MCP 凭据。按现有撤权合同核对既有／新调用的拒绝和在途处理结果，同时证明王五的财务查询与治理仍可完成。接任者用自己的身份获授并验活，不复用李四的 Token；原记录保留原操作者身份。已经交付给客户端的数据无法通过吊销追回，不能把访问收回写成历史数据回收。

**STORY-06 · 紧急故障有责任人和下一步，也不临时放开全库。**

“执行层报错，李四需要恢复，王五仍在核对费用。”李四先看获授诊断；明确动作授权成立时，按该动作原合同执行检查／reload 并核对回执。没有动作权限时转交具备权限的人，不靠系统故障自动获得 Admin 或业务全库权限。备份、镜像升级和整实例恢复继续由相应基础设施入口与 Runbook 承接，不新增宿主机 MCP 工具。验收既要证明故障及操作终态如实披露，也要证明未受影响的合法查询继续成交；不能承诺任意故障零中断。

**STORY-07 · Explorer 得到能推动工作的答案。**

“我是采购专员赵六，要知道本月哪些供应商延迟交付最严重，先跟进谁。”他用业务语言说明目标；Agent 使用已维护的交付日期与延迟口径，在赵六获授范围内给出供应商排名、影响订单量及计算依据。赵六追问某供应商的主要影响时，沿用已确认期间和口径；需要澄清的是交付承诺的业务含义，不要求他编排工具或找物理表名。验收应核对清单、排序和独立参考结果，并确认赵六能据此形成跟进对象；“工具调用成功”不足以代表任务完成。

**STORY-08 · 系统运维能评估环境、安排升级，也能如实回答高可用要求。**

“李四要把 Lucy 纳入企业的安装、升级与故障值班流程。”他先根据部署契约核对运行依赖、端口、持久化位置、制品架构和该路径的验证状态，再安排维护窗口；升级前保留可恢复的原配置与数据，升级后检查实际版本、挂载、原凭据和真实问数。若企业要求双机无中断切换，当前单实例单副本边界必须在选型时明确，不靠增加副本或一句‘平台会自动重启’代替高可用合同。李四不需要为安装掌握财务口径，王五也不因接入数据而承担服务器升级。

| 工作故事 | 必须给出的证明 | 承接的总纲设计验收 |
| :--- | :--- | :--- |
| STORY-01 日常巡检 | 健康可读、技术失败有下一步；业务数据／口径写／发权仍拒绝 | DUTY-01／06 |
| STORY-02 范围内问数 | 正确事实行和知识可得、越界受限；Explorer 主路径正常 | DUTY-02／05 |
| STORY-03 修复口径 | 授权内变更、执行层采用与结果核对分别有证；不扩另一职责 | DUTY-02／06／07，以及对应发布合同 |
| STORY-04 兼岗与分人 | 两种组织形态均成交、不扩大对象／数据范围；不强制拆钥 | DUTY-03／07 |
| STORY-05 人员交接 | 账户与 MCP 撤权分别核对，原人不能继续，其他人仍可用 | DUTY-04／07，以及对应凭据／撤权合同 |
| STORY-06 故障处置 | 明确责任人、受控动作回执／失败终态、未受影响路径对照 | DUTY-01／06／07，以及对应动作／恢复合同 |
| STORY-07 业务使用 | 可行动的业务结果、计算与来源依据、连续追问和独立参考结果 | DUTY-05，以及对应问数／上下文功能合同 |
| STORY-08 部署升级 | 环境与制品适配、持久化与原身份主路径保留、恢复演练和支持边界 | 对应部署／升级／恢复契约，不以 DUTY 隔离用例替代 |

### 1.5 四类核心用户的疑虑、反对意见与场景式应答

每组按“真实任务与异议 → 如何完成、获得什么 → 责任边界与可核对证据”回答。技术架构要说明用户实际少做什么、能完成什么、遇到问题由谁处理，不能仅列安全限制或工具名称。下表是设计应答及验收输入，当前已实现范围以对应版本合同和证据为准；职责包的 WebUI 隔离尚未实施。

#### 1.5.1 CIO：权限是否可控，数据是否安全

| 场景与反对意见 | 正面应答：怎样满足他的要求 | 责任边界与应查看的证据 |
| :--- | :--- | :--- |
| **CIO-01 · 外包 IT 安装平台。张三问：“装系统的人就能看工资、改权限吗？我作为所有者怎么负责？”** | 企业明确指定平台所有者，将账户／高危发权、系统维护和业务数据范围分别授予；李四可以做健康检查，张三可以安排职责与复核授权。张三需要经营问数时明确给自己的 Agent 范围即可，不用共享万能凭据。兼岗也沿用这套明确授权 | STORY-01／04、DUTY-01／03／04／06 要同时证明正常工作和越界受限。所有者有授予资格，系统记录授予与执行；本设计不新增双人制约，也不声称技术上阻止所有者依企业权限给自己授权。主机 root、备份或数据库高权属于另一信任边界，应用 ACL 不能独自隔离这些特权 |
| **CIO-02 · 财务准备使用 Agent。张三问：“是不是一定要买大模型？我们的数据会送到哪里？”** | Lucy 核心不以内置 LLM 为前提。企业可以先确定允许使用的客户端、模型和网络边界，再配置可交付给 Agent 的数据及知识范围；应能看清问题、上下文、工具结果的实际流向，再决定开放哪些业务 | 查客户端／模型配置、实际网络与工具返回范围。内网部署 Lucy 本身不等于全链路不外发；不能替第三方模型承诺不留存或不训练。涉及敏感字段时按产品现有字段／行范围合同处理，不用“部署在内网”代替数据流说明 |
| **CIO-03 · 王五让 Agent 修改口径。张三反对：“AI 会不会自己乱改、给自己发钥匙？难道每一步都要我批准？”** | 给治理 Agent 明确对象和动作范围，变更先看差异，再按对应合同提交、复核与留痕；授权内日常维护由王五及其 Agent 完成，张三处理账户与高危发权。业务正确性由数据负责人和验证题核对，减少张三介入每项普通配置 | 查实际 grant、预演／提交回执及结果对照。预演→提交是协议控制，不等于每次人工审批；不能把它说成自动消除所有误写或自动回滚所有变更。发权不能随职责包隐含授予，见 §3.3、STORY-03 |
| **CIO-04 · 李四离职或凭据泄露。张三问：“能收回来吗？之前做过什么能查清吗？”** | 分别处理登录账户、Agent／Token 和授权，核对旧身份停止访问，同时让王五与接任者继续工作。访问、配置变更和拒绝记录关联实际身份、目标与结果，便于交接和调查 | STORY-05 要有账户与 MCP 撤权结果、旧身份拒绝及其他人合法成交的证据。共享凭据削弱人员归因；已发送数据不能靠吊销追回，审计覆盖不包括所有第三方 Agent 活动或旁路数据库访问，也不保证抵抗主机特权者篡改 |

#### 1.5.2 系统运维人员：能否部署、升级、恢复，是否满足可用性要求

系统运维面对的是运行环境和服务责任。部署方式按企业环境选择，不把某种编排工具绑定为产品前提；功能 Docker 验证与客户路径的支持／交付证据分别说明。

| 场景与反对意见 | 正面应答：怎样纳入企业运维 | 责任边界与应查看的证据 |
| :--- | :--- | :--- |
| **SYS-01 · 企业已有 Linux 主机和容器平台。李四问：“为了 Lucy，还得另建 Kubernetes、现场装一堆开发工具吗？”** | 先提供适用路径的依赖、端口、持久化、镜像架构与配置边界，让李四判断如何纳管。标准容器镜像内置固定运行时，宿主机不需要为了标准容器安装另搭 Node／Python／KTX 开发环境；离线及网络条件按目标环境核对 | 日常开发／演示／功能验证走 Docker Compose；客户部署按该路径的支持契约与当次制品证据判断，不能由本地 Compose PASS 推导任意客户环境已验。现有 K8s 契约使用 Helm，但不要求所有企业都选 K8s。参考[Docker 指引](../runbooks/deployment-docker.md)、[K8s 契约](../../deploy/k8s/K8S_CONTRACT.md)与当次发布台账，不在本稿复制易漂移的版本数字 |
| **SYS-02 · 约定维护窗口升级。李四反对：“升级一次要重建账号、Token、语义文件吗？失败了谁恢复？”** | 升级以保留持久数据与原配置为目标，切换前准备备份及原制品身份，切换后核对实际版本、挂载、账号与原 MCP 凭据，并执行真实业务对照。按明确 Runbook 分工，王五核对业务口径，李四核对运行和恢复，不让安装人员现场猜流程 | STORY-08 及对应升级合同给出前后保留、真实登录／问数和恢复证据。镜像回退与数据恢复分别验证；停止命令或编排回退不等于完整恢复。不以健康检查通过替代升级成功，也不承诺无维护窗口或任意失败自动回滚。参考[升级交付 Checklist](../runbooks/customer-v2-upgrade-release-checklist.md) |
| **SYS-03 · 企业要求双机和连续可用。李四问：“容器坏了能秒切吗？多开一个副本行不行？”** | 在选型与容量评估时明确当前支持单实例、单副本，通过监测、故障定位和已验证的恢复路径应对故障。企业有强制连续可用要求时，先判断当前能力是否满足，再确定采购或后继架构范围；这样李四可以作出可负责的运行承诺 | [部署拓扑边界](../governance/DEVELOPMENT.md#部署拓扑与并发一致性边界)与适用部署契约为准。不支持自行增加多个写者共享配置，容器自动重启不等于多副本高可用、零中断或已证明的 RTO／RPO；这些保证要另有架构合同和该环境演练 |
| **SYS-04 · 业务说“数查不出来”。李四反对：“我不懂财务，也要替你们逐条排业务口径吗？”** | 李四依据版本、就绪、执行层及连接诊断定位技术问题；王五判断来源、口径和数据异常。给出可执行下一步、操作终态和责任归属，让问题能交到正确的人，而不是在两个团队之间反复转述 | STORY-01／03／06 分别核对技术故障、数据问题和未受影响查询。技术诊断按权限脱敏；主动探测／恢复动作另授，宿主机备份升级不变成普通 MCP 工具。不要求 IT 为排技术故障取得全部业务事实行 |

#### 1.5.3 数据部门 Ops：能维护什么，需要维护什么，工作量是否可承担

“能够维护的功能”是产品能力与授权范围；“必须维护的工作”由承诺回答的业务问题和实际变化决定，不能把全平台功能清单变成每个数据人员的日常作业。王五需要的是可复用的口径、清楚的影响范围和可处理的问题线索。

| 工作阶段 | 王五应承担的必要工作 | 不应默认转嫁给他的工作 |
| :--- | :--- | :--- |
| 首次接入一个业务主题 | 明确目标问题、所需来源／粒度／关键口径与范围，维护必要语义及最小验证题；需要业务含义确认时找业务责任人 | 先整理完企业所有表、为每张表编齐所有文档、搭建宿主机或模型运行环境 |
| 业务／结构／授权发生变化 | 核对受影响资产和使用场景，预演差异、修改相关规则并验证；影响未明时列清待核对项 | 无差别重做全库，或仅因变更一个字段就重写全部知识与流程 |
| 日常运行与例外 | 处理业务反馈、已发现异常及需要更新的规则，结合来源与诊断给结论；运行故障交系统运维 | 每个答案人工审核、每天重审每张表，或用长期人工盯守弥补产品无法披露错误。自动检测／告警是否具备仍看对应功能状态 |

| 场景与反对意见 | 正面应答：投入换来什么 | 工作边界与应查看的证据 |
| :--- | :--- | :--- |
| **OPS-01 · 首次接入月度成本分析。王五反对：“又要重做一套 BI？所有表都要重新整理？”** | 从“本月成本为什么增加”这一组明确问题起步，维护实际需要的来源、粒度和口径，再用目标用户身份对账；已确认的语义与知识供后续同类问题复用。价值是减少每次临时取数与重复解释，不以录入表数量作为完成标准 | 记录实际人工步骤、待业务确认项、固定问题结果及独立参考数。自动生成文件只是辅助，不代替业务口径确认；工具名收敛也不代表维护量已经下降 |
| **OPS-02 · 新增退款标记，收入要扣退款。王五问：“每改一列，都得把全部内容重写吗？”** | 按本次来源、规则与实际依赖核对变更，预演差异，修改相关语义／知识／验证题；原有无关资产继续复用。王五能看到改什么、为什么改、如何核对，业务负责人确认规则含义 | STORY-03 验证新规则题、旧规则差异及无关问题仍可用。影响分析未覆盖的对象要列出，不能假装自动找全；发布 MCP 未获授权时保留已有合法入口 |
| **OPS-03 · 财务反馈某日费用异常。王五反对：“上线后我得每天盯每张表、回答每个用户吗？”** | 日常投入围绕变更、业务反馈和可定位的异常：先区分真实业务波动、缺数据、口径错误或运行故障，再由相应责任人处理。普通范围内问数由 Explorer 自助完成；维护一次关键规则，让同类问题反复受益 | 用四种情形的已知样本核对结论和下一步，并统计重复工单、人工介入和处理耗时。未知不报零，局部问题不以重建全库处理；不承诺所有异常已能自动发现或零人工维护 |
| **OPS-04 · 王五看到 Wiki、Skill、Eval。反对：“每张表都要养四套资产，谁有空？”** | 按业务需要维护：结构与关键口径是基础；需要解释的规则补知识，重复多步流程再沉淀规程，关键承诺配置验证题。功能要求的必需资产仍按其合同准备，其他资产按实际用途维护，避免为了齐套而齐套 | 简单题应能使用必要资产完成，复杂流程能复用已维护规程；列出资产用途、修改频次与责任人。不能以省维护为由跳过已有合同必需的口径核对，也不要求为了每次提问新建一套治理材料 |

#### 1.5.4 Explorer：能帮我完成什么，是否更省事，结果能否用于工作

Explorer 的价值先看业务任务是否完成。权限与工具编排应服务于这条主路径；需要用户判断的是业务含义，技术对象和调用细节作为平台处理或可核对依据，不成为提问门槛。

| 场景与反对意见 | 正面应答：用户获得什么体验价值 | 结果与体验如何验证 |
| :--- | :--- | :--- |
| **EXP-01 · 赵六要跟进延迟交付。反对：“以前导 Excel 也能做，为什么换平台？”** | 围绕同一问题直接取得供应商排名、影响量和依据，继续追问重点供应商，形成可用于跟进的清单；减少反复找表、复制、核口径的步骤。既有报表和 Excel 仍可作对照，不要求用户为了使用平台先放弃原工作方式 | STORY-07 用独立结果核对排名、期间、口径与追问连续性，记录完成整个任务的时间及需要人工介入的环节。实际没有减少步骤或未得到可行动结果时，不以“调用成功”宣布价值成立 |
| **EXP-02 · 部门经理问费用及环比原因。反对：“还得学 SQL、表名和一堆工具？”** | 用业务语言提出目标，平台使用已维护且已授权的口径完成取数与比较。必要澄清围绕“发生日还是入账日”等业务选择，确认后继续原问题；不把找物理表、拼 SQL 或依次调用工具交给最终用户 | STORY-02／07 验证用户无需编排工具即可取得数值、比较基准与主要变化；记录业务澄清是否必要、澄清后是否成交。不能以更换复杂技术问法代替正式可用路径 |
| **EXP-03 · Lucy 与旧报表收入不同。反对：“AI 说得漂亮，我怎么知道这个数能用？”** | 展示本次实际来源、期间、口径、范围及未核验限制；帮助比较退款、统计时间或部门范围等差异。结果可以与旧报表和独立参考数对账，有口径分歧时交王五确认，不替用户悄悄选一个数 | 正常值、零、空数据、口径冲突分别验证；未核验的数据时点如实披露。既有可核对信封合同保持，不能编造“实时”或把自然语言解释当正确性证明 |
| **EXP-04 · 赵六查本区业绩，部分来源异常或无权。反对：“只会说没权限、系统忙，我还得找数据同事？”** | 已有合法范围继续可用；明确受阻部分与可完成部分，临时异常给同一入口可执行重试，真正扩权交明确责任人。用户能知道现在能完成什么、下一步找谁，不必学习治理后台或反复猜问法 | DUTY-05／07 及对应错误／恢复合同验证范围内事实行、失败不冒充零、恢复后原身份原问题成交。扩权前不泄露，合法授权后任务可继续；不能把所有失败都包装成权限问题 |

#### 1.5.5 四类应答如何进入设计验收

| 核心用户 | 应提供的证据 | 设计尚有缺口时怎样回应 |
| :--- | :--- | :--- |
| CIO | 实际数据流、主体与对象授权、越界拒绝及合法对照、撤权和审计范围 | 说明具体权限／安全边界和剩余待办，不用“内网”“管理员”或“有审计”代替证明 |
| 系统运维 | 适用环境／制品契约、升级保留与恢复演练、版本身份和主路径结果 | 如实说明单实例单副本、支持路径及可用性限制，让企业判断能否满足自身要求 |
| 数据部门 Ops | 首次接入／变更／日常例外的实际步骤、人工投入、问题对账与资产复用 | 列明谁维护什么、哪些仍需人工确认；没有证据时不承诺零维护或自动覆盖全部影响 |
| Explorer | 同任务独立参考结果、从提问到可行动答案的时间／步骤、连续追问与恢复成交 | 说明可完成范围和下一步；体验未兑现时作为产品缺口处理，不把负担推回最终用户 |

下位 Spec 的评审须说明服务哪类核心用户、承接哪个故事／异议场景、获得什么可观察收益，以及对应正反验收编号。当前 REQ-0251 为 S1 草案，已有独立 Spec／Plan，职责隔离仍未实现，尚不能以场景宣称已交付。故事和异议回应不替代权限、发布、审计、部署或恢复合同；候选版本跨模块旅程与发布取证仍按其事实源执行。

---


### 1.6 分期版本切分（`v0.44.0` / `v0.45.0` / `v0.50+`）

结合现行主干代码基线（控制面 `CONTROL_PLANE_TOOLS` 已落地 15 工具，含 S5 `lucy_ops_source_import` update-only 导入；后端 `P1-90` `POST /api/schema-manifests/:conn/:schema/tables` 已 S5.func 但无 MCP 封装；Wiki 写入与 `skills/writer.ts` 后端服务均已就绪），在 2026-12-13 委托人批准分期切分基础上，2026-12-17 批准将无头运维先行项推迟至 `v0.44.0`，并确认将 MCP 工具注册表与协议去代号套件提前至 `v0.44.0`：

1. **`v0.44.0`（P0 无头运维先行 + 单一工具注册表与 MCP 协议去代号）**：优先打通高频运维闭环——迁入 Wiki 正文/访问 MCP（`REQ-0175`）与 Schema Manifest 新增表追加与单表语义只读 MCP（`REQ-0264`），与既有 `REQ-0161`（`lucy_ops_source_import`）形成“读现状 → 追加新表/更新语义/维护 Wiki → 校验”的无头闭环；`0.44` 新工具**直接采用 `gov_*` 规范名**，不新增 `lucy_ops_*` 命名债务。同列车统一自 `v0.45.0` 提前承接 `REQ-0252`（单一 `ToolRegistry`、全量工具去 `lucy_*` 前缀并按 `data_*`/`wiki_*`/`skill_*`/`metric_*`/`gov_*`/`obs_*` 分类、`legacy_aliases` 双轨兼容、`skill://` URI、`serverInfo.name` 中性化、按会话 profile 同源派生 `instructions`）、`REQ-0200`（未授权工具拒绝先于参数校验）与 `REQ-0205`（冻结 R1 与现行契约双 Profile 校验）。
2. **`v0.45.0`（职责分授、非 MCP 去代号与完整治理闭环）**：延续 2026-12-12 批准的 [P0／P1 套件清单](../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，落地职责分授（`REQ-0251`）、非 MCP 去代号（`REQ-0262`）、语义整批发布（`REQ-0176`，仍受 L25-16 W-B/G31/D8 前置门控）、窄包角色/行策略（`REQ-0177`）、Agent/Token 运维（`REQ-0178`）及 `REQ-0228` 切片 C 运维动作。
3. **`v0.50+`（高阶域扩展与终态收敛）**：承接 Skill 在线维护（`gov_skill_apply`）与 Eval 质量评测全域读写（`obs_eval_*` / `gov_eval_*`，统归 `REQ-0265`），以及 Phase 3 旧别名退场与协议终态收敛。

本次授权仅覆盖文档优化与 Spec／Plan 起草；既有 0.42／0.43 基础范围与证据保持不变。目标版本标签不等于终稿确权、运行开发授权、UAT 通过或上线放行。

## 2. L0：产品定位、协议边界与安全红线

### 2.1 核心定位

对外面向 Agent 时，本 MCP Server 的定位是**受控的企业语义数据与治理网关（Controlled Semantic Data & Governance Gateway）**，而非“通用数据库代理”或“WebUI 菜单的一对一映射”：

- **对消费侧 Agent**：提供统一口径、行/列级安全受控、结果可验证的数据分析与业务知识检索能力。
- **对治理与运维侧 Agent**：提供声明式、可预演（`preview → commit`）、强幂等、可审计的配置变更、运行观测与质量回归能力。

### 2.2 品牌与协议解耦原则（硬约束）

> **原则：品牌归挂载层，语义归协议层。**

1. **项目名止步于 Server 挂载层**：暂定项目名（`lucy`）及未来正式产品名，仅出现在部署端点、MCP 客户端配置中的 `serverName`（Namespace）与文档说明中；MCP 客户端原生支持按 Server 隔离工具命名空间。
2. **协议内全面去品牌化（且与客户品牌外观配置严格正交）**：
   - 工具名（`tools/list`）禁止出现项目名（`lucy_`）、客户/项目代号（`kx_`）或底层引擎代号（`sl_`），且**严禁随 `branding.yaml` 客户品牌外观动态变化**（客户在控制台修改产品名称或 Logo 绝不改变任何 MCP 工具名、URI 或权限 ID）。
   - MCP Resource URI 禁止绑定项目名（`lucy-skill://` → 通用域协议头 `skill://`）。
   - MCP `initialize` 握手的 `serverInfo.name` 采用去内部代号的中性网关标识（`semantic-mcp-gateway`，不再硬编码 `lucy-mcp-proxy`）；标准 MCP 客户端会话默认采用 **`canonical` profile**（支持通过可选请求头 `X-MCP-Tool-Profile: legacy` 或 Agent 级兼容开关显式钉选 `legacy` profile，确保外部用户零改配即可无感获得新规范工具面，同时保留受控回退逃生）。
   - 下发的 `instructions`（含完整动态指引、截止降级基础指引与 `integration` 指引）**以及所有运行时错误、预算与歧义恢复回执（`next_step`、`recovery`、`feedback.next_tools` 及提示文本）**内引用的工具名，**必须按当前会话绑定的 profile（`canonical`／`legacy`）从单一工具注册表同源派生**；`canonical` 会话的 `instructions` 须内嵌一行轻量旧名→规范名映射声明，防止存量私有 Skill／Wiki 硬编码旧工具名诱导宿主客户端本地调用失败；MCP 工具错误回执层标识同步中性化（`originLayer: "mcp_gateway"`、`kind: "gateway_inactivity_timeout"`／`"gateway_hard_deadline"`），正文自称统一使用中性词「服务端／MCP 网关」。
   - 系统内置角色 ID、内置遥测连接 ID、标准错误码语义均采用行业中性命名，确保未来产品更名或客户白标时**零协议破坏、零 Agent Prompt 失效、零权限配置重写**。
3. **可见性驱动的去代号优先级原则（P0／P1／P2）**：
   - **P0（人类 WebUI ＋ Agent 显性可见面）**：WebUI 全链路品牌外观（`REQ-0261`）、MCP 工具名／Resource URI／`serverInfo`／`instructions`／错误回执字段（`REQ-0260`、`REQ-0252`）、以及 Agent 在目录或身份卡中显性可见的内置角色与遥测连接 ID、治理者编写的 Eval YAML 协议键（`REQ-0262` Wave P0）。
   - **P1（隐性传输与底层协议面）**：HTTP Header（`X-Lucy-*`）、Cookie（`lucy_admin_session`）、底层 REST 兼容字段（`lucyVersion`）、查询编译内部剥离列（`_lucy_detail_count`）及正式定名后的宿主机环境变量（`REQ-0262` Wave P1）。
   - **P2（纯内部持久化与代码符号面）**：SQLite 物理表列名（如 `lucy_session_id`、`lucy_meta_raw`）、内部 supervisor 状态文件名与代码内部符号（`REQ-0262` Wave P2，后置随大版本存储演进处理）。

### 2.3 永久安全红线（`AbsoluteDeny` 与非目标）

以下能力无论权限如何配置，均**永久不向 MCP 协议开放**（代码级 fail-closed 基线）：

1. **底层数据绕过红线（`AbsoluteDeny`）**：直接 SQL 执行（`sql_execution`、`sql_dialect_notes`）、未受控语义层裸接口（`sl_query`、`sl_read_source`）、上游内部记忆写入（`memory_ingest`、`memory_ingest_status`）。
2. **高危发权与站点账户红线**：系统 `bootstrap`、WebUI 人类管理员账号与口令管理、`allow.ops` 首次授予或越权扩权、宽包全启用表授权（须由人类 Owner 在 WebUI 显式确认）。
3. **凭证明文与宿主机红线**：数据库口令与 `.ktx/secrets/*` 明文读取、Token 明文落盘日志、容器编排/卷备份/镜像升级等宿主机特权运维。

---

## 3. L1：三档站点角色、职责分工与 Agent 授权

> 2026-12-12 正文归属调整：按委托人批准的同级总纲与产品架构框架，已批准的职责正文及DUTY-01–07迁入[权限与授权总纲 §3](design-2026-12-12-permission-authorization-architecture-spec.md#3-身份三档角色职责分工与-agent-授权)。本节保留原锚点供存量链接使用；批准记录与授权语义不变。候选机器命名仍由本总纲拥有。

### 3.1 身份、职责与实际授权

规范正文：[权限总纲 §3.1](design-2026-12-12-permission-authorization-architecture-spec.md#31-身份职责与实际授权)，规则AUTH-01。运行现值以实施Spec与测试台为准，本文迁移不代表职责隔离已实现。

### 3.2 三档角色的产品职责

规范正文：[权限总纲 §3.2](design-2026-12-12-permission-authorization-architecture-spec.md#32-三档角色的产品职责)。Admin／Ops／Explorer不变，MCP能力域不自动赋予站点或Agent权限。

### 3.3 Ops 下的两个可组合职责包（已批准）

规范正文：[权限总纲 §3.3](design-2026-12-12-permission-authorization-architecture-spec.md#33-ops-下的两个可组合职责包已批准)。保留原2026-12-12批准记录，不在本节复制第二份职责表。

### 3.4 场景模板（不新增角色类型）

规范正文：[权限总纲 §3.4](design-2026-12-12-permission-authorization-architecture-spec.md#34-场景模板不新增角色类型)。产品工作故事仍由本文§1持有，模板授权语义由权限总纲持有。

### 3.5 授权组合与系统角色标准命名

授权组合规范：[权限总纲 §3.5／§4.2／§6.3](design-2026-12-12-permission-authorization-architecture-spec.md#35-授权组合与系统角色标准命名)。以下只保留本总纲拥有的系统内置／标准模板机器命名候选：


| 现网角色 / 标识 | 目标标准标识（去项目名） | 定位说明 |
| :--- | :--- | :--- |
| `lucy_admin` | `system_catalog_explorer` | 系统内置：全启用表探索角色（业务全连接 `catalog_bound`，不含遥测与 `ops`） |
| `lucy_ops_reader` | `system_usage_analyst` | 系统内置：平台用量分析角色（仅绑定 `platform-telemetry` 连接） |
| `lucy_config` | `template_config_operator` | 标准模板：连接与语义配置治理助手（纯 `allow.ops`） |
| `lucy_ops_probe_reader` | `template_ops_observer` | 标准模板：运维只读探针角色（不含 `wiki` 资产盘点） |
| 连接 `lucy-ops` | `platform-telemetry` | 内置运维统计 SQLite 连接 |

以上标准标识仍是待评审的命名方案，不因本次职责分工批准而修改机器 ID。含业务用量的分析模板与系统健康模板继续区分。

### 3.6 下位设计的职责适配与验收要求

规范正文及DUTY-01–07：[权限总纲 §3.6](design-2026-12-12-permission-authorization-architecture-spec.md#36-下位设计的职责适配与验收要求)。REQ-0251继续承接实施与验收；各工具准入同时遵守本文§6.5与权限总纲AUTH规则。

---

## 4. L2：能力域架构、正交切面与存量收敛

### 4.1 四大能力域划分

将所有对外 MCP 能力划分为 **4 个能力域**，用于组织工具。职责包按 §3 选取明确能力与对象范围；能力域不等于站点角色或默认授权包，组合能力仍须满足其全部必要权限条件：

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     MCP Capability Architecture (L2)                    │
├───────────────────┬───────────────────┬─────────────────┬───────────────┤
│  1. Data          │  2. Context       │  3. Governance  │  4. Observe   │
│  数据与指标访问域  │  业务知识域        │  治理变更域      │  运行观测域    │
│  (data_*/metric_*)│  (wiki_*/skill_*) │  (gov_*)        │  (obs_*)      │
├───────────────────┼───────────────────┼─────────────────┼───────────────┤
│ • 受控目录关键词发现│ • Wiki 检索与读取  │ • 语义静态校验   │ • 运行/发布/   │
│ • 批量结构/新鲜度  │ • Skill 检索与读取 │ • 连接表范围变更 │   连接状态探针 │
│ • 已认证指标检索   │ • MCP Resources   │ • 语义导入/回滚  │ • 同构计数盘点 │
│ • 受控语义查询/明细│   URI 直接寻址    │ • 概念注册表治理 │ • Wiki库存盘点 │
│ • 查询规划与模板   │                   │ • [增量] 发布/   │ • 请求因果诊断 │
│ • 会话预算续查     │                   │   权限/知识写入  │ • [增量] Eval  │
├───────────────────┴───────────────────┴─────────────────┴───────────────┤
│ 平台正交切面：统一鉴权与行/列围栏 │ Preview→Commit 幂等闸门 │ ODC/可验证信封 │
└─────────────────────────────────────────────────────────────────────────┘
```

### 4.2 下沉到平台层的四大正交切面

为防止协议面膨胀、降低 LLM 编排负担，以下横切机制应作为**平台基础设施与统一响应信封**沉淀，而非拆成碎工具暴露给模型：

1. **权限与数据围栏切面**：按[权限总纲 AUTH-02–06／12](design-2026-12-12-permission-authorization-architecture-spec.md)与各执行合同落实，不由协议层重新定义；字段围栏按已支持范围执行，不将本设计当成完整列级权限已交付。
2. **受控写入状态机切面**：所有 `gov_*` 写工具共享同一套 `dry_run: true`（生成 `plan_id` + `confirm_digest` + Diff 摘要）→ 真实提交（校验 `idempotency_key` + 写前/后锁双重权威复核）合同。
3. **会话与查询预算切面**：问题意图（`question`）优先通过查询工具内联参数捕获，逐步淘汰独立前置登记步骤；预算超限由结构化错误码与单一续查口收敛。
4. **诚实披露与可验证性切面**：数据查询统一返回 `answer_verifiability`（口径/截断/过滤证明）；运维只读探针统一返回 ODC 信封（`read_state` / `as_of` / `coverage_status` / `stale`，遵循“未知 ≠ 0、不可读 ≠ 正常”）。

### 4.3 现网工具重叠度与规范性裁决表

对现网 35 个活跃工具进行逐组重叠评估与处置裁决：

| 重叠/问题组 | 涉及现网工具 | 诊断结论 | 架构裁决（2026-12-17 拍板） |
| :--- | :--- | :--- | :--- |
| **目录发现** | `lucy_catalog`、`kx_catalog`、`connection_list` | `kx_catalog` 与 `lucy_catalog` 100% 重复；`connection_list` 为严格真子集；万表下全量拉取易撑爆上下文 | **三合一并补万表检索保护** → `data_catalog_list`（支持 `scope: connections \| sources \| all`、`connection_id`、`query` 关键词过滤与 `limit`/`cursor` 分页） |
| **上游裸元数据** | `discover_data`、`dictionary_search`、`entity_details` | 不感知行策略与字段裁剪，对绝大多数角色已封禁隐藏，与受控目录/Schema 重叠 | **废弃裸透传**，在受控围栏内由 `data_catalog_list`（`query`）与 `data_schema_get` 承接；无 `unscoped_metadata` 权限者不扩权 |
| **认证查询与模板** | `lucy_certified_route`、`lucy_report_template` | `lucy_certified_route` 已支持 `templateId`；两者在 `acl.ts` 中错归为 `Meta` | **二合一并修正归入 Data 域** → `data_template_run` |
| **结构与新鲜度读取** | `lucy_read_source`、`lucy_freshness` | 单查 `lucy_freshness` 仅返静态 YAML 时间且多耗一次 RTT；多表关联需反复单表读 | **合入 `data_schema_get`**（支持 `source` 或 `sources[]` 1~4 表批量读取＋默认内联轻量静态新鲜度，完整承接 `REQ-0278` 行受限白名单投影与 `REQ-0282` `name_kind` 物理表名消歧） |
| **明细获取双轨** | `lucy_query`（明细投影）vs `lucy_fetch_detail`（Hive 分页） | 语义聚合/主键 `rowCap` 分批与 Hive 分区快照流式游标引擎前置、内存模型完全不同 | **ADR-01 已决：`0.44` 保持双工具独立**（`data_query_run` vs `data_detail_fetch`），不混入互斥参数污染普通问数 Schema |
| **问题生命周期** | `lucy_begin_question` vs 内联 `question` 参数 | 双轨并存，独立前置开题多耗一次往返 | **ADR-02 已决**：`0.44` 优先将 `active` 口径绑定下沉至首次数据工具调用内联 `question` 切面（`canonical` 默认不暴露独立开题工具）；若特定重开路径需保留独立工具，唯一规范名为 `data_session_begin`（禁裸露 `lucy_*`），续查固定为 `data_session_continue` |
| **建模校验错位** | `sl_validate` | 归在 `DataPlane` 却不查数据，且带上游 `sl_` 前缀 | **迁入 Governance 域** → `gov_semantic_validate` |
| **概念只读碎片** | `lucy_ops_concept_list`、`show`、`summary` | 3 个只读工具仅差 `concept_id` 与视图粒度 | **三合一** → `gov_concept_get`（`view: list \| detail \| summary`） |
| **概念绑定写入** | `lucy_ops_concept_set_canonical`、`reject` | 同一绑定对象的两种状态转移，共享同一套 `preview → commit` 协议 | **二合一** → `gov_concept_binding_apply`（`action: set_canonical \| reject`，按 action 独立分授） |
| **只读探针碎片** | `runtime_status`、`publish_status`、`connection_status`、`semantic_inventory`、`skill_inventory`、`wiki_inventory` | 前三项为状态摘要，后两项为同构纯计数，唯独 `wiki_inventory` 为跨 ACL 高敏页面清单（结构异构） | **ADR-03 已决：6 合 3（同构合并、高敏分离、空参按权裁剪）** → `obs_status_get` + `obs_inventory_list`（仅 `semantic`/`skill` 纯计数）+ `obs_wiki_inventory_list`（独立 Wiki 清单）；前两者空参默认仅返回已获授域/section 并标 `ungranted_omitted` |

### 4.4 存量工具收敛映射总表（35 个 → 23 个规范工具，零项目代号）

| 能力域 | 目标规范工具名 | 读写 | 授权通道 | 承接/替代的现网工具 |
| :--- | :--- | :---: | :--- | :--- |
| **Data** | `data_catalog_list` | Read | `data_acl`（最小主能力：`lucy_catalog` 或 `connection_list`） | `lucy_catalog`、`kx_catalog`、`connection_list`（受控关键词检索吸收 `discover_data`、`dictionary_search`，无界检索权限仍独立校验） |
| **Data** | `data_schema_get` | Read | `data_acl`（最小主能力：`lucy_read_source`） | `lucy_read_source`、`lucy_freshness`（受控字段读取吸收 `entity_details`；承接 `REQ-0278`／`REQ-0282` `name_kind` 与 `sources[]` 批量读） |
| **Data** | `data_query_run` | Read | `data_acl` + Budget | `lucy_query`（含内联 `question`／`follow_up` 原话捕获与 `active` 口径绑定切面） |
| **Data** | `data_detail_fetch` | Read | `data_acl` + Budget | `lucy_fetch_detail`（Hive 分区流式游标分页，ADR-01 保持独立） |
| **Data** | `data_query_explain` | Read | `data_acl` | `lucy_explain_query` |
| **Data** | `data_template_run` | Read | `data_acl` + Budget | `lucy_certified_route`、`lucy_report_template`（修正脱离原 `Meta` 误分类） |
| **Data** | `data_session_continue` | Control | `data_acl`（预算开启且可续查时条件暴露） | `lucy_continue_question`（附：若 `active` 开题未完全内联，条件暴露兜底规范名 `data_session_begin` ← `lucy_begin_question`） |
| **Data** | `metric_search` | Read | `data_acl`（同源指标裁剪） | `v0.42` 指标发现（兼容调用别名 `lucy_metric_search`） |
| **Data** | `metric_get` | Read | `data_acl`（同源指标裁剪） | `v0.42` 指标详情（兼容调用别名 `lucy_metric_read`） |
| **Context** | `wiki_search` | Read | `context_acl` | `wiki_search` |
| **Context** | `wiki_get` | Read | `context_acl` | `wiki_read` |
| **Context** | `skill_search` | Read | `context_acl` | `lucy_skill_search` |
| **Context** | `skill_get` | Read | `context_acl` | `lucy_skill_read`（配套 `skill://` 兼容旧 `lucy-skill://` Resource URI） |
| **Governance** | `gov_semantic_validate` | Read | `data_acl` 或 `ops_grant` (`semantic`) | `sl_validate`（保持存量显式获授 `sl_validate` 角色的兼容可达） |
| **Governance** | `gov_connection_tables_apply` | Write | `ops_grant` (`governance`, 连接域) | `lucy_ops_connection_tables` |
| **Governance** | `gov_source_semantic_apply` | Write | `ops_grant` (`semantic`, 连接域) | `lucy_ops_source_import` |
| **Governance** | `gov_concept_get` | Read | `ops_grant` (`governance`) | `lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary` |
| **Governance** | `gov_concept_scan` | Write | `ops_grant` (`governance`) | `lucy_ops_concept_scan` |
| **Governance** | `gov_concept_binding_apply` | Write | `ops_grant` (`governance`, 按 action 分授) | `lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject` |
| **Observe** | `obs_status_get` | Read | `ops_grant` (ODC, 按获授 section 裁剪) | `lucy_ops_runtime_status`（`governance`）、`lucy_ops_publish_status`（`publish`）、`lucy_ops_connection_status`（`governance`） |
| **Observe** | `obs_inventory_list` | Read | `ops_grant` (ODC, 仅同构计数按获授域裁剪) | `lucy_ops_semantic_inventory`（`semantic`）、`lucy_ops_skill_inventory`（`skill`） |
| **Observe** | `obs_wiki_inventory_list` | Read | `ops_grant` (`wiki`, ODC 跨 ACL 清单隔离) | `lucy_ops_wiki_inventory`（ADR-03 独立隔离，防异构 Schema 与空参 403） |
| **Observe** | `obs_diagnose_run` | Read | `ops_grant` (`governance`) | `lucy_ops_diagnose` |

### 4.5 增量波次规范命名预留与目标版本映射（衔接在途与新建设计）

为防止后续新增需求继续产出 `lucy_ops_*` 债务，自 `v0.44.0` 起所有新增运维工具直接按本规范启用 `gov_*` / `obs_*` 命名：

| 目标版本 | 规划来源 | 资产域 | 预留规范工具名 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| **`v0.44.0`** | `REQ-0264` | `semantic` | `gov_schema_manifest_apply`、`gov_source_semantic_get` | Schema Manifest 新增表追加（封装 `P1-90`）与单表语义 YAML/overlay/历史/Diff 只读 |
| **`v0.44.0`** | `REQ-0175` (C1a) | `wiki` | `gov_wiki_content_apply`、`gov_wiki_access_apply` | Wiki 正文与访问策略受控写入（含 `OpsGrant` 精确 key/目录前缀扩展） |
| **`v0.45.0`** | `REQ-0176` (C1b) | `publish` | `gov_semantic_publish`、`obs_publish_impact_get` | 语义整批发布（受 W-B/G31/D8 门控）与发布影响面/门禁只读查询 |
| **`v0.45.0`** | `REQ-0177` (C2) | `governance` | `gov_role_apply`、`gov_row_policy_apply` | 窄包授权角色与行策略受控写入 |
| **`v0.45.0`** | `REQ-0178` (C3) | `governance` | `gov_agent_apply`、`gov_token_apply` | Agent 绑定与 Token 签发/吊销 |
| **`v0.45.0`** | `REQ-0228` 切片 C / 运维补齐 | `governance`/`skill` | `obs_canary_run`、`gov_runtime_reload`、`obs_acl_preview` | 拨测验证、受控热重载（`target: catalog \| skill`）与 ACL 决策预演 |
| **`v0.50+`** | `REQ-0265` | `skill`/`eval` | `gov_skill_apply`、`obs_eval_get`、`obs_eval_trend_get`、`gov_eval_suite_apply`、`gov_eval_run_start` | Skill 在线增删改校与 Eval 评测集读写、执行、趋势漂移监控 |

---

## 5. L3：MCP 协议原语分工（Tools / Resources / Prompts）

MCP 协议提供三大一等原语，设计上应各司其职，避免将所有能力堆叠在 `tools/list`：

| MCP 原语 | 适用场景 | 本体系中的具体承载 | URI / 命名约定 |
| :--- | :--- | :--- | :--- |
| **Tools** | 需要动态筛选、聚合计算、权限重写、外部查询或状态变更的动作 | 上述 4 大域全部核心操作（`data_*`、`wiki_search`、`skill_search`、`gov_*`、`obs_*`） | `<domain>_<resource>_<action>` |
| **Resources** | 具有稳定标识、可静态/准静态寻址的只读上下文对象，方便支持 Resource 的客户端直接挂载引用 | 1. 业务 Skill 文档（替代旧 `lucy-skill://`）<br>2. 授权 Wiki 页面<br>3. （演进）单表语义定义快照 | `skill://<domain>/<name>`<br>`wiki://<doc_id>`<br>`schema://<connection>/<schema>/<table>` |
| **Prompts** | 高频、多步骤标准化分析或运维工作流模板（可选演进，不阻塞工具层） | 如：口径核对检查清单、发布前语义自检、故障根因排查剧本 | `<domain>_<workflow_name>`（如 `obs_incident_triage`、`data_metric_reconcile`） |

> **兼容性说明**：鉴于部分 MCP 客户端对 `Resources` 支持尚不完整，`wiki_get` 与 `skill_get` 作为 Tool 继续保留，与 `wiki://` / `skill://` Resource 共享同一底层读取与对象 ACL 鉴权逻辑。

---

## 6. L4：命名契约、工具粒度准则与工程治理规范

### 6.1 命名与入参硬规范

1. **工具名范式**：`<domain>_<resource>_<action>`（域内最高频、无歧义的核心工具允许 `<domain>_<action>`），全小写 `snake_case`，长度建议 ≤ 32 字符。
2. **域与一等实体前缀白名单（4 大能力域下严格限定 6 个前缀，禁止自造前缀）**：
   - `data_` / `metric_`：**数据与指标访问域**（`metric_` 作为绑定语义源的高频一等实体保留直觉前缀，与 `data_` 同走 `data_acl` 源表裁剪）
   - `wiki_` / `skill_`：**业务知识域**（作为高频一等非结构化知识实体保留直觉前缀，走 `context_acl`）
   - `gov_`：**治理变更与静态校验域**
   - `obs_`：**运行观测、盘点、诊断与评测监控域**
   - *注*：前缀仅服务于 Agent 语义选型与人类可读分组；真实权限裁决**唯一**由注册表 `auth_policy_refs` 决定，严禁通过前缀字符串反推授权。
3. **标准动词词表（强制后置，一眼区分读写）**：
   - **只读动词**：`list`（枚举/目录）、`search`（关键词/语义检索）、`get`（单对象或聚合详情）、`explain`（本地规划解释）、`validate`（只读校验）
   - **执行动词（有计算/探测开销，副作用另行声明）**：`run`（执行查询/模板/诊断/拨测）、`fetch`（游标分页拉取）；拨测与任务执行仍按 §3.3 及既有动作合同独立授权，不按动词默认划入只读健康检查
   - **写入动词（强制走 `preview → commit`）**：`apply`（声明式创建/更新/状态变更/批量维护）、`scan`（扫描并生成候选变更）、`publish`（正式发布）、`reload`（受控热重载）、`start`（触发异步任务如 Eval Run）
4. **入参 Schema 规范**：
   - 全部**协议控制与包裹字段**（含嵌套 `targets[]` 内部控制键）统一 **`snake_case`**（如 `connection_id`、`source_name`、`sources`、`name_kind`、`enabled_tables`、`remove_schema`、`template_id`、`resume_token`、`dry_run`、`idempotency_key`、`plan_id`、`confirm_digest`）。
   - **严禁改写用户业务负载数据**：双轨兼容期的 `camelCase → snake_case` 归一化仅限注册表显式声明的协议字段白名单，**严禁**对用户传入的业务列名、筛选值、度量表达式或文档正文（如 `filters`、`dimensions`、`measures` 内的 `customerId` 等）做递归键/值转换。
   - 所有受控写工具的公共控制字段保持完全一致：`dry_run`、`idempotency_key`、`plan_id`、`confirm_digest`。

### 6.2 工具拆并黄金法则（面向 LLM 选型与安全边界）

| 决策方向 | 判定条件 | 正例 |
| :--- | :--- | :--- |
| **应当合并** | 同一资产域 + 同一权限边界 + 同为只读（或同为写）+ 仅筛选条件/返回视图不同 | `catalog` + `connection_list` → `data_catalog_list`；概念 `list/show/summary` → `gov_concept_get`；运行/发布/连接状态 → `obs_status_get` |
| **必须拆分** | ① 读与写分离（防止误授权或误触发）<br>② 授权粒度/敏感隔离边界不同<br>③ 失败恢复模型不同（无状态读 vs `preview→commit` 写）<br>④ 调用意图截然不同（避免巨型多态工具导致 Schema 臃肿、LLM 填参出错） | `gov_concept_get`（读）与 `gov_concept_binding_apply`（写）；`data_query_run`（分析）与 `data_query_explain`（无副作用规划）；`obs_inventory_list` 内部按 `asset_kind` 逐项鉴权以隔离 `wiki` |

### 6.3 单一事实源工具注册表（Single Tool Registry）规范

统一声明源派生分类、路由、控制面鉴权、前端角色编辑与协议投影；目标字段、别名映射和持久操作兼容的唯一详细合同由[REQ-0252 Spec“注册表数据合同”](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md#注册表数据合同)持有。该条仍按其Spec批准及实施状态推进，不因本次同步获运行授权。

注册接口必须表达稳定能力身份、规范名／显式别名、action／view、对象解析、能力域／执行分类、组合授权要求、执行／预算策略、版本与可见性等维度。其中：

- 必要权限采用`auth_policy_refs`组合引用，分别检查工具通道、数据范围／行列围栏、知识ACL和完整ops grant；原单值`auth_channel`不能作为完整裁决合同。权限组合规则归[权限总纲 AUTH-02／06](design-2026-12-12-permission-authorization-architecture-spec.md#6-跨通道与统一裁决流程)。
- 预算与执行采用REQ-0252的`budget_tier`／`execution_policy_ref`，区分query、metadata、none及原执行池／副作用合同；原`billed_budget`布尔草案不再作为完整预算接口。
- 注册表只声明能力要求，实际主体grant仍由原权限事实源持有；名称、能力域、模板和`read`标签不能产生授权或隐含全部动作。
- 旧工具别名须保持固定动作、授权范围和原持久操作身份；坏候选不替换已验证表。未完成迁移的profile及原合法纯MCP路径保持可达。
- 禁止新增以工具前缀字符串推断权限、域或路由的设计；存量收敛由REQ-0252分阶段承接。本文不宣称现有五处清单已完成统一。

### 6.4 能力包与角色模板治理

1. **职责与能力组合**：授权规范由[权限总纲 AUTH-01／02／07](design-2026-12-12-permission-authorization-architecture-spec.md)及其§3职责正文持有。MCP的Data、Context、Governance、Observe仅用于工具分类，模板投影须保留具体能力、动作和对象范围的表达能力，遵循同一授权合同。
2. **生产模板与演示模板物理隔离**：`kx_readonly`、`superstore_readonly`、`dev_superstore`、`guard_test`、`lucy_r1_exact_readonly` 等演示/POC 模板与生产 `ROLE_TEMPLATES` 彻底分离，移入独立 fixture 目录，仅在开发或显式演示模式下加载。

### 6.5 新增 Tool 准入评审清单（四问门槛）

未来任何需求申请新增 MCP Tool，必须先在设计评审中回答以下 4 个问题，缺一不可：

1. **角色与职责适配**：服务于 Admin／Ops／Explorer 中哪些成员的哪项职责或场景？谁能授予、实际执行范围是什么？是否保持 §3 的分授、兼岗与独立数据权限，并覆盖 DUTY-01–07 中相关正反路径？
2. **域与重叠审查**：归属于 L2 哪个能力域？能否作为现有工具的参数/视图扩展（遵循 6.2 拆并法则）？
3. **契约合规**：工具名与全量入参是否满足 L4 去项目名化与 `snake_case` 规范？写操作是否接入 `preview → commit`？只读探针是否接入 ODC 信封？
4. **原语选型**：该能力是否更适合作为 MCP `Resource`（静态/准静态对象）而非新增 `Tool`？

---

<a id="mcp-tool-names"></a>

### 6.6 工具名称与调用防错（REQ-0341）

2026-12-28 委托人确认的全局开发规范。适用于所有 Lucy MCP 工具及新增、重命名、合并、下线、改提示、改审计、改测试的变更。沿用 §6.3、ADJ-004／005 和 REQ-0252，不扩大整稿批准范围。

1. **名称唯一来源**。公开名、旧别名、动作和子视图由注册表解析。对外示例从同一声明生成或逐条校验。禁止另建业务映射表、按前缀猜权限或从日志复制调用名。内部处理器名只用于内部执行。
2. **请求可追溯**。在任何归一化前捕获线上请求名，分列标准名、内部执行名、实际会话配置和是否命中别名。单次诊断优先展示安全可证的请求名。旧记录缺证明确标注，禁止从执行名倒推。历史统计、权限、计费和幂等身份不随展示改变。
3. **调用建议可执行**。所有平台生成的可操作指引，包括初始化及降级、工具描述、示例、内置 Skill／Wiki、正常结果、空结果、错误与恢复，须与同一会话实际清单、当前有效权限及具体动作和对象一致。无法证明则不发该建议，保留可行替代或明确停止条件。依 REQ-0252 §3，在标准配置的完整、1 秒降级和集成初始化中均固定一行不超过 80 tokens 的兼容声明。无可见映射时只提醒按当前清单操作，不列具体名称。旧规程映射只解释兼容关系，旧名不能成为默认会话调用目标。不得篡改用户内容或借降级扩权。
4. **持续门禁**。每个变更在评审中说明适用面与证据。静态检查、双配置协议回归、拒绝与合法恢复、审计对照及适用真实宿主验证均为准入要求。漏检、跳测与未知原因不算通过。新增门禁实施前人工逐项核对，自动化交付后持续执行，见[验收规则](../governance/spec-and-ledger-governance.md#mcp-name-checks)。

实施字段、兼容迁移和量化用例见[独立合同](../specs/lucy-20261228-req0341-mcp-tool-names-spec.md)。本条不授权删除兼容入口或改变外部接入方式。

## 7. 有序推进路线图（Roadmap）

本规范按“**先止血定标 → 再内部收口 → 后平滑切名 → 终态清理**”四阶段有序推进，确保现网业务零中断：

| 阶段 | 目标版本 | 核心目标 | 关键动作 | 外部影响 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0：定稿冻名与 P0 无头运维先行** | `v0.42` / `v0.44.0` | 遏制命名债务增长，率先落地语义 Manifest 与 Wiki 无头运维 | 1. `v0.42` 抢救 `metric_search`/`metric_get` 并冻结新 `lucy_*` 暴露名<br>2. `v0.44.0` 落地 `REQ-0264`（`gov_schema_manifest_apply` / `gov_source_semantic_get`）与 `REQ-0175`（`gov_wiki_content_apply` / `gov_wiki_access_apply`），直接采用规范名 | 存量工具零破坏；新运维能力直接启用规范名 |
| **Phase 1：注册表内部收口**<br>*(v0.44.0 Step A，零破坏)* | `v0.44.0` | 建立单一事实源，消除前缀硬编码并对齐鉴权与双 Profile 校验 | 1. 先落地 `REQ-0200`（工具及子动作鉴权前置）与 `REQ-0205`（双 Profile 独立校验器就位）<br>2. `REQ-0252` Step A 落地声明式 `ToolRegistry` 替代 5 处分散清单，接通问询追踪／消费统计 `capability_id` 归因与 WebUI 角色工具双轨归一化<br>3. 修正 `lucy_certified_route` 归入 `DataPlane`；隔离演示角色模板（`REQ-0251` 职责分授留 `v0.45.0`） | 存量 `access.yaml` v2 原样可读；Step A 期间默认外部面零变化 |
| **Phase 2：默认规范面无感切换与治理闭环** | `v0.44.0`（Step B：MCP 默认 `canonical` 无感切换）<br>`v0.45.0`（职责分授、非 MCP 与治理闭环） | 标准 Agent 会话默认获得零代号规范工具面且 P1 问数 100% 无感；后续在 0.45 完成职责分授与配置助手 C1b/C2/C3 | 1. `v0.44.0`（`REQ-0252` Step B）：标准会话默认暴露 `canonical` 规范工具集（保留 `X-MCP-Tool-Profile: legacy` 逃生与 `tools/call` `legacy_aliases` 兼容），启用最小主能力准入＋子视图按权裁剪、`skill://` 双轨、`serverInfo.name`（`semantic-mcp-gateway`）、错误信封 `originLayer` 中性化、`instructions`（含历史规程旧名映射桥）与错误恢复回执工具名全链路同源派生，同步内置 `skills/`<br>2. `v0.45.0`：`REQ-0251` 职责分授、`REQ-0262` 非 MCP 契约与 `access.yaml` v3 兼容迁移<br>3. `v0.45.0`：落地 `REQ-0176`（前置满足后）、`REQ-0177`、`REQ-0178` 与 `REQ-0228` 切片 C | P1 问数用户零改配无感切新且减少前置 RTT；旧脚本/规程零断路 |
| **Phase 3：高阶域扩展与终态收敛** | `v0.50+` | 释放 Skill/Eval 全域并清理历史包袱 | 1. 落地 `REQ-0265`（Skill 写入 `gov_skill_apply` 与 Eval 全域 `obs_eval_*` / `gov_eval_*`）<br>2. 审计确认旧名调用归零后下线 `legacy_aliases` 与冗余旧工具 | 协议面收敛至高内聚标准工具集 |

---

## 8. 已拍板的 4 个架构决策点（ADR Checkpoints，2026-12-17 确认）

**裁定效力**：2026-12-12 委托人批准职责分工（正文归权限与授权总纲§3）；2026-12-17 委托人确认 `v0.44.0` MCP 工具重组与 P1 问数无感升级审阅结论，拍板锁定以下 4 项 ADR（已登记 [ADJ-004](../governance/arch-decisions.md)／[ADJ-005](../governance/arch-decisions.md)），作为下位 Spec（`REQ-0252`／`REQ-0200`／`REQ-0205`）的设计约束（不直接构成运行代码开发口令）：

1. **ADR-01（明细取数边界 — 已决：保持双工具独立）**：`v0.44.0` 保持 `data_query_run`（语义层聚合与 `rowCap` 主键分批）与 `data_detail_fetch`（原 `lucy_fetch_detail`，Hive 分区快照流式 `resume_token`／`batch_id` 游标）作为两个独立规范工具注册，禁止在 `0.44` 混入互斥参数组污染普通问数 Schema；当 `data_query_run` 命中配置了大表明细源的截断上限时，通过回执结构化指引平滑引导切换 `data_detail_fetch`。
2. **ADR-02（预算续查与意图登记 — 已决：优先内联下沉，严禁 `canonical` 残留 `lucy_*`）**：`v0.44.0` 优先将 `active` 问题类型口径绑定（Question Type Binding）下沉至会话内首次数据工具调用携带内联 `question` 参数的网关中间件，使 `canonical` profile 默认不暴露独立开题工具（为 P1 省去每次开题 1 次 RTT），`r1-frozen-v1` 与 `legacy` profile 完整保留 `lucy_begin_question`；若实施期核实特定 `active` 预算重开路径必须保留独立开题入口，则唯一允许的规范名为 `data_session_begin`（条件暴露），严禁在 `canonical` 暴露 `lucy_begin_question`。预算续查工具固定为 `data_session_continue`（开启预算且可续查时条件暴露）。
3. **ADR-03（探针聚合粒度 — 已决：同构合并、异构高敏分离、空参按已授裁剪）**：现网 6 个状态／库存只读探针收敛为 **3 个规范工具**：`obs_status_get`（运行／发布／连接状态）、`obs_inventory_list`（仅合并同构纯计数探针 `semantic`＋`skill`）与独立的 `obs_wiki_inventory_list`（跨 ACL 页面级元数据清单，严格绑定 `wiki` 域 `ops` grant）。`obs_status_get` 与 `obs_inventory_list` 在未传筛选参数（空参）时，**默认仅返回当前身份 `allow.ops` 已获授的 sections／asset_kinds**，并在 ODC `coverage_status` 中如实标注 `ungranted_omitted`（不因空参触发整批 403 逼迫模型盲猜权限；显式点名未获授项时才按 `REQ-0200` 返回 `ops_not_granted`）。
4. **ADR-04（系统标识与非 MCP 契约去项目名范围 — 已决：按 Agent 显性可见面切分 `0.44` 与 `0.45`）**：`v0.44.0` 的 [REQ-0252](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) 承接全部 MCP 协议显性契约——工具名、Resource URI（`skill://` 双轨兼容 `lucy-skill://`）、`serverInfo.name`（`semantic-mcp-gateway`）、`instructions`（含历史规程旧名映射桥）与运行时错误／预算／歧义恢复回执（`next_step`／`recovery`／`feedback.next_tools`）按会话 profile 同源派生、**MCP 工具错误信封层标识中性化（`originLayer: "mcp_gateway"`、`kind: "gateway_*"`）**及仓库内置 `skills/` 规范名同步；系统内置角色 ID（`lucy_admin` → `system_catalog_explorer` 等）、内置遥测连接 ID（`lucy-ops` → `platform-telemetry`）、Eval YAML 协议头、HTTP 头／Cookie 与编译内部列保留在 `v0.45.0` 姊妹合同 [REQ-0262](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) 随 `access.yaml` v3 双读迁移落地。

## v0.11 影响面三清单（2026-12-28）

- 新增 §6.6 四项开发约束，REQ-0341 承接。
- 变更开发入口、审计取证及验收责任。REQ-0252／0260 覆盖协议投影，REQ-0278／0282／0338 覆盖权限与来源恢复。既有合同及历史判定保留，新增检验独立登记。[影响复核](../reviews/2026-12-28-req0341-independent-review.md)。
- 废止项为空。保留 ADJ-004 映射桥与旧客户端兼容、ADJ-005 粒度和既有错误协议。

## v0.10 影响面三清单（2026-12-17）

| 类别 | 契约 | 受影响 REQ 与动作 |
|---|---|---|
| 新增 | 1. 独立探针规范名 `obs_wiki_inventory_list`（自 `obs_inventory_list` 拆出隔离）及条件兜底规范名 `data_session_begin`；<br>2. `canonical` 会话默认路由＋可选 `X-MCP-Tool-Profile: legacy` 逃生契约＋`instructions` 历史规程旧名映射桥；<br>3. `data_catalog_list` 关键词 `query`/分页参数与 `data_schema_get` `sources[]` 批量读＋`name_kind` 承接 | 更新 `REQ-0252`、`REQ-0200`、`REQ-0205` Spec／Plan、`v0.44.0-scope.md`、`product-architecture-framework.md` 并登记 `ADJ-004`／`ADJ-005` |
| 变更 | 1. §6.1 白名单正式纳入 `metric_`（6 个标准前缀）；<br>2. 同源派生范围由仅 `initialize instructions` 扩展至全响应面（含 `next_step`/`recovery`/`feedback.next_tools`）；<br>3. MCP 错误信封 `originLayer`/`kind` 去代号自 `REQ-0262`（`0.45`）提档并入 `REQ-0252`（`0.44`）；<br>4. 存量 `access.yaml` 合并工具采用「最小主能力准入＋子视图按权裁剪」 | 同步更新 `REQ-0252`、`REQ-0262` 边界说明、`REQ-0200` 多态子动作鉴权前置与 `REQ-0205` 正交代表格矩阵 |
| 废止 | 废止“将 `wiki_inventory` 混入纯计数 `obs_inventory_list`”及“在 `canonical` profile 下残留未改名 `lucy_begin_question`”的旧过渡设想 | 由 ADR-02／ADR-03（`ADJ-005`）正式替代 |

## v0.9 影响面三清单（2026-12-17）

| 类别 | 契约 | 受影响 REQ 与动作 |
|---|---|---|
| 新增 | 无新增工具或协议契约 | 仅调整发版列车排期归属 |
| 变更 | MCP 工具注册表、统一分类去代号、鉴权顺序与双 Profile 校验目标版本由 `v0.45.0` 提前至 `v0.44.0`；同日对齐无头运维先行项 `REQ-0264`／`REQ-0175` 自 `v0.43.0` 推迟至 `v0.44.0` | `REQ-0252`、`REQ-0200`、`REQ-0205` 及其 Spec／Plan／需求条目、`v0.44.0-scope.md`、`v0.45.0-scope.md`、`v0.50.0-scope.md`、能力图谱与全仓索引同步更新；`REQ-0262` 与 `REQ-0251` 仍留 `v0.45.0`；`REQ-0264`／`REQ-0175` 维持原草案阶段，不改变授权边界 |
| 废止 | 无 | 无 |

## v0.8 影响面三清单（2026-12-13）

按 [产品架构框架 §1](../roadmap/lucy-20261212-product-architecture-framework.md) 与 [DEVELOPMENT 落盘清单第 24 条](../governance/DEVELOPMENT.md)，总纲每轮修订必须登记新增／变更／废止契约及受影响 REQ：

| 类别 | 契约 | 受影响 REQ 与动作 |
|---|---|---|
| 新增 | `v0.43.0` 新增 `gov_schema_manifest_apply`（封装 `P1-90` Schema Manifest 新增表追加）与 `gov_source_semantic_get`（单表语义只读）；`v0.50+` 独立立项 `REQ-0265`（`gov_skill_apply` 与 Eval 全域） | 新建 `REQ-0264`（`v0.43.0`）与 `REQ-0265`（`v0.50+`）Spec／Plan；`v0.43.0-scope.md` 与 `v0.50.0-scope.md` 同步挂车 |
| 变更 | 运维无头能力按 `v0.43.0 / v0.45.0 / v0.50+` 重排版本归属；`REQ-0175`（Wiki MCP）自 `v0.45.0` 提档至 `v0.43.0` 并直接启用 `gov_wiki_content_apply`／`gov_wiki_access_apply` 规范名 | 更新 `REQ-0175`、`REQ-0182`、`v0.43.0-scope.md`、`v0.45.0-scope.md` 及 OPS 能力地图；`REQ-0176`（整批发布）保持 `v0.45.0` 与 W-B/G31/D8 硬前置不变 |
| 废止 | 本轮无新增废止契约 | 存量 `lucy_ops_source_import`（`REQ-0161` S5）保持原名运行，待 `v0.45.0` `REQ-0252` 统一双轨兼容 |

## v0.7 影响面三清单（2026-12-12，历史留存）

| 类别 | 契约 | 受影响 REQ 与动作 |
|---|---|---|
| 新增 | 指标发现规范暴露名 `metric_search`／`metric_get`（§4.4 Context 行） | `REQ-0242` SC-14、`REQ-0260` SC-06 已同批增补抢救合同；`REQ-0252` Phase 1 注册表纳管（注册表数据合同已登记） |
| 变更 | `initialize` `serverInfo.name` 中性化（`lucy-mcp-proxy` → `semantic-mcp-gateway`）；`instructions` 工具名按会话 profile（`canonical`／`legacy`）从注册表同源派生（§2.2） | 归 `REQ-0252`（ADR-04；裁定 [ADJ-001](../governance/arch-decisions.md)）；`REQ-0260` 在 0.42 将存量 `serverInfo` 原样冻结并写明不在其出口；0.42 指引保持存量工具名（`REQ-0260` 主路径红线） |
| 废止 | 本轮无新增废止契约 | 存量 `lucy_metric_*` 暴露名退场由 `REQ-0242` SC-14 承接；`lucy-skill://` 迁移由 `REQ-0252` Phase 2／3 承接，均无需本轮动作 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- **系统运维职责包**：面向健康、运行状态、脱敏技术诊断及明确获授动作的职责组合；设计与未来 UI 主称均使用全称。
- **数据治理职责包**：面向连接数据范围、语义、指标、知识及质量治理的职责组合；设计与未来 UI 主称均使用全称。

两者均不新增站点角色、登录枚举或仅凭包名生效的 grant；禁止简称为“系统管理员角色”“数据管理员角色”从而与 Admin／Ops／Explorer 混淆，禁止“Admin 默认全 Ops”“IT 部署者默认 Admin”“治理人员默认全库”等扩权文案。本文无 WebUI DOM 变更；未来展示工具名、ID、路径及专业英文时沿用术语标准的翻译防御。

## 修订记录

| 版本 | 日期 | 变更与授权边界 |
|---|---|---|
| v0.11-draft | 2026-12-28 | 新增 §6.6 和影响清单，限 REQ-0341 全局规范。 |
| v0.10-draft | 2026-12-17 | 按委托人确认的架构与产品审阅裁决（`ADJ-004`／`ADJ-005`）拍板 ADR-01～04、补齐 `metric_` 前缀白名单、明确标准会话默认 `canonical` profile 与 `instructions` 历史规程映射桥、将错误恢复回执工具名同源派生与 MCP 错误信封 `originLayer` 中性化纳入 `v0.44.0` `REQ-0252`，并增补 `data_catalog_list`／`data_schema_get` 提速与 `0.43` `REQ-0278`／`REQ-0282` 承接规则；同日对齐无头运维先行项 `REQ-0264`／`REQ-0175` 自 `v0.43.0` 推迟至 `v0.44.0`。维持文档设计态，无运行代码改动 |
| v0.9-draft | 2026-12-17 | 按委托人确认将 MCP 工具去代号与统一注册表／分类／鉴权顺序／双 Profile 校验套件（`REQ-0252`／`REQ-0200`／`REQ-0205`）统一自 `v0.45.0` 提前至 `v0.44.0`；并批准将无头运维先行项 `REQ-0264`／`REQ-0175` 自 `v0.43.0` 推迟至 `v0.44.0`。姊妹合同 `REQ-0262` 与职责分授 `REQ-0251` 仍留 `v0.45.0`；仅文档归属与排期同步，维持 S1 草案，无运行代码开发授权 |
| v0.8-draft | 2026-12-13 | 承接委托人批准的无头运维分期架构切分：基线升级至 `v0.42.0`；补入 `v0.43.0` Schema Manifest 新增表追加与单表语义只读（`REQ-0264`）及提档 Wiki MCP（`REQ-0175`，直接启用 `gov_*` 规范名）；`v0.45.0` 承接平台底座与 C1b/C2/C3 闭环；`v0.50+` 承接 Skill 维护与 Eval 全域（`REQ-0265`）；仅文档优化与起草，无运行代码开发授权 |
| v0.7-draft | 2026-12-12 | 承接委托人批准的 `0.42`／`0.43`／`0.45` 去代号演进方案：补入 `v0.42` 指标发现规范工具 `metric_search`／`metric_get`，明确协议层与 `branding.yaml` 正交隔离、`initialize` `serverInfo` 中性化与 `instructions` 按会话协商 profile 同源渲染工具名，并将 ADR-04 与 `v0.45.0` 姊妹合同 REQ-0262 对齐；仅文档优化，无运行授权变更 |
| v0.6-draft | 2026-12-12 | REQ-0258：按已批准计划与roadmap架构框架迁出职责正文，保留原锚点与批准记录；注册表接口改引用REQ-0252的组合授权及分档预算。整稿待决ADR与未实施边界不变 |
| v0.1-draft | 2026-12-11 | 初版 L0–L4 总纲草案，供架构评审与逐层拍板 |
| v0.2-draft | 2026-12-12 | 委托人批准新的职责分工并授权设计落盘：保留三档，Ops 下两职责包可分授／兼岗，Admin 与业务数据范围独立，Agent 原型降为场景模板；同步域／模板准入及 DUTY-01–07。登记 REQ-0251；其余 ADR 待决，未授权运行开发，未实现 WebUI 职责隔离 |
| v0.3-draft | 2026-12-12 | 按委托人要求补充张三／李四／王五的企业分工、六个工作故事、DUTY 验收映射及十二个 CIO 典型问答；说明基础设施特权、模型数据流、审计和实施进度的实际边界。不新增工具、角色、审批制度或运行开发授权 |
| v0.4-draft | 2026-12-12 | 按委托人明确的四类核心用户重排企业应答：CIO 关注权限／安全，系统运维关注部署／升级／可用性，数据部门 Ops 关注维护范围／工作量，Explorer 关注任务／体验价值。增加赵六的业务故事、部署升级故事，形成八个工作故事、四组十六项异议回应、Ops 三阶段工作清单及四类价值证据；不改角色或运行权限 |
| v0.5-draft | 2026-12-12 | 按委托人批准优化P0／P1下位Spec套件；建立六组独立合同并标记v0.45.0计划，保留已实现基线；本次不实现、不做UAT。 |
