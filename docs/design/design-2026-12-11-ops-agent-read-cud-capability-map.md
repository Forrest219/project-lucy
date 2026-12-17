# Lucy OPS 角色全量 Read / CUD 能力架构与阶段一落盘设计

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy OPS 角色全量 Read / CUD 能力架构与阶段一落盘设计 |
| 文档类型 | Design（现状盘点 + 能力全景 + 分波规划） |
| 版本 | v0.5-draft |
| 撰写日期 | 2026-12-11 |
| 修订日期 | 2026-12-17 |
| 仓库基线 | `project-lucy` `main`（主干开发规范 REQ-0275，当前 `VERSION=0.43.0`；控制面已落地 15 工具，后端 `P1-90` Schema Manifest 追加 REST API 已 S5.func） |
| 基于材料 | `webui/server/ops/{control-plane,ops-tools,ops-grants,ops-batch}.ts`；`webui/server/schema-manifest-append.ts`；`webui/server/ops/probes/registry.ts`；[MCP 总纲 v0.10](design-2026-12-11-mcp-capability-architecture-spec.md)；[REQ-0182 Program Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0170](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md)；[REQ-0228 Spec](../specs/lucy-20261209-ops-observability-control-surface-spec.md) |
| 输出位置 | `docs/design/design-2026-12-11-ops-agent-read-cud-capability-map.md` |
| 状态 | **v0.5 草稿（供评审与立项对齐）。2026-12-12 职责分工获局部批准；2026-12-13 委托人批准分期架构切分；2026-12-17 批准将无头运维先行项 `REQ-0264`／`REQ-0175` 推迟至 `v0.44.0`，并确认将单一注册表与 MCP 工具去代号套件（`REQ-0252`／`REQ-0200`／`REQ-0205`）提前至 `v0.44.0`；整稿尚未终稿确权，未获运行代码开发授权。** |
| 本次授权边界 | 仅更新设计文档与同步分期映射；不开发、不实施权限迁移、不改变既有 Spec 阶段或已收口合同 |
| 本次优化计划版本 | `v0.44.0`（P0 语义 Manifest + Wiki，以及单一注册表与 MCP 工具去代号：`REQ-0264`／`REQ-0175`／`REQ-0252`／`REQ-0200`／`REQ-0205`）／`v0.45.0`（职责分授与完整配置助手）／`v0.50+`（Skill 与 Eval 全域）；仅设计标签，不做实现或 UAT |
| 后继需求 | [REQ-0264](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md)（0.44 语义 Manifest MCP）；[REQ-0175](../backlog/entries/REQ-0175-ops-config-assistant-wiki-content.md)（0.44 Wiki MCP）；[REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md)（0.44 单一注册表与 MCP 去代号）；[REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)（0.45 职责分授）；[REQ-0265](../backlog/entries/REQ-0265-ops-skill-and-eval-domain-mcp.md)（0.50+ Skill/Eval MCP） |

---

## 1. 背景定位与两阶段演进

当前企业客户服务器大多处于内网隔离环境，既无法直连外部大模型，也尚未部署私有化模型，因此 Lucy 核心系统本身不内置 LLM 并非短板，反而是保持核心数据层轻量、确定、可审计的合理边界。

在当前阶段，模型与 Agent 运行在使用方，Lucy 通过标准 MCP 暴露结构化能力。Ops 下分别承接**系统运维职责包**与**数据治理职责包**，按职责选择只读探查、受控变更与有副作用的运维动作；工具是否开放由实际授权与合同决定，不从 WebUI 菜单逐项推导。

整体按两阶段推进：

1. **阶段一（本文聚焦）：完整释放 OPS 的 Read 与 CUD 能力面**——在不破坏既有数据面（`:7879/mcp` R1 契约）与安全红线的前提下，基于仓库已有的 `webui/server/ops/` 控制面基础设施，把全量运维与配置能力系统化暴露为 MCP 工具。
2. **阶段二（后续演进）：OPS 闭环与运维剧本化**——在完整 Read/CUD 工具面之上叠加标准化 Runbook / Skill 编排，形成「Read 取证 → LLM 归因与影响评估 → CUD 预演与审批提交 → Read / Eval 自动验证」的运维闭环。

### 1.1 职责分工与实现边界

