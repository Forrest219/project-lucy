# MCP 明细 grain 对齐与过滤值来源引用诚实 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 明细 grain 对齐与过滤值来源引用诚实 Spec |
| 文档类型 | Spec |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-04 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 《Lucy MCP 明细查询与来源歧义问题反馈_20261204》；本机 Docker `compose-lucy-1`／MCP `:57881` 对照复现；源码 `webui/server/proxy/mcp-proxy.ts`（`resolveDetailGrainColumnNames`／`prepareLucyQueryForUpstream`）、`acl.ts`（`collectUnresolvedDottedRefs`）、`source-ambiguity-gate.ts`、`hive/source-closure.ts`（`projectManifestEntry`）；父合同 [REQ-0124](lucy-20261128-true-detail-query-no-groupby-padding-spec.md)、[P1-35／REQ-030-056](lucy-20261116-source-ambiguity-mcp-escape-spec.md)、[P0-3／REQ-030-024](lucy-20261107-source-ambiguity-gate-spec.md) |
| 适用范围 | Lucy MCP Proxy 查数适配与表级歧义门闩；纯 MCP 主路径 |
| 输出位置 | docs/specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收。v1.0 终稿已确权；开发授权已获得（2026-12-04）。v1.1 修订经委托人 2026-12-08 明示支持（SC-G05 合同修订）。四项 CR 修复与 Day-0／B2／[isolate lean UAT](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)已取证；UAT：**NOT PASS**（PASS 15／BLOCKED 2／PARTIAL 3；G05、G08 待 r2 复测）。≠ 功能合同收口；≠ 可上线 |
| 关联需求 | [REQ-0183](../backlog/entries/REQ-0183-mcp-detail-grain-and-filter-ref-honesty.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md) |
| 测试台 | [UAT-SUITE-MCP-DETAIL-FILTER-REF](../qa/uat/suites/mcp-detail-grain-filter-ref/suite.md) |
| 修订记录 | [五项审阅意见与修订映射](../reviews/2026-12-04-req0183-document-revision.md)；[四项 CR 修复记录](../reviews/2026-12-04-req0183-code-remediation.md)；v1.0 合同不变 |

## 闭口层级

- 层级：功能合同
- 本条承诺：① 在同一已生效语义视图中，来源存在可用于逐行适配的治理 grain 或可信主键 grain，且最终展开字段通过 ACL／行权限／字段暴露检查时，有界明细不得仅因缺独立 overlay grain 而失败。披露的非空 grain 若仅来自扫描全列补全、无法证明行标识、不可见或不可用，必须给可区分的诚实拒绝，不能据其非空宣称真明细成功；② 结构化 filter 的 `value`／`values` 不进入实际来源集合或 unresolved 集合，无论取值包含已知、无权或未知表名，合法请求均按原过滤语义成交。
- 本条出口：SC-G01–SC-G10、SC-F01–SC-F10（见 §6）；测试台 `UAT-SUITE-MCP-DETAIL-FILTER-REF`。
- 不在本条出口：为没有可信行标识的表新增物理逐行读取引擎；放宽未知引用／ACL／字段暴露硬线；恢复默认 `technical_projection`；改 P1-35 放行／披露／硬线三档；改 KTX；WebUI；客户现场出包；可上线。
- 上线关系：本条收口不表示可上线

## 1. 问题（已核实）

### 1.1 明细 grain：展示与执行分裂

| 项 | 内容 |
|---|---|
| 现象 | 启用表权限通、计数／带 measures 聚合可成交；`lucy_read_source` 展示 grain；无 measures 有界明细失败：`invalid_arguments:lucy_query:detail_true_rows_unavailable` |
| 根因 | `resolveDetailGrainColumnNames` **只**读 `semantic-layer/<connectionId>/<sourceName>.yaml` 的 overlay `grain`；缺失／空／解析失败一律 `null`。Hive／扫描投影侧 `projectManifestEntry` 仍可用主键或全列补 grain，经编译目录进入 `lucy_read_source`。**展示 grain ≠ 明细检查 grain** |
| 本地对照 | `demo-mysql.superstore_people`／`superstore_returns`：无对应 overlay 文件，read_source 有 grain；明细失败。`superstore_orders` 有 overlay `grain: [row_id]`，明细成功 |
| 定性 | **产品缺陷**（主路径可用性：合法启用表无法取有界行） |

### 1.2 过滤值误当来源引用

