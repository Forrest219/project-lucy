# REQ-0307 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0307 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复 Spec |
| 文档类型 | 功能修复 Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Agent-B1（Coder）/ `kscc` |
| 委托人 | 项目委托人（REQ-0307 S2 终审与 S3 开发授权） |
| 基于材料 | [REQ-0307 需求正文](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md)、[S2 独立终审与闭环确权记录](../reviews/2026-12-23-req0307-s2-review.md)、Spec/Plan v0.1-draft 与源码实证 |
| 适用范围 | REQ-0307 在 `v0.44.1` 列车的 S3 开发实现、SC-01 至 SC-06 验收与后续收口依据 |
| 输出位置 | `docs/specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md` |
| 需求 ID | [REQ-0307](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md)（P0，`v0.44.0` 现网 UAT 唯一不通过项 FP-16 与 FP-12 观察项，目标列车 `v0.44.1`） |
| 阶段 | S5 |
| 状态 | S5｜v1.0（PR #202 已合入 `main`；2026-12-23 完成隔离 Docker `lean` 纯 MCP UAT **PASS** 与功能合同收口，见 [`2026-12-23-req0307-s5-closure-record.md`](../reviews/2026-12-23-req0307-s5-closure-record.md)；≠ 可上线） |
| 日期 | 2026-12-23 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AR-05 |
| 台账号 | 无 |
| 关联需求 | `REQ-030-113`、`REQ-0137`、`REQ-0259`、`REQ-0236`、`REQ-0291` |
| Backlog | [REQ-0307 正文](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md) |
| Plan | [REQ-0307 实施计划](../plans/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-plan.md) |
| S2 独立终审 | [`docs/reviews/2026-12-23-req0307-s2-review.md`](../reviews/2026-12-23-req0307-s2-review.md) |
| 验收与夹具档 | 最低充分夹具档：`lean`（复用已有卷或小批量隔离自建，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；以纯 MCP 自动化单测为主，不触及 WebUI |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本 Spec 仅涉及服务端 MCP Proxy 查询护栏、错误反馈映射与 ACL 拒绝修复载荷）。
- 不改变：所有既有 WebUI 路由、页面布局、导航与前端交互控件，默认不做前台浏览器验证。

## 闭口层级

- 层级：功能合同
- 本条承诺：对确定性的本地输入错误（引用不存在的 `measures` / `dimensions`、`measures[].expr` 含子查询、`granularity_type_mismatch`）在本地护栏前置拦截并统一归类为 `feedback.category = "input"`、`retryable = false`、`recovery.action = "fix_input"`，消除误导性「重试同一请求」；`explicit_table_required:<empty>` 的 `examples` 严格按 `connectionId` 过滤且补齐可重放参数，其 `failureDimension` 归 `"用法与语义"`（仅 `explicit_table_required:<table>` 保持 `"权限拒绝"`）。
- 本条出口：SC-01 至 SC-06 全部成立，含新增本地 reason 码在 `inquiry-feedback.ts`、`detail-recovery.ts`、`audit-classification.ts` 三处映射一致性、合法主路径不回归、RLS 受保护表既有边界不变。
- 不在本条出口：放宽或改写 `REQ-0137` 行权限受保护表查询形态限制；以正则解析不可信上游错误正文作为主归因机制；`lucy_query` 之外的其他工具入参语义校验新增强制拦截；客户现场整版发布取证与 UAT 复跑结论。
- 上线关系：本条收口不表示可上线。

---

## 1. 问题背景与源码实证

1. **U-01（`LUCY-037` / FP-16 失败用例 `FP16-02 / 03 / 04`、漏捕项 `FP16-01`）**：
   - `webui/server/proxy/query-guardrails.ts` 的 `applyLucyCallGuard` 目前只校验已声明度量表达式、`granularity_type_mismatch`、过滤字段、歧义字段，不校验 `measures` / `dimensions` 是否存在于本地语义清单，也不拦截 `measures[].expr` 中的子查询。
   - 请求直通上游后失败，落入 `upstream_query_error`，在 `webui/server/proxy/inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` 中固定映射为 `unknown`，并产出「决定是否重试」的误导文案。
   - `granularity_type_mismatch` 虽已在本地护栏拦截成功，但漏配于 `inquiry-feedback.ts`、`detail-recovery.ts`、`audit-classification.ts`，导致 `feedback.category` 仍为 `unknown`、恢复动作与审计维度不一致。