站点仍保留 **Admin／Ops／Explorer 三档**；职责包、业务数据查询授权、站点身份与 Agent 授权的规范正文统一见[《权限与授权体系架构设计规范》§3](design-2026-12-12-permission-authorization-architecture-spec.md)。本域稿只用本文 §3.1 的能力矩阵承接分工，不新增站点角色或另一套权限规范。

本稿中的数据治理日常工作通常由数据部门 Ops 承担，基础设施部署、升级和服务可用性由系统运维人员承担。两类人的疑虑分别回答，不能把能力全景当作每位 Ops 的必做工作清单；首次接入／变更／日常例外的工作与价值说明见[总纲 §1.5.3](design-2026-12-11-mcp-capability-architecture-spec.md)，系统运维的环境与可用性应答见其 §1.5.2。

**职责包粒度的 WebUI 隔离尚未实现。** 下文的职责归属是已获局部批准的目标设计，不能据此声称当前页面、API 或 MCP 已按两包隔离。现有站点权限、显式 Agent grant、Explorer 的额外授权及单钥共存继续按各自有效合同运行；本次不拆钥、不收回既有合法能力。

---

## 2. 代码库现状盘点（基线 `v0.41.1`）

以下记录原 `v0.41.1` 基线的实现盘点；它不证明新增职责包已落地。Lucy 已具备控制面底座，但**工具覆盖面尚不完整、且分布在多条在途 Spec 中**。

### 2.1 已有基础设施（直接复用，不另起炉灶）

| 模块 | 现有实现 | 提供的核心能力 |
|---|---|---|
| 工具登记表（SOT） | `webui/server/ops/control-plane.ts` | 统一声明工具名、`managedAssetKinds`（`governance \| semantic \| wiki \| eval \| publish \| skill`）、`connectionScoped`、`ownerOnly`、`write`、`atomicity`、`probe` |
| 统一调用与描述符 | `webui/server/ops/ops-tools.ts` | `opsToolDescriptors()` 注入 `tools/list`；`invokeOpsTool()` 统一入口、快照权威端口 `OpsToolAuthority`、Wave-A 双阶段写回执（`persisted` / `runtimeAck` / `operationId`） |
| 细粒度授权模型 | `webui/server/ops/ops-grants.ts` | 仅认 `role.allow.ops` 精确 grant；禁 `*` 通配；逐对象完整匹配（禁跨 grant 拼接）；连接域缺省即 fail-closed；区分 `instance_scope: "read_only"` |
| 受控写路径底座 | `ops-batch.ts`、`ops-idempotency.ts`、`ops-locks.ts`、`ops-recovery.ts` | 强制两段式 `preview → commit`（`dry_run`、`plan_id`、`confirm_digest`、`idempotency_key`）、写前与后锁权威复核、批级/组级原子性 |
| 只读探针披露合同 | `webui/server/ops/probes/odc.ts`、`registry.ts` | 统一 ODC 信封（`read_state` / `finding` / `coverage_status` / `as_of` / `stale`），严格遵循「未知 ≠ 0、不可读 ≠ 正常」 |
| 文件写入与审计底座 | `fs-safe.ts`、`diff.ts`、`ops-audit.ts`、`admin/config-audit-write.ts` | 唯一安全写入网关、保存前 Diff、配置审计与运维步骤记录 |

### 2.2 已释放的能力（现网可用）

当前 `CONTROL_PLANE_TOOLS` 共登记 **15 个控制面工具**（10 Read + 5 CUD），外加 1 条历史统计数据面：

- **Read · 活态探针（7 个，`REQ-0228` A1/A2/B 已 S5 收口）**：
  - `lucy_ops_runtime_status`（`governance`）：实例就绪、版本、执行层 activation/verification（注：`audit_coverage` 暂为 `unready`，留 A3）
  - `lucy_ops_publish_status`（`publish`）：发布权威、同步待办总量、最近 catalog reload 结果
  - `lucy_ops_connection_status`（`governance`）：连接清单白名单、启用/发现表计数、最近已存连通结果、已验证缓存列漂移
  - `lucy_ops_semantic_inventory`（`semantic`）：语义层 Manifest / overlay 文件计数（仅计数）
  - `lucy_ops_skill_inventory`（`skill`）：Skill 文件计数（仅计数）
  - `lucy_ops_wiki_inventory`（`wiki`）：全量 Wiki 列表元数据（含无权页与冻结页，绝无正文与角色名）
  - `lucy_ops_diagnose`（`governance`）：按 `request_id` 或 24h `time_window` 查询因果诊断记录
