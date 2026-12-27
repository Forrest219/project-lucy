# REQ-0264 Spec 套件 S2 对抗性评审记录（Round 2）

- **评审日期**：2026-12-18
- **评审对象**：`REQ-0264`（Schema Manifest 新增表追加与单表语义只读 MCP）
- **目标阶段**：`S2`（终稿确权，达到交付开发标准）
- **代码与文档基线**：分支 `docs/v044-t1-t2-spec-hardening` @ `9ed6f21e`
- **上一轮评审**：`docs/reviews/2026-12-18-req0264-spec-suite-review.md`（Round 1：`BLOCKED`，4 P0 / 13 P1 / 10 P2）
- **本轮结论**：**BLOCKED（不通过 S2 定稿，维持 `S1` / UAT `NOT RUN`）**
- **问题统计**：**6 项 P0 阻塞项、6 项 P1 必改项、4 项 P2 建议项**

> **治理边界声明**：本评审仅做只读审查并产出评审记录，未修改任何运行时代码、Spec/Plan/UAT 文档或台账，亦未触碰工作区中与 `REQ-0230` 相关的未提交变更。

---

## 1. 评审范围与核验基线

### 1.1 审查文档清单
- Backlog：`docs/backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md`
- Spec：`docs/specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md`（`v0.3-draft`）
- Plan：`docs/plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md`（`v0.3-draft`）
- UAT 套件：`docs/qa/uat/suites/ops-schema-manifest-mcp/{suite.md,cases.md,fixtures.md,runs/README.md}`
- 台账与索引（7 处）：`docs/backlog/README.md:66`、`docs/releases/v0.44.0-scope.md:6,8,15,29`、`docs/README.md:11,136`、`docs/plans/README.md:28`、`docs/qa/uat/INDEX.md:67`、`docs/qa/uat/suite-faces.json:6-17`、`docs/governance/e2e-ledger.md:45`
- 架构与治理基线：`AGENTS.md`、`docs/governance/spec-and-ledger-governance.md`、`docs/governance/arch-decisions.md`、`docs/governance/user-personas.md`、`docs/design/design-2026-12-11-mcp-capability-architecture-spec.md`（`v0.10-draft`）

### 1.2 核验运行时代码清单
- `webui/server/schema-manifest-append.ts`
- `webui/server/table-yaml-history.ts`
- `webui/server/semantic-layer.ts`
- `webui/server/ops/{control-plane.ts,ops-grants.ts,ops-tools.ts,ops-batch.ts,ops-locks.ts,ops-audit.ts,ops-source-batch.ts}`
- `webui/server/proxy/{acl.ts,mcp-proxy.ts}`
- `webui/server/admin/mcp-tools.ts`
- `webui/server/runtime/start-split-test-plane.ts`
- `webui/server/index.ts`

### 1.3 自动化门禁结果（9/9 全绿）
| 门禁命令 | 结果 | 备注 |
|---|---|---|
| `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md` | PASS | 0 errors |
| `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md` | PASS | 0 errors |
| `npm run lint:spec` | PASS | — |
| `npm run lint:spec-suite` | PASS | REQ-0264 无告警 |
| `npm run lint:e2e-ledger` | PASS | 勾连行 189；违规 0 |
| `npm run lint:uat-verdict` | PASS | 套件行 157；strict 违规 0；legacy 告警 37 |
| `npm run lint:inventory-stage` | PASS | — |
| `npm run lint:terminology` | PASS | 1453 files scanned |
| `npm run lint:codename-freeze` | PASS | `codename-freeze: pass` |

**关键结论**：自动化静态门禁全绿仅覆盖格式与台账勾连，不代表代码契约可行。逐行对照运行时源码后，发现 **6 项若按当前 Plan 直接施工必然导致死锁、契约拒收、双写审计或运行时失败的 P0 缺陷**。

---

## 2. P0 阻塞项（必须先修复并复审，否则禁止进入 S2 / 开发）

### P0-1：`withKtxYamlWriteLock` 非重入自死锁（嵌套锁致命缺陷）
- **代码证据**：
  - `webui/server/ops/ops-locks.ts:19-20` 明确注释：`withKtxYamlWriteLock 非重入（F08）：持锁状态下再次取锁会自等待。因此最外层一次性取得全部锁，内层服务一律走「已持锁」入口。`
  - `webui/server/schema-manifest-append.ts` 中的 `writeSchemaManifestAppend` 内部会自行依次获取 `withKtxYamlWriteLock → withDisplayWriteBarrier → withPublishCoordinator`。