2. **U-05（`REQ-030-113` 观察项 `infer_unique / infer_ambiguous`）**：
   - `webui/server/proxy/mcp-proxy.ts`（`buildDenialRepairPayload`，L10180–L10203）在 `reason === "explicit_table_required:<empty>"` 时，将 `resolved.permissions.sources` 仅按 `allow.sources.includes(source.sourceName)` 过滤后 `.slice(0, 6)`，未按请求中的 `connectionId` 过滤，且 `examples` 仅记录 `{ source, args }`；跨连接候选混入、`args` 缺失 `sourceName`（及 `connectionId`）时不可重放。
   - 同一分支返回 `payload.failureDimension: "权限拒绝"`，与 `category = "input"`、`failure-dimension.test.ts` 既有合同（`explicit_table_required:<empty>` 属 `"用法与语义"`）冲突。

---

## 2. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 引用写错的 `measures` / `dimensions`、`measures[].expr` 含子查询时直通上游后返回 `unknown` 并提示可重试同一请求；缺来源且带 `connectionId` 时返回跨连接且不可重放的候选示例 | 确定性输入错误在本地即被拦截，归类 `input`、`retryable:false`、`fix_input` 并给出可执行修正指引；缺来源时 `examples` 仅含请求所指定连接下、带 `connectionId`+`sourceName` 的可直接提交参数；合法问数路径不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、SC-04、SC-06；未触碰 `P1·报告面`（Live Report 固定 URL 路径未改） | — |
| P2 治理方 | 无变化：语义层/授权配置读取与发布路径未变 | 无变化：仅只读消费既有已发布语义清单，不改 manifest/overlay/access 配置语义 | ＝ | SC-03；未触碰 `P2·语义口径面` 与 `P2·权限授权面`（未改 `webui/config` 语义层、ACL/行策略与 `/api` 治理接口） | — |
| P3 运维方 | 同类输入错误在审计中落入 `upstream_failed` / 未知根因，需看上游日志才能区分 | 本地护栏拦截与审计分类统一落 `validation_failed` + `"用法与语义"`，`feedback` / `recovery` / `audit` 三处可对照归因，运行观察无需猜测 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-02、SC-06；未触碰 `P3·交付运维面`（部署/升级/备份恢复路径未改） | — |
| P4 管理层 | 失败摘要中确定性输入错误与未知根因混同，口径质量视图失真 | 输入类确定性失败可被审计摘要准确区分，不污染未知根因统计 | P4·口径质量面 ↑／P4·业务结果面 ＝ | SC-02、SC-06；未触碰 `P4·业务结果面`（对外结果与叙事口径未改） | — |

---

## 3. 设计契约与边界

### 3.1 本地语义清单前置校验（`query-guardrails.ts`）

1. **适用工具**：`lucy_query`（在 `applyLucyCallGuard` 内、紧邻既有 `guardMeasures` / `guardGranularityTypeMismatch` / `guardFilterFields` 之后执行；不新增对其他工具的强制校验）。
2. **正面知识才拒绝**：
   - 仅当请求来源可解析到调用方已授权、且本地语义清单对目标来源提供**正面** `measures` / `columns` 声明时，才拒绝不存在的引用；清单无声明或来源无法唯一解析时跳过，不猜测拒绝（沿用 `guardFilterFields` 的 `allColumns.size === 0` 防误报原则）。
   - **P1-02 归一化与豁免**：维度字段与指标名严格复用 `guardFilterFields` 同等规范化策略——含 `(` 或空白的 ad-hoc SQL 表达式形态直接跳过；纯语义标识符剥离最后一个点号前缀后再与声明清单比对（支持 `sourceName.measure`、`connectionId.source.measure` 等合法限定名）；`declaredMeasures` / `declaredColumns` 为空时不做存在性拒绝。
   - `REQ-0137` 行权限受保护源的既有 `measures[].expr` 形态拒绝保持在原路径与原码，不放宽、不替换。
