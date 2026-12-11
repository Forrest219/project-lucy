# MCP 能力体系架构设计规范（L0–L4 总纲）

| 元数据 | 内容 |
| :--- | :--- |
| 文档名称 | MCP 能力体系架构设计规范（L0–L4 总纲） |
| 文档类型 | Architecture & Governance Specification（顶层体系设计） |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-11 |
| 仓库基线 | `project-lucy` `v0.41.1`（分支 `lucy-v0.41`） |
| 关联文档 | `webui/docs/00-product-terminology-standard.md`；`docs/governance/user-personas.md`；`docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md`；`docs/design/design-2026-12-11-ops-agent-read-cud-capability-map.md` |
| 输出位置 | `docs/design/design-2026-12-11-mcp-capability-architecture-spec.md` |
| 状态 | **草稿（供架构评审与逐层拍板）。不构成开发授权；未修改任何运行代码或配置。** |

---

## 1. 背景、定位与现状基线

### 1.1 为什么要做顶层体系设计

MCP（Model Context Protocol）工具集是本系统面向外部 Agent 的核心产品形态。随着业务问数、业务知识（Wiki / Skill）、语义治理与运维探针能力持续叠加，当前暴露面已增长至 **41 个已登记工具（35 个活跃 + 6 个永久封禁）**，暴露出四类结构性问题：

1. **与暂定项目名强耦合**：35 个活跃工具中有 **27 个**硬编码 `lucy_` 前缀，另混杂客户前缀（`kx_catalog`）与上游语义层前缀（`sl_validate`）；更深层的问题在于 `acl.ts`、`mcp-proxy.ts`、`ops-tools.ts` 中存在大量 `startsWith("lucy_")` / `startsWith("lucy_ops_concept_")` 逻辑分支，系统角色 ID（`lucy_admin`、`lucy_ops_reader`）、内置连接 ID（`lucy-ops`）及 Resource URI（`lucy-skill://`）均与暂定项目名深度绑定。
2. **命名与入参规范分裂**：动宾（`lucy_read_source`）、宾动（`wiki_search`）、纯名词（`lucy_catalog`）混用；甚至在同一工具的输入 Schema 内，`targets[]` 字段使用 `camelCase`（`connectionId`、`enabledTables`），顶层字段使用 `snake_case`（`dry_run`、`idempotency_key`）。
3. **能力重叠与分类错位**：存在 100% 重复工具（`kx_catalog` === `lucy_catalog`）、严格子集（`connection_list` ⊂ `lucy_catalog`、`lucy_report_template` ⊂ `lucy_certified_route`）、上游无界透传冗余（`discover_data` / `dictionary_search` / `entity_details`），且实际执行查数并扣减预算的认证路由工具被错归为 `Meta`。
4. **多源清单漂移与粒度分裂**：工具清单分散在 `acl.ts`、`control-plane.ts`、`mcp-proxy.ts`、`admin/mcp-tools.ts`、`rolePermissionDraft.ts` 5 处，已出现漂移（`admin/mcp-tools.ts` 缺失 `lucy_fetch_detail` 及全部 7 个探针工具）；控制面部分工具高度聚合，部分又过度碎片化（概念 6 工具、探针 7 工具）。

### 1.2 与现有设计文档的关系

- 本文档为**上位总纲（L0–L4）**，定义全平台 MCP 能力面的顶层定位、角色模型、能力域划分、原语分工、去项目名化命名契约、拆并法则与准入治理。
- `design-2026-12-11-ops-agent-read-cud-capability-map.md` 等专项规划为**下位域设计**，其后续波次（如 `REQ-0175~0178`、`REQ-0228` 切片 C、`eval` 质量评测域）在进入开发前，均须遵循本文档定义的命名、分层与注册表契约。

---

## 2. L0：产品定位、协议边界与安全红线

### 2.1 核心定位

对外面向 Agent 时，本 MCP Server 的定位是**受控的企业语义数据与治理网关（Controlled Semantic Data & Governance Gateway）**，而非“通用数据库代理”或“WebUI 菜单的一对一映射”：