- **文档冲突**：
  - Plan Step 3 设计 `ops-schema-manifest-append.ts` 在 `executeGroup` 外层使用 `withOpsWriteLocks(...)`（其内部同样获取 `withKtxYamlWriteLockTimeout → withDisplayWriteBarrier → withPublishCoordinator`），随后直接复用 `writeSchemaManifestAppend`，未要求抽取无锁内层函数（如 `writeSchemaManifestAppendLocked`）。
- **后果**：任何 `gov_schema_manifest_apply(dry_run: false)` 提交都会在持锁状态下二次抢锁，必然自死锁直至 30 秒触发 `ops_ktx_lock_timeout`。
- **修复要求**：在 Spec 与 Plan Step 3 中明确拆分 `schema-manifest-append.ts` 为「已持锁内层核心实现 `writeSchemaManifestAppendLocked`（供 MCP `withOpsWriteLocks` 内调用）」与「外层加锁包装 `writeSchemaManifestAppend`（供 HTTP API `POST /api/schema-manifests/:conn/:schema/tables` 继续复用）」，并补充针对并发/锁重入的单元测试要求。

### P0-2：`ops-tools.ts` 中 `dry_run` 默认语义与 `!spec.write` 非探针只读分派双处硬编码冲突
- **代码证据**：
  1. `webui/server/ops/ops-tools.ts:547`：`const dryRun = args.dry_run === true;` —— 未传 `dry_run` 时默认为 **`false`（直接执行提交）**。
  2. `webui/server/ops/ops-tools.ts:527-539`：所有 `!spec.write` 且非 `probe` 的工具都会被硬编码路由到 `authorizeOpsTargets(grants, spec, [{ id: "concept:governance", connectionId: "" }])`，随后调用 `invokeConceptReadTool(...)`。
- **文档冲突**：
  1. Spec §2.1 与 `cases.md` OSM-04 要求 `gov_schema_manifest_apply` 的 `dry_run` **默认为 `true`**（省略即预演）。按现行 `ops-tools.ts:547` 实现会导致省略参数直接落盘，构成高危安全退化。
  2. `gov_source_semantic_get` 声明为 `write: false, probe: false, connectionScoped: true`；走现行 `!spec.write` 分支会被传入 `connectionId: ""` 导致 `authorizeOpsTargets` 恒拒绝，且即使放行也会误进 `invokeConceptReadTool`。Plan Step 2 完全未列出对这两处硬编码的改造。
- **修复要求**：在 Spec 与 Plan Step 2 中明确：
  1. `ops-tools.ts` 对 `dry_run` 的解析需按工具声明（或 `spec.defaultDryRun` / `gov_schema_manifest_apply` 显式 `args.dry_run !== false`）处理，同时保持既有 `lucy_ops_*` 写工具的兼容语义不受破坏；
  2. 将 `ops-tools.ts:527-539` 的 `!spec.write` 分派从“默认全归 concept read”重构为按工具能力/路由显式分派，使 `connectionScoped` 只读工具以真实 `connectionId` 走 `authorizeOpsTargets` 并进入 `gov_source_semantic_get` 处理器。

