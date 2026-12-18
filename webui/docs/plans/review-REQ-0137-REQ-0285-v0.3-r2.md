# 第二轮对抗性复核报告 — REQ-0137 / REQ-0285 Spec v0.3-draft 与配对 Plan v0.3-draft

| 项目 | 内容 |
|---|---|
| 评审轮次 | 第 2 轮（对抗性复核） |
| 评审对象 | [REQ-0137 Spec v0.3-draft](../../../docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md) · [REQ-0285 Spec v0.3-draft](../../../docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md) · [REQ-0137 Plan v0.3-draft](../../../docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md) |
| 评审基线 | worktree `docs/req0137-rls-analytical-shapes`，HEAD `f99c9b28`（v0.3 修订为未提交工作区改动） |
| 评审方式 | 只读核验（`git status` / `grep` / `sed` / 临时只读诊断脚本已删除）；未改动任何源码或文档 |
| 评审日期 | 2026-12-18 |
| 结论 | **不建议直接进入 S2 / v1.0 确权**：B1–B5、B7、B8 已闭合；**B6、B9 仍各留 1 个 🔴 阻断残留**，另有 1 个跨 Spec 漂移 🔴 与 9 个 🟡 建议、4 个 🟢 nits。按下列最小修订清单修一轮即可闭合。 |

---

## 一、B1–B9 闭合确认

图例：✅ 已闭合 ｜ ⚠️ 部分闭合（残留见对应编号）｜ ❌ 未闭合

