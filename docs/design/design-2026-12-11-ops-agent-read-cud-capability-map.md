# Lucy OPS 角色全量 Read / CUD 能力架构与阶段一落盘设计

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy OPS 角色全量 Read / CUD 能力架构与阶段一落盘设计 |
| 文档类型 | Design（现状盘点 + 能力全景 + 分波规划） |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-11 |
| 仓库基线 | `project-lucy` `v0.41.1`（分支 `lucy-v0.41`） |
| 基于材料 | `webui/server/ops/{control-plane,ops-tools,ops-grants,ops-batch}.ts`；`webui/server/ops/probes/registry.ts`；[REQ-0182 设计](design-2026-12-03-ops-full-config-assistant-mcp.md)；[REQ-0182 Program Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0170](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md)；[REQ-0228 Spec](../specs/lucy-20261209-ops-observability-control-surface-spec.md)；[REQ-0231](../backlog/entries/REQ-0231-ops-role-connection-visibility-vs-admin-only-ruling.md) |
| 输出位置 | `docs/design/design-2026-12-11-ops-agent-read-cud-capability-map.md` |
| 状态 | **草稿（供评审与立项对齐）。不构成开发授权；未修改任何运行代码或需求池主表。** |

---

## 1. 背景定位与两阶段演进

当前企业客户服务器大多处于内网隔离环境，既无法直连外部大模型，也尚未部署私有化模型，因此 Lucy 核心系统本身不内置 LLM 并非短板，反而是保持核心数据层轻量、确定、可审计的合理边界。

在当前阶段，**由 OPS 角色承载 Lucy 在运维侧的 Agent + LLM 能力**（探查、诊断、维护、变更与回归验证）：模型与 Agent 运行在运维侧，Lucy 通过标准 MCP 控制面暴露结构化工具，绝大多数原本需要人在 WebUI 点击或经 API 操作的能力，理论上都应收口为 OPS 的 **Read（只读探查）** 与 **CUD（受控创建/更新/删除）** 两类工具。

整体按两阶段推进：

1. **阶段一（本文聚焦）：完整释放 OPS 的 Read 与 CUD 能力面**——在不破坏既有数据面（`:7879/mcp` R1 契约）与安全红线的前提下，基于仓库已有的 `webui/server/ops/` 控制面基础设施，把全量运维与配置能力系统化暴露为 MCP 工具。
2. **阶段二（后续演进）：OPS 闭环与运维剧本化**——在完整 Read/CUD 工具面之上叠加标准化 Runbook / Skill 编排，形成「Read 取证 → LLM 归因与影响评估 → CUD 预演与审批提交 → Read / Eval 自动验证」的运维闭环。

---

## 2. 代码库现状盘点（基线 `v0.41.1`）

经实读 `webui/server/ops/` 与 `docs/`，Lucy 并非从零开始，而是已经具备一套高标准的控制面底座，但**工具覆盖面尚不完整、且分布在多条在途 Spec 中**。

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

1. **`REQ-0182` 完整配置助手 MCP（2026-12-03 v0.1-draft，S0/S1 草稿未开发）**：
   - `REQ-0175`（C1a）：`lucy_ops_wiki_content_apply` + 可选 `lucy_ops_wiki_access_apply`
   - `REQ-0176`（C1b）：`lucy_ops_semantic_publish`（整批语义发布与索引）
   - `REQ-0177`（C2）：`lucy_ops_role_apply`、`lucy_ops_row_policy_apply`（窄包授权角色与行策略）
   - `REQ-0178`（C3）：`lucy_ops_agent_apply`、`lucy_ops_token_issue`（Agent 绑定与 Token 签发/吊销）
2. **`REQ-0228` 后续切片（已定稿，未开发授权）**：
   - 切片 A3：`runtime_status.audit_coverage` 审计写入健康与缺口水位（依赖 `REQ-0220`）
   - 切片 C（运维动作）：C1 `canary`、C2a `catalog reload`、C2b `skill reload`（C3 运行时 reload 暂缓；独立手动 reindex 待归属 OQ-16）

---

## 3. 全量 Read / CUD 能力全景与缺口矩阵

对照 Lucy WebUI 6 大管理域与 `OpsAssetKind`（6 个域），梳理出**已落地 / 已有 Spec 待授权 / 全新空白缺口**的全景视图：