| 项 | 内容 |
|---|---|
| 现象 | 钉选审计／文本列后，`filters[].value` 含 `schema.table` 形态字面即 `source_ambiguity_gate`；同请求仅改 value 为不含点号引用的词则放行 |
| 根因 | `collectUnresolvedDottedRefs` 递归遍历 `filters` 等键的**全部字符串**，含结构化 filter 的 `value`；点号匹配且非已知源映射 → `unresolved` → 门闩 `unresolved_source_refs` |
| 本地对照 | `superstore_orders.product_name contains "CEO"` → 放行并执行；同形 value=`SELECT * FROM biz.ceo_report` → 双端（query／explain）`source_ambiguity_gate` |
| 定性 | **产品缺陷**（硬线误伤合法文本搜索；与 P1-35「未知引用硬线」意图不符） |

### 1.3 静态审阅补充（2026-12-04）

本节源码锚点以审阅基线 `lucy-v0.40`／`bfb2582c7af7` 的 dirty 工作树为准；§1.1／§1.2 的本地复现来自起草材料，本轮没有重跑 MCP。文档修订不表示下列运行行为已经修复。

| 事实 | 当前源码依据 | 约束 |
|---|---|---|
| `collectTableRefs` 也递归扫描过滤值，已知来源可进入 `extractTables` 的表集合 | `webui/server/proxy/acl.ts:589–625`、`:2872–2873` | 两个集合必须共用引用位规则，不能只修 unresolved |
| 扫描无主键时以全列补 grain；适配器把 grain 加入 dimensions 并注入 count | `webui/server/hive/source-closure.ts:476–478`；`webui/server/proxy/mcp-proxy.ts:2129–2155` | 元数据 grain 非空不等于唯一行标识；重复行不能被聚合后冒充明细 |
| 字段暴露校验在明细改写前，新增 grain 列尚未经过该次字段检查 | `webui/server/proxy/acl.ts:5604–5609`；`webui/server/proxy/mcp-proxy.ts:8837–8848` | 最终展开字段须复核；这是设计风险，本轮未证实实际泄露 |
| Lucy query／explain 已在 ACL 前恢复 JSON filters | `webui/server/proxy/lucy-query-normalization.ts:30–55`；`webui/server/proxy/mcp-proxy.ts:5470–5482` | 沿用规范化入口，采集层保持幂等，不另扫原始 JSON 文本 |

## 2. 设计决策（Normative）

