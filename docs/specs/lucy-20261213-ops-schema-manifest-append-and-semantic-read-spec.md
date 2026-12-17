# Schema Manifest 新增表追加与单表语义只读 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Schema Manifest 新增表追加与单表语义只读 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.2-draft |
| 本次优化计划版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 撰写日期 | 2026-12-13 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §1.6 · MCP §4.5 · MCP §6.1 · MCP Phase 0 · AUTH-02 |
| 基于材料 | [MCP 总纲 v0.8](../design/design-2026-12-11-mcp-capability-architecture-spec.md)；[OPS 能力地图 v0.3](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)；[P1-90 Schema Manifest 表追加 Spec](lucy-20261125-schema-manifest-table-append-spec.md)；[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md)；[L25-16 控制面 Spec](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md) |
| 适用范围 | 纯 MCP 控制面：`gov_schema_manifest_apply` 与 `gov_source_semantic_get`；Docker／MCP |
| 输出位置 | `docs/specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.2-draft。2026-12-17 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 并按主干开发规范（REQ-0275）维护；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0264](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) |
| 关联上游 | [P1-90 Schema Manifest 表追加](lucy-20261125-schema-manifest-table-append-spec.md)（S5.func 后端服务复用） |
| 测试台 | [UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP](../qa/uat/suites/ops-schema-manifest-mcp/suite.md)（NOT RUN） |

## 闭口层级

- 层级：功能合同
- 本条承诺：持有效 `allow.ops`（`semantic` 域与显式连接范围）的治理 Agent，可经纯 MCP 读取单表语义资产（Schema Manifest／overlay／历史／Diff），并向既有 Schema Manifest 以 `preview → commit` 方式 create-only 追加新表，与既有 `lucy_ops_source_import`（update-only）构成无头语义运维闭环。
- 本条出口：SC-01–SC-12（均为后续验收设计，本次不执行）。
- 不在本条出口：整批语义发布（归 `v0.45.0` `REQ-0176`，受 W-B／G31／D8 门控）；Wiki 写入（归同列车 `REQ-0175`）；既有 `lucy_ops_source_import` 改名或统一注册表重构（归 `v0.45.0` `REQ-0252`）；WebUI 导航或页面改造；客户现场交付。
- 上线关系：本条收口不表示可上线；不代表完整配置助手（`REQ-0182`）或整批语义发布已就绪。

## 1. 背景与目标

现网控制面存在两处断层导致运维人员无法通过纯 MCP 完成日常语义层维护：

1. **新表纳管断层**：`lucy_ops_source_import`（`REQ-0161`，S5）严格限制为 update-only，新表会返回 `SOURCE_NOT_FOUND`；后端 `P1-90`（`webui/server/schema-manifest-append.ts`）虽已实现 `POST /api/schema-manifests/:conn/:schema/tables` 且达 S5.func，但尚未封装为 MCP 工具。
2. **对象级只读断层**：`lucy_ops_semantic_inventory` 仅返回文件计数，运维 Agent 无法查看授权连接下某张表当前的 `_schema/*.yaml`、overlay、历史版本或与候选内容的 Diff，难以在无头模式下精准定位口径问题并构造补丁。

按 [MCP 总纲 v0.9](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.6 与 §4.5，本条在 `v0.44.0` 直接启用规范工具名 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，不再新增 `lucy_ops_*` 历史命名债务。

## 2. 工具合同

### 2.1 `gov_schema_manifest_apply`（新建，受控写工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_schema_manifest_apply`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: true` |
| 底层复用 | 直接复用 `webui/server/schema-manifest-append.ts`（`P1-90`）的核心校验、schema 大小写规范化、同名表重复拒绝（create-only）、standalone shadow 告警及 `reloadCatalog` 能力，不另写第二套 YAML 写入器 |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`schema_name`（必填）、`tables`（非空数组，每项含 `table_name`、`columns` 及可选业务描述/元数据，对齐 `P1-90` schema）、`dry_run`（布尔，默认 `true`）、`plan_id` / `confirm_digest` / `idempotency_key`（提交必填） |
| 写语义与幂等 | 强制两段式 `preview → commit`（复用 `ops-batch.ts`、`ops-idempotency.ts`、`ops-locks.ts`）：`dry_run: true` 零业务写入，返回规范化 schema 名、待追加表列表、standalone shadow 告警、Diff 摘要与 `plan_id` / `confirm_digest`；提交在锁内重读权威 grant 与目标 manifest 现状，表已存在或计划过期则拒绝且零业务写入 |
| 回执与审计 | 返回 Wave-A 双阶段写回执（`persisted`、`runtime_ack`、`operation_id`、`shadow_warnings`）；审计落盘 `config_change_log` 与 `/admin/ops-steps`，明确记录 `source=mcp`、`actor`、`delegated_from`，禁止伪装 `ui_admin` |

### 2.2 `gov_source_semantic_get`（新建，对象级只读工具）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_source_semantic_get`；能力域 `Governance`；`asset_kinds`: `["semantic"]`；`connectionScoped: true`；`write: false` |
| 支持视图（`view`） | `list`（列出指定 `connection_id` 下已纳管表清单与语义完整度摘要）；`detail`（返回指定 `schema_name` + `table_name` 的当前 Schema Manifest 片段与 overlay 只读内容）；`history`（返回版本历史列表）；`diff`（指定两个版本或当前内容与候选 YAML 的只读 Diff） |
| 入参规范（全 `snake_case`） | `connection_id`（必填）、`view`（`list \| detail \| history \| diff`，默认 `list`）、`schema_name`、`table_name`、`version_id`、`compare_version_id`、`candidate_yaml`（仅 `diff` 视图可选）、`limit` / `cursor`（分页防膨胀） |
| 诚实披露与安全红线 | 无副作用、零客户数据库直连查询；目标不存在返回明确 `not_found`（不伪装为空列表或成功）；绝不返回连接凭据、`.ktx/secrets/*` 或未授权连接的任何表名/字段名；受单次返回体积上限保护（超限截断并显式披露 `truncated: true`） |

### 2.3 授权、职责隔离与主路径保护

1. **精确 `allow.ops` 授权**：仅持有效 `allow.ops` 且同一完整 grant 同时覆盖工具名 + `semantic` + 目标 `connection_id` 的配置助手可调用；禁止 `*` 连接通配，禁止跨 grant 拼接工具×域×连接。
2. **读写分授**：`gov_source_semantic_get`（只读）与 `gov_schema_manifest_apply`（写）分列授权；仅有只读 grant 不能调用追加，仅有系统运维职责包（健康探针）默认不可见且直调拒绝。
3. **写权转换不变量**：创建/修改携带 `gov_schema_manifest_apply` 的角色及签发 Token 仍属 Admin 高危操作；首次/扩权/失权重授严格沿用 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 全集判定。
4. **问数主路径保护**：Schema Manifest 追加或只读查询不得破坏既有 Explorer 问数主路径；追加新表且 `reloadCatalog` 成功后，既有问数 Token 权限范围不被隐式放大（仍受 `allow.tables` / `catalog_bound` 合同约束）。

## 3. 核心流程（伪代码）

```text
# 1. gov_source_semantic_get (Read-only)
resolve caller agent & role -> evaluate exact allow.ops grant(tool, "semantic", connection_id)
if unauthorized: deny (fail-closed, no table/file existence leak)
validate connection_id & normalized schema/table path via fs-safe (reject traversal/symlink)
switch view:
  list    -> read semantic manifest index & completion metadata (paginated, no DB query)
  detail  -> read target table snippet from _schema/<schema>.yaml + overlay (size-bounded)
  history -> read version metadata list from existing history store
  diff    -> compute read-only unified diff between versions or against candidate_yaml
return structured envelope (view, connection_id, read_state, truncated, data)

# 2. gov_schema_manifest_apply (Preview -> Commit)
resolve caller agent & role -> evaluate exact allow.ops grant(tool, "semantic", connection_id)
if unauthorized: deny (fail-closed)
validate payload against P1-90 schema & normalize schema_name (case-insensitive)
if dry_run == true:
  run P1-90 preflight check (manifest exists, table not duplicate, shadow warnings)
  compute plan_id & confirm_digest over normalized targets + before-image hash
  return preview result (no disk write, no reload)
else (commit):
  require plan_id, confirm_digest, idempotency_key
  if idempotency_key replayed with same params: return original persisted receipt
  if idempotency_key replayed with different params: reject conflict
  acquire ops lock -> reload authoritative grant & manifest before-image
  verify grant still valid & confirm_digest matches -> else reject (zero write)
  invoke P1-90 appendTableToSchemaManifest() -> trigger reloadCatalog()
  record ops-audit (source=mcp, actor, delegated_from) & idempotency receipt
  return truthful Wave-A receipt (persisted, runtime_ack, operation_id, shadow_warnings)
```

**伪代码豁免（复用段）：** 两段式锁、幂等重放与失败/重启恢复底层协议复用 [L25-16 §4.1](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板) 与 `webui/server/ops/{ops-batch,ops-idempotency,ops-locks,ops-recovery}.ts`；Schema Manifest 单表追加核心校验与落盘复用 [P1-90 Spec](lucy-20261125-schema-manifest-table-append-spec.md) 与 `webui/server/schema-manifest-append.ts`。

## 4. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 仅持有效 `allow.ops`（`semantic` + 显式 `connection_id`）的 Agent 在 `tools/list` 可见对应工具；无 grant、仅系统运维包或 `*` 通配均不可见且直调拒绝 |
| SC-02 | 读写分授：仅授 `gov_source_semantic_get` 时可正常读取，调用 `gov_schema_manifest_apply` 被拒绝；跨连接查询或跨 grant 拼接均拒绝且不泄露目标存在性 |
| SC-03 | `gov_source_semantic_get` 的 `list` / `detail` / `history` / `diff` 四视图在纯 MCP 下正常返回，零客户库连接开销，超限诚实截断，不存在目标返回明确 `not_found` |
| SC-04 | `gov_schema_manifest_apply` `dry_run: true` 产出规范化 schema、Diff 与 `plan_id` / `confirm_digest` 且零磁盘写入；真实提交后新表落盘、支持立即被 `gov_source_semantic_get` 复读及 `lucy_ops_source_import` 后续更新 |
| SC-05 | 完整继承 `P1-90` 合同：重复表名拒绝（create-only）、schema 大小写规范化、`standalone` shadow 告警在预演与提交回执中如实透出 |
| SC-06 | 锁内权威复核：预演后目标 Manifest 变化或提交前撤权导致 `confirm_digest` / 权限失配时，提交拒绝且零业务写入，给出重新预演指引 |
| SC-07 | 幂等与故障恢复：同 `idempotency_key` 同参重放返回原回执不重复追加；同键异参拒绝；持久化或 `reloadCatalog` 失败时如实披露 `persisted` / `runtime_ack` 终态，不假报完整成功 |
| SC-08 | 审计归因：提交后 `config_change_log` 与 `/admin/ops-steps` 明确记录 `source=mcp`、`actor`、`delegated_from` 与规范工具名，不伪装 `ui_admin` |
| SC-09 | 问数主路径与安全边界保护：追加新表并 reload 后，对照 Explorer Agent 原合法查询仍 100% 成交，且未被隐式授予新表读取权 |
| SC-10 | 写权转换不变量：按 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 验证首次获写、已有写权扩权与失权重授三类路径，Ops 站点角色不得自行签发写权 Token |
| SC-11 | 既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import` 回归仍可用 |
| SC-12 | 全量工具名与入参严格遵守 `snake_case` 与 [MCP 总纲 v0.8](../design/design-2026-12-11-mcp-capability-architecture-spec.md) 规范名（无新增 `lucy_ops_*`），并满足术语规范 |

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

New terms: None（**Schema Manifest** 严格保持英文原词，不得译为“清单/舱单”；工具名 `gov_schema_manifest_apply`、`gov_source_semantic_get`、`connection_id`、`schema_name`、`table_name` 等技术标识按标准执行翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-17 | 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 发布，同步目标版本与主干开发规范（REQ-0275）；阶段保持 S1，终稿未确权，未获开发授权，UAT NOT RUN |
| v0.1-draft | 2026-12-13 | 按委托人批准的 `0.43 / 0.45 / 0.50+` 分期架构切分起草，填补 `v0.43.0` 语义 Manifest 新增表追加与单表语义只读 MCP Spec 空白；仅文档起草，S1 草案，未获开发授权，UAT NOT RUN |
