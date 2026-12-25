# Schema Manifest 新增表追加与单表语义只读 MCP Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-17（2026-12-19 正式确权至 S2 v1.0） |
| 稳定 ID | REQ-0264 |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P0（`v0.44.0` 无头运维 MCP 先行闭环） |
| 架构对齐 | MCP §4.5 · MCP §6.1 · AUTH-02 · ADJ-004 · ADJ-005 |
| 状态 | S5｜v1.0 UAT PASS WITH FINDINGS 已收口（2026-12-25 委托人授权实施并完成独立 CR、隔离 Docker `lean` Day-0 UAT 复测 59/59 PASS 与 S5 收口，PR #242；≠ 可上线） |
| 授权边界 | 已获委托人 S3 开发与 UAT 授权并完成功能合同收口（S5）；本条收口不表示可上线或替代发布取证 |
| 验收 | [Spec](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) SC-01–SC-12；隔离 Docker `lean` 首轮＋复测 59/59 PASS WITH FINDINGS（[S5 收口记录](../reviews/2026-12-25-req0264-s5-closure-record.md)） |
| 评审记录 | [R1](../reviews/2026-12-18-req0264-spec-suite-review.md) · [R2 S2](../reviews/2026-12-18-req0264-s2-adversarial-review.md) · [R3 复审](../reviews/2026-12-19-req0264-s2-reverification-r3.md) · [S2 终稿确权](../reviews/2026-12-19-req0264-s2-final-confirmation.md) · [S5 收口记录](../reviews/2026-12-25-req0264-s5-closure-record.md) |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0264-schema-manifest-mcp`、PR 回 `main`）落地 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，直接复用已 S5.func 的 `P1-90` 后端追加服务（拆分无锁内层以避免嵌套锁死锁）与既有控制面 `preview → commit`／C4.9 锁内复核／幂等／审计底座，与 `lucy_ops_source_import`（`REQ-0161`）和 Wiki MCP（`REQ-0175`）共同组成 `0.44` P0 无头运维闭环。

## 开工前置

1. 配对 Spec 已通过终稿确权（S2，`v1.0`），仍需另获委托人运行代码开发授权（S3）方可开工。
2. 从最新 `origin/main` 建独立功能工作树与单任务短分支 `feat/req0264-schema-manifest-mcp`（PR 目标 `main`，不创建产品线长分支；`webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/acl.ts` 接线按 PR 合并顺序同步基线串行合入）。
3. **与 `REQ-0252` 的交付时序**：`X-MCP-Tool-Profile: legacy` 路由与统一 `ToolRegistry` 归 `REQ-0252`。本条工具仅以规范名注册，不阻塞于 `REQ-0252`：若 `REQ-0252` 先合入，本条同步在 `canonical` 与 `legacy` 两态下完成 OSM-R0/OSM-12；若 `REQ-0264` 先合入，本条在默认 `canonical` 态独立验收，`X-MCP-Tool-Profile: legacy` 交叉验证由 `REQ-0252` 补闭环，并在 `runs/` 报告显式标注。
4. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，准备含已有 Schema Manifest、overlay 版本与 standalone 文件的专属测试连接夹具。

## 后续实施步骤（开发授权后执行）

| 步骤 | 范围 | 对应验收 |
|---|---|---|
| 1 | **控制面注册、ACL 同源与拒绝码对齐**：在 `webui/server/ops/control-plane.ts` 与 `ops-tools.ts` 注册 `gov_schema_manifest_apply`（`defaultDryRun: true`）与 `gov_source_semantic_get`（`write: false, probe: false, connectionScoped: true`）；同步登记至 `ops-grants.ts` 的 `WAVE_A_OPS_WRITE_TOOL_NAMES`、`admin/mcp-tools.ts` 的 `KNOWN_TOOLS`（确认前端 `rolePermissionDraft.ts` 动态消费 `/api/admin/mcp-tools`，无静态工具白名单漏项）、`runtime/start-split-test-plane.ts` 写工具集合、`mcp-proxy.ts:4244` `OPS_NO_EFFECT_DENIAL_CODES`（纳入全部 P1-90 与控制面写前拒绝码）及 `docs/SYSTEM_HANDBOOK.md`／`docs/user-guide/mcp-reference.html`。改造 `acl.ts` `compileRole` 将 `ktx.yaml` 已配置连接 ID 列表传入 `roleOpsToolNames(role, configuredConnectionIds)`，对 `connectionScoped` 工具按 `matchOpsGrantForTarget` 判定可见性并回归既有 `lucy_ops_connection_tables` / `lucy_ops_source_import` 单测。补 `control-tool-public-mcp-write.test.ts`、`KNOWN_TOOLS` 同源与 `lint:codename-freeze` 检查 | SC-01、SC-02、SC-05、SC-10、SC-12 |
| 2 | **`ops-tools.ts` 分派重构与 `gov_source_semantic_get` 实现**：（a）重构 `ops-tools.ts:645` 按工具声明解析 `dry_run` 默认值（`gov_schema_manifest_apply` 省略即 `true`，保持既有 `lucy_ops_*` 写工具原默认行为）；（b）重构 `ops-tools.ts:628-637` 的 `!spec.write && !spec.probe` 硬编码分支，按工具能力路由 `gov_source_semantic_get` 并以真实 `connection_id` 走 `authorizeOpsTargets`；（c）实现 `gov_source_semantic_get` 四视图：`list` 调用 `listSourcesWithManifests(..., { skipAuthorizedCounts: true })` 并先按 `connection_id` 过滤；`detail` 直接从 `_schema/<schema>.yaml` 提取原始 `manifest_yaml`（可复用 `semantic-layer.ts:1294` 已导出的 `readSourceTableRawYaml`）、从 `semantic-layer/<conn>/<table>.yaml` 读取原始 `overlay_yaml`（可为 `null`）与 `has_overlay` / `latest_version_id`（不以 `readSource` 合并态冒充）；`history` 复用 `listTableYamlVersions`（5 版保留期，严格对齐 `TableYamlVersionSummary`，不含 `actor`）；`diff` 输出标准 `unified_diff` + `changed` + `truncated`；接入 `fs-safe.ts`、`limit`/`cursor`、256 KiB / 64 KiB 限制与两类权限拒绝码单测 | SC-02、SC-03、SC-12 |
| 3 | **无锁内层拆分与 `gov_schema_manifest_apply` 实现**：（a）拆分 `webui/server/schema-manifest-append.ts` 为无锁内层 `writeSchemaManifestAppendLocked(..., { auditMode })` 与外层加锁包装 `writeSchemaManifestAppend`（REST 缺省 `auditMode: "self_audit"` 保持 `source: "schema_manifest_append_api"`，MCP 传 `"caller_owned"` 防双写）；（b）实现 `webui/server/ops/ops-schema-manifest-append.ts` 单表 adapter，声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`，在 `withOpsWriteLocks` 外层唯一持锁内依次调用 `ctx.recheckAuthorityAfterLock()` → `planSchemaManifestAppend` 重演与 before-image CAS → `writeSchemaManifestAppendLocked` → `ctx.setEffectPhase("written")` → Split Runtime `ctx.dataPlane` 协同（如存在）→ `reloadCatalog` / `validateSource` / `applySharedSemanticLegality`；（c）显式映射 `ops-batch.ts` 四分类状态机：写前拒绝 `effectPhase = "none"` 返回 `Outcome.failed`（`persisted: false, runtimeAck: false`），写后管线失败返回 `Outcome.recoveryRequired` / `pendingActivation`（`persisted: true, runtimeAck: false`），并修正 `ops-tools.ts:787-804` `annotateWaveAWriteReceipt` 对 `failed` 的 `persisted` 判定；（d）更新 `ops-audit.ts` 使 `gov_*` 记账 `source: "mcp:gov_schema_manifest_apply"`（兼容 `lucy_ops_*`）；补嵌套锁防死锁、C4.9 撤权、写后故障注入与单审计行单测 | SC-04、SC-05、SC-06、SC-07、SC-08 |
| 4 | **端到端闭环、回归与台账同步**：补齐纯 MCP 端到端闭环（读取 → 单表追加 → `lucy_ops_source_import` 更新 → 复读）、问数主路径保护（含新表短名冲突）、`REQ-0161 §5.2.1` 写权转换回归、Split Runtime 写回执屏障验证、既有 REST 与 `lucy_ops_source_import` 回归；同步测试台 INDEX、`suite-faces.json`、`e2e-ledger.md` 与运行手册 | SC-09、SC-10、SC-11、SC-12 |

