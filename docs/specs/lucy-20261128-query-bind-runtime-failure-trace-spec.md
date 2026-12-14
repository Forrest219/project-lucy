# 问询期 query-bind 失败可追溯与 Schema 漂移告警加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询期 query-bind 失败可追溯与 Schema 漂移告警加固（MCP／审计同码关联）Spec |
| 文档类型 / 版本 | Spec（功能合同草案）／**v0.4-draft** |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 日期 / 目标版本 | 2026-11-28（v0.3-draft 修订 2026-12-06）／拟挂 `v0.40.0` **同列车非核心跟踪**（不进 0.40 核心五道闸分母；锁仓未完自动滑入 `0.45`） |
| 功能编号 / 优先级 | **REQ-0128**／**P1（同车非核心）**。承接 [REQ-0126](lucy-20261128-semantic-query-bind-guard-spec.md) 发布期护栏与 [REQ-0167](lucy-20261202-continuous-discovery-webui-switch-spec.md) 持续感知之后的**漂移告警与问询期定位**缺口 |
| 台账号 | 无。挂常青需求池 `REQ-0128` |
| 阶段 | S1 |
| 状态 | S1｜**v0.4-draft**。2026-12-06 对抗审阅返修：闭合发布后线上漂移归因条件、衔接 `/table-structure-diff` 列改名深检、剥离未冻结 `query_fingerprint` 物理列盲写、补齐配对 Plan 与规范 4 画像表；终稿未确权；未获开发授权；测试台 `not_registered`（升 S2 前登记）；**准入硬门禁**：0.40 波次 1 四条底座测试台全绿前不发开发授权；**≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 授权边界 | 本文件**不授权改代码**。须满足：① 0.40 波次 1 核心底座（`REQ-0171/0161/0172/0173`）测试台脱离 `FAIL/BLOCKED` 全绿；② 完成终稿确权（S2）与测试台登记；③ 委托人另发开发授权（S3）。不修改 `@kaelio/ktx` 上游源码；不改变导航 IA |
| 需求来源 | 委托人 2026-11-28 指示（REQ-0126 收口后补齐问询期同码追溯）；2026-12-06 对标《AtScale for AI: Technical Overview》v274（p. 14 CoModel 表/列改名与删除漂移标记）及对抗审阅拍板修订 |
| 实施主体 | Lucy：MCP Proxy 失败归因与回显（`webui/server/proxy/mcp-proxy.ts`）、持续感知与列级深检差异 → 受影响语义资产纯内存只读映射（`webui/server/admin/live-discovery.ts` / `semantic-query-bind.ts`）、审计落盘增强（`semantic_publish` `newSummary` 与 `access_log` 元数据）。不改 KTX 源码；**不改 WebUI 页面与导航 IA** |
| 配对计划 | [lucy-20261128-query-bind-runtime-failure-trace-plan.md](../plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md)（v0.4-draft） |
| 测试台 | `not_registered`（升 S2 前登记套件并挂 `e2e-ledger.md`） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.3-draft | 2026-12-06 吸收多视角对抗审阅返修：① **修复 D1 致命逻辑矛盾（F128-01）**——只要上游报错明确指向当前已激活 Manifest / Overlay 声明的 `physicalTable` 或非派生列缺失（与 `sourceMeta` 吻合）即发射 `QUERY_BIND_*`；`riskDigest` 改为可选关联（命中最近发布已确认 `latestReleaseRisks` 时附带，未命中为 `null`），确保**发布后线上突发表删除或列改名/删除**同样精准归因；② **修复 D4 列改名盲区（F128-02）**——诚实区分后台轮询 `table-diff`（表消失＋列数变化粗粒度疑似影响）与按需列级深检 `/table-structure-diff`（精确检出列改名／删一加一引发的 `QUERY_BIND_COLUMN_MISSING`），二者均纯内存只读派生；③ **剥离未冻结预留物理列（F128-03）**——删除原 D5 与原 `SC-07` 中仅在失败分支盲写 `query_fingerprint` 的设计，复用 `audit.ts` 既有 `policyVersion` / `appliedVersion`，将模板指纹规范留归 `0.45 P1-1`；④ 补齐配对 Plan、`Design System Compliance`、`交互合同豁免`、波次 1 转绿准入门禁及符合 `user-personas.md` 的 4 画像 8 子面表。 |
| v0.2-draft | 2026-12-06 增量细化 D1–D6 与初版验收矩阵。 |
| v0.1-draft | 2026-11-28 初稿：入池＋方向登记。 |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v0.4-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S1，原底座准入、终稿／开发授权、测试台待登记与 SC-01–SC-07 保留。本次只设计责任归属与下一步，不主张线上漂移归因已实现。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-02／CIO-04 | 归因可信，不把权限拒绝说成数据缺失。 | SC-08／SC-09 |
| 系统运维 | STORY-01／STORY-06／SYS-04 | 技术故障与口径修复分清，不需获全库排障。 | SC-08／SC-09 |
| 数据部门 Ops | STORY-03／OPS-02／OPS-03 | 据来源、激活版本及风险定位，不重建全库。 | SC-08／SC-10 |
| Explorer | STORY-07／EXP-03／EXP-04 | 失败不冒充零，兄弟来源可答，修复后原问题继续。 | SC-09／SC-10 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | 原合同有物理错误／已激活 sourceMeta 交叉归因和审计同码关联；收到 QUERY_BIND_* 后仍可能不知应重试、申请权限或交数据负责人修复。 | 证据吻合才归因表／列／引用缺失，附请求与版本依据，说明治理／运维接手部分；权限、预算、超时和合法零行保持原语义及下一步。恢复后原身份原问题可成交，未受影响来源不连坐。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | 归因是 query／诊断信封横切能力，不新增强制“查漂移”步骤。新旧名保留原调用、规范能力、request_id 和版本关联，别名不改错误类别、不对无权身份扩泄内部对象。 |

