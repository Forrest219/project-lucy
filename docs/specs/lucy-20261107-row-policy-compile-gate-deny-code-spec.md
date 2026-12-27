# Lucy 行权限编译门禁与各面拒绝码统一 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能设计草案 / **v0.4-draft** |
| 日期 / 目标版本 | 2026-11-07（2026-12-19 R2 对抗评审修订） / 主干 `origin/main`（`REQ-0275` 单主干；目标版本 `—`，待升 S2 后排期挂车） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 台账 / 需求 ID | `REQ-030-013／016`（历史不可变别名，已登记 [`docs/backlog/README.md`](../backlog/README.md) 活跃表；原来源 [0.30 需求池](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md)） |
| 阶段 | S1 |
| 状态 | **S1｜v0.4-draft，R2 必改项已修订，待 R2 复核升 S2；未授权实现**（2026-12-19 针对 [R2 对抗评审报告](../reviews/2026-12-19-req030-013-016-r2-adversarial-review.md) 完成全部 P0/P1/P2 修订：补齐与 `REQ-0137` §3.5.3／`field-exposure.ts` 双态衔接与隐藏列不可区分性、补齐 Hive 出口双轨与 `lucy_explain_query` 门禁、拆分目录运维故障为 `governance` 类 `field_exposure_unavailable`、补齐主干治理与画像/MIP 必填节）。本条只登记设计与验收口径，不表示任何功能已获授权实现，也不表示可上线 |
| 授权边界 | 本文件**不授权改代码**。实施须先通过 R2 复核升 S2 并另获 S3 开发授权 |
| 配套 Plan | [lucy-20261107-row-policy-compile-gate-deny-code-plan.md](../plans/lucy-20261107-row-policy-compile-gate-deny-code-plan.md) |
| 评审记录 | [第 1 轮评审记录](../reviews/2026-11-07-lucy-0-30-spec-plan-review-round1.md)；[第 2 轮对抗评审记录（R2）](../reviews/2026-12-19-req030-013-016-r2-adversarial-review.md) |
| 上位合同 | [`webui/docs/99-access-control-p1-row-policy-spec.md`](../../webui/docs/99-access-control-p1-row-policy-spec.md)、[`webui/docs/100-access-control-p15-agent-constraints-spec.md`](../../webui/docs/100-access-control-p15-agent-constraints-spec.md)、[`docs/access-control/adr-upstream-forced-predicate.md`](../../docs/access-control/adr-upstream-forced-predicate.md)、[`docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md`](lucy-20261022-v2p5-row-permission-management-spec.md) **§14.2–§14.4**（§3.5／§5.5 已被 §14 整体替代）；**主干对齐基线（v0.4-draft）**：[`REQ-0278`（S5｜v1.0）](lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)、[`REQ-0172` 宽角色 v2（S5｜v2.0.3）](lucy-20261210-wide-role-row-policy-v2-spec.md)、[`REQ-0137`（S2｜v1.1）](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)、[`REQ-0284`](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) |

---

## 闭口层级

- 层级：功能合同
- 本条承诺：在受行权限保护的 source 上，把度量名或派生列用作谓词字段的查询请求（覆盖 KTX MCP Proxy 出口、Hive 出口与 `lucy_explain_query` 路径），一律在本机被拒绝且不产生任何上游执行；同一拒绝语义在各 MCP 工具面与浏览器面返回同一个 reason code。
- 本条出口：能打假这两条的检查——本机单元／组件自动化（谓词字段门禁、Hive 出口一致性、`lucy_explain_query` 门禁、拒绝码判定顺序）与真实进程内 Proxy 自动化（受保护 source 上零上游执行、各面拒绝码一致）。
- 不在本条出口：整库旅程、Agent 路径、跨模块或系统级故障演练、证据等级（客户环境）、镜像构建与客户交付。
- 上线关系：本条收口不表示可上线

## 受影响画像

| 画像 | 方向 | 说明 |
|---|---|---|
| `P2·权限授权面` | **↑** | 补齐受保护 source 客户端谓词字段本机门禁（KTX + Hive 双出口 + `lucy_explain_query`），消除度量/派生列穿透上游执行风险及内层 unwrapped 工具拒绝码分叉 |
| `P1·查数面` | **→** | 非受保护 source 与受保护 source 的合法物理列查询零回归；目录运维故障与用户字段错误分层归类，避免误导用户改字段 |

## 夹具档与 MIP 分级