| 资产域（`OpsAssetKind`） | 已落地（`v0.41.1`） | 已有 Spec 待授权 | 新增缺口（WebUI/API 已有，OPS 尚未覆盖） |
| :--- | :--- | :--- | :--- |
| **`governance`**<br>运行态 / 连接 / 权限 / 审计 / 调试 | **Read**：`runtime_status`、`connection_status`、`diagnose`、`concept_*`、`lucy-ops` SQLite<br>**CUD**：`connection_tables`、`concept_*` | **Read**：A3 `audit_coverage`（`REQ-0228`）<br>**CUD**：`role_apply`、`row_policy_apply`（`REQ-0177`）；`agent_apply`、`token_issue`（`REQ-0178`）；`canary`、`catalog_reload`（`REQ-0228` 切片 C） | **Read**：单连接脱敏 Profile 与已发现表清单明细；MCP 调试台 `acl-preview` 只读决策预演；发布就绪度评估摘要（`release-readiness-package`）；运维步骤明细（`ops-steps`）<br>**CUD**：数据库连接 Profile 新建/编辑/删除（带引用守卫）；Schema Manifest 上传/追加；受控单次连接测试（带速率上限，与冷缓存探针隔离）；MCP 调试台白名单 `live-smoke`；审计清理（`scrub` / `purge`）与证据包导出 |
| **`semantic`**<br>表语义资产 | **Read**：`semantic_inventory`（仅计数）<br>**CUD**：`source_import`（导入/回滚） | 无 | **Read（高优缺口）**：表语义清单与完成度查询、单表 `_schema/*.yaml` / overlay 只读详情、表 YAML 版本历史与保存前 Diff——缺少对象级 Read 时，OPS Agent 无法精准定位字段问题并生成 `source_import` 补丁 |
| **`publish`**<br>语义发布 | **Read**：`publish_status`（发布权威/待办总量/最近 reload） | **CUD**：`lucy_ops_semantic_publish`（`REQ-0176`）<br>**待归属**：独立手动 reindex（OQ-16） | **Read**：发布工作台影响面分析（`publish-impact`）、发布门禁校验明细（`publish-gate`）、历史发布记录列表 |
| **`wiki`**<br>业务 Wiki | **Read**：`wiki_inventory`（全量清单元数据，无正文） | **CUD**：`lucy_ops_wiki_content_apply`、`lucy_ops_wiki_access_apply`（`REQ-0175`） | **Read**：Wiki 文档版本历史查询（正文读取继续走既有 `wiki_read`，维持 D12 跨 ACL 隔离红线） |
| **`skill`**<br>业务 Skill | **Read**：`skill_inventory`（仅计数） | **CUD**：`skill_reload`（`REQ-0228` 切片 C2b） | **Read & CUD（整域缺口）**：Skill 列表/内容/校验结果只读查询；`lucy_ops_skill_apply`（Skill 文件增删改与静态校验）——目前不在 `REQ-0182` 四波中 |
| **`eval`**<br>质量评测 | **无（0 工具）** | **无** | **Read & CUD（全域空白，枚举已占坑）**：<br>- **Read**：评测用例/Suite 查询、Eval Run 历史与结果明细、趋势监控（`trend` / `top-failures` / `drift-distribution` / `config`）、现场提问、安全评测候选列表<br>- **CUD**：用例 CRUD 与 Suite 导入、发起/取消 Eval Run、调整 Monitor 黄/红线阈值、抽取/审定/晋升安全评测候选 |

### 明确不进入 OPS MCP 的安全红线（非目标）

沿用 `REQ-0170`、`REQ-0182` 与 `REQ-0228` 已定边界，以下能力保持留在 Admin WebUI 或宿主机 Runbook，不向 OPS MCP 开放：

- **高危发权与站点账户**：`bootstrap` 引导、WebUI 登录账户与改口令（`admins.yaml`）、`allow.ops` 首次授予/扩权、全启用表宽包发权（须由 Admin 经 WebUI 确认）。
- **凭证明文与系统设置**：`.ktx/secrets/*` 与数据库口令读取、Token 明文落盘日志、SMTP/OIDC、品牌外观、License 激活。
- **宿主机特权运维**：容器镜像升级、卷备份/整实例恢复、K8s / Docker Compose 编排操作（保留在 Runbook）。

---

## 4. 阶段一统一工程约束

为确保释放全量 Read + CUD 后系统依然可控、可审计、不漂移，所有新增工具必须遵守同一套底座契约：

