# RLS 受保护表高阶分析形态扩展 Spec（`HAVING`、窗口函数与子查询终极边界）

| 元数据 | 内容 |
|---|---|
| 文档名称 | RLS 受保护表高阶分析形态扩展 Spec（`HAVING`、窗口函数与子查询终极边界） |
| 文档类型 | Spec（独立安全边界变更·`REQ-0137` 后续 Phase 2 终稿） |
| 版本 | v1.0 |
| 本次优化计划版本 | v0.44.x（2026-12-18 委托人确认本部分先不进 `v0.44.0` 主列车；2026-12-19 委托人正式确权推进至 S2｜v1.0，仍暂不建 Plan，待 `v0.44.x` 评估排期） |
| 撰写日期 | 2026-12-18（2026-12-19 S2 定稿） |
| 撰写人 | Gemini Agent（v0.1、v1.0 S2 对齐）；MiniMax Code Agent（v0.3–v0.4 对抗性评审修订） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0137 Spec（S2｜v1.1）](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)；[REQ-0285 需求正文](../backlog/entries/REQ-0285-rls-having-window-and-subquery-parity.md)；[KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)；[ADR 上游强制谓词契约](../access-control/adr-upstream-forced-predicate.md) |
| 适用范围 | MCP Proxy 行权限查询校验层（`webui/server/proxy/row-policy.ts`、`scoped-expr-guard.ts`、`scoped-sql-literal.ts`、`acl.ts`、`mcp-proxy.ts`）、Hive 分流出口（`webui/server/hive/row-policy.ts`、`ast-check.ts`、`compile-bridge.ts`、`proxy-hook.ts`）、`lucy_query` / `lucy_explain_query` Schema 及 RDS（MySQL 8 / PostgreSQL）／Hive／Doris／StarRocks 四类主力引擎（五方言命名见 §3.2.5） |
| 输出位置 | `docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S2 |
| 状态 | S2｜v1.0 终稿已确权（2026-12-19，已对齐 `REQ-0137 S2｜v1.1` 基线）；仍暂不建 Plan；未获安全 Owner 评审签字与 S3 运行代码开发授权；UAT：NOT RUN；≠ 可上线。 |
| 关联需求 | [REQ-0285](../backlog/entries/REQ-0285-rls-having-window-and-subquery-parity.md) |
| 前置依赖 | [REQ-0137 Spec](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（`v0.44.0`：受控 `expr`、`OR/AND` 过滤树、受控字符串 `filters` 与语义多表 `JOIN` 底座；本 Spec 直接引用其 §3.0 字面量序列化契约、§3.1.2 权威可见列来源与 §3.5.3 拒绝码冻结表） |
| 关联合同 | [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md) · [ADR §5.1](../access-control/adr-upstream-forced-predicate.md) · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) |
| 测试台 | 待立项与开发授权后建套件（`UAT-SUITE-RLS-HAVING-WINDOW-PARITY`）；当前 NOT RUN |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `REQ-0137`（`v0.44.0`）落地的基础上，针对行受限用户剩余的三项高阶分析能力差距给出分层安全合同与前置实证门禁：① **`v0.44.x` 优先可行（Part A）**：在确认上游支持前提下，通过白名单 AST 校验放行受控 `HAVING` 聚合后过滤；② **`v0.44.x` 条件可行（Part B）**：在四引擎（RDS MySQL 8 / PostgreSQL、Hive、Doris、StarRocks）编译兼容性实证通过前提下，放行受控单表窗口函数（`OVER (PARTITION BY ... ORDER BY ...)`）；③ **架构红线与终极路径（Part C）**：明确重申 Proxy 层严禁直接放开自由子查询，并定义若未来追求 100.0% 无差别（含子查询）时，执行层/KTX 采用 `FROM (SELECT <visible_cols> FROM tbl WHERE <FinalRows>)` 派生表包裹的最小安全契约。
- 本条出口：Part A / Part B 各自对应前置编译实证通过（Phase 0E / Phase 0F）+ 安全 Owner 独立评审签字 + SC-01–SC-12（含越权对抗用例）与 `REQ-0137` / `UAT-SUITE-ROW-POLICY` 全量回归通过（本次仅草案起草，不执行）。
- 不在本条出口：在 Proxy 层放开自由子查询（`SELECT ... FROM ...`）；修改未授权的下游 KTX 源码（Part C 仅作为远期架构契约评估，不构成 `v0.44.x` 强耦合交付承诺）；本 Spec 立项 Plan（本轮未获 Plan 建立授权，文件面落点见 §5 修订清单与 §10 待审阅项）。
- 上线关系：本条为 `v0.44.x` 候选终稿（S2｜v1.0），收口不表示可上线。未获安全 Owner 独立评审签字与 S3 运行代码开发授权前，禁止修改任何运行代码。

## 1. 背景与定位

`REQ-0137`（`v0.44.0`）通过白名单 AST `measures[].expr`、受控 `OR/AND` 过滤树、受控字符串 `filters` 归一化与受控语义多表 `JOIN`，已将行权限用户的日常分析能力拉齐至接近无行权限水平（~95%+）。

剩余约 5% 的高阶分析形态差距集中在三类能力，其安全性质各不相同：

1. **`HAVING`（聚合后过滤）**：执行在 `WHERE <FinalRows>` 与 `GROUP BY` 之后，**不扩大行集**；在 `REQ-0137` 落地后，`having` 仍因 `FORBIDDEN_QUERY_SHAPE_KEYS` 将其列为永久禁键且 `lucy_query` Tool Schema 未公开该参数而被拦（`expr` 入参届时已由 `REQ-0137` §3.1.1 白名单 AST 独立校验，本条 `having.expr` 复用同一解析器）；同时各引擎对 `HAVING` 中列别名与聚合表达式的解析规则不同（`RDS-PG` 不接受列别名）。
2. **窗口函数（`OVER (PARTITION BY ...)`）**：单表窗口函数同样执行在 `WHERE <FinalRows>` 之后，**不扩大行集**；当前被拦主要因 AST 解析复杂度显著增加，且 KTX 在 RDS/Hive/Doris/StarRocks 下将 `OVER(...)` 混入 `GROUP BY` 语义聚合时的编译行为尚未实证；既有 `scoped-expr-guard.ts` 对 `OVER` 仅作关键字拒绝，无完整窗口语法分支。
3. **子查询（Subquery）**：拥有独立 `FROM`/`WHERE` 作用域，**会直接绕过 Proxy 注入的最外层 `WHERE <FinalRows>`**，属于 Proxy 层不可放开的硬安全红线。

本 Spec 旨在为 `v0.44.x` 阶段安全解锁 Part A（`HAVING`）与 Part B（受控窗口函数）提供完整设计蓝图，并为 Part C（子查询 / 100.0% 无差别）划定清晰的架构前提。

## 2. 安全不变量（继承 `REQ-0137` S2｜v1.1）

本 Spec 完整继承 `REQ-0137`（S2｜v1.1）的七条安全不变量：INV-01 行集上界、INV-02 列级可见性（权威可见列与声明 measure 来源见 `REQ-0137` §3.1.2）、INV-03 严格 Fail-Closed、INV-04 强制谓词不可旁路、INV-05 审计与脱敏一致性、INV-06 字面量安全序列化（`REQ-0137` §3.0）、INV-07 源枚举与权威闭环，并追加以下三条高阶形态不变量：

- **INV-08 后置算子作用域封闭不变量**：所有放行的 `HAVING` 谓词与窗口函数子句（`PARTITION BY`、`ORDER BY`、窗口帧），其引用集合必须严格封闭在当前查询已授权源的**可见非隐藏列**、**已通过校验的 `measures` / `dimensions`** 及字面量内，严禁引入任何新表引用、子查询、隐藏列或第二受保护源。
- **INV-09 禁止客户端原文透传不变量（新增）**：`having` 入参与含窗口调用的 `measures[].expr` 在出站前必须由本地白名单 AST **重新规范序列化**（字面量一律经 `REQ-0137` §3.0 定义的 `sqlLiteralForDialect` / `compileFilterTreeToSql` 单一序列化器），禁止把客户端原始字符串拼接或透传给上游。
- **INV-10 禁止内存后过滤替代上游执行不变量（新增）**：Proxy 层不得对上游返回结果做"受控内存后过滤"来实现 `HAVING` 或窗口语义；正确性必须由上游 SQL 在同一行集快照内完成（理由见 §3.1.1）。

## 3. 功能合同

### 3.0 与 `REQ-0137` 共用的刚性前提（引用，不重复定义）

- 字面量安全序列化：一切字面量（`having` 数值、窗口帧偏移、`expr` 字符串字面量）必须经 `webui/server/proxy/scoped-sql-literal.ts` 的 `sqlLiteralForDialect` 编码；输入字符集限制与禁用"无方言裸双写"的规则同 `REQ-0137` §3.0。
- 权威可见列与声明 measure：`having` 与窗口子句引用的列/度量必须通过 `REQ-0137` §3.1.2 的权威可见列解析（本地语义层 + schema 扣除 `field-exposure` 的 `trimmed/excluded`）；`field_exposure_unavailable` 时一律 fail-closed；隐藏列与未知列必须返回**同一拒绝码与同一文案**（含 `lucy_explain_query`）。
- 单源推断防污染与 `REQ-0137` §3.1.1 v1.1 基线对齐：`webui/server/proxy/mcp-proxy.ts` 的 `inferSingleSourceQueryArgs` **禁止**对 `having.expr` 或 `measures[].expr` 使用正则 `qualifySqlExpr` 改写，单源列前缀限定统一在 AST 列绑定阶段完成；`having.expr` 与窗口参数表达式同步遵守 `REQ-0137` §3.1.1（v1.1）红线——`CAST` 禁止直接包裹用户可控字符串字面量（防 Doris `2.0.14` 静默返回 `NULL`），禁词表包含 `ILIKE`/`TRY_CAST`/`PIVOT`/`ARRAY_AGG`/`STRUCT`/`VARIANT`，`v0.44.0` 仅放行单列 `COUNT(DISTINCT x)` 且不含 `GROUP_CONCAT`。
- 多源与 `JOIN`：本 Spec 的两个 Part 均**不叠加** `REQ-0137` 的 Mode A/B 多表关联（见 §3.1.3、§3.2.3 的零 `JOIN` 限定）。
- 拒绝码基线：`REQ-0137` §3.5.3 冻结表 1–12 行继续有效；本 Spec 仅在其上做 §3.6 明确的插入/扩展，不重排既有行。

### 3.1 Part A：受控 `HAVING` 聚合后过滤（`v0.44.x` 优先候选）

#### 3.1.1 前置实证门禁（Phase 0E 门禁 — 不可跳过；v0.3 曾称 Gate A）

在写任何 `having` 运行代码前，必须以隔离环境实测并留存证据（追加到 `docs/access-control/evidence-ktx-forced-filters.md` 的"受控 `HAVING` 与窗口函数实证"章节，或同目录新证据文档并在 ADR 引用）：

1. **上游能力实证**：确认 bundled `@kaelio/ktx@0.16.0`（或其实际部署版本）在 `lucy_query` 转发链路上接受 `having` 条件（原生结构化字段或字符串字段二选一），并在 **RDS-MySQL、RDS-PG、Hive、Doris、StarRocks** 下生成的 SQL 同时满足：① `WHERE (<forced FinalRows>)` 依然存在且位于 `GROUP BY` 之前；② `HAVING` 位于 `GROUP BY` 之后；③ 强制谓词**未被**折叠或移入 `HAVING`；④ 用户的 `HAVING` 条件**未被** KTX 改写为 `WHERE` 条件（会改变行集语义）。
2. **wire 形态裁决（Q2 裁决，v0.4）**：若 KTX 原生支持结构化 `having`，Proxy 直接传递结构化规范形态。若 KTX 仅接受字符串，**仅当** Phase 0E 证据同时满足以下三项才可放行：① 证明 KTX 把该字符串作为**不透明 SQL 片段**原样插入 `HAVING` 位置（不二次解析、不拆分、不重排、不改写为 `WHERE`）；② 五方言 SQL 文本实证顺序为 `WHERE (<forced FinalRows>) ... GROUP BY ... HAVING <expr>`，且 `having` 字符串**完全由 Proxy 本地白名单 AST 重新编译生成**（`sqlLiteralForDialect` 序列化，禁止拼接客户端原文）；③ 负控通过：客户端直接传入的 `having` 字符串永不被转发，引号/反斜杠/注释注入探针零转发拒绝。任一项不成立 → Part A **永久 fail-closed**（不得以内存后过滤兜底）。证据记录生成的 SQL 文本样本与被测 KTX 版本哈希。
3. **KTX 版本锁（CI 门禁）**：与 `REQ-0137` Phase 0A 共用同一版本守卫——CI 检查打包的 `@kaelio/ktx` 版本与上述证据记录的版本一致；版本漂移时 Phase 0E 标志必须保持 `false` 且 CI 失败，不得静默生效。
4. **禁止内存后过滤（规范）**：若 KTX 不支持在 SQL 层执行 `HAVING`（仅能改写为 `WHERE` 子句或仅能客户端后过滤），则本 Part **永久 fail-closed**，不得以"Proxy 内存后过滤"替代。理由：① 上游 `LIMIT` 在 Proxy 收到行之前已截断，内存后过滤会在被截断的中间结果上丢弃行，返回的计数/分组与真实语义不一致；② 过滤结果差异可被用作布尔/计数侧信道；③ 行集快照与上游不一致，违反 INV-04/INV-08。
5. **门禁输出**：上述 1–4 全部通过后，方可在部署环境将 `LUCY_RLS_PHASE0_E_PROVEN` 置为 `true`（默认 `false`）；未通过前无论能力开关如何设置均 fail-closed。

#### 3.1.2 入参公开与 `FORBIDDEN_QUERY_SHAPE_KEYS` 解除条件

- **Schema 公开**：`webui/server/proxy/mcp-proxy.ts` 的 `semanticQueryInputProperties` 新增可选 `having`（数组）。该字段**仅在进程启动时** `LUCY_RLS_CONTROLLED_HAVING_ENABLED === "true"` 且 `LUCY_RLS_PHASE0_E_PROVEN === "true"` 时才出现在发布 Schema 中；默认（任一为 `false`）不发布，工具发现面与 `v0.44.0` 一致。
- **禁键解除**：`webui/server/proxy/row-policy.ts` 的 `FORBIDDEN_QUERY_SHAPE_KEYS` 表中 `having` **保留在表内**但改为条件判定：仅当上述双条件成立时才跳过对 `having` 键的永久拒绝并交给本 Spec 校验；否则维持 `row_policy_query_shape_forbidden`（与 `v0.44.0` 逐字节一致）。
- **不信任 Schema**：MCP 客户端可发送任意键，运行时安全判定永远在 `validateProtectedLucyQueryArgs`（及 Hive 出口的 `normalizeHiveQueryArgs`）内重新执行；Schema 仅用于工具发现与参数校验提示。
- **`lucy_explain_query` 一致性**：同步接受 `having` 入参并复用同一条校验链，返回一致的拒绝码与脱敏 `shape_mode`（不返回 `having` 明文与字面值）。

#### 3.1.3 允许形态与校验规则

- **形态限定**：仅接受结构化 `having` 数组（拒绝字符串、对象、布尔、null 元素）；数组长度 1..8。
- **条目形态**（二选一，禁止混用键；未知键一律拒绝）：
  - `{ "measure": "<声明度量或查询 measures 别名>", "op": "<规范 op>", "value": <有限数值> }`
  - `{ "expr": "<白名单聚合表达式>", "op": "<规范 op>", "value": <有限数值> }`
  - `is_null` / `is_not_null`：仅 `{ "measure"|"expr", "op": "is_null"|"is_not_null" }`，**不得**携带 `value` 键。
  - 明确拒绝键：`sql`、`where`、`field`、`column`、`not`、`raw`、`query` 及任何未知键。
- **`measure` 解析权威**：① 若等于当前查询 `measures[].name` 别名，取其本地权威定义（不得信任客户端名称到表达式的映射）；② 否则匹配当前单受保护源的**权威声明可见 measure 名**（来自本地语义层 + `REQ-0137` §3.1.2 可见性权威）；无法解析、属于隐藏/未声明度量 → `having_unsafe_on_scoped`（隐藏与未知同码同文案）。
- **`measure` 编译**：Proxy 在本地将 `measure` 解析为权威聚合表达式文本并重新序列化；**永不依赖引擎对 SELECT 别名在 `HAVING` 中的解析**（`RDS-PG` 的 `HAVING` 不接受列别名，MySQL 接受，Hive/Doris/StarRocks 存在差异），从而在五类方言上生成语义一致的 `HAVING` 子句。被解析出的度量若自身是受控 `expr` 度量，必须重新通过 `REQ-0137` §3.1.1 白名单 AST 与 §3.1.2 可见列绑定校验。
- **`expr` 校验**：完整通过 `REQ-0137` §3.1.1 白名单分词 + 递归下降 AST + §3.1.2 可见非隐藏列绑定；禁止子查询/CTE/注释/分号/`::` 转换、禁止 `OVER` 窗口调用、禁止嵌套聚合（聚合参数内不得再出现聚合或窗口）、禁止 `FILTER`/`WITHIN GROUP`；方言矩阵按 `REQ-0137` §3.4.1 求值，但在 `having` 上下文中**任何**失败统一折为 `having_unsafe_on_scoped`（保持单一可预期拒绝码，见 §3.1.4）。
- **`op` 白名单**：`=`、`!=`、`>`、`>=`、`<=`、`<`、`is_null`、`is_not_null`（操作兼容别名如 `eq`/`neq`/`gt`/`gte`/`lt`/`lte` 归一后按规范 op 校验；非法 op 一律拒绝）。
- **`value` 白名单**：仅有限数值字面量（`Number.isFinite` 且长度 ≤ 32 位字符，纯十进制/小数，不含引号、括号、运算符）；**禁止**字符串、布尔、null、数组、对象（布尔/字符串比较请通过 `expr` 表达，避免 `RDS-PG` 与 MySQL 的类型宽松差异）。数值字面量出站时经 `sqlLiteralForDialect` 编码。
- **体量与复杂度上限**：条目 ≤ 8；单条 `expr` ≤ 512 字符、token ≤ 128、嵌套深度 ≤ 8、括号深度 ≤ 16；全部 `having` 编译后总长度 ≤ 4096 字符；每条至多 1 个聚合函数调用。
- **作用域限定（首版保守）**：`having` 仅允许**零 `JOIN`、单受保护源**的查询（`args.joins` 为空且当前请求 `protectedSources.length === 1`）；多源（含 `REQ-0137` Mode A/B）→ `having_unsafe_on_scoped`；同一请求同时出现 `having` 与 `measures[].expr` 中的窗口调用 → `having_unsafe_on_scoped`（不依赖窗口开关状态，保证求值确定：该校验在 §3.1.4 第 3.5 步先行返回，早于 §3.2 窗口分支，因此窗口分支**不重复**判定「与 `having` 混用」）。

#### 3.1.4 拒绝码与判定位置

- **开关/门禁判定位置**：沿用 `REQ-0137` §3.5.3 冻结表第 2 行（永久禁键阶段）。`having` 存在且（`LUCY_RLS_CONTROLLED_HAVING_ENABLED` 非 `true` **或** `LUCY_RLS_PHASE0_E_PROVEN` 非 `true`）→ `row_policy_query_shape_forbidden`（与 `v0.44.0` 逐字节一致）。
- **内容校验位置**：双条件均成立时，`having` 内容校验位于 `REQ-0137` §4 伪代码第 3 步（多源判定）之后、第 4 步（`filters` 归一化）之前（记为第 3.5 步）。该步任一失败 → `invalid_arguments:lucy_query:having_unsafe_on_scoped`（覆盖解析失败、形态/越权键、超量、隐藏列、未知列、未知 measure、方言不支持函数、多源、与窗口混用）；隐藏列与未知列同码同文案；`InquiryFeedback` 公开 `data.reason` 统一折为 `invalid_arguments`。
- **通过后行为**：`having` 经 AST 规范重写后交由上游执行（wire 形态以 Phase 0E 实证结论为准），Proxy 不得追加任何内存后过滤逻辑。

---

### 3.2 Part B：受控单表窗口函数（`v0.44.x` 条件候选）

#### 3.2.1 前置实证门禁（Phase 0F 门禁 — 不可跳过；v0.3 曾称 Gate B）

在写任何窗口分支代码前，必须实测并留存证据（追加到 `docs/access-control/evidence-ktx-forced-filters.md`）：

1. **引擎覆盖**：RDS-MySQL 8.0+、RDS-PG、Hive、Doris、StarRocks **五方言**逐一实测 KTX 对 `measures[].expr` 含 `OVER (...)` 的 SQL 编译结果，证明：① `WHERE (<forced FinalRows>)` 在窗口计算**之前**生效（开窗输入行集严格等于授权行集）；② 与 `dimensions` 自动生成的 `GROUP BY` 组合时不会产生语法错误、隐式全表扫描或先聚合后开窗的语义漂移（必要时限制"窗口度量不得与其他 `dimensions` 同请求"，并把该结论写入最终矩阵）。
2. **能力清单实证**：逐个实测本 Spec 白名单窗口函数、`NULLS FIRST/LAST`、`ROWS` 数值偏移帧、`RANGE` 帧在五方言的支持性（结论回填 §3.2.5 矩阵；矩阵中标注"未证明"的项保持拒绝）。
3. **KTX 版本锁**：同 Phase 0E 第 3 条（版本漂移则 Phase 0F 标志保持 `false` 且 CI 失败）。
4. **门禁输出**：全部通过后部署环境可置 `LUCY_RLS_PHASE0_F_PROVEN` 为 `true`（默认 `false`）。

#### 3.2.2 单次完整解析契约（禁止关键字探针分流）

- `webui/server/proxy/scoped-expr-guard.ts` 必须在**同一词法/递归下降 AST 流水线**中把 `OVER` 解析为一等节点（窗口函数节点），禁止使用"子串匹配 `OVER` / 关键字探针 + 二次解析"的做法（会被注释、引号、大小写、Unicode 空白、方言引用绕过）。
- 词法阶段先识别字符串字面量与引用标识符：字符串字面量内的 `OVER` 不触发窗口分支；未加引号标识符 `OVER` 视为保留字（列名恰为 `over` 时必须以方言引用形式出现方可作列引用）；未引用且后随 `(` 的 `OVER` 进入窗口分支。
- 出站 `measures[].expr` 必须由 AST 规范重写后序列化（识别符按方言引用，关键字与函数名规范大小写，字面量经 `sqlLiteralForDialect`），**绝不做原文拼接或字符串替换**（INV-09）。

#### 3.2.3 允许的窗口语法白名单

- **作用域限制**：仅允许**单受保护源、零 `JOIN`**的查询（`protectedSources.length === 1` 且 `args.joins` 为空）；禁止在 Mode A/B 多表查询、`having` 同请求（该情形由 §3.1.4 第 3.5 步先行返回 `having_unsafe_on_scoped`，本分支不产生该码）、`filters` 或 `having` 中使用窗口函数；窗口调用**仅可出现在 `measures[].expr`**；每条 `expr` 至多 1 个窗口调用；含窗口的 `expr` 条数沿用 `REQ-0137` 上限，整请求窗口调用总数 ≤ 4。
- **窗口函数白名单**（参数内表达式须仅用 `REQ-0137` §3.1.1 白名单内的非窗口语法，且引用的列全部为可见非隐藏列）：
  - 排名类：`ROW_NUMBER()`、`RANK()`、`DENSE_RANK()`、`NTILE(<正整数>)`（正整数 1..1000，字面量）；`NTILE` 在 §3.2.5 标"未证明"的引擎上拒绝；
  - 聚合开窗类：`SUM(<expr>)`、`COUNT(*)`、`COUNT(<expr>)`、`AVG(<expr>)`、`MIN(<expr>)`、`MAX(<expr>)`（禁止 `DISTINCT` 于窗口聚合内，禁止嵌套聚合）；
  - 偏移类：`LAG(<expr>[, <正整数偏移>[, <字面量默认值>]])`、`LEAD(...)`（偏移 1..1000；默认值仅数值或 `NULL`）；`FIRST_VALUE(<expr>)`、`LAST_VALUE(<expr>)`。
- **`OVER (...)` 子句白名单**：
  - `OVER ( [PARTITION BY <key>[, ...]] [ORDER BY <key> [ASC|DESC] [NULLS FIRST|LAST][, ...]] [<frame>] )`，**至少包含 `PARTITION BY` 或 `ORDER BY` 之一**（空 `OVER ()` 禁止）；
  - `PARTITION BY` 至多 4 个键；`ORDER BY` 至多 4 个键；每个键为可见非隐藏列引用或经白名单校验的纯标量表达式；
  - `NULLS FIRST` / `NULLS LAST` 仅在 §3.2.5 矩阵标注"支持（已实证）"的方言上允许，否则返回 `window_expr_function_unsupported_on_dialect`；
  - 可选窗口帧仅接受 `ROWS|RANGE BETWEEN <bound> AND <bound>` 形式（不接受单边界简写，减少方言差异）：
    - `ROWS` 边界：`UNBOUNDED PRECEDING`、`CURRENT ROW`、`UNBOUNDED FOLLOWING`、`<非负整数> PRECEDING`、`<非负整数> FOLLOWING`（整数 ≤ 1000000，且须在 §3.2.5 实证项内）；
    - `RANGE` 边界：**仅** `UNBOUNDED PRECEDING`、`CURRENT ROW`、`UNBOUNDED FOLLOWING`（本 Spec 全引擎禁止 `RANGE` 数值偏移）；
    - 帧边界语法合法性由解析器按小矩阵校验（起点不得为 `UNBOUNDED FOLLOWING`，终点不得为 `UNBOUNDED PRECEDING`，`CURRENT ROW` 到 `n PRECEDING` 非法等）。
- **通过后行为**：含窗口的 `expr` 经 AST 规范重写后按既有 `measures[].expr` 通路出站；Proxy 不做任何本地窗口计算或后处理。

#### 3.2.4 硬性禁止项（任一命中即拒绝）

- 窗口内嵌窗口（`ROW_NUMBER() OVER (... ROW_NUMBER() OVER (...))`）、窗口内嵌子查询/CTE、窗口函数出现在聚合参数内（如 `SUM(ROW_NUMBER() OVER ())`）、聚合包裹窗口表达式（如 `SUM(SUM(x) OVER ())`）；
- `FILTER (WHERE ...)`、`WITHIN GROUP (...)`、`IGNORE NULLS`、`RESPECT NULLS`、`EXCLUDE ...`、`GROUPS` 帧、命名窗口（`WINDOW w AS ...` 与 `OVER w`）、空 `OVER ()`、多个 `OVER` 拼在同一 `expr`；
- 窗口聚合内 `DISTINCT`、窗口 `ORDER BY` 中引用隐藏列/未知列/未授权源/另一受保护源；
- 子查询、`WITH` CTE、`SELECT` 关键字、分号、注释、`::` 转换、未白名单函数、越权字面量（见 `REQ-0137` §3.0）、`NULLS FIRST/LAST` 或帧能力未证明时越权使用；
- 在 `filters`、`having`、`dimensions` 中构造窗口调用（非 `measures[].expr` 位置一律拒绝）；
- （v0.4 移除，闭合 R2-02）原「与 `having` 同请求混用」条目不再在本处判定：同请求同时含 `having` 与窗口调用时由第 3.5 步先行返回 `having_unsafe_on_scoped`（不依赖窗口开关状态），窗口分支该条件不可达；SC-04 已移除该条并并入 SC-02。

#### 3.2.5 五方言能力矩阵（Normative；未证明项一律拒绝）

> 命名：**RDS-MySQL**（MySQL 8.0+）／**RDS-PG**（PostgreSQL）／**Hive**／**Doris**／**StarRocks**。本表在执行前以 Phase 0E / Phase 0F 实证结论回填；标注"未证明"的项在 Phase 0 实证完成前保持 `window_expr_function_unsupported_on_dialect`（`HAVING` 侧为 `having_unsafe_on_scoped`）。
> 部署形态适用边界（对齐 `REQ-0137` §3.4.0，2026-12-18 MJ 环境基线）：**形态 A（`Doris-catalog`，MJ 基线 `selectdb-doris-2.0.14-acfc2d45ad`）** 按 Doris 2.0.14 列编译与验收（Hive 列不适用）；**形态 B（`HS2 直连`，`webui/server/hive/`）** 按 HiveQL 列编译与验收（Doris 列不适用）。
> 机器可校验单一事实源（v0.4，Q4 裁决）：本表须与 `REQ-0137` §3.4.1 合并落为同一矩阵 fixture（建议 `webui/server/proxy/__fixtures__/dialect-matrix.json`），单测由 fixture 驱动「支持 → 放行 / 未证明 → 方言不支持码」双向断言；Phase 0F 按 引擎 × 能力 逐格回填并记 SQL 文本；未回填格一律保持未证明，禁止实现侧默认 `true`；`NULLS FIRST/LAST`、`NTILE`、`FIRST_VALUE`/`LAST_VALUE`、`ROWS` 数值偏移帧在三引擎未回填前均按未证明处理。

| 能力 | RDS-MySQL | RDS-PG | Hive | Doris | StarRocks | 规范默认 |
|---|---|---|---|---|---|---|
| `HAVING` 子句（外层 `WHERE <FinalRows>` 保留） | Phase 0E 实证 | Phase 0E 实证 | Phase 0E 实证 | Phase 0E 实证 | Phase 0E 实证 | 未证明即 `row_policy_query_shape_forbidden` |
| `HAVING` 引用 SELECT 列别名 | 支持 | **不支持**（须重复表达式） | 未证明 | 未证明 | 未证明 | **Proxy 永不发送别名，统一编译为权威表达式**（五方言等价） |
| 窗口函数整体可用性 | 8.0+ 支持；**< 8.0 不支持** | 支持 | 支持（版本以 Phase 0F 为准） | 支持 | 支持 | 版本不满足即方言不支持码 |
| `ROW_NUMBER`/`RANK`/`DENSE_RANK`/`SUM`/`COUNT`/`AVG`/`MIN`/`MAX` 开窗 | 支持 | 支持 | Phase 0F 实证 | Phase 0F 实证 | Phase 0F 实证 | 未证明即拒绝 |
| `LAG`/`LEAD` | 支持 | 支持 | Phase 0F 实证 | Phase 0F 实证 | Phase 0F 实证 | 未证明即拒绝 |
| `FIRST_VALUE`/`LAST_VALUE` | 支持 | 支持 | Phase 0F 实证（旧版本可能缺失） | Phase 0F 实证 | Phase 0F 实证 | 未证明即拒绝 |
| `NTILE(n)` | 支持 | 支持 | Phase 0F 实证 | Phase 0F 实证 | Phase 0F 实证 | 未证明即拒绝 |
| 窗口 `ORDER BY ... NULLS FIRST/LAST` | **不支持（语法错误）** | 支持 | Phase 0F 实证 | Phase 0F 实证 | Phase 0F 实证 | RDS-MySQL 永拒绝；其余未证明即拒绝 |
| `ROWS` 数值偏移帧 | 支持 | 支持 | Phase 0F 实证 | Phase 0F 实证 | Phase 0F 实证 | 未证明即拒绝 |
| `RANGE` 数值偏移帧 | 禁止 | 禁止 | 禁止 | 禁止 | 禁止 | **全引擎拒绝**（仅 `UNBOUNDED`/`CURRENT ROW`） |
| `GROUPS` 帧 / `EXCLUDE` | 禁止 | 禁止 | 禁止 | 禁止 | 禁止 | **全引擎拒绝**（白名单外） |
| `COUNT(DISTINCT x) OVER` | 禁止 | 禁止（引擎不支持） | 禁止 | 禁止 | 禁止 | **全引擎拒绝** |
| `NULLS` / `value` 类型严格性 | 宽松 | **严格**（布尔/数值不可混比） | 宽松 | 宽松 | 宽松 | `having` `value` 仅有限数值，跨引擎一致 |
| 表达式内函数/`CAST` 等 | 依 `REQ-0137` §3.4.1 | `REQ-0137` §3.4.1（`IF`/`IFNULL`/`NVL`/`NDV`/`DATE_FORMAT`/`CAST AS DOUBLE` 等不支持） | `REQ-0137` §3.4.1 | `REQ-0137` §3.4.1 | `REQ-0137` §3.4.1 | 按矩阵，不支持即对应方言不支持码 |

#### 3.2.6 拒绝码与判定位置

- **开关/门禁关闭**：`LUCY_RLS_CONTROLLED_WINDOW_ENABLED` 非 `true` **或** `LUCY_RLS_PHASE0_F_PROVEN` 非 `true` 时，含窗口调用的 `measures[].expr` 按"白名单外语法"处理 → `invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped`（与 `v0.44.0` 逐字节一致）。
- **开关/门禁开启后的窗口分支**：在 `REQ-0137` §3.5.3 冻结表第 9 行位置先于普通 `expr` 形态判定求值：
  1. 形态/白名单违规（§3.2.3、§3.2.4，含多源、空 `OVER ()`、命名窗口、`FILTER`、`IGNORE NULLS`、隐藏列/未知列、超数量）→ `invalid_arguments:lucy_query:window_expr_unsafe_on_scoped`；
  2. 方言/引擎版本/函数/帧能力不支持（§3.2.5 未证明或明确不支持）→ `invalid_arguments:lucy_query:window_expr_function_unsupported_on_dialect`；
  3. 通过后继续走 `REQ-0137` 第 10 行方言矩阵校验（`expr` 内其余函数/`CAST`）。
- 两类窗口拒绝码在 `lucy_explain_query` 与 `lucy_query` 完全一致；隐藏列与未知列在窗口中同属 `window_expr_unsafe_on_scoped` 且同文案。

---

### 3.3 Part C：子查询与 100.0% 无差别的远期架构契约（仅评估，不进 `v0.44.x` Proxy 放开）

#### 3.3.1 Proxy 层永久红线

在强制谓词依赖外层 `WHERE` 注入的架构下，Proxy 层**永远不得**对受保护源放开任意子查询（标量子查询、`IN (SELECT ...)`、`EXISTS`、`WITH` CTE）；`REQ-0137` 与本 Spec 的任何白名单分支、任何 Kill-Switch、任何服务端配置均不得改变此红线。

#### 3.3.2 派生表最小安全契约（Normative，仅当未来独立立项实施）

若未来业务强依赖受保护源上的任意子查询或跨多受保护表任意复杂查询，唯一被认可的安全架构是把强制点从 Proxy `filters[]` 下沉至 **KTX 物理表解析层 / 统一 SQL 执行层**，将每张受保护物理表 `T` 的每个引用替换为派生表。最小契约须同时满足：

1. **显式列清单**：派生表投影必须为权威**可见非隐藏列**的显式清单（`SELECT <authoritative_visible_cols> FROM <physical_table> WHERE <FinalRows>`），不得使用 `SELECT *` 后依赖上层过滤隐藏列；隐藏列在派生表边界即被剥离（列级可见性由投影固化，而非依赖上层 `SELECT` 列表）。
2. **谓词编译同源**：`<FinalRows>` 必须由与 Proxy 相同的策略 AST 经 `REQ-0137` §3.0 `sqlLiteralForDialect` 序列化生成；谓词为空/策略不可判定时整条查询 fail-closed 拒绝（不得生成无 `WHERE` 的派生表）。
3. **全引用替换**：`FROM`、`JOIN`、子查询、`EXISTS`/`IN` 内、CTE 内、以及同一物理表多次出现的位置，全部替换为带同一 `FinalRows` 的派生表；任何遗漏路径视为越权（须有静态覆盖测试）。
4. **别名隔离与作用域**：替换使用确定性别名（不得与用户别名冲突，用户侧只能引用别名列），覆盖用户对原始物理表别名、未限定列名的解析；禁止用户引用被替换后的策略谓词表达式本身。
5. **强制谓词不可上车**：`FinalRows` 必须位于派生表内层的 `WHERE`（对所有外层形态均生效），不得仅靠外层 `WHERE`（子查询可绕过）或仅靠 `HAVING`/窗口。
6. **参数化与转义**：所有字面量仍经 `sqlLiteralForDialect`；禁止把策略字面值内联进可被用户控制的字符串上下文。
7. **列名/来源校验一致**：对未授权源、隐藏列、未知列的错误响应须与 Proxy 路径保持同码同文案（不可因下沉而成为存在性探针）。
8. **性能与裁剪**：派生表内层 `WHERE <FinalRows>` 必须保留分区/分桶裁剪能力（`FinalRows` 直接落在物理表扫描层，禁止包成不可下推的表达式）。
9. **等价性验证前置**：启用前必须通过差分验证——同一请求在"新派生表架构"与"Proxy 强制谓词注入架构"下的返回行集、聚合值、隐藏列不可见性 100% 一致（含 `REQ-0137` SC-01–SC-16 与 `UAT-SUITE-ROW-POLICY` 全量回放）。
10. **不得在 Proxy 实现**：禁止在 Proxy 用字符串模板拼接派生表重写 SQL（解析器差异 + 无法覆盖全部引用位置）；必须由执行层在结构化查询计划/AST 上完成。
11. **独立立项边界**：涉及 KTX 源码改造或独立 SQL 执行层架构演进，须作为独立架构项目（如 `v0.45+`）单独评审立项与安全签字，不在 `v0.44.x` 强行耦合；本 Spec 不授权任何此类改动。

#### 3.3.3 与 100.0% 目标的关系

本 Part 不改变 `REQ-0137` / 本 Spec 的验收范围；它只记录"若未来要 100.0% 放开子查询与跨多表任意查询，最低必须达到的安全契约门槛"，供后续立项评估。

**立项前置（v0.4，Q6 裁决）**：① `REQ-0137` 与 `REQ-0285` 全量回归基线冻结；② KTX 侧是否接受执行层/物理表解析改造的可行性评估。未满足前保持仅文档契约，不授权任何 KTX 改动。

---

### 3.4 Kill-Switch 与 Phase 0 证明标志（默认 `false`）

| 变量 | 默认 | 语义 | 关闭/未证明时行为（必须与 `REQ-0137` 启用前逐字节一致） |
|---|---|---|---|
| `LUCY_RLS_CONTROLLED_HAVING_ENABLED` | `false` | Part A 能力开关 | `having` 键 → `row_policy_query_shape_forbidden`（`v0.44.0` 等价）；Schema 不发布 `having` |
| `LUCY_RLS_PHASE0_E_PROVEN` | `false` | Phase 0E 部署期实证标志 | 与能力开关取 AND；未证明即使开关为 `true` 仍返回 `row_policy_query_shape_forbidden` |
| `LUCY_RLS_CONTROLLED_WINDOW_ENABLED` | `false` | Part B 能力开关 | 含 `OVER` 的 `measures[].expr` → `measures_expr_unsafe_on_scoped`（`v0.44.0` 等价） |
| `LUCY_RLS_PHASE0_F_PROVEN` | `false` | Phase 0F 部署期实证标志 | 与能力开关取 AND；未证明即使开关为 `true` 仍返回 `measures_expr_unsafe_on_scoped` |

- **读取语义**：与 `REQ-0137` §3.5.4 一致——能力开关在每个请求的 Proxy 判定中以当前环境变量求值（函数接受 env 注入便于单测）；**Schema 发布仅进程启动时求值**，故打开 `having` 能力需重启进程后工具发现面才出现 `having`（而关闭 `having` 能力后，即使 Schema 仍列出 `having`，运行时也会返回 `row_policy_query_shape_forbidden`，安全语义即时生效）。"一键回退"指关闭能力开关后行为等价 `v0.44.0` 基线（`REQ-0137` 落地后状态），不承诺不重启热生效。
- **组合逻辑**：`有效能力 = 能力开关 && 对应 Phase 0 证明标志`；Phase 0 证明标志为部署期固定环境变量/常量，**不得默认 `true`**，不得由请求参数、Header 或上游响应影响；Part A 与 Part B 互相独立（各自开关与各自证明标志），但同一请求互斥（§3.1.3；由第 3.5 步先行返回 `having_unsafe_on_scoped`）。
- **默认值与发布**：发版默认值写入部署配置与发布说明，未获安全 Owner 评审签字与 S3 开发授权前四变量均不得默认 `true`；CI 增加"默认值检查"断言。
- **命名（v0.4 冻结，Q1 裁决）**：证明标志统一为 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`，字母与 `REQ-0137` §3.4 的 Phase 0 编号一一对应：本条 Part A / Part B 分别使用 `LUCY_RLS_PHASE0_E_PROVEN`（Phase 0E，原 Gate A）与 `LUCY_RLS_PHASE0_F_PROVEN`（Phase 0F，原 Gate B）；v0.3 曾用名 `LUCY_RLS_PHASE0_GATE_A_PROVEN` / `LUCY_RLS_PHASE0_GATE_B_PROVEN` 作废，不得实现；完整规则见 `REQ-0137` §3.5.4。

### 3.5 统一错误信封与审计标签

- **`InquiryFeedback` 登记**（`webui/server/proxy/inquiry-feedback.ts`，对齐 `REQ-0284` 统一错误信封与 `ADJ-004`）：本 Spec 新增 3 个拒绝码必须逐行登记，未登记不得上线：`invalid_arguments:lucy_query:having_unsafe_on_scoped`、`invalid_arguments:lucy_query:window_expr_unsafe_on_scoped`、`invalid_arguments:lucy_query:window_expr_function_unsupported_on_dialect`。三者均为 `failureDimension = input` / `feedback.category = invalid_arguments` / `feedback.userAction =` 修正入参形态（不得输出 `retry_same_request`，不得输出同源替换提示；恢复建议中的工具名须按 `ADJ-004` 依会话 Profile 派生——`canonical` 为 `data_query_run`／`data_query_explain`，`legacy` 为 `lucy_query`／`lucy_explain_query`，而内部审计拒绝码 `invalid_arguments:lucy_query:*` 保持稳定）；公开 `data.reason` 统一折为 `invalid_arguments`。
- **`shape_mode` 追加枚举**（须与 `REQ-0137` §3.5.5 同步扩展，同一 commit 落盘，不得跨 Spec 漂移）：放行类 `having_structured`、`window_expr`；拒绝类 `deny:having`、`deny:window_unsafe`、`deny:window_dialect`。（v0.4，N-04：`REQ-0137` §3.5.5 的既有枚举**不改名**，本条只追加上述枚举值。）
- **脱敏**：审计与 `lucy_explain_query` 不记录 `having` 明文、`measures[].expr` 原文、策略字面值或隐藏列名；仅记录 `shape_mode`、拒绝码与脱敏摘要；隐藏列与未知列在审计摘要中同样不可区分。
- **`lucy_explain_query` 返回体（v0.4，Q8 裁决）**：不新增 `havingSummary` 等对外字段；沿用既有 `forcedPredicateAst` / `executionPath.{wouldDeny, denyReason}` 结构，仅追加机器字段 `shape_mode`；`HAVING`/窗口诊断以脱敏摘要（度量计数、AST 节点计数、方言标签）进审计与既有结构邻近字段，不扩大 `REQ-0284` 公开信封契约面。

### 3.6 拒绝码优先级整合表（相对 `REQ-0137` §3.5.3 冻结表）

按 `REQ-0137` §3.5.3 既有顺序求值，并在其中插入/扩展以下位置（首个命中即返回）：

| 位置（相对 `REQ-0137` 冻结表） | 触发条件 | 拒绝码 |
|---|---|---|
| 第 2 行内（`having` 分支） | 请求含 `having` 且（`LUCY_RLS_CONTROLLED_HAVING_ENABLED` 非 `true` 或 `LUCY_RLS_PHASE0_E_PROVEN` 非 `true`） | `row_policy_query_shape_forbidden` |
| 第 3 步（多源判定）之后、第 4 步（`filters`）之前（新增第 3.5 步） | `having` 内容校验任一失败（形态/键/超量/隐藏列/未知列/未知 measure/方言不支持函数/多源/与窗口混用） | `invalid_arguments:lucy_query:having_unsafe_on_scoped` |
| 第 9 行内（窗口分支，开关/门禁关闭） | 含 `OVER` 的 `measures[].expr` 且（窗口开关非 `true` 或 Phase 0F 未证明） | `invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped` |
| 第 9 行内（窗口分支，开关/门禁开启） | 窗口形态/白名单违规（§3.2.3/§3.2.4，含多源、空 `OVER ()`、隐藏列/未知列、超数量） | `invalid_arguments:lucy_query:window_expr_unsafe_on_scoped` |
| 第 10 行内（窗口分支） | 窗口方言/引擎版本/函数/帧能力不支持（§3.2.5） | `invalid_arguments:lucy_query:window_expr_function_unsupported_on_dialect` |

> 说明：`filters` 相关拒绝（第 4–7 行）仍早于 `measures[].expr` 相关拒绝（第 8–10 行）；`having` 内容校验是唯一插入在 `filters` 之前的校验（第 3.5 步），因为 `having` 的 `measure` 解析依赖源枚举与权威可见列（第 2 步），且其拉起的新表面需在任何过滤/表达式求值前确定是否合法。同一请求同时含 `having` 与窗口调用时，由第 3.5 步先行返回 `having_unsafe_on_scoped`（早于第 9 行窗口分支）；窗口分支不重复判定该条件（v0.4，R2-02）。

## 4. 核心流程（伪代码）

```ts
function validateAdvancedScopedShapes(args, ctx: ScopedQueryAuthContext): DenyReason | undefined {
  // 0. 求值开关与 Phase 0 证明标志（仅读本地 env / 部署期常量；不受请求影响）
  const havingEffective = ctx.flags.controlledHavingEnabled && ctx.phase0EProven; // LUCY_RLS_PHASE0_E_PROVEN
  const windowEffective = ctx.flags.controlledWindowEnabled && ctx.phase0FProven; // LUCY_RLS_PHASE0_F_PROVEN

  // 1. REQ-0137 第 2 行扩展：having 键在双条件不成立时维持永久拒绝
  if (hasOwn(args, "having") && args.having !== undefined && !havingEffective) {
    return "row_policy_query_shape_forbidden"; // v0.44.0 逐字节等价
  }

  // 2. 旧白名单不覆盖的位置：子查询永久红线（Proxy 层恒拒绝）
  if (containsSubqueryOrCte(args)) {
    return "row_policy_query_shape_forbidden";
  }

  // 3. 此处由 REQ-0137 第 2 步完成源枚举 + 权威可见列解析（第 2 步）、第 3 步多源判定（第 3 步）

  // 3.5 REQ-0285 新增：受控 HAVING 内容校验（位于多源判定之后、filters 之前）
  if (havingEffective && hasOwn(args, "having") && args.having !== undefined) {
    const havingDeny = validateControlledHaving(args.having, {
      maxItems: 8,
      maxExprLength: 512,
      maxCompiledTotalLength: 4096,
      dialect: ctx.dialect,
      protectedSources: ctx.protectedSources,      // 仅允许 length === 1 且 args.joins 为空
      hasJoins: hasNonEmptyJoins(args),
      hasWindowCallInMeasures: anyMeasureExprHasWindowCall(args.measures),
      visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
      declaredVisibleMeasures: ctx.declaredVisibleMeasuresAuthoritative,
      queryMeasureAliases: collectQueryMeasureAliases(args.measures),
    });
    if (havingDeny) return "invalid_arguments:lucy_query:having_unsafe_on_scoped";
  }

  // 4. REQ-0137 第 4–7 步：filters 归一化与序列化编译（本 Spec 不改）

  // 5. 受控 measures[].expr：单次完整 AST 解析（窗口为一等节点，禁止关键字探针分流）
  for (const measure of asArray(args.measures)) {
    if (!isObjectWithSingleExpr(measure)) continue;
    if (!ctx.flags.controlledExprEnabled) return "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped";
    const parsed = parseScopedMeasureExprAst(measure.expr, {
      dialect: ctx.dialect, maxLength: 512, maxDepth: 8, maxTokens: 128, maxParenDepth: 16,
      visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
      declaredVisibleMeasures: ctx.declaredVisibleMeasuresAuthoritative,
    });
    if (parsed.kind === "parse_error") return "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped";

    if (parsed.hasWindowNode) {
      // 5a. 窗口分支：先判开关/门禁（关闭时与 v0.44.0 逐字节等价）
      if (!windowEffective) return "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped";
      // 5b. 形态/白名单校验（单受保护源、零 JOIN、OVER 非空、禁止项、可见列、数量；同请求 having 混用不在此判定）
      const shapeDeny = validateScopedWindowAst(parsed.ast, {
        protectedSourceCount: ctx.protectedSources.length,
        hasJoins: hasNonEmptyJoins(args),
        // v0.4：不再传 hasHaving —— 同请求 having + 窗口已由第 3.5 步先行返回 having_unsafe_on_scoped（不可达分支已删除）
        maxWindowCallsPerRequest: 4,
        maxOverCallsPerExpr: 1,
        maxPartitionKeys: 4, maxOrderKeys: 4,
        visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
      });
      if (shapeDeny) return "invalid_arguments:lucy_query:window_expr_unsafe_on_scoped";
      // 5c. 方言/版本/函数/帧能力（§3.2.5 矩阵；未证明即拒绝）
      if (!isWindowAstSupportedOnDialect(parsed.ast, ctx.dialect, ctx.dialectVersion, ctx.phase0FProvenCapabilities)) {
        return "invalid_arguments:lucy_query:window_expr_function_unsupported_on_dialect";
      }
      // 5d. 其余 expr 部分按 REQ-0137 §3.1.1/§3.1.2 校验 + 出站 AST 规范重写
    } else {
      const exprDeny = validateScopedMeasureAstWithoutWindow(parsed.ast, ctx); // REQ-0137 §3.1.1/§3.1.2/§3.0
      if (exprDeny) return exprDeny; // measures_expr_unsafe_on_scoped / measures_expr_function_unsupported_on_dialect
    }
    measure.expr = serializeScopedExprAstCanonically(parsed.ast, ctx.dialect); // INV-09：AST 重写，禁原文透传
  }

  return undefined;
}
```

> 预热：`having` 出站同样只允许结构化规范形态或由 Proxy 本地 AST 编译生成的字符串（以 Phase 0E 裁决为准，见 §3.1.1 第 2 条）；Proxy 在 `applyLucyQueryForcedFilters` 中**不得**把强制谓词或 `having` 折叠进彼此，也不得追加内存后过滤。

## 5. 对既有合同与文档的显式修订清单

本 Spec 进入 S2 终稿确权（或后续建 Plan）时，须同步完成以下锚点更新（不得弱化既有防泄露断言）：

| 文档/源码 | 修订点 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` | `semanticQueryInputProperties` 按 §3.1.2 条件发布 `having` Schema；`invalidFilterFieldReason`/`invalidLucyQueryShapeReason` 与 `FORBIDDEN_QUERY_SHAPE_KEYS` 条件判定；`lucy_explain_query` 复用同一链路并输出 `shape_mode` |
| `webui/server/proxy/row-policy.ts` | `FORBIDDEN_QUERY_SHAPE_KEYS` 中 `having` 条件解除；`validateProtectedLucyQueryArgs` 接入 `validateAdvancedScopedShapes`（第 3.5 步位置）；确认 `applyLucyQueryForcedFilters` 不折叠谓词、无内存后过滤 |
| `webui/server/proxy/scoped-expr-guard.ts` | 窗口 AST 一等节点分支（单次完整解析）、白名单与禁止项、AST 规范重写序列化；关闭时与 `REQ-0137` 既有拒绝路径逐字节一致 |
| `webui/server/proxy/scoped-sql-literal.ts` | 复用 `REQ-0137` §3.0 序列化器编码 `having` 数值与窗口帧偏移（不新增第二套转义逻辑） |
| `webui/server/proxy/inquiry-feedback.ts` | 登记本 Spec 3 个新拒绝码的 `failureDimension`/`category`/`userAction`；隐藏列与未知列文案一致 |
| `webui/server/hive/row-policy.ts`、`ast-check.ts`、`compile-bridge.ts`、`proxy-hook.ts` | Hive 分流出口同步：`normalizeHiveQueryArgs` 条件允许 `having`、窗口 AST 放行与校验、拒绝码与 Proxy 同码同文案、强制谓词仍在 `WHERE`；`ast-check.ts` 对窗口节点的 AST 判定与 `scoped-expr-guard.ts` 保持同一白名单 |
| `webui/docs/99-access-control-p1-row-policy-spec.md` §5/§6 | 增加"高阶形态（`HAVING`/窗口）条件放开"条款与三个新拒绝码，明确子查询永久红线未变 |
| `docs/access-control/adr-upstream-forced-predicate.md` §4.1/§5.1 | 记录 `having` 与窗口在 Phase 0 证明标志 + 开关双条件成立时的受控边界；强制谓词仍在 `WHERE`、`HAVING`/窗口不改变行集；派生表契约 §3.3.2 纳入远期备忘 |
| `docs/access-control/evidence-ktx-forced-filters.md` | 追加"受控 `HAVING` 与窗口函数实证"章节（Phase 0E/Phase 0F 的 SQL 文本、KTX 版本哈希、五方言结果） |
| `docs/specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md` §4.3/SC-05 | 拒绝码冻结表与 `InquiryFeedback` 文案新增本 Spec 三码（保留旧码在开关关闭时逐字节一致） |
| `docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md` §3.5.5 | 同步扩展 `shape_mode` 枚举（`having_structured`、`window_expr`、`deny:having`、`deny:window_unsafe`、`deny:window_dialect`；既有枚举不改名，仅追加） |
| `docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md` 闭口层级 / §2 INV-04 / §3.3.4 / §3.5.3 第 2 行 / §4 / SC-11 | **v0.4 已完成（R2-03 方案 A）**：`REQ-0137` 六处已为 `having` 加统一例外括注（本条双条件成立时由本条 §3.1 接管），`having` 已改写为 `FORBIDDEN_QUERY_SHAPE_KEYS` 的条件键；终稿确权时双向复核命名（`LUCY_RLS_PHASE0_E_PROVEN` / `_F_PROVEN`、`having_unsafe_on_scoped`） |
| `docs/qa/uat/suites/...` 与 `docs/releases/v0.44.x-scope.md` | 新增 `UAT-SUITE-RLS-HAVING-WINDOW-PARITY` 套件与 SC-01–SC-12 用例；需求池条目版本号同步 v1.0（已完成与 `REQ-0137 S2｜v1.1` 双向复核） |

## 6. 验收场景与越权对抗矩阵（设计期，本次不执行）

| 场景 | 分类 | 验证要点 |
|---|---|---|
| **SC-01** | 正向·受控 `HAVING` | 受行权限用户以结构化 `having` 筛选 `total_sales > 100000`（`measure` 形态）与白名单比率（`expr` 形态）成功，结果仅包含授权行集内满足聚合阈值的分组，与人工复算 100% 一致；`lucy_explain_query` 返回一致判定与 `shape_mode = having_structured` |
| **SC-02** | 对抗·`HAVING` 越权 | `having` 传入自由字符串、对象、未知键（`sql`/`where`/`field`）、超 8 条、引用隐藏列/未知列/未声明度量、`op` 不在白名单、`value` 为字符串/布尔/null、含子查询/`OVER`/`FILTER`/`WITHIN GROUP`、多源（Mode A/B）查询、与窗口同请求、超长 `expr`，全部零下游转发拒绝并返回 `having_unsafe_on_scoped`（隐藏列与未知列同码同文案）；Phase 0E 未证明或开关关闭时 `having` 键返回 `row_policy_query_shape_forbidden` |
| **SC-03** | 正向·受控单表窗口函数 | 单受保护表、零 `JOIN` 查询上使用 `ROW_NUMBER() OVER (PARTITION BY region ORDER BY sales DESC)`、`SUM(sales) OVER (ORDER BY dt ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`、`LAG(sales, 1) OVER (ORDER BY dt)`（矩阵支持引擎）成功，排名与累计值严格仅在授权行集内计算，与人工复算一致；`shape_mode = window_expr` |
| **SC-04** | 对抗·窗口越权 | 窗口 `PARTITION BY`/`ORDER BY` 引用隐藏列或未知列（同码同文案）、窗口内嵌窗口、聚合参数内窗口、聚合包裹窗口、`FILTER`/`WITHIN GROUP`/`IGNORE NULLS`/`RESPECT NULLS`/`EXCLUDE`/`GROUPS`、命名窗口与 `OVER w`、空 `OVER ()`、每 `expr` 多 `OVER`、`COUNT(DISTINCT x) OVER`、`RANGE` 数值偏移、`RDS-MySQL` 上 `NULLS FIRST/LAST`、非 `measures[].expr` 位置（`filters`/`having`/`dimensions`）的窗口调用、多源、非矩阵支持引擎版本（如 MySQL 5.7），全部零下游转发拒绝并返回对应 `window_expr_unsafe_on_scoped` / `window_expr_function_unsupported_on_dialect`；窗口开关/门禁关闭时返回 `measures_expr_unsafe_on_scoped`（与 `v0.44.0` 逐字节一致） |
| **SC-05** | 对抗·子查询永久拦截 | 任意位置（`measures[].expr`、`filters`、`having`、`dimensions` 引用、`OVER` 内部）出现 `SELECT`/`FROM`/`EXISTS`/`WITH` 均保持 100% 零转发拒绝（`REQ-0137` 既有码），且任何 Kill-Switch 与服务端配置均不改变该行为 |
| **SC-06** | 五方言与能力矩阵 | 在 **RDS-MySQL、RDS-PG、Hive、Doris、StarRocks** 逐一验证：`HAVING` 出站为权威聚合表达式（不含 SELECT 别名）、`WHERE (<forced>)` 仍在 `GROUP BY` 之前且 `HAVING` 在其后、`RDS-MySQL` 上 `NULLS FIRST/LAST` 返回 `window_expr_function_unsupported_on_dialect`、`RANGE` 数值偏移全引擎拒绝、§3.2.5 未证明项返回方言不支持码而非放行；`RDS-MySQL` 版本低于 8.0 时窗口拒绝 |
| **SC-07** | Kill-Switch 与 Phase 0 证明标志回退 | 四变量默认均为 `false`；关闭能力开关或 Phase 0 证明标志为 `false` 时：`having` → `row_policy_query_shape_forbidden`、含 `OVER` 的 `expr` → `measures_expr_unsafe_on_scoped`（逐用例断言与 `v0.44.0` 基线逐字节一致）；Schema 在双条件不成立时不发布 `having`；开关/门禁任一为 `true` 但另一为 `false` 时仍 fail-closed（AND 语义） |
| **SC-08** | 回归·既有套件不退化 | `REQ-0137` 套件（SC-01–SC-16）、`UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 全量 PASS；KTX 与 Hive 双出口行集断言全绿 |
| **SC-09** | 协同·Hive 出口一致性 | `having` 与窗口在 Hive 分流出口（`hive/row-policy.ts`/`ast-check.ts`/`compile-bridge.ts`）与 KTX 出口返回同码同文案、同一白名单判定、强制谓词仍在 `WHERE`；Hive 出口不得因路径独立而放宽 |
| **SC-10** | 协同·错误信封、拒绝码优先级与审计 | `InquiryFeedback` 新码映射完整（`failureDimension/input`、无 `retry_same_request`、无同源替换提示）；§3.6 优先级表逐行断言（含第 2 行 `having` 分支先于 §3.5 步、第 3.5 步先于 `filters`、窗口分支在第 9/10 行内先于普通 `expr` 判定）；`shape_mode` 枚举与 `REQ-0137` §3.5.5 同步；审计不含 `having`/`expr` 明文与字面值 |
| **SC-11** | 对抗·禁止内存后过滤与 LIMIT 截断负控 | 构造上游 `LIMIT` 截断场景断言 Proxy **不做**任何内存后过滤：`having` 仅在 Phase 0E 证明上游 SQL 执行时放行，否则 `having` 键直接被拒；不存在"代理取回再过滤"的代码路径（静态检查 + 行为负控：截断场景下返回的分组/计数与上游 SQL 语义一致，不出现后过滤导致的偏差或侧信道差异） |
| **SC-12** | 远期·Part C 派生表契约验证设计 | 仅设计期检查：§3.3.2 第 1–11 条均可在未来立项时映射为可测断言（显式可见列清单、谓词同源编译、全引用替换、别名隔离、派生表内层 `WHERE`、字面量序列化、同码同文案、裁剪保留、差分等价验证、禁 Proxy 实现、独立立项）；本轮不执行、不落地 |

## 7. 风险与门禁

- **核心风险**：① 窗口语法在五方言下与 `GROUP BY` 的交互差异、`NULLS FIRST/LAST` 与帧能力的方言差异；② `HAVING` 的 wire 形态若上游仅接受字符串，则依赖本地 AST 编译与 `REQ-0137` §3.0 序列化器的正确性；③ 各引擎 `HAVING` 别名解析差异引发语义漂移；④ Hive 分流出口与 KTX 出口行为漂移；⑤ 窗口/`HAVING` 与 `GROUP BY`/`DISTINCT`/`LIMIT` 组合下的结果正确性（必须证明"不扩大行集"而非推断）；⑥ KTX 版本升级推翻 Phase 0E/Phase 0F 实证。
- **强制合入门禁**：① Phase 0E（Phase 0E）与 Phase 0F（Phase 0F）分别独立实证并通过 CI KTX 版本锁，未通过前对应能力恒 fail-closed；② 单次完整 AST 解析 + AST 规范重写序列化（禁探针分流与原文透传）；③ 禁止内存后过滤（INV-10）；④ 安全 Owner 独立评审签字并留存评审文档；⑤ 四变量默认 `false` 且 CI 检查默认值；⑥ 隔离 Docker 跑通 SC-01–SC-12（0 跨行、0 跨表、0 隐藏列泄露），并全量回归 `REQ-0137` 与既有行权限套件；⑦ 隐藏列与未知列在 `lucy_query`/`lucy_explain_query`/Hive 出口均不可区分。
- **不属于本条门禁**：Part C 派生表仅契约评估，不构成本条合入门禁，也不授权任何 KTX 改动。

## 8. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；子面方向不同时逐子面给依据并按最差口径注明整体判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定（含最差口径） | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 受限身份在 `lucy_query` 上 `HAVING`、窗口函数仍被一刀切拦截（`row_policy_query_shape_forbidden` / `measures_expr_unsafe_on_scoped`）。 | 在 Phase 0E/B 实证 + 开关开启 + 安全签字后，结构化 `HAVING` 与单表受控窗口函数可用（条件可用；默认关闭）；违规形态仍被明确拒绝并给出可操作反馈。 | `P1·问数面 ↑（条件）` | SC-01、SC-03、SC-10 | — |
| P2 治理方 | 高阶形态被拦，安全边界清晰；治理方需在"安全 vs 可用"间平衡。 | 新增 `HAVING` 与窗口两类受控形态，安全敞口相对 `REQ-0137` 进一步上升；配套加严：Phase 0E / Phase 0F 双门禁 + 开关 AND Phase 0 证明标志 + AST 规范重写 + 禁止内存后过滤 + 三份新码登记 + 隐藏列/未知列不可区分 + 五方言矩阵未证明即拒绝。 | `P2·权限授权面 ＝（带风险，新增两类形态敞口；不得判 ↑）/ P2·治理合规面 ＝` | SC-02、SC-04、SC-05、SC-06、SC-07、SC-09、SC-10、SC-11 | 补偿路径：Phase 0E/Phase 0F 实证 + CI KTX 版本锁 + 四变量默认 `false` 可回退 `v0.44.0` 基线 + 安全 Owner 独立评审签字 + SC-02/04/05/07/11 对抗矩阵全绿方得启用（验收编号即上行 SC） |
| P3 运维方 | 部署/升级/备份恢复路径不受影响；无相关拒绝码噪声。 | 新增 4 个环境变量（2 开关 + 2 Phase 0 证明标志）需默认关闭并写入发布说明；Schema 发布仅进程启动时求值（打开需重启）；关闭能力开关安全语义即时生效；审计新增 `shape_mode` 枚举便于观测；CI 增加 KTX 版本锁与默认值检查。 | `P3·运行观察面 ↑ / P3·交付运维面 ＝（整体最差 ＝）` | SC-06、SC-07、SC-10、SC-09；§3.4、§3.5 | — |
| P4 管理层 | 行权限用户高阶分析口径能力受限，业务信任受影响。 | `HAVING` 与受控窗口按条件放开后分析口径可达性改善；未触碰管理台概览与对外报告展示路径；Part C 不改变对外承诺。 | `P4·口径质量面 ↑（间接）/ P4·业务结果面 ＝（整体最差 ＝）` | 间接依据 SC-01、SC-03、SC-06 | — |

## 9. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（不新增产品概念、WebUI 导航菜单项或对外术语）

- 复用既有术语与错误码：`row_policy_query_shape_forbidden`、`raw_query_forbidden`、`row_policy_forced_filters_empty`、`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`、`invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped`、`invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect`、`invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped`、`invalid_arguments:lucy_query:filters_string_unsafe_on_scoped`、`invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped`、`field_exposure_unavailable`；
- 本 Spec 新增拒绝码（须在 `inquiry-feedback.ts` 与 `REQ-0284` 统一信封登记，见 §3.5、§3.6）：`invalid_arguments:lucy_query:having_unsafe_on_scoped`、`invalid_arguments:lucy_query:window_expr_unsafe_on_scoped`、`invalid_arguments:lucy_query:window_expr_function_unsupported_on_dialect`；
- 环境变量命名沿用既有前缀族：`LUCY_RLS_CONTROLLED_*_ENABLED`（与 `LUCY_RLS_CONTROLLED_HAVING_ENABLED` / `LUCY_RLS_CONTROLLED_WINDOW_ENABLED` 同族）与 `LUCY_RLS_PHASE0_*`（部署期实证标志）；不引入新品牌术语；
- 审计形态标签 `shape_mode` 枚举值属机器字段（§3.5），不作为产品对外术语展示；
- 引擎命名统一使用 `RDS-MySQL`、`RDS-PG`、`Hive`、`Doris`、`StarRocks` 五方言口径（与 `REQ-0137` §3.4.1 一致）。

## 10. 待审阅项

| 编号 | 待审阅事项 | 当前草案口径 |
|---|---|---|
| Q1 | Phase 0 证明标志命名（v0.4 已裁决·关闭） | 统一为 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`：本条用 `LUCY_RLS_PHASE0_E_PROVEN`（Phase 0E，原 Gate A）与 `LUCY_RLS_PHASE0_F_PROVEN`（Phase 0F，原 Gate B）；`_GATE_A_` / `_GATE_B_` 作废，不得实现（规则见 `REQ-0137` §3.5.4） |
| Q2 | KTX 是否原生支持结构化 `having` 入参（还是仅字符串字段）（v0.4 已裁决·带条件放行） | 结构化优先；仅字符串时须同时满足 §3.1.1 第 2 条三项证据（KTX 把字符串作为不透明 SQL 片段插入 `HAVING` 不二次解析/拆分/重排/改写 `WHERE`；五方言 `WHERE ... GROUP BY ... HAVING` 顺序实证；客户端字符串永不转发负控）；任一不成立 → Part A 永久 fail-closed，不得内存后过滤 |
| Q3 | 窗口函数是否允许与 `REQ-0137` Mode A 维度关联叠加（v0.4 已裁决·维持禁止） | 首版窗口仅限零 `JOIN`、单受保护源；若未来放开须同时满足：① 维度列不得进 `PARTITION BY`/`ORDER BY`；② SQL 文本断言窗口输入行集 = 授权行集；③ 独立 SC 用例；④ Phase 0F 增项实证 |
| Q4 | `Hive`/`Doris`/`StarRocks` 对 `NULLS FIRST/LAST`、`NTILE`、`FIRST_VALUE`/`LAST_VALUE`、`ROWS` 数值偏移帧的支持性（v0.4 已裁决·未证明即拒绝 + 矩阵单一事实源） | 矩阵保持标"Phase 0F 实证"；矩阵须落为机器可校验 fixture（建议 `webui/server/proxy/__fixtures__/dialect-matrix.json`），单测由 fixture 驱动双向断言；Phase 0F 逐格回填 SQL 文本；未回填格一律未证明，禁止实现侧默认 `true` |
| Q5 | 同一请求同时使用 `HAVING` 与窗口函数是否留到后续版本（v0.4 已裁决·禁止并冻结码） | 禁止，冻结拒绝码 `invalid_arguments:lucy_query:having_unsafe_on_scoped`（第 3.5 步先行返回，早于第 9 行窗口分支）；已删 §3.2.4 混用条目与 §4 `hasHaving` 不可达分支，SC-04 该条并入 SC-02 |
| Q6 | Part C 派生表架构是否单独立项（建议 `v0.45+`）（v0.4 已裁决·仅契约） | 仅文档契约、单独立项 `v0.45+`、不设本条合入门禁；立项前置见 §3.3.3（全量回归基线冻结 + KTX 侧执行层/物理表解析改造可行性评估）；未满足前不授权任何 KTX 改动 |
| Q7 | 是否为 `REQ-0285` 建立独立 Plan（当前未获 Plan 建立授权）（v1.0 已裁决·S2 后仍维持暂不建） | 已升 v1.0 / S2，仍维持暂不建 Plan；触发条件：Phase 0E/0F 预研证据落地（可与 `REQ-0137` Phase 0A–0D 合并实测）且 `v0.44.x` 排期启动时再建 Plan，届时复用 `REQ-0137` Plan 骨架（Non-negotiable boundaries / Context for Developer / Codex Direct Prompt / Phase 0 门禁 / 文件面 / Task / Verification / Reviewer Checklist） |
| Q8 | `HAVING` 与窗口在 `lucy_explain_query` 的返回体字段命名（`shape_mode` 之外是否需 `havingSummary`）（v0.4 已裁决·不新增） | 不新增 `havingSummary` 等对外字段；沿用 `forcedPredicateAst` / `executionPath.{wouldDeny, denyReason}`，仅追加机器字段 `shape_mode`；诊断以脱敏摘要（度量计数 / AST 节点计数 / 方言标签）进审计与邻近字段，不扩大 `REQ-0284` 公开信封契约面 |

## 11. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v1.0 | 2026-12-19 | 委托人正式确权推进至 S2｜v1.0，并与 `REQ-0137`（S2｜v1.1，2026-12-19）基线对齐：① 同步元数据与 §2 继承基线至 `REQ-0137 S2｜v1.1`；② §3.0 补充 `inferSingleSourceQueryArgs` 防正则污染约束（禁止正则 `qualifySqlExpr` 改写 `having.expr` / `measures[].expr`）及 `REQ-0137` §3.1.1 v1.1（`CAST` 防污染、`ILIKE`/`TRY_CAST`/`PIVOT`/`ARRAY_AGG`/`STRUCT`/`VARIANT` 禁词、单列 `COUNT(DISTINCT)`）；③ §3.2.5 补充部署形态 A（`Doris-catalog`，MJ 2.0.14）与形态 B（`HS2 直连`）适用边界；④ §3.5 明确 `InquiryFeedback` 恢复工具名按 `ADJ-004` 依会话 Profile 派生；⑤ §5/§10 Q7 更新为 S2｜v1.0（仍暂不建 Plan，未获安全签字与 S3 授权）。 |
| v0.4-draft | 2026-12-18 | 按第二轮对抗性复核（R2-02 / R2-03 与 Q1–Q8 裁决）修订：① R2-02：删除 §3.2.4「与 `having` 同请求混用」条目与 §4 伪代码 `hasHaving` 不可达分支，冻结该情形由第 3.5 步先行返回 `having_unsafe_on_scoped`（不依赖窗口开关状态），§3.2.3/§3.6 同步说明，SC-04 该条并入 SC-02；② Q1：全文 `Gate A` / `Gate B` 改称 `Phase 0E` / `Phase 0F`（原 Gate A/B 括注保留于 §3.1.1/§3.2.1 标题），证明标志改为 `LUCY_RLS_PHASE0_E_PROVEN` / `LUCY_RLS_PHASE0_F_PROVEN`，`_GATE_A_`/`_GATE_B_` 作废，伪代码变量同步为 `phase0EProven`/`phase0FProven`；③ Q2：§3.1.1 第 2 条冻结字符串 wire 的三项证据与否则永久 fail-closed；④ Q3：维持禁止窗口与 Mode A 叠加并列明未来放开的四项前置；⑤ Q4：§3.2.5 增列机器可校验矩阵 fixture 与双向断言要求；⑥ Q6：§3.3.3 补立项前置（回归基线冻结 + KTX 可行性评估）；⑦ Q7/Q8：§10 Q 表全部标注 v0.4 裁决结论，§3.5 补 `lucy_explain_query` 返回体口径（仅追加 `shape_mode`）；⑧ N-03（§1 第 1 条表述）、N-04（既有 `shape_mode` 枚举不改名）修正；⑨ §5 修订清单补 `REQ-0137` 六处 `having` 例外已完成的跨 Spec 行与版本号；§2/元数据/基于材料同步 `REQ-0137` v0.4-draft 与自身 v0.4-draft。 |
| v0.3-draft | 2026-12-18 | 按对抗性评审（P0 阻断项）修订：① 明确 `having` 入参 Schema 条件发布与 `FORBIDDEN_QUERY_SHAPE_KEYS` 条件解除（§3.1.2）；② 删除"Proxy 内存后过滤"备选并新增 INV-10 禁止内存后过滤（§3.1.1 第 4 条、SC-11）；③ 窗口改为单次完整 AST 解析、一等 `OVER` 节点、AST 规范重写序列化（INV-09、§3.2.2）；④ 扩充窗口硬性禁止项（`FILTER`/`WITHIN GROUP`/`IGNORE NULLS`/`RESPECT NULLS`/`EXCLUDE`/`GROUPS`/命名窗口/空 `OVER ()`/聚合套窗/DISTINCT 窗口聚合，§3.2.3、§3.2.4）；⑤ 新增五方言能力矩阵与 `HAVING` 别名编译规范（§3.2.5、§3.1.3）；⑥ 强化 Part C 派生表最小安全契约 11 条（§3.3.2）；⑦ 新增 Kill-Switch 与 Phase 0 证明标志表（§3.4）、错误信封与 `shape_mode` 追加枚举（§3.5）、拒绝码优先级整合表（§3.6）；⑧ 补 §8 受影响画像、§9 Terminology Compliance、§10 待审阅项 Q1–Q8、§11 修订记录；SC 扩至 SC-01–SC-12。 |
| v0.1-draft | 2026-12-18 | 初稿（Part A 受控 `HAVING`、Part B 受控单表窗口函数、Part C 子查询红线与派生表远期契约）。 |