- **夹具档**：`lean`（本机单元 + 真实进程内 Proxy 自动化 + Hive 出口单测；不依赖 `full` 环境或外部集群）
- **MIP 分级**：`not-applicable`（纯服务端 Proxy／Hive 门禁与拒绝码契约，不涉及前端渲染、布局或交互面变更）
- **Day-0 首档**：`lean`（开工前置 S0 红基线复跑与 S5 绿收口均在 `lean` 档完成；UAT 套件规划见 Plan §验收）

---

## 1. 背景与取证

### 1.1 实跑证据

2026-11-05 row-policy 强度 B 两阶段实跑（`inbox/e2e/final-rds-20261105`，证据 `evidence/phase-on/security.json` 的 case `SEC-11-BY19`）：

| 断言 | 结果 | 证据原文 |
|---|---|---|
| `deny` | **失败** | `BY-19: response was not a recognized envelope (source=mcp_iserror_other)` |
| `upstream_exec_zero` | **失败** | `measured upstream executions=1, authorized baseline=0 (0 authorized request(s) × 2); unauthorized=1 (must be 0)` |
| `allow_control` | 通过 | `BY-19 control: Region set ["华东"] expected ["华东"]` |
| `typed_gold` / `real_query` | 通过 | 同 case 的合法对照（`filters: []`）仍返回正确 Region 集合 |

结论：**度量名作谓词字段的请求没有被本机门禁拦下，而是带着请求走到了上游**（上游执行被记 1 次），最终以不可识别的错误信封返回。这与合同口径「编译期拒绝且零上游执行（fail-closed）」相反。

同一实跑的 BY-06／BY-17 记录：同一类「受保护 source 上调用非取数工具」的拒绝，在各 MCP 工具面实测为 `tool_forbidden`，而**单元合同期望**（`webui/server/__tests__/row-policy-ac-p1.test.ts` 的 BY-06/07/17 用例）与 **e2e harness 断言**（`scripts/e2e/security/row-policy-cases.mjs:627`、`:629`、`:839`）均为 `row_policy_requires_wrapped_tool`。**浏览器面**：ROW25-V17 只是 e2e 合同定义处（`webui/tests/real-e2e/access-v025.mjs:287-297`），其 localCoverage 内无该码断言，**浏览器面实跑证据未核实**——本条不以浏览器面为口径依据，改以「服务端同一处 `AclDecision.reason`」为准（见 SC-09）。

### 1.2 代码事实（v0.4-draft 基于 `origin/main` @ `2641564a` 核实）

| 编号 | 事实 | 位置（符号锚点） |
|---|---|---|
| F1 | `validateProtectedLucyQueryArgs` 是受保护 source 上 `lucy_query` 的**形状门禁**；在 `REQ-0137`（S2｜v1.1）落地且其 Kill-Switch 开启后，`measures[].expr` 白名单 AST 列绑定与字符串/过滤树校验归 `REQ-0137` §3.1/§3.5.3，而针对结构化 `filters` 叶子拒绝度量／派生列并保证零上游执行的字段级门禁归本条 | `webui/server/proxy/row-policy.ts::validateProtectedLucyQueryArgs` |
| F2 | 服务端**行策略自身**的字段绑定有 measure 分支：`catalog.measures.has(field)` → `row_policy_field_unresolved:measure`；否则 `catalog.columns.has(field)` 才放行 | `webui/server/proxy/row-policy.ts`（策略字段绑定分支） |
| F3 | 客户端 `filters` 在 KTX 出口（`acl.ts`）和 Hive 出口（`hive/row-policy.ts`）均走 F1 形状门禁，**都不经过字段级白名单判定**；且 `lucy_explain_query` 在 `protectedSources` 分支直接本地放行，存在探测侧信道 | `webui/server/proxy/acl.ts::authorizeAndRewrite`、`webui/server/hive/row-policy.ts` |
| F4 | `REQ-0278`（S5｜v1.0）已将 `lucy_read_source`／`lucy_freshness` 移出 `ROW_POLICY_UNWRAPPED_TOOLS` 并纳入白名单裁剪放行；当前 `ROW_POLICY_UNWRAPPED_TOOLS = new Set(["entity_details", "sl_validate"])`，命中受保护 source 内层分支返回 `row_policy_requires_wrapped_tool` | `webui/server/proxy/acl.ts::ROW_POLICY_UNWRAPPED_TOOLS`、`authorizeAndRewrite` |
| F5 | `REQ-0278` §4.1 冻结了门禁先后顺序：真实受限身份调用 `entity_details`／`sl_validate` 先命中 `UNSCOPED_METADATA_GATE_TOOLS` 返回 `unscoped_metadata_requires_full_inventory`；未命中外层元数据门禁但进入工具级未授予分支时，先返回 `tool_forbidden` 而未与内层 `row_policy_requires_wrapped_tool` 归一 | `webui/server/proxy/acl.ts::UNSCOPED_METADATA_GATE_TOOLS`、`authorizeAndRewrite` |
| F6 | 行策略目录的 `columns` = 物理列 ∪ 已证明行级 overlay 派生列（`addProvenOverlayFields` 把证明为行级的 overlay 表达式并入 `columns`）；`loadSourceFieldCatalogWithProvenance` 返回三态：`loaded`（`catalog` 仍可为 `null`）、`manifest_unavailable`、`catalog_capability_unknown` | `webui/server/proxy/row-policy-catalog.ts::loadSourceFieldCatalogWithProvenance`、`addProvenOverlayFields` |
| F7 | 目录接口 `SourceFieldCatalog` 当前只暴露 `columns` 与 `measures`，**不区分物理列与派生列**；且 `acl.ts` 在进入 `protectedSources` 前已先执行 `validateQueryFieldsAgainstExposure`（`REQ-030-012`） | `webui/server/proxy/row-policy-catalog.ts::SourceFieldCatalog`、`webui/server/proxy/field-exposure.ts::validateQueryFieldsAgainstExposure` |

