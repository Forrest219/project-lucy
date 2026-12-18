# `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 本次优化计划版本 | v0.44.0（2026-12-18 委托人批准新立项并挂入 v0.44.0，推进至 S1） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0284 需求正文](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md)；[REQ-030-113 查询参数推断与歧义修复 Spec](lucy-20261214-query-argument-normalization-spec.md)；[REQ-0252 单一工具注册表与无感去代号 Spec](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)；[REQ-0212 纯明细同步索引引导 Spec](lucy-20261218-detail-query-sync-index-guidance-spec.md)；2026-12-18 Comate × Lucy 调用日志复盘（会话 `2b3d1e67`）；2026-12-18 v0.42 14 天生产日志复盘 × v0.43.0 升级 MCP 探查交叉汇总（v2.0） |
| 适用范围 | MCP Proxy 查询参数规范化（`lucy_query`、`lucy_explain_query`）、Tool Schema 描述及全量 MCP 错误返回信封 |
| 输出位置 | `docs/specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。2026-12-18 委托人批准挂入 `v0.44.0` 并起草 Spec 推进至 S1；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0284](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) |
| 关联合同 | [REQ-030-113](lucy-20261214-query-argument-normalization-spec.md)（单来源裸字段推断） · [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)（错误信封 `originLayer` 中性化） · [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md)（纯明细拒绝回执） |
| 测试台 | [UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE](../qa/uat/suites/orderby-alias-error-envelope/suite.md)（NOT RUN） |

## 闭口层级

- 层级：功能合同
- 本条承诺：① `lucy_query` 与 `lucy_explain_query` 支持在排序参数（规范 `order_by` 与别名 `orderBy`）的 `field` 中引用当前查询已声明的 `dimensions[].name` 别名（与 `measures[].name` 对齐），在代理规划层确定性还原为规范维度字段；别名还原接入既有授权链并固定在 `REQ-030-113` 单来源限定之前、`aclCheck` 之前执行，还原后的参数完整经过既有 ACL、护栏、明细规划与重校验，不绕过任何既有校验；② 补齐 `lucy_query` / `lucy_explain_query` Tool Schema 中关于 `orderBy` 与无度量明细约束的清晰描述；③ 消除 MCP 代理本地拦截与上游透传错误之间纯文本/JSON 混用，同时根治错误原因被吞（诱导盲目重试）、语法/能力限制误归类为“无访问权限”及拒绝响应附带全量连接/source 清单导致的上下文膨胀：在保留既有 `content[0].text` 可见文本与既有可信子树（`data.recovery` / `data.next_step` / `data.feedback` 等）的前提下，以加法合同在 `data` 中补齐缺失的统一结构化字段并执行载荷最小披露约束。
- 本条出口：SC-01–SC-10（均为后续验收设计，本次不执行）。
- 不在本条出口：单来源上下文下未限定裸字段的自动补全（归同列车 `REQ-030-113`）；修改下游 KTX 查询引擎语法；放宽任何表/列 ACL、行权限或字段暴露检查；纯明细发布权威与 WebUI 同步引导（归同列车 `REQ-0212`）。
- 上线关系：本条收口不表示可上线。

## 1. 背景与问题

2026-12-18 Comate × Lucy 会话日志（`2b3d1e67`）暴露出两类高频影响 AI 客户端首查成功率的契约缺口：

1. **`orderBy` 别名支持不对称**：
   - 序号 #05：`measures` 声明 `{"expr": "count(distinct ads_token_flow_path.doc_key)", "name": "单据数"}`，`orderBy` 写 `{"field": "单据数", "direction": "desc"}` 成功返回。
   - 序号 #06：`dimensions` 声明 `{"field": "ads_token_flow_path.flow_type", "name": "流程类型"}`，`orderBy` 写 `{"field": "流程类型", "direction": "asc"}`，却在耗时 2,214 ms 透传至下游引擎后报错 `ORDER BY field '流程类型' is not a recognized measure or dimension in this query`。
   - `lucy_query` 的 Tool Schema 仅笼统提示 `Use source-qualified measures, dimensions, filters, segments, and order fields`，未说明度量别名与维度别名的差异。
2. **MCP 错误信封格式分裂、归类失真与拒绝载荷膨胀**：
   - 同一次会话中，`ambiguous_field`（#07）返回结构化 JSON（`{"reason":"ambiguous_field","repair":...,"failureDimension":"用法与语义"}`），而下游透传错误（#06）与明细预检拒绝（#10–#25）返回纯文本 `MCP tool failed: ...`。客户端无法通过统一解析逻辑识别错误码、是否可重试（`retryable`）及修复建议（`repair`）。
   - 2026-12-18 `v0.43.0` 现场探查与 `v0.42.0` 14 天生产日志交叉复盘进一步暴露三类高频失真：① 不存在的字段（服务端日志明确 `Column '...' does not exist`）、不存在的 measure、measure 夹带写操作，服务端已有清晰原因却未被透传，返回统一变为“失败原因尚未确认…请重试同一请求”，直接诱导 Agent 原样盲目重试；② 原始 SQL 参数、measure 内子查询、跨连接引用字段、`entity_details` 被拒统一错报为“当前身份不具备…访问权限”；③ 上述拒绝响应每条均附带完整连接列表和全量 source 清单，造成严重上下文膨胀（生产 `entity_details` P50 载荷达 185.5 KB）。

## 2. 功能合同

### 2.1 `orderBy` 维度别名确定性还原

1. **解析范围与优先级**：
   - 仅作用于 `lucy_query` 与 `lucy_explain_query` 的结构化排序参数，同时覆盖规范参数 `order_by` 与别名参数 `orderBy`（`mcp-proxy.ts` 现有 tool schema 中两者并存、`instructions` 声明 `orderBy` 是 `order_by` 的别名；两者同时出现且内容冲突时沿用既有 fail-closed 拒绝规则，不新增放行）。
   - 构建当前查询的局部别名表（仅限当前请求，不跨会话猜测）：收集 `dimensions` 中所有显式非空 `name → field` 映射，以及 `measures` 中所有显式非空 `name` 集合。
   - 当排序项 `field` 精确匹配某个 `dimensions[].name` 且不与 `measures[].name` 同名冲突时：
     - **跳过跨表裸字段歧义扫描**（避免把已知局部维度别名误判为 `ambiguous_field`）；
     - 在授权检查与下游转发前，确定性还原为该维度声明的规范 `field`；若该维度声明的 `field` 本身是裸字段，还原后的排序字段与 `dimensions[].field` 一样按 `REQ-030-113` 规则参与单来源限定，二者限定结果必须一致；
     - 若维度声明含 `granularity`，保持与该维度项一致的排序绑定（现有 `orderByRef` schema 仅含 `field` 与 `direction`，本条不新增排序项参数字段，仅约束绑定跟随维度声明）。
   - **固定处理顺序（共享解析器，不得调换）**：`lucy_query` 与 `lucy_explain_query` 共用一个别名解析函数（`lucy_explain_query` 当前不经过 `lucy_query` 的护栏分支且本地返回，但同样经过 `inferSingleSourceQueryArgs` 与 `aclCheck`，必须走同一解析器），并严格按以下既有管线顺序执行：
     1. 形状与安全校验（既有 `invalidLucyQueryShapeReason` 等；不合法形状先拒绝，不进入别名解析）；
     2. **别名解析**：构建局部别名表、检测冲突并确定性还原 `order_by` / `orderBy` 各项的 `field`（命中别名的排序项打标，供后续步骤识别）；
     3. `REQ-030-113` `inferSingleSourceQueryArgs` 单来源限定：**必须在别名还原之后运行**（该函数会对裸字段 `order_by` / `orderBy` 直接加 `sourceName.` 前缀，若先于别名解析会把别名改写成 `source.别名` 而使还原失效）；已还原为规范字段的排序项与其他字段引用一样参与正常限定，未解析的排序项不会被「裸字段补全」成 `source.别名`；
     4. `aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs)`：对**还原后**的参数执行表/列 ACL 与授权绑定；
     5. ACL 通过后的既有规范化（如 `REQ-0263` `normalizeSchemaPrefixedFieldRefs`）照常作用于还原后的引用；
     6. `applyLucyCallGuard`：别名命中的排序项跳过跨表裸字段歧义扫描，其余跨表歧义与度量护栏规则不变；
     7. `sharedCatalogCurrent` 重校验、撤销屏障与（重验路径上的）`beforeSourceInference` 原始拼写复查：若目录代次更新导致还原依据或可见性变化，按既有规则重算或拒绝（不得使用过期目录中的别名表继续放行）；
     8. 行策略、字段暴露与明细规划（以还原后的引用为准；`planLucyDetailQuery` 及转发前的 `detailGrainViewIsCurrent` 复检不变）；
     9. 下游转发与审计：审计同时记录原始排序摘要与规范化（含别名还原）后的排序摘要。
   - 该固定顺序为硬约束：别名还原**不得**晚于 `inferSingleSourceQueryArgs`，也不得晚于 `aclCheck`、`applyLucyCallGuard` 或明细规划。
2. **冲突与异常的确定性拒绝**：
   - 若同一查询内 `dimensions[].name` 与 `measures[].name` 存在同名冲突且被 `order_by` / `orderBy` 引用，或 `dimensions` 内重复声明同一 `name` 且指向不同 `field`，在代理层直接拒绝（`reason: "ambiguous_order_by_alias"`，`failureDimension: "用法与语义"`），提示改用全限定字段名或消除重复别名，零下游转发。
   - 若排序项 `field` 既不是规范字段、也不在当前查询的维度/度量别名集合内，在代理层或上游失败归一化阶段返回明确 `reason: "invalid_order_by_field"` 与可用字段/别名修复提示，避免盲目透传 2 秒后返回模糊纯文本。
3. **授权零放宽**：
   - 别名还原只改变引用表达，不授予任何权限；还原后的 `source.field` 必须完整经过表/列 ACL、行策略、字段暴露与明细粒度校验，且这些校验都以还原后的参数为输入；最终下发的执行参数是还原并经既有管道处理后的参数，不是未还原的原始参数。
   - 回归必须覆盖「别名指向无权或未暴露字段」仍被拒绝（SC-05）。
   - 审计记录保留原始 `order_by` / `orderBy` 摘要与规范化后排序摘要。

### 2.2 Tool Schema 描述补全

- 在 `lucy_query` 与 `lucy_explain_query` 的 `description` 及 `orderBy` 属性描述中明确说明：
  - `orderBy[].field` 可写规范字段名（`source.field`）、`measures[].name` 别名或 `dimensions[].name` 别名；
  - 维度字段本身仍要求 `source.field`（除非满足 `REQ-030-113` 单来源自动限定）；
  - 无度量纯明细查询受已确认发布代次与行级字段暴露约束。

### 2.3 MCP 错误信封一致性（加法合同）

1. **保留既有可见文本与可信子树（不做破坏式重建）**：
   - 所有 `isError: true` 的 MCP `tools/call` 响应继续通过既有 `jsonRpcToolResult` / `renderFailureBody`（`inquiry-feedback.ts`）路径生成，保留：
     - `content[0].text` 的既有可读文本与中文三段式反馈，包括 `Access denied:` / `Invalid arguments:` 等既有前缀（既有客户端依赖这些文本与子串，不得整体替换为裸 JSON 或其它格式）；
     - 既有可信子树 `data.recovery`、`data.next_step`、`data.feedback`（含脱敏后的 `retryable` / `traceId` / `userAction`）、预算续问凭证（`continuable`、`next_step` 等）、部分结果字段，以及既有 `data.reason` 等机器理由码；
     - JSON-RPC 承载选择（既有 HTTP 200 + `result.isError: true` 或既有 `error` 载体）不变。
   - 不得以「每个错误只保留 7 个字段」的方式重建响应；不得覆盖或改写 `applyFailureFeedback` 已投影的 `recovery` / `next_step` / `feedback` 语义。
2. **在 `data` 中加法补齐统一结构化字段**：
   - 代理层本地拦截（鉴权、护栏、参数校验、明细预检）与上游执行引擎失败的归一化结果，在 `result.data` 中**补齐缺失的**统一字段（已存在同名可信字段时保留既有值，不覆盖）：
     - `reason`：稳定机器错误码（如 `ambiguous_field`、`ambiguous_order_by_alias`、`invalid_order_by_field`、`field_exposure_unavailable`、`upstream_query_error`）；沿用既有 `publicFailureCode` 归一化与公开码表；
     - `message`：面向人类/Agent 的简洁可读说明（脱敏，不含内部路径、堆栈或未授权表名/列值）；缺失时从既有可见文本的脱敏摘要派生；
     - `repair`：可执行修复建议（无安全修复动作时明确指出需联系管理员/治理方或调整查询形态，不编造未授权工具名）；
     - `retryable`：布尔值（区分改参可重试 vs 环境未就绪不可盲试）；缺失时须与既有 `data.feedback.retryable` / `next_step.retryable` / `recovery` 保持自洽，沿用 `inquiry-feedback.ts` 既有冲突判定（不得出现 `retryable: true` 与「明确不建议重试」并存的矛盾组合）；
     - `failureDimension`：沿用既有分类口径 `"用法与语义" | "参数不合法" | "系统可用性"`（`query-guardrails.ts` `LucyCallFailureDimension`；授权拒绝按既有 `feedback.category` 对应维度归类，不新增第四个枚举值）；
     - `traceId`：同次调用追踪号（camelCase，**不使用** `trace_id`），与 `feedback.traceId` 同源；
     - `originLayer`：中性化来源层标识，取值遵循 `REQ-0252` 落地后的公开层名表；在 `REQ-0252` 合入前不得输出内部模块代号（可用既有中性值，不泄露 `mcp-proxy` 等实现名）。
   - 新错误码（`ambiguous_order_by_alias`、`invalid_order_by_field`、`invalid_field_reference`、`invalid_measure_reference`、`write_operation_forbidden`、`raw_sql_forbidden`、`subquery_in_measure_forbidden`、`cross_connection_reference_forbidden`、`upstream_query_error`）必须登记到 `inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` 与公开码表（`KNOWN_CODE_PREFIXES` / `publicFailureCode`）并有对应单测；未登记码不得出现在公开信封中。
3. **上游纯文本错误归一化与原因透传（禁止吞因诱导重试）**：
   - 当下游执行引擎返回纯文本或确定性校验错误（如 `ORDER BY field '...' is not a recognized measure or dimension in this query`、`Column '...' does not exist`、不存在的 measure、measure 夹带写操作等）时，代理层在既有失败最终化路径上：保留脱敏可读文本，并在 `data` 中按映射表补齐统一字段，**严禁**吞掉已有明确原因并退化为“失败原因尚未确认…请重试同一请求”文案。
   - 确定性请求错误映射原则：未知排序字段 → `invalid_order_by_field`；不存在列/维度 → `invalid_field_reference`；不存在度量 → `invalid_measure_reference`；写操作夹带 → `write_operation_forbidden`。上述四类必须设定 `retryable: false`（需修改请求后再试，不得原样重试），`failureDimension` 归入 `"用法与语义"` 或 `"参数不合法"`，并在 `repair` 中给出明确修改指引；仅真正属于不可识别/瞬时上游故障的错误才归入 `upstream_query_error`；上游原文只进审计。
   - 上游透传值必须继续经既有白名单脱敏（`scrubUpstreamValue` / 公开枚举白名单）：上游返回的未知 `reason`、`owner`、`action`、`executionStatus` 等枚举外值会被丢弃或回落为既有安全值（如 `unknown`），不得直接把上游字段原样复制进统一字段。
4. **错误归类诚实性（区分真实权限拒绝 vs 能力/语法限制）**：
   - 原始 SQL 参数禁用（`raw_sql_forbidden`）、measure 内写子查询（`subquery_in_measure_forbidden`）、跨连接引用字段（`cross_connection_reference_forbidden`）以及只读策略写操作拦截（`write_operation_forbidden`）属于**能力/语法/护栏限制**，其 `data.reason`、`data.failureDimension`（`"参数不合法"` / `"用法与语义"`）与 `message` / `repair` 必须按真实原因诚实表述，**不得**统一错报为“当前身份不具备…访问权限”。真实权限拒绝（如无连接/表/列/工具权限）继续沿用既有权限拒绝码与文案，两类语义清晰分离。
5. **拒绝响应最小披露与载荷瘦身（禁止附带全量清单）**：
   - 所有 `isError: true` 拒绝响应（覆盖 `lucy_query`、`lucy_explain_query`、`entity_details` 及其他 MCP 工具拒绝）**严禁**在文本或 `data` 中附带全量连接清单或全量 source 列表；仅允许返回与当前报错直接相关的脱敏最小上下文或引导按需调用目录工具，单条错误响应 `data` 载荷预算控制在 **≤ 4 KB**（既有 `REQ-030-113` 多源歧义受控修复示例按既有上限裁剪，不回退为全量目录倾倒）。
6. **兼容与安全**：
   - 既有读取 `content[0].text` 的调用方保持可解析（真实权限拒绝与参数错误的既有前缀保留）；读取 `result.data` 的新调用方可通过新增字段获得稳定机器码、修复建议与追踪号；两种读取方式并存，不破坏任何一方。
   - 不泄露未授权表名、列值、内部路径、堆栈或凭据；不改变 `result.isError` 的判定与 HTTP 状态选择。
   - 既有回归测试（`detail-recovery`、明细发布/权限相关单测、`mcp-proxy-acl`、`inquiry-feedback` 既有用例）需按加法字段更新断言，保留预算续问、未知执行状态与反馈冲突判定等回归。

## 核心流程（伪代码）

```text
function callSemanticQuery(toolName, req, permissions, catalog):
  // 1. 形状与安全校验（既有，固定在最前）
  if !validLucyQueryShape(req): return respondInvalidArguments(...)

  // 2. 别名解析（lucy_query 与 lucy_explain_query 共用；必须在单来源限定之前）
  aliased = resolveOrderByDimensionAliases(req)   // 覆盖 order_by 与 orderBy
  if aliased.conflict:
    return respondStructuredFailureAdditive({
      reason: "ambiguous_order_by_alias",
      failureDimension: "用法与语义",
      repair: "排序别名同时命中维度与度量或存在重复别名，请改用全限定字段名 source.field。",
      retryable: false
    })   // 仅补齐 data 统一字段，保留既有 content[0].text 与 feedback/recovery/next_step

  req = aliased.args  // 已还原：dimensions[].name 别名 -> 该维度声明的规范 field；命中项打标

  // 3. REQ-030-113 单来源限定（在还原之后；已还原的规范字段照常参与限定）
  req = inferSingleSourceQueryArgs(permissions, req)

  // 4. ACL 对还原后的参数执行（零放宽）
  decision = aclCheck(identity, toolName, req, bindMcpAuthorizationRefs)
  if !decision.allowed: return respondStructuredFailureAdditive(decision)   // 加法信封

  // 5. 既有 ACL 后规范化（如 REQ-0263 schema 前缀规范化）
  req = normalizePostAclRefs(req)

  // 6. 护栏：别名命中的排序项跳过跨表裸字段歧义扫描
  guard = applyLucyCallGuard({ toolName, args: req, visibleGrant, catalog })
  if guard.action == "stop": return respondStructuredFailureAdditive(guard.denial)  // 加法信封
  req = guard.args

  // 7. 目录/撤销重校验：目录代次变化则按既有规则重算或拒绝
  if !sharedCatalogCurrent(): return revalidateSemanticRead({ strictOnly: true })

  // 8. 行策略 / 字段暴露 / 明细规划与执行视图复检（以还原后引用为准）
  prepared = planLucyDetailQuery(req, ...)  // 仅 lucy_query
  if prepared.denyReason: return respondInvalidArguments(...)
  if !detailGrainViewIsCurrent(req.view): ...

  // 9. 转发；上游错误在既有最终化路径做加法归一化
  upstream = forwardToUpstream(req)
  if upstream.isError:
    return finalizeUpstreamFailureAdditive(upstream, req.traceId)
  return upstream.result

