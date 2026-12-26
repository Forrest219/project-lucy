# Schema Manifest 新增表追加与单表语义只读 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Schema Manifest 新增表追加与单表语义只读 MCP Spec |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 本次优化计划版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 撰写日期 | 2026-12-13 |
| 修订日期 | 2026-12-19 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §4.5 · MCP §6.1 · AUTH-02 · ADJ-004 · ADJ-005 |
| 基于材料 | [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md)；[OPS 能力地图 v0.5](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)；[P1-90 Schema Manifest 表追加 Spec](lucy-20261125-schema-manifest-table-append-spec.md)；[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md)；[L25-16 控制面 Spec](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md) |
| 适用范围 | 纯 MCP 控制面：`gov_schema_manifest_apply` 与 `gov_source_semantic_get`；Docker／MCP |
| 输出位置 | `docs/specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜v1.0 UAT PASS WITH FINDINGS 已收口（2026-12-25 委托人授权 S3 实施、独立 CR 通过并完成隔离 Docker `lean` Day-0 UAT 首轮＋复测 59/59 PASS，PR #242；保留非阻断 Finding `G-01`/`F-01`；≠ 可上线） |
| 关联需求 | [REQ-0264](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) |
| 关联上游 | [P1-90 Schema Manifest 表追加](lucy-20261125-schema-manifest-table-append-spec.md)（S5.func 后端服务复用） |
| 测试台 | registered（[UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP](../qa/uat/suites/ops-schema-manifest-mcp/suite.md)）；PASS WITH FINDINGS |
| 评审记录 | [R1](../reviews/2026-12-18-req0264-spec-suite-review.md) · [R2 S2](../reviews/2026-12-18-req0264-s2-adversarial-review.md) · [R3 复审](../reviews/2026-12-19-req0264-s2-reverification-r3.md) · [S2 终稿确权](../reviews/2026-12-19-req0264-s2-final-confirmation.md) · [S5 收口记录](../reviews/2026-12-25-req0264-s5-closure-record.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：持有效 `allow.ops`（`semantic` 域与显式连接范围）的治理 Agent，可经纯 MCP 读取授权连接下的单表语义资产（Manifest 片段／overlay／overlay 版本／Diff），并向既有 Schema Manifest 以 `preview → commit` 方式 create-only 追加**一张**新表，与既有 `lucy_ops_source_import`（update-only）构成无头语义运维闭环。
- 本条出口：SC-01–SC-12（均为后续验收设计，本次不执行）。
- 不在本条出口：整批语义发布（归 `v0.45.0` `REQ-0176`，受 W-B／G31／D8 门控）；Wiki 写入（归同列车 `REQ-0175`）；既有 `lucy_ops_source_import` 改名、`X-MCP-Tool-Profile: legacy` 路由与统一注册表重构（归 `v0.44.0` `REQ-0252`）；Manifest 版本历史与回滚读取 API（回滚走 release recovery journal，不在本条新增读接口）；`ktx admin reindex` 与 enabled-tables 自动化；WebUI 导航或页面改造；客户现场交付。
- 上线关系：本条收口不表示可上线；不代表完整配置助手（`REQ-0182`）或整批语义发布已就绪。

## 1. 背景与目标

现网控制面存在两处断层导致运维人员无法通过纯 MCP 完成日常语义层维护：

1. **新表纳管断层**：`lucy_ops_source_import`（`REQ-0161`，S5）严格限制为 update-only，新表会返回 `SOURCE_NOT_FOUND`；后端 `P1-90`（`webui/server/schema-manifest-append.ts`）虽已实现 `POST /api/schema-manifests/:conn/:schema/tables` 且达 S5.func，但尚未封装为 MCP 工具。
2. **对象级只读断层**：`lucy_ops_semantic_inventory` 仅返回文件计数，运维 Agent 无法查看授权连接下某张表当前的 `_schema/*.yaml`、overlay、overlay 版本历史或与候选内容的 Diff，难以在无头模式下精准定位口径问题并构造补丁。

按 [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §4.5、§6.1 与 `ADJ-004`，本条在 `v0.44.0` 直接启用规范工具名 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，不再新增 `lucy_ops_*` 历史命名债务。关于 `X-MCP-Tool-Profile: legacy` 双 profile 路由，本条与同列车 `REQ-0252` 分工明确：本条工具仅以规范名注册；若 `REQ-0252` 先行合入，UAT 同步校验 `canonical` 与 `X-MCP-Tool-Profile: legacy` 两态；若 `REQ-0264` 先于 `REQ-0252` 合入，则本条在默认 `canonical` 态独立验收，双 profile 交叉验证由 `REQ-0252` 补闭环。

## 2. 工具合同

### 2.1 `gov_schema_manifest_apply`（新建，受控写工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_schema_manifest_apply`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: true`；`ownerOnly: false`；`probe: false`；`defaultDryRun: true`；`atomicity: "batch_all_or_nothing"` |
| 底层复用与锁边界 | 直接复用 `webui/server/schema-manifest-append.ts`（`P1-90`）的 `planSchemaManifestAppend` 与抽取出的**无锁内层函数 `writeSchemaManifestAppendLocked`**：单表节点抽取、`TABLE_KEYS` 白名单、派生列拒绝（`OVERLAY_ONLY_KEY`）、1/2/3 段物理表名末尾段校验（`TABLE_NAME_MISMATCH`）、create-only（`TABLE_ALREADY_EXISTS`）、schema 大小写归一化、`EXISTING_STANDALONE_SHADOW` 告警；不另写第二套 YAML 写入器。**严禁嵌套取锁**：`withKtxYamlWriteLock` 为非重入锁（`ops-locks.ts` F08），MCP 提交由最外层 `withOpsWriteLocks(...)` 一次性持锁后调用 `writeSchemaManifestAppendLocked`；既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 继续经外层加锁包装 `writeSchemaManifestAppend` 调用 |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`schema_name`（必填）、`table`（必填，单表短名）、`yaml`（必填，非空单表 YAML 片段，语义对齐 P1-90 `{ table, yaml }`）、`dry_run`（布尔，**默认 `true`**，省略即预演；`ops-tools.ts` 按工具声明解析默认值，不破坏既有 `lucy_ops_*` 写工具兼容语义）、`plan_id` / `confirm_digest` / `idempotency_key`（提交必填）。**单次仅一张表**；不提供 `tables[]` 批量入参 |
| 写语义、C4.9 与幂等 | 强制两段式 `preview → commit`（复用 `ops-batch.ts`、`ops-idempotency.ts`、`ops-locks.ts`）：`dry_run: true` 零业务写入，返回归一化后的 `schema_name`、`rel_path`、`table`、Diff、`proposed_yaml`、`warnings[]`、`plan_id`、`confirm_digest` 与 before-image 摘要。提交 adapter 必须声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`，在 `withOpsWriteLocks` 获锁后、任何不可逆写盘前调用 `ctx.recheckAuthorityAfterLock()`（满足 `ops-batch.ts` C4.9），并在锁内**重新执行 `planSchemaManifestAppend`**，重判表仍不存在、before-image 摘要与 `confirm_digest` 一致、权威 grant 仍有效；任一失配拒绝且零业务写入（`effectPhase = "none"`，`persisted: false, runtimeAck: false`），返回重新预演指引。Split Runtime 下存在 `ctx.dataPlane` 时，复用 `ops-source-batch.ts` 同款 `runGuardedDependencyChange` / `commitDependency` 协同 WAL 激活 |
| 写后管线与失败状态机 | 写盘完成即置 `ctx.setEffectPhase("written")`，随后依次执行 `reloadCatalog(projectRoot)`、`validateSource`、`applySharedSemanticLegality`、`changedFiles`，回执透出 `writtenFiles`、`changedFiles`、`validation`、`warnings[]`、`nextSteps`（`PUT /api/connections/<conn>/enabled-tables`、`POST /api/semantic-assets/reindex`）。失败终态严格绑定 `effectPhase` 与 `ops-batch.ts` 四分类状态机：（1）写前拒绝（`effectPhase === "none"`）抛出带 `opsOutcome = Outcome.failed(...)` 或显式拒绝码，`persisted: false, runtimeAck: false`；（2）写盘已落盘（`effectPhase === "written"`）但 `reloadCatalog`、`validateSource`、`applySharedSemanticLegality` 或 Split Runtime 激活失败，不作静默半回滚，显式返回 `Outcome.recoveryRequired(...)`（Split Runtime 待激活返回 `Outcome.pendingActivation(...)`），回执如实披露 `persisted: true, runtimeAck: false` 与失败阶段及恢复指引 |
| 回执、审计与无副作用归类 | 复用 `annotateWaveAWriteReceipt`（修正其对 `failed` 的判断：仅当 `effectPhase === "written"` 且未回滚时 `persisted: true`，写前失败或回滚成功必须 `persisted: false`）：输出 `persisted`、`runtimeAck`、`operationId`、`warnings[]`。**单一审计归口**：`ops-audit.ts` 对 `gov_*` 规范名统一记账 `source: "mcp:gov_schema_manifest_apply"`（保留既有 `lucy_ops_*` 的 `lucy_ops:${toolName}` 兼容），同时记录 `actorType: "mcp_control_plane"`、`actor`、`delegated_from` 与规范工具名，同步写入 `config_change_log` 与 `/admin/ops-steps`，禁止伪装 `ui_admin`；`writeSchemaManifestAppendLocked` 接受 `auditMode: "caller_owned" \| "self_audit"`（MCP 传 `"caller_owned"` 避免与 `ops-audit.ts` 双写冲突；REST 缺省 `"self_audit"` 保持 `source: "schema_manifest_append_api"`）。所有写前拒绝码同步纳入 `mcp-proxy.ts` `OPS_NO_EFFECT_DENIAL_CODES`，保证 `access_log` 将写前合法拦截记为 `notExecuted` 而非 `failed` |
| 错误码 | 继承 P1-90：`INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、`YAML_PARSE_ERROR`；控制面：`ops_not_granted:gov_schema_manifest_apply`（角色无该工具授权）、`ops_grant_unmatched`（工具已授权但目标连接不在 grant scope 或跨 grant 拼接）、`ops_plan_not_found`、`ops_plan_expired`、`ops_plan_digest_mismatch`、`ops_confirm_digest_mismatch`、`ops_external_modification_detected`、`ops_authority_contract_unsupported`、`ops_idempotency_conflict`、`ops_idempotency_actor_mismatch`、`ops_operation_recovery_required` |

### 2.2 `gov_source_semantic_get`（新建，对象级只读工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_source_semantic_get`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: false`；`ownerOnly: false`；`probe: false`；`atomicity: "batch_all_or_nothing"`。在 `ops-tools.ts` 中按能力显式分派，携带真实 `connection_id` 经 `authorizeOpsTargets` 鉴权，不走 `concept:governance` 只读分支 |
| 支持视图（`view`） | `list`（指定 `connection_id` 下已纳管表清单摘要）；`detail`（指定 `schema_name` + `table_name` 的当前原始 Manifest 单表片段与原始 overlay 只读内容）；`history`（**仅 overlay** 版本历史，来源 `table-yaml-history`）；`diff`（两个 overlay 版本，或当前 overlay 与 `candidate_yaml` 的只读 Unified Diff） |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`view`（`list \| detail \| history \| diff`，默认 `list`）、`schema_name`、`table_name`、`version_id`、`compare_version_id`、`candidate_yaml`（仅 `diff` 视图可选）、`limit`（默认 50，上限 200）、`cursor`（不透明分页游标） |
| `list` 字段与性能约束 | 返回 `table`、`schema`、`manifest_path`、`has_overlay`、`overlay_version_count`、`updated_at`（文件 mtime）、`truncated`；不计算「语义完整度分数」。调用 `listSourcesWithManifests` 时必须传入 `{ skipAuthorizedCounts: true }` 并先按目标 `connection_id` 过滤，严禁跨全量连接与用户计算授权计数 |
| `detail` / `history` / `diff` 字段契约 | `detail` 直接从 `_schema/<schema>.yaml` 提取该表原始片段作为 `manifest_yaml`，从 `semantic-layer/<conn>/<table>.yaml` 读取原始 overlay 作为 `overlay_yaml`（无 overlay 时为 `null`），并附 `has_overlay`、`latest_version_id`（可为 `null`），**不得将 `readSource` 合并态 `rawYaml` 冒充为 `manifest_yaml`**。`history` 仅覆盖 per-table overlay（复用 `listTableYamlVersions` 的 5 版保留期），版本元数据严格对齐 `TableYamlVersionSummary`：`version_id`、`created_at`、`operation`、`content_hash`、`source_file_name`、`restored_from_version_id`、`affected_files`（不含 `actor`，操作人归因查 `config_change_log`）。`diff` 返回标准 `unified_diff` 字符串（`---` / `+++` / `@@`）、`changed`（布尔）与 `truncated`（布尔）。Manifest 历史不在本条读接口内（回滚走 release recovery journal） |
| 诚实披露与安全红线 | 无副作用、零客户数据库直连查询；目标不存在返回 `ops_semantic_target_not_found`（不伪装为空列表或成功）；绝不返回连接凭据、`.ktx/secrets/*` 或未授权连接的任何表名/字段名；未授权先于存在性判定（deny-first）；单次返回 ≤ 256 KiB、`candidate_yaml` ≤ 64 KiB，超限返回 `truncated: true` 并保留结构 |
| 错误码 | `ops_not_granted:gov_source_semantic_get`（角色无该工具授权）、`ops_grant_unmatched`（工具已授权但目标连接不在 grant scope 或跨 grant 拼接）、`ops_semantic_target_not_found`、`ops_invalid_view`、`ops_invalid_pagination`、`ops_candidate_too_large`、`ops_yaml_parse_error` |

### 2.3 授权、职责隔离与主路径保护

1. **精确 `allow.ops` 授权与两类拒绝码**：仅持有效 `allow.ops` 且同一完整 grant 同时覆盖工具名 + `semantic` + 目标 `connection_id` 的配置助手可调用；禁止 `*` 工具通配，禁止跨 grant 拼接工具×域×连接。两类拒绝码严格区分：
   - 角色无该工具授权（无 grant、`grant.tools` 不含该工具、仅系统运维探针包 `lucy_ops_probe_reader` / `template_ops_observer`、或仅授只读工具调用写工具）→ 返回 `ops_not_granted:<tool>`；
   - 角色已授该工具，但目标 `connection_id` 不在对应 `grant.connections`、跨 grant 拼接或锁内连接授权已被撤销 → 返回 `ops_grant_unmatched`。
2. **可见性与调用同源**：在 `compileRole` 中将 `ktx.yaml` 已配置连接列表（权威连接集合，兼容尚未启用任何表的新建连接）传入 `roleOpsToolNames(role, configuredConnectionIds)`。对 `connectionScoped` 工具，`tools/list` 仅在存在一条 grant 同时覆盖工具名、`semantic` 域与至少一个已配置实例连接时列出；`connections: ["*"]` 不视为覆盖任何具体连接（`lucy_admin` 亦不例外），因此不列出。调用时仍由 `matchOpsGrantForTarget` 逐目标复核。
3. **读写分授**：`gov_source_semantic_get`（只读）与 `gov_schema_manifest_apply`（写）分列授权；仅有只读 grant 不能调用追加（返回 `ops_not_granted:gov_schema_manifest_apply`），仅有系统运维探针包（`lucy_ops_probe_reader` / `template_ops_observer`）默认不可见且直调返回 `ops_not_granted:<tool>`。
4. **写权转换不变量**：创建/修改携带 `gov_schema_manifest_apply` 的角色及签发 Token 仍属 Admin 高危操作；首次/扩权/失权重授严格沿用 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 全集判定；写工具须登记进 `CONTROL_PLANE_TOOLS`、`WAVE_A_OPS_WRITE_TOOL_NAMES`、`admin/mcp-tools.ts` `KNOWN_TOOLS` 与 Split Runtime 写工具集合。
5. **问数主路径保护**：Schema Manifest 追加或只读查询不得破坏既有 Explorer 问数主路径；追加新表且 `reloadCatalog` 成功后，既有问数 Token 权限范围不被隐式放大（仍受 `allow.tables` / `catalog_bound` 合同约束）；新表短名与既有表冲突时按既有 `source_ambiguous` 语义拒绝，不自动消歧。
6. **表级范围边界**：`OpsGrant` 只有连接域，没有表级范围；授权后该连接内所有已纳管表对 `gov_source_semantic_get` 可读。需要表级隔离时另立合同，不在本条承诺。
7. **能力边界**：`lucy_catalog` 是数据面目录，`lucy_ops_semantic_inventory` 是纯计数探针；`gov_source_semantic_get` 按 `allow.ops` 授权边界提供单表语义详情与 overlay 版本，不重复数据面目录能力，也不把计数探针扩成内容读取。

## 3. 核心流程（伪代码）

```text
# 1. gov_source_semantic_get (Read-only, connectionScoped)
resolve caller agent & role
if tool not in role's allow.ops grants: deny(ops_not_granted:gov_source_semantic_get) (fail-closed)
evaluate exact allow.ops grant(tool, "semantic", connection_id)
if target connection unmatched: deny(ops_grant_unmatched) (fail-closed, no table/file existence leak)
validate connection_id & normalized schema/table path via fs-safe (reject traversal/symlink)
switch view:
  list    -> listSourcesWithManifests(..., { skipAuthorizedCounts: true }) filtered to connection_id
             (paginated by limit/cursor, no DB query)
  detail  -> read raw single-table snippet from _schema/<schema>.yaml (manifest_yaml)
             + raw per-table overlay file (overlay_yaml or null, has_overlay, latest_version_id)
             (size-bounded <= 256 KiB; never conflate merged readSource.rawYaml as manifest_yaml)
  history -> listTableYamlVersions (overlay only, retention 5; TableYamlVersionSummary without actor)
  diff    -> compute read-only unified diff (unified_diff, changed, truncated) between
             two overlay versions, or current overlay vs candidate_yaml (candidate <= 64 KiB)
return structured envelope (view, connection_id, read_state, truncated, data)

# 2. gov_schema_manifest_apply (Preview -> Commit, single table, C4.9 compliant)
resolve caller agent & role
if tool not in role's allow.ops grants: deny(ops_not_granted:gov_schema_manifest_apply) (fail-closed)
evaluate exact allow.ops grant(tool, "semantic", connection_id)
if target connection unmatched: deny(ops_grant_unmatched) (fail-closed)
validate { table, yaml } against P1-90 schema & normalize schema_name (case-insensitive)
dry_run = (args.dry_run !== false)  # default true
if dry_run == true:
  plan = planSchemaManifestAppend(projectRoot, conn, schema, table, yaml)
  compute plan_id & confirm_digest over normalized target + before_image_digest
  return preview { rel_path, table, diff, proposed_yaml, warnings, plan_id, confirm_digest }
  # zero disk write, zero reload
else (commit):
  require plan_id, confirm_digest, idempotency_key
  if idempotency_key replayed with same params: return original receipt (replayed: true, zero new audit row)
  if idempotency_key replayed with different params: reject(ops_idempotency_conflict)
  # adapter declares [OPS_AUTHORITY_EXECUTION_CONTRACT] = true
  withOpsWriteLocks(lockKeys):  # single outer lock acquisition (non-reentrant F08)
    ctx.recheckAuthorityAfterLock()  # C4.9 mandatory before irreversible write
    re-read authoritative grant & current manifest before-image
    re-plan from current on-disk manifest via planSchemaManifestAppend
    if table already exists: reject(TABLE_ALREADY_EXISTS) (effectPhase="none", persisted=false)
    if before_image_digest != confirm_digest.before_image: reject(ops_confirm_digest_mismatch) (persisted=false)
    if grant no longer valid: reject(ops_grant_unmatched) (persisted=false)
    writeSchemaManifestAppendLocked(projectRoot, conn, schema, table, replanned, { auditMode: "caller_owned" })
    ctx.setEffectPhase("written")
    try:
      if ctx.dataPlane: runGuardedDependencyChange / commitDependency (split-runtime WAL activation)
      reloadCatalog(projectRoot)
      validateSource + applySharedSemanticLegality
    catch postWriteErr:
      return Outcome.recoveryRequired (or pendingActivation) -> persisted=true, runtimeAck=false, failedStage
  # ops-audit.ts single owner: source="mcp:gov_schema_manifest_apply", actorType="mcp_control_plane"
  return truthful Wave-A receipt (persisted, runtimeAck, operationId, warnings, writtenFiles, changedFiles, validation, nextSteps)
```

**伪代码豁免（复用段）：** 两段式锁、幂等重放与失败/重启恢复底层协议复用 [L25-16 §4.1](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板) 与 `webui/server/ops/{ops-batch,ops-idempotency,ops-locks,ops-recovery}.ts`；Schema Manifest 单表追加核心校验与落盘复用 [P1-90 Spec](lucy-20261125-schema-manifest-table-append-spec.md) 与 `webui/server/schema-manifest-append.ts`；锁内重演、无锁内层拆分、C4.9 复核与 before-image CAS 为新增合同，见 SC-06。

## 4. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 可见性与调用同源：`compileRole` 以 `ktx.yaml` 已配置连接集合为权威来源传入 `roleOpsToolNames`，仅存在一条 grant 同时覆盖工具名、`semantic` 域与至少一个已配置实例连接的 Agent 在 `tools/list` 可见对应工具；`connections: ["*"]`、无 grant、仅 `lucy_ops_probe_reader` / `template_ops_observer` 均不可见，直调分别按规则返回 `ops_not_granted:<tool>` 或 `ops_grant_unmatched` |
| SC-02 | 读写分授：仅授 `gov_source_semantic_get` 时可正常读取，调用 `gov_schema_manifest_apply` 返回 `ops_not_granted:gov_schema_manifest_apply`；跨连接查询或跨 grant 拼接均返回 `ops_grant_unmatched` 且不泄露目标存在性 |
| SC-03 | `gov_source_semantic_get` 的 `list` / `detail` / `history` / `diff` 四视图在纯 MCP 下正常返回；`list` 启用 `skipAuthorizedCounts: true` 与连接预过滤且字段完整；`detail` 分别返回原始 `manifest_yaml` 与原始 `overlay_yaml`（不以合并态冒充）；`history` / `diff` 仅覆盖 overlay 版本（5 版保留期，元数据对齐 `TableYamlVersionSummary` 无 `actor`），`diff` 返回标准 `unified_diff`；零客户库连接开销；超限诚实截断；不存在目标返回 `ops_semantic_target_not_found` |
| SC-04 | `gov_schema_manifest_apply` 单表入参：`dry_run` 省略时默认为 `true`，产出归一化 schema、`rel_path`、Diff、`plan_id` / `confirm_digest` 且零磁盘写入；真实提交经外层 `withOpsWriteLocks` + 无锁内层 `writeSchemaManifestAppendLocked` 落盘（零嵌套锁死锁），新表支持立即被 `gov_source_semantic_get` 复读及 `lucy_ops_source_import` 后续更新；不提供 `tables[]` 批量语义 |
| SC-05 | 完整继承 `P1-90` 合同：`INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、`YAML_PARSE_ERROR`、`EXISTING_STANDALONE_SHADOW` 告警在预演与提交回执中如实透出；全部写前拒绝码纳入 `OPS_NO_EFFECT_DENIAL_CODES`（`access_log` 记为 `notExecuted`） |
| SC-06 | 锁内权威复核与 C4.9：adapter 声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`，在获锁后写盘前调用 `ctx.recheckAuthorityAfterLock()` 并重新执行 `planSchemaManifestAppend`，重判表仍不存在、before-image 摘要与 `confirm_digest` 一致、权威 grant 仍有效；预演后 Manifest 变化或撤权导致失配时提交拒绝且零业务写入（`persisted: false, runtimeAck: false`），给出重新预演指引 |
| SC-07 | 幂等、Split Runtime 与故障恢复：同 `idempotency_key` 同参重放返回原回执（`replayed: true`）且不重复追加、不新增 `audit.sqlite` 行；同键异参拒绝；写前失败 `persisted: false, runtimeAck: false`；写盘后 `reloadCatalog`、`validateSource`、`applySharedSemanticLegality` 或 Split Runtime 激活失败时返回 `recovery_required` / `pending_activation` 且如实披露 `persisted: true, runtimeAck: false` 与失败阶段，不假报完整成功 |
| SC-08 | 单一审计归因：提交后 `config_change_log` 与 `/admin/ops-steps` 明确记录 `source: "mcp:gov_schema_manifest_apply"`、`actorType: "mcp_control_plane"`、`actor`、`delegated_from` 与规范工具名，不伪装 `ui_admin` 且不产生重复的 `schema_manifest_append_api` 行；REST 缺省来源仍为 `schema_manifest_append_api` |
| SC-09 | 问数主路径与安全边界保护：追加新表并 reload 后，对照 Explorer Agent 原合法查询仍 100% 成交（非预期错误率 0%），且未被隐式授予新表读取权；新表短名冲突时按既有 `source_ambiguous` 拒绝 |
| SC-10 | 写权转换不变量：按 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 验证首次获写、已有写权扩权与失权重授三类路径；Ops 站点角色不得自行签发写权 Token；工具已登记进 `CONTROL_PLANE_TOOLS`、`WAVE_A_OPS_WRITE_TOOL_NAMES`、`admin/mcp-tools.ts` `KNOWN_TOOLS` 与 Split Runtime 写工具集合 |
| SC-11 | 既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import` 回归仍可用 |
| SC-12 | 全量工具名与入参严格遵守 `snake_case` 与 [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) 规范名（无新增 `lucy_ops_*`）；`columns` 业务负载不做递归键/值改写；符合 `ADJ-004` 规范口径与术语规范 |

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)；按 [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.5.5，本需求服务的核心用户故事为 **`STORY-03`（新表纳管与口径维护）、`OPS-01`（无头语义只读排查）、`OPS-02`（受控双段写变更）与 `CIO-03`（审计来源可区分与最小权限）**。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：新表需管理员在 WebUI 追加后才可治理。报告面：未触碰 | 问数面：合法查询与权限边界保持稳定，新口径交付提速。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-09 | 对照 Agent 失败则 SC-09 不通过 |
| P2 治理方 | 语义口径面：新表追加与查看单表 YAML 须回 WebUI。权限授权面：高危发权归 Admin | 语义口径面：可纯 MCP 完成读现状 → 追加新表 → 更新语义闭环。权限授权面：不变 | 语义口径面 ↑；权限授权面 ＝ | SC-03、SC-04、SC-10 | 既有 WebUI 与 REST 接口保留（SC-11） |
| P3 运维方 | 交付／升级／恢复路径：不变。运行观察面：仅计数探针 | 交付路径不变（＝）。运行观察面：MCP 单一归口审计（`mcp:gov_schema_manifest_apply`）与写前 `notExecuted` 归类可清晰区分 | 交付路径 ＝；运行观察面 ↑ | SC-05、SC-07、SC-08 | 既有 WebUI 与 `lucy_ops_source_import` 回归（SC-11） |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不修改报表聚合引擎与既有认证口径出口 | — |

## 6. 导航 IA

不增删改任何一级分组、二级菜单项或页内分页 Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为纯 MCP 控制面工具，不新增或修改任何 WebUI 页面、弹窗、按钮或文案。
- 不改变：既有 Schema Manifest 管理页、表语义编辑器与发布工作台的界面交互。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: `gov_schema_manifest_apply`、`gov_source_semantic_get`、`ops_semantic_target_not_found`（技术标识按标准执行翻译防御）。**Schema Manifest** 严格保持英文原词，不得译为“清单/舱单”；`connection_id`、`schema_name`、`table_name` 等技术标识按标准执行翻译防御。系统运维身份统一写作 `lucy_ops_probe_reader`（参考模板 `template_ops_observer`），不再使用「系统运维职责包」。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-19 | R3 源码复审 `PASS WITH MINOR NOTES`（0 P0 / 0 P1 / 3 P2）后，委托人正式确权推进至 **S2**；收口 3 项 P2 文档注记（Plan 源码行号、`runs/README.md` 版本标签、备注复用 `readSourceTableRawYaml`）。未获 S3 运行代码开发授权，UAT NOT RUN |
| v0.4-draft | 2026-12-19 | 按第 2 轮 S2 对抗性评审闭环全部 6 P0／6 P1／4 P2：拆分无锁内层 `writeSchemaManifestAppendLocked` 消除非重入自死锁（P0-1）；明确 `ops-tools.ts` 的 `defaultDryRun: true` 与 `!spec.write` 连接级分派改造（P0-2）；补齐 `WAVE_A_OPS_WRITE_TOOL_NAMES`、`OPS_AUTHORITY_EXECUTION_CONTRACT`、`recheckAuthorityAfterLock`、`ctx.dataPlane` 与按 `effectPhase` 修正的失败回执契约（P0-3、P1-1）；明确 `roleOpsToolNames` 以 `ktx.yaml` 配置连接为权威来源并统一区分 `ops_not_granted:<tool>` 与 `ops_grant_unmatched`（P0-4）；收口单一审计来源 `mcp:gov_schema_manifest_apply` 与 `caller_owned` 防双写（P0-5）；对齐 `TableYamlVersionSummary` 无 `actor` 字段、补齐 `ADJ-004` 与 `REQ-0252` 时序边界（P0-6）；补齐 `skipAuthorizedCounts: true`（P1-2）、`detail` 独立读取原始 manifest/overlay（P1-3）、`OPS_NO_EFFECT_DENIAL_CODES`（P1-4）、`KNOWN_TOOLS` 同步（P1-5）与核心用户故事映射（P2-3）。阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.3-draft | 2026-12-18 | 按第 1 轮评审修订：入参改为单表 `table` + `yaml`（对齐 P1-90）；新增锁内重演与 before-image CAS；新增审计上下文字段与 `source=mcp`；`history` / `diff` 明确仅覆盖 overlay 版本；回执字段对齐 `persisted` / `runtimeAck` / `operationId` / `warnings[]`；补齐错误码、体积上限、可见性同源、`WAVE_A_OPS_WRITE_TOOL_NAMES` 登记与测试台登记；引用升级至 MCP 总纲 v0.10／OPS 能力地图 v0.5。阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.2-draft | 2026-12-17 | 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 发布，同步目标版本与主干开发规范（REQ-0275）；阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.1-draft | 2026-12-13 | 按委托人批准的 `0.43 / 0.45 / 0.50+` 分期架构切分起草，填补 `v0.43.0` 语义 Manifest 新增表追加与单表语义只读 MCP Spec 空白；仅文档起草，S1 草案，未获开发授权，UAT NOT RUN |
