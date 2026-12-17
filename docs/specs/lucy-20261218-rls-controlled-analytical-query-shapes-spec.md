# RLS 受保护表分析型查询形态受控扩展 Spec（独立安全变更）

| 元数据 | 内容 |
|---|---|
| 文档名称 | RLS 受保护表分析型查询形态受控扩展 Spec（独立安全变更） |
| 文档类型 | Spec（安全边界变更） |
| 版本 | v0.2-draft |
| 本次优化计划版本 | v0.44.0（2026-12-18 委托人明确放弃 `v0.43.1` 临时放开 `expr` 的短期方案，选择在 `v0.44.0` 走独立安全边界长期方案；同日委托人明确目标为“在力所能及范围内接近 100% 能力对齐”，并指定核心引擎为 RDS、Hive、Doris、StarRocks，迭代升级至 v0.2-draft） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0137 需求正文](../backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md)；[Spec 99 行级策略](../../webui/docs/99-access-control-p1-row-policy-spec.md)；[ADR 上游强制谓词契约](../access-control/adr-upstream-forced-predicate.md)；[KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)；[REQ-0273 行策略 SQL 条件 Spec](lucy-20261215-row-policy-sql-conditions-spec.md)；[REQ-0278 行受限源只读元数据主路径 Spec](lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)；[UAT-SUITE-ROW-POLICY](../qa/uat/suites/row-policy-finance-scenario/suite.md) |
| 适用范围 | MCP Proxy 行权限查询形态校验层（`webui/server/proxy/row-policy.ts`、`acl.ts`、`inquiry-feedback.ts`、`mcp-proxy.ts`）、`lucy_query` / `lucy_explain_query`（及 `REQ-0252` 去代号后的规范工具名）、RDS（MySQL/PostgreSQL）／Hive／Doris／StarRocks 四类引擎方言对齐与安全对抗验收体系 |
| 输出位置 | `docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.2-draft。2026-12-18 按委托人“接近 100% 分析能力对齐 + RDS/Hive/Doris/StarRocks 引擎覆盖”目标优化扩容（新增四引擎只读函数白名单、受控字符串 `filters` 归一化转结构化树、双受保护表显式 `INNER JOIN` 双重谓词注入）；终稿未确权；未获安全 Owner 评审签字；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0137](../backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md) |
| 关联合同 | [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md)（待同步修订 §5） · [ADR §5.1](../access-control/adr-upstream-forced-predicate.md)（待同步修订 BY-02/04/12） · [REQ-0278](lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)（受限源只读元数据基线） · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（统一错误信封） · [REQ-030-113](lucy-20261214-query-argument-normalization-spec.md)（单来源参数规范化） |
| 测试台 | 待开发授权后新建专项安全对抗套件 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 并同步升级 `UAT-SUITE-ROW-POLICY`（`UAT-ROW-04/05`）；当前 NOT RUN |

## 闭口层级

- 层级：功能合同
- 本条承诺：在坚持默认 fail-closed 与 0 跨行／0 跨表／0 隐藏列泄露的前提下，围绕 `lucy_query` / `lucy_explain_query` 实际工具面与 RDS（MySQL/PostgreSQL）、Hive、Doris、StarRocks 四类主力引擎，将受行权限保护（`FinalRows ≠ TRUE`）用户的分析能力拉齐至接近无行权限水平（~95%+ 覆盖）：① 经严格白名单 AST 与可见列校验的受控 `measures[].expr`（覆盖基础聚合、近似去重聚合、聚合内受控 `CASE WHEN`/`IF` 条件聚合、安全四则比率及四引擎高频只读日期/字符串/数值/类型转换纯函数）；② 外层强制 `AND` 隔离已证明前提下的受控结构化 `OR/AND` 过滤树，以及受控字符串 `filters` 经 AST 解析归一化为结构化过滤树；③ 语义层显式声明的多表关联（模式 A：单受保护事实表 × 至多 2 张无行限维度表 `LEFT/INNER JOIN`；模式 B：至多 2 张受保护表语义层显式 `INNER JOIN`，双重注入各自 canonical `FinalRows`）。同时提供分能力 Kill-Switch 一键回退与全量越权对抗矩阵。
- 本条出口：Phase 0 上游括号化与四引擎 SQL 编译实证通过 + 安全 Owner 独立评审签字 + SC-01–SC-14（含全量越权对抗矩阵）与 `UAT-SUITE-ROW-POLICY` 回归全绿（本次仅设计期起草，不执行）。
- 不在本条出口：放开任意 raw SQL（`query`/`sql`）、过滤树内 `expr`/`sql` 键、子查询（`subquery`/`subqueries`）、`HAVING`、自定义 `FROM`、窗口函数（`OVER`/`PARTITION BY`）、未在语义层声明的临时 `JOIN`、超过 2 张受保护表的联合查询、修改下游 KTX 源码或依赖数据库原生 RLS。
- 上线关系：本条收口不表示可上线。未获安全 Owner 评审签字与委托人另发开发授权前，禁止修改任何运行代码。

## 1. 背景与问题

`v0.43.0` 已通过 `REQ-0273`（行策略规则侧 SQL 条件）、`REQ-0278`（受限源 `lucy_read_source` / `lucy_freshness` 受控元数据投影）与 `REQ-0282`（已授权物理表名别名解析）打通了行受限用户的**配置与元数据发现主路径**。

核对 `webui/server/proxy/mcp-proxy.ts::semanticQueryInputProperties`，`lucy_query` 本身对无行权限用户的完整分析能力由 `measures`（已声明指标或 `{ expr, name }`）、`dimensions`（含 `granularity`）、`filters`（结构化条件、逻辑树或字符串条件）、`segments`、`orderBy`、`limit` 以及基于语义层声明 `joins` 的隐式多表关联构成。

现行 `webui/server/proxy/row-policy.ts::validateProtectedLucyQueryArgs` 与 `acl.ts` 对受保护源执行一刀切拦截，造成四类高频能力落差：

1. **临时聚合、条件统计与比率受阻（`BY-04`）**：`measures[].expr` 一律返回 `measures_expr_forbidden_on_scoped`，行受限用户无法使用 `COUNT(DISTINCT)`、`CASE WHEN` / `IF` 条件聚合、四则比率以及 RDS/Hive/Doris/StarRocks 常用只读标量函数。
2. **复合过滤树受阻（`BY-02`）**：结构化过滤树中的 `or` / `and` 键一律触发 `row_policy_query_shape_forbidden`。
3. **合法字符串 `filters` 受阻**：无行权限 Agent 常用的简洁字符串筛选（如 `"orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')"`）一律触发 `filters_string_forbidden_on_scoped`。
4. **语义层多表关联受阻（`BY-12`）**：受保护事实表关联无行限公共维度表，或两张受保护表通过语义层已声明 `INNER JOIN` 联合分析，均因 `protectedSources.length > 1` 或 `joins` 键被拒绝。

**安全约束前提**：根据 [KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)，当前内置 `@kaelio/ktx@0.16.0` 会丢弃未知键 `forced_filters`，真实的行权限防线由 **Lucy Proxy 注入的 `filters[]` 前缀 + 受保护源 shape gate** 共同构成；同时 RDS（MySQL 无原生 RLS）、Hive、Doris、StarRocks 四引擎底层行权限机制异构且不可依赖单一数据库原生 RLS。因此，要在不改 KTX、跨四引擎一致的前提下逼近 100% 分析能力，必须在 Proxy 层构建**严格白名单 AST 解析 + 可见列绑定 + 外层强制 `AND` 隔离 + 双重 canonical 谓词注入**四重防线。

## 2. 安全边界与不可变不变量（Security Invariants）

本 Spec 对既有行权限防线做“精确白名单最大化扩展”，以下五条安全不变量在任何配置与引擎下均**不可违背**：

| 编号 | 不变量名称 | 硬性约束 |
|---|---|---|
| **INV-01** | 行集上界不变量 | 任意放行查询返回或参与聚合的每一张受保护源行集，必须严格为各自 `FinalRows`（`EffectiveRowGrant AND AgentConstraints`）的子集，不可被用户 `OR`、括号、字符串 `filters`、`JOIN`、`expr` 或别名放宽。 |
| **INV-02** | 列级可见性不变量 | `measures[].expr`、结构化/字符串过滤条件与语义 `JOIN` 键中引用的每一个列，必须先通过当前身份对该源的**可见非隐藏列集合**校验；禁止引用任何 `hidden` 列或未授权列，且错误响应不得泄露隐藏列是否存在。 |
| **INV-03** | 严格 Fail-Closed | 任何语法解析失败、未在白名单内的函数/关键字/操作符、超深度/超长度表达式、未证明外层 `AND` 隔离的过滤树、或未在语义层声明的 `JOIN`，均在 Proxy 层零下游转发直接拒绝。 |
| **INV-04** | 强制谓词不可旁路与不可伪造 | 维持剥离客户端伪造的 `forced_filters` / `forcedFilters`；`raw_query_forbidden`（`query`/`sql`）、过滤树内 `expr`/`sql` 键、子查询、`HAVING`、自定义 `FROM`、窗口函数 `OVER` 继续永久禁止。 |
| **INV-05** | 审计与脱敏一致性 | 审计日志记录校验结果、引擎方言与形态标签（`shape_mode`）；拒绝响应遵循 `REQ-0252` / `REQ-0284` 统一脱敏 JSON 错误信封，严禁回显策略字面值、隐藏列名或内部路径。 |

## 3. 功能合同：四引擎近全量受控分析形态白名单

### 3.1 受控 `measures[].expr`（四引擎白名单 AST 解析与列绑定）

当 `measures[]` 包含对象项且提供 `expr` 时，交由独立零外部依赖的确定性解析器 `parseAndValidateScopedMeasureExpr` 校验（严禁用正则黑名单替代 AST 解析）。

#### 3.1.1 允许的语法与函数白名单（覆盖 RDS / Hive / Doris / StarRocks）

1. **聚合函数白名单（大小写不敏感）**：
   - 标准聚合：`SUM(x)`、`COUNT(*)`、`COUNT(x)`、`COUNT(DISTINCT x)`、`AVG(x)`、`MIN(x)`、`MAX(x)`。
   - OLAP 近似去重聚合（Doris / StarRocks / Hive 常用，只读无副作用）：`APPROX_COUNT_DISTINCT(x)`、`NDV(x)`。
2. **受控条件聚合（仅允许位于白名单聚合函数内部）**：
   - `CASE WHEN <cond> THEN <val> [WHEN ...] [ELSE <val>] END`；
   - `IF(<cond>, <then_val>, <else_val>)`（MySQL / Hive / Doris / StarRocks 高频三元条件函数）；
   - `<cond>` 仅允许可见非隐藏列、安全标量函数与字面量之间的比较（`=`、`!=`、`<>`、`>`、`>=`、`<`、`<=`、`IN (<literal_list>)`、`NOT IN (<literal_list>)`、`IS NULL`、`IS NOT NULL`、`LIKE <string_literal>`），以及有限 `AND` / `OR` / `NOT` 与括号组合；
   - `<val>` 仅允许可见非隐藏列、安全标量表达式或字面量，禁止在条件内嵌套聚合或子查询。
3. **算术、比率与四引擎只读纯函数白名单**：
   - 算术运算符：`+`、`-`、`*`、`/` 与圆括号 `(...)`（支持聚合外比率如 `SUM(profit) / NULLIF(SUM(sales), 0)` 及聚合内列算术如 `SUM(price * quantity)`）。
   - 空值与数值纯函数：`NULLIF`、`COALESCE`、`IFNULL`、`NVL`、`ABS`、`ROUND`、`CEIL`、`CEILING`、`FLOOR`、`GREATEST`、`LEAST`。
   - 受控类型转换：`CAST(x AS <safe_type>)`，`<safe_type>` 仅限标量数据类型白名单（`INT`/`INTEGER`/`BIGINT`/`DOUBLE`/`FLOAT`/`DECIMAL[(p[,s])]`/`VARCHAR[(n)]`/`STRING`/`DATE`/`DATETIME`/`TIMESTAMP`）。
   - 确定性只读日期函数（仅接受可见列与字面量）：`DATE_TRUNC`、`DATE_FORMAT`、`TO_DATE`、`DATE`、`YEAR`、`MONTH`、`DAY`、`QUARTER`、`WEEK`、`DATEDIFF`、`DATE_DIFF`。
   - 确定性只读字符串函数（不含正则防 ReDoS）：`LOWER`、`UPPER`、`TRIM`、`LTRIM`、`RTRIM`、`LENGTH`、`CHAR_LENGTH`、`SUBSTR`、`SUBSTRING`、`LEFT`、`RIGHT`、`CONCAT`、`CONCAT_WS`。
4. **标识符解析与可见列绑定（INV-02）**：
   - 支持无引号、反引号 `` `col` ``（MySQL/Hive/Doris/StarRocks）及双引号 `"col"`（PostgreSQL）标识符；
   - 所有列引用（`col` 或 `source.col`，单源按 `REQ-030-113` 自动绑定主源，多源必须显式 `source.col`）须全部命中目标源的**已授权可见非隐藏列集合**或**已声明非隐藏 `measures`**；
   - 命中隐藏列或未知列时按普通列不可用脱敏拒绝，不泄露隐藏列属性。

#### 3.1.2 硬性禁止项与复杂度上限

- 关键字黑名单：`SELECT`、`FROM`、`WHERE`、`JOIN`、`UNION`、`INTERSECT`、`EXCEPT`、`WITH`、`HAVING`、`GROUP`、`ORDER`、`LIMIT`、`OFFSET`、`OVER`、`PARTITION`、`WINDOW`、`INTO`、`EXEC`、`CALL`、`SET`、`DROP`、`ALTER`、`DELETE`、`UPDATE`、`INSERT`、`LATERAL`、`EXPLODE`。
- 禁止注释与多语句：`--`、`/*`、`*/`、`#`、分号 `;`、反斜杠转义逃逸、未闭合引号。
- 禁止系统/IO/延时/正则函数（如 `SLEEP`、`BENCHMARK`、`LOAD_FILE`、`CURRENT_USER`、`VERSION`、`DATABASE`、`REGEXP*` 等）及任何未在白名单中的函数名。
- 禁止聚合内嵌套聚合（如 `SUM(MAX(x))`）。
- 复杂度上限：单条 `expr` ≤ `512` 字符、AST 最大嵌套深度 ≤ `8`、token 总数 ≤ `128`、单次查询含 `expr` 的 `measures` 数量 ≤ `10`。

