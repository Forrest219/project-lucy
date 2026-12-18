# Schema Manifest 新增表追加与单表语义只读 MCP Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.3-draft |
| 日期 | 2026-12-17（2026-12-18 按第 1 轮评审修订） |
| 稳定 ID | REQ-0264 |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P0（`v0.44.0` 无头运维 MCP 先行闭环） |
| 架构对齐 | MCP §4.5 · MCP §6.1 · AUTH-02 · ADJ-005 |
| 状态 | S1｜v0.3-draft 配对 Spec 草案；2026-12-18 按第 1 轮评审完成 P0／P1 修订；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan／UAT 文档维护授权；禁止在取得终稿确权与开发授权前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) SC-01–SC-12；全部未执行 |
| 评审记录 | [2026-12-18 第 1 轮评审](../reviews/2026-12-18-req0264-spec-suite-review.md) |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0264-schema-manifest-mcp`、PR 回 `main`）落地 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`，直接复用已 S5.func 的 `P1-90` 后端追加服务与既有控制面 `preview → commit`／幂等／审计底座，与 `lucy_ops_source_import`（`REQ-0161`）和 Wiki MCP（`REQ-0175`）共同组成 `0.44` P0 无头运维闭环。

## 开工前置

1. 配对 Spec 通过终稿确权（S2），并另获委托人运行代码开发授权（S3）。
2. 从最新 `origin/main` 建独立功能工作树与单任务短分支 `feat/req0264-schema-manifest-mcp`（PR 目标 `main`，不创建产品线长分支；`webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/acl.ts` 接线按 PR 合并顺序同步基线串行合入）。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，准备含已有 Schema Manifest、overlay 版本与 standalone 文件的专属测试连接夹具。

## 后续实施步骤（开发授权后执行）

| 步骤 | 范围 | 对应验收 |
|---|---|---|
| 1 | 在 `webui/server/ops/control-plane.ts` 与 `ops-tools.ts` 注册 `gov_schema_manifest_apply` 与 `gov_source_semantic_get`（显式声明 `semantic` 域、`connectionScoped: true`、`write`、`ownerOnly: false`、`probe: false`、`atomicity` 与 `title` / `description`）；同步 `ops-grants.ts` 的 `WAVE_A_OPS_WRITE_TOOL_NAMES`、`admin/mcp-tools.ts` 的 `KNOWN_TOOLS`、`runtime/start-split-test-plane.ts` 的写工具集合与 `docs/SYSTEM_HANDBOOK.md`／`docs/user-guide/mcp-reference.html` 工具面；改造 `roleOpsToolNames` 对 `connectionScoped` 工具走 `matchOpsGrantForTarget`，使 `tools/list` 与调用授权同源；补 `control-tool-public-mcp-write.test.ts` 精确集合断言与 `KNOWN_TOOLS` 同源断言 | SC-01、SC-02、SC-10、SC-12 |
| 2 | 实现 `gov_source_semantic_get`（`list` / `detail` / `history` / `diff` 四视图；`list` 仅返回表清单摘要，`detail` 返回 Manifest 片段 + overlay，`history` / `diff` 仅覆盖 overlay 版本并复用 `listTableYamlVersions` 的 5 版保留期；接入 `fs-safe.ts` 路径围栏、`limit` / `cursor` 分页、256 KiB 返回上限与 64 KiB `candidate_yaml` 上限；新增 `ops_semantic_target_not_found` 等错误码）及单测 | SC-02、SC-03、SC-05、SC-12 |
| 3 | 实现 `gov_schema_manifest_apply` 单表封装 `webui/server/schema-manifest-append.ts`（`P1-90`）：入参 `table` + `yaml` + `dry_run`；提交在 ops 锁内重新执行 `planSchemaManifestAppend`，校验 before-image 摘要与 `confirm_digest`、重判 create-only、复核权威 grant；接入 `ops-batch.ts`、`ops-locks.ts`、`ops-idempotency.ts`、`ops-audit.ts` 与 `annotateWaveAWriteReceipt`；给 `writeSchemaManifestAppend` 增加审计上下文（`source` / `changeType` / `actorType`，缺省保持 REST `schema_manifest_append_api`）；补齐写后 `reloadCatalog` → `validateSource` → `applySharedSemanticLegality` → `changedFiles` 管线与失败终态 | SC-04、SC-05、SC-06、SC-07、SC-08 |
| 4 | 补齐纯 MCP 端到端闭环（读取 → 单表追加 → `lucy_ops_source_import` 更新 → 复读）、问数主路径保护（含新表短名冲突）、`REQ-0161 §5.2.1` 写权转换回归、既有 REST 与 `lucy_ops_source_import` 回归；同步测试台 INDEX、`suite-faces.json`、`e2e-ledger.md` 与运行手册 | SC-09、SC-10、SC-11、SC-12 |