### 独立 SC 差集（SC-08–SC-10，仅设计、未执行）

顺延本 Spec 未占用编号；原编号、波次、出口和历史判定不变。本增量是拟新增出口，须终稿确权及另行开发／测试授权后实施；本次不改测试台、不用旧通过代填新差集。

| 编号 | 拟新增验收承诺 | 证据设计 |
|---|---|---|
| SC-08 | 明确上游物理缺失且与已激活 sourceMeta 双重吻合才挂 QUERY_BIND_*；回显／受控审计用 request_id、实际激活版本、可选 riskDigest 关联，并给当前身份可达下一步与责任方。 | 证据／关联／责任矩阵 |
| SC-09 | ACL／行权／字段拒绝、预算耗尽、连接或 SQL 超时、探针不可达、合法零行各保原类别，不发 QUERY_BIND_*；下一步不靠猜表或改问法，不泄当前身份无权来源。 | 非漂移负例及原语义 |
| SC-10 | 一表漂移时未受影响来源同身份仍回正确结果；原合法治理入口修复并激活后原身份原问题成交。只读投影／诊断不写 YAML、不禁兄弟表、不放权限。 | 局部故障／修复／成交 |

### 增量流程（设计伪代码）

```text
接原终态 → 保留权限／预算／连接／零行等已知类别 → 明确物理缺失且吻合已激活 sourceMeta 才挂 QUERY_BIND_* → 关联请求／版本／可选摘要，给责任与下一步 → 不匹配诚实留原错误；不写配置、不连坐来源。
```

### 计划／验收设计与最低充分夹具

- 配对 [Plan](../plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md) 承接差集；先冻结错误类别、证据、责任和 next_step 对应表，核对已激活版本与历史不重解释；未来获授权后改最窄归因／响应，局部 Day-0 正反样本，再按原合同验修复后原身份成交。
- 最低充分档与复用：lean；复用 Docker named volume，少量受影响表、兄弟好表、受限身份及列改名／删一加一。权限／预算／连接／零行沿原接口或单测夹具分列。无规模前置、不重灌、不强制浏览器；未来纯 MCP 成交与原接口回执并证。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。
- 本轮只做文档形态与差集映射校验。既有术语、交互合同／豁免、设计系统和画像小节继续适用，新增公开字段／文案在实现前复核。