---

### 3.2 受控括号化 `OR / AND` 过滤树与受控字符串 `filters` 归一化

#### 3.2.1 前置实证门禁（Phase 0 Gate — 不可跳过）

因 `@kaelio/ktx@0.16.0` 使用 `filters[]` 数组承载强制谓词，启用前必须在隔离环境对 **RDS、Hive、Doris、StarRocks** 实测 `filters: [forcedPredicateTree, userFilterTree]` 生成的底层 SQL，证实：
```sql
WHERE (<FinalRows_Forced_Predicate>) AND (<User_Filter_Tree>)
```
若实证发现 KTX 存在展平顶层数组、丢弃外层括号或不支持嵌套 `or` 对象，则 `OR` 过滤树与含 `OR` 的字符串 `filters` **自动保持 fail-closed**（仅允许纯顶层 `AND` 扁平化归一化，不阻断 §3.1 与 §3.3）。

#### 3.2.2 结构化 `OR / AND` 过滤树白名单

- 顶层 `filters` 为数组，节点仅限结构化叶子 `{ field, op, value/values }` 与非空逻辑组 `{ and: [...] }` / `{ or: [...] }`；
- 复杂度上限：最大嵌套深度 ≤ `3`，整棵用户过滤树叶子总数 ≤ `20`；
- 所有 `field` 须命中当前查询已授权源的**可见非隐藏列集合**；
- 过滤树内 `expr`、`sql`、`not` 键继续禁止（字段级否定使用 `!=`、`not_in`、`is_not_null`）。