function finalizeUpstreamFailureAdditive(envelope, traceId):
  // 保留 envelope.result.content[0].text 可读文本与 data 中既有可信子树
  // （recovery / next_step / feedback / 预算续问凭证 / 部分结果）
  data = envelope.result.data ?? {}
  data = mergeMissingFields(data, {
    reason: mapUpstreamReasonOr("upstream_query_error"),
    message: sanitizedSummary(envelope.result.content[0].text),
    repair: repairForReason(reason),
    retryable: consistentRetryable(data, reason),
    failureDimension: "系统可用性",
    traceId: traceId,                // camelCase；不使用 trace_id
    originLayer: publicOriginLayer() // 遵循 REQ-0252 公开层名表，不输出内部代号
  })
  envelope.result.data = data
  return envelope
```

## 3. 验收场景（设计期，本次不执行）

| 场景 | 验证要点 |
|---|---|
| SC-01 中文/英文维度别名排序 | `dimensions` 声明 `name: "流程类型"`，`orderBy` 引用 `"流程类型"`，代理层还原为规范字段并成功返回正确排序结果 |
| SC-02 维度与度量混合别名排序 | 同一查询中 `orderBy` 同时引用 `dimensions[].name` 与 `measures[].name`，查询与 `explain` 均成功 |
| SC-03 与 `REQ-030-113` 协同（顺序锁定） | 单来源下维度声明为裸字段时，先完成别名还原再做 `REQ-030-113` 单来源限定（不得把别名补全成 `source.别名`）；`orderBy` 引用其 `name` 别名最终解析为 `source.field`，不误报 `ambiguous_field` |
| SC-04 别名冲突确定性拦截 | 维度别名与度量别名同名或重复维度别名被 `orderBy` 引用时，代理层零下游转发即返回 `ambiguous_order_by_alias` 结构化信封 |
| SC-05 授权零放宽 | 指向无权字段或未暴露字段的维度别名在还原后仍被 ACL / `field_not_exposed` 拦截 |
| SC-06 上游纯文本错误信封归一化（加法） | 模拟下游返回纯文本校验/执行错误，MCP 响应保留既有 `content[0].text` 可读文本与既有 `data.recovery`/`data.next_step`/`data.feedback` 子树，同时在 `data` 中补齐 `reason`/`message`/`repair`/`retryable`/`failureDimension`/`traceId`/`originLayer`（camelCase，无 `trace_id`），未知上游码回落为 `upstream_query_error` |
| SC-07 本地与上游错误信封同构（加法） | 抽检 `ambiguous_field`、`invalid_order_by_field`、`field_exposure_unavailable` 与上游错误，均有同一组统一字段且互不覆盖既有可信子树；无裸文本泄露、无内部模块代号，既有真实权限拒绝与参数错误的文本前缀及预算续问凭证保持可解析 |
| SC-08 Schema 描述一致性 | `tools/list` 返回的 `lucy_query` / `lucy_explain_query` 描述准确反映 `orderBy` 别名规则与约束 |
| SC-09 已知原因透传与错误归类诚实 | 构造不存在字段（`Column '...' does not exist`）、不存在 measure、measure 夹带写操作、原始 SQL 参数、measure 内子查询、跨连接引用 6 类夹具：前 3 类透传对应脱敏原因码与 `retryable: false`，绝不返回“失败原因尚未确认…请重试”；后 3 类按能力/语法限制归类，绝不误报“当前身份不具备访问权限”；写操作均被拒且底层数据零变更 |
| SC-10 拒绝响应最小载荷（禁附全量清单） | 抽检原始 SQL、子查询、跨连接引用与 `entity_details` 被拒响应：文本与 `data` 均不包含全量连接清单或全量 source 列表，且单条错误响应 `data` 载荷 ≤ 4 KB |