## 浏览器验证

不适用：本条为纯 MCP 控制面工具，不修改任何 WebUI 界面或交互（见 Spec「交互合同豁免」）。

## 验收

按配对 Spec SC-01–SC-12 逐项取证：
- **Day-0（第一梯队）**：在 Docker `lean` 上用纯 MCP 完成 `gov_source_semantic_get`（读现状）→ `gov_schema_manifest_apply`（省略 `dry_run` 默认预演 + 单表提交 + shadow 告警）→ `lucy_ops_source_import`（更新该新表语义）→ 复读，同时验证未授权（`ops_not_granted:<tool>`）／越界（`ops_grant_unmatched`）拒绝与对照 Explorer 问数成交。
- **完整回归**：覆盖并发写者与撤权锁内零写入、同键重放（`replayed: true` 且 `audit.sqlite` 行数不递增）／异参拒绝、写前拒绝记入 `access_log` 为 `notExecuted`、写后 `reloadCatalog` / `validateSource` / `applySharedSemanticLegality` 故障注入的 `persisted: true, runtimeAck: false` 终态、单一审计归因（`source: "mcp:gov_schema_manifest_apply"`，无重复 `schema_manifest_append_api` 行）、既有 `P1-90` REST 接口回归、`CONTROL_PLANE_TOOLS` / `WAVE_A_OPS_WRITE_TOOL_NAMES` / `KNOWN_TOOLS` 登记与 `tools/list` 可见性同源。
- **MIP（可打假红线）**：按 `mip local` 保留改前／候选 10 轮交替真实 MCP 耗时、调用次数、错误与恢复对照。基线缺失即判 `BLOCKED`；对照 Explorer 合法查询非预期错误率必须为 **0%**；热路径 p50/p95 延迟相对改前基线退化不得超过 **20%**（基线 < 500ms 时绝对增量 ≤ 150ms），越线须判 `FAIL` 或 `BLOCKED` 归因。若实际 diff 触及共享授权屏障、全局响应提交或问询热路径，按 `DEVELOPMENT.md` 升级 `mip linked`。