### 1.3 根因

- **R1（对应 REQ-030-013）**：本机对客户端谓词只有**形状门禁**、没有**字段级门禁**（KTX 出口、Hive 出口与 `lucy_explain_query` 均缺位）。度量名 `total_sales` 出现在 `filters[].field` 时，F1 判为合法形状 → 请求放行到上游 → 上游语义编译失败 → 上游执行被记 1 次。这是**闸门缺失**，不是闸门失效。
- **R2（对应 REQ-030-016）**：授权主流程中**工具级判定先于行策略判定**（F5）。同一拒绝语义「受保护 source 上调用 unwrapped 工具」，因 Agent 是否被显式授予该工具而落到两个不同 reason code（`tool_forbidden` / `row_policy_requires_wrapped_tool`）。拒绝行为本身没问题，**码分叉**。

---

## 2. 设计决策

| 编号 | 决策 | 理由与边界 |
|---|---|---|
| D1 | 字段级门禁落在 **Lucy 本机双出口**（KTX MCP Proxy `acl.ts` + Hive 出口 `webui/server/hive/row-policy.ts`，共享 `row-policy.ts::validatePredicateFieldsAgainstCatalog`），并同步覆盖 `lucy_explain_query`；不改 KTX 上游 | 闸门必须在请求上行前在全部执行出口统一生效，才能兑现「零上游执行」且防止 Hive 出口或 `lucy_explain_query` 成为绕过/探测通道 |
| D2 | 字段级门禁**只对受行权限保护的 source 生效**（`FinalRows ≠ TRUE`）；受 `REQ-0172`（宽角色 v2，S5）约束，`tables: ["*"]` 且不受行策略约束的 Agent 不触发本门禁 | 不受保护的 source 上引入新的拒绝码会改变现有语义面，超出本条范围 |
| D3 | **用户字段非法 vs 目录运维故障分层拒绝（对齐 R5 契约与 `REQ-0137` INV-02）**：① 度量名／派生列／未知列／隐藏列统一返回单一 `input` 类码 `row_policy_predicate_field_not_allowed`（对外完全不可区分，内部归因 `measure`／`derived`／`unknown`／`hidden` 仅进审计回执），同步登记 `inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode` 及专属中文反馈模板，`category = "input"`，禁止 `retry_same_request` 与同源替换提示，对齐 `REQ-0284`／`ADJ-004`）；② 目录装载失败（`manifest_unavailable`／`catalog_capability_unknown` 或 `loaded` 且 `catalog === null`）按 R5 契约不得归因给用户，统一 Fail-Closed 返回既有 `governance` 类码 `field_exposure_unavailable`（`inquiry-feedback.ts` 已登记为 `governance`），审计回执严格保留两态 `catalog_unavailable.manifest_unavailable` vs `catalog_unavailable.catalog_capability_unknown` | 同时消除隐藏列存在性侧信道与 R5 运维归因混淆；不新增额外治理码 |
| D4 | **纵深防御内层归一（对齐 `REQ-0278` §4.1）**：在保持 `UNSCOPED_METADATA_GATE_TOOLS`（`unscoped_metadata_requires_full_inventory`）首命中优先级不变的前提下，受保护 source + `ROW_POLICY_UNWRAPPED_TOOLS`（`entity_details`／`sl_validate` 及未来新增 unwrapped 上游工具；不含已由 `REQ-0278` 放行的 `lucy_read_source`／`lucy_freshness`）在工具级未授予分支与内层行策略分支统一返回 `row_policy_requires_wrapped_tool` | `REQ-0278` 已确立外层元数据门禁优先；本条只负责内层纵深防御守卫的码归一，工具未授予在其余路径仍返回 `tool_forbidden` |
| D5 | **不动**冻结的 catalog 合同字面量：既有 `columns`／`measures` 集合与 R5 状态语义均不改；仅在 `SourceFieldCatalog` 新增只读拆分字段 `physicalColumns` 与 `derivedColumns` | 需求池 REQ-030-013 明列「不改冻结 catalog 合同字面量」，且避免直接读 `catalog.columns` 误放行 proven overlay 派生列 |
| D6 | 服务端行策略谓词绑定**已证明行级 overlay 派生列**的路径不改口径，登记为已知残余 | 属 `v2p5 §14.4` 现行合同；改它等于改冻结合同 |
| D7 | 拒绝码统一在**同一处服务端判定**产生，浏览器面与 MCP 工具面共用同一 `AclDecision.reason` | 两面若各自映射，就不存在「同一码」可验证 |
| D8 | **与 `REQ-0137`（S2｜v1.1）§3.5.3 的双态衔接契约**：① 当 `REQ-0137` 过滤相关 Kill-Switch 关闭时（`v0.43.0` 基线），`validateProtectedLucyQueryArgs` 先拦字符串/布尔树，随后本条 `validatePredicateFieldsAgainstCatalog` 校验结构化 `filters[]` 叶子；② 当 `REQ-0137` 过滤相关 Kill-Switch 开启时（`v0.44.0`+），`REQ-0137` §3.5.3 第 4–7 行先处理字符串与布尔树（含 `filters_string_unsafe_on_scoped` / `filters_tree_unsafe_on_scoped`），其余结构化 `filters[]` 叶子及物理列约束由本条衔接，且受保护源上**隐藏列与未知列在任一形态下均保持对外拒绝码完全一致**（零 Oracle） | 消除两份 Spec 在同仓共存时的执行顺序与拒绝码分裂冲突 |