3. **校验项与固定 reason 码**：
   - `dimensions[].field` 不在目标来源声明列中 → `invalid_dimension_field`（`failureDimension: "用法与语义"`，`data.retryable = false`，修复文案引导先调 `lucy_read_source` / `lucy_catalog`）。
   - `measures` 项（字符串名或 `{ name }`）不在目标来源声明 measures 中 → `invalid_measure_field`（同上）。
   - `measures[].expr`/ad-hoc 字符串表达式含子查询 → `measures_expr_subquery_forbidden`（同上）。**P1-03 词法边界**：基于词法扫描，跳过单/双引号字符串字面量、反引号标识符与 SQL 注释（`--`、`/* */`），仅检测令牌级 `SELECT`（含 `WITH ... SELECT`、`(SELECT ...)`）判为子查询；`sum(round((a + b), 2))`、`CASE WHEN (...)` 等合法嵌套括号表达式不误杀；不可解析时保守放行。
   - 以上均返回 `action: "stop"`，`failureDimension: "用法与语义"`，`data.reason` 为对应 reason 码，`data.retryable: false`。
4. **不改变既有行为**：合法 measure/dimension/expr 与受行权限保护源的既有拒绝码、`uncertain` 情形维持原路径。
5. **空值/异构形态**：`measures` 含对象但无 `name` 且 `expr` 非字符串时不因本校验新增拒绝；沿用上游/既有 schema 校验结果。
6. **P1-01 信封路由**：`granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 与既有 `invalid_filter_field` / `filter_field_is_segment` 一并纳入 `respondInvalidArguments` 路由，确保 `feedback` + `recovery` 注入生效。

### 3.2 三处归类映射一致性

以下 reason 码必须在三处保持一致，均按确定性输入错误处理：

| reason 码 | `inquiry-feedback.ts`（category） | `detail-recovery.ts`（recovery.action） | `audit-classification.ts`（errorCategory / failureDimension） |
|---|---|---|---|
| `granularity_type_mismatch` | `input` | `fix_input` | `validation_failed` / `用法与语义` |
| `invalid_measure_field` | `input` | `fix_input` | `validation_failed` / `用法与语义` |
| `invalid_dimension_field` | `input` | `fix_input` | `validation_failed` / `用法与语义` |
| `measures_expr_subquery_forbidden` | `input` | `fix_input` | `validation_failed` / `用法与语义` |

- `inquiry-feedback.ts`：加入 `LOCAL_REASON_CATEGORY` 精确表；为新增码提供固定中文原因/下一步文案（或走 `input` 固定模板但不得回落 `unknown`），并保证本地 `recovery.action = "fix_input"`、`retryable = false` 投影不被判冲突为“暂不作重试安排”。
- `detail-recovery.ts`：`recoveryForPlanningDenial` 的 `fix_input` 条件集合加入上述 4 个 reason 码（与既有 `invalid_filter_field` / `filter_field_is_segment` 同级），返回 `asker / fix_input / not_started / not_executed`。
- `audit-classification.ts`：`VALIDATION_REASONS` 加入上述 4 个 reason 码，使 `classifyErrorCategory` 产出 `validation_failed` + `用法与语义`。

### 3.3 `explicit_table_required:<empty>` 示例与失败维度修复（`mcp-proxy.ts`）

1. **候选来源过滤（P1-04）**：
   - 当请求 `originalArgs` 携带 `connectionId`（归一化匹配）时，`candidateSources` 必须同时满足 `allow.sources` 可见性与该 `connectionId`；不得混入跨连接来源。
   - 无 `connectionId` 时保持既有按可见来源推断（上限 6 条），但每条候选示例仍必须自带可重放的 `connectionId` 与 `sourceName`。
   - 候选来源缺 `connectionId` 或 `sourceName` 时跳过，不生成不可重放的示例。
2. **可重放参数（P1-04）**：
   - `inferSingleSourceQueryArgs` 传入的候选须保留 `connectionId` 与 `sourceName`；生成 `examples` 时显式确保每条 `example.args` 同时包含 `connectionId`（取请求值或候选值）与 `sourceName`（以及既有修复形态字段）。
   - `examples` 每项保留 `{ source, args }` 既有结构，可继续直接复制提交。
3. **失败维度分流（P1-05）**：
   - 仅 `reason === "explicit_table_required:<empty>"` 精确分支将 payload（及同函数维修闭包输入）`failureDimension` 设为 `"用法与语义"`（与 `category = "input"`、`failure-dimension.test.ts` 合同及 `audit-classification.ts` 的 `validation_failed` 映射一致）。
   - `explicit_table_required:<table>`（命名表）保持 `"权限拒绝"`。
   - 同函数内 `table_forbidden`、`unknown_or_forbidden_connection` 等其余所有权限拒绝分支的 `"权限拒绝"` 保持不变。

---

## 4. 核心流程（伪代码）

```text
函数 applyLucyCallGuard(toolName = "lucy_query", args, grant, catalog):
  1. guardMeasures（既有） -> stop 直接返回
  2. guardGranularityTypeMismatch（既有） -> stop 返回 reason=granularity_type_mismatch
  3. guardFieldRefsAndMeasureExprSubquery(args, grant, catalog):
       - 解析请求来源 source；若无法唯一解析或 grant 无该来源 -> 跳过（不猜测）
       - declaredMeasures / declaredColumns = catalog 对目标来源的声明
       - 对 dimensions[].field：
           跳过含 `(` 或空白的 SQL 表达式；剥离最后一个点号前缀
           若 declaredColumns 非空且列名不在其中 -> stop
             reason=invalid_dimension_field, failureDimension="用法与语义",
             data={reason, retryable:false, field}
       - 对 measures[]：
           跳过含 `(` 或空白的 SQL 表达式；语义名剥离最后一个点号前缀
           若为字符串名或 {name} 且 declaredMeasures 非空且 name 不在其中 -> stop
             reason=invalid_measure_field, data={reason, retryable:false, measure}
           若为 {expr} 或 ad-hoc 字符串表达式且词法扫描（跳过字面量/注释）命中令牌级 SELECT -> stop
             reason=measures_expr_subquery_forbidden, data={reason, retryable:false}
       - 无命中 -> allow
  4. guardFilterFields（既有） / 歧义字段（既有）
  5. 若 REQ-0137 受保护源路径命中既有拒绝码 -> 原样返回，不替换为新码

