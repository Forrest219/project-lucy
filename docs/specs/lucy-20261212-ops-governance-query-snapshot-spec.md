# 治理统计查询来源解析与快照绑定 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品功能合同／v0.2-draft |
| 日期 | 2026-12-18（v0.2-draft 评审修订；初稿 2026-12-12） |
| 稳定 ID / 台账号 | REQ-0230／无 |
| 优先级 | P1（沿用需求池；建议优先核实，是否升 P0 待委托人裁定；不入既有核心分母） |
| 目标版本 | v0.45.0（本次套件设计计划；影响版本仍待运行复核，不自动挂入 v0.42.0） |
| 阶段 | S1 |
| 状态 | S1｜v0.2-draft 草案；已按 2026-12-18 评审修订；终稿未确权；未获开发授权 |
| 授权边界 | 本轮仅文档、只读代码与历史证据核对；不得改运行代码、私有连接配置或 KTX 上游源码 |
| 架构对齐 | MCP §6.3 · 治理面 §2 · AUTH-06 · AR-04 · ADJ-001 · ADJ-002 |
| 需求正文 | [REQ-0230](../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) |
| 配套 | [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [UAT](../qa/uat/suites/ops-governance-query-snapshot/suite.md) · [起草核查记录](../reviews/2026-12-12-req0230-draft-evidence-review.md) · [评审记录](../reviews/2026-12-18-req0230-spec-suite-review.md) |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；2026-12-18 委托人授权直接修订 Spec 套件；仅文档、不实现、不构建镜像、不执行 UAT；原阶段、历史证据与独立授权保持 |

## 闭口层级

- 层级：功能合同
- 本条承诺：合法的单一治理投影源 `lucy_query`，无论显式给出来源还是使用现有受支持的限定字段引用，都只读取本次绑定的一代治理快照；无法安全绑定时明确失败并给出可执行下一步，不静默返回底表统计。
- 本条出口：SC-01–SC-13；独立夹具真值、真实 Docker 中的纯 MCP 直连、局部故障与并发验证，以及本路径性能对照。
- 不在本条出口：整库旅程、完整 Agent 答题路径、跨模块或系统级故障演练、发布证据等级；O1／O2／O9 和全量 `ops-askable` 由发布取证另行登记。
- 上线关系：本条收口不表示可上线。

## 1. 问题与证据边界

| 证据层 | 已知事实 | 能证明的边界 |
|---|---|---|
| 2026-12-09 隔离 lab 历史观察 | 9 个 Agent 的实例，不带 `sourceName` 的 `ops_agents.agent_count` 曾返回 0、18、27、36；带来源返回 9；Agent 曾引用 27／36 个 Agent 与 24／32 个可用 Token（真值 9／8） | 见 [REQ-0223 附录二观察 7](../backlog/entries/REQ-0223-data-qa-regression-gate.md#附录二中文检索与-ops-套件首轮发现2026-12-09同样是观察不是已确权缺陷入池--开发授权) 与需求正文；不是本稿执行的新跑次，也不是客户实例结论 |
| 当前分支只读核查 | `mcp-proxy.ts` 的治理预处理只从 `sourceName`／`source_name`／`source`／`table` 取源，`isOpsEvidenceGovernanceSource(sourceName)` 才触发物化和 `snapshot_id` 注入；仅字段前缀无法进入此分支 | 来源识别与绑定漏口已由代码确认；统计数值仍须真实入口复测 |
| 存储机制 | 各代行带 `snapshot_id`；指针在进程内，TTL 为 60 秒；物化成功后才切指针，旧代行可留在 SQLite 中；没有过滤的读取可能聚合多代 | 多代叠加机制有代码依据；GC 的实际清除效果与每次错数的因果链待运行核实，不能写成已逐次证明 |
| 现有自动回归 | `O-nosource:*` 在任何显式源查询之前读取裸查询，再与带来源的产品结果比较；三源历史基线为 FAIL | 可复用事故形状；两个产品读数相等不足以证明正确，必须补独立真值 |

当前治理源名单以 `webui/server/ops-evidence/contract.ts` 的 `OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES` 为准，不把旧流水源或目录中的全部 ops 源一并宣称已证受影响。原事故三源为 `ops_agents`、`ops_question_kpi_agents`、`ops_table_adoption`；其余治理源纳入回归覆盖，不能倒写为已有逐源错数证据。

### 影响版本核查

| 对象 | 当前证据 | 待办 |
|---|---|---|
| 2026-12-09 lab 工作区镜像 | 历史运行观察已记录；当时称 v0.40.0 同源构建，未在本轮重新绑定完整镜像指纹 | 补镜像 ID、Git SHA、dirty、KTX 版本与配置摘要；缺项显式记录 |
| `v0.25.0`／`v0.30.0`／`v0.35.0`／`v0.40.0`／`v0.41.0`／`v0.41.1` | 静态包含引入提交 `b7a29f12`；其中 v0.40.0、v0.41.0、v0.41.1 已直接核对仍为显式来源条件 | 仅为静态暴露候选；逐版运行与镜像绑定未做，不宣称这些版本全部已实证错数 |
| 当前 `lucy-v0.42` | 同一漏口仍在当前代码 | 开工前取改前 Docker 基线 |
| 本机 `debug-main` 及客户实例 | 未与本次证据绑定实际镜像 digest／commit，未本轮运行验证 | 保持未知；若另有核查授权，再只读核验；不把客户环境作为本条 Docker 功能验收前置 |

## 2. 范围与部署实况

本合同覆盖 Lucy Proxy 上的 `lucy_query`，有效连接为 `lucy-ops`、目标为治理投影源的查询；目标客户端是纯 MCP（含无 WebUI 管理账号、无宿主 attestation 的客户端）。现有工具名、角色授权和 `gov.*` 口径沿用既有合同。连接参数沿用当前支持的 `connectionId`／`connection_id`／`connection` 归一化，不另造第二套连接解析。

本条不新增 MCP 工具、WebUI 页面或导航，不改业务连接查询语义，不新增跨治理源 join，不改变 60 秒 TTL／新鲜度承诺，不重做快照算法或 GC，不修改 KTX 源码。REQ-0223 观察 9（连接名可见范围）与观察 10（Agent 二手陈述的快照滞后）不由本条顺带裁定。REQ-0235 的 ops-evidence readiness 修复仍由其自身合同负责；若运行前置失败，如实记阻塞，不静默放宽就绪门禁。

## 3. 行为合同

### D1 唯一来源解析

1. 先按现有 `parseAndStripGovFilters` 分类、校验 `gov.*` 控制项（含名单、类型与互斥），只从剥离控制项后的查询采集来源引用；未知 gov 字段不能静默忽略。来源确定后再执行其治理／legacy 适用性检查，保留非 lucy-ops／legacy 源禁用 gov 的既有边界。治理绑定必须使用严格 `(connectionId, sourceName)` 解析，保留未解析引用；不得直接复用 `extractTables`／`addTableRefsFromText` 的 permissive 文本扫描，也不得使用 `resolveSourceEntry`／`lookupReverse` 的全局唯一回退。`collectCanonicalSourceKeys` 仅可作为 ACL 侧参考，治理绑定必须使用 `resolveCanonicalSourceKey` 或等价的严格作用域解析；不得新写任意 SQL 正则来猜来源。
2. 显式来源四别名与三个连接别名必须全部核对：省略允许；多个别名归一为同一规范源／同一连接允许；互相冲突、空白或类型非法按现有参数校验／本条冲突错误拒绝，禁止只取第一个然后忽略其余。在本条 `lucy-ops` 判定路径上，三个连接别名必须全部归一为同一连接：全部为 `lucy-ops` 才进入本条；全部为同一非 `lucy-ops` 连接才按既有路径处理；任一别名与其余不一致（含一个 `lucy-ops`、一个其他连接）时按 `invalid_arguments` 拒绝，不得 first-alias 进入任一连接。
3. 正式引用范围与错误优先级：
   - 正式来源位：`sourceName`／`source_name`／`source`／`table`；`measures` 字符串（`source.measure` 或显式源下的未限定 measure）；`measures[].expr` 仅当可证明为单一来源字段引用；`dimensions[].field`；平铺结构化 `filters` 的 `field`（`value`／`values` 是比较字面）；`filters` 字符串仅接受 `field op literal` 且用 `parseFilterStringField` 取左侧字段；`segments` 字符串数组只按现有 segment 名称语法处理，若现有语法允许来源限定则只取可证明的 segment 名称，不扫描 segment 表达式文本；`order_by`／`orderBy` 对象的 `field`。
   - 非正式载体：`where`／`filter`、`joins`／`join`、`having`、`groupBy`／`group_by`、`sort`／`sorts` 不作为来源位。治理解析必须忽略这些载体，不得据其文本推断来源；若既有 `validateLucyToolArgs`、`FORBIDDEN_QUERY_SHAPE_KEYS` 或 row-policy 形状门禁拒绝，直接返回原错误码，不得改写成 `ops_governance_*`。
   - 字符串筛选无法证明来源或合取语义（含 `OR`／`AND`、注释、任意 SQL 片段）时，返回既有 `invalid_arguments` 形状错误，并给平铺结构化筛选重试示例；`measures[].expr` 若不能证明为单一来源字段引用，同样按 `invalid_arguments` 拒绝。不得扫描字面值、注释、展示标签或任意表达式文本推导来源。
   - 解析位置覆盖不表示该字段单独就能构成合法查询；仅排序请求仍遵守现有 query shape／明细 anchor 规则。不新增嵌套 filter／OR 对象、`having`／`joins`／`groupBy` 等执行能力；未支持形状沿用既有校验错误，不能借未解析表达式绕过治理绑定。
4. 省略来源而所有正式引用可唯一解析到一个治理源：自动补规范 `sourceName`，进入与显式来源完全相同的快照路径。显式源与字段引用必须一致；显式合法源下的既有未限定字段，按该源解析后保留支持。
5. 多治理源、治理与其他源混用或涉及治理源的跨连接引用不在本条执行范围，必须在上游执行前拒绝；不任选第一个、不拆成多次后相加。union 后每个规范键的 `connectionId` 必须等于请求连接；任一键跨连接即按 `ops_governance_multi_source_unsupported` 拒绝，不得使用全局唯一回退。完全无法确定来源时，在 `lucy-ops` 上不得落入无绑定治理底表读取。引用及显式源已完全解析且全部为既有非治理 ops 源时，先转回原查询裁决，再由既有规则处理其单源／多源与 gov 适用性，不借本条新增 legacy 单源门禁。
6. 引用解析失败不得当成空集合继续执行。新增错误只作用于本条 `lucy-ops` 路径，不据此提高业务连接全局门槛。

### D2 快照约束不可省略

确定治理源后，沿用预解析的 `gov.*` 控制项并完成源适用性校验，以相同窗口、trust、focus、row filters 与版本键调用 `rebuildGovernanceSnapshotAtomic`，把本次返回的 materialization ID 作为唯一读绑定。省略／显式来源必须生成等价 query key，不能因来源表达方式不同多建一套语义。

注入的 `${sourceName}.snapshot_id = boundId` 必须是查询的顶层合取约束，覆盖查询实际执行的全部分支；原业务筛选保留。不得因 `OR` 嵌套、已有 filters 或后续适配改写而变成可选条件。实现必须在最终上游参数上断言该合取约束仍存在；断言失败按 D3 失败关闭，不得执行。用户提供的内部 `snapshot_id` 字段不得替换服务端绑定：客户端在 `measures`、`dimensions`、`filters`、`segments`、`order_by`／`orderBy` 任一位引用 `snapshot_id`（限定或未限定）均拒绝，返回可执行的删除该字段重试指引，不提供“指定历史代”能力。错误响应和结果不得回显客户端提供的 `snapshot_id` 或内部 materialization ID。不得静默返回 0 掩盖两个代号的冲突。

既有 ACL、只读与字段约束仍生效，规范化补源不是授权。拒绝提示只使用当前身份可读的来源信息，不泄露其他源或内部物化 ID。

### D3 失败、恢复与生命周期

- 物化、绑定、注入、快照合取断言、执行前校验任一步失败，均不得回退为无快照查询、旧代汇总或伪造成功 0。绑定成功后，成功、注入失败、断言失败、执行前校验失败、取消、错误和响应关闭任一路径都必须释放绑定；实现用 `try/finally` 包住 bind／inject／assert／execute，释放注册不得晚于 bind。快照链失败沿用 `OPS_EVIDENCE_GOVERNANCE_UNREADY`；既有 ACL 拒绝、参数形状错误和 row-policy 拒绝保留原错误码，不得映射为快照不可用。内部异常脱敏并写既有审计。
- 成功且真实空集合可返回 0，但须来自成功绑定的快照，独立空夹具证明。不得把所有 0 机械改成报错。
- 缓存复用遵守既有 query key 和 TTL；新代发布不改变在途查询已绑定的行集。覆盖同进程并发、不同窗口／focus、响应关闭／取消／错误后的绑定释放，保证不误删活跃代、不串读。
- 本次仅修复来源识别与绑定漏口；以清空底表、强制单代、缩 TTL、重启或 instructions 要求 Agent 永远手写 `sourceName` 作为唯一修复均不满足合同。历史垃圾清理的另行优化不成为本条隐藏工程范围。

### D4 错误信封与纯 MCP 下一步

使用现有 MCP 工具错误信封（`isError=true`）；以下为本稿拟新增稳定原因码，不更改 HTTP／JSON-RPC 传输约定。四个新原因码必须加入 `LUCY_FIXED_CODE_PREFIXES` 与审计原因允许列表；`publicFailureCode` 保留前缀；`inquiry-feedback.ts` 映射 category／origin。实现时同时登记现有审计原因映射与脱敏规则，不能只有文案而无原因码。

| 原因码 | 触发 | 可执行下一步 |
|---|---|---|
| `ops_governance_source_unresolved` | 连接已确定为 lucy-ops，来源或字段无法证明 | 用 `lucy_read_source` 核对本身份可见的目标源，使用明确 `sourceName` 与其真实字段重试；解析器内部异常另按内部错误记录，不伪装成用户拼错 |
| `ops_governance_source_conflict` | 显式来源别名或连接别名互相冲突，或与引用冲突 | 保留一个目标源／连接，统一字段前缀；给出以本身份已验证可读来源组成的最小请求示例 |
| `ops_governance_multi_source_unsupported` | 多源或跨连接 | 分别按单一来源查询并保留各自口径；不提供自动合计 |
| `ops_governance_snapshot_filter_forbidden` | 客户端在 `measures`／`dimensions`／`filters`／`segments`／`order_by` 任一位引用内部 `snapshot_id` | 删除该字段引用、保留业务字段后重试，由服务端绑定当前快照 |
| `invalid_arguments`（既有） | 字符串筛选或 `measures[].expr` 不是可证明来源与合取语义的形状 | 改为平铺结构化筛选，或使用明确 `sourceName` 与单一来源字段引用后重试 |
| `OPS_EVIDENCE_GOVERNANCE_UNREADY`（既有） | 快照准备／绑定失败 | 说明暂时无法取得治理快照；恢复前置后重试同一请求，不需更换身份或创建 WebUI 账号；不得建议无绑定绕过 |

最小成功请求（字段须由夹具及真实元数据确认）：

```json
{"connectionId":"lucy-ops","measures":["ops_agents.agent_count"]}
```

等价显式请求：

```json
{"connectionId":"lucy-ops","sourceName":"ops_agents","measures":["ops_agents.agent_count"]}
```

## 核心流程（伪代码）

```text
on lucy_query(normalizedArgs, identity):
  conn = existingCanonicalConnection(normalizedArgs)
  if conn != lucy-ops:
    return existingQueryPath(normalizedArgs, identity) # 保留既有非ops禁gov规则

  if existingShapeGateRejects(normalizedArgs, identity):
    return existingShapeError(normalizedArgs) # 非正式载体/row-policy 错误优先于来源解析
  gov = parseAndStripGovFilters(normalizedArgs.filters, conn, sourceNotYetResolved)
  if gov.error: return existingGovFilterError(gov)
  sourceArgs = withFilters(normalizedArgs, gov.rowFilters)
  explicit = inspectAllSourceAliases(sourceArgs, committedSourceMap)
  refs = collectStrictSourceRefs(sourceArgs, committedSourceMap)
  # 引用仅来自正式语法字段；不扫 value/values、measure 表达式文本或非正式载体
  if explicit.invalid: return existingArgumentValidationError(explicit)
  if explicit.conflict:
    return toolError(source_conflict, roleScopedRetryExample)
  if explicitAndRefsFullyResolved(explicit, refs)
     and allSourcesAreLegacyOps(explicit, refs):
    return existingQueryPath(normalizedArgs, identity) # 保留legacy禁gov及原多源裁决
  if explicitVsRefsConflict(explicit, refs):
    return toolError(source_conflict, roleScopedRetryExample)
  if refs.unresolved or not sourceCanBeProven(explicit, refs):
    return toolError(source_unresolved, roleScopedReadAndRetry)
  if union(explicit, refs).some(key.connectionId != normalizeConnection(conn)):
    return toolError(multi_source_unsupported, splitBySourceInstruction) # 跨连接严格拒绝
  if union(explicit, refs).canonicalSourceCount != 1:
    return toolError(multi_source_unsupported, splitBySourceInstruction)
  source = uniqueCanonicalSource(explicit, refs)
  if source not in governanceRegistry:
    return existingQueryPath(normalizedArgs, identity)

  validateGovApplicability(gov, conn, source) # 未知控制项早已在采集引用前拒绝
  args = withCanonicalSourceName(sourceArgs, source)
  enforceExistingAuthorizationAndQueryValidation(args, identity) # 不新增权限
  if clientSuppliedInternalField(args):
    return toolError(snapshot_filter_forbidden, removeFilterAndRetry)
  try:
    bound = rebuildGovernanceSnapshotAtomic(gov.window, gov.trust, gov.focus,
                                            gov.rowFiltersDigest, currentVersions)
    bind = bindGovernanceMaterialization(requestScopedBindId, bound.materializationId)
    try:
      args = AND(args, source.snapshot_id == bound.materializationId)
      assertSnapshotConjunctSurvivesAdaptation(args)
      return existingAuthorizedQueryExecution(args, identity)
    finally:
      releaseBindOnCompletionErrorOrCancellation(bind)
  catch snapshotPreparationOrBindingError:
    return toolError(OPS_EVIDENCE_GOVERNANCE_UNREADY, retryAfterRecovery)
```

以上为语义顺序，不要求把既有 ACL 调用物理复制到另一处。实现 Plan 须证明现有鉴权、适配与执行链仍覆盖最终参数，且错误分支没有提前返回成功结果。

## 4. 验收标准

| 编号 | 可打假的判据 | 验证面 |
|---|---|---|
| SC-01 | 原事故三源分别以无快照冷夹具首次发省略来源请求，结果等于预先冻结的独立真值；不得先显式查询暖机。另验真实空集合的合法 0 | Docker 纯 MCP＋独立配置／审计种子 oracle |
| SC-02 | 至少三代旧行并存、不同代真值变化时，裸／显式请求各自只读所绑定代；同卷进程重启后仍正确；不以两个产品读数相等代替真值 | Docker＋持久行只读证据 |
| SC-03 | 四 source 别名、三个 connection 别名、已有 gov 窗口／trust／focus／行筛选及同 key 缓存语义，裸／显式逐值等价；同 key 在 TTL 内复用同一 materialization、跨窗口／focus 不误复用、TTL 后新代可读；全治理注册名单各有一个合法单源查询对照 | 解析单测＋Docker MCP |
| SC-04 | 正式引用形状及限定／未限定合法字段可达；字面值点号不被误判。别名冲突、连接别名冲突、字段冲突、多源、跨连接、未解析表达式均无上游执行；非正式载体保持既有形状错误优先；每种可修复拒绝后按回执在纯 MCP 重试成交 | 单测负控＋真实 MCP 重试 |
| SC-05 | 客户端在 measures／dimensions／filters／segments／order_by 任一位引用内部 snapshot_id 均明确拒绝，含当前 ID、未限定字段与字符串过滤；删除后同身份成功；结构化 OR／嵌套筛选按既有形状错误拒绝；最终执行参数必有服务端快照合取约束，数据／错误不回显其他代或内部 ID | 单测适配负控＋Docker MCP |
| SC-06 | 真实进程局部故障使物化／绑定／注入／合取断言失败时为错误，无成功 0 或底表回退；失败出口释放绑定；故障恢复后同一请求成功；既有错误不泄露 SQL／路径／凭据 | 局部故障注入＋MCP |
| SC-07 | 授权 ops 角色正常成交；未授权身份仍拒绝；另一连接同名源不被误作 lucy-ops 治理源且无物化副作用；既有非治理 ops 源与业务连接合法查询的结果及授权判定与改前一致 | Docker 双身份与业务源对照 |
| SC-08 | 同实例两个不同窗口／focus 的并发请求不串代；在途绑定代在新代建立／GC 时不被误删；成功、注入／断言失败、取消、错误后均释放绑定 | 生命周期单测＋Docker 并发局部验证 |
| SC-09 | 同镜像配置指纹方法下取得改前／改后纯 MCP 的冷／暖／拒绝与合法恢复时延、错误率及全尝试分母；按路径适用预算和局部基线对照，无实测不得记已验证；无固定预算时按同条件对照并显式记 comparison-only | 真实 MCP 计时＋本套件跑次 |

## 受影响画像

事实源：[user-personas.md](../governance/user-personas.md)。以下是实现合同后的预期判定，本轮文档不等于收益已实测。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面中 ops 身份的合法字段前缀写法可能静默错数；报告面未触碰 | 同一写法自动绑定；冲突请求有同入口重试；报告路径行为未变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01–07；未改 Live Report 路径 | — |
| P2 治理方 | 语义口径面需靠请求写法规避错数；权限授权配置路径独立 | 合法源引用有一致统计；不新增授权入口 | P2·语义口径面 ↑／P2·权限授权面 ＝ | SC-03、04、07；不改变 access.yaml 配置模型 | — |
| P3 运维方 | 运行观察面会把多代合计视为配置现状；交付运维面未触碰 | 统计只来自绑定代，失败可定位重试；交付操作不增加步骤 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-01、02、06、08；不改部署／升级入口 | — |
| P4 管理层 | 口径质量面可消费错误治理统计；业务结果面不在本条 | 统计正确性可追溯到夹具与绑定证据；不新增业务结果主张 | P4·口径质量面 ↑／P4·业务结果面 ＝ | SC-01、02；不改业务报告口径 | — |

冲突／无法解析请求从“可能给假数字”变为明确失败属于新增约束；本稿不给合法单源查询增加手写来源前置。SC-04／05／06 同时验约束触发与无宿主纯 MCP 恢复成交，若合法请求被误拦或下一步不可达，则须重判对应子面为 `↓` 并退回，不能用准确性收益盖过主路径退化。

## 5. 验证、夹具与发布跟进

- 最低充分档：**lean**，小批量专属夹具；复用已有 named volume 的可用底座，冷启动使用独立空快照数据副本，不清空共享卷。具体真值、窗口、代际步骤见 [fixtures.md](../qa/uat/suites/ops-governance-query-snapshot/fixtures.md)。不要求 scale／万表。
- Day-0 先做约 5–10 分钟事故形状、冷启动、三代、合法显式与纯 MCP 拒绝恢复，再补全名单、并发与性能。长周期压力属第二梯队。
- 本条无 WebUI 变更／浏览器选择器，不以浏览器为前置；若实施扩大到 WebUI，先修订范围并补前台浏览器＋分列计时。
- 本条仅修正治理单源绑定，沿用快照算法、缓存 key／TTL 与既有授权裁决；新增的 per-query bind／release 只复用既有 `readerBindings`，无跨请求放大。按 [MIP 分级验收](../governance/DEVELOPMENT.md#mip-分级验收)登记 `mip local`，保留同条件对照、适用预算与完整分母；SC-08 以局部 MCP 并发对照验证绑定不串代／不误删，OGQS-09 记录冷暖和拒绝恢复。若实现扩至共享缓存、调度或授权算法，升级专项。完整 Agent 性能、`O1`／`O2`／`O9` 各三次及全量 `ops-askable` 归版本发布。

## 交互合同豁免

- 原因：本条为纯 MCP 查询来源识别与服务端快照绑定修复，不改变用户可见 WebUI 表面。
- 不改变：页面、路由、导航、页头动作、表单、空态、加载态、WebUI 错误态和确认面；MCP 错误与重试合同见 D4、SC-04–06。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- “治理快照”“治理投影源”沿用既有 ops 合同；`snapshot_id`／materialization ID 是内部技术字段，不作为新增 UI 概念。
- D4 的四个 `ops_governance_*` 为本稿拟新增机器原因码；用户主文案使用“无法确定治理统计来源”“治理统计来源冲突”“请按单一来源分别查询”“请移除内部快照筛选后重试”。禁止把来源问题写成“Schema 不可判定”或把准备失败写成“暂无数据”。
- 无新增 DOM；未来若展示技术名词，按术语标准添加翻译防御。

## 6. 待核与评审裁决

| 编号 | 问题 | 本稿建议／未完成项 |
|---|---|---|
| OQ-01 | 优先级与挂车 | 本次设计计划已按委托人批准标记v0.45.0；建议优先安排根因复现，是否升P0及历史受影响版本的回补另行裁定，不由本标签推定 |
| OQ-02 | 实际受影响版本 | 完成静态候选列表；开工前以可追溯镜像在 Docker 取运行对照。未知客户版本不推断 |
| OQ-03 | 来源解析复用与查询适配 | 开工前核对正式参数、unresolved 保留、四别名冲突和注入后的 ACL 重核；若复用器缺能力，只在 Lucy 适配层窄补，不扩 KTX 功能 |
| OQ-04 | 错误合同与客户端 snapshot 筛选 | 建议采纳 D4 及明确拒绝内部筛选；终稿评审需核对既有客户端兼容和同入口恢复 |

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.2-draft | 2026-12-18 | 按 2026-12-18 评审修订：来源提取收窄到严格字段位与严格 `(connectionId, sourceName)`；补连接别名冲突、非正式载体／错误优先级、内部 `snapshot_id` 全字段位拒绝、绑定释放、审计原因码登记、MIP local 理由与 SC-10–13 测试台映射；未改运行代码 |
| v0.1-draft | 2026-12-12 | 依据起草授权建立独立功能合同、Plan、UAT 设计与三台指针；区分历史实测、代码事实、静态版本候选及待跑验证；未改运行代码 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 优化仍为 S1 的功能草案，计划 v0.45.0；不把 0、重启或两个产品读数相等当成正确性证据。已有 SC-01–13 的来源解析、绑定与主路径合同保持，不扩大到业务连接、GC 重构或客户现场操作。

### Before / After 与四类用户故事

| Before：当前不足 | After：后续可观察行为 |
|---|---|
| 历史冷启动、无显式 sourceName 形状曾返回 0 或多代叠加；表面健康与显式／省略来源相等均不能证明治理数字可信。 | 使用独立配置／审计种子真值，证明首次省略来源查询即绑定唯一代；冲突或快照不可用返回结构化下一步，恢复后原身份原请求成交。 |

| 核心用户 | 本条承接的故事 | 后续应取得的证据 |
|---|---|---|
| CIO | 判断 Agent／Token 与治理数量是否可信 | 独立真值与支持边界 |
| 系统运维 | 冷启动和恢复时不靠清表／重启碰运气 | 绑定证据、错误和原请求恢复 |
| 数据部门 Ops | 相同合法字段写法得到同一口径的正确统计 | 省略／显式来源与独立 oracle |
| Explorer | 获授治理问数者能直接完成查询并按回执重试 | 纯 MCP 无后台账号正反路径 |

### 本次增量的规范顺序

1. 改前与改后均冻结独立 oracle，记录各代真值、绑定代与请求指纹。至少一臂必须是冷快照首次省略来源调用；显式调用不得先暖机。
2. “真值为零”须由独立空夹具和成功绑定共同证明；来源解析／物化失败不得以成功 0、底表汇总、单代清表或重启代替处理。
3. 每类可修复拒绝只给当前身份可见的字段／来源示例；按该下一步在纯 MCP 完成，不要求新 WebUI 账号、宿主证明、全库授权或更换 Token。

这些要求是待定稿的后继设计；与本条已有确权／已实施范围不同的行为，须先冻结增量合同及迁移，再取得独立运行开发授权。本次不通过包名、模型指引或重启改变现有权限。

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-10 | 改前与改后同请求、同身份、同夹具指纹，独立 oracle 包括冷空、非空及三代不同数；保留所有尝试，省略来源首呼不先暖机。 | 独立 oracle＋事故形状 |
| SC-11 | 每种来源冲突／未解析／禁止 snapshot 筛选按回执修正后原身份成交；临时快照失败恢复后原请求成交，未授来源不被提示泄露。 | 纯 MCP 下一步正反对照 |
| SC-12 | 受控失败和真实空结果的 MCP isError、原因码与审计分类不同；禁止通过清表、强制单代或重启才能达到真值。 | 故障与零值双臂 |
| SC-13 | 授权治理身份统计正确，未授权治理与业务源对照结论保持；记录冷暖耗时、错误率及人工介入，不用减少工具数替代正确性。 | 兼容／性能方法设计 |

新增编号不倒灌为旧 S4／S5 出口或历史跑次结果；后续新增／收窄行为由其增量授权与测试台实际跑次判定。仅方法、兼容或证据要求不重开已收口业务合同。

SC-10–SC-13 的测试台承接见 [UAT suite「v0.45 增量映射」](../qa/uat/suites/ops-governance-query-snapshot/suite.md#v045-增量映射)；未建立对应证据槽前，不得把该增量记为已验收。

### 最低充分夹具与验证边界

本增量局部正反语义设计默认 **lean**，小批量专属身份／状态样本，优先复用已有 named volume；需要冷启动或恢复时用独立副本，不清共享卷。原合同的规模、资源、性能和故障注入硬门槛保持，不能用 lean 代替；需要规模时按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 先 check、复用最低充分档，资源不足只调限额不重灌。

纯 MCP 验约束与同入口合法恢复；涉及既有 WebUI 可见面时另做真实前台浏览器＋即时计时，并与 API 耗时分列，不新增导航或移动端范围。本轮只修文档，不启动 Compose、不造数、不执行测试台用例；未来执行会话按治理 down 保卷。