#### 3.2.3 受控字符串 `filters` AST 解析并归一化为结构化过滤树

为拉齐无行权限 Agent 习惯在 `filters` 传入简洁字符串筛选（如 `"orders.status = 'paid' AND (orders.region = 'East' OR orders.region = 'South')"`）的体验：
- **严禁直接透传用户原始字符串给上游**；
- 由独立白名单布尔表达式解析器 `parseAndNormalizeScopedFilterString` 将字符串解析为标准结构化过滤树（`{ and / or / { field, op, value } }`），再完整走 §3.2.2 的深度/叶子数/可见列校验与 Phase 0 门禁：
  - 允许语法：可见非隐藏列与字面量的比较（`=`、`!=`、`<>`、`>`、`>=`、`<`、`<=`、`IN (...)`、`NOT IN (...)`、`IS NULL`、`IS NOT NULL`、`LIKE '...'`、`BETWEEN a AND b` 展开为 `>= a AND <= b`），以及 `AND` / `OR` 与括号组合；
  - 严格拒绝：任何子查询、函数调用、列与列比较（防绕过策略或隐式关联）、注释、分号、永真恒等式无列比较（如 `1 = 1`、`TRUE`）、`NOT (...)` 顶层取反、隐藏列引用或超长度（> 512 字符）；
  - 解析失败立即 fail-closed 返回 `invalid_arguments:lucy_query:filters_string_unsafe_on_scoped`（Kill-Switch 关闭时退回原 `filters_string_forbidden_on_scoped`）。