### P0-3：Split Runtime / `WAVE_A_OPS_WRITE_TOOL_NAMES` / `OPS_AUTHORITY_EXECUTION_CONTRACT` / `ctx.dataPlane` 契约缺失与失败回执冲突
- **代码证据**：
  - `webui/server/ops/ops-grants.ts:232`、`webui/server/ops/ops-tools.ts:770`、`webui/server/proxy/mcp-proxy.ts:9950`、`webui/server/runtime/start-split-test-plane.ts:312` 均通过 `WAVE_A_OPS_WRITE_TOOL_NAMES` 控制 Wave-A 写工具回执（`persisted`/`runtimeAck`）、`receiptBarrier.markControlPlaneReceipt()` 以及 Split Runtime 的 `dataPlane` 钩子注入。
  - `webui/server/ops/ops-batch.ts:505-516`（C4.9 契约守门）：当存在显式 authority 复核（`recheckGroupAuthority`）时，若写 adapter 未声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true` 且未在取锁后、任何不可逆落盘前调用 `ctx.recheckAuthorityAfterLock()`，运行时会直接以 `ops_authority_contract_unsupported` 拒绝执行。
  - `webui/server/ops/ops-source-batch.ts` 在 Split Runtime 下需通过 `ctx.dataPlane.runGuardedDependencyChange` / `commitDependency` 完成 WAL 激活。
  - `webui/server/ops/ops-tools.ts:785-800`（`annotateWaveAWriteReceipt`）：对 `state === "failed"` 统一返回 `{ persisted: true, runtimeAck: false }`，这与写前失败（如冲突/外部修改，实际未落盘，应为 `persisted: false`）语义冲突。
- **文档冲突**：Spec 与 Plan 全程未提及 `WAVE_A_OPS_WRITE_TOOL_NAMES`、`OPS_AUTHORITY_EXECUTION_CONTRACT`、`recheckAuthorityAfterLock`、`ctx.dataPlane` 以及 `annotateWaveAWriteReceipt` 在“写前失败 vs 写后失败”上的语义区分。
- **修复要求**：在 Spec 与 Plan 中补全：
  1. 将 `gov_schema_manifest_apply` 纳入 `WAVE_A_OPS_WRITE_TOOL_NAMES`（或明确其与 Wave-A 回执屏障的统一注册方式）；
  2. adapter 必须声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`，在 `withOpsWriteLocks` 获锁后、写盘前调用 `ctx.recheckAuthorityAfterLock()`；
  3. 明确 Split Runtime 下是否及如何通过 `ctx.dataPlane` 协同（参考 `ops-source-batch.ts`）；
  4. 明确 `persisted` / `runtimeAck` 与 `effectPhase` 的绑定：写前拒绝/回滚成功时 `persisted: false, runtimeAck: false`，写盘已生效但后续重载/校验失败时才可返回 `persisted: true, runtimeAck: false`，并在 Plan 中修正 `annotateWaveAWriteReceipt` 对 `failed` 的过度假设。

### P0-4：`roleOpsToolNames` 连接列表权威来源未定义 + 权限拒绝码三方矛盾（`ops_not_granted` vs `ops_grant_unmatched`）
- **代码证据**：
  - `webui/server/proxy/acl.ts:362,2762`：`roleOpsToolNames(role)` 当前仅接收 `role` 参数，不接收实例连接列表。
  - `webui/server/proxy/acl.ts` 对未在 `opsTools` 中的控制面工具返回 `ops_not_granted:<tool>`（仅 `probe === true` 走 `probeAclDenialData` 返回 `ops_grant_unmatched`）；`webui/server/ops/ops-tools.ts:518` 在工具不在 `grant.tools` 中时同样返回 `ops_not_granted:${invocation.toolName}`。
- **文档冲突**：
  1. Plan Step 1 要求修改 `roleOpsToolNames` 对 `connectionScoped` 工具检查“至少匹配一个实例连接”，但未定义 `compileRole` 中连接列表的权威来源（`ktx.yaml` connections vs `sourceMap` connections vs `enabledByConnection`——新建但尚未启用任何表的连接在三者中结果完全不同），也未评估此改动对既有 `lucy_ops_connection_tables` / `lucy_ops_source_import` 可见性单测的影响。
  2. 错误码三方冲突：代码实际返回 `ops_not_granted:<tool>`（工具未授权）与 `ops_grant_unmatched`（工具已授权但目标 `connection_id` 不在 grant scope），而 Spec §3 伪代码笼统写成 `deny(ops_grant_unmatched)`，`cases.md` OSM-01 断言“无 grant／探针包不列出且直调 `ops_grant_unmatched`”。
- **修复要求**：
  1. 明确 `compileRole` 传入 `roleOpsToolNames` 的连接集合权威来源（如 `ktx.yaml` 已配置连接列表），并明确对既有 `connectionScoped` 工具回归测试的影响与兼容策略；
  2. 在 Spec、Plan、`cases.md` 中统一区分两类拒绝码：角色无该工具授权（无 grant 或 `grant.tools` 不含该工具）返回 `ops_not_granted:<tool>`；角色有该工具授权但目标 `connection_id` 超出 grant scope 返回 `ops_grant_unmatched`（同步更新 OSM-01 与 OSM-02 断言）。

### P0-5：`gov_schema_manifest_apply` 审计与幂等双轨冲突（`ops-audit.ts` 硬编码 `lucy_ops:` + 双写审计）
- **代码证据**：
  - `webui/server/ops/ops-audit.ts:127,145`：`runOpsCommit` 内部通过 `claimAttemptTransaction` 写入 1 条 operation 级 + 1 条 target 级 `config_change_log`，其中 `actorType: "mcp_control_plane"`，且 `source` 硬编码为 `` `lucy_ops:${input.toolName}` ``（即 `lucy_ops:gov_schema_manifest_apply`）。
  - `webui/server/schema-manifest-append.ts` 中的 `writeSchemaManifestAppend` 内部调用 `auditedWriteFile`，再写入一条 `source: "schema_manifest_append_api"`、`changeType: "schema_manifest_table_append"` 的 `config_change_log`。
