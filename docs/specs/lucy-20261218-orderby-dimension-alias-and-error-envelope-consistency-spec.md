# REQ-0284 财务分组聚合排序与可恢复错误回执 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0284 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-058 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（v1.0 / LUCY-058；子合同 A/B 及 OAE-11～13 同候选实机 33/33 PASS + 回归 14 套件 303/303 PASS；≠ 可上线） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · ADJ-004 · AR-02 · AR-05 |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) · [Plan](../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) |
| 验收 | [套件](../qa/uat/suites/orderby-alias-error-envelope/suite.md) · [用例](../qa/uat/suites/orderby-alias-error-envelope/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/orderby-alias-error-envelope/fixtures.md#upgrade-0451) · [S5 跑次](../qa/uat/suites/orderby-alias-error-envelope/runs/2026-12-30-req0284-v0451-s5/report.md) · [收口记录](../reviews/2026-12-30-req0284-v0451-s5-closure.md) · v1.0 · OAE-R0、01～10 + OAE-11～13 · PASS |
| 历史判定 | v0.6-draft · v0.44.0 · S4.1，PR #160 已合入，原 UAT NOT RUN，原独立签字缺口保留，本次不追认旧跑次 |
| 原版撰写人 | Gemini Agent（v0.2-draft 按 R1 修订；v0.3-draft 按 R2 修订；v0.4-draft 按 R3 修订；v0.5-draft 按 R4 修订；v0.6-draft 按 R5 Codex CLI 9 P0 与 tl 8 P0 联合评审逐项清零修订） |
| 原版材料 | 见主干原版合同及其历史修订。 |
| 输出位置 | `docs/specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md` |
| 关联合同 | [REQ-0259](lucy-20261212-inquiry-failure-feedback-spec.md) · [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [REQ-030-113](lucy-20261214-query-argument-normalization-spec.md) · [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md) · [REQ-0235](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) / [REQ-0236](lucy-20261210-hive-partition-detail-recovery-spec.md) · [REQ-0263](lucy-20261213-schema-prefixed-field-reference-spec.md) · [REQ-0205](lucy-20261212-mcp-contract-profile-validation-spec.md) · [REQ-0200](lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) |

## 产品取舍

任务：按资产负债项目汇总金额并按业务顺序读取前 N 项，保持分组、金额及行列权限。

取舍：沿原维度别名与统一失败投影补充真实排序列的分组校验。禁止静默删除排序、自动扩充分组、任取 MIN/MAX 或改变用户度量。

可验证结果：可合法执行的排序按独立真值返回原粒度有序 Top N。语义不确定时给出可执行修正并由原身份完成，禁止循环重试。若固定 limit 后无排序也失败，转查公共执行链并保留原阻断。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-058

分组结果按未分组裸列排序时缺少确定性。用固定限制和数据快照验证获准排序、不确定排序及合法修正。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。OAE-R0、01～10 与 OAE-11～13 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

- **SC-11 原任务**。先完成 §2.1 的别名绑定、安全复验、对象授权、可见列正向证明及粒度规划。之后只对聚合执行此判定。已分组的授权维度、等价规范字段、已允许的度量结果别名按原方向与键序执行，排序在 limit 前，明细与原有合法方言路径不受误伤。真实列与结果别名分开解析，解释与执行共享计划。
- **SC-12 非分组真实列**。仅当同代受治理语义及受支持方言已证明每个结果组有唯一、确定的合法排序值并可保粒度执行时沿原路径放行。本版只认同代发布定义与当前授权计划共同给出的显式聚合结果别名或既有分组键等价绑定。没有已实现的函数依赖证明器时拒绝裸列。不得由抽样值、同名或历史成功推定。已知不能唯一确定的情况在派发前使用既有 invalid_arguments，内部 order_by_grouping_unproven，按 §2.5 输入错误映射，retryable=false，提示改用已声明且获准的分组维度或显式声明合法排序口径。未声明且无证明的普通裸列走此分支。不得自动补维度或代选聚合。若原任务需要新增排序口径，由治理方确认唯一性和可执行定义后再验，未能按业务顺序交付不得通过。
- **SC-13 兼容与诊断**。旧名与规范名、orderBy 与 order_by 同义。无权限或不可见先按原统一口径拒绝，不披露字段存在性。可信分类缺失的引擎错误原样归入既有上游类别，不以文本猜测分组错误。审计记录分支、trace、实际派发与终态，公开回执沿唯一反馈生产者，不回传 SQL 和驱动原文。授权或代际变化从原参数重验，未知执行结果不重放。

### 增量判定流程

```text
plan = authorizedPlanAfterVisibilityAndGrain(originalArgs)
for key in plan.aggregateOrderKeys:
    if !groupedOrApprovedResultAlias(key) && !provenOrderAtSameGrain(plan,key):
        return existingInputFailure(order_by_grouping_unproven)
if explain: return planWithoutDispatch()
return executeOnceAfterBarrier(plan)
```

**验收映射**　SC-11～13 依次对应 [OAE-11～13](../qa/uat/suites/orderby-alias-error-envelope/cases.md#upgrade-0451)。mip linked。按实际改动核验。局部对照按相同问题、角色与快照交替各 10 轮。本版涉及共享授权或执行路径，另须关联专项实测。

## 闭口层级

- 层级：功能合同
- 本条承诺：包含两个可独立验收、共享同一依赖编排的子合同（任一子合同未通过不得宣告整条 S5）。子合同 A（§2.1–§2.4；SC-01～SC-05、SC-08、SC-10）：`lucy_query`/`lucy_explain_query`（含规范名 `data_query_run`/`data_query_explain`）支持在 `order_by`/`orderBy` 中引用当前查询已声明且唯一的 `dimensions[].name` 别名，以冻结的纯规划函数输出确定性绑定、类型化字段引用、可见列正向证明与单一执行计划（含阶段 5.5 最终安全复验），覆盖全部引擎入口与恢复重验，并补全双 Profile Tool Schema 描述。子合同 B（§2.5；SC-06、SC-07、SC-09、SC-10）：以 `REQ-0259` 为唯一生产者，按逐生产者/载体/可信度的确定 JSON 路径增量补齐统一失败信封字段、值校验与六项映射，冻结可信适配器分类优先级（禁止文本/上游自报提升分类），并与 `REQ-0212` 以 `REQ-0235`/`REQ-0236` 为基线完成穷举映射的联合合同。
- 本条出口：新增 SC-11～13 及 OAE-11～13，与以下基线同验。SC-01～SC-10
- 不在本条出口：单来源上下文下未限定裸字段的自动补全（归同列车 `REQ-030-113`）；下游 KTX/Hive 查询引擎语法修改；放宽任何表/列 ACL、行权限、字段暴露或明细发布代次检查；纯明细拒绝的业务语义枚举映射、文案、WebUI 同步引导（由同列车 `REQ-0212` 持有，联合合同见 §2.6）；工具注册表/规范名切换/`originLayer` 输出值本身（归同列车 `REQ-0252`）；关闭或裁定 `REQ-0233`（本条只遵守最小披露原则）；修改 `REQ-0235`/`REQ-0236` 已收口恢复语义（除 §2.6 显式受控修订外）。
- 上线关系：本条收口不表示可上线。

## 1. 背景与问题

2026-12-18 Comate × Lucy 会话日志（`2b3d1e67`）暴露两类高频影响 AI 客户端首查成功率的契约缺口：

1. **`orderBy` 别名支持不对称**：度量别名（`measures[].name = "单据数"`）排序成功（日志 #05）；维度别名（`dimensions[].name = "流程类型"`）排序在耗时 2,214 ms 透传下游后报错 `ORDER BY field '流程类型' is not a recognized measure or dimension in this query`（日志 #06），Tool Schema 未说明差异。
2. **失败载荷契约分裂**：代理层护栏拒绝（#07 `ambiguous_field`）返回结构化 JSON 机器载荷，而下游透传失败（#06）与明细预检拒绝（#10–#25）在宿主侧呈现纯文本（部分为宿主包装前缀 `MCP tool failed:`；须以原始 JSON-RPC 回包为准，不把宿主展示当作代理线上固定形状）。`REQ-0259` 已生效失败投影未被后续新增码完整登记。

## 2. 功能合同

### 2.1 参数对象、纯规划/单次执行分离与唯一阶段顺序（Normative，子合同 A）

#### 2.1.1 参数与计划对象（冻结）

| 对象 | 定义 | 约束 |
|---|---|---|
| `originalArgs` | 不可变原始请求参数（含原始 `orderBy`/`order_by` 与原始 `dimensions`/`measures`） | 重验/恢复时重建意图的唯一来源；不得直接作为授权证明或执行参数 |
| `canonicalArgs` | 协议控制键规范化后的参数（`orderBy` 合并删除，仅保留 `order_by`） | 后续唯一读取形态 |
| `BindingPlan` | 由 `canonicalArgs` 计算的声明集合、`dottedDeclarationNames`、逐项 `originalKey`（原始声明 `name` 比较键，与阶段 4 裸字段限定结果严格分离）、逐项判定结果、`boundFromAlias` 标记（仅服务端持有，客户端不可注入/伪造） | 纯数据；不因授权/目录变化被复用为授权证明 |
| `executionPlan` | `planQuery()` 的输出：`boundUserArgs`（绑定后用户参数）+ `effectiveArgs`（经授权/行策略/明细展开/技术度量/适配后复验的引擎执行参数，保留强制行过滤、明细粒度展开与适配字段）+ `finalRefs` + `detailPlan` + `resolvedSourceIdentities`（`(connectionId, schema, sourceName, physicalTable)` 集合）+ `authzSnapshotDigest` + `publishProofDigest` + `generation` + `engine` + `auditRecord` | **唯一**可交给执行器的对象；执行器不得再从原始字符串重建字段 |
| 纯规划函数 `planQuery(originalArgs, session, authCtx, snapshot, generation)` | 无副作用：不 dispatch、不结算预算、不触发重试、不写审计盘；返回 `{ok:true, executionPlan, auditRecord}` 或 `{ok:false, denial, auditRecord}` | 授权与重验唯一入口 |
| 单次执行函数 `executeOnce(executionPlan)` | 发送前通过既有撤权 barrier 复查 `authzSnapshotDigest`/`publishProofDigest`/`generation` 后按 `executionPlan.engine` 下发一次；**预算结算与终态审计持久化由外层请求生命周期唯一持有**（`executeOnce` 不自行结算预算、不写审计盘） | 禁止在规划/重验中调用；重验失败零执行；预算仅在终态由外层经既有 `bindQuestionBudgetSettlement()` 结算一次 |
| 内部规范再入函数 `replanFromResolvedPlan(finalArgs, BindingPlan, session, authCtx, snapshot, generation)` | 仅服务端内部（不接受客户端输入 `BindingPlan`/`boundFromAlias`）：消费 `BindingPlan` 保留绑定来源，验证 `Canonicalize'(finalArgs, BindingPlan) = finalArgs` | 仅供幂等性验收/内部固定点检查；恢复重验不调用它，改用 `planQuery(originalArgs, …)` 从原请求重建 |
| 外部/恢复统一入口 `planQuery(originalArgs, session, authCtx, snapshot, generation)` | 不接收 `BindingPlan` 参数；每次从 `originalArgs` 纯函数重建 | 首次规划与恢复重验唯一入口；返回数据 + `auditRecord`（无副作用，不写审计/不 dispatch/不结算） |

#### 2.1.2 阶段顺序（冻结）

| 序 | 阶段 | 规范要求 |
|---|---|---|
| 1 | 会话与工具通道准入 | 身份、Profile、工具级授权（`REQ-0252`/`REQ-0200`）先于参数诊断；无工具权原样返回既有拒绝，零参数解析、零目录读取、零对象解析。 |
| 2 | 协议控制键规范化 | 复用 `canonicalizeLucyQueryArgs`：`orderBy`/`order_by` 同值合一、异值拒绝（内部码 `invalid_arguments:<tool>:order_by_conflict`；公开/审计唯一映射见 §2.5.3）；此后只读 `order_by`。 |
| 3 | 声明集合与绑定意图 | 仅依据 `canonicalArgs` 收集：可绑定维度别名声明（对象项非空 `name`+`field`，记录 `originalKey = name.trim()`）、度量别名声明（对象项 `{expr,name}` 的 `name`；字符串 measures 是语义键非别名）、`dottedDeclarationNames`（**仅声明别名 `originalKey` 含 `.` 者**；真实 `field` 永不计入，显式规范字段对照不得被误拒）。**本阶段不做成功/失败裁决**，只固定意图与声明；空/非字符串 name 忽略。 |
| 4 | 授权前真实字段规范化（限定范围内） | 仅对未被别名命中的真实字段引用与维度 `field` 执行 `REQ-030-113` 单来源限定（**协同要求**：`inferSingleSourceQueryArgs` 须保持 `{expr, name}` 与 `{field, name}` 对象形态不降级为裸字符串，防止丢失 `name`）；只使用当前身份**可见的授权来源集合**，不读不可见来源、不输出差异化存在性判断；规范化幂等并保留 `originalKey` 与别名引用。**`REQ-0263` 三段式规范化不在本阶段前移**——保留在其既有授权后路径（阶段 6.2）。 |
| 5 | 别名确定性判定与绑定 | 按 §2.2.3 互斥穷尽判定表（基于阶段 4 规范化后的维度目标身份 `{canonicalField, granularity}` 与度量规范化 `expr`）输出成功绑定或确定性拒绝。拒绝仅基于请求局部事实，不查目录。 |
| 5.5 | 最终参数安全复验 | 对绑定结果中的**每个** `order_by[].field`（含别名产生的规范字段）全量复验：对象形状、`isSafeSemanticFieldRef` 字符集、方向枚举（小写 `asc`/`desc`）、来源限定规则；**不得通过别名扩大原排序表达能力**；失败以既有 `invalid_arguments:<tool>:order_by_field_unsafe`/`*_direction_unsupported` 零下游拒绝（用例输入须使用对象项，避免被形状校验提前截走）。 |
| 6.1 | 对象级完整授权 | 以阶段 5/5.5 结果 + 类型化引用（§2.2.4）执行源/表/列 ACL 与行策略（强制行过滤在此生成并进入 `executionPlan`）；别名零权限放宽。工具级/对象级 ACL 与行策略拒绝优先级与既有完全一致。 |
| 6.2 | 授权后规范化、最终引用重建、口径门禁与可见性/护栏 | 在对象授权通过后执行既有 `REQ-0263` 三段式字段规范化（仅使用当前授权可见来源与可信来源映射；**优先级**：工具级/对象级 ACL 与行策略拒绝优先，其次既有明细显式分支/聚合透传分支按 `REQ-0263` 原文保持；仅在相同授权上下文、相同分支内对无权/不存在/前缀错误保持公开不可区分）；规范化后**重建 `finalRefs`（含三段式映射后的规范列）**，再按既定顺序执行：阶段 5.5 安全复验 → `checkCaliberBindingGate()` 口径绑定门禁 → 字段曝光可见列正向证明 → 源歧义门禁 → 护栏 → 明细发布权威/粒度规划（`detailPlan`）。**explain 路由**：`lucy_explain_query` 及 canonical `data_query_explain`（按 `capabilityId` 路由，不硬编码工具名）在此生成规划响应后早返回，不进入 `executeOnce`。 |
| 6.3 | 明细/引擎适配与最终复验 | 生成 `detailPlan`（明细粒度展开/技术度量）与引擎适配（Hive/MySQL `effectiveArgs` 适配字段、强制行过滤注入）后，**重新收集适配后引用并完整复跑**：阶段 5.5 安全复验（适配后字段）→ 字段曝光正向证明（§2.2.5，含适配新增列与强制谓词独立复验）→ 护栏/策略复核；生成 `executionPlan`（含 `boundUserArgs`/`effectiveArgs`/`finalRefs`/`detailPlan`/`resolvedSourceIdentities`/`authzSnapshotDigest`/`publishProofDigest`/`generation`/`engine`/`auditRecord`）。 |
| 7 | 发送前准入、单次执行与终态结算/审计 | `executeOnce` 发送前通过既有撤权 barrier 复查 `authzSnapshotDigest`/`publishProofDigest`/`generation`（消息到达与发送前撤权 barrier 同样生效），通过后一次性下发；**预算结算与终态审计持久化由外层请求生命周期唯一持有**（不引入虚构的 `leaseId`/`sendPermit` 或“预算释放”语义）：规划前拒绝未进入预算结算周期不结算；进入周期后无论重验失败、发送前准入失败、执行成功/失败、断连或未知结果，均由外层按既有 `bindQuestionBudgetSettlement()` 在终态结算**恰好一次**。每个请求终态（早拒绝/explain 成功/重验失败/执行成功/执行失败/取消/未知结果）恰一条审计记录持久化（`planQuery` 只构造纯 `auditRecord`，不写盘）：有原始/规范化 `order_by` 记双摘要，否则记 `unavailable:<stage>`；explain 不进入 `executeOnce`。 |

**恢复/重验语义（冻结）**：授权撤销、目录代次变化、恢复等待后的重验只调用纯规划函数 `planQuery(originalArgs, currentSession, currentAuthCtx, currentSnapshot, currentGeneration)`：
1. 从 `originalArgs` 重建声明集合/绑定意图，以当前快照重跑阶段 1–6.3，得到新的 `executionPlan` 或拒绝；
2. **禁止**在重验中调用 `executeOnce`、禁止重复结算预算、禁止重复审计（外层请求终态统一写一条）；重验通过后由外层将新 `executionPlan` 交给 `executeOnce` **恰好一次**，**仅结算一次**；
3. **来源身份变化判定（冻结）**：比较原始规划与重验产出的 `resolvedSourceIdentities` 元组集合 `(connectionId, schema, sourceName, physicalTable)`，若发生增删或目标切换 → 以已登记公开码 `ambiguous_field`（`input` / `validation_failed` / `retryable: false` / `asker: fix_input`）拒绝并停止自动重绑定（修复提示“来源在重验期间发生变化，请重新确认来源”），零执行；
4. 旧 `executionPlan`/旧绑定不作为授权证明或执行参数；**发送前**仍须通过撤权 barrier 复核 `authzSnapshotDigest`/`publishProofDigest`/`generation`，期间撤权或代次变化即拒绝零下发。

> 现实现锚点：`mcp-proxy.ts` 的 `inferSingleSourceQueryArgs`、`applyLucyCallGuard`、`schema-prefixed-field-reference`（ACL 后三段式）、恢复/重验回调（使用 `argsBeforeRewrite`/`beforeSourceInference`）、`source-ambiguity-gate.ts`、`field-exposure.ts`、`acl.ts`、Hive/本地 MySQL 的 `argsBeforeRewrite` 消费与强制条件注入路径。实现须按本节收口为 `planQuery` + `executeOnce`，不得在现有回调上叠加。

### 2.2 排序别名确定性绑定（子合同 A）

#### 2.2.1 声明比较键与规范化目标身份（冻结）

1. **比较键**：声明 `name` 与 `order_by[].field` 统一以 `String(x).trim()` 作为比较键；**区分大小写、精确相等**，不折叠内部空白/大小写、不做相似度/历史猜测；下游线上保留声明原值（比较键裁剪不改写原始声明/结果名）。
2. **维度别名声明**：`dimensions[]` 中对象项同时含非空字符串 `name` 与非空字符串 `field`；保存 `originalKey = name.trim()`，其**规范化目标身份** = `{ canonicalField（阶段 4 规范化后）, granularity（trim 后，缺省 ""）}`。**阶段 5 判重严格以阶段 4 规范化结果为准**（不提前等待需授权的阶段 6.2 三段式）：因此同别名分别声明 `orders.region` 与三段式 `sales.orders.region` 在阶段 5 因字符串不同判定为不同目标（行 5 拒绝 `ambiguous_order_by_alias`），不做未授权前置等价猜测；而在阶段 5 已唯一绑定成功的单个三段式目标，在阶段 6.2 经 `REQ-0263` 规范化为二段式规范列时保持同一绑定，不追溯拆分。真实 `field`（如 `orders.region`）不进入带点声明集合。
3. **度量别名声明**：仅 `measures[]` 对象 `{expr,name}` 的 `name`（trim 比较键）；字符串 `measures[]` 是语义度量键，**不是**别名、不进入别名表。规范化后 `expr` 用于重复声明等价比较；声明保真。
4. **带点声明**：**仅声明别名 `name` 比较键含 `.`** 者进入独立集合 `dottedDeclarationNames`（不进入可绑定别名表）；真实 `field` 不以 `field` 含点加入该集合。`order_by[].field` 精确命中该集合时按 §2.2.3 第 2 行拒绝；**未命中别名的普通规范字段（如 `{field:"orders.region"}`）走行 8 既有规范字段路径，必须成功（不得误拒）**。
5. **空/非法声明**：非字符串、空、全空白 `name` 忽略；`order_by[].field` 仍先过既有形状校验（必须为对象 `{field:string,direction?}`）与 `isSafeSemanticFieldRef`（字母/数字/`_`/`.`/`$`），非法沿用既有 `invalid_arguments:<tool>:order_by_field_unsafe` / `order_by_*` 形状错误，不得为别名放宽。

#### 2.2.2 排序项参数边界（冻结）

| 边界 | 规范 |
|---|---|
| `orderBy` 与 `order_by` 同时出现 | 同值（深比较）合一；异值 `invalid_arguments:<tool>:order_by_conflict`（零下游）；映射见 §2.5.3。 |
| 方向 `direction` | 缺省等价 `asc`；仅接受小写 `"asc"`/`"desc"`；`"ASC"`、其他字符串、非字符串 → `invalid_arguments:<tool>:order_by_direction_unsupported`；绑定不改方向。 |
| 顺序与重复项 | 保留数组顺序与重复项；不去重、不重排。 |
| 空白 | 匹配使用 trim 后的比较键；线上保留原值；内部空白不折叠。 |
| 非对象/缺 `field` | 既有 `invalid_arguments:<tool>:order_by_*` 形状错误；不进入别名表。 |

#### 2.2.3 互斥穷尽判定表（在阶段 4 规范化目标上求值；首个命中生效）

设 `F = order_by[i].field.trim()`；`dimMatch(F)` = 比较键等于 F 的维度别名声明集合；`measureMatch(F)` = 比较键等于 F 的度量别名声明集合；`dotted(F)` = F 属于 `dottedDeclarationNames`。

| 行 | 条件（互斥、穷尽） | 结果 |
|---|---|---|
| 1 | `dimMatch(F) ≠ ∅` 且 `measureMatch(F) ≠ ∅` | 拒绝 `ambiguous_order_by_alias` |
| 2 | `dotted(F)` | 拒绝 `ambiguous_order_by_alias`（提示改用完整规范字段或重命名别名；不回显目录） |
| 3 | `dimMatch(F) ≠ ∅` 且所有匹配声明规范化目标身份**完全相同**且 `granularity === ""` | **成功**：绑定为 `canonicalField`（`boundFromAlias`，维度目标） |
| 4 | `dimMatch(F) ≠ ∅` 且所有匹配声明目标身份完全相同且 `granularity !== ""` | 拒绝 `unsupported_order_by_alias_granularity`（不承诺按原始字段排序等价） |
| 5 | `dimMatch(F) ≠ ∅` 且匹配声明目标身份存在不同 | 拒绝 `ambiguous_order_by_alias` |
| 6 | `measureMatch(F) ≠ ∅` 且所有匹配度量声明规范化 `expr` 完全相同 | **成功**：保持度量结果别名透传（其 `expr` 依赖按 §2.2.4 完整授权） |
| 7 | `measureMatch(F) ≠ ∅` 且匹配度量声明 `expr` 存在不同 | 拒绝 `ambiguous_order_by_alias` |
| 8 | 以上皆非（未匹配任何别名/带点声明） | 不绑别名；按既有普通字段路径（阶段 4 已单源限定；多来源仍 `ambiguous_field`/`explicit_table_required:*`；规范/三段式字段按既有路径） |

补充不变量：
- **局部显式别名优先于裸字段**：行 3/6 是请求内显式声明，不查目录确认同名列；写入 Tool Schema 描述。
- **带点碰撞 fail-closed**：行 2 由 `dottedDeclarationNames` 判定，回执只引用请求内已声明名称。
- **幂等性（仅成功的绑定，接口冻结）**：`BindingPlan` 仅由 `canonicalArgs` 计算并记录 `boundFromAlias` 位置与目标；成功绑定后 `finalArgs = Bind(Canonicalize(x))`；固定点检查调用**内部函数 `replanFromResolvedPlan(finalArgs, BindingPlan, …)`**（§2.1.1，非 `planQuery` 签名；`BindingPlan` 仅服务端产生，客户端不可注入），消费 `boundFromAlias` 保留绑定来源，**不把已绑定的规范字段重新解释为原始别名/带点声明**：`Canonicalize'(finalArgs, BindingPlan) = finalArgs`。**拒绝请求没有 `finalArgs`，不适用幂等输入用例**（OAE-03 使用 E9 成功反例；E2 只测直接拒绝）。有效反例：声明 `dimensions:[{field:"orders.region",name:"区域"},{field:"orders.amount",name:"orders.region"}]`，`order_by:[{field:"区域"}]` 第一次成功绑定为 `orders.region`（行 3；F=“区域”不命中行 2）；`replanFromResolvedPlan` 保留 `orders.region` 不再判定为该带点别名；而直接请求 `order_by:[{field:"orders.region"}]` 命中行 2 拒绝。
- **表驱动样例（冻结）**：

| # | 声明（规范化目标以阶段 4 后为准） | `order_by` 对象项 `field` | 判定行 → 结果 |
|---|---|---|---|
| E1 | `dimensions:[{field:"<src>.flow_type",name:"流程类型"}]` | `"流程类型"` | 行 3 → 成功绑定 `<src>.flow_type` |
| E2 | `dimensions:[{field:"orders.region",name:"orders.amount"}]` | `"orders.amount"` | 行 2 → `ambiguous_order_by_alias`（直接请求；无 finalArgs） |
| E3 | `dimensions:[{field:"orders.region",name:"区域"},{field:"orders.region",granularity:"month",name:"区域"}]` | `"区域"` | 行 5 → `ambiguous_order_by_alias` |
| E4 | `dimensions:[{field:"orders.region",name:"地区"},{field:"orders.region",name:"地区"}]` | `"地区"` | 行 3 → 单绑定成功（引擎投影重名按各自引擎合同，如本地 MySQL 既有拒绝） |
| E5 | `measures:[{expr:"count(distinct orders.doc_key)",name:"单据数"}]` | `"单据数"` | 行 6 → 成功保持度量别名 |
| E6a | `measures:["orders.doc_count"]`（无带点别名声明） | `{field:"orders.doc_count"}` | 行 8 → 既有规范/语义字段路径（非别名；不得因带点被误拒） |
| E6b | 存在带点别名声明 `name:"orders.doc_count"` 时 | `{field:"orders.doc_count"}` | 行 2 → `ambiguous_order_by_alias` |
| E7 | E1–E5 声明数组反向 | 同 E1–E5 | 结果与数组顺序无关 |
| E8 | `dimensions:[{field:"orders.bad field",name:"坏目标"}]` | `{field:"坏目标"}` | 行 3 成功绑定后阶段 5.5 目标非法 → `invalid_arguments:<tool>:order_by_field_unsafe` 零下游 |
| E9 | `dimensions:[{field:"orders.region",name:"区域"},{field:"orders.amount",name:"orders.region"}]`（幂等反例） | `{field:"区域"}` | 行 3 成功绑定 `orders.region`；`replanFromResolvedPlan` 保持 `orders.region` 不再命中行 2；直接 `{field:"orders.region"}` 行 2 拒绝 |
| E10 | `measures:[{expr:"count(*)",name:"单据数"},{expr:"sum(amount)",name:"单据数"}]` | `{field:"单据数"}` | 行 7 → `ambiguous_order_by_alias` |
| E11 | `dimensions:[{field:"orders.region",name:"区域"}]`（无带点别名） | `{field:"orders.region"}` | 行 8 → 既有规范字段对照路径，**成功**（不得被带点集合误拒） |
| E12 | 单源下维度字段 `region` 与 `orders.region` 经阶段 4 规范化后同一目标且同粒度；相反 `orders.region` 与三段式 `sales.orders.region` 在阶段 5 未经 6.2 不等价 | 同别名 | `region`+`orders.region` 行 3 同一绑定成功；`orders.region`+`sales.orders.region` 行 5 拒绝 `ambiguous_order_by_alias` |

#### 2.2.4 类型化字段引用模型与提取边界（统一消费者，冻结）

所有字段相关检查（`REQ-030-113`、ACL、行策略、曝光、护栏 `unqualifiedFields`/歧义扫描、`source-ambiguity-gate`、口径绑定门禁 `checkCaliberBindingGate`、明细规划、审计摘要）必须消费同一 `finalRefs`，禁止各自从原始字符串重新解析/猜测。**引用载体全集与形状门禁优先（迁移差集，冻结）**：
- **5 个核心类型化载体**：`dimensions`、`measures`（字符串/对象 `expr`+`name`）、`filters`（结构化/字符串，含兼容别名 `where` 归一）、`segments`、`order_by`（含 `orderBy` 归一）必须全部进入类型化收集；
- **`acl.ts` 现状扫描的形状受限键**：`joins`、`join`、`having`、`sort`、`sorts`、`groupBy`、`group_by`（与 `acl.ts` 现状扫描清单对齐）**优先由既有形状门禁（`FORBIDDEN_QUERY_SHAPE_KEYS` / 后续 `REQ-0137` / `REQ-0285` 形状门禁）拦截**，同时保留在迁移差集回归清单中，禁止因切换 `finalRefs` 丢失任一原有载体检查；
- **未识别的新未知载体**：仅对不在上述已知合法/形状受限集合内的未知载体键按 `unresolved_carrier` fail-closed 并保留既有输入拒绝语义，不覆盖既有形状门禁错误码。

| 类型 | 来源 | 处理与边界 |
|---|---|---|
| `dimension_target` | `dimensions[].field`（含绑定别名目标） | 真实字段完整校验（源/表/列/行策略/曝光）；目标非法由 5.5 拒绝 |
| `canonical_field` | 规范 `source.column`（`dimensions`/结构化 `filters`/非别名 `order_by`） | 完整校验；`REQ-0263` 三段式在阶段 6.2 授权后规范化（仅授权可见来源/可信映射；明细/聚合分支保持原文）；规范化后重建 `finalRefs` 并重跑 5.5、口径门禁与曝光 |
| `bare_field` | 未限定裸字段 | 阶段 4 `REQ-030-113` 单源限定（仅可见来源）；不唯一则既有 `ambiguous_field`/`explicit_table_required:*` |
| `measure_result_alias` | `measures[].name`（对象 `{expr,name}`）及绑定后的 `order_by` 引用 | **别名自身不按物理列校验**；其 `exprDependencies` 全部真实引用须完整授权/行策略/曝光（隐藏依赖必拦截） |
| `measure_semantic_key` | 字符串 `measures[]` 语义度量键 | 交既有语义层/ACL 路径，不进入物理列白名单/别名表 |
| `expression_dependency` | `measures[].expr`、字符串/结构化 `filters` 中的列节点 | **提取边界（冻结）**：支持的语法（语义字段键、限定 `source.column`、既有 `REQ-030-113` 可限定裸列、既有表达式解析器产出列节点；若 `REQ-0137` 后续合入则一并接入其白名单 AST 绑定列，不将未实现的 `REQ-0137` AST 作为现存前提）必须完整提取并校验；**不支持/无法证明完整**的既有合法复杂表达式（如 `REQ-030-113` 合法复杂 SQL 表达式）保留其既有校验与编译路径，不得因本条新提取器无法解析而破坏既有正控——但其列依赖须经现有语义/编译阶段权威依赖收集器补齐曝光校验（正例：合法复杂表达式正常成交；负例：其中引用隐藏列被曝光拦截）；若现有收集器也不能证明完整 → 走既有表达式拒绝合同（既有 `invalid_arguments`）fail-closed，不得跳过曝光，不得查目录补证 |
| `unresolvable` | 无法归属的引用（含不可解析聚合前缀） | 裁剪身份按 §2.2.5 公开等价类 `field_not_exposed` 拒绝；非裁剪按既有输入校验拒绝（fail-closed，不得放行） |

**语义对象/物理字段分流**：语义度量键（字符串 measures / 指标绑定）由语义层解析，不作为物理列送入字段曝光白名单；结果别名不进入物理列集合；行策略谓词是服务端可信子句，不经用户引用模型改写且其拒绝优先级保持不变；物理列仅来自已识别真实字段引用与表达式依赖。

#### 2.2.5 隐藏字段与未知字段不可区分（正向可见列事实源，冻结）

**事实源要求（权威生成路径冻结）**：字段曝光必须能为当前 `(identity, authzSnapshotDigest, connectionId, schema, sourceName, generation)`（授权版本+执行代次绑定；键含连接/Schema/来源三元组）提供**正向可见列清单**（非仅排除列集合）。生成算法：以当前**生效发布 Manifest/语义 overlay** 的该来源列集合为物理列基底，叠加**曝光账本/字段可见性配置**与**当前身份有效授权（字段白名单/黑名单）**，再纳入 overlay 计算列/派生列（按既有可查询列定义）；结果按授权快照版本+代次缓存于当前快照，失效/缺失/不完整（如任一来源层不可读）→ fail-closed 既有 `field_exposure_unavailable`；**禁止**运行时查目录猜测存在性。**不存在“全量来源无隐藏”例外**：`detail-grain.ts` 等处 overlay 遮字段同样适用本规则；暴露 `fullInventory` 仅表示无列排除账本，仍须经 overlay+授权基底生成正向清单。

**适用口径**：裁剪/字段暴露模式按**当前身份+连接+Schema+来源**独立判定；等价类适用于裁剪曝光模式及 overlay 遮字段来源；其他来源的裁剪配置不影响当前来源；完全无任何可见性限制的可证明来源（正向清单覆盖其 manifest/overlay 全部列）按正常字段校验。

| 内部原因（仅受保护审计 detail） | 触发 | 公开结果 |
|---|---|---|
| `excluded_by_exposure` | 正向清单存在且列被标记排除（隐藏/未暴露） | **`field_not_exposed`**（与下两行同一公开码/文案/repair/载体/`feedback`，零下游） |
| `not_in_visible_allowlist` | 裁剪模式且正向可见列清单已取得，引用列不在清单中（未知） | **`field_not_exposed`**（同上，不可区分） |
| `unresolvable_ref` | 裁剪身份下不可解析引用（与既有 `field-exposure.ts` 语义对齐） | **`field_not_exposed`**（同上） |
| `exposure_facts_unavailable` | 正向清单/授权事实缺失、读取失败或引用歧义 | 既有 `field_exposure_unavailable`（fail-closed，既有 REQ-0235 审计/恢复） |
| `source_or_table_denied` / 行策略拒绝 / `grain_not_exposed` | 既有 ACL/行策略分支 | 既有拒绝码与形状（`grain_not_exposed` 保留既有 `detail_reason`，不附新增同步 recovery） |

约束：隐藏/未知在 query 与 explain 配对下响应体逐项一致；`field_not_exposed` 不附 `recovery`；不查目录补证；既有表达式/行策略拒绝合同优先级不变；与 `REQ-0200`（无工具权先于参数诊断/零对象读取）和 `REQ-030-113`（多来源 `ambiguous_field`/`explicit_table_required:*`）差集保持。

#### 2.2.6 授权零放宽、下游计数与审计

- 别名还原零权限放宽；隐藏/未知等价类与最小披露如上；真实候选提示只来自当前有效授权与曝光快照。
- **计数按产生阶段/引擎冻结**：本地确定性输入拒绝（`ambiguous_order_by_alias`、`unsupported_order_by_alias_granularity`、`invalid_arguments:*`、`ambiguous_field`、`field_not_exposed` 等）→ 代理转发 0／编译 0／执行 0；`invalid_order_by_field` 与 `upstream_query_error` 仅由可信上游分类产生，按引擎分别记录：KTX 请求=上游工具转发 0/1；Hive=本地编译 0/1＋JDBC 执行 0/1（不计代理 HTTP 转发）；本地 MySQL 原表=直接 DB 读取 0/1；统一要求“失败路径无自动重放”，证据逐引擎记录各自计数（不混用“恰好 1 次转发”）。零下游只用于本地拒绝子臂，不覆盖正向臂。
- **终态审计**：每个终态恰一条：含原始与规范化 `order_by` 摘要（若尚未生成如早拒绝/阶段 2 冲突，记录 `unavailable:<stage>` 原因）、命中判定行/拒绝码、内部等价类、最终决策与零执行证明；explain 成功/失败、重验失败/成功均在各自终态记录；不记隐藏名/敏感值。

### 2.3 入口覆盖与逐引擎支持矩阵（子合同 A，冻结）

全部入口共享 `planQuery` 的输出 `executionPlan`，不得各自重建字段；每个引擎的 PASS 条件为下表明确行为（不得以“如实记录”替代 PASS）：

| 入口 | 消费参数/强制条件注入 | 授权/重验与规范化 | 编译/执行计数 | PASS 条件（冻结） | 备注 |
|---|---|---|---|---|---|
| 普通 KTX query（`lucy_query`/`data_query_run`） | `executionPlan.effectiveArgs`（含强制行过滤/明细展开/技术度量） | 阶段 6.1 行策略注入；6.2 三段式+曝光+护栏 | 本地拒绝 0/0/0；上游失败 1 次转发 | 别名正排/混合/幂等/拒绝矩阵与独立 SQL 一致；零放宽 | 主路径 |
| `lucy_explain_query`（`data_query_explain`） | `planQuery` 规划结果（独立早返回分支，不调用 `executeOnce`） | 同 query 的阶段 1–6（只规划不执行） | `executed:false`；代理转发 0/编译 0/执行 0（Hive explain 可经编译但不执行 JDBC） | 正/负结果与 query 一致；`isError` 保持省略；无 SQL/无 JDBC | 非失败信封 |
| Hive query | `executionPlan.effectiveArgs`（**禁 `argsBeforeRewrite`**）；行策略强制条件经既有 Hive 注入点 | 6.1/6.2 全量 | 分别记录代理转发/编译/JDBC 执行 | 别名绑定成功且 Hive 既有行策略/强制过滤注入点不退化；投影保留 `name`；预定义度量限制（`mcp-proxy.ts:4860`）按既有预期；不支持项确定性拒绝（不得静默丢投影/丢过滤） | 独立臂 |
| Hive explain | 同上，只编译/门禁不执行 | 同上 | 转发/编译记录；`jdbcInvokeCount=0` | 与 query 同判定；零 JDBC | — |
| 本地 MySQL 原表明细 | `executionPlan.effectiveArgs`（**禁 `argsBeforeRewrite`**）；其强制条件/重名处理按既有编译器 | 6.1/6.2 + 曝光正向清单 | 本地编译/执行分别计数 | 不支持度量（带 measures 走非原表路径，既有）；重复投影名按既有规则**确定性拒绝**并纳入断言；强制条件/投影名保真；合法原表明细排序结果与独立 SQL 一致 | `plain-mysql-detail-compile.ts` |
| 恢复/重验 | 纯 `planQuery(originalArgs, …, current snapshot)` 新 `executionPlan` 或拒绝 | 阶段 1–6 全量重跑 | 重验失败 0；成功外层 `executeOnce` 恰 1 次、预算结算 1 次 | 单次下发/单次结算；来源身份变化停绑拒绝；旧执行参数不复用 | §2.1 |

### 2.4 Tool Schema 描述补全（子合同 A）

通过 `REQ-0252 Step A` 统一注册表（未合入前临时对应定义）同步更新 `lucy_query`/`lucy_explain_query`（及 canonical `data_query_run`/`data_query_explain`）的 `description` 与 `orderBy`/`order_by` 属性描述：① 可写规范字段、`measures[].name`、`dimensions[].name`；两键同义同时出现须同值；② 别名按 `trim` 区分大小写精确匹配、当前请求显式声明生效；同名维/度、重复目标不同、带点声明碰撞被拒；带 `granularity` 维度别名不被接受；无匹配走普通字段规则（`REQ-030-113` 单来源）；度量表达式依赖仍受授权；③ 无度量明细受 `REQ-0183` fail-closed 与发布权威/行级曝光约束（`REQ-0212`）；④ 失败信封字段与 `recovery`/`next_step` 权威、`retryable` 沿用既有域语义；⑤ 工具名按 Profile 由 `formatToolNameForSession` 渲染；保留 `X-MCP-Tool-Profile: legacy` 逃生与旧名直调兼容。

### 2.5 统一失败信封增量合同（子合同 B）

#### 2.5.1 唯一生产者与逐生产者/载体/可信度路径矩阵（冻结）

唯一生产者：`REQ-0259` 失败投影（`inquiry-feedback.ts` + `mcp-proxy.ts` 现有链路）；不新建第二生产器。成功响应原样透传（业务字段 `error` 不误判；**不新增 `isError`**；explain 成功保持省略）。**信封匹配优先级（冻结，先命中不再落入后续规则）**：
0. **已提交响应/已发送流（F2/F3c）最先判定**：若 HTTP 头或流式分片已提交，**立即跳过**，绝不二次改写或注入；
1. **本地可信的预算停止/控制面显式结构化码（D 类，仅 `origin=local`）** → 保持既有结构，不新增强制键（上游伪造的同名键不具备 D 类资格，落入 A/B 上游重投影）；
2. `tools/call` 失败结果（A 类）→ 按 `origin` 分本地/上游；
3. JSON-RPC `error`（B 类）→ 按 `origin` 分本地/上游；
4. 非 RPC 入场/准入错误（C 类）；
5. 未提交 SSE/压缩与投影异常（F1/F3a/F3b）。
**必填字段（`reason`/`message`/`failureDimension`）仅适用于失败信封**（`isError:true` 的 tools/call 结果或 JSON-RPC error/非 RPC 错误）；D 类预算/控制面沿用既有结构，不强制补一般失败必填字段。

记 `carrier = result | error`（tools/call 结果或 JSON-RPC error）；`origin=local` 为代理本地可信生产者，`origin=upstream` 为不可信上游诊断。**原字段保留与冒号折叠边界（冻结）**：A1/B1 本地对象保留既有安全键（如 `recovery`/`detail_reason`/`next_step`），但**公开 `reason` 始终服从 §2.5.2 显式折叠规则**（带冒号后缀/对象名的内部码折叠为公开基码，完整内部码仅存受保护审计 `reason_param`）。确定路径如下：

| # | 载体/生产者/可信度 | `feedback` 唯一落位 | 机器信封字段落位（`reason`/`message`/`repair?`/`retryable?`/`failureDimension`/`trace_id?`/`originLayer?`/`detail_reason?`） | 必填与约束 |
|---|---|---|---|---|
| A1 | tools/call `result.isError:true`，`origin=local`，`result.data` 为对象 | `result.data.feedback` | `result.data` 现存对象补齐缺失键（既有键保留） | `reason`/`message`/`failureDimension` 必填；`retryable` 按域；`trace_id` 有有效 trace 才写 |
| A2 | 同上，`result.data` 缺失 | 创建 `result.data = { …, feedback }`（`result.data.feedback`） | `result.data`（新建对象含信封键） | 同上；本地纯文本生产者也可将 `content[0].text` 保持中文三段并含安全码，但 `feedback` 不在文本 JSON 中重复 |
| A3 | tools/call `result.isError:true`，`origin=local`，`result.data` 为安全标量/数组/非对象 | `result.feedback`（承载节点级） | **承载节点级** `result.reason`/`result.message`/`result.repair?`/`result.failureDimension`/`result.trace_id?`/`result.originLayer?` | `result.data` 原值保留不覆写；机器字段确定可从 `result.*` 读取；`feedback` 不重复 |
| A4 | 同上，`origin=upstream`（不可信），`result.data` 为对象 | `result.data.feedback` | 经本地重投影后的 `result.data`（只含本地模板/白名单量；丢弃上游原文） | 必填字段由本地生成 |
| A5 | 同上，`origin=upstream`，`result.data` 缺失 | 创建 `result.data.feedback` | 本地重投影 `result.data`（含必填字段与 `feedback`） | 必填由本地生成 |
| A6 | 同上，`origin=upstream`，`result.data` 为非对象 | `result.feedback` | `result.data` 按 `REQ-0259` 替换为**同类型安全占位**（字符串固定中文/空数组/0/false/null）；机器字段落承载节点级 `result.*` | 占位后类型与 `REQ-0259` 一致；不保留上游原文；必填由本地生成 |
| B1 | JSON-RPC `error`，`error.data` 为对象，`origin=local` | `error.data.feedback` | `error.data` 保留既有安全键并补齐；`error.message` 中文+安全码；数字码/id 不变 | 同 A1 |
| B1u | JSON-RPC `error`，`error.data` 为对象，`origin=upstream` | `error.data.feedback` | 经本地重投影清洗后的 `error.data`（只含本地模板/白名单量，丢弃上游原文；不保留上游任意键） | 必填由本地生成；数字码/id 不变 |
| B2 | JSON-RPC `error`，`error.data` 缺失，`origin=local` | 创建 `error.data = { …, feedback }` | `error.data` 新建对象 | 同 A1 |
| B2u | JSON-RPC `error`，`error.data` 缺失，`origin=upstream` | 创建 `error.data = { …, feedback }` | 本地重投影 `error.data`（本地模板/白名单量） | 必填由本地生成；数字码/id 不变 |
| B3 | JSON-RPC `error`，`error.data` 非对象 | `error.feedback` | 本地安全标量保留原值/上游替换同类型占位；机器字段落 `error.*` 承载节点级；`error.message` 中文+安全码 | 不覆写 `data` 原值（本地）/占位（上游） |
| C | 非 RPC 入场/准入错误 | 顶层 `feedback` | 顶层安全键补齐（保留 `error/detail/ok` 既有形状与类型） | 必填仅限失败错误；不得重构字段类型 |
| D | 本地可信预算停止/控制面已结构化码（仅 `origin=local`） | 既有位置/结构 | 保持既有 `next_step`/`code`/`continuation` 等，不新增强制键、不改预算结算 | 上游不可信响应不享 D 类资格 |
| E | `lucy_explain_query` / `data_query_explain` 规划响应（成功） | 不产出失败 `feedback`（除非本身失败） | `detailPlanning` 内按 §2.6 携带 `detail_reason`/`repair`/`recovery` 建议 | **`isError` 保持省略**；不包装为执行失败信封 |
| F1 | 发送前可解码的单响应/单 SSE 事件（未提交） | 按 A/B/C 对应路径 | 发送前一次投影并重算 UTF-8 `Content-Length`/压缩/分帧后提交一次 | 不得同时 Content-Length 与 chunked |
| F2 | 已提交的流式响应（优先级 0） | 不二次改写 | 不注入 | 保持已发送字节 |
| F3a | 可解析的 RPC 失败包但本地投影/格式化失败 | 按本地最小投影放 `feedback`（可放原载体既有位置，不覆盖原错误状态） | 保留安全 **JSON-RPC 数字码、请求 `id`（含 null）、既有安全 `reason`/恢复字段**；不新增未经验证的结构化键；回退固定中文三段文本 | 原 HTTP/错误状态不变；审计记录投影失败原因 |
| F3b | 明确失败态的坏包/不可解析内容（**触发前提**：HTTP 状态码 ≥ 400 或上游/传输显式报错且响应体不可解析为 JSON/SSE；非 JSON 成功响应（如 `200 OK` 文本/流）**绝不**触发 F3b 替换） | 固定最小中文兜底（`REQ-0259`） | **不**向不可解析内容注入结构化字段 | 审计记录投影失败原因；`content` 中文三段 |
| F3c | 已提交响应/已发送流（优先级 0） | 不二次改写 | 不注入 | 保持已发送字节 |

`trace_id` 断言仅当字段/对应对象实际存在时校验一致：若 `trace_id` 存在，则必须等于 `feedback.traceId`（存在时）、`recovery.traceId`（仅当 `recovery` 存在且含 `traceId` 时）与审计 traceId；无有效网关 trace 时省略 `trace_id`，不编造、不做无条件四相等断言。

#### 2.5.2 字段、值校验与白名单（在 §2.5.1 落位上增量补齐）

| 字段 | 类型/校验（本地可信生成） | 说明 |
|---|---|---|
| `reason` | 非空 string；必须是已登记公开码（§2.5.3 及既有公开码表）或经**显式折叠规则**得到：`invalid_arguments:<tool>:<detail>`→`invalid_arguments`；`explicit_table_required:<empty>`→`explicit_table_required`；`table_forbidden:<对象>`→`table_forbidden`；`unknown_or_forbidden_connection:<对象>`→`unknown_or_forbidden_connection` 等——**任何带冒号后缀/对象名的原码一律折叠，禁止原样作为公开 `reason`**；正则 `^[A-Za-z0-9._:-]{1,64}$` 仅作格式校验，不授予合法性 | 必填（失败信封）；`field_exposure_unavailable` 等既有码沿用 |
| `message` | string，长度上限由 `REQ-0259` 既有边界；脱敏禁止 SQL/路径/堆栈/上游原文/凭据/未授权对象名 | 必填；`content`/`error.message` 仍须含 `REQ-0259` 中文三段 |
| `repair` | string，同上脱敏与长度边界 | 可选；无安全修复动作时给保守方向 |
| `retryable` | boolean；**沿用既有域语义，不重定义**；新码表规定值；不覆盖既有可信 `retryable`/`recovery` | 可选/按域；若与嵌套同域不矛盾 |
| `failureDimension` | enum `""/"引擎超时与并发"/"过滤条件下推"/"用法与语义"/"权限拒绝"` | 必填（失败信封） |
| `trace_id` | `^[A-Za-z0-9._:-]{1,64}$`（与现实现 `inquiry-feedback.ts` `SAFE_TRACE_ID` 64 字符上限一致），仅网关可信 trace；不采信客户端/上游自报；无则省略 | 有值才写 |
| `originLayer` | 仅公开信封由 `REQ-0252` 控制（Step B 后 `"mcp_gateway"`）；内部 `timeout-diagnostics` 观测层保持内部值，不被改写/污染 | 按 Profile/阶段 |
| `detail_reason` | 枚举由 `REQ-0212` 持有，仅 §2.6 分支 | 条件 |
| `feedback` | `REQ-0259` `InquiryFeedback`，唯一一份，落位按 §2.5.1 | 不加入文本 JSON 清洗通道 |
| `recovery` / `next_step` | 既有对象/枚举（`RecoveryOwner = asker/governance/operations`、`RecoveryAction = fix_input/retry_same_request/handoff`、`phase = not_started/planning/executing`、`executionStatus = not_executed/failed/unknown`） | 机器恢复唯一权威 |

白名单不只是键名：新键 `message`/`repair`/`failureDimension`/`trace_id`/`originLayer` 须同时登记本地可信白名单（`LOCAL_MACHINE_KEYS`/`SAFE_DATA_KEYS`/`mergeRenderedFailure` 保留集）与逐值校验/脱敏规则；`origin=upstream` 一律经本地重投影生成，禁止采用上游同名字段；上游非可信诊断的 `data` 占位与清洗按 `REQ-0259`。

#### 2.5.3 公开理由码 / 内部码 / 审计 / 反馈六项映射（冻结；未登记不得上线）

| 公开 `reason` | 内部 `reason_param` | `audit-classification` category / `audit-trace-span` ReasonCode | `failureDimension` | `feedback.category` | `retryable` / `recovery` | 计数 |
|---|---|---|---|---|---|---|
| `ambiguous_order_by_alias` | 同左 | `validation_failed` / `validation_failed`（登记 `VALIDATION_REASONS`） | 用法与语义 | input | false / asker `fix_input` | 本地 0 转发 |
| `unsupported_order_by_alias_granularity` | 同左 | `validation_failed` / `validation_failed`（登记 `VALIDATION_REASONS`） | 用法与语义 | input | false / asker `fix_input` | 本地 0 转发 |
| `invalid_order_by_field` | 同左 | `validation_failed` / `validation_failed`（登记 `VALIDATION_REASONS`） | 用法与语义 | input | false / asker `fix_input` | **仅可信适配器分类**；转发 1，编译/执行按实际记录 |
| `upstream_query_error` | 同左 | `upstream_failed` / `upstream_error`（登记 `UPSTREAM_ERROR_REASONS`；`outcome=error` 映射） | 用法与语义（瞬态超时沿用既有引擎超时） | unknown | 不覆盖既有可信 `retryable`/`recovery`；无则保守 unknown 文案 | 转发 1，编译/执行按实际记录 |
| `invalid_arguments`（公开折叠） | `invalid_arguments:<tool>:<detail>`（含 `order_by_conflict`/`order_by_field_unsafe`/`order_by_direction_unsupported`） | `client_schema_failure` / `arg_invalid`（既有分类不变） | 用法与语义 | input | false / asker `fix_input` | 本地 0 转发 |
| 既有 `ambiguous_field` / `explicit_table_required:<empty>` | 既有 | `validation_failed` / `validation_failed` | 用法与语义 | input | 既有 | 本地 0 转发 |
| 既有 `row_policy_*` 逐码映射 | 既有（逐码与 `inquiry-feedback.ts` `LOCAL_REASON_CATEGORY` 一致） | 按既有生产者 outcome/category（不得改动） | 权限拒绝（或既有） | `row_policy_requires_wrapped_tool`→`authorization`；`row_policy_query_shape_forbidden` / `row_policy_source_ambiguous`→`input`；`row_policy_forced_filters_empty`→`governance` | 既有（授权拒绝无 recovery） | 本地 0 转发 |
| `field_not_exposed` | 既有 | 固定沿用既有 `ACL_EXTRA_REASONS`→`acl_denied`（实施前 golden 回归锁死，不擅改；隐藏/未知共用同码同分类） | 权限拒绝（按既有实测锁死） | `authorization`（沿用既有语义） | `false` / 无 recovery（授权拒绝） | 本地 0 转发 |
| `field_exposure_unavailable` | 既有（`detail_grain_internal_error` 走 REQ-0235 `internal_error`） | 既有（`ACL_EXTRA_REASONS`→`acl_denied`；D2→`internal_error`） | 用法与语义 | `governance`（§2.6 分支） | 按 §2.6 域映射 | 本地 0 转发 |
| `detail_true_rows_unavailable`（既有） | 既有（公开码沿用既有 `no_grain` 等既有细节码） | 既有不变 | 用法与语义 | `governance`（与 `LOCAL_REASON_CATEGORY` 一致） | 既有不变 | 本地 0 转发 |
| `detail_grain_internal_error`（既有） | 同左 | REQ-0235 D2 既有：`INTERNAL_ERROR_REASONS`→`internal_error`（不改） | 既有 | 既有 | 既有 `retryable:true`、内部异常审计（不改） | 既有 |

**既有陷阱收口**：`question-experience.ts`、`audit-classification.ts`、`detail-recovery.ts`、过滤条件下推二次分类器的文本判定（如 `detail.includes("Timeout")`、授权正则）不得用于提升新码/上游文本分类，所有下游消费者必须读取单一可信分类结果；实现前先用 golden 回归冻结所有既有 reason 生产者的 outcome/category/ReasonCode/failureDimension/feedback/recovery 现状，再仅增量登记新码；既有码（含 `row_policy_*`、`field_not_exposed`）分类不得改。`REQ-0252` 协议冲突唯一映射：对外 `reason:"invalid_arguments"`、审计 `reason_param` 保留 `invalid_arguments:<tool>:order_by_conflict`、`CONFLICTING_ARGUMENT_ALIAS` 作为协议规范标签由 `REQ-0252` 登记（本节与 §5 共同持有，公开 `reason` 唯一）。

#### 2.5.4 可信上游分类与优先级（禁止文本/自报提升；冻结）

1. **类型**：`TrustedUpstreamFailure = { adapter, contractVersion, rawCode, publicReason, sourceTrust:"adapter_typed", fixtureOnly?: false }`。`rawCode` 必须来自适配器对下游引擎**结构化错误类型/码/字段**的解析；仅拿到自由文本时不是可信分类。
2. **生产者资格与优先级（冻结，首个命中；所有下游消费者——反馈/恢复/审计/体验指标/过滤下推——共用同一分类结果，禁止二次文本分类）**：
   - ① 本地代理可信判定（别名/参数/ACL/曝光/行策略等）；
   - ② 已登记适配器 `TrustedUpstreamFailure` 冻结映射表 `(adapter, contractVersion, rawCode) → publicReason`（生产表初始为空；新增须修订本条并落 fixture）；
   - ③ 既有方言/恢复域（**受控例外白名单**）：仅现有 `upstream-dialect.ts` 已登记的 StarRocks/SQL Server 既有识别规则与 `detail-recovery.ts`/`REQ-0236` 恢复生成器保持其**既有 reason/recovery/retryable/executionStatus** 原样；这些 legacy 文本识别规则不得用于产生本条新码（`invalid_order_by_field`/`upstream_query_error`），也不得覆盖本地分类，且与伪造文本负控物理隔离（负控测试非匹配伪造文本，不得误触既有方言正控）；`recoveryForUpstreamResponse()` 的授权正则不得对上游不可信正文做授权判定（须限定可信本地生产者/已登记适配器上下文或移除），上游伪造 `row_policy`/`authorization` 文本不得改变授权/恢复结论；
   - ④ 既定上游可信白名单与未知上游兜底：严格沿用 `inquiry-feedback.ts` 现存冻结常量 **`UPSTREAM_TRUSTED_REASONS`（7 项精确码：`unsupported`、`detail_take_all_unsupported`、`response_too_large`、`upstream_unavailable`、`response_timeout`、`source_circuit_open`、`service_draining`）**（不另造虚构集合）；白名单外一律落 `reason:"upstream_query_error"` + `feedback.category:"unknown"`。`upstream_query_error` **不覆盖**既有 `detail-recovery.ts` 恢复生成器（如 `operations/retry_same_request`/`executionStatus:unknown`）：恢复对象由既有域权威产出，`retryable` 随其一致，`feedback.category` 仍 `unknown`（不声称权限/输入根因），两者并存不矛盾。
   **禁止**采信上游自报 JSON 的未登记 `data.reason`/`code`/`reason` 或文本片段（`Access denied`/`timeout`/`Timeout`/`ORDER BY`/行策略文本/`retryable:true`/非匹配伪造方言特征）用来提升或覆盖分类、反馈、审计与恢复（SC-06/SC-07 负控）。
3. **测试专用登记**：验收夹具可使用 `adapter:"uat-test-upstream"` + `contractVersion` + `rawCode` 的测试映射，仅在隔离测试构建/环境开关（如 `LUCY_UAT_UPSTREAM_FIXTURE=1`，默认关闭、生产禁用）生效，与生产映射表物理分离；生产配置出现测试 adapter 须启动/门禁失败。
4. **纯文本归一化**：`tools/call` 结果 `content[0].text` 为上游纯文本错误时，经 `REQ-0259` 清洗与 §2.5.1 载体路径输出统一信封；`message`/`repair`/`feedback` 仅本地固定模板/白名单量；不带上游原文/SQL/堆栈/隐藏名/凭据；成功文本零改动。
5. **计数（按引擎，不混用）**：本地拒绝 0/0/0；KTX 上游失败记录上游工具请求次数（失败路径无自动重放）；Hive 分别记录本地编译次数与 JDBC 执行次数；本地 MySQL 原表明细记录直接 DB 读取次数；`invalid_order_by_field` 属上游分类臂，按对应引擎计数（§2.2.6）。

### 2.6 与 `REQ-0212` 的联合合同（以 `REQ-0235`/`REQ-0236` 为基线的受控修订）

`REQ-0235`/`REQ-0236` 已收口语义为基线；`REQ-0212` 持有业务语义与**穷举映射表**，本条持有公共信封载体/字段类型；`REQ-0286` 持有升级/重启后明细就绪自检、零变更重索引显式代次确认与健康时间戳刷新（共用同一 `publish-authority` 事实源与 `detail_reason` 白名单）。联合冻结：

1. **既有 `detail_reason` 保留**：`no_grain`、`row_identity_unproven`、`definition_invalid`、`grain_not_exposed`、`definition_or_generation_unavailable`、`detail_grain_internal_error` 等既有码/映射不变。`detail_grain_internal_error` 保持 `REQ-0235` D2（`retryable:true`、内部审计 `INTERNAL_ERROR_REASONS → internal_error`），仅限 `view_current_check` 等真实内部异常；`PublishedContentUnavailableError`（`published_content_unavailable`）映射为 `definition_or_generation_unavailable`，**不得**归入 D2 `detail_grain_internal_error`。`grain_not_exposed` 保留其既有 `detail_reason` 且无 `recovery`。
2. **`REQ-0212` 穷举映射表（必须随合同落盘，见其 Spec §2.2）**：覆盖 `publish-authority.ts` 全部 31 个 `PublishAuthorityUnavailableReason` 与 `detail-grain.ts` **全部 9 个实际 stage**（`source_unresolved`、`proof_not_proven`、`generation_mismatch`、`admission_denied`、`view_current_check`、`view_stale`、`manifest_absent`、`physical_table_mismatch`、`published_content_unavailable`）及内部异常 D2。其中 `attempt_reference_invalid`、`release_reference_invalid`、`published_content_unavailable`、`manifest_absent`、`physical_table_mismatch` 保持 `definition_or_generation_unavailable`（不附一键同步引导）；`baseline_missing` 仅在无已发布基线且具备待发布/未同步事实时映射 `index_not_synced`。`detail-grain.ts` 须把底层 `proof.reason` 透传至规划/审计（实现 Task 7）。
3. **四类发布权威细化子码**：`index_not_synced`、`recovery_pending`、`execution_unconfirmed`、`generation_mismatch`（仅 `REQ-0212` §2.2 映射表命中项）。规划期拒绝：`reason:"field_exposure_unavailable"` + 对应 `detail_reason`；`recovery = { owner:"governance", action:"handoff", phase:"planning", executionStatus:"not_executed", traceId }`；**`next_step.retryable: true`**（`REQ-0236` 域语义：责任方处理完成后原请求有效，非立即重试；顶层若提供 `retryable` 取同值 `true` 且与嵌套一致）；`feedback.category:"governance"`；`message` 不以 `Access denied` 开头；无扁平 `owner:"admin"`/`action:"sync_semantic_index"`。**`recovery_pending` 专属约束（与 `REQ-0212` 对齐）**：`recovery_open` 映射为 `recovery_pending`，其 `repair` 与 WebUI 提示**必须引导先关闭/处理挂起的恢复流程，禁止展示一键同步 CTA**（恢复未闭环期间手动 reindex 会返回 HTTP 409）。
4. **explain 一致性**：`lucy_explain_query` 与 canonical `data_query_explain`（按 `capabilityId` 统一路由）为成功规划响应（`isError` 保持省略），仅当 `detailPlanning.available===false` 的原因命中上述四类映射时，才附同 `detail_reason`/`repair`/`recovery` 建议与 `detailExecutable:false`；其他原因（`grain_not_exposed`/`no_grain`/`definition_invalid`/`source_unresolved`/`admission_denied`/`view_stale`/`manifest_absent`/`physical_table_mismatch`/`published_content_unavailable`/D2 等）保持既有语义，不附同步引导；explain 分支在 `planQuery` 内早返回，不进入 `executeOnce`。
5. **真实权限拒绝零回归**：列未授权、行策略、`grain_not_exposed`（保留既有 detail_reason、无 recovery）等走既有拒绝与最小披露；不混淆同步子码。
6. **MCP 热路径与管理端提示边界（`REQ-0212` 持有，见其 Spec §2.1）**：MCP 查询热路径**禁止**每次请求全量扫描 `readPublishPendingSnapshot`，须消费与当前 `generation` 绑定的来源级缓存摘要，缓存失效/不可读时 fail-closed 退回 `definition_or_generation_unavailable`；WebUI 提示按实际角色模型 **`owner` / `operator`** 区分操作权（不虚构“只读管理员”角色：具备发布/同步权的角色见对应状态 CTA——`recovery_pending` 仅见关闭恢复引导无同步按钮；非授权/只读查看者仅见只读状态提示）；`pendingDigest` 校验保持向后兼容，摘要冲突或确认后并发变更拒绝；未点击零自动 POST；聚合对照须选具备执行范围准入的聚合查询，否则记 BLOCKED 不计为预期成功。
7. **`REQ-0212` / `REQ-0286` 配套同步**：`REQ-0212` Spec/Plan/UAT 与 `REQ-0286` Spec/Plan/UAT 同步对齐上述规则，并在 INDEX/`suite-faces.json`/e2e-ledger 完整登记。

### 2.7 依赖与合入波次（Normative 编排）

`v0.44.0` 范围单已冻结主线：**第一波** `REQ-0200`＋`REQ-0205` → **第二波** `REQ-0252 Step A`（内部注册表；不含默认 Profile 与 `originLayer` 中性化）→ **第三波** `REQ-0252 Step B`（默认 `canonical` `data_query_run`/`data_query_explain`、`originLayer:"mcp_gateway"`、回执工具名动态派生、超时 `kind` `gateway_*`）。`REQ-030-113` 须先于本条别名绑定实现合入或共享同一管道（S3 开线记录批准基线与先后；不改主线顺序）；本条内部能力可在 Step A+`REQ-030-113` 后开发；对外中性化与双 Profile 验收（SC-07/SC-08）绑定 Step B 候选；`REQ-0212` 共用载体同批/紧邻串行合入；`REQ-0137`（0.44.0）新码同表登记；`REQ-0285`（`v0.44.x` 候选）不属 0.44.0 必选依赖，若后续合入其 §3.5/§3.6 新码同表登记。

## 核心流程（伪代码）

```text
function planQuery(originalArgs, session, authCtx, snapshot, generation):
  // 1. 工具通道准入（REQ-0252/REQ-0200）
  toolGate = authorizeToolChannel(session, req.tool)
  if not toolGate.allowed: return deny(toolGate, audit(stage=1))

  // 2. 协议控制键规范化（唯一实现）
  canon = canonicalizeLucyQueryArgs(originalArgs, req.tool)
  if not canon.ok: return deny(canon.reason, audit(stage=2, orderByDigest=unavailable))
  canonicalArgs = canon.args

  // 3. 声明集合与绑定意图（保存 originalKey；无裁决；不查目录）
  declarations = collectDeclarations(canonicalArgs)   // dim/measure/dotted sets + originalKey
  // 4. 授权前真实字段规范化（仅可见来源；保留 {expr,name}/{field,name} 对象；不提前做三段式）
  preNormalized = qualifyBareFieldRefs(canonicalArgs, visibleSources(snapshot, authCtx))
  // 5. 互斥穷尽判定表（基于阶段 4 规范化后的目标身份）
  binding = decideOrderByBindings(preNormalized, declarations)
  if binding.rejected: return deny(binding.reason, audit(stage=5, …))  // 本地 0 转发
  // 5.5 绑定后最终安全复验（对象形状/字符集/方向/来源限定；不扩大表达）
  safety = revalidateOrderBy(binding.boundUserArgs)
  if not safety.ok: return deny(safety.reason, audit(stage=5.5, …))

  // 6.1 形状门禁优先 + 对象级完整授权 + 行策略（ACL/行策略拒绝优先于后续分支）
  authz = authorizeObjects(binding.boundUserArgs, binding.finalRefs, authCtx, snapshot)
  if not authz.allowed: return deny(authz.reason, audit(stage=6.1))
  // 6.2 授权后 REQ-0263 三段式 → 重建 finalRefs → 复验 → 口径门禁 → 曝光正向证明 → 护栏 → 明细规划
  canonicalized = normalizeSchemaPrefixWithinAuthorizedSources(binding.boundUserArgs, authz)
  rebuiltRefs = collectTypedFieldRefs(canonicalized, binding.plan)   // 含三段式规范列；不可解析前缀 fail-closed
  safety2 = revalidateOrderBy(canonicalized); if not safety2.ok: return deny(safety2.reason, audit(stage=6.2))
  caliber = checkCaliberBindingGate(canonicalized, rebuiltRefs, authz)
  if not caliber.ok: return deny(caliber.reason, audit(stage=6.2))
  exposure = proveVisibleColumns(canonicalized, rebuiltRefs, snapshot, authCtx)
  if not exposure.ok: return deny(exposure.publicReason, audit(detail=exposure.internalClass, stage=6.2))
  guard = applyLucyCallGuard(canonicalized, rebuiltRefs, authz)
  if guard.stop: return deny(guard.reason, audit(stage=6.2))
  detailPlan = planDetailExecution(canonicalized, rebuiltRefs, authz, snapshot, generation)
  if isExplainCapability(req.capabilityId): // lucy_explain_query / data_query_explain 早返回
    return explainPlan(canonicalized, detailPlan, authz, snapshot, audit(stage=6.2))
  if detailPlan.denied: return detailDeny(detailPlan, audit(stage=6.2))

  // 6.3 引擎适配与适配后全量复验（强制行过滤 + 明细展开 + 适配字段）
  effectiveArgs = buildEffectiveArgs(canonicalized, authz, detailPlan, engineAdapter)
  adaptedRefs = collectTypedFieldRefs(effectiveArgs, binding.plan)
  safety3 = revalidateOrderBy(effectiveArgs); if not safety3.ok: return deny(safety3.reason, audit(stage=6.3))
  exposure2 = proveVisibleColumns(effectiveArgs, adaptedRefs, snapshot, authCtx)
  if not exposure2.ok: return deny(exposure2.publicReason, audit(detail=exposure2.internalClass, stage=6.3))
  executionPlan = {
    boundUserArgs: canonicalized, effectiveArgs, finalRefs: adaptedRefs, detailPlan,
    resolvedSourceIdentities: authz.sourceIdentities, // (connectionId, schema, sourceName, physicalTable)
    authzSnapshotDigest: authz.digest, publishProofDigest: detailPlan.proofDigest,
    generation, engine, auditRecord: audit(stage=6.3)
  }
  return ok(executionPlan)

function executeOnce(executionPlan):
  // 发送前撤权/代次 barrier；不自行结算预算、不自行写审计盘（均由外层请求生命周期终态唯一持有）
  if not verifyPreDispatchBarrier(executionPlan.authzSnapshotDigest, executionPlan.publishProofDigest, executionPlan.generation):
    return denyPreDispatchBarrier()
  rawResult = dispatchOnce(executionPlan.engine, executionPlan.effectiveArgs)
  return projectFailureOrSuccess(rawResult)   // F2/F3c 已提交优先 → D(local) → A/B/C → F1/F3

function revalidateAfterChange(originalArgs, session, currentAuthCtx, currentSnapshot, currentGeneration, originalSourceIdentities):
  // 纯规划重验：不得调用 executeOnce；外层拿到新 executionPlan 后执行一次、终态经 bindQuestionBudgetSettlement() 结算一次
  newPlan = planQuery(originalArgs, session, currentAuthCtx, currentSnapshot, currentGeneration)
  if newPlan.ok and sourceIdentityChanged(originalSourceIdentities, newPlan.resolvedSourceIdentities):
    return deny("ambiguous_field", audit(stage=6.3-source-changed))
  return newPlan
```

## 3. 验收场景（设计期，本次不执行）

| 场景 | 类别 | 验证要点（含负控、独立真值与可执行修复） |
|---|---|---|
| **SC-01** 维度别名正排、安全复验与修复 | 正向+负控 | 确定性乱序数据集、独立 SQL 有序真值（`asc`/`desc`/缺省、主键并列+唯一第二排序键、有效 `limit`/分页边界冻结具体请求与预期行序列）；alias vs 显式规范字段对照；粒度别名 `{field:"流程类型"}` → `unsupported_order_by_alias_granularity` 零转发；E8 `{field:"坏目标"}` 目标非法零转发 `invalid_arguments:*:order_by_field_unsafe`（对象项）；方向 `"ASC"` 等非法码；**修复后纯 MCP 原意图成交**：改声明/改支持字段后的请求成功且有独立真值。 |
| **SC-02** 混合别名、类型化引用、提取边界与引擎矩阵 | 正向+对抗 | 维度+度量混合别名排序与 SQL 一致；`{expr,name}` 保真、字符串 measures 非别名；字段裁剪身份下合法混合排序成交；隐藏表达式依赖拦截；同名真实裸列规则；无关来源裁剪不误伤；表达式提取边界（合法受支持表达式校验依赖、不可解析/不支持表达式走既有拒绝合同不放行）；语义度量键不误入物理列白名单；KTX/Hive query＋explain/本地 MySQL 原表明细按 §2.3 支持矩阵逐引擎断言（含强制行过滤/投影名/重名确定性拒绝/`jdbcInvokeCount=0`/计数）；explain `executed:false`、`isError` 省略。 |
| **SC-03** 规范化顺序、幂等（成功反例）、三段式与恢复单次执行 | 正向+对抗 | 单源裸字段 `REQ-030-113` 限定后别名绑定成交不误报；幂等以 E9 成功反例验证二次规划保持绑定字段不再命中带点行、直接带点字段请求行 2 拒绝；声明数组反向等价；`REQ-0263` 三段式在阶段 6.2 授权后执行（明细/聚合分支保持原文），无权/不存在/前缀错误 query/explain 配对不可区分且不新增探测；恢复/重验：撤权/目录变化后调用纯 `planQuery`（不 dispatch、不结算、单条审计），通过后外层 `executeOnce` **恰 1 次**、结算 1 次；来源身份变化停绑拒绝；旧 `executionPlan` 不复用；E9 全流程成功。 |
| **SC-04** 冲突矩阵、确定性裁决与修复成交 | 对抗+正向 | 判定表 1–8 行逐行：行1维/度同名→`ambiguous_order_by_alias`；行2 带点声明被引用→同码（对象项；含 E2）；行4/5 粒度与重复目标不同→对应码；行3 相同重复声明可成交（MySQL 重名按既有确定性拒绝断言）；行6 相同度量 expr 成功、行7 不同 expr 拒绝；行8 未匹配走既有；未引用重复不阻断；反向顺序等价；裸列同名；带点 name 不触发来源断言；**每类拒绝的修复路径**（重命名别名/改用规范字段/改支持维度）实际纯 MCP 请求成功并有独立结果真值；拒绝零转发、响应仅引用请求内名称。 |
| **SC-05** 授权零放宽、正向可见列、防探测与竞态 | 对抗 | 工具无权（含构造冲突参数）先于参数诊断零目录/零解析；裁剪身份下隐藏列与未知列配对（query+explain，含跨连接同名）响应逐项一致：`field_not_exposed` 同码/文案/repair/载体/`feedback`、无 `recovery`/`detail_reason`、零下游；内部类别仅受保护审计；正向可见列清单缺失/读取失败→既有 `field_exposure_unavailable` fail-closed；全量来源不受他源裁剪配置影响；曝光事实不可用/行策略/无权表既有语义；可控等待点撤权竞态（授权后/下发前/恢复等待）零下游，恢复后单次执行并仅授权行（独立 SQL）；无目录补证。 |
| **SC-06** 上游分类优先级、计数与负控 | 正向+对抗 | 本地臂 0/0/0；真实上游注入臂恰好 1 次代理转发/1 次返回（无重放），记录转发/编译/DB 三项计数；① 已登记测试映射（默认关闭、生产禁用）命中对应码（`invalid_order_by_field` 转发 1、`retryable:false`/`用法与语义`/`input`）；② 真实 KTX/Hive 无结构化映射纯文本 ORDER BY 失败→`upstream_query_error`/`unknown`（非 input）；③ 伪造上游 `data.reason`/`response_timeout`/`retryable:true`/`Timeout`/`Access denied`/行策略文本→不提升分类、不覆盖恢复/审计/体验指标；④ 敏感原文/SQL/栈/凭据脱敏无泄露；中文三段；既有方言/恢复域语义零回归。 |
| **SC-07** 逐路径信封、值校验与审计终态 | 正向+兼容 | 按 §2.5.1 A1–F3 逐格断言：`feedback` 唯一落位；机器字段确定路径（data 对象/缺失→data；非对象→承载节点级 `result.*`/`error.*` 且 data 保留或同类型占位；非 RPC 顶层；预算/控制面不新增强制键；explain 成功省略 `isError`；SSE 发送前可解码→一次投影/提交，已提交不改写，坏包最小中文兜底）；值校验/脱敏白名单；§2.5.3 六项映射含既有 `row_policy_*`/`field_not_exposed`/`invalid_arguments` golden 回归不改既有分类；`trace_id` 条件相等（仅存在时）；保留既有机器字段；成功响应零改写；`originLayer` 公开信封 Step B 后 `mcp_gateway`、内部观测层不变；既有 `REQ-0236`/方言/D2 零回归；终态审计恰一条（早拒绝/explain/重验/执行各终态含不可生成摘要原因）。 |
| **SC-08** Schema 描述与双 Profile（能力子集口径） | 正向+负控 | canonical/legacy query/explain 能力子集工具名与同义描述；完整工具面由 `REQ-0205` manifest 独立全量验证；旧名直调兼容/未授权旧名既有工具拒绝/`lucy_explain_query` 独立授权；非法 `X-MCP-Tool-Profile` 头 HTTP 400 + `INVALID_TOOL_PROFILE_HEADER`（按 `REQ-0252`）；会话中途不漂移；超时 `kind: gateway_*`；错误/恢复回执工具名同源；`orderBy`/`order_by` 异值冲突唯一映射（`reason:"invalid_arguments"`、审计 `order_by_conflict`、`CONFLICTING_ARGUMENT_ALIAS` 协议标签，映射由共同合同持有）；Step A/B 各自交付范围写明。 |
| **SC-09** 明细联合合同（穷举映射） | 正向+负控 | 按 REQ-0212 穷举映射表逐项断言 31 个 proof reason + 5 个 stage + D2：四类发布权威子码 `index_not_synced`/`recovery_pending`/`execution_unconfirmed`/`generation_mismatch` 命中项返回一致字段（`recovery={governance,handoff,planning,not_executed}`、`next_step.retryable:true`、无矛盾 false、`feedback.category:"governance"`、无扁平 `admin`/`sync_semantic_index`）；未映射/状态读取失败保持 `definition_or_generation_unavailable` 不附同步引导；`detail_grain_internal_error` 保持 D2；既有 `detail_reason`（含 `grain_not_exposed` 既有 detail_reason 且无 recovery）语义保持；同表具备执行准入的聚合对照成功且独立真值（若被准入拒绝记 BLOCKED 不计成功）；explain 仅四类附 `detailExecutable:false` 与一致字段（`isError` 省略），他因既有语义且不进入执行；真实权限拒绝零回归；管理员同步后横幅消退、原纯明细原样成交真实行粒度；零自动 reindex；管理端提示条件与 `pendingDigest`/确认/并发冲突/只读/未点击零 POST 由 REQ-0212 套件覆盖。 |
| **SC-10** 回归、MIP 门禁、隔离对照与清理 | 回归+治理 | 开工/合入实际 diff 风险复核：命中 `acl.ts`/`field-exposure.ts`/共享授权屏障/全局响应提交/共享失败投影→升级 `mip linked`，并须附真实关联套件（UAT-MIP linked）、基线、结果链接；缺失证据/退化阻断；未升级则 `mip local` 独立快照（改前/候选分离）同身份同数据各 10 轮、命中/未命中/等价基线、MCP/API 分列计时与调用次数；**核心回归臂列明具体套件臂**（`UAT-SUITE-INQUIRY-FAILURE-FEEDBACK` 关键臂、`REQ-0205` 双 Profile、`UAT-SUITE-DETAIL-SYNC-GUIDANCE`、`UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION`、`REQ-0235`/`REQ-0236` 明细恢复回归）**任一 FAIL 或未执行且无授权豁免即阻断 S5**；清理：撤销凭据、恢复配置、`docker compose down` 保卷、无遗留无主容器。 |

## 4. 风险与门禁

- 别名/授权/曝光顺序与表达扩大：§2.1 阶段 5.5 + 纯规划/单次执行 + 类型化引用；SC-01/02/05/03 对抗。
- 判定表互斥穷尽与幂等：§2.2.3 行 1–8 + E1–E10（仅成功绑定幂等）；SC-03/04。
- 隐藏/未知正向证明：§2.2.5 可见列清单；缺失 fail-closed；SC-02/05。
- 载体/唯一 feedback/trace 条件：§2.5.1 A1–F3 与值校验；SC-07。
- 可信分类/恢复域优先级：§2.5.4 ④ 级优先级；禁止文本/自报提升；SC-06/07。
- 明细联合合同：REQ-0212 穷举映射 + REQ-0235/0236 基线；SC-09。
- 热点文件并发：`mcp-proxy.ts`、`lucy-query-normalization.ts`、`query-guardrails.ts`、`inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts`、`field-exposure.ts`、`acl.ts`、`schema-prefixed-field-reference.ts`、`webui/server/hive/*`、`plain-mysql-detail-compile.ts`；按 §2.7 串行。

## 5. 对既有合同与文档的显式修订清单

| 文档 | 修订点 |
|---|---|
| [`lucy-20261218-detail-query-sync-index-guidance-spec.md`](lucy-20261218-detail-query-sync-index-guidance-spec.md) | 对齐 §2.6：穷举映射表（31 proof reasons + 5 stages + D2）；四类子码；`recovery/governance/handoff/planning/not_executed`；`next_step.retryable:true`；explain 早返回且 `isError` 省略；管理端提示以 `pendingDigest`/当前生效证明/确认/并发保护为条件；受影响画像与 Terminology Compliance；同步其 Plan/suite/cases/fixtures/测试台登记。 |
| [`lucy-20261210-hive-partition-detail-recovery-spec.md`](lucy-20261210-hive-partition-detail-recovery-spec.md) / [`lucy-20261210-req0235-semantic-generation-observability-fix-spec.md`](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) | 按 §2.6 受控修订/引用四类细化子码；不修改其已收口 `recovery` 枚举、`detail_grain_internal_error` D2 语义与既有 `detail_reason` 映射。 |
| [`lucy-20261213-schema-prefixed-field-reference-spec.md`](lucy-20261213-schema-prefixed-field-reference-spec.md)（`REQ-0263`） | 不将三段式前移至 ACL 前；保留其授权后路径与明细/聚合分支，在阶段 6.2 与别名绑定/最终安全复验衔接；无权/不存在保持不可区分。 |
| [`lucy-20261212-inquiry-failure-feedback-spec.md`](lucy-20261212-inquiry-failure-feedback-spec.md) | 仅增量登记新码到 `inquiry-feedback.ts`/`audit-classification.ts`/`audit-trace-span.ts`、新键值校验与白名单；不改其正文。 |
| [`lucy-20261212-mcp-tool-registry-and-compatibility-spec.md`](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)（`REQ-0252`） | 共同冻结 `order_by_conflict`↔`CONFLICTING_ARGUMENT_ALIAS` 唯一公开映射（对外 `reason:"invalid_arguments"`、审计 `reason_param` 保留细分码、协议标签不新增第二公开 `reason`）；写明 Step A（内部注册表）/Step B（默认 canonical、`originLayer:"mcp_gateway"`、工具名回执派生、`gateway_*`）各自交付范围。 |
| `REQ-0137` / `REQ-0285` | `REQ-0137`（0.44.0）新码同表登记、终稿确权时双向复核；`REQ-0285`（`v0.44.x` 候选，其 §3.5/§3.6）不是 0.44.0 必选依赖，仅后续合入时同表登记。 |
| [`lucy-20261214-query-argument-normalization-spec.md`](lucy-20261214-query-argument-normalization-spec.md)（`REQ-030-113`） | 协同约束阶段 4 `inferSingleSourceQueryArgs` 保留 `{expr, name}` 与 `{field, name}` 对象形态不降级为裸字符串，避免丢失别名 `name`。 |
| [`lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md`](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)（`REQ-0286`） | 共享同一 `publish-authority` 事实源与 `detail_reason` 白名单；升级重启后的零变更代次确认与健康时间戳刷新由 `REQ-0286` 独立持有。 |
| `docs/releases/v0.44.0-scope.md` / 需求池 / `docs/README.md` / `docs/plans/README.md` | 同步 `v0.6-draft` 与 R5 清零修订状态；保持范围表连续。 |

## 6. 受影响画像（主路径可用性复核）

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。按 4 画像与冻结子面逐行判定；子面不一致时写复合判定并逐子面给依据；**主路径可用性复核（第一性原理）**：本条仅收紧非标准/歧义请求，所有新增拒绝均给出可执行纯 MCP 修复，且验收要求修复后的原业务意图请求实际成交（SC-01/04/06/09），不存在无逃生的不可用。

| 画像 | 变更前体验 | 变更后体验 | 判定（最差口径） | 依据（验收编号） | 负向时的补偿路径（验收编号） |
|---|---|---|---|---|---|
| P1 问数方 | 维度别名排序失败/耗时下游报错、失败文本难解析；非标准请求偶发被下游意外接受 | 标准问数主路径（维度/度量混排、结构信封）改善；**旧非标准请求（带点声明碰撞、granularity 别名排序、重复别名目标不同）由下游意外放行或模糊报错变为本地确定性拒绝，局部体验 ↓（最差口径）**（注：大小写不符不触发本地别名拒绝，按 §2.2.3 行 8 走既有普通字段路径） | **P1·问数面 ↓（最差口径：旧非标准请求收紧；主路径可用性复核通过见补偿）/ P1·报告面 ＝（未触碰）** | SC-01、SC-02、SC-03、SC-06、SC-07、SC-09 | 每类拒绝给可执行纯 MCP `reason`+`repair`；实际执行修复后请求成交并独立真值验收：重命名/改用规范 `source.field`（SC-04）、granularity 改用受支持非粒度维度或去掉该排序（SC-01/04）、单来源裸字段仍由 `REQ-030-113` 自动限定（SC-03）；含 E9 成功与修复成交用例 |
| P2 治理方 | 别名口径不一致、错误信封未登记新码可能误分权限 | 请求内显式绑定、冲突 fail-closed、零放宽、隐藏/未知配对等价、新码逐行登记 | P2·语义口径面 ＝（未触碰语义层/Wiki/Skill/Eval）/ P2·权限授权面 ＝ | SC-03、SC-04、SC-05、SC-07 | —（纯防御性） |
| P3 运维方 | 上游纯文本难归因、审计缺规范化摘要 | 统一信封字段/路径/审计六项；可信分类优先级；内部观测层不被中性化污染；终态单条审计 | P3·交付运维面 ＝（未触碰部署/升级/出包）/ P3·运行观察面 ↑ | SC-05、SC-06、SC-07、SC-09 | — |
| P4 管理层 | 失败回执矛盾、答复质量受影响 | 成功业务数据/统计口径/失败分母不变；失败原因解释更一致 | P4·口径质量面 ＝（未改口径定义/覆盖率统计）/ P4·业务结果面 ＝（成功数据零改写） | SC-07、SC-10 | — |

**范围外裁定项（提请委托人 2026-12-18 确认）**：粒度维度别名排序在 KTX 0.16/Hive 既有能力下无可证明的语义等价 `orderBy` 表达，v0.6 保留确定性拒绝；若委托人不接受该收紧，应在 S3 前缩窄/移除该子场景或单列后续需求。其余可等价修复的新增拒绝均附纯 MCP 修复成交验收。

## 7. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（不新增产品概念或 WebUI 导航菜单项）

- 复用既有术语/错误码：`ambiguous_field`、`invalid_arguments`、`field_exposure_unavailable`、`field_not_exposed`、`acl_denied`、`InquiryFeedback`、`recovery`、`next_step`、`traceId`、`originLayer`。
- 本 Spec **拟新增**公开理由码（须在 `inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts` 登记，见 §2.5.3）：`ambiguous_order_by_alias`、`unsupported_order_by_alias_granularity`、`invalid_order_by_field`、`upstream_query_error`（尚未实现，禁止描述为已存在）。
- Trace ID 中文主术语“调用链路 ID”（字段名 `trace_id`/`traceId`）；`orderBy`/`order_by`、`granularity`、`detail_reason`、`feedback` 为协议/机器字段名，展示时添加翻译防御（`translate="no"`/`notranslate`）。

## 8. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.6-draft | 2026-12-18 | 按第 5 轮联合评审（Codex CLI 9 P0 + tl 8 P0）逐项清零修订：① R5-P0-01 分离 `originalKey` 与阶段 4 裸字段限定结果，明确 `orders.region` vs `sales.orders.region` 在阶段 5 不等价，并显式协同 `REQ-030-113` 保留 `{expr,name}`/`{field,name}` 对象形态；② R5-P0-02 伪代码补全阶段 6.2 重建 `finalRefs`、`checkCaliberBindingGate()`、阶段 6.3 适配后复验、移除 `executeOnce` 内预算结算、将来源变化码修正为已登记 `ambiguous_field` 并定义 4 元组；③ R5-P0-03 对齐 `acl.ts` 扫描键（`sort`/`sorts`/`groupBy`/`group_by`/`joins`/`join`/`having` 形状门禁优先 + 5 核心类型化载体），不将未实现 `REQ-0137` AST 当现存前提；④ R5-P0-04 移除虚构 `leaseId`/`sendPermit` 与“预算释放”，完全对齐 `bindQuestionBudgetSettlement()` 外层终态单次结算；⑤ R5-P0-05 将 F2/F3c 已提交检查置为优先级 0，限定 D 类仅 `origin=local`，明确冒号折叠优先于原码回显，`SAFE_TRACE_ID` 改回 64 字符上限，给 F3b 增补明确失败态前提；⑥ R5-P0-06 用现存 7 项 `UPSTREAM_TRUSTED_REASONS` 替换虚构集合，分离既有方言规则与伪造文本负控，要求所有二次分类器消费单一可信结果；⑦ R5-P0-07 修正 `recovery_pending` 禁止同步 CTA（避免 409），补齐 `detail-grain.ts` 全部 9 个 stage 并保留 `PublishedContentUnavailableError` 在 `definition_or_generation_unavailable`，对齐 `capabilityId` explain 路由；⑧ R5-P0-08 禁止 MCP 热路径全扫 `readPublishPendingSnapshot`，改用 generation 绑定来源级缓存并对齐 `owner|operator` 角色模型；⑨ R5-P0-09 修正 §6 移除“大小写不符”本地拒绝矛盾，逐码列出 `row_policy_*` 与 `field_not_exposed` 固定分类。 |
| v0.5-draft | 2026-12-18 | 按第四轮评审（BLOCKED：9 P0／6 P1／5 组 P2）及追加第 5 轮（邀请 tl 参与）修订：① R4-P0-01 带点声明集合仅收 `name`，显式规范字段 E11 成功、字段规范化比较口径与 E12、内部 `replanFromResolvedPlan` 固定点接口与 E9 幂等；② R4-P0-02 `REQ-0263` 优先级表与不可区分范围、6.2 重建 `finalRefs`；③ R4-P0-03 正向可见列权威生成算法/键/overlay 适用、引用载体全集与表达式提取边界；④ R4-P0-04 阶段 6.3 适配后完整复验、`executionPlan` 授权摘要/租约/发送许可、预算/终态审计生命周期与来源变化用既有 `ambiguous_field`；⑤ R4-P0-05 公开 reason 仅登记码+显式折叠、B 类本地/上游分列、信封匹配优先级、F3 三态与 trace 条件；⑥ R4-P0-06 生产者资格与受控例外白名单、legacy 安全码集合、恢复生成器并存裁决与逐引擎计数；⑦ R4-P0-07/08 联动修订 REQ-0212 穷举映射/恢复权限/管理端来源级状态与全局确认；⑧ R4-P0-09 补偿证据链与粒度范围外裁定项；⑨ R4-P1 逐项回应（六项逐码、对象项用例、引擎 PASS、冲突码双边、MIP linked 预列、审计纯构造与终态持久化分离）。 |
| v0.4-draft | 2026-12-18 | 委托人授权追加新一轮评审后，按第三轮评审（BLOCKED：9 P0／6 P1／4 组 P2）修订：① R3-P0-01 判定表改为互斥穷尽 1–8 行（含普通唯一维度/度量成功行），规范化后判目标身份，E1–E10 样例与成功幂等反例 E9；② R3-P0-02 `REQ-0263` 三段式不前移，保留授权后路径阶段 6.2，仅授权可见来源/既有分支/不可区分，补 query/explain 配对；③ R3-P0-03 正向可见列清单事实源、适用口径按身份+连接+来源、提取边界与语义/物理分流、不可用 fail-closed；④ R3-P0-04 `planQuery` 纯规划与 `executeOnce` 单次执行分离、`executionPlan` 含强制行过滤/明细展开/适配复验、重验禁 dispatch/单次结算/来源变化停绑；⑤ R3-P0-05 §2.5.1 逐路径 A1–F3 矩阵（缺 data 上游、非对象 data 承载节点级路径、非 RPC/预算边界、explain 省略、SSE 三态、trace 条件相等）与值校验白名单；⑥ R3-P0-06 计数按阶段冻结（本地 0 转发 vs 可信上游 1 次转发）、可信分类四级优先级、测试 adapter 隔离、禁止二次分类/自报提升；⑦ R3-P0-07 联合合同要求 REQ-0212 穷举映射表、`next_step.retryable:true` 唯一表述、`grain_not_exposed` 边界；⑧ R3-P0-08 管理端提示/同步条件（`pendingDigest`/当前生效证明/确认/并发保护/只读/零 POST/聚合对照准入）；⑨ R3-P0-09 画像按最差子面改判 P1·问数面 ↓ 并给纯 MCP 修复成交补偿与验收；REQ-0212 补画像/术语；⑩ R3-P1：逐引擎支持矩阵与 PASS 条件、冲突映射与非法 Profile 断言、linked 升级要求与核心回归清单、终态单条审计、用例对象项修正；P2 文本与现值同步。 |
| v0.3-draft | 2026-12-18 | 按 R2（8 P0／7 P1／4 P2）修订：参数对象分层、带点集合、类型化引用、公开等价类、逐载体矩阵、六项映射、可信适配器、联合合同、入口矩阵、MIP/画像/术语。 |
| v0.2-draft | 2026-12-18 | 按 R1（6 P0／9 P1／4 P2）修订：冻结七阶段、判定表、REQ-0259 增量、联合合同、Step B 波次、双 Profile、测试台登记、画像/术语。 |
| v0.1-draft | 2026-12-18 | 初稿（排序维度别名、Tool Schema 描述、MCP 错误信封统一；SC-01～SC-08）。 |