| ID | 裁定 | 状态 |
|---|---|---|
| **D-G1** | **同代解析**：用完整来源身份（connection／schema／source）及该次已生效语义定义／上游执行代次解析 grain；披露与适配共享该来源解析结果。overlay 优先指同代已发布覆盖，禁止从裸磁盘草稿或错误内容根另读一份。遵循现有 ServingGeneration／发布恢复边界，不新增控制面 RPC 依赖 | 已定稿 |
| **D-G2** | **有依据才回退**：已生效 overlay 有合法非空 grain 时优先；仅在 overlay 缺失、无 grain 键或合法空数组时，回退同代编译 grain。回退结果须保留依据：显式已发布治理声明或 manifest 主键列；只有列集合、扫描全列补全或来历不明均不足以证明行标识。解析失败、类型错误、引用不存在、代次不明不得降级为“缺失”而换另一套 grain | 已定稿 |
| **D-G3** | **诚实失败**：主错误沿用既有 `detail_true_rows_unavailable`／字段暴露／发布恢复错误；在既有错误载荷中加性提供 `detail_reason` 与 MCP 可达 `next_step`，见 §4.2。真无 grain、行标识未证明、未暴露 grain、定义或代次不可用须可区分。兼容开关 `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 仍须披露旧模式，并受字段暴露约束 | 已定稿 |
| **D-G4** | **结果证明真明细**：默认成功保持 `grain_row_projection`，新增 `grainOrigin`（`governed_overlay`／`catalog_governed`／`manifest_pk`）用于对账；模式标签不是成功证明。夹具 oracle 必须校验行数、投影值、重复值保留与 limit。没有可信行标识时不把全列 GROUP BY＋count 当真行，本条保留诚实拒绝，不宣称这类表已恢复逐行可用 | 已定稿 |
| **D-G5** | **展开后字段检查**：对象授权通过后，对适配后的所有 grain／dimensions／技术 count 引用执行同代字段暴露复核，再访问上游；适用于 overlay 与 fallback。不得因技术注入绕过检查，也不得删掉部分 grain 来“凑可见”。拒绝时零上游，响应、SQL 披露与 detailMode 不泄露未暴露列名 | 已定稿 |
| **D-G6** | **合法路径与诊断**：query 与 explain 共用不执行查询的明细规划／字段校验结果；explain 仍只诊断，不取数据。默认可成交的既有合法 overlay／主键明细必须保持成交，显式业务 measures 不经过明细改写。没有安全行标识时的诊断不等于完成原逐行任务 | 已定稿 |
| **D-F1** | **两个来源集合统一**：`extractTables`／`collectTableRefs` 的实际来源与 `collectUnresolvedDottedRefs` 的未知引用必须使用同一语法位置规则。对 `lucy_query`／`lucy_explain_query`／既有 `sl_query` 采集路径，合法结构化 filter 的 `value`／`values` 只作值；已知／无权／未知表名均不增加来源、行策略目标、口径绑定目标或来源披露。`field`、measures／dimensions／segments／joins／order／having 等引用位仍采集；禁止按键名全局跳过 `value` | 已定稿 |
| **D-F2** | **硬线保留**：引用位上的未知 `schema.table`／未知 source、跨连接多来源超限、ACL／行权限／字段暴露／口径绑定失败仍 deny；本条**不**放宽选表容错档位合同（P1-35 D10–D15） | 已定稿 |
| **D-F3** | **形态与兼容**：整个 filters 为 JSON 文本时，先沿用规范化入口恢复对象，再按 D-F1 同时构造两集合；原始文本不再二次扫描。坏 JSON 仍 `invalid_arguments:<tool>:filters_serialized_json_invalid`、零上游。合法 `in.values`、布尔／数字／null 类型及转义保持原过滤语义；普通表达式字符串仍走既有规则，不因本条整段豁免 | 已定稿 |
| **D-F4** | **不扩协议**：内部采集器对既有 where 叶子同用引用位规则；本条不新增公开 where、嵌套 filter 树或 `sl_query` 工具曝光／授权。公开入口仅接受其现行参数合同允许的形态，不支持形态按既有校验拒绝，不能吞掉过滤条件后成功。采集器等价性用单测覆盖；纯 MCP 正例走 query／explain 的公开 filters 形态 | 已定稿 |
| **D-V1** | **验收环境**：本机／隔离 Docker **lean**＋纯 MCP 即可作为功能合同出口；不要求腾讯云或客户 Hive／Doris。规模档可选加严，不得用 lean 绿冒充规模性能 | 已定稿 |
| **D-V2** | **非目标**：kill switch；只改 instructions／客户问法；改 WebUI；碰 KTX 源码（若必须碰 KTX → 另案） | 已定稿 |

## 3. 与既有 Spec 的关系

| 条目 | 关系 |
|---|---|
| REQ-0124 | 修订执行侧 grain 来源，并限定 fallback 的行标识依据；真明细／fail-closed／兼容披露仍有效。全列补全不是主键证明，SC-G07 不得叙事成逐行恢复 |
| P1-35／REQ-030-056 | 结构化过滤值同时移出实际来源与 unresolved；真正引用位、硬线与放行并披露档不变 |
| 字段暴露合同 | 遵循 [D20／D23](lucy-20261107-semantic-source-field-exposure-spec.md)：最终注入列也受同代字段暴露约束；不修改发布／激活合同 |
| P0-3／REQ-030-024 | 未声明修订处仍有效；本条不重开选表歧义强拦／容错定位争论 |
| QDE／ESCAPE 套件 | 历史 PASS 不重开；本条新套件加回归臂，不得用旧 PASS 冒充本条已修 |

## 4. 核心流程（伪代码）

```text
# 所有公开调用先做既有参数规范化／形状校验；失败不访问上游。
args = canonicalizeAndValidateExistingShape(tool, rawArgs)
view = pinCurrentServingDefinitionAndExposure()  # 现有执行代次；不读裸磁盘补齐
refs = collectQueryReferences(tool, args, view.sourceMap)
authorizeObjectsAndExistingHardLines(identity, args, refs, view)