- **文档冲突**：Spec §2.1 与 Plan Step 3 要求审计记录 `source: "mcp:gov_schema_manifest_apply"`，既不符合 `ops-audit.ts` 的 `lucy_ops:${toolName}`，也不符合 `auditedWriteFile` 的 `schema_manifest_append_api`；且未定义如何避免 `ops-audit.ts` 与 `auditedWriteFile` 双写冲突（导致单次提交产生 3 条语义重复/来源矛盾的 `config_change_log` 行）。
- **修复要求**：在 Spec 与 Plan Step 3 中明确单一审计归口方案（例如：`ops-audit.ts` 对 `gov_*` 规范化 `source` 规则，且 `writeSchemaManifestAppendLocked` 支持注入调用方 `auditContext` 或由外层 `runOpsCommit` 统一记账、避免重复写入 `schema_manifest_append_api`），并在 `cases.md` OSM-05/OSM-06 中对齐精确的 `source`、`actorType` 与行数断言。

### P0-6：`table-yaml-history.ts` 缺少 `actor` 字段 + 遗漏 `ADJ-004` 与 `REQ-0252`（`X-MCP-Tool-Profile: legacy`）依赖契约
- **代码证据**：
  1. `webui/server/table-yaml-history.ts` 的 `TableYamlVersionSummary` 仅包含 `versionId`、`key`、`createdAt`、`operation`、`contentHash`、`sourceFileName`、`restoredFromVersionId`、`affectedFiles`，**不存在 `actor` 字段**。
  2. `webui/server/proxy/mcp-proxy.ts` 在当前 `main` / 本分支上尚未实现 `X-MCP-Tool-Profile`（该能力归属 `REQ-0252`）。
- **文档冲突**：
  1. `fixtures.md` §4 与 `cases.md` OSM-09 断言版本元数据包含 `actor`，与现有数据结构矛盾。
  2. Spec 与 Plan 头部“架构对齐”仅引用 `ADJ-005`，遗漏了 2026-12-17 生效的 **`ADJ-004`**（`v0.44.0` 默认 `canonical` profile、`X-MCP-Tool-Profile: legacy`、`originLayer: "mcp_gateway"`）。同时 `cases.md` OSM-12 与 `suite.md` 要求测试 `X-MCP-Tool-Profile: legacy` 双 profile 可见性，但 Plan 未声明对 `REQ-0252` 的前置依赖或分阶段验收口径（若 `REQ-0264` 先于 `REQ-0252` 落地，OSM-12 将无头可测）。
- **修复要求**：
  1. 对齐 `table-yaml-history.ts` 现状：要么明确 `view: "history"` 不返回 `actor`（从 `fixtures.md`/OSM-09 移除），要么将扩展 `TableYamlVersionSummary` 增加 `actor` 写入 Plan（并说明历史旧版本无 `actor` 时的 `null`/缺省语义）；
  2. 在 Spec/Plan 头部补齐 `ADJ-004` 对齐声明，并在 Plan 与 `suite.md`/OSM-12 中明确 `REQ-0264` 与 `REQ-0252` 的交付顺序依赖（前置依赖 `REQ-0252`，或显式拆分 `REQ-0252` 落地前后的测试口径）。

---

## 3. P1 必改项（需在 S2 定稿前补齐）

### P1-1：`gov_schema_manifest_apply` 后置写失败与 `ops-batch.ts` 四分类状态机映射缺失
- **代码证据**：`webui/server/ops/ops-batch.ts:593-680` 对未携带 `err.opsOutcome` 的异常统一归为 `Outcome.failed(...)` 并触发 `rollbackGroup()`。
- **问题**：当 `writeSchemaManifestAppendLocked` 已将字节落盘（`effectPhase = "written"`）后，若 `validateSource`、`applySharedSemanticLegality` 或 `reloadCatalog` 失败，Plan 未定义是「执行磁盘回滚并返回 `failed` + `persisted: false`」还是「保留磁盘落盘、标记 `Outcome.recoveryRequired` / `pendingActivation` + `persisted: true, runtimeAck: false`」，也未定义 `setEffectPhase` 与 `rollbackGroup` / `verifyGroup` 的具体契约。
- **修复要求**：在 Spec §2.1 与 Plan Step 3 中补齐写后各阶段失败的 `opsOutcome`、`effectPhase`、`persisted`/`runtimeAck` 及回滚/恢复策略矩阵。

