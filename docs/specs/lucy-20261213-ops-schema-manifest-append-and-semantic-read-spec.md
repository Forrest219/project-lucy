# Schema Manifest 新增表追加与单表语义只读 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Schema Manifest 新增表追加与单表语义只读 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.3-draft |
| 本次优化计划版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 撰写日期 | 2026-12-13 |
| 修订日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §4.5 · MCP §6.1 · AUTH-02 · ADJ-005 |
| 基于材料 | [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md)；[OPS 能力地图 v0.5](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)；[P1-90 Schema Manifest 表追加 Spec](lucy-20261125-schema-manifest-table-append-spec.md)；[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md)；[L25-16 控制面 Spec](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md) |
| 适用范围 | 纯 MCP 控制面：`gov_schema_manifest_apply` 与 `gov_source_semantic_get`；Docker／MCP |
| 输出位置 | `docs/specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.3-draft。2026-12-17 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 并按主干开发规范（REQ-0275）维护；2026-12-18 按第 1 轮评审完成 P0／P1 合同修订；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0264](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) |
| 关联上游 | [P1-90 Schema Manifest 表追加](lucy-20261125-schema-manifest-table-append-spec.md)（S5.func 后端服务复用） |
| 测试台 | registered（[UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP](../qa/uat/suites/ops-schema-manifest-mcp/suite.md)）；NOT RUN |
| 评审记录 | [2026-12-18 第 1 轮评审](../reviews/2026-12-18-req0264-spec-suite-review.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：持有效 `allow.ops`（`semantic` 域与显式连接范围）的治理 Agent，可经纯 MCP 读取授权连接下的单表语义资产（Manifest 片段／overlay／overlay 版本／Diff），并向既有 Schema Manifest 以 `preview → commit` 方式 create-only 追加**一张**新表，与既有 `lucy_ops_source_import`（update-only）构成无头语义运维闭环。
- 本条出口：SC-01–SC-12（均为后续验收设计，本次不执行）。
- 不在本条出口：整批语义发布（归 `v0.45.0` `REQ-0176`，受 W-B／G31／D8 门控）；Wiki 写入（归同列车 `REQ-0175`）；既有 `lucy_ops_source_import` 改名或统一注册表重构（归 `v0.44.0` `REQ-0252`）；Manifest 版本历史与回滚读取 API（回滚走 release recovery journal，不在本条新增读接口）；`ktx admin reindex` 与 enabled-tables 自动化；WebUI 导航或页面改造；客户现场交付。
- 上线关系：本条收口不表示可上线；不代表完整配置助手（`REQ-0182`）或整批语义发布已就绪。

## 1. 背景与目标

现网控制面存在两处断层导致运维人员无法通过纯 MCP 完成日常语义层维护：

1. **新表纳管断层**：`lucy_ops_source_import`（`REQ-0161`，S5）严格限制为 update-only，新表会返回 `SOURCE_NOT_FOUND`；后端 `P1-90`（`webui/server/schema-manifest-append.ts`）虽已实现 `POST /api/schema-manifests/:conn/:schema/tables` 且达 S5.func，但尚未封装为 MCP 工具。
2. **对象级只读断层**：`lucy_ops_semantic_inventory` 仅返回文件计数，运维 Agent 无法查看授权连接下某张表当前的 `_schema/*.yaml`、overlay、overlay 版本历史或与候选内容的 Diff，难以在无头模式下精准定位口径问题并构造补丁。

按 [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §4.5 与 §6.1，本条在 `v0.44.0` 直接启用规范工具名 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，不再新增 `lucy_ops_*` 历史命名债务。

## 2. 工具合同

### 2.1 `gov_schema_manifest_apply`（新建，受控写工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_schema_manifest_apply`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: true`；`ownerOnly: false`；`probe: false`；`atomicity: "batch_all_or_nothing"` |
| 底层复用 | 直接复用 `webui/server/schema-manifest-append.ts`（`P1-90`）的 `planSchemaManifestAppend`／`writeSchemaManifestAppend`：单表节点抽取、`TABLE_KEYS` 白名单、派生列拒绝（`OVERLAY_ONLY_KEY`）、1/2/3 段物理表名末尾段校验（`TABLE_NAME_MISMATCH`）、create-only（`TABLE_ALREADY_EXISTS`）、schema 大小写归一化、`EXISTING_STANDALONE_SHADOW` 告警；不另写第二套 YAML 写入器 |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`schema_name`（必填）、`table`（必填，单表短名）、`yaml`（必填，非空单表 YAML 片段，语义对齐 P1-90 `{ table, yaml }`）、`dry_run`（布尔，默认 `true`）、`plan_id` / `confirm_digest` / `idempotency_key`（提交必填）。**单次仅一张表**；不提供 `tables[]` 批量入参 |
| 写语义与幂等 | 强制两段式 `preview → commit`（复用 `ops-batch.ts`、`ops-idempotency.ts`、`ops-locks.ts`）：`dry_run: true` 零业务写入，返回归一化后的 `schema_name`、`rel_path`、`table`、Diff、`proposed_yaml`、`warnings[]`、`plan_id`、`confirm_digest` 与 before-image 摘要；提交在 ops 锁内**重新执行 `planSchemaManifestAppend`**，重判表仍不存在、before-image 摘要与 `confirm_digest` 一致、权威 grant 仍有效；任一失配拒绝且零业务写入，返回重新预演指引 |
| 写后管线 | 写盘后依次执行 `reloadCatalog(projectRoot)`、`validateSource`、`applySharedSemanticLegality`、`changedFiles`，回执透出 `writtenFiles`、`changedFiles`、`validation`、`warnings[]`、`nextSteps`（`PUT /api/connections/<conn>/enabled-tables`、`POST /api/semantic-assets/reindex`）；任一步失败按 SC-07 如实披露 `persisted` / `runtimeAck` |
| 回执与审计 | 复用 `annotateWaveAWriteReceipt`：`persisted`、`runtimeAck`、`operationId`、`warnings[]`；审计落盘 `config_change_log` 与 `/admin/ops-steps`，明确记录 `source=mcp`、`actor`、`delegated_from`、`actorType` 与规范工具名，禁止伪装 `ui_admin`；`writeSchemaManifestAppend` 新增审计上下文字段（`source` / `changeType` / `actorType`），缺省保持 REST 现行为 `schema_manifest_append_api` |
| 错误码 | 继承 P1-90：`INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、YAML 解析失败；控制面：`ops_plan_not_found`、`ops_plan_expired`、`ops_plan_digest_mismatch`、`ops_confirm_digest_mismatch`、`ops_grant_unmatched`、`ops_idempotency_conflict`、`ops_idempotency_actor_mismatch`、`ops_operation_recovery_required` |

### 2.2 `gov_source_semantic_get`（新建，对象级只读工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_source_semantic_get`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: false`；`ownerOnly: false`；`probe: false`；`atomicity: "batch_all_or_nothing"` |
| 支持视图（`view`） | `list`（指定 `connection_id` 下已纳管表清单摘要）；`detail`（指定 `schema_name` + `table_name` 的当前 Manifest 片段与 overlay 只读内容）；`history`（**仅 overlay** 版本历史，来源 `table-yaml-history`）；`diff`（两个 overlay 版本，或当前 overlay 与 `candidate_yaml` 的只读 Diff） |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`view`（`list \| detail \| history \| diff`，默认 `list`）、`schema_name`、`table_name`、`version_id`、`compare_version_id`、`candidate_yaml`（仅 `diff` 视图可选）、`limit`（默认 50，上限 200）、`cursor`（不透明分页游标） |
| `list` 字段 | `table`、`schema`、`manifest_path`、`has_overlay`、`overlay_version_count`、`updated_at`（文件 mtime）、`truncated`；不计算「语义完整度分数」 |
| 版本来源与保留期 | `history` / `diff` 仅覆盖 per-table overlay（`semantic-layer/<conn>/<table>.yaml`），复用 `listTableYamlVersions` 的 5 版保留期；Manifest 历史不在本条读接口内（回滚走 release recovery journal）。`detail` 同时返回 Manifest 片段与 overlay，并分别标注来源 |
| 诚实披露与安全红线 | 无副作用、零客户数据库直连查询；目标不存在返回 `ops_semantic_target_not_found`（不伪装为空列表或成功）；绝不返回连接凭据、`.ktx/secrets/*` 或未授权连接的任何表名/字段名；未授权先于存在性判定（deny-first）；单次返回 ≤ 256 KiB、`candidate_yaml` ≤ 64 KiB，超限返回 `truncated: true` 并保留结构 |
| 错误码 | `ops_grant_unmatched`、`ops_semantic_target_not_found`、`ops_invalid_view`、`ops_invalid_pagination`、`ops_candidate_too_large`、`ops_yaml_parse_error` |

### 2.3 授权、职责隔离与主路径保护

1. **精确 `allow.ops` 授权**：仅持有效 `allow.ops` 且同一完整 grant 同时覆盖工具名 + `semantic` + 目标 `connection_id` 的配置助手可调用；禁止 `*` 工具通配，禁止跨 grant 拼接工具×域×连接。
2. **可见性与调用同源**：对 `connectionScoped` 工具，`tools/list` 仅在存在一条 grant 同时覆盖工具名、`semantic` 域与至少一个实例连接时列出；`connections: ["*"]` 不视为覆盖任何具体连接（`lucy_admin` 亦不例外），因此不列出。调用时仍由 `matchOpsGrantForTarget` 逐目标复核。
3. **读写分授**：`gov_source_semantic_get`（只读）与 `gov_schema_manifest_apply`（写）分列授权；仅有只读 grant 不能调用追加，仅有系统运维探针包（`lucy_ops_probe_reader` / `template_ops_observer`）默认不可见且直调拒绝。
4. **写权转换不变量**：创建/修改携带 `gov_schema_manifest_apply` 的角色及签发 Token 仍属 Admin 高危操作；首次/扩权/失权重授严格沿用 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 全集判定；工具须登记进 `CONTROL_PLANE_TOOLS` 与 `WAVE_A_OPS_WRITE_TOOL_NAMES`。
5. **问数主路径保护**：Schema Manifest 追加或只读查询不得破坏既有 Explorer 问数主路径；追加新表且 `reloadCatalog` 成功后，既有问数 Token 权限范围不被隐式放大（仍受 `allow.tables` / `catalog_bound` 合同约束）；新表短名与既有表冲突时按既有 `source_ambiguous` 语义拒绝，不自动消歧。
6. **表级范围边界**：`OpsGrant` 只有连接域，没有表级范围；授权后该连接内所有已纳管表对 `gov_source_semantic_get` 可读。需要表级隔离时另立合同，不在本条承诺。
7. **能力边界**：`lucy_catalog` 是数据面目录，`lucy_ops_semantic_inventory` 是纯计数探针；`gov_source_semantic_get` 按 `allow.ops` 授权边界提供单表语义详情与 overlay 版本，不重复数据面目录能力，也不把计数探针扩成内容读取。

## 3. 核心流程（伪代码）

```text
# 1. gov_source_semantic_get (Read-only)
resolve caller agent & role -> evaluate exact allow.ops grant(tool, "semantic", connection_id)
if unauthorized: deny(ops_grant_unmatched) (fail-closed, no table/file existence leak)
validate connection_id & normalized schema/table path via fs-safe (reject traversal/symlink)
switch view:
  list    -> read semantic manifest index (paginated by limit/cursor, no DB query)
  detail  -> read table snippet from _schema/<schema>.yaml + overlay (size-bounded)
  history -> read overlay version metadata from table-yaml-history (retention 5)
  diff    -> compute read-only unified diff between two overlay versions,
             or current overlay vs candidate_yaml (candidate <= 64 KiB)
return structured envelope (view, connection_id, read_state, truncated, data)

# 2. gov_schema_manifest_apply (Preview -> Commit, single table)
resolve caller agent & role -> evaluate exact allow.ops grant(tool, "semantic", connection_id)
if unauthorized: deny(ops_grant_unmatched) (fail-closed)
validate { table, yaml } against P1-90 schema & normalize schema_name (case-insensitive)
if dry_run == true:
  plan = planSchemaManifestAppend(projectRoot, conn, schema, table, yaml)
  compute plan_id & confirm_digest over normalized target + before_image_digest
  return preview { rel_path, table, diff, proposed_yaml, warnings, plan_id, confirm_digest }
  # zero disk write, zero reload
else (commit):
  require plan_id, confirm_digest, idempotency_key
  if idempotency_key replayed with same params: return original receipt
  if idempotency_key replayed with different params: reject(ops_idempotency_conflict)
  acquire ops lock
  re-read authoritative grant & current manifest before-image
  re-plan from current on-disk manifest
  if table already exists: reject(TABLE_ALREADY_EXISTS) (zero write)
  if before_image_digest != confirm_digest.before_image: reject(ops_confirm_digest_mismatch) (zero write)
  if grant no longer valid: reject(ops_grant_unmatched) (zero write)
  writeSchemaManifestAppend(projectRoot, conn, schema, table, replanned, auditContext{source:"mcp", actorType, delegatedFrom})
  reloadCatalog(projectRoot)
  validateSource + applySharedSemanticLegality
  record ops-audit (source=mcp, actor, delegated_from) & idempotency receipt
  return truthful Wave-A receipt (persisted, runtimeAck, operationId, warnings, writtenFiles, changedFiles, validation, nextSteps)
```

**伪代码豁免（复用段）：** 两段式锁、幂等重放与失败/重启恢复底层协议复用 [L25-16 §4.1](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板) 与 `webui/server/ops/{ops-batch,ops-idempotency,ops-locks,ops-recovery}.ts`；Schema Manifest 单表追加核心校验与落盘复用 [P1-90 Spec](lucy-20261125-schema-manifest-table-append-spec.md) 与 `webui/server/schema-manifest-append.ts`；锁内重演与 before-image CAS 为新增合同，见 SC-06。

## 4. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 可见性与调用同源：仅存在一条 grant 同时覆盖工具名、`semantic` 域与至少一个实例连接的 Agent 在 `tools/list` 可见对应工具；无 grant、仅系统运维探针包、`connections: ["*"]` 均不可见且直调拒绝 |
| SC-02 | 读写分授：仅授 `gov_source_semantic_get` 时可正常读取，调用 `gov_schema_manifest_apply` 被拒绝；跨连接查询或跨 grant 拼接均拒绝且不泄露目标存在性 |
| SC-03 | `gov_source_semantic_get` 的 `list` / `detail` / `history` / `diff` 四视图在纯 MCP 下正常返回；`list` 字段完整；`detail` 同时给出 Manifest 片段与 overlay；`history` / `diff` 仅覆盖 overlay 版本（5 版保留期）；零客户库连接开销；超限诚实截断；不存在目标返回 `ops_semantic_target_not_found` |
| SC-04 | `gov_schema_manifest_apply` 单表入参：`dry_run: true` 产出归一化 schema、`rel_path`、Diff、`plan_id` / `confirm_digest` 且零磁盘写入；真实提交后新表落盘、支持立即被 `gov_source_semantic_get` 复读及 `lucy_ops_source_import` 后续更新；不提供 `tables[]` 批量语义 |
| SC-05 | 完整继承 `P1-90` 合同：`INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、YAML 解析失败、`EXISTING_STANDALONE_SHADOW` 告警在预演与提交回执中如实透出 |
| SC-06 | 锁内权威复核：提交在 ops 锁内重新执行 `planSchemaManifestAppend`，重判表仍不存在、before-image 摘要与 `confirm_digest` 一致、权威 grant 仍有效；预演后 Manifest 变化或撤权导致失配时提交拒绝且零业务写入，给出重新预演指引 |
| SC-07 | 幂等与故障恢复：同 `idempotency_key` 同参重放返回原回执不重复追加；同键异参拒绝；持久化、`reloadCatalog`、`validateSource` 或 `applySharedSemanticLegality` 失败时如实披露 `persisted` / `runtimeAck` 终态，不假报完整成功 |
| SC-08 | 审计归因：提交后 `config_change_log` 与 `/admin/ops-steps` 明确记录 `source=mcp`、`actor`、`delegated_from`、`actorType` 与规范工具名，不伪装 `ui_admin`；REST 缺省来源仍为 `schema_manifest_append_api` |
| SC-09 | 问数主路径与安全边界保护：追加新表并 reload 后，对照 Explorer Agent 原合法查询仍 100% 成交，且未被隐式授予新表读取权；新表短名冲突时按既有 `source_ambiguous` 拒绝 |
| SC-10 | 写权转换不变量：按 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 验证首次获写、已有写权扩权与失权重授三类路径；Ops 站点角色不得自行签发写权 Token；工具已登记进 `CONTROL_PLANE_TOOLS` 与 `WAVE_A_OPS_WRITE_TOOL_NAMES` |
| SC-11 | 既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import` 回归仍可用 |
| SC-12 | 全量工具名与入参严格遵守 `snake_case` 与 [MCP 总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) 规范名（无新增 `lucy_ops_*`）；`columns` 业务负载不做递归键/值改写；并满足术语规范 |

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：新表需管理员在 WebUI 追加后才可治理。报告面：未触碰 | 问数面：合法查询与权限边界保持稳定，新口径交付提速。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-09 | 对照 Agent 失败则 SC-09 不通过 |
| P2 治理方 | 语义口径面：新表追加与查看单表 YAML 须回 WebUI。权限授权面：高危发权归 Admin | 语义口径面：可纯 MCP 完成读现状 → 追加新表 → 更新语义闭环。权限授权面：不变 | 语义口径面 ↑；权限授权面 ＝ | SC-03、SC-04、SC-10 | 既有 WebUI 与 REST 接口保留（SC-11） |
| P3 运维方 | 交付／升级／恢复路径：不变。运行观察面：仅计数探针 | 交付路径不变（＝）。运行观察面：MCP 变更来源与步骤可区分 | 交付路径 ＝；运行观察面 ↑ | SC-07、SC-08 | 既有 WebUI 与 `lucy_ops_source_import` 回归（SC-11） |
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
| v0.3-draft | 2026-12-18 | 按第 1 轮评审修订：入参改为单表 `table` + `yaml`（对齐 P1-90）；新增锁内重演与 before-image CAS；新增审计上下文字段与 `source=mcp`；`history` / `diff` 明确仅覆盖 overlay 版本；回执字段对齐 `persisted` / `runtimeAck` / `operationId` / `warnings[]`；补齐错误码、体积上限、可见性同源、`WAVE_A_OPS_WRITE_TOOL_NAMES` 登记与测试台登记；引用升级至 MCP 总纲 v0.10／OPS 能力地图 v0.5。阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.2-draft | 2026-12-17 | 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 发布，同步目标版本与主干开发规范（REQ-0275）；阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.1-draft | 2026-12-13 | 按委托人批准的 `0.43 / 0.45 / 0.50+` 分期架构切分起草，填补 `v0.43.0` 语义 Manifest 新增表追加与单表语义只读 MCP Spec 空白；仅文档起草，S1 草案，未获开发授权，UAT NOT RUN |