function planDetail(args, view):  # query 与 explain 共用；无数据库副作用
  if args has business measures: return unchangedAnalysis(args)
  source = resolveFullSourceIdentity(args, view)
  resolved = resolvePublishedSource(source, view)  # 同 read_source 定义
  if unavailable/invalid: return honestDenial(definition_or_generation_unavailable)
  if explicit compatibility mode:
    plan = legacyTechnicalProjection(args)  # 不改变既有开关／披露
  else:
    grain = validNonEmptyPublishedOverlayGrain(resolved)
    if overlay malformed/invalid: return honestDenial(definition_invalid)
    if grain absent:
      grain = resolved.compiledGrainWithProvenance
    if grain empty: return honestDenial(no_grain)
    if origin is raw_columns/unknown: return honestDenial(row_identity_unproven)
    plan = expandGrainAndInjectTechnicalCount(args, grain)
  validateAllFinalFieldRefsAgainstExposure(plan, view)  # 被排除列：零上游拒绝
  assertCurrentAuthorizationAndServingView(view)       # 代次切换遵循既有重验／恢复
  return plan

plan = planDetail(args, view)
if tool == lucy_explain_query: return diagnostic(plan)  # 不取数；不得仅回旧 ACL allow
if plan denied: return existingErrorWithDetailReasonAndNextStep(plan)
executeThroughExistingAuthorizedRoute(plan)

function collectQueryReferences(tool, args, sourceMap):
  known = {}; unresolved = {}
  # extractTables 与 canonical-source／unresolved 消费同一份 token 列表。
  tokens = visitExistingRefPositions(args except filters/where)
  for each supported filter/where leaf:
    tokens += visit(leaf.field)
    skip leaf.value/leaf.values  # 只在已识别的结构化取值位；不全局按键名跳过
  for each existing plain-expression string:
    tokens += existingExpressionReferenceRules(string)
  for token in tokens:
    resolveIntoKnownOrUnresolved(token, sourceMap, known, unresolved)
  return {known, unresolved}