---

## 3. 核心流程（伪代码）

### 3.1 流程 1：受保护 source 上的客户端谓词字段门禁（REQ-030-013）

```text
# 共享守卫位置：webui/server/proxy/row-policy.ts::validatePredicateFieldsAgainstCatalog
# 接入双出口：
#   1) KTX MCP Proxy：webui/server/proxy/acl.ts::authorizeAndRewrite（lucy_query 与 lucy_explain_query 受保护源分支）
#   2) Hive 出口：webui/server/hive/row-policy.ts（与 validateProtectedLucyQueryArgs 同处调用）
# 目标：度量／派生列／未知列／隐藏列作谓词字段 → 本机拒绝，零上游执行；目录故障 → governance Fail-Closed

function authorizeProtectedQueryOrExplain(toolName, args, identity, protectedSources):
    # 0) 既有形状门禁（仅 lucy_query 强约束，按 D8 兼容 REQ-0137 Kill-Switch 开关态）
    if toolName == "lucy_query":
        shapeDeny = validateProtectedLucyQueryArgs(args)
        if shapeDeny != null:
            return deny(shapeDeny)

    # 1) 【新增】字段级门禁：对受保护 source 的 lucy_query 与 lucy_explain_query 均生效（D1/D2/D8）
    if protectedSources is not empty and args.filters is not empty:
        verdict = validatePredicateFieldsAgainstCatalog(args, protectedSources, exposureSnapshot)
        if verdict.denyReason != null:
            recordAuditAttribution(verdict.attribution)
            return deny(verdict.denyReason)

    # 2) 既有行策略注入流程不变（FinalRows / forcedFilters / upstream proven）
    ...

function validatePredicateFieldsAgainstCatalog(args, protectedSources, exposureSnapshot):
    # 遍历全部过滤器叶子：兼容扁平 filters[] 以及 REQ-0137 CanonicalFilterTree 叶子
    for each leaf in collectCanonicalFilterLeaves(args.filters):
        field = normalizeRef(leaf.field)
        for each src in protectedSources:
            catalogRes = loadSourceFieldCatalogWithProvenance(src.connectionId, src.sourceName, src.schema)
            # R5 契约（D3）：目录运维/能力故障不得归因成用户字段非法，统一走 governance 码
            if catalogRes.status != "loaded" or catalogRes.catalog == null:
                attr = catalogRes.status == "loaded"
                    ? "catalog_unavailable.empty_catalog"
                    : "catalog_unavailable." + catalogRes.status
                return deny("field_exposure_unavailable"), attribution(attr)

            # 隐藏列检查（对齐 REQ-0137 INV-02）：受保护源 filters 中命中隐藏列与未知列返回同一对外码
            if isHiddenByExposure(src, field, exposureSnapshot):
                return deny("row_policy_predicate_field_not_allowed"), attribution("hidden")
            if field in catalogRes.catalog.measures:
                return deny("row_policy_predicate_field_not_allowed"), attribution("measure")
            if field in catalogRes.catalog.derivedColumns:
                return deny("row_policy_predicate_field_not_allowed"), attribution("derived")
            if field not in catalogRes.catalog.physicalColumns:
                return deny("row_policy_predicate_field_not_allowed"), attribution("unknown")
    return allow()
```

