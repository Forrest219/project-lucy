# REQ-0264 Spec 套件 S2 复审记录（Round 3）

- **评审日期**：2026-12-19
- **评审对象**：`REQ-0264` `v0.4-draft`（Schema Manifest 新增表追加与单表语义只读 MCP）
- **目标阶段**：`S2`（终稿确权条件核验）
- **代码与文档基线**：分支 `docs/v044-t1-t2-spec-hardening` @ `9ed6f21e`（叠加本轮 `REQ-0264` `v0.4-draft` 文档修订）
- **前序评审**：
  - [Round 1：`BLOCKED`（4 P0 / 13 P1 / 10 P2）](2026-12-18-req0264-spec-suite-review.md)
  - [Round 2：`BLOCKED`（6 P0 / 6 P1 / 4 P2）](2026-12-18-req0264-s2-adversarial-review.md)
- **本轮结论**：**PASS WITH MINOR NOTES（0 P0 / 0 P1 / 3 P2 轻微注记；具备提交委托人拍板 S2 终稿确权的条件）**
- **当前阶段边界**：维持 `S1` / UAT `NOT RUN`，**未**推进 `S2` / `S3`，未改动任何运行时代码或无关的 `REQ-0230` 变更。

---

## 1. Round 2 问题逐项闭环复核（源码对照）

| 编号 | 级别 | 源码实证核验 | 闭环状态 |
|---|---|---|---|
| P0-1 | P0 | `ops-locks.ts:19-20` 确认 `withKtxYamlWriteLock` 非重入；`schema-manifest-append.ts:230-242` 确认 `writeSchemaManifestAppend` 内嵌 `withKtxYamlWriteLock → withDisplayWriteBarrier → withPublishCoordinator`。`v0.4-draft` 已明确拆分无锁内层 `writeSchemaManifestAppendLocked` 供 MCP `withOpsWriteLocks` 内调用，REST 保留外层包装。 | **CLOSED** |
| P0-2 | P0 | `ops-tools.ts:628-637` 与 `ops-tools.ts:645` 实证两处硬编码确实存在。`v0.4-draft` Plan Step 2 已显式纳入按工具声明解析 `defaultDryRun: true` 与重构 `!spec.write` 分派携带真实 `connection_id` 鉴权。 | **CLOSED**（行号注记见 P2-R3-1） |
| P0-3 | P0 | `ops-batch.ts:485-524`（`OPS_AUTHORITY_EXECUTION_CONTRACT` / `ops_authority_contract_unsupported`）、`ops-batch.ts:211,234,1024-1035`（`setEffectPhase` / `recheckAuthorityAfterLock`）、`mcp-proxy.ts:147,9950`（`WAVE_A_OPS_WRITE_TOOL_NAMES`）与 `ops-tools.ts:787-804`（`annotateWaveAWriteReceipt` 对 `failed` 恒返 `persisted: true`）全部实证对齐。`v0.4-draft` 已补齐完整注册、C4.9 契约、`ctx.dataPlane` 与按 `effectPhase` 修正的失败回执。 | **CLOSED** |
| P0-4 | P0 | `ops-tools.ts:617` 返回 `ops_not_granted:${invocation.toolName}`，`ops-tools.ts:692` 与 `534` 返回 `ops_grant_unmatched`。`v0.4-draft` Spec、Plan 与 OSM-01/02/06 已全量统一区分，并指定 `ktx.yaml` 已配置连接列表为 `compileRole → roleOpsToolNames` 权威来源。 | **CLOSED** |
| P0-5 | P0 | `ops-audit.ts:137-138,157-158` 确认硬编码 `source: "lucy_ops:${input.toolName}"`；`schema-manifest-append.ts:282-299` 确认 `auditedWriteFile` 写入 `changeType: "semantic_table_append"` / `"semantic_table_append_terminal"` 与 `source: "schema_manifest_append_api"`。`v0.4-draft` 已收口单一审计归口 `source: "mcp:gov_schema_manifest_apply"` 与 `auditMode: "caller_owned"`。 | **CLOSED** |
| P0-6 | P0 | `table-yaml-history.ts:62-71` 确认 `TableYamlVersionSummary` 无 `actor` 字段；`v0.4-draft` 已从 `fixtures.md` / OSM-03 移除 `actor` 断言，补齐 `ADJ-004` 对齐声明并明确与 `REQ-0252`（`X-MCP-Tool-Profile: legacy`）的先后验收边界。 | **CLOSED** |
| P1-1 | P1 | `ops-batch.ts:667,1089-1230` 状态机分支已实证；`v0.4-draft` 已补齐写前/写后失败状态机与 `recoveryRequired` / `pendingActivation` 映射。 | **CLOSED** |
| P1-2 | P1 | `semantic-layer.ts:548,626` 确认 `skipAuthorizedCounts?: boolean` 已存在；`v0.4-draft` 已强制启用并按连接预过滤。 | **CLOSED** |
| P1-3 | P1 | `semantic-layer.ts:735`（合并态 `readSource`）与 `semantic-layer.ts:1294`（现成 `readSourceTableRawYaml`）实证存在；`v0.4-draft` 已明确 `detail` 分列原始 `manifest_yaml` 与 `overlay_yaml`。 | **CLOSED**（建议注记复用 `readSourceTableRawYaml`，见 P2-R3-3） |
| P1-4 | P1 | `mcp-proxy.ts:4244,9997` 确认 `OPS_NO_EFFECT_DENIAL_CODES` 门控 `access_log` 状态归类；`v0.4-draft` 已纳入清单并补 OSM-05 `notExecuted` 断言。 | **CLOSED**（行号注记见 P2-R3-1） |
| P1-5 | P1 | `admin/mcp-tools.ts:13-28` 确认 `KNOWN_TOOLS` 结构；`v0.4-draft` Plan Step 1 已显式闭环同步边界。 | **CLOSED** |
| P1-6 | P1 | `suite.md` / `cases.md` / `fixtures.md` / Plan 已统一补齐 `mip local` 量化退化红线（缺基线 `BLOCKED`、对照组错误率 `0%`、p50/p95 退化 ≤ `20%` 或基线 < `500ms` 时增量 ≤ `150ms`）。 | **CLOSED** |
| P2-1～4 | P2 | Backlog 版本/链接、尾随竖线清理、§1.5.5 故事映射、幂等重放 `replayed: true` + `audit.sqlite` 行数不递增、`unified_diff` 格式均已闭环。 | **CLOSED** |