文档修订记录：2026-12-12，v0.3-draft → v0.4-draft，新增 v0.45.0 P1-B 设计与独立 SC 差集；阶段、旧授权及证据边界保留。


## 闭口层级

- 层级：功能合同
- 本条承诺：当底层表/列变更被持续感知（`table-diff` 粗粒度表消失/列数变化）或按需列级深检（`table-structure-diff` 精确列改名/列删除）发现时，治理侧 API 可纯内存只读返回受影响已激活 Overlay 与口径绑定的结构漂移影响摘要（不自动改写语义文件）；当语义绑定异常或发布后线上数仓表/列漂移导致 `lucy_query` 问询失败时，Proxy 在失败回显与审计记录中挂载同族定位信息（`QUERY_BIND_TABLE_MISSING` / `QUERY_BIND_COLUMN_MISSING` / `QUERY_BIND_REF_UNKNOWN` + 物理对象 + 可选 `riskDigest`），同时严守诚实边界，绝不把 ACL/预算/探针不可达/0 行结果伪造成 `QUERY_BIND_*`。
- 本条出口：SC-01–SC-07（单测 + 本机接口夹具 + `lint:spec-docs`）。
- 不在本条出口：重做 `REQ-0126` 的 L1/L2 门禁与发布确认链；默认硬拦全部库差；自动修改 Overlay YAML；新增 SQLite 漂移事件表或 `query_fingerprint` 物理列；修改 `@kaelio/ktx` 上游源码；新增或修改 WebUI 页面与导航；上线。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 沿用 `REQ-0126`：`queryBindRisks`、`riskDigest`、`QUERY_BIND_*`、`queryBindAcknowledged`。
- Schema Drift Impact：中文主称「结构漂移影响」。指底层库表消失、列数变化或列改名/删除后，命中已激活 Overlay / 口径绑定的受影响语义资产只读摘要（不等同于自动修复，实施前登记至术语标准主表）。
- 机器可读字段名（`riskDigest`、`QUERY_BIND_*`、`driftImpact`）保持 `translate="no"`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/00-product-terminology-standard.md`

### What This Change Follows

- 本条为纯服务端只读 API JSON 扩展、MCP Proxy 错误 `_meta` 增强与审计字段补齐，不新增或修改任何 WebUI 页面、组件、路由或主导航。

### Exceptions (If Any)

- 无 WebUI 界面改动。

### Follow-up Needed

- `0.45` 阶段在 `P1-3 Canary` 与 `P1-4 CoModel` 中消费 `driftImpact` 以自动入队受影响域回归并生成 Overlay 修复草稿。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像 8 子面逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：MCP `lucy_query` 因底层删表或改列名报错时仅透出上游异构 SQL 错误，Agent 易盲目重试消耗问询预算；**报告面**：未触碰 Live Report 渲染路径 | **问数面**：确属已声明物理表/列缺失导致的失败在 `_meta.lucy.queryBindTrace` 携带精确 `QUERY_BIND_*` 与缺失对象，减少盲试，且未受影响兄弟表正常成交；**报告面**：未触碰 Live Report 渲染路径 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-02`、`SC-03`、`SC-06`；未改报告服务面 | — |
| P2 治理方 | **语义口径面**：持续感知（`live-table-discovery.ts:94-97`）与列级深检仅报物理表/列变化，治理方需手工反查伤及哪些 Overlay 与口径绑定；**权限授权面**：Role/ACL/Row Policy 模型未变 | **语义口径面**：API 直接返回受漂移影响的已激活 Overlay 与口径绑定清单（区分轮询粗粒度与列级深检精确缺失列），且可通过 `riskDigest` 关联发布确认记录；**权限授权面**：未触碰 `webui/server/proxy/acl.ts` 授权规则 | P2·语义口径面 ↑／P2·权限授权面 ＝ | `SC-04`、`SC-05`；未改访问权限配置路径 | — |
| P3 运维方 | **交付运维面**：无部署拓扑、镜像依赖或迁移步骤变化；**运行观察面**：`semantic_publish` 审计 `newSummary` 未系统记录确认的风险码，线上失败与发布风险难以同码关联检索 | **交付运维面**：单机容器与升级步骤不变；**运行观察面**：`semantic_publish` 与 `access_log` 均持久化标准 `QUERY_BIND_*` 与可选 `riskDigest`（复用既有 `policyVersion`），支持同码排障 | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-01`、`SC-05`；未改 `Dockerfile` 与 `deploy/` | — |
| P4 管理层 | **口径质量面**：底层数仓静默改表后难以快速统计受影响的已上线口径范围；**业务结果面**：概览看板页面未触碰 | **口径质量面**：结构漂移对已上线语义源与口径绑定的影响面可量化查询、不靠人工猜；**业务结果面**：未触碰 `webui/src/pages/` 概览看板路径 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-04`、`SC-05`；未改前端页面 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条为纯内存只读漂移投影与失败归因增强，绝不阻断未受影响兄弟表的合法问询（延续 `REQ-0126` 爆炸半径底线） |
| 2 | 拒绝／门禁是否有同部署逃生？ | 是。本条不新增任何问询期硬拦截门禁；漂移仅作只读告警与失败后归因 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。`SC-01`/`SC-02`/`SC-03` 验准确归因与非绑定错误防伪造，`SC-06` 验坏表同 Schema 下兄弟好表合法问询正常成交 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。纯服务端/Proxy 合同与单测/接口夹具即可独立完成功能合同验证 |