### P1-2：`gov_source_semantic_get` `view: "list"` 性能与 `skipAuthorizedCounts` / 连接预过滤契约缺失
- **代码证据**：`webui/server/semantic-layer.ts:588` 的 `listSourcesWithManifests` 默认会遍历全部启用用户计算 `authorizedAgentCount`，除非显式传入 `{ skipAuthorizedCounts: true }`。
- **问题**：Spec/Plan 未要求调用时传入 `{ skipAuthorizedCounts: true }` 及按 `connection_id` 预过滤，在多连接、多用户或万表规模下将引入 $O(\text{连接数} \times \text{用户数})$ 的无谓开销。
- **修复要求**：在 Plan Step 4 明确要求传入 `{ skipAuthorizedCounts: true }` 并在扫描前/中按目标 `connection_id` 严格过滤，避免全实例扫描。

### P1-3：`gov_source_semantic_get` `view: "detail"` 与 `readSource` 字段契约偏差
- **代码证据**：`webui/server/semantic-layer.ts:735` 的 `readSource` 返回 `{ model, rawYaml, completion }`，其中 `rawYaml` 是经 `tableYaml(doc, schema, table, overlay)` **合并后的可发布 YAML**，而非分离的原始 `manifest_yaml` 与 `overlay_yaml`。
- **问题**：Spec §2.2 要求返回独立的 `manifest_yaml`、`overlay_yaml`（可为 `null`）、`has_overlay`、`latest_version_id`，但 Plan Step 4 仅写“复用 `readSource`”，未说明如何分别读取原始 manifest 单表片段与原始 overlay 文件，直接实现会造成语义混淆（把合并态当成原始 manifest 返回）。
- **修复要求**：在 Plan Step 4 明确 `manifest_yaml` 与 `overlay_yaml` 的独立读取路径及不存在 overlay 时 `overlay_yaml: null, has_overlay: false` 的精确语义（或若返回合并态则改名并在 Spec 中如实定义）。