| 阻断项 | 复核要点与证据 | 结论 | 残留 |
|---|---|---|---|
| **B1** 字面量注入面 | §3.0 字面量安全序列化契约（Spec137 L72–86）：唯一入口 `scoped-sql-literal.ts`、`sqlLiteralForDialect` / `compileFilterTreeToSql`；输入禁反斜杠与控制字符；禁裸 `replaceAll`；INV-06（L66）；SC-15（L389）已改写为无歧义载荷。锚点真实：`row-policy.ts:1044` 与 `mcp-proxy.ts:2480` 均为 `replaceAll("'", "''")`，`mcp-proxy.ts:2552` `sqlLikeLiteral` 存在，`R2-07` 指出的 `3.0` 断引为文档缺口非契约缺口。 | ✅ 已闭合 | 🟡 R2-07 |
| **B2** 树形 filters / 真实 wire 形态 | §3.2.1（L133–148）钉死出站 `args.filters = [...forcedExprStrings, ...compiledUserFilterStrings]`，每元素独立括号；与代码实况吻合：`applyLucyQueryForcedFilters`（row-policy.ts:1225–1242）做 `record.filters = [...forcedExprs, ...existing]`，`compileForcedFiltersToUpstreamFilterExprs`（:1055–1090）已对每个 OR 臂与顶层包括号。`filterRef` `required: ["field"]` 确认存在（mcp-proxy.ts:1887 / filterRef 块），`normalizeLucyFilterForUpstream`（:2560）当前对字符串项原样返回、对叶子拼 SQL 字符串；`invalidFilterFieldReason`（:2777）、`invalidLucyQueryShapeReason`（:2822）存在并被 Plan 列为改动面。 | ✅ 已闭合 | 🟡 R2-04、R2-09 |
| **B3** Hive 出口 | §3.4.3（L239–250）六项要求覆盖 `normalizeHiveQueryArgs`、`buildHiveCompilerQuery`、`buildHiveForcedFilters`、`ast-check.ts` `requiredPredicates`、`predefinedMeasuresOnly` 路径与降级声明；Plan Phase 0D + Task 5 + 文件面。锚点真实：row-policy.ts:131/294/381/452，ast-check.ts:1332/1584，mcp-proxy.ts:4860 `predefinedMeasuresOnly`。 | ✅ 已闭合 | — |
| **B4** 多表 Mode A/B 实证与约束 | §3.3.1 Phase 0C（L177–186）实证 join 类型/方向/双源前缀；§3.3.2 Mode A 强制 `many_to_one`/`one_to_one` + 维表 `FinalRows=TRUE` + 权威语义层 `joins` + `on` 仅等值；§3.3.3 Mode B 以实证 INNER 为前提 + 双源 canonical 谓词分别注入；§3.3.4 禁止自连接/别名复用/≥3 保护源。锚点真实：model.ts:32–38 `Join` 无 join 类型字段；acl.ts:6199–6250 `protectedSources` 与 :6238 `>1` 拒绝、:3163 `extractTables`、:876 `collectMetricRefs`、:778 `addTableRefsFromText` 均存在。Plan Phase 0C + Task 4。 | ✅ 已闭合 | 🟡 R2-11、🟢 N-01 |
| **B5** 权威可见列 / 声明 measure | §3.1.2（L123–127）：本地语义层 overlay 减 field-exposure `trimmed/excluded`、`field_exposure_unavailable` fail-closed、声明 measure 定义隐藏列检查复用 `scoped-read-source-projection.ts`、隐藏列与未知列同码同文案（含 explain）。锚点真实：field-exposure.ts:24 `FIELD_EXPOSURE_UNAVAILABLE`、ExposureMode :61；scoped-read-source-projection.ts:324 `buildLocalAuthoritativeSource`；inquiry-feedback.ts:260 已映射 `field_exposure_unavailable` → `governance`。 | ✅ 已闭合 | 🟡 R2-10 |
| **B6** 方言矩阵 | §3.4.1（L215–233）已建矩阵、SC-12（L386）已包含 RDS-MySQL / RDS-PG / Hive / Doris / StarRocks 与 Hive 出口。**但**：① §3.4.1 末注（L233）「矩阵未逐项列出的函数/类型/语法一律按不支持处理」与 §3.1.1 白名单（L104–107：`NULLIF`/`COALESCE`/`ABS`/`ROUND`/`CEIL`/`CEILING`/`FLOOR`/`GREATEST`/`LEAST`、全部字符串函数、`DATE_TRUNC`/`TO_DATE`/`DATE`、`CAST` 的 INT/FLOAT/VARCHAR/STRING/DATE 等类型）直接冲突：这些函数在矩阵中没有行，按注会被判方言不支持，导致 SC-01（`SUM(profit) / NULLIF(SUM(sales), 0)`）与 SC-02（`ROUND(AVG(CAST(...)), 2)`、`LOWER`、`DATE_FORMAT`）正向用例自相矛盾；② L226 的 RDS-PG 单元格写「仅 `DATE_DIFF`（需 unit 字面量）」，但 PostgreSQL 原生既无 `DATEDIFF` 也无 `DATE_DIFF` 内置函数（后者为 BigQuery/Spark 族函数），该断言与事实不符，会误导实现与验收；③ `CAST(x AS DOUBLE)` 的 PG 单元格（L229）留「或按实现约定做受控映射」二选一，Normative 矩阵不可留未决项。 | ⚠️ 部分闭合 | 🔴 R2-01；🟡 R2-05、R2-06 |
| **B7** 治理小节 | REQ-0137 §8 受影响画像（L407）与 §9 Terminology Compliance（L418）存在且含 4 画像 + ↑/＝/↓ + 补偿路径；REQ-0285 §8（L368）与 §9（L379）、§10 待审阅项（L391）、§11 修订记录（L404）齐备；Plan `Non-negotiable boundaries`（L17）。 | ✅ 已闭合 | 🔴 R2-03（跨 Spec having 例外漂移，属治理一致性） |
| **B8** Kill-Switch / 拒绝码一览 / 信封 | §3.5.3 冻结表（L257–275）12 行 + 5 个新码（`measures_expr_unsafe_on_scoped`、`measures_expr_function_unsupported_on_dialect`、`filters_string_unsafe_on_scoped`、`filters_literal_unsafe_on_scoped`、`filters_tree_unsafe_on_scoped`），旧码在开关关闭时逐字节一致（与代码 `row-policy.ts:847/868` 吻合）；§3.5.4 四组开关默认 `false` + 读取语义 + 组合逻辑；§3.5.5 `shape_mode` 枚举；REQ-0285 §3.4 四变量（2 开关 + 2 Gate 证明标志）、§3.5 `InquiryFeedback` 登记 3 新码、§3.6 优先级整合表。 | ✅ 已闭合 | 🟡 R2-04、R2-12 |
| **B9** REQ-0285 阻断项 | §3.1.2 `having` Schema 条件发布与 `FORBIDDEN_QUERY_SHAPE_KEYS` 条件解除（L76–82）；§3.1.1 第 4 条禁止内存后过滤 + INV-10（L52）+ SC-11（L348）；§3.2.2 单次完整 AST 解析（L118–122）；§3.2.4 禁止项含 `FILTER`/`WITHIN GROUP`/`IGNORE NULLS`/`RESPECT NULLS`/`EXCLUDE`/`GROUPS`/命名窗口/空 `OVER ()`；§3.3.2 派生表 11 条契约（L188–202）；§3.6 优先级表（L230–242）。**但**：§3.1.3（L97）写「同请求同时出现 `having` 与窗口调用 → `having_unsafe_on_scoped`（不依赖窗口开关状态）」，而 §3.2.4（L148）把「与 `having` 同请求混用」列为窗口硬性禁止项（按 §3.2.6 → `window_expr_unsafe_on_scoped`），§4 伪代码（L301–303）又在窗口分支保留 `hasHaving` → `window_expr_unsafe_on_scoped`；按 §4 实际求值顺序第 3.5 步 having 先返回，窗口分支该条件不可达 —— 冻结优先级表出现两个互相矛盾的码。 | ⚠️ 部分闭合 | 🔴 R2-02 |

