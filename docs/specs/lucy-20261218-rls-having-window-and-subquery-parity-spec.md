# RLS 受保护表高阶分析形态扩展 Spec（`HAVING`、窗口函数与子查询终极边界）

| 元数据 | 内容 |
|---|---|
| 文档名称 | RLS 受保护表高阶分析形态扩展 Spec（`HAVING`、窗口函数与子查询终极边界） |
| 文档类型 | Spec（独立安全边界变更·`REQ-0137` 后续 Phase 2 草案） |
| 版本 | v0.1-draft |
| 本次优化计划版本 | v0.44.x（2026-12-18 委托人确认本部分先不进 `v0.44.0` 主列车，先起草 Spec 草案供 `v0.44.x` 后续评估支持） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0137 Spec（v0.2-draft）](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)；[REQ-0285 需求正文](../backlog/entries/REQ-0285-rls-having-window-and-subquery-parity.md)；[KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)；[ADR 上游强制谓词契约](../access-control/adr-upstream-forced-predicate.md) |
| 适用范围 | MCP Proxy 行权限查询校验层（`webui/server/proxy/row-policy.ts`、`scoped-expr-guard.ts`、`acl.ts`、`mcp-proxy.ts`）、`lucy_query` / `lucy_explain_query` Schema 及 RDS（MySQL 8/PG）／Hive／Doris／StarRocks 四类主力引擎 |
| 输出位置 | `docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。2026-12-18 委托人要求先起草 `v0.44.x` 候选 Spec 草案，暂不挂入 `v0.44.0` 范围单，暂不建 Plan；终稿未确权；未获安全 Owner 评审签字；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0285](../backlog/entries/REQ-0285-rls-having-window-and-subquery-parity.md) |
| 前置依赖 | [REQ-0137](lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（`v0.44.0`：受控 `expr`、`OR/AND` 过滤树、受控字符串 `filters` 与语义多表 `JOIN` 底座） |
| 关联合同 | [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md) · [ADR §5.1](../access-control/adr-upstream-forced-predicate.md) · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) |
| 测试台 | 待立项与开发授权后建套件（`UAT-SUITE-RLS-HAVING-WINDOW-PARITY`）；当前 NOT RUN |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `REQ-0137`（`v0.44.0`）落地的基础上，针对行受限用户剩余的三项高阶分析能力差距给出分层安全合同与前置实证门禁：① **`v0.44.x` 优先可行（Part A）**：在确认上游支持前提下，通过白名单 AST 校验放行受控 `HAVING` 聚合后过滤；② **`v0.44.x` 条件可行（Part B）**：在四引擎（RDS MySQL 8/PG、Hive、Doris、StarRocks）编译兼容性实证通过前提下，放行受控单表窗口函数（`OVER (PARTITION BY ... ORDER BY ...)`）；③ **架构红线与终极路径（Part C）**：明确重申 Proxy 层严禁直接放开自由子查询，并定义若未来追求 100.0% 无差别（含子查询）时，执行层/KTX 采用 `FROM (SELECT * FROM tbl WHERE <FinalRows>)` 派生表包裹的最小安全契约。
- 本条出口：Part A / Part B 各自对应前置编译实证通过 + 安全 Owner 独立评审签字 + SC-01–SC-08（含越权对抗用例）与 `REQ-0137` / `UAT-SUITE-ROW-POLICY` 全量回归通过（本次仅草案起草，不执行）。
- 不在本条出口：在 Proxy 层放开自由子查询（`SELECT ... FROM ...`）；修改未授权的下游 KTX 源码（Part C 仅作为远期架构契约评估，不构成 `v0.44.x` 强耦合交付承诺）。
- 上线关系：本条为 `v0.44.x` 预研草案，收口不表示可上线。未获终稿确权、安全 Owner 评审与开发授权前，禁止修改任何运行代码。

## 1. 背景与定位

`REQ-0137`（`v0.44.0`）通过白名单 AST `measures[].expr`、受控 `OR/AND` 过滤树、受控字符串 `filters` 归一化与受控语义多表 `JOIN`，已将行权限用户的日常分析能力拉齐至接近无行权限水平（~95%+）。

剩余约 5% 的高阶分析形态差距集中在三类能力，其安全性质各不相同：

1. **`HAVING`（聚合后过滤）**：执行在 `WHERE <FinalRows>` 与 `GROUP BY` 之后，**不扩大行集**；当前被拦主要因 `lucy_query` Tool Schema 未公开 `having` 参数且需防范自由字符串中的隐藏列聚合探测与子查询注入。
2. **窗口函数（`OVER (PARTITION BY ...)`）**：单表窗口函数同样执行在 `WHERE <FinalRows>` 之后，**不扩大行集**；当前被拦主要因 AST 解析复杂度显著增加，且 KTX 在 RDS/Hive/Doris/StarRocks 下将 `OVER(...)` 混入 `GROUP BY` 语义聚合时的编译行为尚未实证。
3. **子查询（Subquery）**：拥有独立 `FROM`/`WHERE` 作用域，**会直接绕过 Proxy 注入的最外层 `WHERE <FinalRows>`**，属于 Proxy 层不可放开的硬安全红线。

本 Spec 旨在为 `v0.44.x` 阶段安全解锁 Part A（`HAVING`）与 Part B（受控窗口函数）提供完整设计蓝图，并为 Part C（子查询 / 100.0% 无差别）划定清晰的架构前提。

## 2. 安全不变量（继承 `REQ-0137`）

本 Spec 完整继承 `REQ-0137` 的五条安全不变量（INV-01 行集上界、INV-02 零隐藏列泄露、INV-03 严格 Fail-Closed、INV-04 强制谓词不可旁路、INV-05 审计与脱敏一致性），并追加一条高阶形态不变量：

- **INV-06 后置算子作用域封闭不变量**：所有放行的 `HAVING` 谓词与窗口函数子句（`PARTITION BY`、`ORDER BY`、窗口帧），其引用集合必须严格封闭在当前查询已授权源的**可见非隐藏列**、**已通过校验的 `measures` / `dimensions`** 及字面量内，严禁引入任何新表引用、子查询或隐藏列。

## 3. 功能合同

### 3.1 Part A：受控 `HAVING` 聚合后过滤（`v0.44.x` 优先候选）

#### 3.1.1 前置实证门禁（Gate A）
- 确认上游 KTX（或 Lucy 适配层）在 `lucy_query` 转发链路上支持结构化 `having` 条件（并在 RDS/Hive/Doris/StarRocks 下正确生成位于 `GROUP BY` 之后的 `HAVING` 子句，且不改变 `WHERE <FinalRows>` 的外层约束）。
- 若 KTX 不支持 `having` 字段，则评估在 Proxy 层对已返回的分组聚合结果执行受控内存后过滤（仅限未截断小结果集），否则本项保持 fail-closed。

#### 3.1.2 允许形态与校验规则
- **形态限定**：仅接受结构化 `having` 数组（不接受自由裸 SQL 字符串）：
  ```json
  [
    { "measure": "orders.total_sales", "op": ">", "value": 100000 },
    { "expr": "SUM(profit) / NULLIF(SUM(sales), 0)", "op": ">=", "value": 0.2 }
  ]
  ```
- **合法性校验**：
  - `measure` 须为当前查询已声明且不引用隐藏列的语义指标名，或当前查询 `measures[].name` 别名；
  - `expr` 须完整通过 `REQ-0137` 的 `parseAndValidateScopedMeasureExpr` 白名单 AST 校验（禁止子查询、隐藏列、非白名单函数）；
  - `op` 仅限标量比较白名单（`=`、`!=`、`>`、`>=`、`<=`、`<`、`is_null`、`is_not_null`），`value` 仅限数值或布尔字面量；
  - 数量上限：单次查询 `having` 条件数 ≤ `8`。
- **错误码**：违规返回 `invalid_arguments:lucy_query:having_unsafe_on_scoped`（Kill-Switch 关闭时退回 `row_policy_query_shape_forbidden`）。

---

### 3.2 Part B：受控单表窗口函数（`v0.44.x` 条件候选）

#### 3.2.1 前置实证门禁（Gate B）
- 在 RDS（MySQL 8.0+ / PostgreSQL）、Hive、Doris、StarRocks 四引擎上实测 KTX 对 `measures[].expr` 含 `OVER (...)` 的 SQL 编译结果，确认：
  1. `WHERE (<FinalRows>)` 仍在窗口计算之前生效（开窗输入行集严格为授权行集）；
  2. 与 `dimensions` 自动生成的 `GROUP BY` 组合时不会在四引擎间产生不可控语法错误或隐式全表扫描。
- 若某引擎（如 MySQL 5.7）不支持窗口函数，按引擎能力表在 Proxy 侧显式返回结构化不支持提示，不盲目透传。

#### 3.2.2 允许的窗口语法白名单
- **受保护源范围限制**：仅允许**单张受保护源**（或单受保护事实表 × 已声明无行限维度表）使用，禁止在双受保护表 `INNER JOIN` 查询中同时叠加窗口函数（防首版语义复杂度爆炸）。
- **窗口函数白名单**：
  - 排名类：`ROW_NUMBER()`、`RANK()`、`DENSE_RANK()`、`NTILE(<positive_int>)`；
  - 聚合开窗类：`SUM(...)`、`COUNT(...)`、`AVG(...)`、`MIN(...)`、`MAX(...)`（内部表达式须通过 `REQ-0137` 白名单 AST 校验）；
  - 偏移类：`LAG(expr[, offset[, default]])`、`LEAD(expr[, offset[, default]])`、`FIRST_VALUE(expr)`、`LAST_VALUE(expr)`。
- **`OVER (...)` 子句白名单**：
  - `PARTITION BY <visible_col_or_safe_expr>[, ...]`（最多 4 个分区键，全部列须为可见非隐藏列）；
  - `ORDER BY <visible_col_or_safe_expr> [ASC|DESC] [NULLS FIRST|LAST][, ...]`（最多 4 个排序键，全部列须为可见非隐藏列）；
  - 可选窗口帧：`ROWS | RANGE BETWEEN <bound> AND <bound>`，`<bound>` 仅限 `UNBOUNDED PRECEDING`、`CURRENT ROW`、`UNBOUNDED FOLLOWING`、`<non_negative_int> PRECEDING`、`<non_negative_int> FOLLOWING`。
- **硬性禁止**：窗口内嵌套窗口、窗口内嵌套子查询、引用隐藏列、未白名单函数、`GROUPS` 帧或任意方言扩展子句。
- **错误码**：违规返回 `invalid_arguments:lucy_query:window_expr_unsafe_on_scoped`（Kill-Switch 关闭时退回 `measures_expr_unsafe_on_scoped`）。

---

### 3.3 Part C：子查询与 100.0% 无差别的远期架构契约（仅评估，不进 `v0.44.x` Proxy 放开）

- **Proxy 层永久红线**：在强制谓词依赖外层 `WHERE` 注入的架构下，Proxy 层**永远不得**对受保护源放开任意子查询（标量子查询、`IN (SELECT ...)`、`EXISTS`、`WITH CTE`）。
- **实现 100.0% 无差别的唯一安全架构（执行层派生表包裹）**：
  - 若未来业务强依赖受保护源上的任意子查询或跨多受保护表任意复杂查询，必须将行权限强制点从 Proxy `filters[]` 下沉至 **KTX 物理表解析层 / 统一 SQL 执行层**：
  - 在编译 SQL 时，将每一张受保护物理表 `T` 的引用自动替换为带 `FinalRows(T)` 的派生表或内联 CTE：
    ```sql
    FROM (SELECT <visible_non_hidden_cols> FROM <physical_table_T> WHERE <FinalRows_T>) AS <alias_T>
    ```
  - 该机制同时在表扫描源头锁死**行集**与**隐藏列**，天然兼容 RDS（含无原生 RLS 的 MySQL）、Hive、Doris、StarRocks 四引擎，且上层无论写什么子查询、窗口函数、`HAVING` 或多表 `JOIN` 均不可能越权。
  - **独立立项边界**：本路径涉及 KTX 源码改造或独立 SQL 执行层架构演进，须作为独立架构项目（如 `v0.45+`）单独评审立项，不在 `v0.44.x` 强行耦合。

---

### 3.4 独立 Kill-Switch

- `LUCY_RLS_CONTROLLED_HAVING_ENABLED`（默认 `false`，待 Gate A 与 UAT 通过后按需开启）
- `LUCY_RLS_CONTROLLED_WINDOW_ENABLED`（默认 `false`，待 Gate B 与 UAT 通过后按需开启）

## 4. 核心流程（伪代码）

```ts
function validateAdvancedScopedShapes(args, ctx: ScopedQueryAuthContext): DenyReason | undefined {
  // 1. 子查询永久红线（Proxy 层不放开，直至执行层实现 FROM 派生表包裹）
  if (containsSubqueryOrCte(args)) {
    return "row_policy_query_shape_forbidden";
  }

  // 2. Part A：受控 HAVING 校验
  if (args.having !== undefined && args.having !== null) {
    if (!ctx.flags.controlledHavingEnabled || !ctx.gateAUpstreamHavingProven) {
      return "row_policy_query_shape_forbidden";
    }
    const havingDeny = validateControlledHaving(args.having, {
      maxItems: 8,
      declaredMeasures: ctx.declaredVisibleMeasures,
      queryMeasureAliases: ctx.queryMeasureAliases,
      visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
    });
    if (havingDeny) return havingDeny; // e.g. invalid_arguments:lucy_query:having_unsafe_on_scoped
  }

  // 3. Part B：受控单表窗口函数校验（在 scoped-expr-guard 中扩展 OVER 语法分支）
  for (const measure of asArray(args.measures)) {
    if (isObjectWithExpr(measure) && containsOverKeyword(measure.expr)) {
      if (!ctx.flags.controlledWindowEnabled || !ctx.gateBWindowProven || ctx.protectedSources.length > 1) {
        return "invalid_arguments:lucy_query:window_expr_unsafe_on_scoped";
      }
      const winDeny = parseAndValidateScopedWindowExpr(measure.expr, {
        dialect: ctx.dialect,
        maxPartitionKeys: 4,
        maxOrderKeys: 4,
        visibleColumnsBySource: ctx.visibleNonHiddenColumnsBySource,
      });
      if (winDeny) return winDeny;
    }
  }

  return undefined;
}
```

## 5. 验收场景与越权对抗矩阵（设计期，本次不执行）

| 场景 | 分类 | 验证要点 |
|---|---|---|
| **SC-01** | 正向·受控 `HAVING` | 受行权限用户使用结构化 `having` 筛选 `total_sales > 100000` 或白名单比率 `>= 0.2`，结果仅包含授权行集内满足聚合阈值的分组 |
| **SC-02** | 对抗·`HAVING` 越权 | `having` 传入自由字符串、引用 `hidden` 列聚合、夹带标量子查询或超 8 项，全部零下游转发拒绝 |
| **SC-03** | 正向·受控窗口函数 | 受行权限用户在单受保护表上使用 `ROW_NUMBER() OVER (PARTITION BY region ORDER BY sales DESC)`、`SUM(sales) OVER (ORDER BY dt ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`，排名与累计值严格仅在授权行集内计算 |
| **SC-04** | 对抗·窗口函数越权 | 窗口 `PARTITION BY` / `ORDER BY` 引用隐藏列、窗口内嵌子查询、窗口嵌套窗口、或双受保护表叠加窗口函数，全部零下游转发拒绝 |
| **SC-05** | 对抗·子查询永久拦截 | 任意位置（`measures[].expr`、`filters`、`having`）出现 `SELECT`/`FROM`/`EXISTS`/`WITH` 均保持 100% 零转发拒绝 |
| **SC-06** | 四引擎方言与兼容 | 在 RDS（MySQL 8 / PG）、Hive、Doris、StarRocks 验证 Gate A / Gate B 编译语义与不支持引擎的显式降级提示 |
| **SC-07** | Kill-Switch 即时回退 | 关闭 `LUCY_RLS_CONTROLLED_HAVING_ENABLED` / `LUCY_RLS_CONTROLLED_WINDOW_ENABLED` 后立即恢复严格拦截 |
| **SC-08** | 回归·前置套件不退化 | `REQ-0137` 套件与 `UAT-SUITE-ROW-POLICY` 全量 PASS |

## 6. 风险与门禁

- **核心风险**：窗口函数语法在不同引擎（MySQL 8 / PG / Hive / Doris / StarRocks）下与 `GROUP BY` 的交互差异较大，容易出现编译报错或解析器方言偏差。
- **合入门禁**：Gate A / Gate B 各自独立实证通过（可分期独立开启，互不阻塞）、安全 Owner 独立评审签字、隔离 Docker 跑通 SC-01–SC-08（0 跨行、0 跨表、0 隐藏列泄露）。