## 浏览器验证

不适用：本条为纯 MCP 控制面工具，不修改任何 WebUI 界面或交互（见 Spec「交互合同豁免」）。

## 验收

按配对 Spec SC-01–SC-12 逐项取证：
- **Day-0（第一梯队）**：在 Docker `lean` 上用纯 MCP 完成 `gov_source_semantic_get`（读现状）→ `gov_schema_manifest_apply`（预演 + 单表提交 + shadow 告警）→ `lucy_ops_source_import`（更新该新表语义）→ 复读，同时验证未授权/越界拒绝与对照 Explorer 问数成交。
- **完整回归**：覆盖撤权/并发冲突零写入、同键重放/异参拒绝、持久化、`reloadCatalog`、`validateSource` 与 `applySharedSemanticLegality` 故障注入的诚实终态、审计归因（`source=mcp`）、既有 `P1-90` REST 接口回归、`CONTROL_PLANE_TOOLS` / `WAVE_A_OPS_WRITE_TOOL_NAMES` 登记与 `tools/list` 可见性同源。
- **MIP**：按 `mip local` 记录 `gov_source_semantic_get` 文件读与 `gov_schema_manifest_apply` 预演/提交的局部耗时、调用次数与错误；若实际 diff 触及共享授权屏障、全局响应提交或问询热路径，按 `DEVELOPMENT.md` 升级 `mip linked`。

## 完成定义

- 当前阶段（本轮）：落盘 `REQ-0264` 需求条目、Spec、配对 Plan 与 UAT 套件（`suite.md` / `cases.md` / `fixtures.md` / `runs/README.md`），挂入 `v0.44.0-scope.md`，同步 `docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suite-faces.json`、`docs/governance/e2e-ledger.md`，通过文档形态与术语门禁；不改运行代码、不产生 UAT 结果。
- 功能收口阶段（后续授权实施后）：SC-01–SC-12 取得自动化单测与隔离 Docker 纯 MCP 落盘证据后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 入参若按 `tables[]` 结构化数组实现，将新增第二套 YAML 序列化器并与 P1-90 `{ table, yaml }` 合同分叉 | 固定单表 `table` + `yaml` + `dry_run`；SC-04 断言不提供批量语义；复用 P1-90 `extractTableNode` 与 `TABLE_KEYS` |
| 预演后 Manifest 变化或并发写者导致丢失更新 | 提交在 ops 锁内重新执行 `planSchemaManifestAppend`，重判 create-only 与 before-image 摘要；SC-06 并发负控 |
| 审计来源硬编码 `schema_manifest_append_api`，`source=mcp` 无法落地 | 给 `writeSchemaManifestAppend` 增加审计上下文参数，缺省保持 REST 行为；SC-08 双表断言 |
| 回执字段 `runtime_ack` / `operation_id` / `shadow_warnings` 与既有 `runtimeAck` / `operationId` / `warnings` 冲突 | 复用 `annotateWaveAWriteReceipt`；SC-07 按既有字段名断言 |
| `gov_*` 规范名绕过基于 `lucy_ops_` 前缀的控制面分支 | 步骤 1 显式登记 `CONTROL_PLANE_TOOLS`、`WAVE_A_OPS_WRITE_TOOL_NAMES`、`KNOWN_TOOLS` 与 split test plane 写集合；补精确集合断言 |
| `tools/list` 可见性与调用授权不同源（`connections: ["*"]` 仍列出） | 步骤 1 改造 `roleOpsToolNames` 对 `connectionScoped` 工具走 `matchOpsGrantForTarget`；SC-01 负控 |
| `history` / `diff` 没有 Manifest 版本源 | 明确仅覆盖 overlay 版本（`table-yaml-history`，5 版保留期）；Manifest 回滚走 release recovery journal，不在本条新增读接口 |
| 单表 YAML 或 Diff 过大撑爆 MCP 返回或上下文 | 256 KiB 返回上限、64 KiB `candidate_yaml` 上限、`limit` 上限 200；SC-03 截断断言 |
| 新表短名与既有表冲突导致 `source_ambiguous` | SC-09 断言按既有语义拒绝、不自动消歧；预演阶段提前暴露 |
| 全量 `reloadCatalog` 在万表规模下耗时 | MIP `local` 记录局部耗时；不主张问数热路径 SLA；若实际 diff 触及共享缓存按 `linked` 升级 |
| 与主干其他并行 PR 在 `webui/server/proxy/mcp-proxy.ts` / `acl.ts` 发生合入冲突 | 工具实现收口在 `webui/server/ops/` 独立模块，Proxy 层仅最小接线并按主干 PR 合并顺序同步基线串行合入 |