---

## 二、🔴 阻断项（须在升 v0.4 / S2 前修订）

### R2-01（B6 残留）§3.4.1 方言矩阵与 §3.1.1 白名单不自洽 + PG 日期差断言存疑

- 位置：REQ-0137 Spec L104–107（白名单）、L215–233（矩阵与末注）、L226（PG 单元格）。
- 证据：L233「矩阵未逐项列出的函数/类型/语法，一律按「不支持」处理」；而 L104 的 `NULLIF`/`COALESCE`/`ABS`/`ROUND`/`CEIL`/`CEILING`/`FLOOR`/`GREATEST`/`LEAST`、L105 的 `INT`/`INTEGER`/`BIGINT`/`FLOAT`/`VARCHAR`/`STRING`/`DATE`/`DATETIME`/`TIMESTAMP`、L106 的 `DATE_TRUNC`/`TO_DATE`/`DATE`、L107 全部字符串函数均无矩阵行；SC-01/SC-02（L376–377）又要求这些正向用例通过。
- 建议修订：① 矩阵拆为「全方言支持（默认）」与「按引擎差异/不支持（例外表）」两部分并逐项列全白名单函数/类型；或把 L233 改为「`3.1.1` 白名单函数默认全支持，本表仅登记差异与不支持项，未登记的差异需 Phase 0 回填」；② L226 PG 单元格改为「无 `DATEDIFF` / `DATE_DIFF` 内置（两者均返回方言不支持码；日差替代函数不纳入本条）」或改为经 Phase 0 实证再定；③ 同一修订同步 §3.4.3 Hive 侧与 SC-02/SC-12。

### R2-02（B9 残留）REQ-0285「同请求混用 having+窗口」拒绝码自相矛盾

