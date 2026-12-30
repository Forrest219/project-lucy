# REQ-0372 指标绑定规范来源输出、`data_query_run` 字符串过滤前缀规范化、上游错误留痕与 `op=between` 契约对齐 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.0 |
| 阶段 | S5 |
| 稳定 ID | `REQ-0372` |
| 台账号 | 无 |
| 需求台 | [REQ-0372](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) · 缺陷 P1（不入既有核心分母）· 目标版本 `v0.45.1` |
| 目标版本 | v0.45.1 |
| 独立终审 | [REQ-0372 S2 独立对抗终审与闭合记录](../reviews/2026-12-30-req0372-s2-independent-review.md) · 2026-12-30 |
| 验收夹具 | [lean](../qa/uat/suites/req0372-string-filter-prefix-and-between/fixtures.md)（见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，复用已有具名卷，小批量自建隔离数据） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S5｜功能合同已收口（SC-01～SC-11 隔离 Docker `lean` 纯 MCP 与跨方言单测 PASS，见[收口记录](../reviews/2026-12-30-req0372-s5-closure-record.md)；≠ 可上线） |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1、完成 S2 独立终审并明示授予 S3 开发授权（含代码实施、单测与隔离验收；切版与发布另行授权） |
| 配对 Plan | [lucy-20261230-string-filter-prefix-and-between-contract-plan.md](../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md) |
| 测试台 | [UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN](../qa/uat/suites/req0372-string-filter-prefix-and-between/suite.md) · **PASS**（[2026-12-30 跑次](../qa/uat/suites/req0372-string-filter-prefix-and-between/runs/2026-12-30-req0372-lean-mcp/report.md)） |
| 关联既有合同 | [REQ-0242](lucy-20261211-metric-binding-mcp-spec.md) · [REQ-0263](lucy-20261213-schema-prefixed-field-reference-spec.md) · [REQ-0291](lucy-20261224-query-filter-field-validation-spec.md) · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [REQ-0259](lucy-20261212-inquiry-failure-feedback-spec.md) · [REQ-0137](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md) · [REQ-0219](lucy-20261209-lucy-io-full-record-spec.md) · [REQ-0282](lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) |
| 输出位置 | `docs/specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：消费侧纯 MCP 问数链路（`metric_search`/`metric_get` → `data_query_explain` → `data_query_run`）不再因物理 `schema.table` 前缀、复合字符串过滤或结构化 `op=between` 迫使用户贴手工提示词绕行：输出端在已授权且唯一可解时提供保留原大小写的规范 `sourceName`，输入端在 ACL 前纯语法展开 `op=between` 为 `gte`/`lte`、在 ACL 后词法级规范化合法三段前缀，非法入参在执行前返回可读错误码与可执行下一步，且审计错误摘要真实对应改写前上游响应。
- 本条出口：SC-01～SC-11 的自动化单测、组件集成测试与隔离 Docker `lean` 档纯 MCP 实跑证据，成对覆盖「约束拦截」与「合法主路径成交」，并完成 `mip local` 局部对照。
- 不在本条出口：客户现网日志取证、`data_schema_get` 读源失败修复（归 `REQ-0282`）、`forwardAuthorizedLucyQuery`（`mcp-proxy.ts:15898` 历史内部直发辅助）、KTX 上游源码改动、WebUI 界面或导航变更、整库 Agent 旅程、系统级 MIP 性能基线与版本发布取证。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：消费侧纯 MCP Agent（P1 问数方）按标准路径从 `metric_get` / `metric_search` 取得指标绑定后调用 `data_query_run` / `data_query_explain` 执行带日期区间过滤的聚合或明细问数，无需依赖任何手工规避提示词即可一次查对；当入参不合法或上游编译失败时，调用方获得明确错误码与可执行修正路径，运维方（P3）可凭真实审计摘要哈希与 KTX/Doris 日志对照定位。

取舍：双端止血——① 输出端在 `metric_search` / `metric_get` 仅基于当前调用方已授权元组（及 legacy 兜底 `sourceMap`）唯一解析原大小写规范 `sourceName` 并规范化匹配前缀的 `measure_ref`（不改变 `unbound`/`broken_link`/未授权零侧信道边界）；② 输入端在 `aclCheck` 前执行零目录查询的纯语法 `op=between` 校验与展开（兼容 RLS `scoped-filter-guard` 与非受保护路径），在 `aclCheck` 后执行独立词法级三段前缀规范化（覆盖复合字符串 `filters` 与 `measures`，取消聚合查询不可解析前缀静默放行，不破坏 `decision.normalizedArgs` 与 `caliber-binding.ts` 字符串防绕过约束），并仅对用户原始过滤执行字符串字段护栏（绝不扫描代理注入的 `forced_filters`）；③ 可观测端在任何响应体改写前采样原始上游载荷写审计 `errorDetail`，保留 `REQ-0219 D8` 闭集 `sqlMissingReason = "upstream_no_sql"`，并以两阶段「先净化再细化」输出受控 `upstream_filter_compile_error` 与结构化错误码字段。不新增 MCP 工具、不放开原始 SQL、不放宽 RLS 门禁、不改动 WebUI。

可验证结果：SC-01～SC-11 验证 `metric_get` 输出规范 `sourceName`、合法 `schema.source.col` 复合过滤与 `measures` 单次成交、结构化 `op=between` 按逐路径支持矩阵闭区间准确执行、非法前缀/字段/坏 `between` 边界零上游本地拦截、审计 `errorDetail` 精确匹配改写前上游原始字节、`explain` 与 `run` 口径一致且未授权/隐藏列零泄露。

## 问题背景与证据锚点

详见需求正文[来源与背景](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md#来源与背景)。六处代码锚点（基于 `main` `f6e21572b`）：

| 缺口 | 现行代码锚点 | 现行缺陷 |
|---|---|---|
| G0 指标绑定原样吐出物理表名 | `webui/server/proxy/metric-tools.ts:311-315, 455`；`mcp-proxy.ts:13808, 13877` | `executeMetricSearch` / `executeMetricRead` 直接透出 `metric.binding.source`（如 `dm.dm_uid_info_i_d`），未按已授权元组输出可直接用于 `data_query_run` 的规范 `sourceName` 与 `query_measure_ref` |
| G1 字符串过滤前缀改写不全 | `webui/server/proxy/caliber-binding.ts:381-391`；`schema-prefixed-field-reference.ts:84-101` | `parseFilterStringField` 缺 `between`/`not between`/`is null`/`is not null`/前导 `(`；`rewriteStringFilterItems` 只改写首字段且含前导空格切片偏移 |
| G2 `measures` 未改写、聚合静默放行与提示未鉴权 | `schema-prefixed-field-reference.ts:114-169`；`mcp-proxy.ts:3300-3328, 9181-9195, 11121-11572` | `normalizeSchemaPrefixedFieldRefs` 未处理 `measures` 且聚合遇 `unresolvable` 静默放行；`qualifiedDetailFieldHint` 跳过聚合且未按调用方可见授权裁剪提示；`runSemanticReadRevalidation` 仅在 `orderedAggregate` 重跑规范化；`decision.normalizedArgs` 于 `:11567` 覆写 `toolArgs` |
| G3 字符串过滤绕过字段护栏 | `query-guardrails.ts:569-601, 624, 1129`；`mcp-proxy.ts:11589, 14044` | `collectFilterFieldLeafs` 仅扫描结构化 `{ field }` 且跳过单字符串 `filters`；列匹配区分大小写；`applyLucyCallGuard` 在 `forced_filters` 注入后执行且跳过 `lucy_explain_query` |
| G4 审计摘要哈希失真与错误码丢失 | `mcp-proxy.ts:5390, 5519-5542, 8194-8354, 8390-8397`；`inquiry-feedback.ts:440-500, 1463, 1994-2009` | 先改写 `body`（含 `applyDialectRecovery`/`withRecovery`/`finalizeDecodedFailure`）再调 `replaceExternalErrorDetail` 导致 `bytes≈333` 为兜底中文长度；上游过滤编译错无受控分类器；`failureCategory`/`reason`/`traceId` 未稳定保留在后净化 `data` 中；`preservedReason` 未纳入 `filters_between_bounds_invalid` 与 `filters_op_unsupported` |
| G5 `op=between` 与 `explain` 契约缺口 | `mcp-proxy.ts:2044-2057, 2760-2825, 3183-3184, 3802-3996, 12317`；`acl.ts:6953`；`scoped-filter-guard.ts:39-99, 606-635`；`hive/row-policy.ts:595` | `normalizeLucyFilterOp` 与 `scoped-filter-guard` 不含 `between`；Schema `filters[].op` 无 `enum`；`lucyExplainQuery` 不执行字段护栏、未接收规范化计数且无字符串过滤风险提示 |

## 功能契约与边界

### 1. G0：`metric_search` / `metric_get` 权威语义来源名输出

1. **适用前提与零侧信道边界（继承 `REQ-0242` / `AUTH-02` / `AUTH-03`）**：
   - 仅对 `governance.status === "certified"`、`binding.status !== "unbound"`、已通过 `canAccessMetricWithPermissions(metric, permissions)` 且 `!hasBrokenLinkIssue(...)` 的健康绑定指标生效。
   - `unbound`、`broken_link`、草稿/已废弃或未授权指标的返回行为与既有 `REQ-0242` 100% 保持一致，绝不新增或泄露任何 `source` / `binding` / `query_measure_ref` 字段。
2. **权威 `sourceName` 解析规则（保留原大小写、绝不猜测）**：
   - **优先路径（Role / 能力元组）**：在当前调用方 `permissions.capabilities` 与 `permissions.sources` 中收集所有满足 `matchesSourceCandidate(candidate, conn, src)` 且 `candidate.sourceName` 非空的条目，按 `sourceName.toLowerCase()` 去重并保留**原始大小写 `sourceName`** 及匹配条目的 `schema`（若所有命中条目 `schema` 大小写无关一致则记录 `matchedSchema`）。仅当去重后**恰好为 1 个**规范 `sourceName` 时，采用该 `{ sourceName, schema }`。
   - **Legacy 白名单兜底路径**：仅当 `permissions.legacyAllow === true` 且能力/来源元组命中数为 0 时（调用方已通过 `canAccessMetricWithPermissions`），按需异步加载 `options.sourceMap ?? await committedSourceMap()`；先按反向物理表查找 `sourceMap.reverse`（或遍历 `sourceMap.forward` 仅匹配当前 `connectionId` 且 `physicalTable` / `${schema}.${sourceName}` 大小写无关等于 `binding.source` 的条目），仅当唯一命中 1 个条目时返回其原大小写 `{ sourceName, schema }`。
   - 若命中 0 个或多个不同 `sourceName`（歧义/未编译/不可判定），**保持原 `metric.binding.source` 不改写**（fail-closed，绝不凭 `.split(".").pop()` 硬切）。
3. **响应字段规范化**：
   - **类型扩展**：在 `MetricSearchResultItem` 与 `MetricReadToolResponse`（`metric-tools.ts`）中新增可选字段 `query_measure_ref?: string`，在 `executeMetricSearch` / `executeMetricRead` 的 `options` 中新增可选 `sourceMap?: SourceMapState` 以便单测注入。
   - **三段 `measure_ref` 严格校验**：仅当 `measure_ref` 形如 `s.t.m` 且 `s` 与 `matchedSchema` 大小写无关一致且 `t` 与 `canonicalSourceName` 大小写无关一致时，才将其规范化为 `${canonicalSourceName}.${m}`；若 `s` 不匹配或 `matchedSchema` 未知，保持原 `measure_ref` 不误剥。
   - **`metric_search` 单项**：当唯一解析出 `canonicalSourceName` 时，`item.source = canonicalSourceName`；原裸 `measure_ref`（如 `"total_gmv"`）保持原样以兼容 `REQ-0242` 既有测试，同时填充 `query_measure_ref: "${canonicalSourceName}.${bareOrStrippedMeasure}"`。
   - **`metric_get` 响应**：返回 `binding` 浅拷贝（绝不修改内存缓存的原始 `MetricItem`），将 `binding.source` 规范化为 `canonicalSourceName`，规范化匹配三段 `binding.measure_ref`，并在 `binding` 上提供可直接传入 `data_query_run.measures` 的 `query_measure_ref`。
   - **撤销与实时性（`AUTH-08`）**：每次调用均基于当次 `resolvedPermissions.permissions` 实时计算，权限撤回后立即返回 `metric_not_found`。

### 2. G5-A：ACL 前纯语法 `op=between` 校验、中央展开与逐路径矩阵

1. **为什么必须在 `aclCheck` 之前执行（闭合 B1）**：
   - `aclCheck`（`acl.ts:6953`）内部会直接调用 `validateAndPrepareProtectedLucyQueryArgs` → `scoped-filter-guard.ts`；若 `between` 留到 `aclCheck` 之后展开，所有 RLS 受保护表上的合法 `op=between` 查询都会在 `aclCheck` 内提前被拒为 `filters_tree_unsafe_on_scoped`。
   - 因此，`validateAndExpandBetweenFilters(toolName, args)` 作为**零目录查询、零权限查询、零列存在性探测**的纯语法转换步骤，在 `mcp-proxy.ts:9928`（紧随 `normalizeWhereAliasToFilters` 之后、进入 `aclCheck` 之前）同步执行。无论 `field` 指向可见列、隐藏列还是不存在列，坏 `between` 边界均返回完全相同的纯语法错误，**零 `AUTH-03` 侧信道**。
   - **范围边界**：覆盖主入口 `lucy_query`（`data_query_run`）与 `lucy_explain_query`（`data_query_explain`）以及语义维护等待后的 `runSemanticReadRevalidation`；历史内部转发辅助 `forwardAuthorizedLucyQuery`（`mcp-proxy.ts:15898`）不在本条范围。
2. **接受形态与强入参校验**：
   - `normalizeLucyFilterOp` 新增 `"between"`（大小写无关、去首尾空白；本期不新增 `not_between`）。
   - 边界来源：允许 `item.value` 或 `item.values`；若两者同时提供（非 `undefined`）且值不同，直接拒绝。
   - 边界值约束：必须为**长度恰好为 2 的数组 `[low, high]`**；`low` 与 `high` 均须为非空标量——非空 `string`（`trim().length > 0` 且长度 `<= 512` 字符，与 `MAX_SCOPED_FILTER_STRING_LENGTH` 对齐）或有限安全 `number`（`Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER`）；明确拒绝 `null`、`undefined`、`boolean`、空串、超长串、数组、对象。
   - 校验失败一律在执行前返回 `invalid_arguments:<tool>:filters_between_bounds_invalid`（`category: "input"`，`retryable: false`），并写入 `inquiry-feedback.ts` 的 `preservedReason`、`LOCAL_REASON_CATEGORY` 与中文提示模板（`op="between" 仅接受长度为 2 的非空标量数组 [start, end]（单端字符串不超过 512 字符），或拆分为 ">=" 与 "<=" 两条过滤条件。`），同步登记 `detail-recovery.ts` 与 `audit-classification.ts`。
3. **中央展开规则与深度边界**：
   - 顶层单对象 `filters: { field, op: "between", value: [low, high] }` → 转为数组 `[{ field, op: "gte", value: low }, { field, op: "lte", value: high }]`（0 增深）；
   - 顶层 `filters: [...]` 数组内遇到合法 `between` 叶子 → 原位拼接为 `{ field, op: "gte", value: low }, { field, op: "lte", value: high }`（0 增深）；
   - `{ and: [...] }` 组内遇到合法 `between` 叶子 → 原位拼接到同一 `and` 数组内（0 增深）；
   - `{ or: [...] }` 臂内遇到合法 `between` 叶子 → 原位替换为 `{ and: [{ field, op: "gte", value: low }, { field, op: "lte", value: high }] }`（布尔等价，树深 +1，受既有 `scoped-filter-guard.ts` `MAX_SCOPED_FILTER_TREE_DEPTH = 3` 与叶子数上限约束）。
   - 审计留痕：`argsSummary` 记录展开前原始入参（可观测用户使用了 `between`），`argsExec` 记录展开后执行形态。
4. **逐执行路径支持矩阵（闭合 B3，绝不过度承诺）**：

| 执行路径 | 顶层平铺 `between`（展开为 2 条 `gte`/`lte`） | `{ and: [between] }` | `{ or: [between] }`（展开为 `{ or: [{ and: [gte, lte] }] }`） | 边界说明 |
|---|---|---|---|---|
| KTX 普通聚合 / 明细（`mcp-proxy.ts`） | 支持 | 支持 | 支持（总深 `<= 3`） | 展开为 `gte`/`lte` 后由既有 `normalizeLucyFilterForUpstream` 编译 |
| RLS 受保护表（`scoped-filter-guard.ts`） | 支持（0 增深） | 支持（0 增深） | 仅当展开后 `maxDepth <= 3` 且未超叶子上限时支持 | 如 `{ and: [{ or: [between] }] }` 展开后 `maxDepth = 4`，按 `REQ-0137` 拒为 `filters_tree_unsafe_on_scoped`；字面量由既有 `scoped-sql-literal.ts` 校验 |
| MySQL / Doris 原生明细直查（`plain-mysql-detail-compile.ts`） | 支持 | 沿用现有扁平叶子约束 / 回退路径 | 沿用现有扁平叶子约束 / 回退路径 | `bindUserFilter` 仅处理平铺叶子，嵌套组按既有合同降级或拒错，不静默丢条件 |
| 冻结明细（`detail-fetch-filters.ts`） | 非分区列支持 | 沿用既有扁平叶子拒绝 | 沿用既有扁平叶子拒绝 | `partitionKey` 维持既有合同要求显式 `=` 或 `IN`，不因 `between` 放宽分区边界 |
| Hive 行权限（`hive/row-policy.ts`） | 支持（原生接受 `gte`/`lte`） | 受保护 `CanonicalFilterTree` 支持；非树路径维持平铺叶子 | 受保护 `CanonicalFilterTree` 支持（`maxDepth <= 3`）；非树路径维持平铺叶子 | 绝不静默丢弃任一边界条件 |

5. **Tool Schema 向后兼容（闭合 M4）**：
   - 更新 `semanticQueryInputProperties`（`mcp-proxy.ts:2044-2057`）的 `filters[].op`：为不破坏既有使用 `eq`/`ne`/`gt`/`gte`/`lt`/`lte` 别名的严格 MCP 客户端，`enum` 显式包含规范操作符与标准别名：`["=", "!=", ">", ">=", "<", "<=", "eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "contains", "like", "starts_with", "ends_with", "is_null", "is_not_null", "between"]`，并在 `description` 推荐使用 `=`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `not_in`, `contains`, `like`, `starts_with`, `ends_with`, `is_null`, `is_not_null`, `between`（注明 `between` 需配 `[start, end]` 二元数组）。
   - 同时将 `invalid_arguments:lucy_query:filters_op_unsupported` 与 `invalid_arguments:lucy_explain_query:filters_op_unsupported` 纳入 `inquiry-feedback.ts` 的 `preservedReason` 与中文提示模板，返回明确支持的操作符列表。
   - **响应字段口径（闭合 M4）**：`respondInvalidArguments` 保持既有 `data.reason = publicFailureCode(...)`（即 `"invalid_arguments"`），同时在 `data.detail_reason`（或既有 `detail_reason` 约定）与审计 `decisionReason` 记录完整子码（如 `invalid_arguments:lucy_query:filters_between_bounds_invalid`），在 `data.feedback` 与 `content[].text` 给出定向中文修复指引。

### 3. G1 / G2 / G3：授权后词法级三段前缀规范化、聚合一致拒错与用户字符串字段护栏

1. **独立词法扫描器（与 `caliber-binding.ts` 解耦，闭合 M2）**：
   - 新增独立纯函数模块 `webui/server/proxy/filter-lexical-scanner.ts`（单次 $O(n)$ 线性扫描，无回溯正则），供 `schema-prefixed-field-reference.ts` 与 `query-guardrails.ts` 共享；**不放松** `caliber-binding.ts:381` 的 `parseFilterStringField`（保持口径绑定对复合字符串过滤的严格防绕过语义），同时仅在 `caliber-binding.ts` 的 `collectFilterFields` 中增加对 `{ and }` / `{ or }` 结构化过滤树的递归遍历，确保 `between` 展开后的结构化树正常通过口径绑定校验。
   - **词法边界规则**：
     - 跳过单引号 `'...'`（正确处理 `''` 与连续反斜杠转义如 `'abc\\'` 后闭合引号）、双引号 `"..."`（处理 `""`）、反引号 `` `...` ``（处理 `` `` ``）、单行注释 `-- ...\n` 与块注释 `/* ... */`。字面量与注释内的一切 `a.b.c` 绝不参与识别、改写或拒绝（守住 `LUCY-004`）。
     - 识别非字面量/非注释区域的点分标识符链 `p1.p2[.p3...]`: 每段满足 `/^[A-Za-z_$][A-Za-z0-9_$]*$/`，且**左侧紧邻字符不得是 `[A-Za-z0-9_$]` 或 `.`**（避免将数字科学计数法 `1e3.a.b` 或带小数后缀的片段误判为标识符），**右侧紧邻字符不得是 `[A-Za-z0-9_$]`**；若标识符链右侧跳过空白后紧跟 `(`，则将其视作 SQL 函数调用（如 `db.schema.fn(...)` / `date_format(...)`），在字段护栏中跳过、在三段前缀改写中仅对非函数调用标识符执行。
     - 对段数 `=== 3` 的非函数标识符 `schema.source.col`：查当前 `connectionId` 的权威 `sourceMap`，仅当 `schema` 与 `source` 的 `canonical schema` 大小写无关完全一致时原位替换为 `source.col`（精确保留周围前导空格、括号、操作符、大小写与字面量字节）；不匹配、来源不存在或段数 `>= 4` 一律判 `unresolvable = true`。
     - 说明：KTX 语义查询语法不支持三段 JSON/Struct 路径访问；若聚合查询需读取半结构化子键，应通过语义层 Overlay `expr` 声明列，本条在聚合查询中将未匹配权威 `sourceMap` 的 3+ 段标识符统一判 `unresolvable` 不构成有效主路径倒退。
2. **`measures` 覆盖、计数兼容与 `decision.normalizedArgs` 顺序闭合（闭合 B1、M2）**：
   - `normalizeSchemaPrefixedFieldRefs` 扩展覆盖 `measures`（字符串 `"schema.source.measure"` 与 `{ expr, name }` 内的 `expr` 词法替换，保留 `name` 不变）、`dimensions`、`order_by`、`orderBy`、`segments` 与 `filters`（含顶层单字符串、数组与 `{ and }`/`{ or }` 嵌套树内的对象叶子和字符串项）。
   - 保留 `SchemaPrefixedFieldRefNormalization.normalizedCount` 的既有按顶层字段节计数语义（兼容 `schema-prefixed-field-reference.test.ts` 既有断言），新增 `rewrittenRefCount: number` 记录实际改写的字段引用总次数，供 `explain.filter_diagnostics.normalizedSchemaPrefixCount` 使用。
   - **执行顺序闭合（闭合 B1）**：
     - 在非受保护路径：`aclCheck` 返回后，先以 `decision.normalizedArgs ?? toolArgs` 作为输入执行 `normalizeSchemaPrefixedFieldRefs`，随后再执行 `validateUnprotectedLucyFilterSemantics`（移至 `normalizeSchemaPrefixedFieldRefs` 之后），并确保 `:11567` **不再**用过期的 `decision.normalizedArgs` 覆盖已规范化的 `toolArgs`！
     - 在 RLS 受保护路径：`aclCheck` 内部先校验 `scoped-filter-guard`（此时 `between` 已在 ACL 前展开为 `gte`/`lte`，可直接通过；受保护表字符串过滤仍按 `REQ-0137` 在 `aclCheck` 内拦截，不把 `schema.source.col` 前移至 ACL 前探测）。
     - 在语义维护等待恢复路径（`runSemanticReadRevalidation`，`mcp-proxy.ts:9175-9205`）：捕获进入 `aclCheck` 前的原始入参快照，重验时对所有 `lucy_query`（不再局限于 `orderedAggregate`）重新执行「`between` 展开 → `aclCheck` → `normalizeSchemaPrefixedFieldRefs` → 语义与护栏校验」，并在权限撤销时按 `AUTH-08` 立即终止。
3. **聚合查询 `unresolvable` 一致拒错与 `AUTH-03` 零侧信道提示（闭合 M2）**：
   - 移除 `schema-prefixed-field-reference.ts:164-167` 中聚合查询遇 `unresolvable` 静默返回原样的例外；聚合与明细统一在执行前返回 `invalid_arguments:<tool>:field_reference_format_unsupported`（`category: "input"`，`retryable: false`）。
   - 重构 `qualifiedDetailFieldHint` 为权限作用域化的 `qualifiedFieldReferenceHint(args, visibleSources)`：覆盖聚合（含 `measures`）、明细与嵌套过滤树；**仅当**涉及的来源在调用方 `visibleSources` 内且能证明为同一已授权来源的 schema 前缀误写时，才提示省略 schema 前缀改用 `sourceName.field`；否则一律返回不可区分的通用提示（`请使用 sourceName.field 引用可见字段，或先调用 data_catalog_list / data_schema_get 核对当前可见来源。`），彻底消除 `AUTH-03` 存在性侧信道。
4. **用户字符串 `filters` 字段前置护栏（闭合 M3，扩展 `REQ-0291`）**：
   - `query-guardrails.ts:601` 放宽入口以接受顶层单字符串 `typeof filters === "string"`（与 Tool Schema 对齐）。
   - **仅扫描用户提交过滤（防 RLS 误杀）**：`guardFilterFields` 接收规范化后的**用户过滤快照**（即 `forced_filters` 注入**之前**的用户 `filters`），绝不扫描代理注入的 RLS `forced_filters`（避免把行策略引用的隐藏列误判为 `invalid_filter_field`）。
   - 对字符串过滤项调用共享词法器提取全部非字面量、非函数调用（跳过标识符与 `(` 之间的空白，如 `date_format (`）的二段限定引用 `source.col`，按**大小写无关**（`.toLowerCase()`）比对唯一可见来源的 `columns`、`measures`、`segments`（仅在目录提供正向非空列集合时触发）：命中 `segments` 返 `filter_field_is_segment`，既非列也非度量返 `invalid_filter_field`（`retryable: false`）。

### 4. G5-B：`data_query_explain` 前置护栏对齐与风险诊断（闭合 B2）

1. **统一前置拦截与受保护表兼容**：
   - 在 `mcp-proxy.ts:12317` 调用 `lucyExplainQuery` **之前**，先复用同一条「`between` 校验展开（已在 ACL 前完成）→ `normalizeSchemaPrefixedFieldRefs`（已在 `:11142` 完成）→ `validateUnprotectedLucyFilterSemantics` → `guardFilterFields`」链。
   - 抽取共享导出函数 `evaluateExplainFilterFieldGuard(userArgs, catalog, visibleGrant)`（或在 `applyLucyCallGuard` 中显式支持 `lucy_explain_query` 的过滤字段校验），使用与 `lucy_query` 相同的 `resolveAmbiguityCatalogForGuard`（fenced/strict 目录）与 `visibleGrant`；在非受保护 `explain` 路径，命中 `invalid_filter_field` / `filter_field_is_segment` 时与 `data_query_run` 一致经 `respondInvalidArguments` 本地拦截。
   - 在 RLS 受保护 `explain` 路径，保留 `REQ-0137 §3.5.1` 既有的 `allowed: true` + `executionPath: { wouldDeny: true, denyReason }` 诊断结构，不破坏既有 RLS `explain` 回归用例。
2. **只读 `filter_diagnostics` 字段**：
   - 扩展 `lucyExplainQuery(identity, args, forcedFilters, diagnosticsContext)` 接收规范化前的 `rawFilters`、`rewrittenRefCount` 与 `expandedBetweenCount`，在放行响应中附加只读对象 `filter_diagnostics`：
     - `hasStringFilters: boolean`（原始 `filters` 顶层或嵌套树中是否含任意字符串项）
     - `normalizedSchemaPrefixCount: number`（等于 `rewrittenRefCount`）
     - `expandedBetweenCount: number`（本次展开的 `op=between` 叶子数）
     - `warnings: Array<{ code: "string_filter_passthrough_risk"; message: string }>`（`hasStringFilters === true` 时固定输出 1 条中性风险提示；否则 `[]`）。

### 5. G4：审计原始上游摘要修复、受控过滤编译分类与两阶段安全投影（闭合 B4、B5、m2）

1. **审计 `replaceExternalErrorDetail` 采样改写前原始载荷（闭合 m2）**：
   - 在 `mcp-proxy.ts` 上游失败分支进入任何改写（`applyDialectRecovery` `:8194`、`filter_pushdown` `:8229`、`withRecovery` `:8261`、`finalizeDecodedFailure` `:8267`）**之前**，从 `observedUpstreamPayload`（解析出的上游 `error` 或 `result.content`）或原始 `originalBody`（支持 JSON、SSE 与非 JSON 原始错误体）提取 `rawUpstreamErrorText`。
   - 若 `upstreamStatus >= 400`，保持 `upstream_status=${upstreamStatus}...` 既有前缀语义；若 `upstreamStatus < 400` 且上游返回工具错误/JSON-RPC 错误，用 `replaceExternalErrorDetail(rawUpstreamErrorText)` 计算 `[external_text bytes=<真实上游字节数> sha256=<真实上游摘要>]` 写入审计 `errorDetail`，并置 `errorDetailReplaced = true`。严禁对兜底中文文案取长度与哈希，且严守 `REQ-0219 §2.1` 不落明文原文。
2. **保持 `REQ-0219 D8` 闭集 `SqlMissingReason` 不变（闭合 B4）**：
   - **不修改** `query-artifact-capture.ts:154-160` 的 `SqlMissingReason` 闭集，不新增 `"upstream_compile_failed_no_sql"`，避免因 KTX 0.16.0 所有错误均不返回 `sql` 而编造伪因果或破坏 `io-sql-a3-paths.test.ts:91`。
   - 当上游失败无 SQL 时，`sqlMissingReason` 继续按 `REQ-0219` 记录 `"upstream_no_sql"`；可证实的过滤编译失败通过审计 **`decisionReason = "upstream_filter_compile_error"`** 精确区分。
3. **严格白名单 `classifyUpstreamFilterCompileError` 与两阶段先净化再细化（闭合 B5）**：
   - 新增独立纯函数 `classifyUpstreamFilterCompileError(observedUpstreamPayload, rawArgs)`（与 `aggregate-recovery.ts` 同安全标准）：
     - 触发前置：`upstreamHttpStatus === 200`、未命中 `semanticFailureContext` / `dialectClassification` / `aggregateReason`、`rawArgs` 含字符串 `filters`、`observedUpstreamPayload` 为 `{ result: { isError: true, content: [{ type: "text", text }] } }` 且无 `structuredContent`/`data`、`text.length <= 8192`。
     - **显式排除（强制负控）**：若 `text` 命中超时/取消/断连/权限/资源上限模式（`timeout|timed out|cancel|econnrefused|econnreset|socket|permission|access denied|out of memory|memory limit|too many` 大小写无关），**一律返回 `undefined`**，绝不误归为输入错。
     - **精确白名单前缀/模板匹配**（仅限确定性 KTX 语义/过滤编译错误）：
       - `Column '<ident>' does not exist in source '<ident>'`
       - `Unknown column '<ident>'` / `Unknown field '<ident>'`
       - `Source '<ident>' not found` / `Unknown source '<ident>'`
       - `Invalid filter` / `Failed to parse filter` / `Filter syntax error`
     - 命中时返回 `"upstream_filter_compile_error"`，审计 `decisionReason` 记为 `"upstream_filter_compile_error"`，并在 `audit-classification.ts`、`inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY` + 中文模板）、`detail-recovery.ts` 中登记为 `category: "input"`、`retryable: false`、`owner: "asker"`、`action: "fix_input"`（中性修复指引：`字符串过滤条件未能通过语义校验或编译；请改用结构化 filters（field 使用 sourceName.field、省略库名前缀），或先调用 data_schema_get 核对可用列名。`——**绝不拼接上游原文中的任何表名/列名/SQL 片段**）。
   - **两阶段「先净化再细化」（严禁对未净化上游体直接传 `origin: "local"`）**：
     - 沿用 `mcp-proxy.ts:8267-8272` 与 `:5535-5542` 的既有安全路径：向 `finalizeDecodedFailure` 传入 `origin: "upstream"`，仅当命中 `filterCompileReason` 时附加 `category: "input", reason: "upstream_filter_compile_error"` 与 `recovery: { owner: "asker", action: "fix_input", ... }`、`trustedRetryable: false`；`finalizeDecodedFailure` **先**按 `origin: "upstream"` 彻底擦除原始上游字段，**再**于净化后的副本上以 `origin: "local"` 精炼 Lucy 自有反馈与错误码。
   - **未知上游错误 `retryable` 与结构化错误码字段保留（闭合 B5）**：
     - 对未命中任何白名单分类器的未知上游错误，**不硬编码 `retryable: false` 覆盖 `observedRecovery`**，而是与 `observedRecovery` 的可重试性保持一致（避免触发 `inquiry-feedback.ts:624` `guidanceConflict` 破坏既有 `REQ-0236`/`REQ-0259` 合同）。
     - 在 `inquiry-feedback.ts` 的 `SAFE_DATA_KEYS` 与 `LOCAL_MACHINE_KEYS` 中纳入 `failureCategory`、`reason`、`retryable`、`traceId`（仅允许由 Lucy 净化后投影写入，绝不透传上游原始 `data` 同名键），确保所有失败响应的 `result.data`（或 JSON-RPC `error.data`）稳定输出 `{ reason, failureCategory, retryable, traceId, feedback }`，其中未知上游错误 `reason = "upstream_query_error"`、`failureCategory = "unknown"`，杜绝丢失错误码仅输出裸兜底文案。

## 核心流程（伪代码）

```text
# ─── 路径 A：metric_search / metric_get 权威来源名输出（G0）───
async function resolveAuthorizedCanonicalSource(metricBinding, permissions, options):
  if metricBinding.status == "unbound" or hasBrokenLink(metricBinding):
    return null                                 # 严守 REQ-0242 零暴露边界

  matched = new Map()                           # lowerSourceName -> { sourceName, schemas: Set<string> }
  for c of [...permissions.capabilities, ...permissions.sources]:
    if matchesSourceCandidate(c, metricBinding.connection, metricBinding.source) and c.sourceName:
      key = c.sourceName.toLowerCase()
      entry = matched.get(key) ?? { sourceName: c.sourceName, schemas: new Set() }
      if c.schema: entry.schemas.add(c.schema.toLowerCase())
      matched.set(key, entry)

  if matched.size == 1:
    only = firstValue(matched)
    return {
      sourceName: only.sourceName,              # 保留原始大小写（闭合 M1）
      schema: only.schemas.size == 1 ? firstOf(only.schemas) : null
    }

  # Legacy 白名单兜底（已通过 canAccessMetricWithPermissions 鉴权后才进入）
  if permissions.legacyAllow and matched.size == 0:
    sourceMap = options.sourceMap ?? await committedSourceMap().catch(() => null)
    if sourceMap:
      hits = findUniqueSourceEntriesByPhysicalOrSchemaTable(sourceMap, metricBinding.connection, metricBinding.source)
      if hits.length == 1:
        return { sourceName: hits[0].sourceName, schema: hits[0].schema.toLowerCase() }

  return null                                   # 0 命中或多命中均 fail-closed，不硬切字符串

function formatCanonicalMetricBinding(binding, resolved):
  if not resolved: return binding
  copy = { ...binding, source: resolved.sourceName }
  if typeof binding.measure_ref == "string" and binding.measure_ref.trim():
    ref = binding.measure_ref.trim()
    parts = ref.split(".")
    if parts.length == 3 and resolved.schema
       and parts[0].toLowerCase() == resolved.schema
       and parts[1].toLowerCase() == resolved.sourceName.toLowerCase():
      copy.measure_ref = resolved.sourceName + "." + parts[2]
      copy.query_measure_ref = copy.measure_ref
    else if parts.length == 2 and parts[0].toLowerCase() == resolved.sourceName.toLowerCase():
      copy.query_measure_ref = resolved.sourceName + "." + parts[1]
    else if parts.length == 1:
      copy.query_measure_ref = resolved.sourceName + "." + parts[0]
  return copy


# ─── 路径 B：data_query_run / data_query_explain 统一管线（G1–G5）───
function processQueryOrExplain(toolName, rawArgs, identity):
  # 0. 保存原始入参快照（供 argsSummary、explain 风险判断与 revalidation 重放）
  argsBeforeAllRewrites = structuredClone(rawArgs)
  args1 = normalizeWhereAliasToFilters(toolName, rawArgs)
  validateBasicToolShape(toolName, args1)

  # 1. ACL 前纯语法 op=between 校验与展开（零目录/零权限探测，闭合 B1）
  betweenOutcome = validateAndExpandBetweenFilters(toolName, args1):
    # 校验唯一 [low, high] 两元非空标量数组（string <= 512 chars 或安全有限 number）
    # 非法 -> rejectLocalInput("invalid_arguments:" + toolName + ":filters_between_bounds_invalid")
    # 合法 -> 顶层单对象/数组与 and 组原位拼接 gte+lte（0 增深）；or 臂包 { and: [gte, lte] }（+1 深）
  if not betweenOutcome.ok:
    return respondInvalidArguments(betweenOutcome.reason)
  args2 = betweenOutcome.args                   # argsSummary 仍保持 rawArgs

  # 2. ACL 鉴权（RLS 受保护表在此内部运行 scoped-filter-guard，已兼容展开后的 gte/lte）
  aclDecision = await aclCheck(identity, toolName, args2)
  if not aclDecision.allowed:
    return denyAuthorization(aclDecision)
  workingArgs = aclDecision.normalizedArgs ?? args2

  # 3. 授权后独立词法级三段前缀规范化（dimensions / order_by / orderBy / filters / segments / measures）
  #    跳过 '...' / "..." / `...` / -- / /*...*/；跳过函数调用 fn(...)；忽略数字小数左边界
  norm = await normalizeSchemaPrefixedFieldRefs(workingArgs, connectionId)
  if norm.unresolvable:
    # 聚合与明细统一本地拒绝；提示严格按 caller visibleSources 裁剪（AUTH-03）
    hint = await qualifiedFieldReferenceHint(workingArgs, visibleSources)
    return respondInvalidArguments("invalid_arguments:" + toolName + ":field_reference_format_unsupported", hint)
  workingArgs = norm.args
  setAuditExecArgs(workingArgs)                 # 不再在后续被旧 decision.normalizedArgs 覆写（闭合 B1）

  # 4. 非受保护路径过滤语义校验（移至前缀规范化与 between 展开之后）
  if not isRowPolicyScoped(aclDecision):
    semErr = validateUnprotectedLucyFilterSemantics(toolName, workingArgs)
    if semErr:
      return respondInvalidArguments(semErr)

  # 5. 用户提交过滤快照（forced_filters 注入前，闭合 M3）
  userFiltersSnapshot = workingArgs.filters

  # 6. explain 分支：复用与 run 相同的 fenced/strict 目录执行用户过滤字段护栏（闭合 B2）
  if toolName == "lucy_explain_query":
    if not isRowPolicyScoped(aclDecision):
      guardStop = await evaluateExplainFilterFieldGuard(workingArgs, userFiltersSnapshot, identity)
      if guardStop:
        return respondInvalidArguments(guardStop.reason, guardStop.repair)
    diag = {
      hasStringFilters: containsStringFilterItem(argsBeforeAllRewrites.filters),
      normalizedSchemaPrefixCount: norm.rewrittenRefCount,
      expandedBetweenCount: betweenOutcome.expandedCount,
      warnings: containsStringFilterItem(argsBeforeAllRewrites.filters)
        ? [{ code: "string_filter_passthrough_risk", message: STRING_FILTER_RISK_MESSAGE }]
        : []
    }
    return okExplain(await lucyExplainQuery(identity, workingArgs, aclDecision.forcedFilters, diag))

  # 7. 口径绑定（collectFilterFields 支持 { and }/{ or } 树，维持字符串严格语义）与 forced_filters 注入
  await checkCaliberBindingGate(workingArgs)
  execArgs = applyLucyQueryForcedFilters(workingArgs, aclDecision.forcedFilters)

  # 8. 字段前置护栏（仅检查 userFiltersSnapshot，不扫代理注入的 forced_filters，闭合 M3）
  guardStop = guardFilterFields({ ...workingArgs, filters: userFiltersSnapshot }, visibleCatalog, visibleGrant)
  if guardStop:
    return respondInvalidArguments(guardStop.reason, guardStop.repair)

  # 9. 上游执行与失败留痕（若语义维护等待触发 runSemanticReadRevalidation，从 argsBeforeAllRewrites 重跑 1–8）
  originalUpstreamBody = await invokeUpstream(lucyQueryUpstreamArgs(execArgs))

  if isUpstreamError(originalUpstreamBody):
    # G4.1：在任何响应改写之前，从 originalUpstreamBody / observedUpstreamPayload 计算审计脱敏占位（闭合 m2）
    auditErrorDetail = upstreamStatus >= 400
      ? "upstream_status=" + upstreamStatus
      : replaceExternalErrorDetail(extractRawUpstreamErrorText(originalUpstreamBody)).replaced
    # G4.2：维持 REQ-0219 D8 闭集，不编造新 sqlMissingReason（闭合 B4）
    sqlMissingReason = extractSqlFromToolResult(originalUpstreamBody) ? undefined : "upstream_no_sql"

    # G4.3：受控白名单分类 + 两阶段先净化再细化（闭合 B5）
    filterCompileReason = classifyUpstreamFilterCompileError(observedUpstreamPayload, argsBeforeAllRewrites)
    finalBody = finalizeDecodedFailure(
      bodyBeforeFinalize,
      {
        origin: "upstream",                     # 必须先走 upstream 净化，严禁对原上游体传 origin:"local"
        ...(filterCompileReason ? { category: "input", reason: filterCompileReason } : {}),
        traceId
      },
      filterCompileReason ? buildFilterCompileRecovery(traceId) : observedRecovery,
      filterCompileReason ? false : undefined   # 未知错误兼容 observedRecovery，不硬覆盖导致冲突
    )
    # 后净化稳定附加 Lucy 自有结构化错误码字段（reason / failureCategory / retryable / traceId）
    finalBody = attachSafeErrorCodeEnvelope(finalBody, {
      reason: filterCompileReason ?? "upstream_query_error",
      failureCategory: filterCompileReason ? "input" : "unknown",
      traceId
    })
    recordAudit(
      outcome = "error",
      errorDetail = auditErrorDetail,
      errorDetailReplaced = upstreamStatus < 400,
      sqlMissingReason = sqlMissingReason,
      decisionReason = filterCompileReason ?? await classifyUpstreamToolError(originalUpstreamBody, execArgs)
    )
    return send(finalBody)

  return sendSuccess(originalUpstreamBody)
```

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定（含跨子面复合判定）。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：`metric_get` 吐出物理名 `dm.xxx`，复合字符串过滤与带前缀度量透传上游报「失败原因尚未确认」，`op=between` 被拒且 Schema 无说明，被迫靠 5 条手工提示词绕行；**报告面**：未触碰 Live Report 托管路径 | **问数面**：`metric_get` 返回原大小写规范 `sourceName` 与 `query_measure_ref`，合法 `schema.source.col` 复合过滤与度量自动规范化成交，结构化 `op=between`（及兼容别名）可用，非法入参执行前返回明确错误码与可执行下一步，`explain` 与 `run` 口径一致；**报告面**：可观察行为不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、SC-02、SC-03、SC-04、SC-06、SC-09、SC-10；未触碰报告路由与 `Report Serving` 代码 | —（注：聚合查询非法三段前缀由原「透传上游报 `upstream_error`」改为本地确定性拒错，逃生路径为改用 `sourceName.field`，纯 MCP 可达，见 SC-03；Tool Schema `op` 保留 `eq`/`gte`/`lte` 等既有别名，不破坏既有客户端，见 SC-06） |
| P2 治理方 | **语义口径面**：维护既有指标清单与语义 YAML；**权限授权面**：维护 `access.yaml` 角色、ACL 与 RLS 行策略 | 无需修改既有指标 YAML 或授权配置（历史指标写 `schema.table` 自动规范化输出）；RLS 受保护表字符串过滤与隐藏列边界保持不变 | ＝ | SC-01、SC-05、SC-11；未触碰 `webui/src/` 管理控制台、`access.yaml` 写路径与语义发布管道 | — |
| P3 运维方 | **运行观察面**：审计 `errorDetail` 记录兜底中文长度（`bytes≈333`）无法与上游日志哈希对账，确定性过滤编译错混入 `upstream_error`；**交付运维面**：未触碰部署/升级/备份恢复链路 | **运行观察面**：审计 `errorDetail` 占位哈希真实对应改写前上游原始错误，确定性过滤编译错经 `decisionReason = "upstream_filter_compile_error"` 与基础设施故障分母分离；**交付运维面**：部署与升级步骤不变 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-07、SC-08；未触碰 `deploy/`、`scripts/release/` 与备份恢复模块 | — |
| P4 管理层 | **口径质量面 / 业务结果面**：按审计成功率与口径指标评估问数稳定性；业务方因「系统繁忙」与手工提示词对平台产生信任损耗 | 真实故障率与参数错分母更准确，主路径不再依赖手工规避提示词，既有业务口径与只读治理边界保持不变 | ＝ | SC-01、SC-07、SC-08；未触碰指标看板、概览统计与报表渲染路径 | — |

## 验收标准

| 编号 | 条件与操作 | 必须观察到的结果 |
|---|---|---|
| SC-01 | 端到端主路径（G0 源头止血）：配置已认证指标绑定混合大小写/物理表名 `dm.dm_uid_info_i_d`（分别测裸 `measure_ref`、匹配 schema 三段 `measure_ref`、错误 schema 三段 `measure_ref`），以已授权 Role 身份与 `legacyAllow` 身份调用 `metric_search`/`metric_get`，直接取返回调 `data_query_run`；并设未授权、`unbound`、`broken_link`、歧义同名及撤权后 5 组负控 | 已授权健康指标返回保留原大小写的规范 `source` 与 `query_measure_ref`（错误 schema 三段 `measure_ref` 不误剥），直接代入 `data_query_run` 单次成交；5 组负控严守 `REQ-0242` 零侧信道，未授权/`unbound`/`broken_link` 不吐任何绑定，歧义不猜测，撤权后即返 `metric_not_found` |
| SC-02 | 词法级前缀规范化正控（G1/G2）：纯 MCP 调用 `data_query_run`，同一已授权来源下分别发送 ① 含 `BETWEEN ... AND ...` 的 `schema.source.col` 字符串过滤 ② 含 `AND`/`OR`、前导空格与嵌套括号的复合多字段 `schema.source.col` 字符串过滤 ③ `measures` 含 `"schema.source.measure"` 与 `{ expr: "count(schema.source.col)", name: "u_cnt" }` ④ 过滤值字面量内含 `'other_schema.other_table.x'`、转义反斜杠 `'abc\\' AND dm.dm_uid_info_i_d.dt = '2026-12-23'`、数字 `1e3.a.b` 与注释 `/* bad.src.col */` | ①②③ 全部将匹配 canonical schema 的三段前缀原位规范化为 `source.col` 并按独立真值成交；④ 字面量与注释字节原样保留、转义反斜杠与科学计数法不误判、不触发来源误错（守住 `LUCY-004`） |
| SC-03 | 非法三段前缀一致拒错与 `AUTH-03` 零探测（G2）：聚合与明细查询各一，分别传入错误 schema 前缀（`wrong_schema.source.col`）、不存在来源前缀、未授权来源前缀、4 段前缀（`cat.schema.source.col`）；随后对已授权来源改用 `sourceName.field` 重试 | 聚合与明细均零上游本地拒绝：审计 `decisionReason` 记录 `invalid_arguments:<tool>:field_reference_format_unsupported`，响应 `data.reason = "invalid_arguments"`、`data.detail_reason` / `content` 含格式纠错且 `retryable: false`；未授权与不存在来源返回文案完全不可区分（`AUTH-03`）；合法重试成交 |
| SC-04 | 用户字符串 `filters` 字段前置护栏（G3）：纯 MCP 分别发送 ① 顶层单字符串 `filters: "source.not_a_col = 'x'"` ② 数组内含 segment 名 `source.valid_rows = 1` ③ 大写合法列 `source.DT >= '2026-12-01'` ④ 带空格函数调用 `date_format (source.dt, '%Y-%m') = '2026-12'` | ① 零上游拦为 `invalid_filter_field`，② 零上游拦为 `filter_field_is_segment`（指引改用 `segments`），③④ 均正常放行成交；修正 ①② 后成交 |
| SC-05 | RLS 受保护表负控、隐藏列保护与 `between` 对照（`REQ-0137` / B1 / M3）：以行权限受限身份（表带引用隐藏列的 `forced_filters`）分别发送 ① 带 `schema.source.col` 字符串过滤 ② 隐藏列结构化/字符串过滤 ③ 合法结构化 `op=between`（顶层、`and` 组与顶层 `or` 臂内）④ 深度超限 `{ and: [{ or: [between] }] }`（展开后 `maxDepth = 4`）⑤ 含恶意单引号/反斜杠字面量的 `op=between` ⑥ 正常合法查询（验证 `guardFilterFields` 不误扫代理注入的隐藏列 `forced_filters`） | ①② 按 `REQ-0137` 拦截且隐藏列与不存在列不可区分、零跨行；③ 经 ACL 前展开为 `gte`/`lte` 并叠加 `forced_filters` 返回精确授权行集；④ 拦为 `filters_tree_unsafe_on_scoped`；⑤ 拦为 `filters_literal_unsafe_on_scoped`；⑥ 正常成交不被 `guardFilterFields` 误杀 |
| SC-06 | 结构化 `op=between` 正反对照与 Schema 兼容（G5 / M4）：核对 `tools/list` 中 `filters[].op` 含完整 `enum`（保留 `eq`/`gte`/`lte` 等别名）；正控测试 `value: ['2026-12-01', '2026-12-30']`、`values: [10, 20]`、单对象 `filters`、`{ and }` 与 `{ or }` 内 `between` 及既有 `eq`/`gte`/`lte` 别名；负控测试单/三元素、`null`、空串、>512 字符超长串、布尔、对象、`value`/`values` 冲突、`not_between` | 正控结果与等价 `>=`/`<=` 真值 100% 一致，既有 `eq`/`gte`/`lte` 客户端零回归；坏边界在 ACL 前零上游拦为 `filters_between_bounds_invalid`（可见/隐藏/不存在列回执完全一致，`data.feedback` 含中文定向指引）；`not_between` 拦为 `filters_op_unsupported` 且返回支持列表 |
| SC-07 | 审计原始上游错误摘要修复与 `REQ-0219` 兼容（G4 / B4 / m2）：故障注入上游返回非 333 bytes 原始 JSON/SSE/非 JSON 错误体（含无 SQL 与有 SQL、以及 `HTTP >= 400`），核对审计 SQLite `error_detail`、`error_detail_replaced`、`sql_missing_reason` | ① `HTTP 200` 上游错误时 `error_detail` 的 `bytes` 与 `sha256` 精确等于改写前上游原始错误字节（不再固定等于兜底中文 ~333 bytes），且审计库零明文原文残留；② `HTTP >= 400` 保留 `upstream_status=<code>` 语义；③ 无 SQL 保持 `sql_missing_reason = "upstream_no_sql"`（`io-sql-a3-paths.test.ts` 全绿） |
| SC-08 | 上游失败两阶段安全投影与错误码保留（G4 / B5）：在 SC-07 同次注入下分别测试 ① 携带字符串 `filters` 且上游返白名单编译错（如 `Column 'bad_col' does not exist in source 'secret_tbl'`）② 上游返 `timeout` / `permission denied` / 真正未知错误（含 `observedRecovery` 可重试与不可重试两种情形） | ① 经先 `upstream` 净化再 `local` 细化，返回 `category: "input"`、`data.reason: "upstream_filter_compile_error"`、`data.failureCategory: "input"`、`data.retryable: false`、`data.traceId`，响应体任意字段零出现 `bad_col` / `secret_tbl` 原文，审计 `decisionReason = "upstream_filter_compile_error"`；② 超时/权限绝不误归输入错，未知错保留 `data.reason: "upstream_query_error"`、`data.failureCategory: "unknown"`、`data.traceId` 且 `retryable` 与 `observedRecovery` 无冲突 |
| SC-09 | `data_query_explain` 风险提示与口径一致（G5 / B2）：纯 MCP 分别以 ① 合法复合字符串过滤（含匹配 `schema.` 前缀）② 非法 `schema.` 前缀 / 非法列 / segment 误用 / 坏 `between` 边界 ③ 纯结构化含 `between` 过滤 ④ RLS 受保护表触发拒绝调用 `data_query_explain` | ① 返回 `allowed: true` 且 `filter_diagnostics` 含 `hasStringFilters: true`、`normalizedSchemaPrefixCount > 0`、`warnings: [{ code: "string_filter_passthrough_risk", ... }]`；② 非受保护路径与 `data_query_run` 同码本地拦截；③ `hasStringFilters: false`、`expandedBetweenCount: 1`、`warnings: []`；④ RLS 保持既有 `allowed: true` + `executionPath.wouldDeny: true` 契约不变 |
| SC-10 | 多执行路径矩阵、口径绑定与恢复重验一致性（G5 / B1 / B3 / M2 / `AUTH-08`）：① 逐项核对规格表五路径（KTX、RLS、MySQL/Doris 原生明细、冻结明细含 `partitionKey` 负控、Hive 行权限）对平铺与嵌套 `between` 行为 ② 校验带口径绑定（`caliber-binding`）下 `between` 展开树放行且复合未授权字符串过滤仍被拦 ③ 语义维护等待后触发 `runSemanticReadRevalidation` 验证非 `orderedAggregate` 查询重跑 `between` 展开 + 三段前缀规范化，且撤权后立即中断 | 五路径与规格矩阵 100% 吻合且零条件静默丢失；口径绑定防绕过不退化；维护后重验保持形态一致，撤权后即停不释放旧结果 |
| SC-11 | 局部性能与兼容回归（`mip local`）：同环境同身份对比改前与候选对既有合法结构化查询、无前缀字符串过滤及全量相关单测（`metric-mcp-tools`、`schema-prefixed-field-reference`、`caliber-binding`、`req0307-query-guardrails`、`scoped-filter-guard`、`plain-mysql-detail-compile`、`io-sql-a3-paths`、`inquiry-feedback*`、`mcp-proxy-smoke`） | 既有合法请求结果一致、耗时无退化、无新增错误，全量相关单测与 `tsc` 全绿 |

## 交互合同豁免

- 原因：本条仅触及 MCP 代理服务端（`metric_search` / `metric_get` / `data_query_run` / `data_query_explain` 与审计留痕），不改变用户可见 WebUI 表面。
- 不改变：不新增或修改任何 WebUI 路由、导航菜单、页面布局、控件或前端可见文案。

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: None.