## 1. 已核实缺口（相对 `REQ-0126` 与 `REQ-0167`）

| # | 事实 | 源码锚点与影响 |
|---|---|---|
| G1 | `REQ-0126` 已在 validate／publish／WebUI 确认面输出 `QUERY_BIND_*` 与 `riskDigest` | `webui/server/semantic-query-bind.ts:19-26, 262-357`；维护期可检出，但问询期断链 |
| G2 | MCP `lucy_query` 失败路径不发射 `QUERY_BIND_*`，亦无失败↔`sourceMeta`/`riskDigest` 关联 | 问询期遇到发布后删表/改列时 Agent 仍盲目试错消耗预算 |
| G3 | `semantic_publish` 配置审计 `newSummary` 未系统写入已确认风险码列表 | 运维侧难以按 `QUERY_BIND_*` 关联回溯 |
| G4 | `live-table-discovery.ts:94-97` 后台轮询 `TableListDiff` 仅含 `added`/`missing`/`columnCountChanged`（改列名时列数不变会漏检），而 `/table-structure-diff`（`live-discovery.ts:8`）虽支持列级深检但未映射至受影响的 Overlay 与口径绑定 | 物理异动未能直接转化为语义资产影响清单 |

## 2. 设计决策（D1–D5）

| 编号 | 决策 | 状态 |
|---|---|---|
| **D1** | **失败归因覆盖“带病发布”与“发布后线上漂移”双场景（修复 F128-01）**：当 `lucy_query` 上游返回明确的表不存在、列不存在或绑定引用失效错误，且缺失对象与当前数据面**已激活语义快照（`sourceMeta`：Manifest / Overlay 声明的 `physicalTable` 或非派生列）**交叉吻合时，即挂载 `QUERY_BIND_TABLE_MISSING` / `QUERY_BIND_COLUMN_MISSING` / `QUERY_BIND_REF_UNKNOWN`；**不要求**发布期 `latestReleaseRisks` 预先存在该风险（若最近一次发布恰好含匹配的已确认风险，则附带其 `riskDigest`；若属发布后线上突发删表/改列，`riskDigest` 诚实填 `null`） | **修订（v0.3-draft）** |
| **D2** | **诚实边界（禁止误归因）**：权限拒绝（ACL / Row Policy / 字段未暴露）、问询预算耗尽、探针不可达/连接超时、SQL 超时及合法 0 行结果，**严禁**发射 `QUERY_BIND_*` 码 | **草案** |
| **D3** | **同码关联与发布审计补齐（复用既有版本列）**：失败回显（`_meta.lucy.queryBindTrace`）与 `access_log` 元数据携带 `{ code, connectionId, sourceName, physicalObject, riskDigest: string \| null }`，并直接复用 `audit.ts` 既有 `policyVersion` / `appliedVersion`（不在 0.40 新增未冻结的 `query_fingerprint` 物理列）；同时在 `semantic_publish` 的 `newSummary` 中持久化已确认的风险码列表与 `riskDigest` | **修订（v0.3-draft）** |
| **D4** | **双层结构漂移影响纯内存只读映射（修复列改名盲区 F128-02）**：① 在 `GET /api/connections/:connId/table-diff` 响应中按需派生粗粒度 `driftImpact`（基于 `missing` 表输出确定受影响资产，基于 `columnCountChanged` 输出 `suspectedSources` 并明示“列数不变的列改名请走列级深检”）；② 在 `GET /api/connections/:connId/table-structure-diff` 响应中比对实时列集合与已激活 Manifest / Overlay 非派生列，**精确检出列改名或删一加一**导致的 `QUERY_BIND_COLUMN_MISSING` 受影响 Overlay 与口径绑定清单；全程纯内存只读，**禁止**自动改写 YAML、**禁止**连坐熔断未受影响兄弟表 | **修订（v0.3-draft）** |
| **D5** | **不改 KTX、不加新页面、严守波次 1 让路纪律**：全部逻辑落在 Lucy Proxy 与服务端只读投影层，不改 `@kaelio/ktx`，不改 WebUI 页面与导航 IA；波次 1 四条底座测试台全绿前不发开发授权 | **修订（v0.3-draft）** |