- 位置：REQ-0285 Spec L97（§3.1.3 → `having_unsafe_on_scoped`）对比 L148（§3.2.4 → 窗口禁止项）、L301–303（§4 伪代码 `hasHaving` → `window_expr_unsafe_on_scoped`）、§3.6 表（L232–242）与 SC-04（L349）、SC-10（L358）。
- 证据：§4 求值顺序为第 1 步（having 开关关闭 → `row_policy_query_shape_forbidden`）→ 第 3.5 步（having 存在 → `validateControlledHaving`，其 `hasWindowCallInMeasures` 存在 → `having_unsafe_on_scoped`）→ 第 5 步（窗口分支）；因此窗口分支 `hasHaving` 永远不可达，§3.2.4/§4/SC-04 的码是死分支且与 §3.1.3 相反。
- 建议修订（冻结为一种）：保留 §3.1.3 口径（**`having_unsafe_on_scoped`**，确定性来自求值顺序）；删除 L148「与 `having` 同请求混用」条目，删除/改写 L301–303 的 `hasHaving` → `window_expr_unsafe_on_scoped` 分支为注释「同请求混用已在第 3.5 步被 having 分支拒绝」；§3.6 表增一行「第 3.5 步：having 与窗口同请求 → `having_unsafe_on_scoped`」；SC-04 去掉该条并把该断言并入 SC-02。

### R2-03（跨 Spec 漂移）REQ-0137 六处仍把 `having` 写成「永久禁止」，REQ-0285 §5 修订清单只列 §3.5.5

- 位置：REQ-0137 Spec L32（闭口层级「不在本条出口：… `HAVING` …」）、L65（INV-04「… `HAVING` … 继续永久禁止」）、L208（§3.3.4「继续永久禁止项 … `having` …」）、L264（§3.5.3 第 2 行无条件禁键含 `having`）、L302（§4 伪代码 `hasForbiddenUnconditionalKeys` 含 `having`）、L385（SC-11 ⑥）；REQ-0285 §5（L342）只写「修订 REQ-0137 §3.5.5 同步扩展 `shape_mode` 枚举」，未列 added exceptions。
- 说明：REQ-0285 §3.1.2/§3.6 声称对上述第 2 行有「条件解除」，但 REQ-0137 自身文本未留任何例外注记（全篇仅 L405 提到 REQ-0285），违反「跨 spec 用词漂移 → 两边同时修订」。
- 建议修订（二选一，推荐 A）：A（推荐、成本低）在 REQ-0137 上述 6 处加统一括注「（`REQ-0285` 落地并经安全 Owner 评审后，`having` 键按该 Spec §3.1.2 条件解除；未启用时保持本行行为）」，并在 §5 修订清单新增一行登记该例外；B 或在 REQ-0285 §5 表新增 4 行分别声明修订 REQ-0137 L32/L65/L208/L264/L302/L385 与 §3.5.3 第 2 行。

---

## 三、🟡 建议（同一轮吸收）