**隐藏列与 `acl.ts` 执行顺序说明（D3/D8）**：`acl.ts` 现网在进入 `protectedSources` 之前调用 `validateQueryFieldsAgainstExposure`（`REQ-030-012`）。当请求目标属于受保护源且命中的是 `filters` 载体中的隐藏列时，对外拒绝码须与未知列完全一致（不得通过「隐藏列返 A 码、未知列返 B 码」暴露隐藏列存在性）；实现时由 `validateQueryFieldsAgainstExposure` 与 `validatePredicateFieldsAgainstCatalog` 协同保证该不变量，并由 SC-06 锁死。

**目录可读拆分（D5 的唯一改动）**：`SourceFieldCatalog` 增加两个只读集合，**不改变**既有 `columns`／`measures` 的内容与语义：

```text
interface SourceFieldCatalog:
    columns: Set<string>           # 既有：物理列 ∪ 已证明行级 overlay 派生列（口径不变）
    measures: Set<string>          # 既有：度量（口径不变）
    physicalColumns: Set<string>   # 新增：仅 Schema Manifest 物理列
    derivedColumns: Set<string>    # 新增：经 addProvenOverlayFields 证明的行级 overlay 派生列
```

### 3.2 流程 2：拒绝码归一——纵深防御内层守卫（REQ-030-016，对齐 `REQ-0278` §4.1）

```text
# 位置：webui/server/proxy/acl.ts::authorizeAndRewrite 授权主流程
# 目标：同一内层拒绝语义在 MCP 工具面与浏览器面得到同一个 reason code，且不破坏 REQ-0278 外层门禁优先级
# 集合定义（REQ-0278 S5｜v1.0）：ROW_POLICY_UNWRAPPED_TOOLS = new Set(["entity_details", "sl_validate"])（含未来新增 unwrapped 上游工具；不含 lucy_read_source / lucy_freshness）

function authorizeAndRewrite(toolName, args, identity):
    resolved = resolveEffectivePermissions(identity, config, policy, {sourceMap})
    if not resolved.ok:
        return deny(resolved.reason)

    # 0) REQ-0278 §4.1 外层元数据门禁优先级冻结（不可前移覆盖）：
    #    真实受限身份命中 UNSCOPED_METADATA_GATE_TOOLS 时先返回 unscoped_metadata_requires_full_inventory
    ...  # UNSCOPED_METADATA_GATE_TOOLS 既有逻辑不动

    # 【新增·只读计算】复用现行门控语义：仅当 !allowedTables.includes("*") && sourceMap
    #   时该 Agent 才受行策略约束（与 REQ-0172 宽角色 v2 边界一致）。
    rowPolicyApplies = (not allowedTables.includes("*")) and (sourceMap != null)
    protectedSources = []
    if rowPolicyApplies:
        requested = extractTables(toolName, args, {sourceMap: runtime.sourceMap})
        protectedSources = collectProtectedSources(toolName, requested, resolved, runtime.sourceMap)

    # 既有工具级判定（位置不变）：仅在未命中外层元数据门禁且「受行策略约束 + ROW_POLICY_UNWRAPPED_TOOLS」时改码
    if allowedTools and not allowedTools.includes("*") and not allowedTools.includes(toolName):
        if rowPolicyApplies and protectedSources is not empty and ROW_POLICY_UNWRAPPED_TOOLS.contains(toolName):
            return deny("row_policy_requires_wrapped_tool")   # 纵深防御内层归一码（D4）
        return deny("tool_forbidden")          # 其余场景原样：工具未授予
    if allowedTools.includes("*") and not policy.knownTools.has(toolName):
        return deny("tool_forbidden")
    ...  # 六类专门码顺序与码全部不变；protectedSources 内层分支的 row_policy_requires_wrapped_tool 仍作为兜底
```