---

### 3.3 受控语义层多表关联（覆盖事实×维度与双受保护表 `INNER JOIN`）

在 `lucy_query` 中，多表联查通常通过同时引用语义层已声明关联的多张源字段触发（而非手写 SQL `JOIN`）。本 Spec 将既有 `protectedSources.length > 1` 与 `joins` 拦截升级为两类严格受控模式：

1. **模式 A：单受保护事实表 × 无行限维度表（`LEFT JOIN` / `INNER JOIN`）**
   - 受保护源有且仅有 1 张（主事实表 `F`），辅助维度表至多 2 张且全部满足已授权 + `FinalRows(D_i) === TRUE`；
   - 关联关系必须命中本地语义层显式声明的 `joins` 定义，且方向为 `F` 在左表的 `LEFT JOIN` 或 `INNER JOIN`（禁止 `RIGHT`/`FULL`/`CROSS` JOIN）；
   - Proxy 注入的 `FinalRows(F)` 强制谓词所有字段带主表 canonical 前缀 `F.<col>`；维度表同样受列级隐藏校验。
2. **模式 B：双受保护表语义层显式 `INNER JOIN`（双重 canonical 谓词注入）**
   - 当 `protectedSources.length === 2`（例如两张均配置了行权限的订单主表与明细/履约表）时，**仅当全部满足以下条件才放行**：
     - 两张受保护表 `S1`、`S2` 之间存在本地语义层显式声明的 **`INNER JOIN`** 路径（严格禁止双受保护表走 `LEFT`/`RIGHT`/`FULL` JOIN，防止单侧空行语义漂移或谓词下推不一致）；
     - Proxy 为 `S1` 与 `S2` **分别构建** `buildForcedFiltersPayload(grant_S1, S1)` 与 `buildForcedFiltersPayload(grant_S2, S2)`，且两者的所有字段均带各自 canonical 前缀（`S1.<col>`、`S2.<col>`），任意一方为空则 fail-closed 拒绝（`row_policy_forced_filters_empty`）；
     - 两条强制谓词以顶层 `AND` **同时注入**，保证逻辑等价于 `(FinalRows(S1)) AND (FinalRows(S2)) AND (UserFilters)`；
     - 辅助无行限维度表总数与受保护表合计不超过 3 张表。