## 完成定义

- 当前阶段（本轮）：已完成 `REQ-0264` 终稿确权（**S2 / `v1.0`**），同步 Spec、Plan、UAT 套件（`suite.md` / `cases.md` / `fixtures.md` / `runs/README.md`）、`v0.44.0-scope.md`、`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suite-faces.json`、`docs/governance/e2e-ledger.md` 与 [S2 终稿确权记录](../reviews/2026-12-19-req0264-s2-final-confirmation.md)，通过全部文档形态、台账与术语门禁；未获 S3 开发授权，不改运行代码、不产生 UAT 结果。
- 功能收口阶段（后续授权实施后）：SC-01–SC-12 取得自动化单测与隔离 Docker 纯 MCP 落盘证据后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| `withKtxYamlWriteLock` 非重入导致在 `withOpsWriteLocks` 内调用 `writeSchemaManifestAppend` 自死锁 | 步骤 3 拆分无锁内层 `writeSchemaManifestAppendLocked` 供 MCP 持锁内调用，REST 保留外层加锁包装；补无嵌套锁单测 |
| `ops-tools.ts` 硬编码 `dry_run === true` 与 `!spec.write` 路由到 `concept:governance` | 步骤 2 显式按工具声明解析 `defaultDryRun` 与 `!spec.write` 连接级分派；SC-02／SC-03／SC-04 实测覆盖 |
| 未声明 C4.9 契约或未接入 `WAVE_A_OPS_WRITE_TOOL_NAMES` / `ctx.dataPlane` 导致 Split Runtime 拒收或漏回执屏障 | 步骤 1 & 3 显式声明 `[OPS_AUTHORITY_EXECUTION_CONTRACT] = true`、调用 `ctx.recheckAuthorityAfterLock()`、登记 `WAVE_A_OPS_WRITE_TOOL_NAMES` 与 `ctx.dataPlane`，并修正 `annotateWaveAWriteReceipt` 对 `failed` 的 `persisted` 判定 |
| `ops-audit.ts` 硬编码 `lucy_ops:` 且与 `auditedWriteFile` 双写冲突 | 步骤 3 规范 `gov_*` 审计 `source: "mcp:gov_schema_manifest_apply"`，`writeSchemaManifestAppendLocked` 在 MCP 路径走 `auditMode: "caller_owned"`；SC-08 断言单归口无双写 |
| 写前合法拒绝被 `access_log` 误记为 `failed` | 步骤 1 将全部 P1-90 与控制面写前拒绝码纳入 `OPS_NO_EFFECT_DENIAL_CODES`；SC-05 核验 `notExecuted` |
| `view: "list"` 扫描全实例用户授权计数导致性能退化，或 `view: "detail"` 将合并态误当作原始 Manifest | 步骤 2 强制传 `{ skipAuthorizedCounts: true }` 并按连接预过滤；`detail` 独立读取原始 `_schema` 片段（复用 `readSourceTableRawYaml`）与原始 overlay 文件 |
| 与 `REQ-0252` 合入顺序不确定导致 `X-MCP-Tool-Profile: legacy` 验收口径漂移 | 开工前置第 3 条与 OSM-R0/OSM-12 显式拆分 `REQ-0252` 先行／后行口径，本条不阻塞于 `REQ-0252` |
| `tools/list` 可见性与调用授权不同源（`connections: ["*"]` 仍列出或新建 0 表连接漏判） | 步骤 1 以 `ktx.yaml` 已配置连接列表为权威来源传入 `roleOpsToolNames`，走 `matchOpsGrantForTarget`；SC-01 负控与既有单测回归 |
| 单表 YAML 或 Diff 过大撑爆 MCP 返回或上下文 | 256 KiB 返回上限、64 KiB `candidate_yaml` 上限、`limit` 上限 200；SC-03 截断断言 |
| 与主干其他并行 PR 在 `webui/server/proxy/mcp-proxy.ts` / `acl.ts` 发生合入冲突 | 工具实现收口在 `webui/server/ops/` 独立模块，Proxy 层仅最小接线并按主干 PR 合并顺序同步基线串行合入 |
