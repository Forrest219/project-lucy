# REQ-0230 Spec 套件评审记录（S1 草案）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · S1 草案评审（独立只读复核） |
| 评审对象 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [UAT suite](../qa/uat/suites/ops-governance-query-snapshot/suite.md) · [cases](../qa/uat/suites/ops-governance-query-snapshot/cases.md) · [fixtures](../qa/uat/suites/ops-governance-query-snapshot/fixtures.md) · [需求正文](../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) · 三台账与 `suite-faces.json` 登记 |
| 评审基线 | `docs/v044-t1-t2-spec-hardening` @ `1156bfb4`；工作区另有其他条目未提交改动，本评审未触碰、未代改 |
| 评审方式 | 文档与只读代码核对；运行文档门禁；未启动 Docker、未执行产品 UAT、未改运行代码、未操作客户实例 |
| 总体裁决 | v0.1-draft：**BLOCKED（3 项 P0、10 项 P1）**；v0.2-draft 已按本记录修订，待复评后再进入 S2 终稿确权；当前仍不建议给开发授权 |

## 1. 结论摘要

合同方向成立：唯一治理源自动绑定、无法证明来源时明确失败、服务端 `snapshot_id` 顶层合取、独立真值与冷启动、纯 MCP 同入口恢复，这些主路径承诺互相一致，且与需求正文的「不能只比两个产品读数」一致。

但当前稿还不能直接进入 S2。阻断点不在文案，而在**来源解析复用边界**与**绑定生命周期**：

1. 现成 `collectCanonicalSourceKeys`／`extractTables` 会扫描原始字符串和未支持载体，和 D1.3 的字面值负控、UAT-04 的「不得用正则扫描任意文本推导源」直接冲突。
2. `resolveSourceEntry`／`lookupReverse` 在 scoped miss 时会做全局唯一回退，`isOpsEvidenceGovernanceSource` 又只按 sourceName 判断；另一连接的同名治理源可能被误判为 `lucy-ops` 治理源。
3. 绑定后若注入或后续断言失败，当前 `catch` 直接返回，跳过 `res.on("close")` 的释放注册；D3／SC-06／SC-08 的「注入、校验失败也释放」没有落地路径。

其余 P1 主要涉及：未支持查询载体的错误优先级、连接别名冲突、内部 `snapshot_id` 在 dimensions／order_by 的暴露、审计原因码登记、MIP 分类、SC-10–13 测试台映射，以及 `架构对齐` 头部字段。

## 2. P0 阻断项

### P0-1 来源提取器复用与 D1.3 负控冲突