- **Read · 概念注册表（3 个）**：
  - `lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary`（`governance`）
- **Read · 历史统计数据面（`REQ-0226`）**：
  - 经 `lucy_ops_reader` 角色通过 `lucy_query` 查询 `lucy-ops` SQLite（`ops_*` 历史调用、用量、趋势、治理图投影）
- **CUD · 控制面写工具（5 个）**：
  - Wave-A（`REQ-0161`）：`lucy_ops_connection_tables`（批量维护启用表/移除 Schema）、`lucy_ops_source_import`（批量导入源表语义/版本回滚）
  - 概念注册表写：`lucy_ops_concept_scan`、`lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject`

### 2.3 已有设计但尚未开发授权的在途条目

1. **`REQ-0182` 完整配置助手 MCP（2026-12-03 v0.1-draft，S0 草稿未开发）**：
   - `REQ-0175`（C1a）：`lucy_ops_wiki_content_apply` + 可选 `lucy_ops_wiki_access_apply`
   - `REQ-0176`（C1b）：`lucy_ops_semantic_publish`（整批语义发布与索引）
   - `REQ-0177`（C2）：`lucy_ops_role_apply`、`lucy_ops_row_policy_apply`（窄包授权角色与行策略）
   - `REQ-0178`（C3）：`lucy_ops_agent_apply`、`lucy_ops_token_issue`（Agent 绑定与 Token 签发/吊销）
2. **`REQ-0228` 首批 A1／A2／B 已 S5；后续 A3／C 不在首批收口内**：
   - 切片 A3：`runtime_status.audit_coverage` 审计写入健康与缺口水位（依赖 `REQ-0220`）
   - 切片 C（运维动作）：C1 `canary`、C2a `catalog reload`、C2b `skill reload`（C3 运行时 reload 暂缓；独立手动 reindex 待归属 OQ-16）

---

## 3. 职责包、能力全景与缺口矩阵

### 3.1 职责包到工具与数据范围的承接

表内工具以 §2 的现有名称举例；新规范名与迁移策略由总纲统领，文档分工不构成工具改名或自动授权。

| 职责／授权面 | 承接的能力或工具 | 必须单列的范围与边界 |
|---|---|---|
| Ops · 系统运维职责包：缓存只读探查 | `runtime_status`、`connection_status` 的已有状态／缓存、`diagnose` 的已存因果记录 | 安装、运行健康与故障定位按所授范围承接；读路径不因冷缓存发起数据库查询、连通测试或 reload。敏感诊断字段按授权裁剪，不由“运维”身份推定可见。IT 负责安装／健康检查不自动成为 Admin，也不自动取得业务查询、语义修改或发权能力 |
| Ops · 系统运维职责包：有副作用的动作 | `canary`、`catalog reload`、`skill reload`、受控单次连接测试 | **显式动作授权**，与缓存只读探针分授；`canary` 虽不改配置，仍有主动探测成本，不能因名称或只读结果而继承探针权限。沿用 REQ-0228 的默认不授权、专用动作身份、预演／提交、速率与恢复合同；运行时 reload 仍暂缓 |
| Ops · 数据治理职责包：业务资产维护 | 启用表、`source_import`、概念、Wiki／Skill 内容、语义发布、Eval 资产与执行 | 按连接、资产域、对象、工具及读写方式显式授予。系统运维包不默认取得单表语义、Wiki／Skill 正文或治理写入；资产维护权也不自动授予业务数据行查询权 |
| 独立的业务数据查询授权 | 目录／结构发现、`lucy_query`、明细取数及业务上下文读取 | 与两职责包独立授予连接、表、行策略和对象 ACL；两包兼有也不自动全库可查。治理样本／画像属于另有预算和授权的受控数据探查，不混入零客户库调用的缓存探针 |
| 独立的平台遥测与敏感库存授权 | `lucy-ops` 的调用／用量／审计查询；Wiki 全量清单等跨 ACL 库存 | 遥测数据不等同业务数据，且自身可含敏感信息；按数据或库存范围单独授权。仅有实例健康读取不默认取得遥测全表、完整请求内容或跨 ACL Wiki 库存；库存元数据授权不授正文访问权 |
| Admin · 所有者治理 | 账户治理、职责包授予与复核、宽包与控制面高危授权 | 由所有者经既有治理入口显式操作；Admin 不默认继承全部 Ops 职责包、业务查询范围或 MCP 工具。MCP 已授权调用不由站点 Admin 标签替代 Agent grant |
| Explorer · 既有消费及额外授权 | 已授权的业务问数／上下文，以及合同允许的显式附加能力 | 保留既有额外授权与数据／控制面单钥共存；不能只凭站点档为 Explorer 拒绝合法附加 grant。新增职责隔离若影响既有合法路径，须另有迁移与验收合同，本次不实施 |