- **R2-04（§3.5.3 第 2 行键表与代码不一致）**：Spec L264/L302 把 `groupBy`/`group_by`/`where` 写成无条件禁键并映射 `row_policy_query_shape_forbidden`，但 `FORBIDDEN_QUERY_SHAPE_KEYS`（row-policy.ts:809–818）实际仅 8 键：`joins`/`join`/`leftJoin`/`left_join`/`subquery`/`subqueries`/`having`/`from`；`where` 还在 mcp-proxy.ts:6157 与 acl.ts:3187/3322 作为 `filters` 别名参与引用扫描。建议：要么把 L264/L302 收敛为实际 8 键，并注明 `groupBy`/`where` 由入参 Schema/REQ-0252 校验拒绝（不属本冻结表）；要么在 Plan Task 3 明确把这三键加入 `FORBIDDEN_QUERY_SHAPE_KEYS` 并补 SC-13 断言与「与 `where` 别名的兼容处置」。
- **R2-05（CAST DOUBLE 二选一未决）**：Spec L229 矩阵单元格写「需 `DOUBLE PRECISION`；本条不接受明文新类型→返回方言不支持码，或按实现约定做受控映射并在本表登记」——Normative 表不可二选一。建议冻结为「RDS-PG 返回 `measures_expr_function_unsupported_on_dialect`（`CAST(x AS DOUBLE PRECISION)` 不进本稿白名单）」，或直接新增 `DOUBLE PRECISION` 类型并同步 SC-02/SC-12。
- **R2-06（矩阵缺行）**：同 R2-01，至少补齐 L105 的 `CAST` 类型与 L104/L106/L107 全部标量函数行（可按「五方言均支持」合并行，但不能缺项）。
- **R2-07（§3.0 断引与含糊码）**：Spec L76「字符串必须按该引擎规则转义（见下表与 Phase 0B）」但 §3.0 无表（表不存在）→ 补「方言字面量转义表」或改引 §3.4.1 / Phase 0B 证据；L85「按 `row_policy_forced_filters_empty` 同级 fail-closed 拒绝」码不确定 → 指定唯一拒绝码并在 §3.5.3 补行/注明。
- **R2-08（引用断链）**：REQ-0137 Spec L127 引「§3.5.1」，Plan L93 引「§3.5.1/§3.5.5」，但 REQ-0137 §3.5 下只有编号项 1/2 与 §3.5.3–§3.5.5 标题，无 §3.5.1/§3.5.2 标题。建议给 §3.5 的 1./2. 加 `#### 3.5.1 Explain 一致性` / `#### 3.5.2 统一错误信封` 标题（顺带让「§3.5.1」在 Plan 与 Spec 均可解析）。
- **R2-09（字符串过滤拒绝码 5 vs 6）**：Spec L267 第 5 行（解析失败/语法违规）先于 L268 第 6 行（非法字面量：含反斜杠/控制字符），而 §3.2.3 文本说字面量违规→`filters_literal_unsafe_on_scoped`。字符串字面量含反斜杠时到底命中 5 还是 6 未定。建议写明「词法阶段先校验字面量字符集，失败即返回 `filters_literal_unsafe_on_scoped`（先于语法/语义解析与第 5 行）」，并同步 SC-15。
- **R2-10（B5 措辞准确性）**：Spec L125「exposure 快照状态为 `unavailable`」与 field-exposure.ts 的 `ExposureMode = "unconfigured" | "full_expose" | "trimmed"`（:61）及 reason 常量 `FIELD_EXPOSURE_UNAVAILABLE`（:24）不一致。建议改为「exposure 解析不可用或返回 `field_exposure_unavailable`（`inquiry-feedback.ts:260` 既有映射为 `governance`，本 Spec 不改其分类）」。
- **R2-11（SC-09 缺 join 类型断言）**：SC-09（L384）只说 Mode A「成功」，未要求 SQL 文本断言 Phase 0C 实证的 `LEFT`/`INNER` join 类型；建议补「生成 SQL 的 JOIN 关键字与 Phase 0C 证据一致」断言，否则 Mode A 的 join 类型未被冻结。
- **R2-12（Gate 证明标志命名缺口，对应 Q1）**：REQ-0137 §3.5.4（L278–289）仅有四组能力开关，证明标志仅 L288 一句「证明标志为部署期固定常量/环境变量」无命名；REQ-0285 §3.4 已自造 `LUCY_RLS_PHASE0_GATE_A_PROVEN` / `_B_`，且 Gate A 实指 Phase 0E、Gate B 实指 Phase 0F（与 §3.5.4 的 Phase 0A/0C 字母体系冲突）。需按 Q1 裁决统一。

## 四、🟢 Nits

- **N-01**：REQ-0137 §3.3.2 L193「禁止多路径/环路 join 图（同一对源存在多条声明边或未使用边）」中「未使用边」含义不清，建议改为「同一对源存在多条候选声明边或存在环路」。
- **N-02**：REQ-0137 §3.4.1 L217「下文“四引擎”指上述五类运行时方言配置」建议改为「四类引擎（五种方言配置：RDS-MySQL、RDS-PG、Hive、Doris、StarRocks）」，与 REQ-0285 及 PO/Plan 用词一致。
- **N-03**：REQ-0285 §1 第 1 条（L39）「当前被拦主要因 … 且 `expr` 入参无独立白名单校验」建议改为「在 `REQ-0137` 落地后，`having` 仍因键被永久拒绝且无独立字段校验」，避免读者误以为 `expr` 通道无守卫。
- **N-04**：REQ-0285 §3.5 可在 `shape_mode` 追加枚举旁补一句「`REQ-0137` §3.5.5 的既有枚举不改名，仅追加」，防止实现时误重命名既有枚举值。