- 位置：Spec D1.1／D1.3（[58](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L58)、[60](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L60)）；Plan T2（[35](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md#L35)）。
- 代码事实：`extractTables` 对 `filters`／`where` 走 `collectTableRefs`，对字符串元素直接 `onString(整段文本)`；`addTableRefsFromText` 再用 `hasDelimitedRef` 做全文匹配（[acl.ts:778](../../webui/server/proxy/acl.ts#L778)、[831](../../webui/server/proxy/acl.ts#L831)、[857](../../webui/server/proxy/acl.ts#L857)、[3163](../../webui/server/proxy/acl.ts#L3163)）。`measures` 的 `{expr}` 也会被 `collectMetricRefs` 全文扫描。
- 后果：合法查询的字符串筛选值或 measure 表达式里只要出现 `ops_agents.agent_count` 这类字面量，就会被当成来源引用，导致误绑、误报多源／冲突，或把快照条件注到错误来源。这与 D1.3「不把 `filters.value`／`values` 中的点号当来源」及 UAT-04 的字面值负控直接矛盾。
- 建议：治理绑定不得直接复用 permissive 扫描器。字符串筛选只允许用 `parseFilterStringField` 取左侧字段；字段引用用 `semanticFieldRefParts`／`resolveCanonicalSourceKey` 做严格解析；`measures[].expr` 要么限定为单一来源字段引用，要么在治理路径拒绝任意表达式并给结构化重试指引。补 `filters` 字符串、`measures.expr`、`segments`、`order_by` 四类字面值负控。

### P0-2 跨连接同名治理源可被误判

- 位置：Spec D1.1 的「规范键 `(connectionId, sourceName)`」与 D1.5 的「涉及治理源的跨连接引用必须拒绝」（[58](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L58)、[66](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L66)）；UAT-07 step 3（[cases.md:72](../qa/uat/suites/ops-governance-query-snapshot/cases.md#L72)）。
- 代码事实：`resolveSourceEntry` 在 `connectionId` scoped miss 后调用 `uniqueBySourceName()` 做全局唯一回退（[acl.ts:733](../../webui/server/proxy/acl.ts#L733)）；`lookupReverse` 同样在 scoped miss 后做全局唯一匹配（[acl.ts:1007](../../webui/server/proxy/acl.ts#L1007)）；治理触发使用 `isOpsEvidenceGovernanceSource(sourceName)`（[mcp-proxy.ts:8623](../../webui/server/proxy/mcp-proxy.ts#L8623)），只按名字，不校验连接。
- 后果：当 `lucy-ops` 的 scoped 条目缺失或源表漂移时，另一连接上的同名 `ops_agents` 可被全局唯一回退解析成规范键，随后按治理源绑定并注入 `ops_agents.snapshot_id`。这违反 D1.1 的规范键语义和 D1.5 的跨连接拒绝，UAT-07 step 3 会失败；也会让 ACL 在不同连接间产生同名源歧义。
- 建议：治理分支必须使用严格 `(connectionId, sourceName)` 解析（可直接用 `resolveCanonicalSourceKey`，[acl.ts:3230](../../webui/server/proxy/acl.ts#L3230)），并在 union 后显式拒绝 `key.connectionId !== requestConnectionId`。`isOpsEvidenceGovernanceSource` 只能作为名字白名单，不能单独作为进入治理分支的条件。补「另一连接同名源」负控与「无治理物化副作用」断言。

### P0-3 注入／断言失败时绑定未释放

- 位置：Spec D3（[79](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L79)）；SC-06／SC-08（[173](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L173)、[175](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L175)）；Plan T3（[36](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md#L36)）。
- 代码事实：`governanceBindId` 在 `bindGovernanceMaterialization` 后设置（[mcp-proxy.ts:8647](../../webui/server/proxy/mcp-proxy.ts#L8647)），随后 `injectSnapshotIdFilter`（[8649](../../webui/server/proxy/mcp-proxy.ts#L8649)）。若注入或后续断言抛错，`catch` 直接 `res.end` 并 `return`（[8650](../../webui/server/proxy/mcp-proxy.ts#L8650)），不会走到 [8690](../../webui/server/proxy/mcp-proxy.ts#L8690) 的 `res.on("close")` 释放注册。现有 `injectSnapshotIdFilter` 是纯函数，但一旦按 Spec 增加「顶层合取断言」，该路径就会泄漏绑定，并让 `gcStaleMaterializations` 把该代当成 live，阻碍回收。
- 建议：把 bind／inject／assert 放进 `try/finally`，或至少在 `catch` 内按 `governanceBindId` 释放；补「注入失败」「断言失败」两条真实进程负控，核对释放诊断与后续合法查询成交。Plan T3 需点名该 finally 结构，不能只写「请求生命周期释放」。

## 3. P1 应修项

### P1-1 正式载体全集与形态门禁优先级未定

- D1.3 只列 `measures`、`dimensions[].field`、平铺结构化 `filters`、`segments`、`order_by`／`orderBy`；但 `extractTables` 还扫描 `where`／`filter`、`joins`／`join`、`having`、`groupBy`／`group_by`、`sort`／`sorts`（[acl.ts:3182](../../webui/server/proxy/acl.ts#L3182)）。
- 这些载体中，`having`／`joins` 受 `FORBIDDEN_QUERY_SHAPE_KEYS` 限制（[row-policy.ts:809](../../webui/server/proxy/row-policy.ts#L809)），但该门禁在 `authorizeAndRewrite` 内、晚于治理来源解析；`where`／`filter` 又不在工具 Schema 的正式字段里。
- 后果：未支持载体可能先触发 `ops_governance_source_unresolved`／`source_conflict`，而不是 D1.3 承诺的「既有校验错误」；也可能把本应拒绝的形状当成来源位。需要一张「载体 → 是否正式来源位 → 拒绝层 → 原因码」矩阵，并明确「先形态门禁、后源解析」或「治理解析忽略这些载体」。可参照 REQ-0284 第五轮评审 P0-2 的同类结论。

### P1-2 连接别名冲突／空白／类型非法未定义

- D1.2 只覆盖四个 source 别名（[59](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L59)）；三个 connection 别名仍是 `firstString` 首个非空值（[mcp-proxy.ts:3228](../../webui/server/proxy/mcp-proxy.ts#L3228)、[acl.ts:3163](../../webui/server/proxy/acl.ts#L3163)）。
- `connectionId=business` 与 `connection=lucy-ops` 同时出现时，当前取第一个，直接影响是否进入治理分支。需要在 Spec 中明确：所有 connection 别名必须归一为同一连接，否则用既有 `invalid_arguments` 拒绝；或显式声明保留 first-alias 行为并补负控。UAT-03 目前只做逐项替换，没有冲突用例。

### P1-3 内部 `snapshot_id` 暴露面只覆盖 filters

- D2 与 UAT-05 只覆盖客户端 `snapshot_id` 筛选（[73](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L73)、[cases.md:52](../qa/uat/suites/ops-governance-query-snapshot/cases.md#L52)）。
- `snapshot_id` 是语义层 grain 字段（[ops_agents.yaml:4](../../semantic-layer/lucy-ops/ops_agents.yaml#L4)），客户端仍可在 `dimensions`、`order_by` 或 `measures.expr` 中引用它；注入过滤后虽然只返回一代，但会把内部 materialization ID 回显给客户端，违反 D2「不泄露内部物化 ID」。
- 建议：把「内部字段不可读」扩展到所有字段位（measures／dimensions／filters／segments／order_by），或明确查询结果脱敏规则；UAT-05 增加 dimensions／order_by 两条负控。

### P1-4 四个新原因码未登记审计前缀

- D4 新增 `ops_governance_source_unresolved`、`ops_governance_source_conflict`、`ops_governance_multi_source_unsupported`、`ops_governance_snapshot_filter_forbidden`（[84–88](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L84)）。
- 既有审计 sanitizer 用 `LUCY_FIXED_CODE_PREFIXES` 判断「Lucy 固定码」；未登记前缀会被当成外部文本替换（[audit-privacy.ts:338](../../webui/server/proxy/audit-privacy.ts#L338)）。现有集合只登记了 `ops_evidence_governance_unready`、`ops_evidence_governance_snapshot_unready`、`OPS_EVIDENCE_GOVERNANCE_UNREADY`（[365–367](../../webui/server/proxy/audit-privacy.ts#L365)）。
- 建议：Plan T4 点名 `audit-privacy.ts`、`inquiry-feedback.ts`、`publicFailureCode` 三处映射，并补「原因码落审计、不落外部文本」的单测；否则 SC-06 的脱敏断言无法成立。

### P1-5 MIP 分类存在两套口径（v0.2 已补书面理由，见 §9）

- 当前 `suite-faces.json`、`INDEX.md` 与 suite 写 `mip local`（[suite-faces.json:171](../qa/uat/suite-faces.json#L171)、[INDEX.md:82](../qa/uat/INDEX.md#L82)、[suite.md:49](../qa/uat/suites/ops-governance-query-snapshot/suite.md#L49)）；历史 handoff patch 写 `mip linked`（[document-set.patch:360](evidence/2026-12-12-trace-agent-consumption-handoff/document-set.patch#L360)）。
- 本变更新增 per-query bind／release，触摸共享 `readerBindings` 与来源解析热路径。按 MIP 分级，需书面论证为何仍是 `local`（不改快照算法／共享缓存、无跨请求放大），或升级 `linked` 并登记 MCP lane。v0.2 当前 SOT 已统一为 `local` 并补书面理由；历史 handoff patch 的 `linked` 仅作当时草案证据，不具现值。S2 前仍以复评结论为准。

### P1-6 SC-10–13 未映射测试台（v0.2 已补映射，见 §9）

- Spec／Plan 的 v0.45 增量新增 SC-10–SC-13（[Spec:260](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L260)、[Plan:116](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md#L116)）；v0.1 时 suite／cases／fixtures 只映射 SC-01–09，v0.2 已补「v0.45 增量映射」与证据槽（[suite.md:68](../qa/uat/suites/ops-governance-query-snapshot/suite.md#L68)）。
- 这不是立刻执行问题，而是**出口定义**问题：若 SC-10–13 属于本轮 v0.45 增量，必须补 cases／fixtures 证据槽；若不属于，则应在 Spec／Plan 中明确「SC-10–13 不进入本轮出口」，避免后续把设计增量当成已验收。

### P1-7 `架构对齐` 头部字段缺失（v0.2 已补，见 §9）

- Spec／Plan 头部均无「架构对齐」字段；`lint:spec-docs --file` 对两份文件都给出 ARCH-ALIGN 提示。按落盘清单第 24 条，触及 MCP 协议面／治理面执行协议的 Spec／Plan 必须登记现行总纲引用。
- 建议补：`MCP §6.3 · 治理面 §2 · AUTH-06 · AR-04 · ADJ-001 · ADJ-002`（按现行总纲版本复核后落定）。

### P1-8 SC-03／SC-09 判据不可直接测

- SC-03「同 key 缓存语义」没有定义可观察断言（同 key 命中／未命中、TTL 边界、新旧代切换各应看到什么）；SC-09「按路径适用预算」没有给出预算 SOT 或明确 comparison-only。
- 建议：要么补具体断言与预算来源，要么改成「无固定预算，仅同条件对照；缺样本记 BLOCKED」，避免执行者临时解释。

### P1-9 D3「执行前校验失败」错误映射过宽

- D3 说「物化、绑定、注入、执行前校验任一步失败……沿用 `OPS_EVIDENCE_GOVERNANCE_UNREADY`」（[74](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L74)）。
- 但 ACL 拒绝、参数形状错误、行策略拒绝都应保留原错误码，不能映射成「快照不可用」。建议把「执行前校验」收窄为「快照合取断言／绑定完整性校验」，并明确既有授权／参数错误的优先级高于 `OPS_EVIDENCE_GOVERNANCE_UNREADY`。

### P1-10 `parseAndStripGovFilters` 顺序重构未进 Plan

- D1.1 要求先剥离 `gov.*`、再采集来源，来源确定后再做 legacy／gov 适用性检查（[58](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#L58)）。
- 现有 `parseAndStripGovFilters` 在函数内按 `sourceName` 提前拒绝 legacy（[gov-filters.ts:156](../../webui/server/ops-evidence/gov-filters.ts#L156)）。若按伪代码传 `sourceNotYetResolved`，需要拆分／新增适用性检查；Plan T2 只写「统一来源解析」，没有点名该重构点，容易出现 first-alias／legacy 早返回与 D1.2 冲突。
- 建议：Plan T2 明确「gov 控制项先剥离、legacy 适用性延后」的落点（`gov-filters.ts` 拆分或新 helper），并补「两个显式 legacy 别名冲突」负控。

## 4. P2 建议

| 编号 | 建议 |
|---|---|
| P2-1 | Spec／Plan 的「变更记录」只有 `v0.1-draft`，没有 v0.45.0 增量行；建议补一行，便于后续追溯设计增量。 |
| P2-2 | UAT-03 的「分组」应写明是 `dimensions` 分组还是 `groupBy`；UAT-05 的「同名未限定字段」建议在 Spec D2 中显式写出，避免执行者只测限定形式。 |
| P2-3 | 绑定释放目前只挂 `res.on("close")`；建议补 `error`／`finish` 事件矩阵或说明 `close` 已覆盖，避免异常路径漏释放。 |
| P2-4 | 前序[起草核查记录](2026-12-12-req0230-draft-evidence-review.md)的「文档校验结果」写「各自通过」，但未列 ARCH-ALIGN 提示；建议补一句，避免读者误以为无形态提示。 |
| P2-5 | 伪代码 `sourceName!` 非空断言建议在实现中改为显式收窄；绑定 ID 的请求级唯一性也应在 Plan 中说明。 |

## 5. 已核对通过的部分

| 核对项 | 结论 |
|---|---|
| 文件名／编号／落位 | Spec／Plan 共用 `lucy-20261212-ops-governance-query-snapshot`，落位正确；台账号为「无」，符合规则。 |
| 闭口层级 | 已写功能合同、承诺、出口、不在出口、上线关系；SC-01–13 与「O1／O2／O9 归发布取证」分列。 |
| 核心流程伪代码 | 已覆盖主成功、legacy 早返回、冲突／未解析／多源、快照绑定、错误恢复；顺序基本可执行。 |
| 受影响画像 | 四画像逐行填写，`↑`／`＝` 有依据；无 `↓`，无缺补偿路径。 |
| 交互合同 | 已写豁免及理由；纯 MCP 真实入口，不以 HTTP smoke 代替。 |
| Terminology Compliance | 已含规定句式；未新增 DOM，术语与既有 ops 合同一致。 |
| 需求池／三台账 | 需求正文、Spec、Plan、UAT、INDEX、`suite-faces.json`、e2e 勾连均存在且互链；测试台 NOT RUN 与「未获开发授权」一致。 |
| 夹具档与 Day-0 | lean、小批量专属夹具、独立冷启动副本、保留卷 `down`、Day-0 5–10 分钟，均符合治理。 |
| 代码事实 | `OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES` 为 W1 4＋W2 6；legacy 2 源单列；60 秒 TTL、物化成功后才切指针、旧代行可留库；`O-nosource` 三源历史基线 FAIL；均与当前代码／基线一致。 |

## 6. 门禁与验证结果

| 检查 | 结果 |
|---|---|
| Spec／Plan／suite／cases／fixtures／需求正文／评审记录单文件 `node scripts/lint-spec-docs.mjs --file` | v0.2 修订后 7／7 exit 0；Spec／Plan 的 ARCH-ALIGN 已补「架构对齐」字段。 |
| `npm run lint:spec-suite` | 本套件行无违规；全局 gate 因 4 个其他在途套件缺 `suite-faces.json` 登记未通过（`UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS` 等），未代改。 |
| `npm run lint:e2e-ledger` | 本套件行无违规；全局因 `REQ-0286` 开发台未链接需求台主 Spec 未通过（未代改）。 |
| `npm run lint:terminology` | 通过（1453 files）。 |
| `npm run lint:ia-boundary` | 通过。 |
| `npm run lint:inventory-stage`／`lint:status-funnel` | exit 0；输出含既有 ARCH-ALIGN 提示。 |
| `git diff --check` | 无输出。 |
| 产品 UAT | **NOT RUN**；本轮未启动 Docker、未造数、未执行 MCP 跑次，不主张功能通过。 |

文档门禁只证明形态、链接与术语一致，不产生功能、性能、安全或 UAT 通过结论。

## 7. 需委托人裁定

1. **优先级**：REQ-0230 是否由 P1 升 P0；升 P0 后是否进入既有核心分母。
2. **目标版本与回补**：v0.45.0 设计计划是否维持；历史受影响版本的回补是否另立范围。
3. **MIP 分类**：`local` 还是 `linked`；若维持 `local`，需接受「新增 per-query bind／release 的共享状态风险由局部对照覆盖」的书面理由。
4. **SC-10–13 去留**：进入本轮 v0.45 增量出口，还是在 Spec／Plan 中明确不进入本轮。
5. **字符串筛选与 measure 表达式边界**：治理路径是「仅支持可证明的字段引用」，还是「拒绝任意表达式并给结构化重试」。
6. **连接别名冲突**：拒绝还是保留 first-alias；若保留，需在 Spec 中写明并补负控。

## 8. 建议处置顺序

1. 先修 P0-1／P0-2：把来源提取收窄到严格字段位与严格 `(connectionId, sourceName)`，补字面值、跨连接同名源负控。
2. 再修 P0-3：把 bind／inject／assert 改为 `try/finally`，补注入／断言失败释放负控。
3. 随后修 P1-1～P1-4：载体矩阵、连接别名、内部字段暴露面、审计前缀登记。
4. 收敛 P1-5～P1-10：MIP 口径、SC-10–13 映射、架构对齐、SC-03／09 判据、D3 错误映射、gov-filters 重构落点。
5. 复跑文档门禁并更新本记录；P0／P1 关闭后再进入 S2 终稿确权，开发授权另办。UAT 保持 NOT RUN，直至独立授权后执行。

## 9. v0.2-draft 修订回写（2026-12-18）

| 编号 | 回写落点 | 状态 |
|---|---|---|
| P0-1 | Spec D1.1／D1.3 收窄为严格字段位与 `parseFilterStringField`／`resolveCanonicalSourceKey`；Plan T2／T5、UAT-03／04／06 与 fixtures 负控矩阵补字面值、非正式载体、measure 表达式。 | 已落文档，待复评 |
| P0-2 | Spec D1.1／D1.5 明确严格 `(connectionId, sourceName)`、禁止全局唯一回退；Plan T2、UAT-07 step 3 与 fixtures 补跨连接同名源负控。 | 已落文档，待复评 |
| P0-3 | Spec D2／D3 明确 bind 后 `try/finally` 释放；Plan T3、UAT-06／08 与 fixtures 补注入／断言失败释放负控。 | 已落文档，待复评 |
| P1-1 | Spec D1.3 增加正式／非正式载体与错误优先级；Plan T2、UAT-04 step 6 与 fixtures 负控矩阵补 `having`／`joins`／`groupBy`／`sort` 等。 | 已落文档，待复评 |
| P1-2 | Spec D1.2 扩展三个 connection 别名冲突／空白／类型非法；UAT-03 step 1 补矩阵。 | 已落文档，待复评 |
| P1-3 | Spec D2／SC-05 扩展内部 `snapshot_id` 全字段位拒绝与不回显；UAT-05 补 dimensions／order_by／measures。 | 已落文档，待复评 |
| P1-4 | Spec D4、Plan T4、UAT-06 step 6 补四个原因码的审计前缀／映射／脱敏断言。 | 已落文档，待复评 |
| P1-5 | Spec 第 5 节、Plan 测试落点、suite 性能关联、`suite-faces.json` reason 统一书面论证 `mip local`；INDEX 补 SC-08 局部并发＋OGQS-09 计时。 | 已落文档，待复评 |
| P1-6 | Suite 增加「v0.45 增量映射」；UAT-01／02／04／06／07／09 与 fixtures 增加 SC-10–13 证据槽。 | 已落文档，待复评 |
| P1-7 | Spec／Plan 头部补 `架构对齐` 字段。 | 已落文档，待复评 |
| P1-8 | SC-03 补同 key 缓存可观察断言；SC-09 补 comparison-only 与预算缺口规则；UAT-03 step 6、UAT-09 step 4 落点。 | 已落文档，待复评 |
| P1-9 | Spec D3 区分快照链失败与既有 ACL／参数／row-policy 错误；UAT-04 step 6 断言原错误码优先。 | 已落文档，待复评 |
| P1-10 | Spec D1.1、Plan T2 明确 `parseAndStripGovFilters` 先剥离、legacy 适用性延后；UAT-03／04 补冲突负控。 | 已落文档，待复评 |

复评前置：P0／P1 的文档修订不代替真实 MCP 跑次；UAT 仍为 NOT RUN，SC-01–13 均无通过证据。复评通过后再进入 S2 终稿确权，开发授权另办。
