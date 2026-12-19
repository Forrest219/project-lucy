# 单一工具注册表与持久操作兼容迁移 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。2026-12-17 按委托人确认的架构与产品审阅裁决（[ADJ-004](../governance/arch-decisions.md)／[ADJ-005](../governance/arch-decisions.md)）补齐 P1 问数无感切换合同。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 架构对齐 | MCP §2.2 · MCP §4.4 · MCP §6.1 · MCP §6.3 · MCP ADR-01 · MCP ADR-02 · MCP ADR-03 · MCP ADR-04 · AUTH-06 · AUTH-12 · AR-02 · AR-04 · AR-05 · ADJ-002 · ADJ-004 · ADJ-005 |
| 稳定 ID | REQ-0252 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人批准 S5 结项）；Wave 2 Step A（`9cac3e3a`）、Wave 3 Step B（`29bcfc18`）及 Wave 4 回归与 canonical 角色授予修复（`f823cd9d`、`3ea0ca24`、`ee7fb08f`）均已落地并通过隔离 Docker arm64 实机 HTTP E2E 与全量门禁；≠ 可上线；≠ 发布取证 |
| 目标版本 | v0.44.0（计划标签） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0（含默认 canonical 无感切换、全响应面同源派生与错误信封层去代号） |
| 台账号 | 无 |
| 授权边界 | 2026-12-18 委托人批准定稿并依次推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 UAT 证据并批准 S5 收口（详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；`VERSION` 维持 `0.43.0`，不构成发版放行 |
| 需求正文 | [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) |
| 测试台 | [UAT-SUITE-MCP-TOOL-REGISTRY](../qa/uat/suites/mcp-tool-registry-and-compatibility/suite.md)（PASS WITH FINDINGS；详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)） |
| 总纲与姊妹合同 | [MCP 能力体系总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [授权顺序 REQ-0200](lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) · [双 Profile 校验 REQ-0205](lucy-20261212-mcp-contract-profile-validation-spec.md) · [排序别名与错误信封 REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [明细索引引导 REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md) · [非 MCP 系统契约去代号 REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：由单一声明式工具注册表统一派生工具分类、授权准入、幂等操作身份、角色工具配置与协议投影，标准 MCP 会话默认切换至零代号 `canonical` 工具面且全响应面（`serverInfo`、`instructions`、错误与恢复回执、错误信封层标识）同源中性化、与客户品牌外观正交解耦，纯 MCP 问数主路径与存量配置／规程升级零改配无感成交。
- 本条出口：SC-01–SC-12，覆盖默认 `canonical` 与 `legacy` 逃生、最小主能力准入与子视图裁剪、白名单参数归一化、跨别名幂等事务、全响应面同源派生与历史规程映射桥、`0.43` 元数据主路径承接、追踪采集归因及角色工具页双轨保真；本次仅设计。
- 串行集成顺序（对齐 `v0.44.0-scope.md`）：第一波 `REQ-0200`＋`REQ-0205` → 第二波本条 **Step A**（内部注册表与双轨保真，不切外部默认名）→ 第三波本条 **Step B**（默认 `canonical` 切换与 `X-MCP-Tool-Profile: legacy` 生效）；下游 `REQ-0264`（已 S2 v1.0）与 `REQ-0290` 按此顺序依赖。
- 不在本条出口：整候选跨模块发布取证、`access.yaml` 内置角色与遥测连接 ID v3 改名（归 `v0.45.0` `REQ-0262`）、职责包隔离（归 `v0.45.0` `REQ-0251`）、多副本高可用或第三方模型合规证明。
- 上线关系：本条收口不表示可上线。

## 1. Before／After 与四核心用户任务

- **Before**：工具清单分散在 `proxy/acl.ts`、`ops/control-plane.ts`、`proxy/mcp-proxy.ts`、`admin/mcp-tools.ts`、`lib/rolePermissionDraft.ts` 五处（且前端／管理 API 漏登 `lucy_fetch_detail` 与 7 个探针），鉴权与分类夹杂 `startsWith("lucy_")`，认证路由错归 `Meta`，计划／幂等键与追踪统计硬编码绑定旧工具名；同时若不解决「标准 MCP 无 profile 握手字段」「存量 Skill/Wiki 硬编码旧名」「存量 `access.yaml` 仅勾部分旧工具」三大断层，直接改名会导致现网 Agent 断路。
- **After**：单一无循环依赖的 `ToolRegistry` 以稳定 `capability_id` 统一派生分类、路由、WebUI 角色工具视图、问询追踪归因与协议投影；标准客户端无需任何配置修改默认获得零项目代号的基线 **23 个默认规范工具**（9 Data 含 2 个条件指标 + 4 Context + 6 Governance + 4 Observe；若 `active` 开题未完全内联则另含 1 个条件工具 `data_session_begin`，合计 24 个；前缀严格限定为 `data_*`／`metric_*`／`wiki_*`／`skill_*`／`gov_*`／`obs_*`），通过 `data_catalog_list` 关键词分页与 `data_schema_get` 多表批量读减少往返耗时，并借 `instructions` 历史规程映射桥、最小主能力准入及 `tools/call` 旧别名兼容实现 **P1 问数 100% 无感升级**。

| 核心用户与场景 | 可核对收益 |
|---|---|
| CIO（CIO-01／03／04） | 合并与别名采用「最小主能力准入＋子视图按权裁剪」，授予范围绝不因工具合并或别名隐式扩大；撤权对新旧名同事务生效（SC-02／05／07） |
| 系统运维（SYS-02／04） | 升级无需重签 Token 或手改 `access.yaml`；`obs_status_get`／`obs_inventory_list` 空参按已授裁剪免盲猜 403，错误层标识与诊断清晰分层（SC-02／06／10） |
| 数据部门 Ops（OPS-02／03） | 旧 `plan_id` 可跨升级续提且同幂等键只写一次；WebUI 角色工具页打开存量 v2 角色零伪脏状态、预设一键对齐（SC-04／05／12） |
| Explorer（EXP-01／02／04） | 客户端零改配无感用上新工具集；`data_schema_get` 批量读表＋内联新鲜度省去多余 RTT；存量 Skill/Wiki 旧名引用不触发宿主本地报错，续查与歧义恢复不断链（SC-01／08／09／10／11） |

## 2. 注册表数据合同与存量精确映射

### 2.1 注册表声明结构

注册表为无 ACL／OPS 运行时执行依赖的纯声明模块，handler 仅通过受控键绑定，禁止从请求动态导入。现有 `ops/control-plane.ts`、`metric-tools.ts`、`acl.ts`、`admin/mcp-tools.ts`、`rolePermissionDraft.ts` 及 `usage-classification.ts` 均收敛为该注册表的派生消费者，严禁保留第二份工具清单。

| 字段 | 冻结契约含义 |
|---|---|
| `registry_version`／`capability_id` | 显式注册表版本与稳定语义能力身份（如 `cap.data.schema.get`）；展示名或别名可变，能力身份恒定并进入策略快照指纹与问询追踪／成本统计归因 |
| `canonical_name`／`aliases[]` | 规范名严格遵守 4 域 6 前缀白名单（`data_`／`metric_`／`wiki_`／`skill_`／`gov_`／`obs_`）；每条 `legacy_alias` 显式声明所属 profile、输入 Schema 版本、固定 `action`/`view` 锁死值及白名单参数映射；全局唯一，禁止正则或前缀猜测 |
| `domain`／`tool_class` | 4 大能力域（Data／Context／Governance／Observe）与执行分类（`AbsoluteDeny`／`DataPlane`／`Meta`／`ControlPlane`）显式声明；`data_template_run`（原 `lucy_certified_route`／`lucy_report_template`）修正归入 `DataPlane`；域名不自动产生授权 |
| `actions[]`／`views[]`／`min_legacy_grant` | 声明可独立授权的子动作／子视图，以及存量 `access.yaml` v2 `allow.tools` 的**最小主能力准入集**（防合并误杀存量只读角色）与附加子视图的独立权限条件 |
| `auth_policy_refs` | 组合式权限引用：工具／子动作通道、连接／表／行列围栏、知识对象 ACL、完整 `ops` grant 分别按序执行，禁止退化为单值 `auth_channel` |
| `connection_scoped`／`owner_only`／`atomicity`／`probe` | 完整承接控制面连接必填、所有者委托、`batch`/`group` 原子性与缓存只读 ODC peek 属性；实例只读不许可写 |
| `budget_tier`／`execution_policy_ref` | `query`／`metadata`／`none` 三档计费、唯一计费入口、元数据执行池与 `integration` 借用闸；`readonly` 不推导轻成本 |
| `param_whitelist_map`／`output_contract_ref` | 仅对显式列出的协议控制字段执行 `camelCase → snake_case` 双轨合一（冲突拒绝），**严禁递归改写用户业务查询列名／筛选值／正文负载** |
| `visibility_policy_ref`／`handler_ref` | 与调用授权同源的 `tools/list` 条件可见性（含预算开关、`active` 口径绑定、指标认证存在性、大表明细源配置）及受控执行路由 |

### 2.2 存量工具收敛与精确兼容映射表（ADR-01～04 拍板冻结）

6 个永久封禁工具（`sl_query`、`sl_read_source`、`sql_execution`、`sql_dialect_notes`、`memory_ingest`、`memory_ingest_status`）保持 `AbsoluteDeny` 代码级基线，任何别名或配置不可解除。下表冻结本条基线映射，共计 **23 个默认规范工具 + 1 个条件暴露工具（`data_session_begin`）= 24 个规范条目**（同车 `v0.44.0` 的 `REQ-0264`［已 S2 v1.0，新增 `gov_schema_manifest_apply`、`gov_source_semantic_get`］与 `REQ-0175`［S0］合入主干时，其 `gov_*` 规范工具以无旧别名形态纳入同一注册表并另行递增总计数）：

| 规范工具名（`canonical`） | 能力域／分类 | 兼容旧别名（`legacy_aliases`） | 固定子动作／协议增强与 `0.43` 承接契约 | 存量 `access.yaml` v2 最小主能力准入与子视图边界 |
|---|---|---|---|---|
| `data_catalog_list` | Data／`Meta` | `lucy_catalog`、`kx_catalog`、`connection_list`、`discover_data`、`dictionary_search` | 支持 `scope: connections \| sources \| all`、`connection_id`、`query`（受控目录关键词过滤）及 `limit`/`cursor` 万表分页；旧 `connection_list` 固定锁定 `scope="connections"` | 持有 `lucy_catalog`、`kx_catalog` 或 `connection_list` 任一即准入（仅持 `connection_list` 时仅允许 `scope="connections"`，请求 `sources` 报 `tool_forbidden`）；无界跨目录检索仍独立校验 `unscoped_metadata` 权限 |
| `data_schema_get` | Data／`DataPlane` | `lucy_read_source`、`lucy_freshness`、`entity_details` | 支持 `source` 或 `sources[]`（1~4 表批量读）＋默认内联静态新鲜度；旧 `lucy_freshness` 锁定 `view="freshness_only"`；**完整承接 `REQ-0278` 行受限源白名单多载体安全投影与 `REQ-0282` 物理表名解析及 `name_kind`（兼容 `nameKind`）必达逃生** | 持有 `lucy_read_source` 即准入完整受控结构＋静态新鲜度视图；仅持 `lucy_freshness` 时仅允许 `view="freshness_only"`；不因缺 `entity_details` 或 `lucy_freshness` 阻断 `lucy_read_source` 主路径 |
| `data_query_run` | Data／`DataPlane` | `lucy_query` | `budget_tier="query"`；协议控制键 `orderBy`↔`order_by`、`followUp`↔`follow_up` 白名单合一，不动 `filters`/`dimensions`/`measures` 内部业务字段名；承载内联 `question` 原话采集与 `active` 口径绑定切面 | 持有 `lucy_query`（或 `data_query_run`）且通过连接／表／行级围栏与歧义门禁 |
| `data_detail_fetch` | Data／`DataPlane` | `lucy_fetch_detail` | ADR-01 保持独立；`budget_tier="query"`；`resumeToken`↔`resume_token`、`batchId`↔`batch_id` 白名单映射；仅在配置大表明细源且获授时条件暴露 | 持有 `lucy_fetch_detail` 或 `lucy_query`（按现行 `detail-fetch-source-config` 同源可见性合同） |
| `data_query_explain` | Data／`DataPlane` | `lucy_explain_query` | `budget_tier="metadata"`；保持 `REQ-0273` SC-15 `forcedPredicateAst` 脱敏骨架兼容 | 持有 `lucy_explain_query`（或 `data_query_explain`） |
| `data_template_run` | Data／`DataPlane` | `lucy_certified_route`、`lucy_report_template` | 修正归入 `DataPlane`、`budget_tier="query"`；`templateId`↔`template_id`、`routeId`↔`route_id` 映射；旧 `lucy_report_template` 固定锁定模板模式 | 持有 `lucy_certified_route` 或 `lucy_report_template`（按各自已获授模板／路由范围裁决，不跨类型扩权） |
| `data_session_continue` | Data／`Meta` | `lucy_continue_question` | `budget_tier="none"`；`continueToken`↔`continue_token`；预算开启且当前身份可续查时条件暴露 | 持有任一计费数据查询通道且预算开关启用（沿现行续查可见性合同，不依赖宿主刷新） |
| `data_session_begin` *(仅当 ADR-02 未完全内联时条件暴露)* | Data／`Meta` | `lucy_begin_question` | `budget_tier="none"`；`intentSummary`↔`intent_summary`、`followUp`↔`follow_up`；优先将 `active` 口径绑定下沉至首次数据工具内联 `question` 切面（此时 `canonical` 不暴露本工具），若保留独立开题入口则仅用本规范名，**严禁在 `canonical` 暴露 `lucy_begin_question`** | 沿现行 `active` 参与度或 `REQ-0218` 可登记例外合同；`r1-frozen-v1` 与 `legacy` profile 完整保留 `lucy_begin_question` |
| `metric_search`／`metric_get` | Data／`Meta` | `lucy_metric_search`、`lucy_metric_read`（仅调用兼容别名） | `v0.42` 已启用规范暴露名；`LUCY_METRICS_MCP_ENABLED` 开启且存在可见已认证指标时条件暴露 | 遵循现行同源 `data_acl` 指标绑定源表裁剪与 `denyTools` 双向阻断 |
| `wiki_search`／`wiki_get` | Context／`Meta` | `wiki_search`、`wiki_read` | 保持 Tool 读取入口，与对象级 `wiki-acl.ts` 同源裁决 | 持有 `wiki_search`／`wiki_read`（或 `wiki_get`）通道＋文档级 ACL |
| `skill_search`／`skill_get` | Context／`Meta` | `lucy_skill_search`、`lucy_skill_read` | 配套 MCP Resource URI 主推 `skill://<domain>/<name>`，双轨同权兼容读取旧 `lucy-skill://<domain>/<name>` | 持有 `lucy_skill_search`／`lucy_skill_read`（或 `skill_*`）通道＋Skill 对象级 ACL |
| `gov_semantic_validate` | Governance／`ControlPlane`（兼容数据角色显式授权） | `sl_validate` | 脱离 `DataPlane` 查数集；不执行客户库数据查询 | 持有 `allow.ops`（`semantic`）或存量角色 `allow.tools` 显式列出 `sl_validate` |
| `gov_connection_tables_apply` | Governance／`ControlPlane` | `lucy_ops_connection_tables` | `write: true`、`connectionScoped: true`、`batch_all_or_nothing`；`targets[]` 内 `connectionId`↔`connection_id`、`enabledTables`↔`enabled_tables`、`removeSchema`↔`remove_schema` 白名单映射 | `allow.ops` 显式覆盖对应工具／能力与目标 `connections`＋`governance` 域 |
| `gov_source_semantic_apply` | Governance／`ControlPlane` | `lucy_ops_source_import` | `write: true`、`connectionScoped: true`、`group_all_or_nothing`；`targets[]` 控制键白名单映射，不改写导入 YAML 正文 | `allow.ops` 显式覆盖对应工具／能力与目标 `connections`＋`semantic` 域 |
| `gov_concept_get` | Governance／`ControlPlane` | `lucy_ops_concept_list`、`lucy_ops_concept_show`、`lucy_ops_concept_summary` | `view: list \| detail \| summary`、`conceptId`↔`concept_id`；三旧别名分别锁死各自 `view` | `allow.ops` 覆盖对应概念只读能力＋`governance` 域（若旧 grant 仅授单一旧探查工具，按对应 `view` 最小集授权） |
| `gov_concept_scan` | Governance／`ControlPlane` | `lucy_ops_concept_scan` | `write: true`、`batch_all_or_nothing`，走 `preview → commit` | `allow.ops` 显式覆盖 `scan`＋`governance` 域 |
| `gov_concept_binding_apply` | Governance／`ControlPlane` | `lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject` | `write: true`、`action: set_canonical \| reject`；两旧别名锁死固定 `action`，不可被入参覆盖 | `allow.ops` 按具体 `action` 分授（仅持 `set_canonical` 不能调 `reject`，反之亦然，对齐 `REQ-0200` 子动作前置拒绝） |
| `obs_status_get` | Observe／`ControlPlane` | `lucy_ops_runtime_status`、`lucy_ops_publish_status`、`lucy_ops_connection_status` | `probe: true`（ODC）；`sections?: ("runtime" \| "publish" \| "connection")[]`；**空参默认仅返回当前已获授 sections 并在 `coverage_status` 标 `ungranted_omitted`**，显式点名未授 section 报 `ops_not_granted` | 持有任一子状态探针 `allow.ops` grant 即暴露；`runtime`/`connection` 核 `governance` 域，`publish` 核 `publish` 域，禁止跨 section 越权 |
| `obs_inventory_list` | Observe／`ControlPlane` | `lucy_ops_semantic_inventory`、`lucy_ops_skill_inventory` | ADR-03 仅合并同构纯计数探针（ODC，绝不含名称／路径／正文）；`asset_kinds?: ("semantic" \| "skill")[]`；**空参仅返回已获授域计数并标 `ungranted_omitted`** | 持有 `semantic` 或 `skill` 库存探针 `allow.ops` grant 即暴露；显式点名未授域报 `ops_not_granted` |
| `obs_wiki_inventory_list` | Observe／`ControlPlane` | `lucy_ops_wiki_inventory` | ADR-03 独立隔离跨 ACL Wiki 页面清单探针（ODC，含无权页与冻结页键名，绝无正文与角色名） | 仅在显式持有 `wiki` 域库存探针 `allow.ops` grant 时暴露与放行 |
| `obs_diagnose_run` | Observe／`ControlPlane` | `lucy_ops_diagnose` | `probe: true`（ODC）；`requestId`↔`request_id`、`timeWindow`↔`time_window` 白名单映射 | `allow.ops` 显式覆盖诊断查询＋`governance` 域 |

*与品牌外观配置（`branding.yaml`）绝对正交*：注册表内的 `canonical_name`、`aliases[]`、`capability_id`、Resource URI（`skill://`）、握手 `serverInfo.name`（固定为 `"semantic-mcp-gateway"`）与错误枚举均固定为领域中性协议契约，**严禁随 WebUI 品牌配置动态变化**。

## 3. 会话默认 Profile、全响应面同源派生与无感升级合同

1. **标准会话默认 `canonical` 与受控 `legacy` 逃生（`ADJ-004`）**：
   - 标准 MCP 客户端连接 `/mcp` 时无需携带任何自定义握手字段，会话在 `initialize` 时**默认绑定 `canonical` profile**，`tools/list` 仅暴露已完成映射的规范工具名（0 个 `lucy_*`／`kx_*`／`sl_*`）。
   - **Header 逐请求校验与会话绑定冻结规则**：
     - 每次 `/mcp` 请求（含 `initialize` 与后续 `tools/list`／`tools/call`）均校验可选 HTTP Header `X-MCP-Tool-Profile`（仅允许缺失、`"canonical"` 或 `"legacy"`，大小写不敏感）；非法值一律 HTTP `400` fail-closed，返回稳定信封 `{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid X-MCP-Tool-Profile header","data":{"reason":"INVALID_TOOL_PROFILE_HEADER","allowed":["canonical","legacy"]}}}`。
     - 会话 profile 仅在 `initialize` 时由 `headerProfile ?? agentConfig.pinnedToolProfile ?? "canonical"` 确定并随 `mcp-session-id` 不可变固化，绝不在 `listChanged: false` 会话中途静默切名。
     - 携带已存在 `mcp-session-id` 的后续请求若未带该 Header，沿用会话已绑定 profile；若显式传入与会话已绑定值**不一致**的合法 `X-MCP-Tool-Profile` 值，一律 HTTP `400` fail-closed（`data.reason: "TOOL_PROFILE_MISMATCH"`），严禁静默切换或静默忽略。
   - `tools/call` 在双轨期内对两种会话均接受该身份已获授的 `legacy_aliases` 调用（满足旧自动化脚本硬编码直调兼容）。
2. **存量业务规程（Skill／Wiki）无感桥接**：
   - 仓库内置 `skills/` 下所有硬编码旧工具名的规程文件（含 `domains/asset_finance/*`、`lucy-ops/ops-questioning.md` 等）随本条实施同步更新为规范工具名。
   - `canonical` 会话的 `initialize instructions`（完整动态指引、1 秒截止降级基础指引、`integration` 极简指引三条路径）必须在「工具发现」段固定注入一行轻量**历史规程旧名映射声明**（控制在 80 tokens 以内）：指示模型当读取到的客户私有 Skill、Wiki 或上下文提示提及 `lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_continue_question` 等历史工具名时，直接映射调用当前 `tools/list` 可见的对应规范工具，**禁止直接向宿主发起未列出的旧工具名调用**。
3. **全响应面工具名同源派生与错误信封层去代号**：
   - 不仅是 `initialize instructions` 正文与示例，**所有运行时错误、问询预算耗尽与选表歧义门禁回执**（含 `inquiry-feedback.ts`、`source-ambiguity-gate.ts`、预算续查信封中的结构化 `next_step`、`recovery`、`feedback.next_tools` 及恢复指引文案）引用的工具名，必须统一通过注册表 `formatToolNameForSession(capabilityId, sessionProfile)` 按当前会话 profile 动态渲染——`canonical` 会话返回 `data_session_continue`／`data_schema_get`／`data_query_run`，`legacy` 会话返回对应 `lucy_*`，严禁跨 profile 悬空指引。
   - **全部写死标识与错误层同步中性化（Step B 必改清单）**：
     - MCP 握手 `serverInfo.name`（含 `mcp-proxy.ts` 正常路径与 `localInitializePayload` 降级路径）及上游握手 `clientInfo.name` 同步切为 `"semantic-mcp-gateway"`；
     - MCP 工具错误与诊断回执层标识全部改输 `originLayer: "mcp_gateway"`（覆盖 `mcp-proxy.ts` 中全部 6 处写死 `"lucy_proxy"`，含 `drain_abort` 触发记录），超时分类 `kind` 输出 `"gateway_inactivity_timeout"`／`"gateway_hard_deadline"`（自 `REQ-0262` Wave P0 提档并入）；
   - `request-client-meta.ts` 的 `LUCY_SELF_NAMES` 自报名占位集合同步纳入 `"semantic-mcp-gateway"`；问询追踪、原话捕获（`inquiry-capture.ts`）与企业消费统计（`usage-classification.ts`、`question-cost-*`）统一改读 `capability_id` 与注册表元数据，确保新旧工具名调用产生完全一致的审计步骤分类与成本计量。

## 4. 规范化、持久操作幂等与 WebUI 角色工具双轨保真

1. **鉴权前置与白名单参数归一化（对齐 `REQ-0284 v0.6-draft` 唯一公开映射）**：
   - 请求进入 `tools/call` 后，先按 `REQ-0200` 完成协议必需字段解析、凭据认证、精确注册表条目解析及**不依赖业务目标的工具级＋静态 `action`/`view` 级通道前置判定**；无通道直接按既有工具拒绝码停止，零对象读取、零参数诊断泄露。
   - 通道放行后，仅对注册表 `param_whitelist_map` 声明的协议控制键执行 `camelCase`／`snake_case` 映射：新旧键同时传入且值语义相等时合一，值不等时立即拒绝，绝不静默择一。为与 `REQ-0284 v0.6-draft` §2.4／§3 保持唯一公开错误信封口径，所有控制键别名冲突（含 `orderBy`↔`order_by` 及 `connection_id`、`name_kind`、`resume_token`、`template_id`、`route_id`、`continue_token`、`concept_id`、`request_id`、`time_window` 等全部白名单键）在公开 MCP 错误信封中统一返回 `reason: "invalid_arguments"`，审计 `reason_param` 统一采用 `invalid_arguments:<tool>:<canonical_param>_conflict`（如 `invalid_arguments:data_query_run:order_by_conflict`），协议内标签 `CONFLICTING_ARGUMENT_ALIAS` 仅作内部／诊断标识，**绝不引入第二个公开 `reason` 值**。旧别名带固定 `action`/`view` 时若请求参数试图传入异值 `action`/`view` 立即拒绝；用户业务查询表达式与文档内容原样透传不改写。
   - **Step A／Step B 与同车需求边界**：`REQ-0284` 负责在现行查询与解释面收敛 `orderBy`↔`order_by`、维度／指标别名与统一错误信封；本条 **Step A** 仅收口内部 `ToolRegistry`、消费者同源派生与角色工具页双轨保真，不切换默认对外工具名；**Step B** 切换默认 `canonical` profile、`serverInfo.name: "semantic-mcp-gateway"` 与错误层 `originLayer: "mcp_gateway"`，下游 `REQ-0290` 显式依赖 Step A／Step B 顺序就位。
2. **跨别名稳定幂等与崩溃恢复**：
   - 持久写操作稳定命名空间固定为 `(instance_binding, original_actor_namespace, operation_namespace_id, idempotency_key)`，其中 `operation_namespace_id` 由注册表绑定至稳定能力族，不随新旧工具名或 Schema 小版本变化。
   - 旧 `plan_id` 保留原始摘要字节与冻结旧版 decoder；在原单实例共享写锁与持久事务内，同时查回旧／新兼容索引并执行唯一认领（`claim once`），阻止旧名与新名并发查空各建一条 operation。
   - 旧名 `dry_run` 预演→新名 `commit`、旧名提交成功但回包丢失→新名重放、成功更新或删除后的同键回执查回，均命中同一持久 operation 且只执行一次业务写；查回先核当前回执可读授权，不因目标对象已被本次操作删除或 revision 已前移而误报错。历史若存在同 key 跨旧工具碰撞组，预检识别后阻止该组混并，不覆盖旧记录、不二次执行。
3. **WebUI 角色工具权限页双轨读写保真（`/admin/roles/new`、`/admin/roles/:roleId`）**：
   - `/api/admin/mcp-tools`、`rolePermissionDraft.ts` 与 `RoleToolGrants.tsx` 从 `ToolRegistry` 同源派生规范可授工具清单、能力域分组及「只读问答」「业务问答」预设，消除现有 `lucy_fetch_detail` 等漏登项（控制面工具仍归 `allow.ops`，不在 `allow.tools` 勾选列表混列）。
   - **零伪脏状态与配置保真**：打开 `access.yaml` 中存有旧工具名（如 `lucy_catalog`、`lucy_query`）的存量角色时，草稿解析器按注册表映射点亮对应规范工具复选框及预设匹配态，并保留原底层工具字面量快照——治理方**未修改工具权限分节时，`rolePermissionDraftHash` 与基线严格相等（不误报未保存更改）**，仅编辑行策略或表范围并保存时原 `allow.tools` 字面量保持稳定；当治理方显式变更工具勾选或点击预设时，保存写入规范化能力集且运行时对新旧 `allow.tools` 双读等价生效。

## 核心流程（伪代码）

```text
activateRegistryOrFailClosed(candidate):
  assert unique(canonical_name, aliases) and allPrefixesIn([data_, metric_, wiki_, skill_, gov_, obs_])
  assert noAliasTouches(ABSOLUTE_DENY_TOOLS) and allPolicyRefsComplete(candidate)
  swapAtomicCommittedRegistry(candidate) # bad candidate never replaces last good registry

parseToolProfileHeaderOrThrow(httpHeaders):
  headerProfile = parseOptionalHeader(httpHeaders, "x-mcp-tool-profile") # null | "canonical" | "legacy" | invalid
  if headerProfile == "invalid":
    throw ProtocolError(400, "INVALID_TOOL_PROFILE_HEADER")
  return headerProfile

negotiateSessionProfile(initRequest, httpHeaders, agentConfig):
  headerProfile = parseToolProfileHeaderOrThrow(httpHeaders)
  return headerProfile ?? agentConfig.pinnedToolProfile ?? "canonical"

assertExistingSessionProfileMatchesHeader(session, httpHeaders):
  headerProfile = parseToolProfileHeaderOrThrow(httpHeaders)
  if headerProfile != null and headerProfile != session.profile:
    throw ProtocolError(400, "TOOL_PROFILE_MISMATCH")

onInitialize(session):
  profile = negotiateSessionProfile(session.initRequest, session.headers, session.agent)
  session.bindImmutableProfile(profile)
  visibleTools = computeAuthorizedVisibleTools(session.identity, registry, profile)
  instructions = renderInstructionsFromRegistry(session.identity, visibleTools, profile, {
    includeLegacySkillAliasBridge: (profile == "canonical")
  })
  return { serverInfo: { name: "semantic-mcp-gateway", version }, capabilities, instructions }

onToolsCall(session, request):
  assertExistingSessionProfileMatchesHeader(session, request.headers)
  identity = authenticateAndCheckActive(session)
  resolved = registry.resolveToolOrAlias(request.name) # exact match; no prefix/regex guessing
  applyOriginalPrecedence(identity, resolved) # AbsoluteDeny / tool_unclassified / global deny / degraded
  # REQ-0200: tool + static locked/requested action-view channel check BEFORE arg diagnostics
  staticActionOrView = resolved.lockedActionOrView ?? peekStaticActionOrView(resolved, request.args)
  requireToolAndStaticActionChannel(identity, resolved, staticActionOrView) # fails with tool_forbidden / ops_not_granted
  normalized = mapWhitelistedControlFieldsOnly(resolved, request.args, staticActionOrView) # business field names untouched
  if resolved.isAggregatedReadProbe and normalized.requestedSections is empty:
    grantedSections = filterGrantedSectionsOrThrowUnavailable(identity, resolved) # authority unreadable -> retryable fail-closed
    if grantedSections is empty:
      throw TypedDenial("ops_not_granted", resolved.canonical_name) # never return empty payload + ungranted_omitted
    normalized.effectiveSections = grantedSections
    normalized.omittedUngranted = diffSections(resolved.allSections, normalized.effectiveSections)
  else:
    targetSet = extractTargetReferencesWithoutObjectRead(resolved, normalized)
    requireCompleteObjectAndRowPolicies(identity, resolved, normalized, targetSet)
  if resolved.isWrite:
    return executeIdempotentWriteUnderSharedLock(identity, resolved, normalized, session.profile)
  result = executeReadWithSingleBudgetTicket(identity, resolved, normalized)
  return projectVerifiabilityAndProfileAwareNextSteps(result, session.profile, originLayer="mcp_gateway")
```

## 验收与完成定义

| ID | 后续必须核对的可证伪判据（本次未执行） |
|---|---|
| SC-01 | **默认 `canonical` 无感问数与 `legacy` 逃生**：未带自定义头的标准纯 MCP 客户端连接后默认进入 `canonical` profile，`tools/list` 100% 为规范名（零 `lucy_*`／`kx_*`／`sl_*`）并完成目录→结构→查询独立真值闭环；带 `X-MCP-Tool-Profile: legacy` 或 Agent 钉选 `legacy` 时精确暴露旧名且原请求成交，非法头值 400 fail-closed；会话中途工具名不漂移。 |
| SC-02 | **存量 `access.yaml` 最小主能力准入与子视图不扩权**：存量仅含 `lucy_read_source`（无 `lucy_freshness`／`entity_details`）与 `lucy_catalog`（禁 `discover_data`）的只读角色（如 `demo_readonly`）升级后在 `canonical` 下直接可见并可调 `data_catalog_list` 与 `data_schema_get`，但不能越权执行无界跨目录搜索；`obs_status_get`／`obs_inventory_list` 空参调用仅返回已授 section／域计数并标注 `ungranted_omitted`，显式传未授项及 `obs_wiki_inventory_list` 无 `wiki` grant 均返回 `ops_not_granted`，跨 grant 不拼接。 |
| SC-03 | **协议控制键白名单合一与业务字段零篡改**：`param_whitelist_map` 内的新旧键（如 `connectionId`/`connection_id`、`nameKind`/`name_kind`、`resumeToken`/`resume_token`）同值合一、异值冲突拒绝；旧别名固定 `action`/`view` 不可被参数覆盖；`data_query_run` 的 `filters`／`dimensions`／`measures` 中含 `camelCase` 物理业务列名（如 `customerId`）及写工具 YAML/Markdown 正文时逐字符原样保留、零误改。 |
| SC-04 | **跨别名持久操作单次认领与崩溃重放**：旧名 `dry_run` 预演→新名 `commit`、旧名提交丢回包→新名重放、同键新旧名并发首次查空及重启恢复均落入同一稳定 `operation_namespace_id` 且只写一次；成功更新／删除后的同键回执查回不因对象已删或 revision 前移失败；旧摘要字节不被重算伪造。 |
| SC-05 | **幂等冲突阻断与撤权即时生效**：同稳定命名空间与 key 下换 `action`／目标或参数不等价立即拒绝，不建第二键；预演后撤权或过期不可凭旧 `plan_id` 提交或读取敏感回执；历史碰撞组预检识别并阻断混并。 |
| SC-06 | **预算档位与容量租约恒等**：`data_template_run` 归入 `DataPlane` 并走 `query` 预算唯一计费入口，新旧别名调用均只扣一次票据；`query`／`metadata`／`none` 预算桶、元数据执行池与 `integration` 借用闸保持不变，超时／取消不提前释放真实在途容量。 |
| SC-07 | **安全红线与坏注册表防护**：6 个 `AbsoluteDeny` 原名及任何别名、未知工具、循环或冲突映射均被代码级基线或激活校验拒绝；坏注册表候选不替换已生效表；`skill://` 与 `lucy-skill://` Resource URI 共享同一对象级 `skill-acl` 双向同权裁决。 |
| SC-08 | **会话生命周期、内联开题与 `0.43` P0 主路径零回归**：`active`／`inactive`／`unknown` 参与度、纯 MCP 预算续查（`data_session_continue`）与新题重开完整可达；若 `active` 开题未完全内联则仅条件暴露 `data_session_begin`（`canonical` 零 `lucy_begin_question`）；`data_schema_get` 支持 `sources[]` 1~4 表批量读与内联新鲜度，且完整通过 `REQ-0278` 行受限源白名单投影与 `REQ-0282` 物理表名／`name_kind` 消歧正负控。 |
| SC-09 | **同身份端到端问数效果与步骤对照**：固定代表题在同身份、同数据下对比切换前后：最终真值一致、普通事实题零新增强制前置调用、多表结构＋新鲜度读取往返次数净减少；仅凭工具总数减少而任务失败或步骤恶化的实现判不通过。 |
| SC-10 | **全响应面同源派生、错误层去代号与品牌绝对正交**：`initialize` 返回 `serverInfo.name === "semantic-mcp-gateway"`；完整动态、1 秒降级基础与 `integration` 三条 `instructions` 路径**以及**所有错误、预算续查、选表歧义恢复回执（`next_step`／`recovery`／`feedback.next_tools` 及文案）引用的工具名均与当前会话 profile 可见集 100% 一致（无跨 profile 悬空旧名）；错误信封输出 `originLayer: "mcp_gateway"` 与 `kind: "gateway_*"`；修改 `branding.yaml` 任意字段后，工具名、URI、`serverInfo` 与权限裁决 100% 不变。 |
| SC-11 | **存量业务规程无感桥接与追踪计量同源**：仓库内置 `skills/` 旧工具名清零；当客户私有 Skill／Wiki 正文仍含 `lucy_catalog`／`lucy_query` 等旧名文本时，`canonical` 会话凭 `instructions` 映射桥引导模型直接调用规范工具一次成交（零宿主本地 `Tool not found` 失败）；新旧工具名调用在问询追踪、原话采集与消费统计中归入同一 `capability_id` 步骤类别。 |
| SC-12 | **WebUI 角色工具权限页双轨读写与干净写窗验证**：`/admin/roles/new` 与 `/admin/roles/:roleId` 工具权限分节按能力域展示规范工具与兼容旧名提示，「只读问答」「业务问答」预设准确匹配；打开存量 v2 旧名角色未触碰工具分节时 `rolePermissionDraftHash` 零变化、保存其他分节不破坏原工具集；在干净写窗下修改工具勾选并确认保存后运行时即时生效且不打死 MCP 进程，真实前台浏览器完成 `E1`–`E18` 验证并分列页面与 API 耗时。 |

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行按子面判定；部署实况覆盖无 WebUI 账号的纯 MCP 客户端（Claude Code／Cursor／Codex 等）、WebUI 治理控制台及 Docker compose 单机环境。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：暴露多达 35 个带内部代号与重叠语义的工具，多表读取结构与新鲜度需多次往返，认证模板误归 `Meta`；报告面：独立账户看固定 URL | 问数面：客户端零改配默认获得高内聚规范工具集，`data_catalog_list` 支持关键词过滤、`data_schema_get` 单次批量读多表并内联新鲜度减少 RTT，存量私有规程与续查／歧义恢复无感衔接；报告面：未触碰 Live Report 路径 | 问数面 ↑／报告面 ＝ | SC-01、SC-02、SC-08、SC-09、SC-10、SC-11；未触碰 `webui/server/routes/reports` 路径 | — |
| P2 治理方 | 语义口径面：内置规程写死 `lucy_*` 工具名；权限授权面：`admin/mcp-tools.ts` 漏登明细与探针工具，五处清单手工同步易漂移 | 语义口径面：内置规程去代号且存量私有规程无需一次性重写即可被 Agent 正确映射；权限授权面：角色工具页同源展示完整规范能力与兼容旧名提示，打开存量角色零伪脏状态、预设准确匹配 | 语义口径面 ↑／权限授权面 ↑ | SC-02、SC-04、SC-05、SC-11、SC-12 | — |
| P3 运维方 | 运行观察面：6 个细碎探针空参调用与跨域权限排障繁琐，错误信封混杂 `lucy_proxy` 代号；交付运维面：担心工具改名要求现场批量改配置或重发 Token | 运行观察面：`obs_status_get`／`obs_inventory_list` 空参按已授裁剪返回并披露 `ungranted_omitted`，错误层与审计归因统一绑定 `capability_id`；交付运维面：存量 v2 `access.yaml` 与原 Token 零手工迁移直接升级可用，并提供 `X-MCP-Tool-Profile: legacy` 受控回退头 | 运行观察面 ↑／交付运维面 ＝ | SC-01、SC-02、SC-06、SC-07、SC-10；未新增部署形态或外部组件依赖 | — |
| P4 管理层 | 口径质量面：对外协议、工具清单与错误回执裸露研发代号且跨别名统计易分裂；业务结果面：消费汇总结果 | 口径质量面：MCP 协议全响应面与客户品牌正交解耦、领域中性，新旧名调用统一按稳定能力身份汇总问询步骤与成本；业务结果面：未改动经营业务报表计算公式 | 口径质量面 ↑／业务结果面 ＝ | SC-06、SC-09、SC-10、SC-11；未改业务语义层指标公式 | — |

## 夹具与验证边界

最低充分档为 `lean`，水位选型引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；优先复用本机已有 Docker named volume，配合小批量自建存量 v2 角色（含仅 `lucy_read_source`／无 `lucy_freshness` 角色、分域 `allow.ops` 探针角色、含旧工具名文本的自定义 Skill 夹具与哨兵行），严禁触发万表重灌。后续执行一律通过显式项目名的 `docker compose -f deploy/compose/<file>.yml -p <project>` 管理，一次性验证容器用 `run --rm`，验证结束执行 `docker compose down` 保留卷。

验证分层：Day-0 第一梯队必含「未改配存量 v2 Token 默认 `canonical` 第一笔纯 MCP 查数成交＋含旧工具名 Skill 规程无报错成交＋干净写窗下 `/admin/roles/:roleId` 保存一笔工具变更不打死运行时」；涉及 WebUI 角色页执行真实前台浏览器验证并分列页面导航至关键内容就绪耗时与 API 耗时。本轮仅修订设计文档，不启动环境、不跑测试或 UAT。

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：治理方在角色工具权限工作区按规范能力域勾选或套用问答预设，核对存量旧工具名兼容映射后确认保存
- 状态：首访：展示按能力域分组的规范工具及存量旧名映射标记；空：新建角色默认套用业务问答预设或提示至少选择所需工具；加载：候选工具请求在途时显示骨架占位并禁用全选与预设改写；错误：工具清单加载或保存校验失败时在面板内说明原因并保留草稿；0 条：搜索或筛选无匹配工具时提示清除筛选；成功：确认保存后回读规范与兼容授权一致且未触碰角色零伪脏状态；部分：合并工具仅持部分子能力时明确标注已受限的子视图范围
- 主动作：工具区预设与全选只改草稿，角色页保存区「确认保存」为唯一提交 primary，不做一级或二级导航及页内分页 Tab 增删改
- 决定信息：展示规范工具名、所属能力域、功能说明、兼容旧别名提示、预设匹配状态及受控排除的控制面与封禁边界
- 术语：工具权限、只读问答、业务问答已登记；本条新增「协议 profile」「稳定能力身份」内部契约词
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，草稿勾选变更、预设匹配状态与角色持久生效状态分别表达

## 元素清单

- E1｜/admin/roles/new｜首访｜工具权限区｜按规范能力域展示可授予工具及功能说明，不混列控制面与绝对禁止工具
- E2｜/admin/roles/new｜空｜工具选择区｜清空全部勾选时显示无工具提示并允许一键恢复只读问答或业务问答预设
- E3｜/admin/roles/new｜加载｜工具列表区｜候选工具读取期间展示加载占位并禁用全选与预设按钮防误写
- E4｜/admin/roles/new｜错误｜工具面板提示区｜候选读取或提交校验失败时在面板内展示可读原因与重试动作并保留已填草稿
- E5｜/admin/roles/new｜0 条｜工具筛选区｜筛选无匹配工具时说明无匹配结果并提供清除筛选入口
- E6｜/admin/roles/new｜成功｜角色确认回执｜新建保存后重新打开角色时规范工具勾选与预设匹配态精确保持
- E7｜/admin/roles/new｜部分｜子能力提示区｜勾选存在附加受限子视图的合并工具时清晰提示附加范围仍受角色表范围约束
- E8｜/admin/roles/new｜主动作｜预设栏与页尾保存栏｜预设切换仅修改本地草稿，页尾确认保存为该动作组唯一主按钮
- E9｜/admin/roles/new｜决定信息｜工具卡片与摘要栏｜展示已选可授工具计数、预设命中徽标、规范工具标识与中文职责摘要
- E10｜/admin/roles/:roleId｜首访｜工具权限区｜打开存量旧工具名角色时自动点亮对应规范工具并标注兼容旧名来源且草稿保持未修改干净态
- E11｜/admin/roles/:roleId｜空｜工具选择区｜移除角色全部工具时显式提示该角色将无法发起数据或知识工具调用
- E12｜/admin/roles/:roleId｜加载｜工具与审查抽屉区｜候选加载或差异预览计算在途时禁用重复提交并忽略过期响应
- E13｜/admin/roles/:roleId｜错误｜保存与预览提示区｜基准版本冲突或保存失败时提示刷新对比并完整保留用户当前草稿选择
- E14｜/admin/roles/:roleId｜0 条｜工具筛选区｜过滤条件无命中时显示零匹配提示且不丢失后台已勾选工具集合
- E15｜/admin/roles/:roleId｜成功｜审查抽屉与保存回执｜未改工具仅存其他分节时原工具字面量零误改，显式改工具确认保存后新旧会话同源生效
- E16｜/admin/roles/:roleId｜部分｜兼容映射提示区｜存量角色仅持有合并工具子集旧名时如实标注当前生效子视图范围而不虚报全开
- E17｜/admin/roles/:roleId｜主动作｜预设栏与审查提交区｜预设与清空为次级草稿操作，审查抽屉确认提交为该组唯一主按钮且取消不落盘
- E18｜/admin/roles/:roleId｜决定信息｜变更影响摘要区｜清晰对比变更前后工具增减及受影响 Agent 数量且技术工具标识开启防翻译保护

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md` (including §2.7 品牌与功能协议解耦规范).

New terms:
- `稳定能力身份`、`协议 profile`：仅用于内部注册表、协议兼容测试与架构治理文档，不作为面向普通业务用户的新产品概念或站点角色；WebUI 面向治理方继续使用既有的「工具权限」「只读问答」「业务问答」「权限范围」「操作回执」。

所有在 WebUI 或诊断回执中展示的工具标识符（如 `data_query_run`、`obs_status_get`、`lucy_query`）、Resource URI（`skill://...`）、路径与错误码节点均必须添加 `translate="no"` 与 `notranslate` 浏览器翻译防御。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 复用既有角色详情页与 `RoleToolGrants` 原有布局容器及 `webui/src/components/ui/` 原语，不新建页面路由、不改动任何一级／二级导航菜单或页内分页 Tab。
- [ ] 按钮层级遵守 `10-components-button.md` §3：工具面板内的预设与全选／清空均为次级草稿操作，页尾／审查抽屉「确认保存」在各自 action group 内保持唯一 `primary`。
- [ ] 加载、空、0 条、错误与兼容映射提示状态均遵循 `16-patterns-states.md` 面板内就地反馈规范，并通过 `npm run lint:design-system`。

### Exceptions (If Any)

- 无。本条不引入任何新视觉组件或新布局模式。

### Follow-up Needed

- 无。`v0.45.0` 的 `REQ-0214`（UX/UI 全量统一）与 `REQ-0251`（职责分授）按各自独立合同推进。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-19 | 委托人批准正式终稿确权（**S2**）；经 R1/R2 两轮源码对照对抗性评审清零全部阻塞项与缺口，回链评审与确权记录；UAT 仍为 `NOT RUN` |
| v0.6-draft | 2026-12-19 | 闭环阶梯 2 对抗性评审 R1：修正 §1／§2.2 精确计数口径（基线 23 默认 + 1 条件 `data_session_begin` = 24）并更新同车 `v0.44.0` `REQ-0264`（S2 v1.0）／`REQ-0175`（S0）现状；冻结 `X-MCP-Tool-Profile` 逐请求校验、`400 INVALID_TOOL_PROFILE_HEADER` 信封与会话中途换头 `400 TOOL_PROFILE_MISMATCH` fail-closed；补齐聚合只读探针空已授集／权威不可读 fail-closed 护栏、`mcp-proxy.ts` 全部写死点（含 `localInitializePayload`、上游 `clientInfo.name`、6 处 `lucy_proxy`）、三波串行合入顺序及控制键冲突 `reason_param` 通用格式；维持 S1 草案 |
| v0.5-draft | 2026-12-18 | 同步 `REQ-0284 v0.6-draft` 错误信封与 `order_by_conflict` 唯一公开映射（`reason: "invalid_arguments"`）、明确 Step A/B 与 `REQ-0290`/`REQ-0284` 边界并补齐测试台 `UAT-SUITE-MCP-TOOL-REGISTRY` 勾连；维持 S1 草案，无运行代码或 UAT 授权 |
| v0.4-draft | 2026-12-17 | 按委托人确认的架构与产品审阅裁决（`ADJ-004`／`ADJ-005`）全面加固 P1 问数无感升级合同：明确标准会话默认 `canonical` profile 与 `X-MCP-Tool-Profile: legacy` 逃生，落盘 ADR-01～04 及 35→23 精确映射总表（含 `obs_wiki_inventory_list` 隔离、空参按已授裁剪、`data_catalog_list` 万表关键词分页、`data_schema_get` 多表批量读及对 `0.43` `REQ-0278`／`REQ-0282` 的承接），补齐存量 `access.yaml` 最小主能力准入、白名单参数归一化（禁改业务字段）、`instructions` 历史规程映射桥＋内置 `skills/` 同步、全响应面（含 `next_step`/`recovery`/`feedback`）工具名同源派生、错误信封 `originLayer` 中性化、追踪统计 `capability_id` 归因，以及合规的四画像子面判定、架构对齐元数据与角色工具页交互合同；维持 S1 草案，无运行代码或 UAT 授权 |
| v0.3-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`（姊妹合同 REQ-0262 仍留 `v0.45.0`）；维持 S1 草案，无实现或 UAT 授权 |
| v0.2-draft | 2026-12-12 | 承接去代号长期演进方案（计划 `v0.45.0`）：纳管 `v0.42` 指标发现工具（`metric_search`／`metric_get` 及 `lucy_metric_*` 兼容别名），增补 `serverInfo` 去代号、`instructions` 按协商 profile 同源派生工具名及与 `branding.yaml` 正交隔离契约（SC-10），明确与姊妹合同 REQ-0262 边界 |
| v0.1-draft | 2026-12-12 | 承接已批准建议，起草P0功能合同，计划v0.45.0；本次仅文档，无实现、无UAT |