---

## 2. 本轮新增轻微注记（3 项 P2，不阻断 S2 确权，建议施工或确权落笔时顺手修正）

1. **P2-R3-1（Plan 中的 3 处行号引用轻微偏移）**：
   - `webui/server/ops/ops-tools.ts`：`!spec.write` 概念只读硬编码块实际位于 **628–637 行**（Plan Step 2 写 `527-539`），`dryRun = args.dry_run === true` 实际位于 **645 行**（Plan Step 2 写 `547`），`annotateWaveAWriteReceipt` 位于 **787–804 行**（Plan Step 3 写 `785-800`）。
   - `webui/server/proxy/mcp-proxy.ts`：`OPS_NO_EFFECT_DENIAL_CODES` 实际位于 **4244 行**（Plan Step 1 写 `1545`）。
   - 不影响任何契约语义，施工时直接按符号名定位即可；下次更新 Plan 时建议修正行号。
2. **P2-R3-2（`runs/README.md` 版本标签残留）**：
   - `docs/qa/uat/suites/ops-schema-manifest-mcp/runs/README.md:3` 仍显示 `v0.3-draft`，未随套件同步至 `v0.4-draft`。
3. **P2-R3-3（可复用既有导出函数 `readSourceTableRawYaml`）**：
   - `webui/server/semantic-layer.ts:1294` 已导出 `readSourceTableRawYaml`，实现 `gov_source_semantic_get(view="detail")` 时可直接复用读取原始单表 YAML，避免重复解析 `_schema/*.yaml`。

---

## 3. 自动化门禁与跨文档一致性

- `v0.4-draft` 修订后已复跑全部 9 项仓库静态门禁，**9/9 PASS（exit 0）**：`lint-spec-docs.mjs`（Spec & Plan）、`lint:spec`、`lint:spec-suite`、`lint:e2e-ledger`、`lint:uat-verdict`、`lint:inventory-stage`、`lint:terminology`、`lint:codename-freeze`。
- 跨文档 `grep` 核验：除 `Spec` Changelog 历史行、`Plan` 风险表引用既有代码行为与 `runs/README.md:3` 外，无旧版 `v0.3-draft` / `v0.9` / `source=mcp` / `actor` 幽灵字段残留。

---

## 4. 最终裁决

- **Round 3 裁决**：**PASS WITH MINOR NOTES**（**0 P0 / 0 P1 / 3 P2**）。
- **准入结论**：`REQ-0264` `v0.4-draft` 规格套件在架构对齐、运行时契约、授权与审计闭环及独立可打假 UAT 验收面上均已达到 **S2 终稿确权** 标准。
- **治理边界**：按仓库规范，`S2` 终稿确权与 `S3` 运行代码开发授权均须由委托人显式拍板；本记录落盘不自动改变阶段码（当前仍保持 `S1` / UAT `NOT RUN`）。