系统运维与数据治理可由**同一人兼岗并组合两包**，也可分授给不同人。组合后仍逐目标复核完整 grant，不跨包或跨角色拼接出原本不存在的工具×资产范围；兼岗不等于 Admin，也不等于获得业务数据查询范围。

### 3.2 资产域能力全景

对照 Lucy WebUI 6 大管理域与 `OpsAssetKind`（6 个域），梳理出**已落地 / 已有 Spec 待授权 / 全新空白缺口**的全景视图：

| 资产域（`OpsAssetKind`） | 已落地（`v0.41.1`） | 已有 Spec 待授权 | 新增缺口（WebUI/API 已有，OPS 尚未覆盖） |
| :--- | :--- | :--- | :--- |
| **`governance`**<br>运行态 / 连接 / 权限 / 审计 / 调试 | **Read**：`runtime_status`、`connection_status`、`diagnose`、`concept_*`、另授的 `lucy-ops` SQLite<br>**CUD**：`connection_tables`、`concept_*` | **Read**：A3 `audit_coverage`（`REQ-0228`）<br>**CUD（`v0.45.0`）**：`gov_role_apply`、`gov_row_policy_apply`（`REQ-0177`）；`gov_agent_apply`、`gov_token_apply`（`REQ-0178`，高危发权仍须所有者治理入口）<br>**动作（`v0.45.0`）**：`obs_canary_run`、`gov_runtime_reload`（`REQ-0228` 切片 C） | **Read**：单连接脱敏 Profile 与已发现表清单明细；MCP 调试台 `obs_acl_preview` 只读决策预演；发布就绪度评估摘要；运维步骤明细<br>**CUD／动作**：数据库连接 Profile 新建/编辑/删除（带引用守卫）；受控单次连接测试；审计清理与证据包导出 |
| **`semantic`**<br>表语义资产 | **Read**：`semantic_inventory`（仅计数）<br>**CUD**：`source_import`（update-only 导入/回滚）；后端 `P1-90` REST 表追加已 S5.func | **Read & CUD（`v0.44.0` P0，`REQ-0264`）**：`gov_schema_manifest_apply`（封装 `P1-90` 新增表追加）、`gov_source_semantic_get`（单表 `_schema/*.yaml` / overlay / 版本历史 / Diff 只读） | 表语义批量完成度筛选视图与跨表批量重构辅助（远期按需扩展） |
| **`publish`**<br>语义发布 | **Read**：`publish_status`（发布权威/待办总量/最近 reload） | **CUD（`v0.45.0`）**：`gov_semantic_publish`（`REQ-0176`，受 W-B/G31/D8 门控）<br>**待归属**：独立手动 reindex（OQ-16） | **Read（`v0.45.0` 配套）**：发布工作台影响面分析（`obs_publish_impact_get`）、发布门禁校验明细、历史发布记录列表 |
| **`wiki`**<br>业务 Wiki | **Read**：`wiki_inventory`（全量清单元数据，无正文） | **CUD（`v0.44.0` P0，`REQ-0175`）**：`gov_wiki_content_apply`、`gov_wiki_access_apply`（含 `OpsGrant` 精确 key/目录前缀扩展） | **Read**：Wiki 文档版本历史查询（正文读取继续走既有 `wiki_read` / `wiki_get`，维持 D12 跨 ACL 隔离红线） |
| **`skill`**<br>业务 Skill | **Read**：`skill_inventory`（仅计数）；消费侧 `lucy_skill_search`/`read` | **动作（`v0.45.0`）**：`skill_reload`（`REQ-0228` 切片 C2b）<br>**CUD（`v0.50+`，`REQ-0265`）**：`gov_skill_apply`（封装 `skills/writer.ts` 增删改与静态校验） | Skill 治理态列表/校验结果明细只读（随 `REQ-0265` 一并覆盖） |
| **`eval`**<br>质量评测 | **无（0 工具）** | **Read & CUD（`v0.50+`，`REQ-0265`）**：`obs_eval_get`、`obs_eval_trend_get`、`gov_eval_suite_apply`、`gov_eval_run_start` | 现场提问、安全评测候选审定与晋升（随 `v0.50+` 后续切片细化） |

