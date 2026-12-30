# REQ-0282 字段读取声明、授权分派与单源结果一致性 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.3 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0282 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-044 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 功能合同已收口（SC-01～09 + SRC-10～12 全真 UAT PASS） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 |
| 架构对齐 | MCP §1.6 · MCP §4.3 · AUTH-02 · AUTH-04 · AR-02 · AR-05 |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0282-lucy-read-source-qualified-name-alias-resolution.md) · [Plan](../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md) · [S5 收口记录](../reviews/2026-12-30-req0282-v0451-s5-closure.md) |
| 验收 | [套件](../qa/uat/suites/req0282-read-source-alias-resolution/suite.md) · [用例](../qa/uat/suites/req0282-read-source-alias-resolution/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/req0282-read-source-alias-resolution/fixtures.md#upgrade-0451) · [2026-12-30 S5 跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-30-req0282-v0451-s5/report.md) · v1.3 · SC-01～09 + SRC-10～12 · PASS |
| 历史判定 | v1.2 · v0.43.0 · S5，SC-01～09 原跑次 PASS，仅限历史候选 |
| 原版撰写人 | Antigravity Agent |
| 原版材料 | 见主干原版合同及其历史修订。 |
| 输出位置 | `docs/specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md` |
| 关联姊妹条目 | [REQ-0278](../backlog/entries/REQ-0278-row-policy-scoped-metadata-main-path.md)（原版同列车 `v0.43.0` 行权限受限源元数据主路径） |

## 产品取舍

任务：严格客户端只依据当前 tools/list 即可读到被授权的单个来源定义，无需猜测参数或额外申请权限。

取舍：沿用 0252 单一注册表和 0278 可见性投影，修正同名工具冲突。只处理单源和既有新鲜度分派，不引入批量读取或重开目录分页。

可验证结果：同身份交换上游顺序后声明不变，真实合法调用符合声明且不可读字段零泄露。若新会话已一致而旧会话独有异常，应核对客户端缓存再决定修复点。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-044

单源工具与实体工具共用规范名，必须让授权后的声明、实际分派和参数校验一致。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。SC-01～09 与 SRC-10～12 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

- **SC-10 声明与执行同源**。先按会话及实际授权过滤，再按可执行能力生成唯一 data_schema_get。单源读取合同要求 connectionId、sourceName，保留原可选 schema、nameKind 与旧别名入口。不得继承 entity_details 的 entities 必填或 results 输出。返回同一授权定义，若声明 outputSchema 则逐项验证实际结构；不声明不支持的输出。工具枚举顺序不参与裁决。
- **SC-11 能力组合**。仅读源时不暴露新鲜度选项。仅新鲜度时必须声明并要求 view=freshness_only，使用该处理器真实参数。两者都有时默认读源、显式 view 走新鲜度，按分支校验输入和返回。只有上游 entity_details 或无可执行处理器时不得虚构规范读源能力，保留已授权 legacy 原能力。非法 view、混用冲突参数和仅 entities 不能作为读源凭据。
- **SC-12 隔离**。每次调用重新校验实际处理器、来源、字段和行策略，列表不可作授权凭据。切换与撤权后清除旧授权投影，未授权、未知与不可见保持既有公开拒绝口径。非法请求零下游，审计只记受控原因。纯 MCP 可通过目录查得可见名称后用原身份重读。

### 增量判定流程

```text
visible = filterByCurrentGrants(session, registeredHandlers)
schema = projectByExecutableBranch(visible.reader, visible.freshness)
validateChosenBranch(args, schema)
return authorizeResolveAndProjectOnce(originalArgs, currentGeneration)
```

**验收映射**　SC-10～12 依次对应 [SRC-10～12](../qa/uat/suites/req0282-read-source-alias-resolution/cases.md#upgrade-0451)。mip linked。按实际改动核验。局部对照按相同问题、角色与快照交替各 10 轮。本版涉及共享授权或执行路径，另须关联专项实测。

## 闭口层级

- 层级：功能合同
- 本条承诺：在维持现有公开 MCP `lucy_read_source` 必填参数合同（`connectionId` 与 `sourceName` 均必填，新增向后兼容的可选钉选字段 `nameKind?: "source" | "table"`）与现行架构身份模型（连接内语义源唯一身份 `(connectionId, sourceName)`、表级 ACL 能力与行策略粒度 `(connectionId, physicalTable)`、同连接重复 `sourceName` 沿用全局 `source_map_compile_failed` 编译阻断并脱敏公开提示）的前提下，当合法调用方（含纯 MCP 客户端）在指定 `connectionId`（及可选 `schema`、`nameKind`）下传入物理表名（含两段 `schema.table` 与 SQL Server 三段 `database.schema.table`）、标准语义名或 `connectionId.sourceName` 时，Proxy 在普通入口与语义恢复重验入口先完成不依赖来源名的身份与工具准入，再基于**经构建期前后一致性围栏证明的五组件同代不可变快照束（`CoherentReadSourceBundle`：解析目录、ACL `SourceMap`、本地权威语义 YAML、字段暴露快照、`ktx.yaml` 生效 `queryGuard` 配置，完整无吞错）**进行候选收集，并在裁决唯一/歧义/拒绝前对**每个候选基于真实 ACL 编译快照执行完整目标鉴权**（未通过完整目标鉴权的候选一律视为隐藏候选直接丢弃，不得影响公开结果）；唯一已授权规范目标以净化后的白名单执行参数（零冗余别名键、零 `nameKind` 透传）贯穿 KTX `sl_read_source`、Hive 分流与同代下行安全投影（零跨代重读）；多已授权候选返回仅含已授权候选且为每个候选给出 **`{ connectionId, sourceName, nameKind: "source" }` 必达唯一逃生参数**的 `ambiguous_source`；隐藏存在无权与完全不存在返回**完全不可区分**的 `source_not_found`（零存在性侧信道）；任一依赖快照部分读取失败、构建期混读、代次不一致、全局 `SourceMap` 编译失败、权限快照不可用或非法参数/别名键冲突均 fail-closed。**本条功能合同收口不表示可上线。**
- 本条出口：新增 SC-10～12 及 SRC-10～12，与以下基线同验。SC-01 至 SC-08 定向单测与代理集成测试 ＋ 既有回归全绿 ＋ 本机隔离 Docker（`lean` 档＋多连接/多 Schema/Hive/KTX/`scoped` 专属夹具）纯 MCP 端到端对照 PASS ＋ **受影响场景 MIP 验收 PASS**（开工前与合入前按实际 `git diff` 独立复核）＋ **SC-09（与 `REQ-0278` 联合安全回归）PASS**。若本条先于 `REQ-0278` 合入 `main`，在 `REQ-0278` 合入并由后合入方实跑通过 SC-09 前，本条仅可登记为 **`S4.1`（等待 SC-09 联合验收）**，不得宣称 9 项全通过、不得收口 `S5`，且 SC-09 阻断 `v0.43.0` 发布。（该条件式已随 2026-12-18 SC-09 联合跑次 PASS 失效，不得当作现值；见 `S5` 收口与 [联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)）
- 不在本条出口：扩展 `lucy_read_source` 公开 MCP 合同以允许省略 `connectionId`、重构现行 ACL 模型使同物理表下多个语义源拥有彼此独立的物理表行策略/能力、放宽 `acl.ts:526` 对同连接重复 `sourceName` 的全局 `SourceMap` 编译阻断、修改全局 `normalizeSourceRef` 规则以剥离方括号 `[]`、修改 KTX 上游 `sl_read_source` 源码、变更 `lucy_query` 字段消歧逻辑、变更 WebUI 页面或导航 IA、客户现场交付出包。

### 夹具档与 MIP 分级声明

- **夹具档与复用策略**（`docs/qa/uat/scale-baseline.md` §0）：本条验收最低充分档为 **`lean`** 配合小批量专属合成夹具（显式覆盖多连接、多 Schema、overlay-only、极端组合撞名、KTX、Hive、SQL Server 三段名及 `row_access: scoped` 权限；不假定默认 demo 夹具本身已足够），不依赖万表压测卷 `target-10k`；开发与 UAT 会话结束必须 `docker compose down`（保留 named volume，确认弃用实验卷才 `down -v`）。
- **MIP 分级判定**（`docs/governance/DEVELOPMENT.md`「MIP 分级验收」）：本次修改触及 `lucy_read_source` 路径的权限裁决顺序、五组件同代不可变快照束绑定、候选级真实 ACL 授权校验与共享目录索引构建，按治理规则归类为**核心链路调整——必须执行受影响场景的 MIP 验收**，并在**开工前与合入前按实际 `git diff` 独立复核**（若波及 `lucy_query` 热路径、共享缓存失效或跨请求放大则升级全量受影响场景集）；同时保留局部对照记录（真实 MCP 耗时、成功/失败/拒绝/恢复及等价合法请求对照）。

---

## 2. 问题背景与一线实证（第一性原理触发）

2026-12-17 客户线上 `v0.42.0`（提交 `516be9f889ce30037a01b4900d47515c6228abe1`，KTX `0.16.0`）实测与当前 `main`（`751884c5`）源码核实表明：

1. **主路径按物理表名读结构直接失败**：账号生效权限同时包含 `sourceName: "idm_mk_channel_new_user_consumption_i_d"` 与 `table: "idm.idm_mk_channel_new_user_consumption_i_d"`，且 `semantic-layer/hive-jd/_schema/idm.yaml` 已发布映射。`lucy_query` 可查，但 `lucy_read_source` 传物理表名时，ACL 放行而上游 `sl_read_source` 返回 `Semantic-layer source "idm.idm_mk_channel_new_user_consumption_i_d" was not found.`（线上审计 `330366`、`332021`）；改传语义名成功（`332020`、`332333`、`332344`）。
2. **全链路源码缺陷清单（均需在本条一次性闭合）**：
   - **短路跳过解析**：`source-ambiguity.ts:213-231` 的 `buildVisibleSourceGrant` 将 `source.sourceName`、`source.table`、`${source.connectionId}.${source.sourceName}` 和 `*` 全部写入 `grant.names`；`query-guardrails.ts:368-371, 415-433` 的 `applyLucyCallGuard` 用 `isReadableName(requested, grant.names)` 提前原样放行，导致显式物理表授权、通配 `*` 与 `conn.source` 全部跳过别名转换。
   - **单值索引与侧信道**：`source-ambiguity.ts:296, 322-325, 426-453` 的 `aliasByPhysical` 仅按 `physicalTable` 存首条 `SourceAlias` 且不接收 `connectionId`/`schema`；`sourceVisibleInGrant` 在 `grant.all` 时直接返回 `true`；无权与不存在返回不同文案，存在存在性侧信道。
   - **目录遗漏、吞错与跨代混读敞口**：`query-guardrails.ts:129-207` 在无 `columns`/`measures` 时跳过 `sources.push`；`loadAmbiguityCatalogFromDir` 与 `acl.ts:532` 均静默跳过单文件读取错误；解析目录、ACL `SourceMap`、下行投影读取的本地 YAML、字段暴露快照与 `ktx.yaml` `queryGuard`（`query-guard.ts:180, 225`）独立读取，存在构建期与投影期跨代混读敞口。
   - **前置原参 ACL 误拒与 Hive 绕过**：`mcp-proxy.ts:8859, 7623` 在解析前对原始参数执行完整表级 `aclCheck`，可能误拒合法 `conn.source`；`mcp-proxy.ts:11410` 在 `visibleGrant === null` 时跳过解析；`mcp-proxy.ts:4815` 在 Hive 分流时传入 `input.argsBeforeRewrite ?? args`，直接绕过守卫规范化参数；`mcp-proxy.ts:2300-2307` 未校验多别名键冲突且未剥离冗余别名键。
   - **编译错误源名回显风险**：`acl.ts:526, 2787, 5898` 在 `source_map_compile_failed:duplicate_source_name:<conn>:<source>` 时将内部冲突连接与源名拼入原因串，若直接透传可能向未授权调用方暴露其他连接/源名。

---

## 3. 功能契约设计

### 3.1 契约 1：公开 MCP 参数合同、可选 `nameKind` 钉选与执行参数白名单净化

1. **公开 MCP 合同（必填不变＋新增向后兼容可选 `nameKind`）**：
   - `lucyReadSourceTool().inputSchema`（`mcp-proxy.ts:1851-1865`）与前置必填校验（`mcp-proxy.ts:3188-3200`）维持 `connectionId` 与 `sourceName` 必填不变（缺失继续返回 `invalid_arguments:lucy_read_source:connection_required` / `source_required`）。
   - `inputSchema.properties` 新增可选字段 `nameKind: { type: "string", enum: ["source", "table"] }`：
     - **`nameKind: "source"`**：**仅**在当前 `connectionId` 内执行类别 1（精确标准语义名匹配），**禁止**匹配物理表别名（类别 2）、**禁止**剥离 `connectionId.` 前缀（类别 3）。因合法目录下连接内 `sourceName` 全局唯一（`acl.ts:524-528`），对任意已授权候选 `t`，调用 `{ connectionId: t.connectionId, sourceName: t.sourceName, nameKind: "source" }` **在任意极端组合撞名下均 100% 数学保证唯一命中 `t`**；
     - **`nameKind: "table"`**：**仅**在当前 `connectionId` 内执行类别 2（完整物理表名匹配），**禁止**匹配标准语义名（类别 1）、**禁止**剥离 `connectionId.` 前缀（类别 3）；
     - **缺省（`nameKind === undefined`）**：同时执行类别 1、类别 2 与类别 3。
2. **严格参数与多别名键校验（`validateAndNormalizeReadSourceInput`，早于解析与 ACL 执行）**：
   - 连接键组：`["connectionId", "connection_id", "connection"]`；
   - 来源键组：`["sourceName", "source_name", "source", "table"]`；
   - 可选键：`["schema"]`、`["nameKind"]`；
   - **冻结规则**：
     - 键未提供（`!Object.hasOwn(record, key)` 或值为 `undefined`）：合法跳过；
     - 连接组、来源组或 `schema` 中，任一已提供键的值若为 `null`、非字符串（数字/布尔/对象/数组）、或 `value.trim() === ""`（**即使同组另一键提供了有效非空字符串**）→ fail-closed 返回 `invalid_arguments:lucy_read_source:invalid_argument_type`；
     - 连接组或来源组内若同时提供 ≥ 2 个非空字符串键，且经 `normalizeSourceRef`（`source-name-registry.ts:14-16`）归一化后不相等 → fail-closed 返回 `invalid_arguments:lucy_read_source:conflicting_connection_aliases` 或 `invalid_arguments:lucy_read_source:conflicting_source_aliases`；
     - `nameKind` 若显式提供但值不是精确 `"source"` 或 `"table"` → fail-closed 返回 `invalid_arguments:lucy_read_source:invalid_name_kind`。
3. **执行参数白名单净化（`buildCanonicalExecArgs`）**：
   - 唯一目标确定后构造的执行参数对象 `canonicalExecArgs`，**严格只允许包含以下白名单键**：
     - `connectionId`: 目录/配置中的规范连接 ID 字符串；
     - `sourceName`: 目录中声明的原始大小写规范语义名字符串；
     - `schema`: 仅当同代快照已证明该来源的 `schema` 时写入规范 `schema` 字符串；
   - **强制剥离** `connection_id`、`connection`、`source_name`、`source`、`table`、**`nameKind`** 及一切其他未知附加键。该单一对象贯穿目标 `aclCheck`、KTX `sl_read_source`、Hive `resolveAndMaybeServeHiveTool` 与下行安全投影。

### 3.2 契约 2：现行 ACL 模型接通与五组件同代不可变快照束（`CoherentReadSourceBundle`）

1. **精确身份与现行 ACL 全局编译不变量接通（诚实对齐 `acl.ts:524-528, 1302, 2784, 5620, 5897`）**：
   - **规范执行与投影身份**：`(connectionId, sourceName)`（连接内 `sourceName` 唯一）。KTX `sl_read_source`、Hive 桥接器及下行安全投影（`trimDiscoveryPayload` / `REQ-0278` `projectScopedReadSourcePayload`）均按此规范语义源身份执行。
   - **表级 ACL 能力与行策略粒度**：对齐现行 `acl.ts:1302, 5620`，表能力（`capability`）与行策略（`row_policy` / `FinalRows`）按 **`(connectionId, physicalTable)`** 裁决。同物理表映射多个不同语义源（如 `source_a`、`source_b` → `idm.t1`）时，两者共享 `(connectionId, idm.t1)` 的表能力与行策略，但各自绑定自身的语义列定义与列暴露投影；传物理名 `idm.t1` 且已授权时返回 `ambiguous_source` 并给出各自的 `nameKind: "source"` 必达逃生参数。
   - **同连接跨 Schema 重复 `sourceName` 的全局编译阻断与公开脱敏（接通 `acl.ts:526, 2784, 5897`）**：
     - **保持现行全局 fail-closed 硬不变量不变**：当目录中存在同一 `(connectionId, normalizedSource)` 跨多个 manifest 重复定义时，`SourceMap` 构建（`acl.ts:526`）继续置全局 `compileError = "duplicate_source_name:<conn>:<source>"`，`effectivePermissions`（`acl.ts:2784`）与 `aclCheck`（`acl.ts:5897`）继续全局阻断表级工具（**不在损坏目录代次上强行做局部映射放行**，因此不存在「损坏目录中重名项与正常候选同台混合裁决」的状态分裂）。
     - **公开响应脱敏硬约束**：当命中 `source_map_compile_failed:*`（含 `duplicate_source_name:<conn>:<source>`）时，公开 MCP 错误响应**严禁回显内部的 `<conn>:<source>` 名称**（防止向未授权角色泄露其他连接或表的存在），统一映射为公开 `semantic_catalog_unavailable`（`feedback.category = "availability"`，通用中文提示「语义目录配置校验未通过或暂不可用，请联系治理方或运维排查」），仅在受控内部审计 `decision_reason` 中保留完整的 `source_map_compile_failed:duplicate_source_name:<conn>:<source>`；**治理补偿路径**为治理方按 `P1-64` 消除连接内重复 `sourceName` 并重新发布。
2. **完整已发布来源采集（`PublishedSourceFact`）与严格 Schema 绑定**：
   - `collectAmbiguityFacts` 收录全部已发布来源（**不再**因 `columns`/`measures` 均为空而跳过）：`_schema/<schema>.yaml` 的每个 `tables` 条目与非 `_` 开头的独立 overlay `.yaml` 均录入；同一 `(normConn, normSourceName)` 若存在唯一 manifest 记录则合并为 `origin: "merged"` 并继承唯一 `schema` 与 `physicalTable`；若存在 ≥ 2 个 manifest schema 则直接置目录快照为编译冲突阻断（与 `acl.ts:526` 完全一致）；若仅存在 overlay 则为 `origin: "overlay"` 且 `schema: undefined`。
   - **严格 Schema 过滤**：调用方显式传 `reqSchema` 时，仅保留已证明 `candidate.schema` 存在且 `normalizeSourceRef(candidate.schema) === normalizeSourceRef(reqSchema)` 的候选；**`schema` 缺失（`overlay-only`）的候选一律排除**，不放行也不进入歧义列表。未传 `reqSchema` 时该连接下全部合法候选均参与收集。
3. **五组件同代不可变快照束（`CoherentReadSourceBundle`）与构建期防混读证明**：
   - **取消两处静默吞错**：`loadAmbiguityCatalogFromDir`（`query-guardrails.ts:184-207`）与 `SourceMap` 构建（`acl.ts:496-535`）禁止在逐文件读取或 YAML 解析失败时静默 `continue` / `catch {}`；任何遍历错误、单文件读取失败、YAML 语法错误、顶层结构非法或 `ktx.yaml` `queryGuard` 读取失败，均置 `integrity: "incomplete"` 并 fail-closed。
   - **五组件全覆盖（补齐 `ktx.yaml` 生效配置）**：每个 `lucy_read_source` 请求在阶段 2 一次性获取不可变快照束 `CoherentReadSourceBundle`，完整封装解析、鉴权与下行投影（含 `REQ-0278` §4.2）所需的**全部 5 项本地状态**：
     1. `catalogIndex`：已发布来源与多候选物理表别名索引；
     2. `sourceMap`：与 `catalogIndex` **由同一批内存 YAML 字节直接衍生**的 `SourceMapState`（保证两者 100% 同源，且 `compileError === undefined`）；
     3. `semanticYamlSnapshot`：由同一批内存 YAML 字节保留的按 `(normConn, normSourceName)` 索引的权威语义定义（供下行 `REQ-0278` C 类 `description`/`label`/`measures`/`segments` 绑定校验零读盘消费）；
     4. `fieldExposureSnapshot`：当前生效的不可变字段暴露快照（供候选鉴权健康性检查与下行 `trimDiscoveryPayload` 零读盘消费）；
     5. `queryGuardSnapshot`：由该请求读取并经 `readQueryGuardDocument`＋`resolveForSource`（`query-guard.ts:180, 225`）解析的 `ktx.yaml` 不可变 `queryGuard` 配置快照（含 `mode`、`requiredFilterColumns` 与 `recommendedWindowHint`，供下行 `_meta.lucy.queryGuard` 注入与 `REQ-0278` C 类 `recommendedWindowHint` 校验零读盘消费）。
   - **构建期防跨代混读获取机制（双路径可证明一致性，无法证明一律 Fail-Closed）**：
     - **受托管发布证明路径（`PublishAuthorityProof` 可用时，对齐 `ambiguity-catalog-share.ts`）**：所有受覆盖语义层与暴露快照字节均经 `readVerifiedCoveredBytes(projectRoot, proof, logicalPath)` 按 `proof` 摘要逐字节核验，并在读取 `ktx.yaml` 前后采集其文件指纹（`mtimeNs + size + sha256`）同时调用 `comparePublishAuthority` / `confirmCurrent()` 确认整个构建窗口内发布代次未切换且 `ktx.yaml` 前后摘要严格相等；
     - **严格当前读取路径（`strict`，无托管证明时，采用「读前-内存同源衍生-读后」双遍指纹围栏）**：
       1. *读前围栏*：采集当前进程内语义写锁/重载代次计数器 `genBefore`（若当前正处于活跃语义发布/写窗内，走既有 `readWait` 有界等待或直接重验）；
       2. *单遍字节摄取与内存同源构建*：一次性读入目标语义目录全部 `.yaml` 原始字节、当前字段暴露快照源字节及 `ktx.yaml` 原始字节并计算逐文件 SHA-256 清单 `manifestPre`（任一读取/解析错误即 fail-closed）；**仅从这批已驻留内存的字节**同步衍生上述全部 5 个组件；
       3. *读后围栏复核*：复查进程内语义写锁/重载代次计数器 `genAfter === genBefore`，并对语义目录文件集合、字段暴露源与 `ktx.yaml` 做轻量元数据/摘要复核 `manifestPost`；若 `genAfter !== genBefore` 或发现任何文件在构建期间发生写入漂移，允许在请求剩余截止预算内最多重试构建 1 次，仍不一致则立即 **fail-closed** 返回 `semantic_catalog_unavailable`（零 KTX/Hive 执行）。
   - **投影期零跨代读盘硬约束**：KTX 与 Hive 下行安全投影**只允许消费本请求已绑定的内存 `CoherentReadSourceBundle`**，严禁在鉴权后再次读盘读取任何 `.yaml`、字段暴露或 `ktx.yaml`。

### 3.3 契约 3：受 `nameKind` 严格约束的候选收集与真实 ACL 编译级候选鉴权

1. **严格对齐 `normalizeSourceRef` 源码规则**：
   - 使用 `webui/server/source-name-registry.ts:14-16` 的 `normalizeSourceRef(value)`（`value.trim().replace(/[`"']/g, "").toLowerCase()`，**不去除方括号 `[]`**）。SQL Server 物理表名支持无方括号或反引号/双引号写法（如 `erp_db.dbo.orders`），带方括号且未在目录原样声明的输入按未命中走统一不可区分拒绝。索引 key 存归一化值，输出保留目录原始大小写规范拼写。
2. **受 `nameKind` 严格约束的候选收集**：
   - 移除 `isReadableName(requested, grant.names)` 短路；对归一化后的 `(normConn, normSchema, normReq)`，在当前 `normConn`（及严格 `normSchema`）下按 `nameKind` 精确收集：
     - **`nameKind === "source"`**：**仅**查类别 1 `bundle.catalogIndex.publishedBySourceName.get(normReq)`（禁止类别 2 与类别 3）；
     - **`nameKind === "table"`**：**仅**查类别 2 `bundle.catalogIndex.aliasesByPhysical.get(normReq)`（禁止类别 1 与类别 3）；
     - **`nameKind === undefined`**：同时查类别 1（`publishedBySourceName.get(normReq)`）、类别 2（`aliasesByPhysical.get(normReq)`，支持两段/三段物理名及 Schema 名恰与另一连接 ID 同名场景）与类别 3（仅当 `normReq.startsWith(`${normConn}.`)` 时，取非空 `rest` 查 `publishedBySourceName.get(rest)` 与 `aliasesByPhysical.get(rest)`）。
   - 按规范身份 `(normConn, normSourceName)` 去重得到候选列表 `candidates`。
3. **基于同快照真实 ACL 编译链路的候选级完整目标鉴权（杜绝隐藏候选影响公开分支）**：
   - 此时 `bundle.sourceMap` 已证明 `integrity === "complete"` 且 `compileError === undefined`，`perm.permissions` 已在同代 `bundle.sourceMap` 上编译成功。
   - 在裁决唯一/歧义/拒绝**之前**，对 `candidates` 中的每一个候选 `c`：
     - 构造白名单参数 `execArgs = buildCanonicalExecArgs(c)`；
     - 使用当前请求**同一 `perm.permissions`、`bundle.sourceMap` 与 `bundle.fieldExposureSnapshot`** 执行真实 `aclCheck` 完整目标鉴权（完整覆盖连接授权、工具能力、`(connectionId, physicalTable)` 表权限、行策略状态与字段暴露快照健康性，**绝不**用 `grant.all` 短路替代）；
     - 仅当 `aclRes.allowed === true` 时保留至 `authorizedTargets`；
     - 未通过完整目标鉴权的候选（包括表/连接/工具无权，或**虽表级可见但因行策略编译/字段暴露快照不可用而未通过完整目标鉴权**的候选）一律作为**隐藏不可见候选直接丢弃**，绝不进入歧义列表，也绝不阻断其他已通过完整鉴权的合法候选。
   - **最终裁决**：
     - **`authorizedTargets.length === 1`**：唯一命中 → 放行该唯一 `chosen.execArgs`；
     - **`authorizedTargets.length > 1`**：返回 `ambiguous_source`，提示中**仅列出 `authorizedTargets` 的已授权候选**，并为**每个候选 `t`** 给出唯一必达逃生调用参数：`{ connectionId: t.connectionId, sourceName: t.sourceName, nameKind: "source" }`；
     - **`authorizedTargets.length === 0`**：进入 §3.5 统一不可区分拒绝（`source_not_found`）。

### 3.4 契约 4：先解析后同代完整鉴权、Hive 执行参数绑定与 `REQ-0278` 协同

1. **调整 `lucy_read_source` 执行顺序（普通入口与语义恢复重验入口一致）**：
   1. **阶段 1（参数校验＋前置轻量工具准入）**：执行 `validateAndNormalizeReadSourceInput(rawArgs)`（§3.1），检查撤权屏障、身份有效与 `lucy_read_source` 工具级授权（未授工具返回 `tool_forbidden`；不在未解析的原始 `sourceName` 上提前做表级拒绝）。
   2. **阶段 2（构建五组件同代不可变快照束＋编译同代权限快照）**：按 §3.2.3 构建并校验 `CoherentReadSourceBundle`（若 `sourceMap.compileError` 非空、任一组件读取失败或构建期前后围栏不一致 → 脱敏返回 `semantic_catalog_unavailable`）；基于该 `bundle.sourceMap` 获取当前 `effectivePermissions`（失败 → 返回 `authorization_snapshot_unavailable`）。
   3. **阶段 3（受 `nameKind` 约束解析＋候选级完整目标鉴权＋撤权屏障复核）**：按 §3.3 裁决出唯一 `chosen` 后，再次复核 `barrier.isCurrent()`（失效抛 `AuthorizationRevokedError`），绑定审计引用与 `bundle` 下行投影上下文。
2. **KTX 与 Hive 全链路同一规范执行参数与同一快照束**：
   - **KTX 出口**（`mcp-proxy.ts:12069-12071`）：`lucyReadSourceUpstreamArgs(chosen.execArgs)` 仅向 `sl_read_source` 发送 `{ connectionId, sourceName, ...(schema ? { schema } : {}) }`；下行投影直接消费 `bundle`。
   - **Hive 分流出口**（`mcp-proxy.ts:4811-4821, 12011`）：**修订 `mcp-proxy.ts:4815`**——当 `input.toolName === "lucy_read_source"` 时，传给 `resolveAndMaybeServeHiveTool` 的 `args` **必须使用 `chosen.execArgs`**（严禁使用 `input.argsBeforeRewrite` 覆盖；`input.argsBeforeRewrite` 仅用于超时诊断指纹与受控内部审计），下行投影同样直接消费 `bundle`。
3. **与 `REQ-0278` 协同与收口门槛**：
   - 当 `row_access: scoped` 身份调用 `lucy_read_source` 时，无论传入标准语义名、物理表名、`conn.source` 或带 `nameKind`，KTX 与 Hive 两出口均基于 `chosen.execArgs` 与 `bundle`（`semanticYamlSnapshot`、`fieldExposureSnapshot`、`queryGuardSnapshot`）执行 `trimDiscoveryPayload` 与 `REQ-0278` 递归白名单安全投影（隐藏列/样本零泄露、零业务行查询）。
   - **收口时点冻结**：若 `REQ-0282` 先于 `REQ-0278` 合入 `main`，在 `REQ-0278` 合入并完成 **SC-09** 联合实测前，`REQ-0282` 仅可标记为 **`S4.1`（SC-01–SC-08 已通过，等待 SC-09 联合验收）**，不得宣称 9 项全通过或收口 `S5`；由后合入方负责在同一候选镜像上实跑 SC-09，SC-09 阻断 `v0.43.0` 发布。（该条件式已随 2026-12-18 SC-09 联合跑次 PASS 失效，不得当作现值；见 `S5` 收口与 [联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)）

### 3.5 契约 5：存在性不可区分拒绝、`REQ-0259` 失败反馈、脱敏与审计边界

1. **零存在性侧信道（统一不可区分拒绝）**：
   - 在目录与快照健康（`bundle` 构建成功且无全局 `compileError`）且已通过身份与工具准入的前提下，以下场景对 MCP 调用方**必须产生逐字段完全一致的公开响应**：
     1. 猜测的物理表名 / 语义名 / `conn.source` 在目录中**存在**但当前角色未通过完整目标鉴权（含跨连接/跨 Schema 未授权、连接未授权、表无权、或目标字段暴露/行策略不可达）；
     2. 猜测的名称在目录中**完全不存在**（含真实空目录）。
   - **冻结公开不可区分响应**：
     - 公开 `reason` / `code`：`source_not_found`
     - 公开中文文案：`"未找到可用的语义来源，或当前角色无权访问。请先调用 lucy_catalog 查看当前角色已授权的来源后重试。"`
     - 严禁区分无权与不存在，严禁泄露任何未授权 `sourceName`、`connectionId` 或 `schema`。
2. **`REQ-0259` `InquiryFeedback` 与公开/内部错误码全集冻结表**：

| 公开 `reason` / `code` | 内部受控审计 `decision_reason`（绝不回传调用方） | `failureDimension` | `feedback.category` | 公开中文文案 / `feedback.userAction` 与恢复约束 |
|---|---|---|---|---|
| `source_not_found` | `source_not_found` / `alias_target_unauthorized` / `target_acl_denied` / `unknown_or_forbidden_connection` | `用法与语义` | `input` | 固定输出上述不可区分中文文案，引导调用 `lucy_catalog`；禁止 `retry_same_request` |
| `ambiguous_source` | `ambiguous_source` | `用法与语义` | `input` | 仅列出通过完整鉴权的候选，并对**每个候选 `t`** 给出唯一必达参数 `{ connectionId: t.connectionId, sourceName: t.sourceName, nameKind: "source" }`；禁止 `retry_same_request` |
| `invalid_arguments` | `invalid_arguments:lucy_read_source:connection_required` / `source_required` / `invalid_argument_type` / `invalid_name_kind` / `conflicting_connection_aliases` / `conflicting_source_aliases` | `参数不合法` | `input` | 说明必填缺失、类型/空白非法、`nameKind` 非法或别名键冲突，引导仅传规范参数；禁止 `retry_same_request` |
| `semantic_catalog_unavailable` | `catalog_partial_load_error` / `bundle_build_fence_mismatch` / `source_map_compile_failed:duplicate_source_name:<conn>:<source>` | `系统可用性` | `availability` | 统一脱敏文案：「语义目录配置校验未通过或快照暂不可用，请稍后重试或联系治理方/运维排查。」**严禁回显内部 `<conn>:<source>` 或文件路径** |
| `authorization_snapshot_unavailable` | `authorization_snapshot_unavailable`（不含内部源名） | `系统可用性` | `availability` | 「当前权限快照暂不可用，请稍后重试或联系运维排查。」 |

   - 普通入口（`mcp-proxy.ts:11516`）、恢复重验入口（`mcp-proxy.ts:7675`）与 Hive 入口统一经同一 `InquiryFeedback` 渲染器输出；恢复重验若保留外层 `code`/`message` 键名，必须满足 `code === reason` 且 `message`、`feedback` 与普通入口逐字一致。
3. **分场景审计字段与隐私边界**：
   - **成功执行**：`argsSummary` 记录净化后的规范执行目标 `{ connectionId, sourceName, schema? }`（无残留别名键与 `nameKind`）；
   - **解析前拒绝（缺参/非法类型/非法 `nameKind`/冲突别名/工具拒绝）**：`argsSummary` 记录经 `audit-privacy.ts` 脱敏截断的原始请求参数摘要，内部 `decision_reason` 记录精确拒绝码；
   - **解析后拒绝（`source_not_found` / `ambiguous_source` / 快照或编译不可用）**：`argsSummary` 记录脱敏后的原始请求参数摘要（不写入未授权目标名），内部 `decision_reason` 记录真实细分原因（含完整的 `source_map_compile_failed:duplicate_source_name:<conn>:<source>` 供运维定位），绝不回传调用方；
   - **恢复重验期间撤权或目录变更**：等待结束后在严格当前五组件 `CoherentReadSourceBundle` 与当前 `effectivePermissions` 上重跑全流程，不返回过期候选，不泄露撤权后不可见来源。

---

## 4. 核心流程（伪代码）

```text
handleLucyReadSource(identity, rawArgs, entryScope: "ordinary" | "revalidation"):
  // 1. 公开必填校验 + nameKind 枚举校验 + 多别名键类型/空白/冲突校验
  checked = validateAndNormalizeReadSourceInput(rawArgs)
  if !checked.ok:
    return renderFeedbackStop("invalid_arguments", checked.reason, auditRaw(rawArgs))

  // 2. 撤权屏障 + 前置轻量准入（仅检查身份有效与 lucy_read_source 工具授权）
  if barrier && !barrier.isCurrent(): throw AuthorizationRevokedError
  toolCheck = checkIdentityAndToolAllowed(identity, "lucy_read_source")
  if !toolCheck.allowed:
    return renderToolForbidden(toolCheck, auditRaw(rawArgs))

  // 3. 构建经前后一致性围栏证明的五组件不可变快照束
  //    (catalogIndex + sourceMap + semanticYamlSnapshot + fieldExposureSnapshot + queryGuardSnapshot)
  bundle = acquireCoherentReadSourceBundle(projectRoot, contentPaths, readWait)
  if !bundle.ok:
    // 覆盖：单文件读/解析失败、ktx.yaml 失败、构建期前后围栏漂移、或 sourceMap.compileError(如 duplicate_source_name)
    // 公开响应严格脱敏，绝不回显内部 <conn>:<source>
    return renderFeedbackStop("semantic_catalog_unavailable", bundle.internalReason, auditRaw(rawArgs))

  // 4. 基于同一 bundle.sourceMap 编译当前权限快照
  perm = effectivePermissionsWithSourceMap(identity, bundle.sourceMap)
  if !perm.ok:
    return renderFeedbackStop("authorization_snapshot_unavailable", "authorization_snapshot_unavailable", auditRaw(rawArgs))

  // 5. 受 nameKind 严格约束的候选收集
  //    nameKind="source" -> 仅类别 1；nameKind="table" -> 仅类别 2；undefined -> 类别 1/2/3
  candidates = collectReadSourceCandidates(
    checked.normConn, checked.normSchema, checked.normReq, checked.nameKind, bundle.catalogIndex
  )

  // 6. 基于真实 ACL 编译链路的候选级完整目标鉴权（未过完整鉴权者一律视为隐藏候选丢弃）
  authorizedTargets = []
  for c in candidates:
    execArgs = buildCanonicalExecArgs(c) // 严格白名单 { connectionId, sourceName, schema? }
    aclRes = aclCheckWithCoherentBundle(identity, perm.permissions, bundle, "lucy_read_source", execArgs)
    if aclRes.allowed:
      authorizedTargets.push({ candidate: c, execArgs, aclRes })

  if authorizedTargets.length === 0:
    return renderFeedbackStop("source_not_found", internalDenialReason(candidates, lastAclDenial), auditRaw(rawArgs))
  if authorizedTargets.length > 1:
    // 为每个已授权候选 t 生成 100% 唯一必达参数 { connectionId: t.connectionId, sourceName: t.sourceName, nameKind: "source" }
    return renderFeedbackStop("ambiguous_source", "ambiguous_source", auditRaw(rawArgs), buildExactSourceEscapeHints(authorizedTargets))

  // 7. 唯一已授权规范目标：复核撤权屏障，绑定审计与五组件快照束（下行投影零读盘）
  if barrier && !barrier.isCurrent(): throw AuthorizationRevokedError
  chosen = authorizedTargets[0]
  bindAuditAndAuthorizationRefs(chosen.execArgs, chosen.aclRes, bundle)

  // 8. 贯穿全链路：Hive 分流与 KTX 转发均使用 chosen.execArgs 与同一 bundle 下行投影
  if isHiveConnection(chosen.execArgs.connectionId):
    return serveHiveReadSource(chosen.execArgs, bundle, rawArgsForDiagOnly)
  return forwardToKtxSlReadSource(chosen.execArgs, bundle)
```

---

## 5. 纯 MCP 交互契约

本条为纯 MCP 协议面合同，**不改变任何 WebUI 页面、不改动导航 IA**。

| 调用场景（`lucy_read_source`，均带 `connectionId`） | 期望行为 |
|---|---|
| 传标准语义名（含大小写/反引号/双引号/单引号差异） | 归一化匹配唯一已授权源，输出目录规范大小写 `sourceName`，KTX/Hive 正常返回表结构 |
| 传已授权物理表名（两段 `schema.table`、SQL Server 三段 `db.schema.table`、或 Schema 名恰与另一连接 ID 相同的物理名），无论显式授权或 `*` | 解析唯一已授权目标，经同代完整目标鉴权，净化执行参数后由 KTX/Hive 返回与传语义名完全一致的表结构 |
| 传 `connectionId.sourceName`（前缀与 `connectionId` 一致） | 经先解析后鉴权归约为标准语义名，不被前置原参数 ACL 误拒，正常返回表结构 |
| 任意极端组合撞名（如连接 `c` 下同时存在语义名 `c.x`、`x` 以及映射到物理名 `c.x` 的多个语义源，均已授权） | 缺省调用返回 `ambiguous_source`，为每个已授权候选 `t` 给出 `{ connectionId: "c", sourceName: t.sourceName, nameKind: "source" }`；按提示传任意候选的 `nameKind: "source"` 参数均 **100% 唯一成交** |
| 同连接多语义源映射同一物理表（均已授权） | 传物理表名（或带 `nameKind: "table"`）返回 `ambiguous_source` 列出已授权规范名及 `nameKind: "source"` 逃生参数；按提示调用唯一成交并按该源执行同代列裁剪/投影 |
| 同一输入命中「1 个通过完整鉴权的合法候选 + 1 个未通过完整鉴权的候选（含表无权、或虽表级可见但因行策略/字段暴露未过完整鉴权）」 | 剔除未过完整鉴权的隐藏候选后唯一放行合法候选，外部响应与「仅 1 个合法已授权候选」完全一致 |
| 显式传 `schema` 但仅存在无 `schema` 的 overlay 候选 | 走统一不可区分拒绝（`source_not_found`），不将缺失 `schema` 当通配、不混入歧义列表 |
| 目录存在同连接重复 `sourceName`（`duplicate_source_name`）或单文件损坏/构建期混读 | 全局 fail-closed 返回脱敏的 `semantic_catalog_unavailable`（`availability`），**零内部连接/源名回显**，内部审计保留精确原因 |
| 隐藏存在的未授权表 vs 完全不存在的表 | 完整 MCP 响应与 `InquiryFeedback` **完全不可区分**（`source_not_found`，零存在性侧信道） |
| 显式空白/`null`/非字符串/非法 `nameKind`/多别名键冲突 | 返回 `isError: true`，`invalid_arguments`，零上游/Hive 调用 |

---

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；子面方向不同时逐子面给依据并按最差口径注明整体判定；对新增 fail-closed 约束显式核对是否导致合法主路径变差。

| 画像 | 变更前体验 | 变更后体验 | 判定（含最差口径） | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **P1·问数面**：按已授权物理表名（`库名.表名`）调用 `lucy_read_source` 失败（`Semantic-layer source not found`），阻断探表主路径；且通配授权、`conn.source` 与 Hive 分流均存在断裂。**P1·报告面**：Live Report 固定 URL（`webui/server/reports/`）不走 `lucy_read_source`。 | **P1·问数面**：物理表名、语义名与 `conn.source` 在 KTX 与 Hive 上均稳定返回同一份表结构；任意组合撞名均可通过纯 MCP `{ connectionId, sourceName, nameKind: "source" }` 100% 唯一必达逃生；新增 fail-closed（多别名键冲突/显式空白/非法 `nameKind`、显式 `schema` 不匹配无 `schema` overlay、快照部分损坏/构建期混读）仅拦截冲突或瞬时不一致状态（同连接重名本已被 `acl.ts:526` 全局阻断），且均提供可执行指引（`lucy_catalog`、规范参数、稍后重试或联系治理方），合法主路径净增强。**P1·报告面**：行为不变（未触碰 `webui/server/reports/`）。 | `P1·问数面 ↑／P1·报告面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-02、SC-03、SC-05、SC-06、SC-08；线上审计 `330366`/`332021`；报告路径未改 | — |
| P2 治理方 | **P2·权限授权面**：角色已授权且目录已发布物理表映射，但按物理表名读结构仍失败；存在性文案差异、`*` 歧义分支、跨代混读及 `source_map_compile_failed` 原文回显均存在泄露风险。**P2·语义口径面**：语义文件编辑、校验与发布路由（`webui/server/admin/`）未受影响。 | **P2·权限授权面**：物理表映射与授权配置行为一致，五组件同代不可变快照束＋真实 ACL 候选级完整鉴权＋编译错误脱敏彻底杜绝越权、跨代混读与侧信道；`REQ-0278` 行权限安全投影在物理表名入口同样严格同代生效。**P2·语义口径面**：未触碰语义编辑与发布路由，行为不变。 | `P2·权限授权面 ↑／P2·语义口径面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-04、SC-06、SC-09；语义编辑路由未改 | — |
| P3 运维方 | **P3·运行观察面**：合法物理表名调用在审计产生虚假 `upstream_error`；Hive 分流与 KTX 参数不一致，且解析目录与 `acl.ts:532` 均静默吞掉单文件读取错误。**P3·交付运维面**：部署、镜像、升级脚本（`deploy/`、`scripts/upgrade/`）未受影响。 | **P3·运行观察面**：物理表名规范化并净化执行参数，消除虚假 `upstream_error`；审计清晰记录成功规范目标与拒绝内部细分原因（含完整 `source_map_compile_failed` 与部分文件损坏原因），排障可精确定位。**P3·交付运维面**：未触碰部署、镜像与升级路径，行为不变。 | `P3·运行观察面 ↑／P3·交付运维面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-04、SC-05、SC-06、SC-08；`deploy/` 未改 | — |
| P4 管理层 | **P4·口径质量面**：业务问数在探表阶段因表名写法差异失败，影响业务侧对平台可用性的信任。**P4·业务结果面**：管理台概览、指标与对外报告展示路径未直接改动。 | **P4·口径质量面**：经由 P1 问数面探表主路径修复（SC-01、SC-08），问数成功率间接提升，无负向漂移。**P4·业务结果面**：未触碰管理台概览与报告展示路径，行为不变。 | `P4·口径质量面 ↑（间接）／P4·业务结果面 ＝`（整体最差：`＝`，无 `↓`） | 间接依据 SC-01、SC-08；管理台概览与报告展示路径未改 | — |

---

## 7. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none

- 不新增产品概念或 WebUI 导航菜单项；
- 复用既有错误码、反馈类别与字段名：`source_not_found`、`ambiguous_source`、`invalid_arguments`、`semantic_catalog_unavailable`、`authorization_snapshot_unavailable`、`input`、`availability`、`sourceName`、`connectionId`、`schema`、`lucy_read_source`、`sl_read_source`；新增的 `nameKind`（`"source" | "table"`）仅为纯 MCP `lucy_read_source` 可选技术入参枚举，不进入 WebUI 术语表。

---

## 8. 验收标准（SC-01 至 SC-09）

> 按「第一性原理：主路径可用性优先」，验收同时覆盖**约束生效（五组件构建期与投影期同代绑定/真实 ACL 候选级完整鉴权/多候选消歧/零侧信道与编译错误脱敏/部分读取失败 fail-closed）**与**合法用户（含纯 MCP、KTX 与 Hive、任意极端组合撞名逃生）主路径可用**。

| 编号 | 验收场景 | 期望结果 | 验证层 |
|---|---|---|---|
| **SC-01** | **离线复现回归与五组件快照束构建期/投影期同代一致性（真实 `buildVisibleSourceGrant`）**：① 使用 `buildVisibleSourceGrant` 构造含 `sourceName` 与 `table` 的生效权限（对齐线上 `hive-jd` / `idm.idm_mk_channel_new_user_consumption_i_d`），分别传语义名与物理表名；② 无 `columns`/`measures` 的 manifest 表、overlay-only 表、合并重复项、真实空目录；③ **部分文件失败**：单个 `.yaml` 或 `ktx.yaml` 读/解析失败；④ **双窗口并发变更注入**（覆盖 KTX 与 Hive 两出口）：(a) **快照束构建期间**在读 manifest、overlay、字段暴露与 `ktx.yaml`（`recommendedWindowHint`）之间注入并发写入混读；(b) **鉴权完成后、下行投影执行前**注入上述四类文件并发变更 | ① 两种写法均放行并输出标准语义名，`repro.cjs` 退出码 `0`；② 无字段 manifest 与 overlay-only 均进入 `publishedSources` 正常解析，真实空目录走统一不可区分拒绝；③ 任一组件部分读取失败立即 fail-closed（`semantic_catalog_unavailable`）；④ 构建期混读被前后围栏捕获（重试仍不一致则 fail-closed，绝不产出跨代混合快照束）；鉴权后变更不影响已绑定的内存五组件快照束（投影零重读磁盘，含 `recommendedWindowHint` 与列暴露完全同代），零跨代泄漏 | 单测 ＋ 代理集成 ＋ 离线脚本 |
| **SC-02** | **真实代理链路下的 `conn.source`、通配 `*`、大小写/引号、SQL Server 三段名与方括号边界**：在真实代理路径中测试：① `conn.source`（验证不被前置原参数 ACL 误拒）；② `tables: ["*"]` 传物理表名（含受限连接/工具负控）；③ 大小写、反引号/双引号/单引号写法；④ SQL Server 三段物理名 `erp_db.dbo.orders`；⑤ 物理表 Schema/DB 名恰与另一连接 ID 相同（如当前连接 `conn-a` 下存在物理表 `conn-b.orders`）；⑥ 带方括号 `[erp_db].[dbo].[orders]` 负控 | ①–⑤ 均在真实代理路径唯一解析并输出目录规范大小写 `sourceName`，`*` 不绕过受限连接/工具；⑤ 不因 `conn-b` 存在而被误拒；⑥ 带方括号未在目录原样声明时走统一不可区分拒绝 | 单测 ＋ 代理集成 |
| **SC-03** | **极端组合撞名与 `nameKind: "source"` 必达逃生、Schema 严格绑定**：① 跨连接同名物理表（`conn-a` 排前、`conn-b` 排后），传 `connectionId: "conn-b"`；② 同连接多语义源映射同一物理表（均授权）；③ **极端组合撞名**：连接 `c` 下同时存在已授权语义名 `c.x`、`x`，且另有多个已授权语义源映射到物理表 `c.x`——缺省输入 `c.x` 触发 `ambiguous_source` → 按提示对其中任意候选 `t` 传 `{ connectionId: "c", sourceName: t.sourceName, nameKind: "source" }` → 传 `nameKind: "table"` 验证仅匹配物理表；④ 显式传 `schema` 但仅存在无 `schema` 的 `overlay-only` 候选；⑤ 缺 `connectionId` 直调 MCP | ① 精准定位 `conn-b`；②③ 缺省调用报 `ambiguous_source` 且每个候选给出的 `nameKind: "source"` 参数在纯 MCP 下 **100% 唯一成交**（`nameKind` 不透传上游）；`nameKind: "table"` 仅匹配物理表；④ 走统一拒绝且不混入歧义列表；⑤ 维持公开合同返回 `connection_required` | 单测 ＋ 代理集成 |
| **SC-04** | **真实 `SourceMap`/ACL 编译链路下的不可区分配对、弱权限候选隔离配对、重名编译阻断脱敏与权限快照不可用**：全部基于真实 `SourceMap` 构建与真实 `acl.ts` 编译执行：① **无权 vs 不存在配对**（覆盖普通/恢复/Hive 三入口）；② **1 个通过完整鉴权的合法候选 ＋ 1 个无权（或虽表级可见但因行策略/字段暴露未通过完整鉴权）的正常候选 vs 仅 1 个合法候选配对**（含 `*` 配受限工具/连接，覆盖普通与恢复入口）；③ **同连接跨 Schema 重复 `sourceName`（`duplicate_source_name`）**：低权限/无该连接权限的身份调用 `lucy_read_source`；④ `effectivePermissions` 失败 | ① 两组完整公开 MCP 响应体与 `InquiryFeedback` 逐字段完全一致（`source_not_found`，`feedback.category === "input"`，零侧信道）；② 两组外部响应完全一致（未过完整鉴权的候选被丢弃，不触发歧义、不阻断合法候选、不泄露名称）；③ 沿用全局 `source_map_compile_failed` fail-closed，公开响应统一返回脱敏 `semantic_catalog_unavailable`（`availability`），**零回显内部冲突 `<conn>:<source>` 名称**，内部审计记录完整 `source_map_compile_failed:duplicate_source_name:<conn>:<source>`；④ 返回 `authorization_snapshot_unavailable`（`availability`），零执行 | 单测 ＋ 代理集成 |
| **SC-05** | **多别名键与 `nameKind` 校验、执行参数完整对象净化与分场景审计**：覆盖 `sourceName`/`source_name`/`source`/`table`、`connectionId`/`connection_id`/`connection`、`schema`、`nameKind` 的单键、同值多键、冲突多键、**有效字符串＋同组空白/`null`/非字符串混用**、非法 `nameKind` 与未知附加键，校验 KTX `sl_read_source`、Hive 桥接器完整执行参数对象与审计摘要 | 所有空白/`null`/非字符串/非法 `nameKind`/冲突组合一律 fail-closed（`invalid_arguments`，零执行）；合法请求到达 KTX 与 Hive 的完整执行参数对象严格等于白名单 `{ connectionId, sourceName, schema? }`（零残留别名键、零 `nameKind`、零未知附加键）；成功审计记规范目标，拒绝审计记脱敏原参摘要与精确内部原因 | 单测 ＋ 代理集成 |
| **SC-06** | **同代完整鉴权（真实 ACL 编译）、同物理表多源投影、Hive 执行参数绑定与恢复重验**：① 基于真实 `acl.ts` 编译，验证同物理表多语义源共享 `(connectionId, physicalTable)` ACL 能力/行策略并按选定 `sourceName` 使用同代 `CoherentReadSourceBundle` 执行各自列裁剪与 `queryGuard` 投影；不同物理表/连接的不同能力与策略严格按最终目标裁决，无权目标零 KTX/Hive 执行；② Hive 分流路径（普通入口＋恢复重验）分别传物理表名与语义名；③ 恢复重验等待期间发生撤权或目录/字段暴露/`ktx.yaml` 变更 | ① 真实 ACL 编译、执行与五组件同代投影绑定一致，目标拒绝时零执行；② Hive 分流使用规范执行参数（不回退 `argsBeforeRewrite`），两种写法返回一致表结构；③ 恢复重验后按当前同代五组件快照束重算，不返回过期候选、不泄露撤权后来源，响应与 `InquiryFeedback` 符合 §3.5 冻结表 | 代理集成测试 |
| **SC-07** | **既有回归测试与 `lucy_query` 零退化**：运行 `query-guardrails.test.ts`、`ambiguous-source-hint.test.ts`、`ambiguity-catalog-share.test.ts`、`mcp-proxy-smoke.test.ts`、`kx-acl.test.ts` 及 `lucy_query` 既有回归 | 全绿（收紧 `query-guardrails.test.ts:487-497` 断言，校验完整规范执行参数）；`lucy_query` 既有查询与字段消歧零退化 | 单测 |
| **SC-08** | **隔离 Docker（`lean` 档＋专属夹具）纯 MCP 端到端对照 ＋ 受影响场景 MIP**：在隔离 Docker 栈（含 KTX、Hive、多连接、多 Schema、overlay-only 与极端组合撞名夹具）中，同一受限账号分别以物理表名、语义名、`conn.source` 及 `nameKind: "source"` 逃生调用 `lucy_read_source` 并回归 `lucy_query`；按实际 `git diff` 复核并执行受影响场景 MIP | KTX 与 Hive 各合法写法及 `nameKind` 逃生均返回 HTTP 200 且 `isError !== true`，字段定义一致、审计均成功；局部对照及受影响场景 MIP 均 PASS | 隔离 Docker 纯 MCP ＋ MIP |
| **SC-09** | **与 `REQ-0278` 行权限受限源联合安全回归（`S5` 及 `v0.43.0` 发布必过门槛）**：使用 `row_access: scoped` 身份分别传标准语义名、物理表名、`conn.source` 与 `nameKind` 在 KTX 与 Hive 两出口调用 `lucy_read_source`（含隐藏列、样本值、`recommendedWindowHint`、构建期/投影期并发变更注入及未授权连接/工具负控） | 所有合法写法在 KTX 与 Hive 出口均基于五组件同代快照束产出完全一致的递归白名单安全投影（隐藏列与样本零泄露、`recommendedWindowHint` 与同代 `ktx.yaml` 绑定一致、零业务行查询），未授权连接或工具仍强拒；由 `REQ-0282` 与 `REQ-0278` 中后合入方在同一候选镜像上实跑落盘 | 联合集成 ＋ 隔离 Docker |

---

## 9. 工程交付落点与接口清单（供开发直接对齐）

- **`webui/server/proxy/source-ambiguity.ts`**：
  - 定义 `ReadSourceNameKind = "source" | "table"`、`PublishedSourceFact`；
  - 升级 `CatalogFactIndex` 增加 `publishedBySourceName: Map<string, PublishedSourceFact[]>` 与 `aliasesByPhysical: Map<string, SourceAlias[]>`（key 统一经 `normalizeSourceRef`，值保留原始大小写规范拼写）；
  - 实现 `collectReadSourceCandidates(normConn, normSchema, normReq, nameKind, index)`（`nameKind: "source"` 仅类别 1，`"table"` 仅类别 2，缺省类别 1/2/3；显式 `normSchema` 排除无 `schema` 的 overlay）。
- **`webui/server/proxy/query-guardrails.ts` & `ambiguity-catalog-share.ts` & `query-guard.ts`**：
  - 补全 `collectAmbiguityFacts` 收录无字段 manifest 与 overlay-only；取消 `loadAmbiguityCatalogFromDir` 逐文件吞错；
  - 实现 `validateAndNormalizeReadSourceInput(rawArgs)` 与 `buildCanonicalExecArgs(target)`（白名单 `{ connectionId, sourceName, schema? }`）；
  - 实现 `acquireCoherentReadSourceBundle`（封装 `catalogIndex`、`sourceMap`、`semanticYamlSnapshot`、`fieldExposureSnapshot`、`queryGuardSnapshot`，支持 `PublishAuthorityProof` 路径与 `strict` 读前-内存同源构建-读后双遍指纹围栏，任何部分错误、构建期漂移或 `sourceMap.compileError` 均 fail-closed）。
- **`webui/server/proxy/acl.ts`**：
  - 取消 `acl.ts:496-535` 单文件读取静默吞错（读取/解析错误置 `compileError` 或 `integrity: "incomplete"`）；保留 `duplicate_source_name` 全局 `compileError` 不变；
  - 导出支持注入同源内存 `SourceMapState` 与 `fieldExposureSnapshot` 的 `effectivePermissions` / `aclCheck` 同代评估入口，供候选级完整目标鉴权直接复用。
- **`webui/server/proxy/mcp-proxy.ts` & `inquiry-feedback.ts`**：
  - `lucyReadSourceTool().inputSchema.properties` 增加可选 `nameKind`；
  - 普通入口与恢复重验入口对 `lucy_read_source` 切换至 §4 八步闭环流程，下行投影直接消费 `bundle`（零二次读盘）；
  - `mcp-proxy.ts:4815` 对 `toolName === "lucy_read_source"` 传 `chosen.execArgs`（不回退 `input.argsBeforeRewrite`）；`lucyReadSourceUpstreamArgs`（`2300`）对齐白名单；
  - `inquiry-feedback.ts` 精确对齐 §3.5 冻结表（含 `source_not_found` 不可区分文案、`ambiguous_source` 每候选 `nameKind: "source"` 逃生参数、以及 `source_map_compile_failed` 公开脱敏防泄露 `<conn>:<source>`）。

---

## 10. 变更记录

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| v1.2 | 2026-12-18 | 功能合同收口（`S5`）。`REQ-0278` 已合入后完成 SC-09 联合安全回归并落盘 [联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)：SC-01–SC-09 全部通过；SC-09 KTX／Hive 两出口五种写法投影一致、隐藏列与样本零泄露、并发零混代、未授权强拒。同步 Spec／Plan／常青需求池／测试台 INDEX／勾连总账／`v0.43.0` 范围单。 |
| v1.1 | 2026-12-17 | 开发完成（`S4.1`）。按委托人 2026-12-17 明示开发授权实现 v1.0 合同：`nameKind` 钉选＋严格参数校验＋白名单执行对象；五组件 `CoherentReadSourceBundle`（读前-内存同源-读后围栏、部分读取/重复名 fail-closed）；候选级同快照完整目标鉴权（无 `isReadableName` 短路、隐藏候选丢弃）；解析前移到 ACL 之前；KTX/Hive 双出口与下行投影同快照绑定；`source_not_found` 不可区分＋目录失败脱敏。SC-01–SC-08 定向单测 17/17、全量 server 回归绿、隔离 Docker lean 纯 MCP 16/16 PASS；**SC-09 未跑**（待 `REQ-0278` 合入联合验收），故只登记 `S4.1`，≠ `S5`、≠ 可上线。 |
| v1.0 | 2026-12-17 | 终稿定稿（`S2` 终稿已确权）。闭合 Codex CLI R5（`inbox/req-0282-codex-review-r5.md`）最后 2 项收口意见：① 将 `ktx.yaml` 生效 `queryGuard` 配置（`readQueryGuardDocument`＋`resolveForSource` 含 `recommendedWindowHint`）作为第 5 组件纳入 `CoherentReadSourceBundle`，并冻结构建期「托管证明核验／strict 读前-内存同源衍生-读后双遍指纹围栏」防混读机制，SC-01 补齐构建期混读与投影前变更双窗口注入；② 接通现行 `acl.ts:526, 2784, 5897` 全局 `source_map_compile_failed` 编译阻断不变量（不对损坏目录做局部放行，并对公开错误严格脱敏防泄露 `<conn>:<source>`），正常目录在完整可信 `SourceMap` 上执行真实 ACL 候选级完整目标鉴权，SC-04 升级为真实 `SourceMap`＋真实 ACL 编译验证。按委托人明示授权优化并定稿为可交付开发状态；待另发运行代码开发授权（`S3`）。 |
| v0.5-draft | 2026-12-17 | 闭合 Codex CLI R4 全部 3 项 Blocker（`inbox/req-0282-codex-review-r4.md`）：快照束纳入本地语义 YAML 与字段暴露快照、重名冲突升级完整目标鉴权、严格收窄 `nameKind: "source"` 仅查类别 1 确保极端组合撞名 100% 唯一必达。 |
| v0.4-draft | 2026-12-17 | 闭合 Codex CLI R3 全部 3 项 Blocker（`inbox/req-0282-codex-review-r3.md`）。 |
| v0.3-draft | 2026-12-17 | 闭合 Codex CLI R2 全部 3 项 Blocker、4 项 Major 与 1 项 Minor（`inbox/req-0282-codex-review-r2.md`）。 |
| v0.2-draft | 2026-12-17 | 闭合 Codex CLI R1 全部 4 项 Blocker、6 项 Major 与 1 项 Minor（`inbox/req-0282-codex-review-r1.md`）。 |
| v0.1-draft | 2026-12-17 | 初稿起草（`S1`）。基于 2026-12-17 线上 P0 事故报告及 `main`（`751884c5`）代码核实起草。 |