3. **继续永久禁止项**：
   - `protectedSources.length > 2`（3 张及以上受保护表联查）；
   - 未在语义层声明的任意临时 `join`/`joins`/`leftJoin`/`left_join`、`subquery`/`subqueries`、`having`、`from`。

---

### 3.4 四引擎（RDS / Hive / Doris / StarRocks）方言与性能对齐

1. **标识符与方言兼容**：解析器统一识别 MySQL/Hive/Doris/StarRocks 反引号 `` ` `` 与 PostgreSQL 双引号 `"`，且不因大小写差异漏检隐藏列（按目标引擎标识符归一化规则对齐语义层列名）。
2. **分区与分桶裁剪保护**：针对 Hive、Doris、StarRocks 大表，Proxy 注入的 `FinalRows` 强制谓词保持扁平外层 `AND` 结构（不包裹冗余函数），确保底层优化器仍可正常触发分区裁剪（Partition Pruning）与分桶裁剪，且与 `REQ-0208`（大表查询护栏）协同无冲突。
3. **Hive 分流与明细链路一致**：若查询命中 Hive 特殊路由或 MySQL/Doris 明细编译路径，须复用同一套 `validateProtectedLucyQueryArgs` 与 `FinalRows` 注入契约，禁止出现旁路通道。

---