- **对消费侧 Agent**：提供统一口径、行/列级安全受控、结果可验证的数据分析与业务知识检索能力。
- **对治理与运维侧 Agent**：提供声明式、可预演（`preview → commit`）、强幂等、可审计的配置变更、运行观测与质量回归能力。

### 2.2 品牌与协议解耦原则（硬约束）

> **原则：品牌归挂载层，语义归协议层。**

1. **项目名止步于 Server 挂载层**：暂定项目名（`lucy`）及未来正式产品名，仅出现在部署端点、MCP 客户端配置中的 `serverName`（Namespace）与文档说明中；MCP 客户端原生支持按 Server 隔离工具命名空间。
2. **协议内全面去品牌化**：
   - 工具名（`tools/list`）禁止出现项目名（`lucy_`）、客户/项目代号（`kx_`）或底层引擎代号（`sl_`）。
   - MCP Resource URI 禁止绑定项目名（`lucy-skill://` → 通用域协议头 `skill://`）。
   - 系统内置角色 ID、内置遥测连接 ID、标准错误码语义均采用行业中性命名，确保未来产品更名时**零协议破坏、零 Agent Prompt 失效、零权限配置重写**。

### 2.3 永久安全红线（`AbsoluteDeny` 与非目标）

以下能力无论权限如何配置，均**永久不向 MCP 协议开放**（代码级 fail-closed 基线）：

1. **底层数据绕过红线（`AbsoluteDeny`）**：直接 SQL 执行（`sql_execution`、`sql_dialect_notes`）、未受控语义层裸接口（`sl_query`、`sl_read_source`）、上游内部记忆写入（`memory_ingest`、`memory_ingest_status`）。
2. **高危发权与站点账户红线**：系统 `bootstrap`、WebUI 人类管理员账号与口令管理、`allow.ops` 首次授予或越权扩权、宽包全启用表授权（须由人类 Owner 在 WebUI 显式确认）。
3. **凭证明文与宿主机红线**：数据库口令与 `.ktx/secrets/*` 明文读取、Token 明文落盘日志、容器编排/卷备份/镜像升级等宿主机特权运维。

---

## 3. L1：Agent 角色模型与三轴权限正交体系

### 3.1 三轴正交原则

系统严格区分三个正交维度，防止人权与机权混同：

1. **人类用户画像（User Personas）**：问数方 / 治理方 / 运维方 / 管理层（描述业务诉求，不直接参与鉴权）。
2. **站点角色（Site Roles）**：WebUI 人类账号身份（`owner` / `operator` / `explorer`），**不自动附带任何 MCP 调用权限**。
3. **Agent 授权角色（Access Roles）**：`access.yaml` 中声明的机器身份权限契约，决定某个 Agent Token 能看到哪些 MCP 工具、能访问哪些资产与数据行。

### 3.2 四类标准 Agent 原型（+ 1 个演进预留位）

自顶向下规划，MCP 对外服务 4 类核心 Agent 原型（及 1 类随 `eval` 域成熟后可独立拆分的评测原型）：

| Agent 原型 | 目标场景 | 读写特征 | 核心能力域 | 资产与安全边界 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 业务问数 Agent**<br>*(Business Analyst)* | 围绕指定业务主题查指标、做归因、出标准报表 | 纯只读（高频） | `Data` + `Context` | 显式表清单（`names`）+ 行级策略 + 字段裁剪 + Wiki/Skill 对象 ACL |
| **2. 全域探索 Agent**<br>*(Catalog / Telemetry Explorer)* | 跨主题业务探索、经营全景分析、平台用量审计 | 纯只读（高频） | `Data` + `Context` | `catalog_bound`（全业务启用表，或仅绑定 `platform-telemetry` 遥测连接） |
| **3. 语义治理 Agent**<br>*(Semantic & Config Operator)* | 维护连接启用表、导入/校验/发布语义、维护口径概念与知识 | 读 + 受控写（低频高危） | `Governance`（+ 按需 `Context`） | 仅经 `allow.ops` 授权；按连接与 `asset_kind` 逐对象匹配；强制 `preview → commit` |
| **4. 平台运维 Agent**<br>*(Platform Observer & SRE)* | 实例健康巡检、资产盘点、故障链路诊断、受控运维动作 | 只读探针为主（+ 可选低危运维动作） | `Observe`（+ 可选受控运维动作） | 实例级只读授权；默认隔离跨 ACL 敏感资产（如 `wiki` 盘点须显式单独授予） |
| **5. 质量评测 Agent（预留）**<br>*(Quality Evaluator)* | 运行回归评测集、监控口径漂移、审定安全评测样本 | 读 + 评测域写 | `Observe(Eval)` + `Governance(Eval)` | 仅限 `asset_kind: eval`，与生产业务配置写权限隔离 |