### P1-4：`OPS_NO_EFFECT_DENIAL_CODES`（`mcp-proxy.ts:1545`）未同步新增写前拒绝码
- **代码证据**：`webui/server/proxy/mcp-proxy.ts:1545` 通过 `OPS_NO_EFFECT_DENIAL_CODES` 将控制面拒绝码归类为 `access_log` 中的 `notExecuted` 而非 `failed`。
- **问题**：`gov_schema_manifest_apply` 新增的写前拒绝码（如 `TABLE_ALREADY_EXISTS`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_SCHEMA_MISMATCH`、`YAML_PARSE_ERROR`、`ops_external_modification_detected`、`ops_authority_contract_unsupported` 等）未列入 Plan 的 `OPS_NO_EFFECT_DENIAL_CODES` 更新清单，会导致写前合法拦截被误记为系统失败。
- **修复要求**：在 Plan Step 1/Step 2 明确同步 `OPS_NO_EFFECT_DENIAL_CODES` 并补单测验证 `access_log` 状态归类。

### P1-5：`admin/mcp-tools.ts` `KNOWN_TOOLS` 清单与前端角色配置同步未在 Plan 闭环
- **代码证据**：`webui/server/admin/mcp-tools.ts:44-52` 的 `KNOWN_TOOLS` 为 `/api/admin/mcp-tools` 提供工具元数据目录。
- **问题**：Plan 未列出是否同步新增 `gov_schema_manifest_apply` 与 `gov_source_semantic_get` 到 `KNOWN_TOOLS`（或明确推迟至 `REQ-0252` `ToolRegistry` 统一接管），也未核查 `rolePermissionDraft.ts` 及 `lint:codename-freeze` 基线是否需要同步。
- **修复要求**：在 Plan Step 1 显式声明 `admin/mcp-tools.ts` 与前端权限配置面的改动边界（同步纳入或显式声明由 `REQ-0252` 接管及过渡期影响）。

### P1-6：`mip: local` 局部性能基线缺少可打假退化红线
- **文档证据**：`docs/qa/uat/suite-faces.json:6-17` 登记了 `mip: { status: "local" }`，`cases.md` OSM-03/OSM-07 仅提及记录耗时/调用次数。
- **问题**：缺少可证伪的退化红线与基线缺失阻断规则（例如合法对照用例非预期错误率必须为 0%、热路径延迟回归上限、基线缺失判定 `BLOCKED`）。
- **修复要求**：在 `suite.md` 与 `cases.md`（OSM-03/OSM-07）补齐可量化退化门槛与基线采集规则。

---

## 4. P2 建议项（建议随 `v0.4-draft` 一并清理）

1. **P2-1（Backlog 条目滞后）**：`docs/backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md` 仍链接 `[MCP 总纲 v0.9]` 与 `[OPS 能力地图 v0.4]`（Spec 已升级至 `v0.10-draft` / `v0.5`），且 `关联制品` 缺少 UAT 套件路径与两轮评审记录链接。
2. **P2-2（Backlog 索引格式）**：`docs/backlog/README.md:66` 阶段列存在多余尾随竖线 `S1｜`。
3. **P2-3（用户故事显式映射）**：`docs/design/design-2026-12-11-mcp-capability-architecture-spec.md` §1.5.5 要求子 Spec 显式说明服务于 4 类用户 / 8 条核心故事中的哪几条（本需求对应 `STORY-03` / `OPS-01` / `OPS-02` / `CIO-03`）；另 P3 `运行观察面 ↑` 依赖 P0-5 修复后审计来源真正可区分。
4. **P2-4（UAT 断言细化）**：`cases.md` OSM-05/OSM-06 建议显式断言幂等重放返回 `replayed: true` 且 `audit.sqlite` 行数不递增；OSM-08 建议明确 `view: "diff"` 的输出格式契约（unified diff 文本或结构化 diff 对象）。

---

## 5. Round 1 评审闭环核验

- **Round 1 P0（4 项）**：P0-1（单表 vs 批量 Schema）、P0-2（锁内重算与乐观并发概念）、P0-3（history/diff 仅覆盖 overlay 范围界定）、P0-4（补建 UAT 套件与 7 处台账登记）均已在 `v0.3-draft` **文档层面完成响应**；但在落地到具体源码调用链时，P0-2 的实现方案引入了嵌套锁死锁（本轮 P0-1），P0-3 的 `fixtures.md` 引入了不存在的 `actor` 字段（本轮 P0-6）。
- **Round 1 P1（13 项）**：主体已在 `v0.3-draft` 关闭，仅审计来源统一（演进为本轮 P0-5）、权限错误码口径（演进为本轮 P0-4）与 Backlog 版本链接（降级为本轮 P2-1）尚未彻底闭环。

---

## 6. 用户画像评审五问（`user-personas.md` §6.1）

1. **主要受益人是谁？** P2（数据治理工程师）与 P4（运维工程师），以及经由 P2/P4 委托执行治理任务的自治 Agent；通过单表增量追加与只读回查替代整包重导。
2. **是否以牺牲 P1（问数方）为代价？** 否。Spec 声明 P1 为 `＝`（不退化）；但需在修复 P0-1/P0-3/P1-1 后确保写失败不会污染正在运行的查询目录，且修复 P1-2 后确保 `view: "list"` 不会在万表实例上拖慢共享进程。
3. **运维/可观测面（P3）是否同步升级？** 当前**未达标**——受 P0-5（`ops-audit.ts` 硬编码 `lucy_ops:` 且与 `auditedWriteFile` 双写）与 P1-4（写前拒绝误记为 `failed`）影响，P3 无法准确区分 MCP 追加与 HTTP API 追加、也无法区分合法拦截与执行故障；修复 P0-5 与 P1-4 后方可成立。
4. **权限与多租户边界是否清晰？** 当前**存在漏洞**——P0-2（`dry_run` 默认成真写、`!spec.write` 路由绕过真实 `connectionId`）与 P0-4（`roleOpsToolNames` 连接集合来源未定及错误码矛盾）在修复前不可放行。
5. **验收口径能否独立打假？** 尚不完整——P0-6（`actor` 幽灵字段与 `REQ-0252` 未定义前置关系）及 P1-6（`mip: local` 缺退化红线）修复后，UAT 套件才具备独立可打假性。

---

## 7. 结论与下一步

- **最终裁决**：**BLOCKED**，维持 `REQ-0264` 阶段为 **`S1`**、UAT 结论为 **`NOT RUN`**，**不得**进入 `S2` 定稿或开发实施。
- **复审条件**：关闭上述 **6 项 P0** 与 **6 项 P1**（建议同步清理 4 项 P2），将 Spec/Plan/UAT/Backlog 修订至 `v0.4-draft`，重新跑通全部静态门禁并进行 Round 3 源码对照复审后，方可裁决 `S2`。