### 3.3 明确不进入 OPS MCP 的安全红线（非目标）

沿用 `REQ-0170`、`REQ-0182` 与 `REQ-0228` 已定边界，以下能力保持留在 Admin WebUI 或宿主机 Runbook，不向 OPS MCP 开放：

- **高危发权与站点账户**：`bootstrap` 引导、WebUI 登录账户与改口令（`admins.yaml`）、`allow.ops` 首次授予/扩权、全启用表宽包发权（须由 Admin 经 WebUI 确认）。
- **凭证明文与系统设置**：`.ktx/secrets/*` 与数据库口令读取、Token 明文落盘日志、SMTP/OIDC、品牌外观、License 激活。
- **宿主机特权运维**：容器镜像升级、卷备份/整实例恢复、K8s / Docker Compose 编排操作（保留在 Runbook）。

---

## 4. 阶段一统一工程约束

为确保释放全量 Read + CUD 后系统依然可控、可审计、不漂移，所有新增工具必须遵守同一套底座契约：

1. **单一注册表派生接线**：按总纲的 `ToolRegistry` 规范统一声明职责归属、授权范围、读写／动作属性与路由；当前 `control-plane.ts`、`opsToolDescriptors()`、`ops-tools.ts` 的接线是消费面，不另建三份权限事实。未登记工具仍在 ACL 阶段 `tool_unclassified` 拒绝；本稿不实施注册表改造。
2. **缓存只读探针统一 ODC 披露合同**：必须显式返回 `read_state`、`as_of`、`checked_at` 及必要的 `coverage_status` / `stale`；缺源如实 `unready`，可交付旧缓存须披露原时点与 `stale`，不得用旧值冒充实时健康或伪装为 `0`。主动探测、查询与 reload 属另行授权的动作，不隐入读取路径。
3. **CUD 统一 `preview → commit` 与幂等**：所有写工具必须支持 `dry_run: true` 预演（返回目标清单、Diff 与影响面摘要）；真实提交强制携带 `plan_id`、`confirm_digest`、`idempotency_key`，经 `ops-batch.ts` 走锁与原子组执行，并遵守 `OpsToolAuthority` 写前/后锁双重权威复核。
4. **职责包可组合，能力继续细分**：按总纲 §3，在 Ops 下分系统运维与数据治理两职责包；包内仍按缓存探针、受控动作、配置写入、评测以及资产范围细分。Owner 可同人组合或不同人分授；包名不替代实际 grant，也不自动赋予业务查询或跨 ACL 库存读取，不破坏现有 `lucy_ops_reader`、Explorer 显式授权与普通问数主路径。
5. **独立审计归因**：所有 OPS MCP 写操作必须落入 `config_change_log` 与 `/admin/ops-steps`，明确标明 `source=mcp`、`actor`、`delegated_from` 与变更原因，不得混同为 `local-admin` 或 `ui_admin`。

---

## 5. 阶段一分版本落地路线（对齐 `v0.44.0 / v0.45.0 / v0.50+`）

结合主干开发规范（`REQ-0275`）、2026-12-17 委托人批准的无头运维顺延（原 `v0.43.0` 先行项推迟至 `v0.44.0`）以及同日确认的 MCP 工具重组提前排期，阶段一按以下 **3 个版本波次**推进（各条仍须独立完成终稿确权与开发授权）：