函数 classifyAndProjectFailure(reason, payload):
  inquiry-feedback: LOCAL_REASON_CATEGORY[reason] = "input"
                    projection: category=input, retryable=false, recovery.action=fix_input
                    新增 4 码提供专用清晰中文文案
  detail-recovery:  reason ∈ FIX_INPUT_REASONS（含 granularity_type_mismatch 与新增 3 码）
                    -> {owner: asker, action: fix_input, phase: not_started,
                    executionStatus: not_executed}
  audit:            reason ∈ VALIDATION_REASONS（含上述 4 码）
                    -> errorCategory=validation_failed, failureDimension="用法与语义"

函数 respondInvalidArguments(reason, ...):
  reason ∈ QUERY_GUARD_INPUT_REASONS（既有 filter 码 + granularity_type_mismatch
    + invalid_measure_field + invalid_dimension_field + measures_expr_subquery_forbidden）
  -> 注入 feedback + recoveryForPlanningDenial

函数 buildDenialRepairPayload(reason, toolName, originalArgs):
  若 reason == "explicit_table_required:<empty>" 且 tool ∈ {lucy_query, lucy_explain_query}:
      requestedConn = normalize(originalArgs.connectionId)   // 可缺省
      candidates = permissions.sources
        .filter(s => allow.sources.includes(s.sourceName))
        .filter(s => !requestedConn || normalize(s.connectionId) === requestedConn)
        .filter(s => s.connectionId && s.sourceName)
        .slice(0, 6)
      对每个 candidate:
        args = inferSingleSourceQueryArgs({ sources:[candidate] }, originalArgs).args
        显式确保 args.connectionId（请求值或候选值）与 args.sourceName 存在
        不可重放候选不入 examples
      failureDimension = "用法与语义"
  若 reason == "explicit_table_required:<table>":
      failureDimension = "权限拒绝"
  其余权限拒绝分支保持 "权限拒绝"