**顺序不变式**：本条**不移动任何既有判定**，且**严禁**前移至 `UNSCOPED_METADATA_GATE_TOOLS` 之前。最终行序＝`UNSCOPED_METADATA_GATE_TOOLS`（`REQ-0278` 外层门禁）→ 工具级判定（含内层纵深防御归一）→ 六类专门码 → 字段暴露/字段级门禁（含 `lucy_explain_query`）→ 行权限注入。

**判定优先级表**（同一场景唯一出口）：

| 场景 | 工具是否显式授予 | source 是否受保护 | 唯一 reason code |
|---|---|---|---|
| 真实受限身份命中 `UNSCOPED_METADATA_GATE_TOOLS`（`REQ-0278` §4.1） | 任意 | 是 | `unscoped_metadata_requires_full_inventory`（外层优先，本条不覆盖） |
| 受保护 source 调 `ROW_POLICY_UNWRAPPED_TOOLS`（未命中外层门禁时） | 是 | 是（该 Agent 受行策略约束） | `row_policy_requires_wrapped_tool` |
| 受保护 source 调 `ROW_POLICY_UNWRAPPED_TOOLS`（未命中外层门禁时） | 否 | 是（该 Agent 受行策略约束） | `row_policy_requires_wrapped_tool`（本条纵深防御归一场景） |
| 受保护 source 调 `lucy_read_source`／`lucy_freshness` | 是 | 是 | 按 `REQ-0278`（S5｜v1.0）白名单裁剪／`metadata_only` 放行，不归本条拦截 |
| 受保护 source 调 unwrapped 工具 | 任意 | **否**（`tables:["*"]` 且不受行策略约束） | `tool_forbidden`（现状不变，本条不介入） |
| 非受保护 source 调未授予工具 | 否 | 否 | `tool_forbidden` |
| 受保护 source 调 wrapped 工具（`lucy_query`）但未授予 | 否 | 是 | `tool_forbidden`（工具未授予，仍是更一般的 ACL 事实） |
| 命中其他专门约束（raw SQL／敏感元数据／未声明连接） | 任意 | 任意 | 各自的既有专门码，不受本条影响 |

### 3.3 流程 3：拒绝后的零上游执行（验收取证口径）

```text
# 位置：scripts/e2e/security/row-policy-cases.mjs（BY-19 / BY-06 / BY-17）

case BY_19:
    win = observeWindow(label="BY-19 (denied target)")
    res = lucyQuery(token, {...PACK_REGION_QUERY,
                            filters: [{field: "total_sales", op: "eq", value: 1}]})
    assert res.status < 500
    assert denyReason(res) == "row_policy_predicate_field_not_allowed"   # 可识别的拒绝信封
    win.finish()                       # 先关窗，再跑合法对照，避免对照的执行被计入
    assert upstreamExecutions(win) == 0 # 关键断言：拒绝不得产生任何上游执行

    control = lucyQuery(token, {...PACK_REGION_QUERY, filters: []})      # 合法对照
    assert allowed(control) and regionSet(control) == ["华东"]
```

---

## 4. 验收

### 4.1 A 组：REQ-030-013（编译门禁）

| 编号 | 验收项 | 判定方式 |
|---|---|---|
| SC-01 | 受保护 source 上 `filters[].field` = 度量名 → 本机拒绝，拒绝码 = `row_policy_predicate_field_not_allowed`，上游执行 = 0；且 `inquiry-feedback` 归类为 `input` 且不含 `retry_same_request` | 真实进程内 Proxy 自动化（BY-19 复跑）＋ 单元 |
| SC-02 | 受保护 source 上 `filters[].field` = 派生列（overlay `columns[].expr`） → 同 SC-01 拒绝码，零上游执行 | 单元（`physicalColumns`／`derivedColumns` 拆分）＋ 进程内自动化 |
| SC-03 | 受保护 source 上 `filters[].field` = 物理列 → 放行，结果集仍受行权限约束（合法对照不回归） | 进程内自动化（BY-19 control） |
| SC-04 | 目录不可用（`manifest_unavailable`／`catalog_capability_unknown` 或 `loaded` 且 `catalog === null`）时字段级门禁 **fail-closed**：按 R5 契约对外返回 `governance` 类码 `field_exposure_unavailable`（不误报为用户字段非法），审计回执严格区分 `manifest_unavailable` 与 `catalog_capability_unknown` 两态 | 单元（目录状态注入 ＋ 审计回执两态断言 ＋ `inquiry-feedback` 类别断言） |
| SC-05 | 不受行权限保护的 source 上行为不变：不新增拒绝码，既有语义与结果集不回归 | 单元（未受保护 source 对照） |
| SC-06 | 对外拒绝码**不泄露字段存在性**（对齐 `REQ-0137` INV-02）：受保护源 `filters` 命中度量／派生列／未知列／隐藏列四类时，对外码与文案完全一致，差异只出现在审计回执内部归因 | 单元（四类输入的对外码与文案相等断言）＋ 审计回执断言 |
| SC-12 | **Hive 出口双轨一致**：经 `webui/server/hive/row-policy.ts` 的受保护源查询对度量／派生列／未知列／目录不可用返回与 KTX 出口完全一致的拒绝码，零上游执行 | Hive 出口单元自动化 |
| SC-13 | **`lucy_explain_query` 门禁一致**：受保护源上调用 `lucy_explain_query` 且携带非法 `filters` 字段时，与 `lucy_query` 返回同一拒绝码，不泄露字段存在性 | 单元（`lucy_explain_query` 对照断言） |