| 版本波次 | 目标 | 涵盖条目 / 规范工具 | 交付价值 |
| :--- | :--- | :--- | :--- |
| **`v0.44.0`（P0 无头运维先行 + 单一工具注册表与 MCP 协议去代号）** | 率先打通语义 Manifest 与 Wiki 无头维护闭环，并建立单一工具注册表、默认切换 `canonical` 零代号工具面（6 探针按 ADR-03 收敛为 `obs_status_get`／`obs_inventory_list`／`obs_wiki_inventory_list` 且空参按已授裁剪），对齐子动作鉴权顺序与双 Profile 校验 | `REQ-0264`（`gov_schema_manifest_apply` 新增表追加 + `gov_source_semantic_get` 单表语义只读）+ `REQ-0175`（`gov_wiki_content_apply` / `gov_wiki_access_apply`），配合既有 `REQ-0161` `lucy_ops_source_import`；`REQ-0252`（注册表、默认 `canonical`＋双轨兼容、`skill://`、`serverInfo`、错误层标识、`instructions` 与恢复回执全响应面同源派生、内置 `skills/` 同步）+ `REQ-0200`（工具与静态子动作拒绝先于参数校验）+ `REQ-0205`（冻结 R1 与现行正交代表格双 Profile 校验） | 运维人员无需回 WebUI 即可完成新表纳管与 Wiki 维护；消除全量 MCP 工具名与错误层中的项目代号与分类漂移，P1 问数零改配无感切新 |
| **`v0.45.0`（职责分授与完整治理闭环）** | 建立职责分授与非 MCP 去代号，补齐发布/角色/Agent/Token 与运维动作 | `REQ-0251`（职责分授）+ `REQ-0262`（非 MCP 契约与 `access.yaml` v3 去代号）+ `REQ-0176`（`gov_semantic_publish`，前置满足后）+ `REQ-0177`（`gov_role_apply` / `gov_row_policy_apply`）+ `REQ-0178`（`gov_agent_apply` / `gov_token_apply`）+ `REQ-0228` 切片 C（`obs_canary_run` / `gov_runtime_reload`）+ `obs_publish_impact_get` / `obs_acl_preview` | 形成完整的无头配置助手与系统运维动作闭环 |
| **`v0.50+`（高阶域扩展与远期收口）** | 释放 Skill 在线维护、Eval 质量评测全域与低频连接/审计能力 | `REQ-0265`（`gov_skill_apply` + `obs_eval_get` / `obs_eval_trend_get` / `gov_eval_suite_apply` / `gov_eval_run_start`）+ 连接 Profile 生命周期、受控连接测试与审计证据包导出 | 形成“维护语义/Wiki/Skill → 自动跑 Eval 回归”的质量闭环 |

---

## 6. 待委托人拍板的 3 个前置决策

1. **Wave 1 是否优先按 `REQ-0175`（C1a Wiki）+ `REQ-0228` 切片 C（`canary` / `catalog reload` / `skill reload`）率先解冻评审并推进开发授权？**（这两项均无 `L25-11` 硬阻塞，最快出活。）
2. **Wave 2 的对象级 Read（单表 YAML / Skill 正文）的精确对象范围与授权 Schema 如何冻结？** 已批准的分工要求显式授予数据治理能力，不默认塞进系统运维探针模板；正文读取仍须遵守既有 Wiki／Skill 对象 ACL 与工具通道合同。
3. **Wave 3 的 `eval` 域（目前 0 工具）是否单独建一条新需求入 `docs/backlog/`，作为阶段一的核心质量闭环？**

## 7. 后续验收设计：跨包隔离与合法兼岗

以下是后继功能 Spec／UAT 须承接的设计验收点，**尚未执行，不构成测试台 PASS**。默认采用 Docker lean、小批量专属身份夹具，复用已有卷；不因职责分工抬高数据水位。涉及 WebUI 权限隔离时须另做真实前台浏览器与即时计时，并与 API 耗时分列；纯 MCP 同时验证拒绝与合法路径成交。