1. **三处接线唯一来源**：任何新工具必须同时登记在 `control-plane.ts`、暴露于 `opsToolDescriptors()`、并在 `ops-tools.ts` 中路由到对应 handler；未登记工具一律在 ACL 阶段 `tool_unclassified` 拒绝。
2. **Read 统一 ODC 披露合同**：所有只读探针/明细工具必须显式返回 `read_state`、`as_of`、`checked_at` 及必要的 `coverage_status` / `stale`；实时源失败一律 `unready`，不得回退旧值或伪装为 `0`。
3. **CUD 统一 `preview → commit` 与幂等**：所有写工具必须支持 `dry_run: true` 预演（返回目标清单、Diff 与影响面摘要）；真实提交强制携带 `plan_id`、`confirm_digest`、`idempotency_key`，经 `ops-batch.ts` 走锁与原子组执行，并遵守 `OpsToolAuthority` 写前/后锁双重权威复核。
4. **角色包分层授权，不做“超级 OPS 角色”**：沿用 `REQ-0170` 原则，将 Read 探针包、配置写包（按域拆分）、运维动作包、评测回归包拆分为独立角色模板，由 Owner 按需组合授予，不破坏现有 `lucy_ops_reader` 与普通问数主路径。
5. **独立审计归因**：所有 OPS MCP 写操作必须落入 `config_change_log` 与 `/admin/ops-steps`，明确标明 `source=mcp`、`actor`、`delegated_from` 与变更原因，不得混同为 `local-admin` 或 `ui_admin`。

---

## 5. 阶段一分波落地建议（与现有需求池衔接）

结合仓库当前状态，建议将阶段一拆为 **4 个可执行波次**，优先释放“已有 Spec”和“能立刻跑通维护闭环”的能力：

| 波次 | 目标 | 涵盖条目 / 新增能力 | 交付价值 |
| :--- | :--- | :--- | :--- |
| **Wave 1：解锁在途核心 CUD** | 释放已写好 Spec 的日常治理写能力与运维动作 | `REQ-0175`（C1a Wiki）→ `REQ-0176`（C1b 语义发布）→ `REQ-0177`（C2 Role/Row Policy）→ `REQ-0178`（C3 Agent/Token）；并行推进 `REQ-0228` 切片 C（`canary` / `catalog reload` / `skill reload`） | 运维高频配置与常规动作不再回 WebUI |
| **Wave 2：补齐对象级 Read 与 Skill 域** | 解决「只见计数、不见明细」导致的 Agent 无法精准定位与改写问题 | 新增 `semantic` 单表 YAML/完成度/Diff/历史 Read、`publish` 影响面与 gate 明细 Read、`acl-preview` 预演、`skill` 明细 Read + `lucy_ops_skill_apply` | 打通「精准探查 → 生成补丁 → Preview/Commit」的语义/Wiki/Skill 维护闭环 |
| **Wave 3：激活 `eval` 域（Read + CUD）** | 填补 `OpsAssetKind.eval` 的 0 工具空白 | 新增 `eval` 用例/Suite Read+CUD、Eval Run 触发与结果读取、Monitor 趋势/Top Failures/阈值配置、安全评测候选审定与晋升 | OPS Agent 每次改完语义/Wiki/权限后可直接跑自动化回归验证，形成质量闭环 |
| **Wave 4：连接生命周期与高阶审计** | 覆盖剩余低频高危运维面 | 连接 Profile 新建/编辑/删除（含引用守卫）、Schema Manifest 上传、受控单次连接测试、`release-readiness-package` 与审计 `export-pack` | 基本对齐 WebUI 全部非 Admin 红线能力，阶段一收口 |

---

## 6. 待委托人拍板的 3 个前置决策

1. **Wave 1 是否优先按 `REQ-0175`（C1a Wiki）+ `REQ-0228` 切片 C（`canary` / `catalog reload` / `skill reload`）率先解冻评审并推进开发授权？**（这两项均无 `L25-11` 硬阻塞，最快出活。）
2. **Wave 2 的对象级 Read（单表 YAML / Skill 正文）是否沿用 `allow.ops` 按连接/按域显式授权，且不默认塞进现有 `lucy_ops_probe_reader` 模板？**（建议默认隔离，防止只读巡检角色权限膨胀。）
3. **Wave 3 的 `eval` 域（目前 0 工具）是否单独建一条新需求入 `docs/backlog/`，作为阶段一的核心质量闭环？**