### 4.2 B 组：REQ-030-016（拒绝码统一）

| 编号 | 验收项 | 判定方式 |
|---|---|---|
| SC-07 | 受保护 source 上调用 `ROW_POLICY_UNWRAPPED_TOOLS`（`entity_details`／`sl_validate` 及未来新增 unwrapped 上游工具；不含已由 `REQ-0278` 放行的 `lucy_read_source`／`lucy_freshness`），先命中 `UNSCOPED_METADATA_GATE_TOOLS` 时保持 `unscoped_metadata_requires_full_inventory` 优先级不变；进入纵深防御内层路径时**无论 Agent 是否被显式授予该工具**，各面 reason code 均为 `row_policy_requires_wrapped_tool` | 进程内自动化 ＋ 单元 |
| SC-08 | 非受保护 source 上未授予工具 → 仍为 `tool_forbidden` | 单元 |
| SC-09 | 浏览器面（行权限视图／预览路径）与 MCP 工具面在同一场景返回同一 reason code，且二者来自同一处服务端判定 | 单元（两侧读同一 `AclDecision.reason`） |
| SC-10 | 针对 `ROW_POLICY_UNWRAPPED_TOOLS`，既有单元合同测试与 e2e harness 在改动后断言**同一码**，无需按场景分叉（注：BY-06／BY-17 中涉及 `lucy_read_source`／`lucy_freshness` 的旧用例已由 `REQ-0278` S5｜v1.0 取代） | 既有测试全绿＋harness 对齐 |
| SC-11 | `tables:["*"]` 且不受行策略约束的 Agent（与 `REQ-0172` 宽角色 v2 边界一致）在受保护 source 上调 unwrapped 工具时，**拒绝码仍为 `tool_forbidden`**（现状不变，本条不介入归一） | 单元（`tables:["*"]` 角色组合断言） |

### 4.3 出口与不在出口

- 本条出口＝SC-01–SC-13 全部关闭。
- 客户端环境、Agent 路径、整库旅程、客户环境证据不在本条出口，按 `docs/governance/DEVELOPMENT.md`「证据等级门槛：本机 ＋ CI 即可」处理。
- **本条收口不表示可上线。**

---

## 5. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- `row_policy_predicate_field_not_allowed` — 机器 reason code（行权限 `row_policy_*` 命名空间）。对应既有「Row Policy」族的用户可见语义「行权限拦截」，**不新造用户可见译名**。须在 `webui/docs/00-product-terminology-standard.md` 的 reason code 表以及 `webui/server/proxy/inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode` 及中文反馈模板，`category = "input"`，不输出 `retry_same_request` 与同源替换提示，对齐 `REQ-0284` 统一错误信封与 `ADJ-004` Profile 派生）同步登记后方可实现。

目录不可用分支直接复用既有码 `field_exposure_unavailable`（已在 `inquiry-feedback.ts` 登记为 `governance`），不新增治理码；`row_policy_requires_wrapped_tool` 为既有码，本条只改其内层触发时机，登记信息不变。

---

## 6. Design System Compliance

### Referenced Specs

- `webui/docs/design-system/README.md`（Governance：状态与错误码呈现规则）
- `webui/docs/00-product-terminology-standard.md`（reason code → 用户可见文案映射）
- `webui/server/proxy/inquiry-feedback.ts`（`REQ-0284` 统一错误信封与 `ADJ-004` Profile 派生）

### What This Change Follows

- 本条不新增视觉模式、不新增组件、不改布局、不改交互。拒绝码到用户可见文案的映射沿用既有 reason code 表与 `inquiry-feedback.ts` 统一错误信封；新增一个 reason code 走既有登记流程，不新造文案。
- 本条不涉及浏览器窄屏或移动端表现。

### Exceptions (If Any)

- 无。

### Follow-up Needed

