# 面向 AI 的数据修剪闭环与字段／行级快速数据探查（WebUI + Ops MCP 同构）规格说明（Spec）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 面向 AI 的数据修剪闭环与字段／行级快速数据探查（WebUI + Ops MCP 同构）Spec |
| 文档类型 / 版本 | Spec / v1.0 |
| 稳定 ID | `REQ-0199`（[需求正文](../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md)） |
| 阶段 | S4.2 |
| 撰写日期 | 2026-12-25 |
| 目标版本 | `v0.46.0`（原 `0.45-AI-W1` 第一顺位 `P1-0`；2026-12-28 委托人批准自 `v0.45.0` 推迟；为下游 `REQ-0116` CoModel／Join 推断提供净表与字段画像上游） |
| 架构对齐 | 治理面 §2 · 治理面 §3 · MCP §1.6 · MCP §6.1 · AUTH-02 |
| 状态 | S4.2｜v1.0 联验失败返工中。[P1-26](https://github.com/Forrest219/project-lucy/pull/266) 已独立合入，02-R、03、04 复测通过。 功能场景通过，[最新执行语义复测](../qa/uat/suites/req0199-ai-data-pruning-profiling/runs/2026-12-27-s5-retest.md)在首次发布后真实 Agent 会话仍为 9 个正确、6 个失败，未达 S5。2026-12-28 委托人批准目标版本自 `v0.45.0` 推迟至 `v0.46.0`。 |
| 授权边界 | 2026-12-27 委托人指示 #266 合并复测通过后推进 REQ-0199 与 REQ-0116 至 S5 并本地提交，保持原有导航。 |
| S2 终审 | [2026-12-25 S2 独立终审记录](../reviews/2026-12-25-req0199-s2-independent-review.md)（READY） |
| 配对计划 | [Plan](../plans/lucy-20261225-req0199-ai-data-pruning-and-profiling-plan.md)（`S4.2｜v1.0`） |
| 测试台 | [`UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING`](../qa/uat/suites/req0199-ai-data-pruning-profiling/suite.md)（`FAIL`） |
| 基于材料 | [REQ-0199 需求正文](../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md) · [AI 准确率飞轮路线图 v0.2](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（`P1-0`） · [P0-A 字段暴露 Spec](lucy-20261107-semantic-source-field-exposure-spec.md) · [P1-26 台账落点修复 Spec](lucy-20261114-field-exposure-ledger-landing-fix-spec.md) · [REQ-0251 职责分授 Spec](lucy-20261212-ops-duty-separation-spec.md) · [REQ-0176 语义发布 MCP 正文](../backlog/entries/REQ-0176-ops-config-assistant-semantic-publish.md) · [REQ-0116 自动 Join 推断 Spec](lucy-20261126-auto-join-graph-inference-spec.md) |

> **[2026-12-28 投入决定](../backlog/entries/REQ-0199-ai-data-pruning-and-profiling.md#来源与背景)**　字段暴露边界、引用保护和合法指标可用性分别验证。问数总分不能定位修剪缺陷，也不能量化误选改善。 [验证步骤](../qa/uat/suites/req0199-ai-data-pruning-profiling/cases.md#验证边界)

## 闭口层级

- 层级：功能合同
- 本条承诺：在硬前置 `P1-26`（`REQ-030-047`，将字段暴露台账迁出 `semantic-layer/<conn>/_exposure/` 至 `<contentRoot>/exposure/<conn>/<source>.yaml`）就绪之上，交付**共享后端服务 → WebUI 与控制面无头 MCP 双端同构**的净表探查与字段修剪闭环：（1）提供跨已认证引擎的受控只读行级样本预览（强制 `LIMIT N`、硬超时、字节截断与元数据行数估算，禁止默认全表 `COUNT(*)`）与字段级轻量统计画像（非空率、近似基数、Top 样例值、极值及结构化建议取消暴露候选）；（2）沉淀统一的字段暴露草稿读写与 B1 引用影响预检服务，在 `/catalog/:conn/:schema/:table`「字段」页签与 `/connections/enabled-tables` 选表工作区接入真实暴露开关、画像摘要与样本预览；（3）遵循冻名令在控制面注册 4 个领域中性 MCP 工具（`gov_field_exposure_get`、`gov_field_exposure_set`、`gov_table_preview`、`gov_table_profile`），与 `REQ-0176` 发布链路闭环，并为下游 `REQ-0116`（CoModel／Join 推断）输出可复用的净表字段画像输入。
- 本条出口：`SC-01`–`SC-10` 全部通过（含 `P1-26` Wave 0 隔离验证、跨引擎探查预算护栏、草稿保存不生效→发布切代生效与 B1 门禁、4 个 `gov_*` 控制面工具与权限隔离、WebUI 交互合同 `E1`–`E18` 真实前台 Chrome `1920×1080` 验证、以及面向 `REQ-0116` 的净表画像契约校验）；最低充分夹具档：`lean` 隔离 Docker（含 MySQL／PostgreSQL／SQLite 已认证样本源与宽表夹具，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：列级 ACL、列级脱敏或按 Role／Agent 异列暴露（仍为 Source 级全实例统一暴露集）；修改 `@kaelio/ktx` 上游源码或从 Schema Manifest 物理删列；向普通问数方（Explorer）开放表样本预览或字段画像工具；写库／DML 或大表全量扫描数据质量平台；`REQ-0116` 的 Join 推断算法与 `REQ-0176` 的语义整批发布实现本体；新增 WebUI 一级或二级导航项。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；无 `↓` 项。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：宽表大量全空列、常量列与内部技术列暴露在发现面与上下文中，易选错列并浪费上下文；**报告面**：未触碰 | **问数面**：治理方修剪并发布后，发现面与查数面仅呈现聚焦的已暴露字段，沿用 `P0-A` 执行代次一致与 fail-closed 契约，合法问数主路径不受影响；**报告面**：未触碰 | `P1·问数面 ↑／P1·报告面 ＝` | `SC-01`、`SC-04`、`SC-09` | — |
| P2 治理方 | **语义口径面**：连表后在 `TableEditor` 与 `TableWhitelist` 只能看物理列名与注释，无法看行数／样本／分布，且「字段」页签无真实暴露开关；**权限授权面**：未触碰 | **语义口径面**：可在 WebUI 或控制面 MCP 中一键查看元数据估算行数、受限样本行、字段画像与建议裁剪候选，并直接批量修剪字段暴露草稿与预检 B1 引用影响；**权限授权面**：不改 ACL／Row Policy 模型 | `P2·语义口径面 ↑／P2·权限授权面 ＝` | `SC-02`、`SC-03`、`SC-04`、`SC-06`、`SC-08` | — |
| P3 运维方 | **交付运维面**：缺少无头探查与字段修剪工具，宽表接入后需借外部数据库客户端人工排障；**运行观察面**：无探查预算护栏 | **交付运维面**：可通过 `gov_table_preview`、`gov_table_profile`、`gov_field_exposure_get`、`gov_field_exposure_set` 无头完成净表探查与修剪闭环，并受 `REQ-0251` 职责隔离约束；**运行观察面**：探查受独立只读通道、硬 `LIMIT`、硬超时、字节上限与并发舱壁保护，不拖慢控制面或数据面 | `P3·交付运维面 ↑／P3·运行观察面 ↑` | `SC-05`、`SC-06`、`SC-07` | — |
| P4 管理层 | 宽表接入后语义资产净表程度与裁剪进度缺少客观抓手 | 净表修剪状态与裁剪建议结构化可追踪，为下游 CoModel 与 Eval 准确率飞轮提供可解释输入 | `＝` | `SC-04`、`SC-10`；不改动概览／KPI 报表口径 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。未启用字段暴露裁剪的表默认全列暴露，与现状完全一致；已配置裁剪的表在 `P1-26` 迁出台账路径后彻底消除 KTX `reindex_failed` 风险；保存草稿不立即生效，须经校验与发布激活后同步切代生效（SC-01／SC-04）。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。B1 引用门禁拦截（欲隐藏正被指标／维度／Join／Row Policy 引用的列）时返回精确引用位置清单，治理方可在 WebUI 或 `dryRun` 中移除引用或取消隐藏该列；探查触发超时／字节截断／并发限流时返回明确中文提示与降级标记（`truncated: true`／`rowCountEstimated: true`），不阻断表结构编辑主路径（SC-03／SC-04／SC-05）。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。约束触发覆盖：B1 引用门禁拒绝、普通问数方越权调 `gov_table_preview`/`gov_table_profile` 被 fail-closed 拒绝、超 `LIMIT`/超超时/超并发舱壁截断与限流（SC-04／SC-05／SC-07）；合法成交覆盖：WebUI 与 MCP 双端探查、草稿修剪、发布激活后 MCP 查数按新暴露集生效（SC-02／SC-03／SC-06／SC-08）。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker `lean` 夹具内置可复跑 MySQL／PostgreSQL／SQLite 宽表样本（含全空列、单值常量列、冗余技术列及被引用列）与治理测试 Token，零外部云依赖全真验证。 |

---

## 1. 背景、源码实证与硬前置（Wave 0：`P1-26`）

### 1.1 源码实证（`main @ 2a8feae9`）

| 事实编号 | 代码位置 | 实证内容 |
|---|---|---|
| `F-01` | `webui/server/proxy/field-exposure.ts:216,226` | 现行字段暴露台账仍写入 `semantic-layer/<conn>/_exposure/<source>.yaml`。Wave B UAT 已实测证伪：KTX 会将其误当同名 source overlay 装载并触发 `composeOverlay: unhandled keys` → `reindex_failed`，导致整个连接查数失败。对应修复合同 [`P1-26`（`REQ-030-047`）](lucy-20261114-field-exposure-ledger-landing-fix-spec.md) 至今停留在 `v0.1-draft` 未确权落地。 |
| `F-02` | `webui/src/pages/TableEditor.tsx`；`webui/src/pages/connections/TableWhitelist.tsx`；`webui/src/app/App.tsx:571,576` | `TableEditor.tsx`（路由 `/catalog/:conn/:schema/:table`）目前完全未接入字段暴露开关、样本预览或字段画像接口；`TableWhitelist.tsx`（路由 `/connections/enabled-tables`）仅支持选表启用，无法快速预览表行数与样本行。 |
| `F-03` | `webui/server/schema-structure.ts` | 已有跨引擎只读元数据读取通道（`readSchemaColumns`、`previewSchemaStructure`、`assertSchemaIdent`、`sqlStringLiteral`），但无行级样本预览（`LIMIT N`）、无元数据行数估算、无字段级轻量统计画像。 |
| `F-04` | `webui/docs/00-product-terminology-standard.md` §2.7；`webui/server/mcp/tool-registry.ts` | 2026-12-12 起执行冻名令（`REQ-0252`／`REQ-0262`）：禁止新增任何 `lucy_*` MCP 工具，控制面治理工具统一使用领域中性 `gov_*` 命名并登记于 `CANONICAL_CONTROL_PLANE_TOOLS` 与 `CONTROL_PLANE_TOOLS`。原 `REQ-0199` 草稿中的 `lucy_ops_*` 命名须在本 Spec 中正式更正为 `gov_*`。 |

### 1.2 Wave 0 硬前置门禁（`P1-26` / `REQ-030-047`）

- 本需求任何运行代码开工前，必须先行或同波首动完成 [`P1-26`（`REQ-030-047`）](lucy-20261114-field-exposure-ledger-landing-fix-spec.md)：
  1. 将字段暴露权威台账落点由 `semantic-layer/<conn>/_exposure/<source>.yaml` 迁至 `<contentRoot>/exposure/<conn>/<source>.yaml` 并纳入内容根一等目录（`CONTENT_DIR_NAMES`）；
  2. 确保 KTX 发布上传与编译严格跳过 `exposure/` 目录，消除 `reindex_failed`；
  3. 同步跑通 `UAT-SUITE-FIELD-EXPOSURE` 复测（`UAT-EXPOSURE-02-R`／`03`／`04`）作为本需求 Wave 1 的前置绿灯。

---

## 2. 核心架构与行为合同（D1–D6）

| 编号 | 裁决 | 说明与边界 |
|---|---|---|
| **D1 共享字段暴露草稿服务与 B1 引用门禁** | 沉淀单一后端服务 `field-exposure-service.ts` 供 WebUI REST API 与控制面 MCP 工具共用：支持按 `(connectionId, sourceName)` 读取全量物理库存列、已激活排除集、草稿排除集、引用依赖摘要与草稿差集；支持单表及跨表批量写入草稿（支持 `mode: "patch" \| "replace"`、`dryRun: true` 预检、可选幂等键）。**严守「草稿不立即生效 → 发布激活后同步切代生效」**；任何欲隐藏被指标、维度、Join、Row Policy 或业务口径引用的列，在 `dryRun` 与发布前校验均触发不可豁免的 B1 引用门禁并返回精确引用清单。 | 禁止写草稿直接绕过发布篡改运行中 `serving-generation.json`；禁止从 Schema Manifest 物理删列。 |
| **D2 受控只读行级样本预览与元数据行数估算** | 新增 `table-profiling-service.ts`，复用 `schema-structure.ts` 已认证数据源的只读直连通道（优先复用已通过 `verified` 的 MySQL、PostgreSQL、SQLite、ClickHouse、DuckDB、SQL Server 适配器），提供 `previewTableRows(connectionId, schema, table, options)`：① **硬行数上限**：默认 `limit = 20`，最大硬上限 `MAX_PREVIEW_ROWS = 100`（超限强制钳制或拒绝）；② **硬预算护栏**：单次查询超时 `PREVIEW_TIMEOUT_MS = 5000`、单单元格字符串截断 `MAX_CELL_BYTES = 512`、单次总载荷上限 `MAX_PREVIEW_PAYLOAD_BYTES = 256 KiB`（截断须返回 `truncated: true`）；③ **元数据行数估算**：优先读取引擎统计元数据（如 `information_schema.tables.table_rows`、`pg_class.reltuples`、ClickHouse `system.parts`、SQLite `sqlite_stat1` 或小表回退受限扫描），**严禁在默认预览路径执行全表 `SELECT COUNT(*)`**，响应显式标注 `rowCount` 与 `rowCountEstimated: boolean`；④ **独立并发舱壁**：控制面探查池与 MCP 数据面执行池物理/配额隔离（默认全局探查并发上限 `PROFILING_MAX_CONCURRENCY = 2`，每连接并发 `= 1`，超载返回 `429 PROFILING_BUSY`）。 | 严禁拼接未校验标识符（统一过 `assertSchemaIdent` 与方言引用转义）；严禁执行任何非 `SELECT` 语句或将探查请求路由至 `:7878` KTX 数据面。 |
| **D3 字段级轻量画像与结构化裁剪建议** | `profileTableColumns(connectionId, schema, table, options)` 基于**受控有界样本集**（默认 `sampleRows = 1000`，硬上限 `MAX_PROFILE_SAMPLE_ROWS = 5000`，超时 `PROFILE_TIMEOUT_MS = 8000`，禁止全表扫描）在只读通道或内存单趟计算每列轻量统计：`nullCount`、`nullRate`、`approxDistinct`、`topValues`（最多 5 个，受单元格字节截断保护）、数值／时间列 `min`/`max` 与采样实际行数 `sampledRows`。输出确定性的**结构化裁剪建议（`pruningCandidates`）**，每条建议含 `{ column, reasonCode, reasonLabel, confidence }`，规则覆盖：① `all_null`（样本 100% 为空）；② `single_constant`（样本非空且 `approxDistinct === 1`）；③ `technical_noise`（命中典型内部冗余列命名模式如 `*_etl_*`、`*_bak`、`is_deleted`/`del_flag`、`row_version` 且未被语义资产引用）。**裁剪建议只做辅助推荐，绝不自动隐藏或自动写草稿**，且与 B1 引用状态联动（已被引用的列标记 `referenced: true` 并禁止建议一键勾选）。 | 画像结果按 `(connectionId, schema, table, sampleRows)` 做短期只读内存缓存（默认 TTL `300s`，支持显式 `refresh: true`），避免反复点击反复打源库。 |
| **D4 冻名令合规的控制面无头 MCP 工具（4 个 `gov_*`）** | 严格遵循冻名令（`REQ-0252`／`REQ-0262`）与职责分授（`REQ-0251`），在 `CANONICAL_CONTROL_PLANE_TOOLS` 与 `CONTROL_PLANE_TOOLS` 新增 4 个领域中性工具（**禁止**新增 `lucy_ops_*` 名称）：① `gov_field_exposure_get`（只读：返回物理库存列、已激活排除集、草稿排除集、B1 引用摘要）；② `gov_field_exposure_set`（写入草稿：支持单表／批量、`patch`/`replace`、`dryRun`、幂等键，激活仍走 `REQ-0176` 或 WebUI 发布工作台）；③ `gov_table_preview`（只读：受限样本行 + 元数据估算行数 + 截断标记）；④ `gov_table_profile`（只读：字段轻量画像 + 结构化裁剪建议）。**严格权限隔离**：4 个工具均为控制面治理工具，仅对持有对应连接治理授权（`REQ-0161`／`REQ-0251` 数据治理职责包与精确 `OpsGrant` 连接范围）的治理／运维身份开放；**普通问数方（Explorer）与系统运维-only 职责包默认不可见且调用一律 fail-closed 拒绝**，防止经探查工具绕过业务行级权限或字段暴露门禁。 | 工具入参校验与鉴权顺序严格对齐 `REQ-0200`（先鉴权后参数校验）；所有调用写入控制面审计日志，**严禁**将样本行明文写入审计日志。 |
| **D5 WebUI 入口与双端同构（不改主导航 IA）** | 不新增一级／二级导航，也不新增页内分页 Tab：① **`/catalog/:conn/:schema/:table`（`TableEditor.tsx`「字段」页签）**：接入真实逐列暴露开关、批量操作（「全选暴露」「应用建议裁剪」「重置未保存修改」）、状态筛选（全部／已暴露／未暴露／建议裁剪）、内联轻量画像列（非空率、基数、样例值、建议标签）与按需「查看样本预览」抽屉／折叠区，以及显式常驻口径提示「**业务暴露裁剪 ≠ 列级安全**」；② **`/connections/enabled-tables`（`TableWhitelist.tsx`）**：在已启用／候选表行增加按需「快速探查」侧栏抽屉，展示元数据估算行数、受限样本行预览与字段暴露快速修剪入口（衔接 `REQ-0140` 方向），保存即写入同一草稿服务并提示前往发布工作台激活。 | 保存草稿按钮遵守页面主动作唯一性规范；WebUI 与 MCP 工具调用同一组后端 Service，禁止前端自带独立裁剪规则。 |
| **D6 面向下游 `REQ-0116`（CoModel／Join 推断）的净表画像输入契约** | `profileTableColumns` 与 `gov_field_exposure_get` 的内部 TypeScript 输出契约稳定暴露 `exposedColumns`（排除已裁剪列后的净表列集合）、`approxDistinct`、`nullRate`、`isUniqueCandidate`（样本无空且 `approxDistinct === sampledRows`）与 `sampleTopValues`，供 `REQ-0116` 自动 Join Graph 推断与基数（`1:1`／`N:1`／`1:N`）评估直接消费，避免重复扫描源库。 | 下游仅消费已暴露列集合，不得将已裁剪的未暴露列重新纳入候选 Join 推荐。 |

---

## 核心流程（伪代码）

```text
// 1. 受控只读探查与轻量画像（table-profiling-service.ts）
async function previewOrProfileTable(actor, connId, schema, table, mode, opts):
  assertControlPlaneGovernanceGrant(actor, connId, mode == "preview" ? "gov_table_preview" : "gov_table_profile")
  assertSchemaIdent(schema); assertSchemaIdent(table)
  lease = profilingBulkhead.tryAcquire(connId)                // 全局 <= 2, 每连接 <= 1
  if !lease.ok: return error(429, "PROFILING_BUSY")
  try:
    rowCountInfo = await readMetadataRowCountEstimate(connId, schema, table) // 禁止默认 COUNT(*)
    if mode == "preview":
      limit = clamp(opts.limit ?? 20, 1, 100)
      raw = await execReadonlySelect(connId, schema, table, limit, timeoutMs = 5000)
      return truncateCellsAndPayload(raw, maxCellBytes = 512, maxTotalBytes = 256 * 1024, rowCountInfo)
    else:
      if !opts.refresh && cache.has(key): return cache.get(key)
      sampleLimit = clamp(opts.sampleRows ?? 1000, 100, 5000)
      rows = await execReadonlySelect(connId, schema, table, sampleLimit, timeoutMs = 8000)
      stats = computeSinglePassColumnStats(rows)              // nullRate, approxDistinct, topValues(<=5), min/max
      refs = await loadActiveSemanticReferences(connId, schema, table)
      candidates = buildPruningCandidates(stats, refs)        // all_null / single_constant / technical_noise (跳过已引用列)
      result = { sampledRows: rows.length, rowCountInfo, columns: stats, pruningCandidates: candidates }
      cache.set(key, result, ttlMs = 300_000)
      return result
  finally:
    lease.release()

// 2. 字段暴露草稿写入与 B1 引用门禁（field-exposure-service.ts）
async function setFieldExposureDraft(actor, connId, sourceName, patchOrReplace, opts):
  assertControlPlaneGovernanceGrant(actor, connId, "gov_field_exposure_set")
  assertP126ExposureRootReady()                               // 校验落点为 <contentRoot>/exposure/<conn>/<source>.yaml
  inventoryCols = await loadInventoryColumns(connId, sourceName)
  nextExcluded = computeNextExcludedSet(currentDraft, inventoryCols, patchOrReplace)
  b1Conflicts = await checkB1SemanticReferences(connId, sourceName, nextExcluded)
  if opts.dryRun:
    return { dryRun: true, nextExcluded, b1Conflicts, canSave: b1Conflicts.length == 0 }
  if b1Conflicts.length > 0:
    return error(409, "FIELD_EXPOSURE_REFERENCED", { conflicts: b1Conflicts })
  await writeExposureDraftAtomic(connId, sourceName, nextExcluded, opts.idempotencyKey)
  auditControlPlaneWrite(actor, "field_exposure_draft_saved", { connId, sourceName, excludedCount: nextExcluded.length })
  return { saved: true, activated: false, requiresPublish: true, nextExcluded }
```

---

## 3. 验收标准（`SC-01`–`SC-10`）

| 编号 | 必做验收 | 验证方式 |
|---|---|---|
| `SC-01` | **Wave 0（`P1-26`）台账落点隔离**：字段暴露台账落盘于 `<contentRoot>/exposure/<conn>/<source>.yaml`，发布激活后 KTX 编译与 reindex 零报错，`UAT-EXPOSURE-02-R`／`03`／`04` 全绿 | Vitest + 隔离 Docker `lean` |
| `SC-02` | **受控只读样本预览**：WebUI 与 `gov_table_preview` 均支持已认证数据源样本预览，强制 `LIMIT <= 100`、单元格 `<= 512B`、总载荷 `<= 256 KiB` 并返回 `truncated` 标记；行数来自引擎元数据估算（`rowCountEstimated`），默认路径零全表 `COUNT(*)` SQL 发出 | Vitest SQL 断言 + 隔离 Docker `lean` |
| `SC-03` | **字段级轻量画像与裁剪建议**：WebUI 与 `gov_table_profile` 在有界样本（`<= 5000` 行）内准确识别全空列（`all_null`）、单值常量列（`single_constant`）与典型冗余列（`technical_noise`），已被语义资产引用的列不进入一键裁剪建议；重复读取命中 300s 缓存 | Vitest + 隔离 Docker `lean` |
| `SC-04` | **草稿与 B1 引用门禁闭环**：保存字段暴露草稿不立即影响线上 MCP 查数；欲隐藏被指标／维度／Join／Row Policy 引用的列时，`dryRun` 与保存均被 B1 门禁拒绝并返回精确引用位置；发布激活后线上 MCP 发现面与查数面同步切代隐藏未暴露列（点名返回 `field_not_exposed`） | Vitest + 隔离 Docker `lean` 纯 MCP 对照 |
| `SC-05` | **探查预算与并发舱壁隔离**：超并发（>2 全局或 >1 单连接）返回 `429 PROFILING_BUSY`；慢查询超过硬超时立即中止并返回中文可执行提示；探查高压期间不阻塞控制面 `/api/livez` 与数据面 MCP 在线问数 | Vitest + 隔离 Docker `lean` |
| `SC-06` | **双端同构与冻名令合规**：4 个控制面 MCP 工具全部使用领域中性 `gov_*` 名称并登记于 `CANONICAL_CONTROL_PLANE_TOOLS`／`CONTROL_PLANE_TOOLS`，通过 `lint:codename-freeze`；`gov_field_exposure_get`/`set` 与 WebUI 读写同一草稿并保持状态一致 | Vitest + `npm run lint:codename-freeze` |
| `SC-07` | **控制面权限强隔离与审计脱敏**：普通问数方（Explorer）与无对应连接治理 `OpsGrant` 的身份调用 4 个 `gov_*` 工具或对应管理 REST API 一律 fail-closed 拒绝（403）；审计日志记录治理操作但不落盘样本行明文数据 | Vitest 越权矩阵单测 + 隔离 Docker `lean` |
| `SC-08` | **WebUI 交互合同闭环**：`/catalog/:conn/:schema/:table`「字段」页签与 `/connections/enabled-tables` 快速探查抽屉通过 `E1`–`E18` 全部状态、主动作与固定口径「业务暴露裁剪 ≠ 列级安全」验证，不改主导航 IA | 真实前台 Chrome `1920×1080` + `lint:design-system` |
| `SC-09` | **未裁剪表零回归**：未配置字段暴露台账的存量表保持全列暴露，既有 MCP 问数与表结构编辑主路径 100% 兼容 | Vitest 回归 + 隔离 Docker `lean` |
| `SC-10` | **下游 `REQ-0116` 净表画像契约**：`profileTableColumns` 与 `gov_field_exposure_get` 输出的 `exposedColumns`、`approxDistinct`、`nullRate`、`isUniqueCandidate` 排除未暴露列，可被下游 Join 推断契约直接消费 | Vitest 契约单测 |

---

## 4. 已裁定开放问题（2026-12-25 委托人拍板关闭）

| 编号 | 议题 | 最终裁定（状态：已关闭） |
|---|---|---|
| `OQ-1` | `P1-26`（`REQ-030-047`）交付方式 | **已采用方案 A**：单独先合 `P1-26`（`REQ-030-047`）最小修复 PR（台账迁至 `<contentRoot>/exposure/` 并过 `UAT-EXPOSURE-02-R/03/04` 复测），随后再合 `REQ-0199` 功能 PR，职责边界清晰、风险最小。 |
| `OQ-2` | 首版 `gov_table_preview`／`gov_table_profile` 支持的数据源引擎范围 | **已采用方案 A**：首版覆盖 0.44 已认证 6 类核心引擎（MySQL、PostgreSQL、SQLite、ClickHouse、DuckDB、SQL Server）；Hive 随 `REQ-0197` 认证完成后续接，未支持引擎显式返回 `501 PROFILING_ENGINE_UNSUPPORTED`。 |
| `OQ-3` | WebUI 探查样本预览区是否提供「复制单元格」或「导出样本 CSV」 | **已采用方案 A**：首版**不提供**样本 CSV 导出，也**不设**单单元格复制按钮，仅提供只读受限预览表格（最多 100 行、单格 ≤ 512B）。 |

---

## 交互合同

- 路由：/catalog/:conn/:schema/:table、/connections/enabled-tables
- 基准页：/connections/enabled-tables
- 一件事：治理方在表详情「字段」页签或启用表工作区快速预览表行数、受限样本行与字段统计画像，据此勾选或按建议批量修剪字段暴露草稿，并在消除 B1 引用冲突后前往发布工作台激活。
- 状态：首访：默认展示物理库存列、当前已暴露／未暴露状态与固定口径提示「业务暴露裁剪 ≠ 列级安全」，按需触发样本预览与轻量画像；空：表无物理列或样本查询返回 0 行数据时展示明确空态说明，不伪装成接口报错；加载：样本预览与字段画像独立异步加载，展示局部加载占位且不阻塞表结构其他页签；错误：源库只读探查超时、并发满载（429）或 B1 引用冲突（409）时在面板内展示中文原因、冲突引用清单或重试路径；0 条：按「未暴露／建议裁剪」筛选命中 0 列时展示 0 条提示并提供清除筛选按钮；成功：样本预览正常呈现元数据估算行数与受限样本，字段画像展示非空率／基数／建议标签，保存草稿成功并提示前往发布激活；部分：当样本触发 100 行／512B／256KiB 截断、估算行数回退或部分列画像超时时，以温和弱提示条披露截断或估算口径，不阻断字段暴露开关操作。
- 主动作：`/catalog/:conn/:schema/:table` 保持既有「保存草稿」为唯一 primary，「查看样本预览」「应用建议裁剪」「生成画像」均为次级按钮；`/connections/enabled-tables` 保持既有主动作唯一性，「快速探查」抽屉内仅「保存裁剪草稿」为唯一 primary；本条不做新增主导航、不做新增页内分页 Tab、不做样本 CSV 导出、不做自动隐藏未确认列。
- 决定信息：元数据估算行数与是否估算标记、样本截断标记、每列非空率／近似基数／样例值、建议裁剪标签与 B1 引用锁定原因、已激活态与草稿态差异及「业务暴露裁剪 ≠ 列级安全」固定口径。
- 术语：已登记（字段暴露、未暴露字段、Schema、发布工作台）；本条新增：数据探查、样本预览、字段画像、建议裁剪
- 台账：无新台账
- 状态维度：已激活暴露状态、未发布草稿修改状态与 B1 引用锁定状态相互独立且可同时清晰区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/catalog/:conn/:schema/:table｜首访｜字段页签｜展示物理库存列、逐列暴露开关、当前激活／草稿状态与「业务暴露裁剪 ≠ 列级安全」常驻提示
- E2｜/catalog/:conn/:schema/:table｜空｜样本预览与字段区｜无物理列或样本表为 0 行时在面板内说明原因，不伪装成加载失败
- E3｜/catalog/:conn/:schema/:table｜加载｜画像与样本预览区｜点击加载画像或样本预览期间展示局部加载态，不阻塞页签切换与表单编辑
- E4｜/catalog/:conn/:schema/:table｜错误｜字段页签与预览区｜探查超时／429 繁忙或保存触发 B1 引用冲突时在面板内展示中文原因、冲突引用清单与重试／修正引导
- E5｜/catalog/:conn/:schema/:table｜0 条｜字段列表｜按「未暴露」或「建议裁剪」筛选命中 0 列时展示 0 条说明并提供清除筛选
- E6｜/catalog/:conn/:schema/:table｜成功｜字段页签与样本预览｜展示估算行数、受限样本行、列画像（非空率／基数／样例）与建议标签，保存草稿成功并提示前往发布激活
- E7｜/catalog/:conn/:schema/:table｜部分｜样本预览与画像区｜命中行数／字节截断或估算行数时展示温和弱提示条，不阻断开关操作
- E8｜/catalog/:conn/:schema/:table｜主动作｜字段页签｜「保存草稿」为唯一 primary，「查看样本预览」「生成画像」「应用建议裁剪」为次级按钮；无样本 CSV 导出按钮
- E9｜/catalog/:conn/:schema/:table｜决定信息｜字段页签与画像区｜同屏呈现元数据估算行数与估算标记、样本截断标记、每列非空率／近似基数／样例值、建议裁剪标签、B1 引用锁定原因、激活态与草稿态差异及「业务暴露裁剪 ≠ 列级安全」口径
- E10｜/connections/enabled-tables｜首访｜启用表列表｜保留既有选表布局，每行提供次级「快速探查」入口，不改变主导航与页面主次
- E11｜/connections/enabled-tables｜空｜快速探查抽屉｜目标表无数据行时明确展示 0 行空态说明，不误报错误
- E12｜/connections/enabled-tables｜加载｜快速探查抽屉｜打开抽屉拉取估算行数与样本预览期间展示局部加载态，主列表仍可浏览
- E13｜/connections/enabled-tables｜错误｜快速探查抽屉｜源库不可达、探查超时或并发受限时展示中文原因与重试按钮
- E14｜/connections/enabled-tables｜0 条｜快速探查抽屉｜在抽屉字段区筛选无匹配列时展示 0 条提示并提供清除筛选
- E15｜/connections/enabled-tables｜成功｜快速探查抽屉｜同屏展示元数据估算行数、受限样本与字段暴露开关，保存草稿后给出前往发布激活提示
- E16｜/connections/enabled-tables｜部分｜快速探查抽屉｜触发 100 行或字节截断时以弱提示披露截断边界，不影响查看与修剪
- E17｜/connections/enabled-tables｜主动作｜启用表工作区与抽屉｜抽屉内「保存裁剪草稿」为唯一 primary，不与主工作区动作组产生双 primary 冲突
- E18｜/connections/enabled-tables｜决定信息｜快速探查抽屉｜同屏呈现元数据估算行数与估算标记、受限样本截断标记、列暴露开关与「业务暴露裁剪 ≠ 列级安全」口径提示

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- `数据探查`（已登记于 §4.2；面向治理方的只读表样本与列统计查看能力；禁止文案：`数据挖掘`、`直连查库`）
- `样本预览`（已登记于 §4.2；受限 `LIMIT N` 的只读样例行展示，无 CSV 导出与复制单元格按钮；禁止文案：`全表预览`、`明细导出`）
- `字段画像`（已登记于 §4.2；基于有界样本的非空率、近似基数、样例值与极值摘要；禁止文案：`全表画像`、`数据质量评分`）
- `建议裁剪`（已登记于 §4.2；基于画像规则给出的候选取消暴露提示，不自动生效；禁止文案：`自动删列`、`列级脱敏`）
- 既有术语沿用：`字段暴露`、`未暴露字段`、`field_not_exposed`、`field_exposure_unavailable`；UI 与帮助文案保留「**业务暴露裁剪 ≠ 列级安全**」固定口径；技术标识、列名、表名与工具名保持 `translate="no"` 与 `className="notranslate"`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 视觉层级与主动作一致：表详情「字段」页签与启用表快速探查抽屉各保持唯一 `primary`，探查／画像／一键应用建议均为次级动作。
- [ ] 状态表达完整：空、加载、错误（含 B1 引用冲突清单）、0 条筛选与部分截断提示均复用既有 `pl-notice` 与语义标签。
- [ ] 不新增一级／二级导航或页内分页 Tab，复用既有 `/catalog/:conn/:schema/:table` 与 `/connections/enabled-tables` 布局框架。
- [ ] 列名、表名、SQL 类型与状态码均加 `notranslate` 与 `translate="no"`。

### Exceptions (If Any)

- 无。

### Follow-up Needed

- S3 实施触及 `TableEditor.tsx` 与 `TableWhitelist.tsx` 后，运行 `npm run lint:design-system` 并在 `1920×1080` 真实前台 Chrome 复核 `E1`–`E18`。

## 修订记录

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| `v1.0` | `2026-12-25` | 委托人批准推进至 S2 终稿确权（设计冻结）：4 条新术语正式登记至术语规范 §4.2，完成交互评审 `Q1–Q6` 全部通过，新建并挂账 UAT 套件 `UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING`，附 [S2 独立终审记录](../reviews/2026-12-25-req0199-s2-independent-review.md)；尚未获 S3 开发授权。 |
| `v0.2-draft` | `2026-12-25` | 关闭 §4 全部开放问题（`OQ-1`–`OQ-3` 委托人全票拍板方案 A）：锁定 `P1-26` 独立先合最小修复 PR、首版覆盖 0.44 已认证 6 类引擎（Hive 随 `REQ-0197` 续接）、WebUI 样本预览区不提供 CSV 导出与复制单元格按钮。 |
| `v0.1-draft` | `2026-12-25` | 初始 Spec 草案落盘：确立 Wave 0 硬前置 `P1-26`（`REQ-030-047`）台账落点隔离门禁，按冻名令将 4 个控制面无头 MCP 工具定名为 `gov_field_exposure_get`/`gov_field_exposure_set`/`gov_table_preview`/`gov_table_profile`，补齐受控只读探查护栏、字段轻量画像、WebUI 交互合同（`E1`–`E18`）及面向下游 `REQ-0116` 的净表画像契约。 |