```

---

## 5. 验收矩阵

| 编号 | 场景与输入 | 期望可观察结果 | 对应原报告/用例 |
|---|---|---|---|
| SC-01 | 本地清单声明了来源 S 的列与 measures，请求 `dimensions` 引用不存在列、或 `measures` 引用不存在指标、或 `measures[].expr` 含子查询（如 `(SELECT COUNT(*) FROM t)`） | 在本地护栏拦截，未下发上游；reason 分别为 `invalid_dimension_field` / `invalid_measure_field` / `measures_expr_subquery_forbidden`；`feedback.category = "input"`、`retryable = false`、`recovery.action = "fix_input"`，不出现 `upstream_query_error`/`unknown` 与“重试同一请求”文案 | U-01（`FP16-02` / `FP16-03` / `FP16-04`） |
| SC-02 | 对 `granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 四码调用反馈、恢复、审计三个模块 | `inquiry-feedback` 均 `input`；`detail-recovery` 均 `fix_input`；`audit-classification` 均 `validation_failed` + `"用法与语义"`；三处无 `unknown` / `retry_same_request` / `upstream_failed` 分歧 | U-01（`FP16-01` 漏捕映射） |
| SC-03 | 合法主路径与边界：(a) 已声明 measures/dimensions 与合法 expr 正常放行；(b) 清单无正面声明或来源不可解析时不误拒；(c) `REQ-0137` 行权限受保护源既有拒绝码/形态保持原路径 | (a)(b) 正常下发或走既有路径，无新增误拒；(c) 既有拒绝码与行为不变，不放宽查询形态限制 | 主路径可用性优先 / `REQ-0137` 边界 |
| SC-04 | 宽权限角色同时可见多连接来源，请求携带 `connectionId=C1` 且缺 `sourceName`，触发 `explicit_table_required:<empty>` | `examples` 仅包含 `connectionId=C1` 的可见来源（上限 6）；每个 `args` 同时含 `connectionId` 与 `sourceName` 且可直接重放；不混入其他连接；缺少连接标识的候选被跳过 | U-05（`infer_unique / infer_ambiguous`） |
| SC-05 | 同上触发 `explicit_table_required:<empty>` 的修复载荷；并对照 `explicit_table_required:<table>` | 空来源分支 payload `failureDimension = "用法与语义"`，与 `classifyFailure` / `audit-classification` 的 `validation_failed` 映射一致；命名表分支仍为 `"权限拒绝"`；其余权限拒绝分支不变 | `failure-dimension.test.ts` 既有合同 / U-05 |
| SC-06 | 纯 MCP 端到端失败信封（含 feedback / recovery / audit） | 确定性输入错误返回本地失败信封，`category=input`、`retryable=false`、`recovery.action=fix_input`、审计 `validation_failed` + `"用法与语义"`；不再出现 `upstream_query_error: "unknown"` 诱导重试；同一请求的 `traceId` 在反馈/恢复/审计可对照 | U-01 + U-05 综合回归 |

---

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

- New terms: None（`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden`、`examples` 均为 MCP 协议响应字段与服务端内部诊断/修复标识，不新增面向 WebUI 的产品可见术语）。

## 7. 待确认项（S2 已裁定）

1. **专用反馈文案**：`inquiry-feedback.ts` 为 `granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 提供专用、清晰的中文原因与下一步文案（同时精确映射 `LOCAL_REASON_CATEGORY → input`），不得回落 `unknown`。
2. **`measures[].expr` 子查询识别**：采用词法扫描（跳过字符串字面量与 SQL 注释），仅令牌级 `SELECT` 触发 `measures_expr_subquery_forbidden`；不可解析或扫描无命中时保守放行，交由既有路径，不误杀合法嵌套括号表达式。
3. **`lucy_explain_query` 范围**：前置语义清单校验仅在 `lucy_query` 生效；`examples` 修复沿用 `lucy_query` / `lucy_explain_query` 两工具既有范围。

## 8. S2 闭环裁定回链

| 编号 | 闭环落实位置 | 终审记录 |
|---|---|---|
| P1-01 | §3.1.6、§4 信封路由、`mcp-proxy.ts` `respondInvalidArguments` 路由集合 | [S2 Review](../reviews/2026-12-23-req0307-s2-review.md) |
| P1-02 | §3.1.2 归一化与豁免、§4 伪代码 | [S2 Review](../reviews/2026-12-23-req0307-s2-review.md) |
| P1-03 | §3.1.3 词法扫描边界、§7.2 | [S2 Review](../reviews/2026-12-23-req0307-s2-review.md) |
| P1-04 | §3.3.1 / §3.3.2、§4 伪代码 | [S2 Review](../reviews/2026-12-23-req0307-s2-review.md) |
| P1-05 | §3.3.3、§4 伪代码 | [S2 Review](../reviews/2026-12-23-req0307-s2-review.md) |