- 新增 reason code 需登记进 `webui/docs/00-product-terminology-standard.md` 与 `webui/server/proxy/inquiry-feedback.ts`（Plan S0/S2 前置项）。

---

## 7. 非目标

- 不改 KTX 上游源码；不改语义层 catalog 的「可绑定字段集合」口径（D5）。
- 不改服务端行策略绑定「已证明行级 overlay 派生列」的既有合同（D6，登记为残余）。
- 不改 `--pack row-policy` 的只读边界；不涵盖 forged forced 的处理口径（BY-05 归 debug）。
- 不改上游强制谓词未证明时的 `row_policy_upstream_unproven` 口径。
- 不新增行权限产品能力；本条只补门禁与统一码。

## 8. 已知残余

| 编号 | 残余 | 说明 | 归属 |
|---|---|---|---|
| RES-01 | 服务端行策略谓词可绑定「已证明行级 overlay 派生列」，该路径仍可能在上游语义编译阶段失败 | 属 `v2p5 §14.4` 既有合同；本条按 D6 不动 | 后续条目，待与 KTX 语义编译口径一并评估 |
| RES-02 | 客户端 `filters[]` 之外的谓词载体（`segments[]`、自然语言条件）未纳入字段级门禁 | ADR D-FP-07 明确它们永不成为强制谓词的一部分，风险面不同 | 后续条目 |

## 9. 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 字段级门禁误杀合法查询 | 物理列判定若与目录装载口径不一致，会把合法过滤拦掉 | 目录可读拆分与 `columns` 同源同口径（D5）；SC-03 合法对照必须通过 |
| KTX / Hive 双出口口径漂移 | 仅改 `acl.ts` 会导致 Hive 出口绕过 | 共用 `validatePredicateFieldsAgainstCatalog` 守卫函数；SC-12 锁死双出口一致 |
| 隐藏列与未知列拒绝码分裂 | `field-exposure.ts` 与本条分别返回不同码会产生存在性 Oracle | D3/D8 强制四类统一对外码与文案；SC-06 锁死 |
| 判定顺序前移改变既有拒绝码 | 工具级判定前移会影响未授予工具的既有码 | 仅对「受保护 source + unwrapped 工具」生效；SC-08 锁住其余路径 |
| 目录不可用导致大面积拒绝 | 目录装载失败即 fail-closed，可能拦住本来合法的查询 | 属运维配置故障，归 `governance` 类 `field_exposure_unavailable` 提示排查清单；SC-04 锁住 |

## 10. 出处

- 需求池与活跃台账：[`docs/backlog/README.md`](../backlog/README.md)（`REQ-030-013／016`）、[`0.30 需求池`](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md)
- 实跑证据：`inbox/e2e/final-rds-20261105/evidence/phase-on/security.json`（case `SEC-11-BY19`）
- harness 用例：[`scripts/e2e/security/row-policy-cases.mjs`](../../scripts/e2e/security/row-policy-cases.mjs)
- 上位合同：[`webui/docs/99-access-control-p1-row-policy-spec.md`](../../webui/docs/99-access-control-p1-row-policy-spec.md)、[`docs/access-control/adr-upstream-forced-predicate.md`](../../docs/access-control/adr-upstream-forced-predicate.md)

## 11. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.4-draft | 2026-12-19 | 按 [R2 对抗评审报告](../reviews/2026-12-19-req030-013-016-r2-adversarial-review.md) 完成全部 P0/P1/P2 修订（仍处 S1，待 R2 复核升 S2）：① 新增 D8 明确与 `REQ-0137` §3.5.3 双态衔接契约，并在 D3/SC-06 锁定隐藏列与度量/派生/未知列对外码及文案完全不可区分；② 将 D3 门禁覆盖范围扩展至 Hive 出口（`webui/server/hive/row-policy.ts`，新增 SC-12）与 `lucy_explain_query`（新增 SC-13）；③ 按 R5 契约将目录运维故障（`manifest_unavailable`／`catalog_capability_unknown`／空 catalog）拆分至既有 `governance` 类码 `field_exposure_unavailable`，审计保留两态归因（更新 SC-04）；④ 改用 `origin/main` 单主干口径，关联 `REQ-0172`（宽角色 v2），补齐 `架构对齐`、`受影响画像`、`夹具档与 MIP 分级` 三项主干治理必填节。 |
| v0.3-draft | 2026-12-19 | 维持 S1（待第 2 轮对抗式评审），完成三项跨 Spec 冲突条款对齐（`REQ-0278`／`REQ-0137`／`REQ-0284`）。 |
| v0.2-draft | 2026-11-07 | 并入 0.30 批次第 1 轮评审（形式合规 ＋ 事实性）并修订。 |