## 3. 核心流程（伪代码）

```text
# 1a. 后台轮询级粗粒度漂移映射（GET /api/connections/:connId/table-diff）
function computeCoarseDriftImpact(tableDiff, activatedOverlays, caliberBindings):
  missingTables = Set(tableDiff.missing)
  countChanged  = Set(tableDiff.columnCountChanged.map(x => x.table))
  tableMissingSources = activatedOverlays.filter(o => o.physicalTable in missingTables)
  suspectedColSources = activatedOverlays.filter(o => o.physicalTable in countChanged)
  affectedBindings    = caliberBindings.filter(b => b.source in (tableMissingSources ∪ suspectedColSources))
  return {
    precision: "table_and_column_count",
    tableMissingSources,
    suspectedColumnChangedSources: suspectedColSources,
    affectedBindings
  }  # 纯内存只读；不改磁盘 YAML、不熔断兄弟表

# 1b. 按需列级深检精确漂移映射（GET /api/connections/:connId/table-structure-diff，覆盖列改名！）
function computeDeepColumnDriftImpact(liveColumnsByTable, activatedManifests, activatedOverlays, caliberBindings):
  columnMissingSources = []
  for source in activatedOverlaysAndManifests(activatedManifests, activatedOverlays):
    liveCols = liveColumnsByTable.get(source.physicalTable)
    if liveCols == null: continue
    missingCols = source.requiredPhysicalColumns.filter(col => col not in liveCols)
    if missingCols.length > 0:
      columnMissingSources.push({ source: source.name, code: "QUERY_BIND_COLUMN_MISSING", missingColumns: missingCols })
  affectedBindings = caliberBindings.filter(b => columnMissingSources.some(s => s.source == b.source))
  return { precision: "column_exact", columnMissingSources, affectedBindings }

# 2. 问询期失败同码归因（覆盖带病发布与发布后线上突发漂移）
function onLucyQueryFailure(err, ctx):
  if isNonBindFailure(err):  # ACL / row-policy / field-exposure / budget / timeout / unreachable / 0-row
    return keepUpstreamErrorHonest(err)  # D2 严禁伪造 QUERY_BIND_*

  # 仅要求与当前已激活 sourceMeta（physicalTable / requiredPhysicalColumns）吻合；不强求发布期预先存在风险
  matched = matchUpstreamMissingObjectAgainstActivatedSource(err, ctx.activatedSourceMeta)
  if matched:
    correlatedDigest = findMatchingAcknowledgedRiskDigest(ctx.latestReleaseRisks, matched) ?? null
    trace = {
      code: matched.code,                  # QUERY_BIND_TABLE_MISSING / COLUMN_MISSING / REF_UNKNOWN
      connectionId: ctx.connectionId,
      sourceName: ctx.sourceName,
      physicalObject: matched.objectName,
      riskDigest: correlatedDigest         # 发布期已知风险填 digest；发布后突发线上漂移填 null
    }
    return attachQueryBindTraceAndAudit(err, trace)  # D3 复用既有 policyVersion / appliedVersion
  return keepUpstreamErrorHonest(err)
```