```

### 4.1 视图与来源边界

复用现有内容根解析及已确认生效定义／索引视图；实现前须以源码与夹具确认具体读取接口和 grain 来源依据。`SourceMap` 只有身份映射时不能凭空提供 grain；WebUI 编辑态清单、任意 manifest 重建或磁盘新 overlay 不能冒充已生效目录。无法取得同代证明时返回既有恢复／不可用错误，不回读磁盘，不把其记为“真无 grain”。发布失败／回滚／同名跨 schema 均按完整身份隔离。

### 4.2 失败与 MCP 下一步

| `detail_reason` | 结果／下一步（加性沿用既有错误载荷） |
|---|---|
| `no_grain` | `detail_true_rows_unavailable`；可调用同源 `lucy_read_source` 核对定义；治理方需配置并发布有效 grain。v1.1 注：零列来源在 KTX 0.16 合同下无法通过 reindex 发布，该分支仅由单测覆盖；真实 MCP 的 N 臂按可达的 `row_identity_unproven` 验收 |
| `row_identity_unproven` | `detail_true_rows_unavailable`；说明披露 grain 仅为扫描补全或缺少行标识依据。MCP 可读来源、用 explain 查看诊断；如目录有已授权且有治理 grain／主键的等价来源，可显式钉选后重试；否则如实告知需治理方提供可用行标识，原逐行任务尚未完成 |
| `grain_not_exposed` | 既有字段暴露错误；不列被排除字段。用 MCP 可见元数据／explain 诊断，只有已授权且满足完整 grain 的来源可重试；禁止删部分 grain、要求用户打开兼容开关绕过 |
| `definition_invalid`／`definition_or_generation_unavailable` | 沿用定义校验／发布恢复错误；可用 explain 诊断或按现有恢复提示重试，不能自动回退另一份定义 |

`next_step` 只能推荐该身份已获授权的现有工具／可见来源；没有可用替代来源时直说，不构造伪可用改写。显式业务 measures 仅适用于用户原本需要的分析，不能当成逐行任务成功。上述两类 grain 受限情况不是本条新增拒绝的合法主路径：无 overlay 默认原已失败，未暴露列原即不在授权数据合同内。SC-G01／G04 必须同时证明合法主路径成交，不能只完成拒绝臂后收口。

过滤值或已授权数据本身含表名字面时保留原文语义；“不泄露无权来源”指不从权限目录补充其身份／权限信息，不要求删除取值或结果中原有的同名文本。来源集合与披露的断言应检查结构化来源字段，不能用整包字符串包含该表名作为越权判据。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：缺 overlay 即拒；过滤值误添来源。报告面：未触碰 | 问数面：有可信行标识且字段允许时成交；不可信 grain 诚实诊断，不宣称全部表逐行可用。报告面：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-G01／G04／G07–G09、SC-F01–F10；未改报告入口 | —；保留所有既有合法明细／分析路径，见 D-G6 |
| P2 治理方 | 误以为「配置未发布」或「表歧义」 | 语义口径面：grain 来源可对账；权限授权面：过滤值不再增加授权目标，配置入口不变 | ↑ | SC-G03／G08／G10、SC-F07；未新增配置模型 | — |
| P3 运维方 | 运行观察／交付入口现状 | 错误仍沿现有响应与恢复路径，环境仍为 Docker lean；不增部署操作 | ＝ | D-V1、SC-G09；未改 health／version／部署脚本 | — |
| P4 管理层 | 依赖问数结果判断口径可信度；聚合页未触碰 | 口径质量面：不把重复行聚合冒充逐行，改善可解释性；业务结果面：未改概览／审计聚合 | P4·口径质量面 ↑／P4·业务结果面 ＝ | SC-G07；未改审计聚合语义 | — |

## 6. 成功标准

### 6.1 Grain 臂

| ID | 合同 |
|---|---|
| SC-G01 | 无独立 overlay grain、同代编译目录有可信主键／治理 grain 的可见来源，无业务 measures、带 dimensions 与 limit 的 query 实际成功；与夹具 oracle 对账行数／值／上限，披露 `grain_row_projection` 与 grainOrigin。没有错误码、仅标签或 HTTP 200 均不足以通过 |
| SC-G02 | G01／G05／G07／G08 同参 explain 与 query 对明细可用性和失败分类一致；explain 不访问数据上游，不能只以旧 ACL `allowed=true` 代替明细规划结论 |
| SC-G03 | G01／G04 的 read_source 定义 grain 与实际使用 grain 集合相等，来源依据及执行代次证据一致；不得把裸磁盘未发布 overlay 混入对账 |
| SC-G04 | 有 overlay 非空 grain 的对照源（如 demo `superstore_orders`）明细回归仍绿（不破坏 REQ-0124／QDE） |
| SC-G05 | 编译与 overlay **皆无**治理 grain／主键时仍 fail-closed：`detail_true_rows_unavailable` 且 `detail_reason=row_identity_unproven`、零查询上游；禁止静默伪明细。v1.1 修订：`no_grain`（零列来源）在 KTX 0.16 合同下不可达（空列 manifest 无法通过 reindex，见 [isolate 证据](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-06-cursor-dfr-isolate.md)），该分支由单测覆盖；真实 MCP 的 N 臂以可达的诚实拒绝为准，且不得用仅缺 overlay 的 K 夹具冒充 N |
| SC-G06 | 显式业务 measures 分析臂回归成交 |
| SC-G07 | 必造无主键且含完全重复行的来源，编译 grain 仅为全列补全：默认零查询上游拒绝，`detail_reason=row_identity_unproven`，无成功 detailMode；读源／explain 诊断可达。不得返回合并行＋count 后标成功。另有可信主键的同业务重复值夹具必须保留每行成交；两臂均必做 |
| SC-G08 | 单测覆盖 overlay／fallback／兼容模式的最终字段复核。真实 MCP 用可达的受限 grain 夹具断言拒绝、零查询上游，响应／detailMode 不泄露未暴露列名；若某非法 overlay 组合已被发布门禁阻止，保存发布拒绝证据并分列该查询状态不可达，不能声称实际执行过该查询，也不能因此省略最终字段复核单测或可达 MCP 负控。恢复安全完整 grain 并发布后合法明细必须成交 |
| SC-G09 | 发布／激活失败、回滚、同名跨 schema 及代次切换对照：不混用草稿／其他来源 grain，不可用与真无 grain 可区分，恢复后同一合法请求成交。next_step 只推荐已授权工具／可见来源；无替代时诚实说明未完成逐行任务 |
| SC-G10 | 覆盖 overlay 缺失、无 grain 键、空数组的合法回退，以及坏 YAML／错误类型／未知列的定义拒绝；非空有效 overlay 优先，不能被编译回退覆盖。内容根按实际配置解析，不能只测 sibling 布局 |

### 6.2 Filter 引用臂

| ID | 合同 |
|---|---|
| SC-F01 | 唯一可见来源＋contains `CEO` 实际执行成功，结果与夹具过滤 oracle 相等；另造无匹配词确认成功空集。不能用别的错误替换 source_ambiguity_gate 冒充通过 |
| SC-F02 | F01 同形仅改 value=`SELECT * FROM biz.ceo_report`，实际执行并命中预置文本行；不进 unresolved，不扩大请求／披露来源集合，返回值与 oracle 相等 |
| SC-F03 | explain 对 F01／F02／F07–F09 合法同参给放行诊断、零数据执行；query 成交。其他拒绝不算过滤修复通过，夹具前置失败记 BLOCKED |
| SC-F04 | 把未知源放在真正的 field／dimensions／order 引用位，得到相应未知引用／字段拒绝，零查询上游；移回 value 后合法请求成交 |
| SC-F05 | 单测锁定实际来源与 unresolved 两集合：合法 value／values 字面均不增加任一集合；field 和其他引用位不丢失。不得只断言 collectUnresolvedDottedRefs 的局部输出 |
| SC-F06 | 本次候选上重跑跨连接／来源数＞4／ACL／行权限／字段暴露／口径绑定硬线与合法对照，不改变 P1-35 三档；既有 ESCAPE／SAG 跑次只作参考，不能单独代替本次结果 |
| SC-F07 | 过滤值分别包含同连接另一已知可见来源、已知但无权来源的名字；两臂都只查询钉选源，实际成交且结果正确。ACL／forced_filters／口径绑定／sourceSelection 不因取值增加目标，拒绝及披露不泄露无权源 |
| SC-F08 | 合法 filters 数组与整段 JSON 文本两形态 query／explain 等价；覆盖点号 value 与 values。坏 JSON 保持规范错误并零上游，不扫描原文本凑来源，不丢 filter 后成功 |
| SC-F09 | `in.values` 含已知／未知表名字面时按字面集合过滤；contains 取值含引号／SQL 样文本按原语义处理；布尔 false／数字／null 单测锁定类型。均不得变成来源引用或表达式执行 |
| SC-F10 | 内部 lucy_query／lucy_explain_query／sl_query、filters／where 采集规则单测等价；公开入口不新增工具或 where／树形支持，不支持形态仍规范拒绝、零上游。measures／joins 等引用位即使嵌套键名叫 value 也不得跳过真实引用 |

## 7. 导航 IA

不增删一级／二级／页内分页 Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅改 MCP Proxy 查数适配与歧义门闩；本条非 WebUI，默认不做浏览器 UAT。
- 不改变：WebUI 页面、导航、组件、按钮、表单及现有 WebUI 错误提示。

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- **披露 grain（Disclosed Grain）**：经编译语义目录向调用方展示的来源 `grain`（含扫描投影补全），以 `lucy_read_source` 所见为准。
- **overlay grain**：独立文件 `semantic-layer/<connectionId>/<sourceName>.yaml` 中声明的 `grain`。
- **过滤值（Filter Value）**：结构化 filter 的 `value`／`values` 叶子，表示检索／比较字面，**不是**来源引用位。
- **grain 来源依据（grainOrigin）**：本次明细规划使用的已生效治理声明或 manifest 主键来源；扫描全列补全不是可信行标识。
- **明细失败原因（detail_reason）**：既有失败载荷的加性诊断分类，见 §4.2；不得混写成表未启用／无权限。

Forbidden:

- 把「无 overlay 文件」写成「表未启用」或「无权限」。
- 把过滤值里的表名字面写成「用户请求了多来源」。
- 把本条出口写成关闭 `source_ambiguity_gate` 或取消真明细 fail-closed。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-04 | 委托人明示终稿确权并授予开发授权；D-\* 定稿；进入实施。UAT 仍 NOT RUN |
| v1.1 | 2026-12-08 | 委托人明示支持修订合同：SC-G05 真实 MCP N 臂改判 `row_identity_unproven`（KTX 0.16 下零列来源不可发布，`no_grain` 分支由单测覆盖）；D-G2／D-G3 的可区分诚实拒绝不变，REQ-0124 fail-closed 不变。仅文档修订 |
| v0.2-draft | 2026-12-04 | 委托人批准修订：统一两来源集合；限定可信 grain 与残余拒绝；补展开后字段复核、20 条 SC／必做反例及 suite-faces。仅文档修订，未终稿确权／未开发授权 |
| v0.1-draft | 2026-12-04 | 初稿供评审；本地复现已定性为产品缺陷；未开发授权 |