`OPS-DUTY-*` 是[权限总纲 §3.6](design-2026-12-12-permission-authorization-architecture-spec.md#36-下位设计的职责适配与验收要求) `DUTY-*`的域内细化，括号标注所承接编号；规范分工由权限总纲拥有，工具命名／注册由MCP总纲拥有，共同关系见[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)。不在本表重定义规则或批准尚未实施能力。

| 编号 | 正向与负向对照 |
|---|---|
| OPS-DUTY-01（DUTY-01／06） | 仅系统运维包且明确授予健康缓存读取：健康／版本／授权诊断可读；冷缓存不触发客户库调用；未授业务查询、语义写入、高危发权与敏感库存均拒绝，并给出可执行授权下一步 |
| OPS-DUTY-02（DUTY-02） | 仅数据治理包：在授权连接／对象上读取语义并完成一次预演、提交和复读；无系统动作 grant 时 canary／reload 均拒绝；无业务查询范围时不能取业务数据行 |
| OPS-DUTY-03（DUTY-03） | 同人合法兼岗并组合两包：授权的缓存读取、治理变更与显式授予的动作均成交；未授连接／对象仍拒绝，不因组合放大范围。另授业务查询范围后，纯 MCP 以原有合法凭据完成范围内查询 |
| OPS-DUTY-04（DUTY-03／07） | 不同人分授两包：两身份各自合法路径成交；跨包、跨角色或跨 grant 拼接不能产生额外写权或数据范围；撤回一项职责授权后其余合法路径仍可用 |
| OPS-DUTY-05（DUTY-06） | 只有缓存探针 grant：canary 不可见／直调拒绝。独立动作身份获明确 canary 授权后，按 REQ-0228 逐动作合同完成预演与合法探测、速率限制、目标隔离及失败披露；旧读 Token 仍可用 |
| OPS-DUTY-06（DUTY-06） | 平台遥测、业务数据与敏感库存三组正反身份分开：各自明确授权后可读；仅有其中一组不能读取另两组；Wiki 库存元数据授权不能取得未授权正文 |
| OPS-DUTY-07（DUTY-04／05） | Admin 所有者可完成账户治理与高危授予／复核，但无相应 Agent grant 时不默认取得所有 Ops／MCP 工具或业务行。IT 安装／健康职责不自动获得 Admin；Explorer 原有附加授权与单钥共存路径仍可成交，不因标签变化被拒 |

## 8. 设计批准与修订记录

| 日期／版本 | 已批准范围 | 仍未批准／未实施 |
|---|---|---|
| 2026-12-17／v0.5-draft | 委托人确认将单一工具注册表与 MCP 协议去代号套件（`REQ-0252`／`REQ-0200`／`REQ-0205`）统一自 `v0.45.0` 提前至 `v0.44.0`；职责分授（`REQ-0251`）与非 MCP 去代号（`REQ-0262`）留 `v0.45.0` | 整稿与各子条尚未终稿确权；无运行代码开发授权；未改运行代码或 UAT 状态 |
| 2026-12-17／v0.4-draft | 委托人批准将无头运维先行项 `REQ-0264` 与 `REQ-0175` 自 `v0.43.0` 推迟至 `v0.44.0` 发布，同步更新版本波次为 `v0.44.0 / v0.45.0 / v0.50+` | 整稿与各子条仍未终稿确权；无运行代码开发授权；未改运行代码或 UAT 状态 |
| 2026-12-13／v0.3-draft | 委托人批准无头运维 `v0.43.0 / v0.45.0 / v0.50+` 分期架构切分并授权文档优化与起草：Schema Manifest 追加/单表语义只读（`REQ-0264`）与 Wiki MCP（`REQ-0175`）提档至 `v0.43.0` 并直接启用 `gov_*` 规范名；`v0.45.0` 承接底座与 C1b/C2/C3；Skill 与 Eval 全域（`REQ-0265`）归入 `v0.50+` | 整稿与各子条尚未终稿确权；无运行代码开发授权；未改运行代码或 UAT 状态 |
| 2026-12-12／v0.2-draft | 委托人批准本次职责分工：保留 Admin／Ops／Explorer 三档；Ops 下系统运维与数据治理职责包可组合、可分授；业务数据查询范围独立授予；以总纲 §3 为规范正文，本稿矩阵承接 | 整稿与四波尚未整体确权；无新增开发授权；职责包 WebUI 隔离尚未实现；未改运行代码、权限配置或旧 Spec 阶段，未实施权限迁移、工具改名或 UAT |
| 2026-12-11／v0.1-draft | 初版现状盘点、能力缺口与四波建议落盘，供评审 | 不构成开发授权 |