---

## 五、Q1–Q8 裁决建议

| 编号 | 建议裁决 | 理由与最小动作 |
|---|---|---|
| **Q1** Gate 证明标志命名 | **不维持现名；改为与 Phase 字母一一对应的统一命名** | 现状「Gate A/Phase 0E」「Gate B/Phase 0F」与 REQ-0137 的「Phase 0A–0D」字母撞车（A 对 A 不同义）。建议：REQ-0137 §3.5.4 增列证明标志 `LUCY_RLS_PHASE0_A_PROVEN`（0A 括号/wire/KTX 版本）、`…_B_PROVEN`（0B 字面量转义）、`…_C_PROVEN`（0C join 类型/方向/双源前缀）、`…_D_PROVEN`（0D Hive 出口）；REQ-0285 §3.4 改用 `…_E_PROVEN`（HAVING，原 Gate A）与 `…_F_PROVEN`（窗口，原 Gate B），全文把「Gate A/Gate B」替换为「Phase 0E/0F 门禁」（可简称 Gate E/F）。均默认 `false`、与对应能力开关 AND、每请求从 env 读取；同步 REQ-0285 §10 Q1 与 REQ-0137 §3.5.4 一行。 |
| **Q2** KTX `having` wire 形态 | **结构化优先；若仅字符串则附条件放行，否则永久 fail-closed** | 结构化 having：直接采用（Proxy 组装规范对象）。若 KTX 只收字符串：仅当 Gate E 证据证明 KTX 把字符串作为不透明 SQL 片段原样插入 `HAVING` 位置（不二次解析、不拆分、不重排、不改写为 `WHERE`）且五方言 SQL 文本顺序为 `WHERE (<forced>) … GROUP BY … HAVING <expr>`，同时补负控（客户端传入 `having` 字符串永不被转发；引号/反斜杠/注释注入探针零转发拒绝）才放行；否则 Part A 永久 fail-closed，不得内存后过滤。 |
| **Q3** 窗口是否可与 Mode A 叠加 | **同意维持禁止（首版窗口仅限零 JOIN、单受保护源）** | 窗口分区/排序引用维度广播列时，五方言的 join 后再开窗语义一致性难证，收益低、验证成本高。若未来放开，需追加：维度列不得进 `PARTITION BY/ORDER BY`、窗口输入行集=授权行集的 SQL 文本断言、独立 SC 用例、Gate F 增项。 |
| **Q4** Hive/Doris/StarRocks 窗口能力实证 | **同意「未证明即拒绝」；要求矩阵成为机器可校验的单一事实源** | 把 §3.2.5（与 REQ-0137 §3.4.1）落为代码内可读的矩阵 fixture（如 `webui/server/proxy/__fixtures__/dialect-matrix.json`），单测由矩阵驱动生成「支持→放行 / 未证明→方言不支持码」双向断言；Phase 0F 按 引擎×能力 逐格回填并记 SQL 文本；未回填格一律保持未证明，禁止实现侧默认 true。`NULLS FIRST/LAST`、`NTILE`、`FIRST_VALUE/LAST_VALUE`、`ROWS` 数值偏移帧在三引擎未回填前均按未证明处理。 |
| **Q5** having 与窗口同请求混用 | **同意禁止；冻结拒绝码为 `invalid_arguments:lucy_query:having_unsafe_on_scoped`** | 由求值顺序（第 3.5 步早于第 5 步）与「不依赖窗口开关状态」共同决定，确定性最高。修订：删 REQ-0285 §3.2.4 L148 混用条目、删 §4 伪代码 `hasHaving` 分支（L301–303）并改注释、§3.6 表补一行、SC-04 去除该条（并入 SC-02）。 |
| **Q6** Part C 派生表是否立项 | **同意仅契约、单独立项 `v0.45+`、不设本条合入门禁** | 建议在 §3.3.3 / Q6 补立项前置：REQ-0137 与 REQ-0285 全量回归基线冻结 + KTX 侧是否接受执行层/物理表解析改造的可行性评估；未满足前保持仅文档契约、不授权任何 KTX 改动。 |
| **Q7** 是否为 REQ-0285 建独立 Plan | **同意维持暂不建 Plan（S1）** | 触发条件建议：① 🔴 清零并升 v1.0/S2；② Phase 0E/0F 预研证据落地（可与 REQ-0137 Phase 0A–0D 合并实测）。届时复用 REQ-0137 Plan 骨架（Non-negotiable boundaries / Context for Developer / Codex Direct Prompt / Phase 0 门禁 / 文件面 / Task / Verification / Reviewer Checklist）。 |
| **Q8** `lucy_explain_query` 返回体字段 | **同意不新增 `havingSummary` 等对外字段** | 沿用现有 `forcedPredicateAst` / `executionPath.{wouldDeny, denyReason}` 结构，仅追加机器字段 `shape_mode`（枚举为机器字段，不入术语表）；HAVING/窗口诊断以脱敏摘要（度量计数/AST 节点计数/方言标签）进审计与既有结构邻近字段，避免扩大 `REQ-0284` 公开信封契约面。 |