### 3.3 角色授权三元组与系统角色标准命名

每个 Agent 角色均由 **「能力包（Capability Pack）× 资产范围（Asset Scope）× 数据围栏（Guardrail）」** 声明式组合，不再要求管理员手工勾选几十个零散工具名。

系统内置/标准模板角色同步去项目名化：

| 现网角色 / 标识 | 目标标准标识（去项目名） | 定位说明 |
| :--- | :--- | :--- |
| `lucy_admin` | `system_catalog_explorer` | 系统内置：全启用表探索角色（业务全连接 `catalog_bound`，不含遥测与 `ops`） |
| `lucy_ops_reader` | `system_usage_analyst` | 系统内置：平台用量分析角色（仅绑定 `platform-telemetry` 连接） |
| `lucy_config` | `template_config_operator` | 标准模板：连接与语义配置治理助手（纯 `allow.ops`） |
| `lucy_ops_probe_reader` | `template_ops_observer` | 标准模板：运维只读探针角色（不含 `wiki` 资产盘点） |
| 连接 `lucy-ops` | `platform-telemetry` | 内置运维统计 SQLite 连接 |

---

## 4. L2：能力域架构、正交切面与存量收敛

### 4.1 四大能力域划分

将所有对外 MCP 能力划分为 **4 个边界清晰、权限通道互斥的能力域**：

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     MCP Capability Architecture (L2)                    │
├───────────────────┬───────────────────┬─────────────────┬───────────────┤
│  1. Data          │  2. Context       │  3. Governance  │  4. Observe   │
│  数据访问域        │  业务知识域        │  治理变更域      │  运行观测域    │
│  (data_*)         │  (wiki_*/skill_*) │  (gov_*)        │  (obs_*)      │
├───────────────────┼───────────────────┼─────────────────┼───────────────┤
│ • 受控目录发现     │ • Wiki 检索与读取  │ • 语义静态校验   │ • 运行/发布/   │
│ • 结构/口径/新鲜度 │ • Skill 检索与读取 │ • 连接表范围变更 │   连接状态探针 │
│ • 受控语义查询     │ • MCP Resources   │ • 语义导入/回滚  │ • 分域资产盘点 │
│ • 大表全量明细分页 │   URI 直接寻址    │ • 概念注册表治理 │ • 请求因果诊断 │
│ • 查询规划与解释   │                   │ • [增量] 发布/   │ • [增量] Eval  │
│ • 认证报表模板执行 │                   │   权限/知识写入  │   质量与漂移   │
├───────────────────┴───────────────────┴─────────────────┴───────────────┤
│ 平台正交切面：统一鉴权与行/列围栏 │ Preview→Commit 幂等闸门 │ ODC/可验证信封 │
└─────────────────────────────────────────────────────────────────────────┘
```

### 4.2 下沉到平台层的四大正交切面

为防止协议面膨胀、降低 LLM 编排负担，以下横切机制应作为**平台基础设施与统一响应信封**沉淀，而非拆成碎工具暴露给模型：

1. **权限与数据围栏切面**：表白名单、行级过滤谓词强制注入、敏感字段裁剪、未授权对象不可见（fail-closed）。
2. **受控写入状态机切面**：所有 `gov_*` 写工具共享同一套 `dry_run: true`（生成 `plan_id` + `confirm_digest` + Diff 摘要）→ 真实提交（校验 `idempotency_key` + 写前/后锁双重权威复核）合同。
3. **会话与查询预算切面**：问题意图（`question`）优先通过查询工具内联参数捕获，逐步淘汰独立前置登记步骤；预算超限由结构化错误码与单一续查口收敛。
4. **诚实披露与可验证性切面**：数据查询统一返回 `answer_verifiability`（口径/截断/过滤证明）；运维只读探针统一返回 ODC 信封（`read_state` / `as_of` / `coverage_status` / `stale`，遵循“未知 ≠ 0、不可读 ≠ 正常”）。

### 4.3 现网工具重叠度与规范性裁决表

对现网 35 个活跃工具进行逐组重叠评估与处置裁决：

| 重叠/问题组 | 涉及现网工具 | 诊断结论 | 架构裁决 |
| :--- | :--- | :--- | :--- |
| **目录发现** | `lucy_catalog`、`kx_catalog`、`connection_list` | `kx_catalog` 与 `lucy_catalog` 100% 重复；`connection_list` 为严格真子集 | **三合一** → `data_catalog_list`（支持 `scope: connections \| sources \| all`） |
| **上游裸元数据** | `discover_data`、`dictionary_search`、`entity_details` | 不感知行策略与字段裁剪，对绝大多数角色已封禁隐藏，与受控目录/Schema 重叠 | **废弃透传**，将关键词检索能力吸收进 `data_catalog_list` / `data_schema_get` |
| **认证查询与模板** | `lucy_certified_route`、`lucy_report_template` | `lucy_certified_route` 已支持 `templateId`；两者且在 `acl.ts` 中错归为 `Meta` | **二合一并修正归入 Data 域** → `data_template_run` |
| **新鲜度读取** | `lucy_freshness` | 仅返回 YAML `mtime`（`physicalDataUpdatedAt: null`），单列工具价值薄 | **合入 `data_schema_get` 与查询回执元数据**（未来接入真实分区水位时再按需独立） |
| **明细获取双轨** | `lucy_query`（明细投影）vs `lucy_fetch_detail`（Hive 分页） | 两套明细心智与分页机制，且 `lucy_fetch_detail` 靠代理隐式注入 | **短期显式注册并明确分工**（`data_query_run` vs `data_detail_fetch`）；**中期统一为服务端游标分页** |
| **问题生命周期** | `lucy_begin_question` vs 内联 `question` 参数 | 双轨并存，且 `lucy_begin_question` 在 `tools/list` 动态隐藏造成模型困惑 | **逐步下线 `lucy_begin_question`**，保留预算逃生阀 `data_session_continue`（仅开启预算时按需暴露） |
| **建模校验错位** | `sl_validate` | 归在 `DataPlane` 却不查数据，且带上游 `sl_` 前缀 | **迁入 Governance 域** → `gov_semantic_validate` |
| **概念只读碎片** | `lucy_ops_concept_list`、`show`、`summary` | 3 个只读工具仅差 `concept_id` 与视图粒度 | **三合一** → `gov_concept_get`（支持列表/摘要/单条详情） |
| **概念绑定写入** | `lucy_ops_concept_set_canonical`、`reject` | 同一绑定对象的两种状态转移，共享同一套 `preview → commit` 协议 | **二合一** → `gov_concept_binding_apply`（`action: set_canonical \| reject`） |
| **只读探针碎片** | `runtime_status`、`publish_status`、`connection_status`、`semantic_inventory`、`skill_inventory`、`wiki_inventory` | 6 个探针共享同一 ODC 底座，名称冗长且造成工具数膨胀 | **按授权边界收敛为 2 个**：`obs_status_get`（运行/发布/连接状态）+ `obs_inventory_list`（按 `asset_kind` 逐项校验 `allow.ops`，保留 `wiki` 跨 ACL 隔离） |

### 4.4 存量工具收敛映射总表（35 个 → 20 个，中期目标 18 个）

| 能力域 | 目标规范工具名 | 读写 | 授权通道 | 承接/替代的现网工具 |
| :--- | :--- | :---: | :--- | :--- |
| **Data** | `data_catalog_list` | Read | `data_acl` | `lucy_catalog`、`kx_catalog`、`connection_list`、`discover_data`、`dictionary_search` |
| **Data** | `data_schema_get` | Read | `data_acl` | `lucy_read_source`、`lucy_freshness`、`entity_details` |
| **Data** | `data_query_run` | Read | `data_acl` + Budget | `lucy_query`（含内联 `question` 意图登记） |
| **Data** | `data_detail_fetch` | Read | `data_acl` + Budget | `lucy_fetch_detail`（中期可并入 `data_query_run` 游标） |
| **Data** | `data_query_explain` | Read | `data_acl` | `lucy_explain_query` |
| **Data** | `data_template_run` | Read | `data_acl` + Budget | `lucy_certified_route`、`lucy_report_template` |
| **Data** | `data_session_continue` | Control | `data_acl`（条件暴露） | `lucy_continue_question`（替代 `lucy_begin_question` 的会话续查需求） |
| **Context** | `wiki_search` | Read | `context_acl` | `wiki_search` |
| **Context** | `wiki_get` | Read | `context_acl` | `wiki_read` |
| **Context** | `skill_search` | Read | `context_acl` | `lucy_skill_search` |
| **Context** | `skill_get` | Read | `context_acl` | `lucy_skill_read` |
| **Governance** | `gov_semantic_validate` | Read | `ops_grant` (`semantic`) | `sl_validate` |
| **Governance** | `gov_connection_tables_apply` | Write | `ops_grant` (`governance`) | `lucy_ops_connection_tables` |
| **Governance** | `gov_source_semantic_apply` | Write | `ops_grant` (`semantic`) | `lucy_ops_source_import` |
| **Governance** | `gov_concept_get` | Read | `ops_grant` (`governance`) | `lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary` |
| **Governance** | `gov_concept_scan` | Write | `ops_grant` (`governance`) | `lucy_ops_concept_scan` |
| **Governance** | `gov_concept_binding_apply` | Write | `ops_grant` (`governance`) | `lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject` |
| **Observe** | `obs_status_get` | Read | `ops_grant` (ODC) | `lucy_ops_runtime_status`、`lucy_ops_publish_status`、`lucy_ops_connection_status` |
| **Observe** | `obs_inventory_list` | Read | `ops_grant` (ODC, 按域隔离) | `lucy_ops_semantic_inventory`、`lucy_ops_skill_inventory`、`lucy_ops_wiki_inventory` |
| **Observe** | `obs_diagnose_run` | Read | `ops_grant` (`governance`) | `lucy_ops_diagnose` |

### 4.5 未来增量波次的新规范命名预留（衔接在途设计）

为防止后续新增需求继续产出 `lucy_ops_*` 债务，所有在途及规划中的新能力直接按本规范预留命名：

| 规划来源 | 资产域 | 预留规范工具名 | 说明 |
| :--- | :--- | :--- | :--- |
| `REQ-0175` (C1a) | `wiki` | `gov_wiki_content_apply`、`gov_wiki_access_apply` | Wiki 正文与访问策略受控写入 |
| `REQ-0176` (C1b) | `publish` | `gov_semantic_publish`、`obs_publish_impact_get` | 语义整批发布与发布影响面/门禁只读查询 |
| `REQ-0177` (C2) | `governance` | `gov_role_apply`、`gov_row_policy_apply` | 窄包授权角色与行策略受控写入 |
| `REQ-0178` (C3) | `governance` | `gov_agent_apply`、`gov_token_apply` | Agent 绑定与 Token 签发/吊销 |
| `REQ-0228` 切片 C | `governance`/`skill` | `obs_canary_run`、`gov_runtime_reload` | 拨测验证与受控热重载（`target: catalog \| skill`） |
| OPS Wave 2 补齐 | `semantic`/`skill` | `gov_source_semantic_get`、`gov_skill_apply`、`obs_acl_preview` | 单表语义详情/历史/Diff、Skill 写入、ACL 决策预演 |
| OPS Wave 3 (`eval`) | `eval` | `obs_eval_get`、`obs_eval_trend_get`、`gov_eval_suite_apply`、`gov_eval_run_start` | 评测集读写、评测执行与漂移监控 |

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
2. **域前缀白名单（仅限 4 域，禁止自造前缀）**：
   - `data_`：数据访问域
   - `wiki_` / `skill_`：业务知识域（作为高频一等实体保留直觉前缀）
   - `gov_`：治理变更与静态校验域
   - `obs_`：运行观测、盘点、诊断与评测监控域
3. **标准动词词表（强制后置，一眼区分读写）**：
   - **只读动词**：`list`（枚举/目录）、`search`（关键词/语义检索）、`get`（单对象或聚合详情）、`explain`（本地规划解释）、`validate`（只读校验）
   - **执行动词（只读但有计算/探测开销）**：`run`（执行查询/模板/诊断/拨测）、`fetch`（游标分页拉取）
   - **写入动词（强制走 `preview → commit`）**：`apply`（声明式创建/更新/状态变更/批量维护）、`scan`（扫描并生成候选变更）、`publish`（正式发布）、`reload`（受控热重载）、`start`（触发异步任务如 Eval Run）
4. **入参 Schema 规范**：
   - 全部字段（含嵌套 `targets[]` 内部字段）统一 **`snake_case`**（如 `connection_id`、`source_name`、`enabled_tables`、`remove_schema`、`template_id`、`resume_token`、`dry_run`、`idempotency_key`、`plan_id`、`confirm_digest`）。
   - 所有受控写工具的公共控制字段保持完全一致：`dry_run`、`idempotency_key`、`plan_id`、`confirm_digest`。

### 6.2 工具拆并黄金法则（面向 LLM 选型与安全边界）

| 决策方向 | 判定条件 | 正例 |
| :--- | :--- | :--- |
| **应当合并** | 同一资产域 + 同一权限边界 + 同为只读（或同为写）+ 仅筛选条件/返回视图不同 | `catalog` + `connection_list` → `data_catalog_list`；概念 `list/show/summary` → `gov_concept_get`；运行/发布/连接状态 → `obs_status_get` |
| **必须拆分** | ① 读与写分离（防止误授权或误触发）<br>② 授权粒度/敏感隔离边界不同<br>③ 失败恢复模型不同（无状态读 vs `preview→commit` 写）<br>④ 调用意图截然不同（避免巨型多态工具导致 Schema 臃肿、LLM 填参出错） | `gov_concept_get`（读）与 `gov_concept_binding_apply`（写）；`data_query_run`（分析）与 `data_query_explain`（无副作用规划）；`obs_inventory_list` 内部按 `asset_kind` 逐项鉴权以隔离 `wiki` |

### 6.3 单一事实源工具注册表（Single Tool Registry）规范

彻底消除当前 5 处清单漂移与前缀字符串硬编码，后续落地时应建立统一的声明式 `ToolRegistry` 作为唯一事实源（SOT），ACL、代理路由、控制面鉴权、前端角色编辑器与文档均从中派生：

- **必须声明的元数据维度**：
  - `name`：当前规范工具名（去项目名）
  - `legacy_aliases`：兼容旧名数组（仅过渡期使用）
  - `domain`：`data | context | governance | observe`
  - `tool_class`：`DataPlane | Context | ControlPlane | AbsoluteDeny`
  - `access_mode`：`read | write | control`
  - `auth_channel`：`data_acl | context_acl | ops_grant | deny`
  - `asset_kinds`：受控资产域（`governance | semantic | wiki | skill | publish | eval`）
  - `requires_preview_commit`：`boolean`
  - `billed_budget`：`boolean`
  - `visibility_rule`：`always | when_budget_enabled | when_detail_configured | never`
- **代码禁令**：禁止任何模块使用 `toolName.startsWith("lucy_")`、`startsWith("lucy_ops_")` 等字符串前缀推断权限、域或路由逻辑，必须查询 `ToolRegistry` 元数据。

### 6.4 能力包与角色模板治理

1. **能力包正交组合**：UI 与配置层以 4 个标准能力包为最小勾选单元——**受控问数包（Data）**、**业务知识包（Context）**、**语义治理包（Governance，按资产域细分）**、**运行观测包（Observe，按资产域细分）**——同时保留专家模式查看包内具体工具。
2. **生产模板与演示模板物理隔离**：`kx_readonly`、`superstore_readonly`、`dev_superstore`、`guard_test`、`lucy_r1_exact_readonly` 等演示/POC 模板与生产 `ROLE_TEMPLATES` 彻底分离，移入独立 fixture 目录，仅在开发或显式演示模式下加载。

### 6.5 新增 Tool 准入评审清单（四问门槛）

未来任何需求申请新增 MCP Tool，必须先在设计评审中回答以下 4 个问题，缺一不可：

1. **角色归属**：服务于 L1 中的哪一类 Agent 原型？是否会破坏现有角色的最小权限边界？
2. **域与重叠审查**：归属于 L2 哪个能力域？能否作为现有工具的参数/视图扩展（遵循 6.2 拆并法则）？
3. **契约合规**：工具名与全量入参是否满足 L4 去项目名化与 `snake_case` 规范？写操作是否接入 `preview → commit`？只读探针是否接入 ODC 信封？
4. **原语选型**：该能力是否更适合作为 MCP `Resource`（静态/准静态对象）而非新增 `Tool`？

---

## 7. 有序推进路线图（Roadmap）

本规范按“**先止血定标 → 再内部收口 → 后平滑切名 → 终态清理**”四阶段有序推进，确保现网业务零中断：

| 阶段 | 核心目标 | 关键动作 | 外部影响 |
| :--- | :--- | :--- | :--- |
| **Phase 0：定稿与冻名**<br>*(当前阶段)* | 锁定本规范 v1.0，遏制命名债务继续增长 | 1. 评审拍板下方第 8 节架构决策<br>2. 明确后续所有新需求（`REQ-0175~0178`、`eval` 等）直接采用新命名，**不再新增 `lucy_*` 工具** | 零影响 |
| **Phase 1：注册表收口**<br>*(内部重构，零破坏)* | 建立单一事实源，消除前缀硬编码 | 1. 落地声明式 `ToolRegistry`，补齐 `admin/mcp-tools.ts` 缺失工具<br>2. 清除所有 `startsWith("lucy_")` 分支<br>3. 修正 `lucy_certified_route` 归入 `DataPlane`；隔离演示角色模板 | 外部工具名与 YAML 完全不变 |
| **Phase 2：双轨切换**<br>*(兼容窗)* | 新命名上线，旧名与旧入参平滑兼容 | 1. 注册表启用 `legacy_aliases` 映射与入参 `camelCase → snake_case` 归一化<br>2. `tools/list` 按配置/默认切换为新规范名，`tools/call` 与 `access.yaml` 双轨接受旧名并记录 `deprecated_tool_called` 审计指标<br>3. Resource URI 同步提供 `skill://` 与旧 `lucy-skill://` 兼容 | 已有 Agent 零破坏升级，新接入 Agent 直接使用新规范 |
| **Phase 3：退场与收敛**<br>*(终态)* | 清理历史包袱，完成协议定型 | 1. 审计确认旧名调用归零后下线 `legacy_aliases` 与 `kx_catalog`、`discover_data`、`dictionary_search`、`entity_details`<br>2. 提供 `access.yaml` v2 → v3 迁移工具，完成系统角色与内置连接名去项目名化 | 协议面收敛至 ~18–20 个高内聚标准工具 |