### 3.5 Explain 诊断、错误信封与分能力 Kill-Switch

1. **`lucy_explain_query` 一致性**：复用完全相同的 AST/过滤树/多表校验链，本地返回脱敏后的 `forcedPredicateAst`（多受保护表时按源分别列出脱敏摘要，绝不泄露字面值）与放行形态标签。
2. **统一错误信封（对齐 `REQ-0252` / `REQ-0284`）**：所有新旧拒绝码均经 `InquiryFeedback` 输出统一脱敏 JSON 信封。
3. **四组独立 Kill-Switch（一键回退至 `v0.43.0` 行为）**：
   - `LUCY_RLS_CONTROLLED_EXPR_ENABLED`
   - `LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED`
   - `LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED`
   - `LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED`

## 4. 核心流程（伪代码）

```ts
function validateProtectedLucyQueryArgs(args, ctx: ScopedQueryAuthContext): DenyReason | undefined {
  // 1. 永久硬拒绝：裸 SQL 与无条件禁止形态
  if (hasNonEmptyString(args.query) || hasNonEmptyString(args.sql)) {
    return "raw_query_forbidden";
  }
  if (hasForbiddenUnconditionalKeys(args, ["subquery", "subqueries", "having", "from"])) {
    return "row_policy_query_shape_forbidden";
  }

  // 2. 受控多表关联校验（模式 A: 1 受保护 + <=2 无行限维度 LEFT/INNER；模式 B: 2 受保护显式 INNER）
  if (ctx.protectedSources.length > 2) {
    return "row_policy_query_shape_forbidden";
  }
  if (ctx.involvedSources.length > 1 || hasAnyJoinKey(args)) {
    if (!ctx.flags.controlledMultiSourceJoinEnabled) return "row_policy_query_shape_forbidden";
    const joinDeny = validateControlledMultiSourceJoin(args, ctx.protectedSources, ctx.involvedSources, ctx.semanticJoins, ctx.permissions);
    if (joinDeny) return joinDeny;
  }

  // 3. 受控过滤条件校验（结构化 OR/AND 树 + 受控字符串 filters 解析归一化，绝不透传原始字符串）
  if (args.filters !== undefined) {
    const normalizedFilters = normalizeAndValidateScopedFilters(args.filters, {
      allowLogicalTree: ctx.flags.controlledFilterTreeEnabled && ctx.phase0BracketProven,
      allowStringFilterNormalization: ctx.flags.controlledFilterStringEnabled,
      maxDepth: 3,
      maxLeaves: 20,
      maxStringLength: 512,
      visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
    });
    if (normalizedFilters.denyReason) return normalizedFilters.denyReason;
    args.filters = normalizedFilters.structuredFilters;
  }

  // 4. 受控 measures[].expr 四引擎白名单 AST 校验（零正则黑名单替代）
  for (const measure of asArray(args.measures)) {
    if (isObjectWithExpr(measure)) {
      if (!ctx.flags.controlledExprEnabled) {
        return "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped";
      }
      const exprDeny = parseAndValidateScopedMeasureExpr(measure.expr, {
        dialect: ctx.dialect, // mysql | postgres | hive | doris | starrocks
        maxLength: 512,
        maxDepth: 8,
        maxTokens: 128,
        visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
        declaredVisibleMeasures: ctx.declaredVisibleMeasures,
      });
      if (exprDeny) return exprDeny;
    }
  }

  // 5. 为全部 protectedSources (1..2) 构建并注入带 canonical 前缀的 FinalRows（任一为空即 fail-closed）
  return undefined;
}
```