## 4. 验收标准（SC-01–SC-07）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | **双场景表缺失归因**：① 带病确认发布后查缺失表，`_meta.lucy.queryBindTrace` 与审计携带 `QUERY_BIND_TABLE_MISSING`、物理表名及对应 `riskDigest`；② 正常发布后模拟线上删表（`latestReleaseRisks` 为空），查该表同样准确携带 `QUERY_BIND_TABLE_MISSING` 且 `riskDigest: null` | 单测 + 接口夹具 |
| SC-02 | **发布后列改名/删除归因**：正常发布后底层列被删除或改名（列数不变）导致 `lucy_query` 失败时，准确携带 `QUERY_BIND_COLUMN_MISSING` 及缺失字段名 | 单测 + 接口夹具 |
| SC-03 | ACL 拒绝、行策略拒绝、字段未暴露拒绝、预算耗尽、连接超时与 0 行成功结果均**不**发射 `QUERY_BIND_*` 码 | 单测 |
| SC-04 | **双层只读漂移映射**：`table-diff` 准确映射消失表与列数变化疑似表；`table-structure-diff` 在列改名（列数不变）场景下精确检出受影响 Overlay、缺失列名（`QUERY_BIND_COLUMN_MISSING`）与关联口径绑定，且全程零磁盘 YAML 修改 | 单测 + 接口夹具 |
| SC-05 | `semantic_publish` 审计 `newSummary` 持久化已确认风险码列表与 `riskDigest`，可与带同 `riskDigest` 的问询失败审计记录关联检索 | 单测 |
| SC-06 | 爆炸半径底线：某表因发布后漂移触发 `QUERY_BIND_TABLE_MISSING` 或 `COLUMN_MISSING` 时，同 Schema 下未变更的兄弟好表 `lucy_query` 仍正常成交 | 接口夹具 |
| SC-07 | `lint:spec-docs` 对本 Spec 与配对 Plan 退出码 0 | 门禁 |

## 5. 非目标

- 不重做 `REQ-0126` 已收口的 L1/L2 发布确认链。
- 不自动修改 Overlay YAML 或自动禁用受影响表。
- 不在 `0.40` 提前盲写未冻结算法的 `query_fingerprint` 物理列（归 `0.45 P1-1`）。
- 不默认把全部上游 SQL 语法/执行错误重写为 `QUERY_BIND_*`。
- 不修改 `@kaelio/ktx` 上游源码，不新增或修改 WebUI 页面。

## 6. 关联

- 配对计划：[lucy-20261128-query-bind-runtime-failure-trace-plan.md](../plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md)
- 上游护栏：[REQ-0126 语义配置与 MCP 问询绑定护栏 Spec](lucy-20261128-semantic-query-bind-guard-spec.md)（S5.func）
- 持续感知：[REQ-0167 持续感知 WebUI 开关 Spec](lucy-20261202-continuous-discovery-webui-switch-spec.md)（S4）· Spec 190
- 演进路线图：[Lucy AI 准确率飞轮演进路线图（P1 0.45 / P2 0.50+）](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（v0.2）

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本 Spec 仅增强服务端只读 API JSON 字段、MCP Proxy 错误回显 `_meta` 与审计落盘元数据。
- 不改变：WebUI 页面、路由、一级／二级主导航、页内分页 Tab、按钮、抽屉及前端文案。