---

## 8. 待评审拍板的 4 个架构决策点（ADR Checkpoints）

在正式锁定本规范为 `v1.0` 并进入 Phase 1 之前，建议优先确认以下 4 项决策：

1. **ADR-01（明细取数边界）**：`data_detail_fetch`（原 `lucy_fetch_detail`）是作为独立工具长期保留，还是明确在中期收敛为 `data_query_run` 返回游标后的统一分页能力？
2. **ADR-02（预算续查与意图登记）**：是否确认逐步下线独立工具 `lucy_begin_question`（全面改用查询内联 `question` 参数），仅保留 `data_session_continue` 在触发查询预算时条件暴露？
3. **ADR-03（探针聚合粒度）**：将现有 6 个状态/盘点探针收敛为 `obs_status_get` + `obs_inventory_list`（2 个工具）是否符合运维 Agent 的心智与 `allow.ops` 精细授权诉求（尤其是 `wiki` 资产的跨 ACL 隔离）？
4. **ADR-04（系统标识去项目名范围）**：去项目名化是否同步覆盖系统内置角色 ID（`lucy_admin` → `system_catalog_explorer`、`lucy_ops_reader` → `system_usage_analyst`）与内置连接 ID（`lucy-ops` → `platform-telemetry`），还是先仅改造 MCP 工具名与 Resource URI、系统内部 ID 留到 `access.yaml` v3 一并迁移？