## 5. 对既有合同与文档的显式修订清单

本 Spec 进入 S2 终稿确权时，须同步完成以下合同锚点更新：

| 文档 | 修订点 |
|---|---|
| `webui/docs/99-access-control-p1-row-policy-spec.md` §5 | 将受保护源查询形态约束更新为引用本 Spec 的受控白名单与多源双重谓词注入规则 |
| `docs/access-control/adr-upstream-forced-predicate.md` §4.1 / §5.1 | 更新 `BY-02`、`BY-04`、`BY-12` 判定口径：白名单内受控形态与归一化字符串过滤放行且须保证 0 域外行/0 隐藏列泄露；越权变体维持 deny |
| `docs/qa/uat/suites/row-policy-finance-scenario/cases.md` | 同步校准 `UAT-ROW-04/05` 断言，区分“合法受控形态”与“越权旁路形态”，既有核心防泄露断言不得弱化 |

## 6. 验收场景与越权对抗矩阵（设计期，本次不执行）

| 场景 | 分类 | 验证要点 |
|---|---|---|
| **SC-01** | 正向·`expr` 基础与比率 | 受行权限用户使用 `SUM(sales)`、`COUNT(DISTINCT order_id)`、`APPROX_COUNT_DISTINCT(uid)`、`SUM(profit) / NULLIF(SUM(sales), 0)` 查数成功，结果与授权行集人工复算 100% 一致 |
| **SC-02** | 正向·条件聚合与四引擎纯函数 | 使用 `SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END)`、`SUM(IF(status = 'paid', amount, 0))`、`ROUND(AVG(CAST(amount AS DOUBLE)), 2)`、`DATE_FORMAT`/`LOWER` 查数成功且仅覆盖授权行集 |
| **SC-03** | 对抗·`expr` 注入与越权语法 | `measures[].expr` 传入子查询 `(SELECT ...)`、分号/注释、`OVER ()` 窗口函数、`SLEEP(1)`、`REGEXP_EXTRACT`、嵌套聚合，全部零下游转发拒绝并返回 `measures_expr_unsafe_on_scoped` |
| **SC-04** | 对抗·`expr` 隐藏列探测 | `measures[].expr` 在聚合、`CASE WHEN`/`IF` 或标量函数中引用 `hidden` 列（含反引号/大小写变体），零下游转发拒绝，且报错不泄露该列为隐藏列 |
| **SC-05** | 对抗·`expr` 复杂度上限 | 构造超 512 字符、嵌套深度 > 8、token > 128 或超过 10 个 `expr` 的请求，零下游转发 fail-closed 拒绝 |
| **SC-06** | 正向·受控 `OR/AND` 过滤树 | 传入嵌套 `{ or: [...] }` / `{ and: [...] }`，在 Phase 0 通过下成功返回且所有行严格满足 `FinalRows` |
| **SC-07** | 对抗·`OR` 旁路强制谓词 | 构造 `{ or: [{ field: "<policy_col>", op: "=", value: "<unauthorized_val>" }, ...] }`，实测域外行返回 **0 行**；`{ expr: ... }`、`{ sql: ... }`、`{ not: ... }` 全部被拒 |
| **SC-08** | 正向与对抗·受控字符串 `filters` | 合法字符串 `"orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')"` 成功归一化为结构化过滤树并仅返回授权行；`"1=1 OR status='x'"`、含子查询/注释/隐藏列/列比列的字符串全部零转发拒绝 |
| **SC-09** | 正向·单向维度 `LEFT JOIN`（模式 A） | 受保护事实表 `F` 经语义层显式 `LEFT JOIN` 关联无行限维度表 `D` 成功，事实行严格受 `FinalRows(F)` 约束 |
| **SC-10** | 正向·双受保护表 `INNER JOIN`（模式 B） | 两张受保护表 `S1`、`S2` 经语义层显式 `INNER JOIN` 联合查询，同时注入 `FinalRows(S1)` 与 `FinalRows(S2)`，结果严格落在交集授权行域内 |
| **SC-11** | 对抗·越权 `JOIN` 变体 | ① 3 张及以上受保护表；② 双受保护表 `LEFT`/`RIGHT` JOIN；③ 未在语义层声明的临时 JOIN；④ `RIGHT`/`FULL` JOIN；⑤ 维度表引用隐藏列；⑥ `subquery`/`having`/`from`，全部零下游转发拒绝 |
| **SC-12** | 四引擎方言与裁剪回归 | 在 RDS（MySQL）、Hive、Doris、StarRocks 代表性连接上验证反引号/大小写、强制谓词外层括号化及分区裁剪不退化 |
| **SC-13** | 协同·`explain`、错误信封与 Kill-Switch | `lucy_explain_query` 返回一致判定与脱敏多源 `forcedPredicateAst`；四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 开关关闭后立即退回 `v0.43.0` 原拒绝码 |
| **SC-14** | 回归·既有套件不退化 | `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`（`REQ-0273`）、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`（`REQ-0278`）全量 PASS |

## 7. 风险、安全门禁与远期 100% 演进说明

- **核心风险（P2 治理方安全敞口）**：
  1. 解析器与 RDS/Hive/Doris/StarRocks 方言间的词法差异（parser differential）；
  2. 字符串 `filters` 归一化或 `OR` 树在 KTX 编译期的括号优先级偏差；
  3. 双受保护表 `INNER JOIN` 下同名字段未带 canonical 前缀引发的歧义。
- **强制合入门禁**：
  1. 严格采用白名单分词 + 递归下降 AST，字符串 `filters` 必须重写为结构化树后再下发，绝不透传原始字符串；
  2. Phase 0 必须产出四引擎真实 KTX 编译 SQL 实证；
  3. 安全 Owner 独立评审签字并留存评审文档；
  4. 隔离 Docker 实跑 SC-01–SC-14 全绿（0 跨行、0 跨表、0 隐藏列泄露）。
- **与 100.0% 无差别的剩余边界及远期演进**：本 Spec 落地后，行权限用户在 `lucy_query` 下的常规与复杂业务分析能力可覆盖 ~95%+；仅窗口函数（`OVER`）、子查询、`HAVING` 仍因 Proxy 层执行位置限制保持禁用。若未来业务需要连窗口函数与子查询也做到 100.0% 无差别，则需另立架构演进项目，在 KTX/执行层将受保护表于 `FROM` 阶段强制包裹为派生表 `FROM (SELECT * FROM tbl WHERE <FinalRows>)`。