---

## 六、建议的最小修订清单（升 v0.4-draft / 进入 S2 前）

1. [REQ-0137 Spec](../../../docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)：修 R2-01（补矩阵/改 PG 日期差/改末注）、R2-04、R2-05、R2-06、R2-07、R2-08、R2-09、R2-10、R2-11、N-01、N-02；按 Q1 在 §3.5.4 增列 4 个证明标志命名；按 R2-03 方案 A 给 6 处 `having` 加例外括注并在 §5 修订清单新增一行。
2. [REQ-0285 Spec](../../../docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md)：修 R2-02（冻结 `having_unsafe_on_scoped` 并删窗口分支死码）、按 Q1 全量替换 Gate A/B 命名字母与新增 `…_E/_F_PROVEN`、N-03、N-04；§5 修订清单按 R2-03 方案 A/B 补齐对 REQ-0137 的修订条目。
3. [REQ-0137 Plan](../../../docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)：修 R2-08（§3.5.1 引用与标题对齐）；若 R2-04 选择「把 groupBy/where 加入禁键」，在 Task 3 补行；若 Q1 采用 Phase 字母命名字段，在文件面表「修改 row-policy.ts/mcp-proxy.ts」行补 `LUCY_RLS_PHASE0_*_PROVEN` 读取点。

---

## 七、核验方法与只读证据

- 已运行只读命令：`git status --porcelain`、`git branch --show-current`、`git log --oneline -1`、`git diff --stat`、`grep` / `sed -n` 对 Spec、Plan 与 `webui/server/proxy/{row-policy,mcp-proxy,acl,field-exposure,scoped-read-source-projection,inquiry-feedback}.ts`、`webui/server/hive/{row-policy,ast-check,compile-bridge,proxy-hook}.ts`、`webui/server/model.ts` 的比读；临时只读诊断脚本（引用/章节/反引号扫描）运行后已删除。
- 本轮未运行 `lint:*` 与 UAT（评审为只读复核）；上一轮修订后 `lint:spec-docs` / `lint:spec-suite` / `lint:version` 结果见提交说明。
- 报告文件本身是本次唯一新增工作区文件（见下方 `git status`）。

## git status --porcelain

```text
 M docs/README.md
 M docs/backlog/README.md
 M docs/backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md
 M docs/backlog/entries/REQ-0285-rls-having-window-and-subquery-parity.md
 M docs/plans/README.md
 M docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md
 M docs/releases/v0.44.0-scope.md
 M docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md
 M docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md
?? webui/docs/plans/review-REQ-0137-REQ-0285-v0.3-r2.md
```
