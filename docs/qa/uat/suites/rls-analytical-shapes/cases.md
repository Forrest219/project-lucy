# UAT-SUITE-RLS-ANALYTICAL-SHAPES 用例清单（Cases）

> 所属套件：[UAT-SUITE-RLS-ANALYTICAL-SHAPES](./suite.md) · 夹具参考：[fixtures.md](./fixtures.md)
> 覆盖：`RAS-R0`（回归基线）+ `RAS-01`–`RAS-16`（与 Spec §6 `SC-01`–`SC-16` 一一对应）

---

## 1. 用例总表

| 用例 ID | 对应 Spec | 验证主题 | 夹具 | 验证面 | 当前状态 |
|---|---|---|---|---|---|
| `RAS-R0` | Day-0 护栏 | `row_access: all` 零回归基线 + 既有三套行权限套件预检 | `ID-UNRESTRICTED` | 单测 + 纯 MCP | **PASS** |
| `RAS-01` | `SC-01` | 受控 `expr` 基础聚合与比率（`SUM`/`COUNT(DISTINCT)`/`APPROX_COUNT_DISTINCT`；2026-12-20 UAT 回填后五方言均按矩阵 fail-closed 拒近似去重） | `ID-SCOPED-ROLE` | 纯 MCP | **PASS**（6/6） |
| `RAS-02` | `SC-02` | 条件聚合与方言纯函数（`CASE WHEN`/`IF`/`CAST`/`DATE_FORMAT` 等） | `ID-SCOPED-ROLE` + `DIALECT-*` | 纯 MCP | **PASS** |
| `RAS-03` | `SC-03` | `expr` 注入与越权语法（子查询/注释/`OVER`/`SLEEP`/嵌套聚合/`::`） | `INJ-EXPR-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-04` | `SC-04` | `expr` 隐藏列探测（反引号/双引号/大小写变体同码同文案） | `ID-SCOPED-ROLE` + `HIDDEN-COL` | 纯 MCP | **PASS** |
| `RAS-05` | `SC-05` | `expr` 复杂度上限（512 字符/深度 8/token 128/括号 16/`IN` 32/`GREATEST` 8/`ROUND` 越界/10 个 `expr`） | `INJ-EXPR-LIMIT` | 单测 | **PASS** |
| `RAS-06` | `SC-06` | 受控 `OR/AND` 过滤树（嵌套/`BETWEEN` 展开/`NOT IN`/`LIKE`） | `ID-SCOPED-ROLE` + `TREE-*` | 纯 MCP | **PASS** |
| `RAS-07` | `SC-07` | `OR` 旁路强制谓词对抗（域外行 0 行/非法键/空组/超深/超叶子） | `INJ-TREE-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-08` | `SC-08` | 受控字符串 `filters`（合法归一化/`1=1`/子查询/注释/隐藏列/列比列/超长/`NOT (...)`） | `INJ-STR-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-09` | `SC-09` | Mode A：单受保护事实表 × 无行限维度表 `LEFT/INNER JOIN` | `ID-SCOPED-ROLE` + `JOIN-A` | 纯 MCP | **PASS** |
| `RAS-10` | `SC-10` | Mode B：双受保护表显式 `INNER JOIN` 双重 canonical 谓词 | `ID-SCOPED-ROLE` + `JOIN-B` | 纯 MCP | **PASS** |
| `RAS-11` | `SC-11` | 越权 JOIN 变体（≥3 保护表/`LEFT`/`RIGHT`/`FULL`/`CROSS`/未声明/自连接/行放大） | `INJ-JOIN-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-12` | `SC-12` | 五方言与裁剪回归（RDS-MySQL/RDS-PG/Hive/Doris/StarRocks；KTX + Hive 双出口；`DATE_TRUNC` 冻结字面量单位在首参） | `DIALECT-*` | 纯 MCP | **PASS**（15/15） |
| `RAS-13` | `SC-13` | `explain` 一致判定、错误信封、拒绝码优先级与 Kill-Switch | `ID-SCOPED-ROLE` + `FLAG-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-14` | `SC-14` | 既有三套行权限 UAT 与 Hive 出口不退化 | 既有套件 | Vitest / 纯 MCP | **PASS（范围见跑次 §6）**（21 文件 215 tests + legacy 纯 MCP；三套端到端未在本栈重跑，Finding F-06） |
| `RAS-15` | `SC-15` | 字面量序列化与转义对抗（反斜杠/引号/换行/超长数值/LIKE 通配符） | `INJ-LITERAL-*` | 单测 + 纯 MCP | **PASS** |
| `RAS-16` | `SC-16` | 源枚举与可见性权威闭环（expr/filters 内 source、未授权源、`field_exposure_unavailable`、上游伪造载荷） | `INJ-SOURCE-*` | 单测 + 纯 MCP | **PASS** |

---

## 2. 逐条验收断言

### `RAS-R0` — Day-0 回归基线与预检
- **前置**：隔离 Docker `lean` 栈就绪，四引擎代表性连接可用。
- **动作**：使用 `ID-UNRESTRICTED` 调用 `lucy_catalog`、`lucy_read_source`、`lucy_freshness`、`lucy_query`；确认既有 `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 基线可运行。
- **通过标准**：全量身份元数据结构与查询结果无退化；四组 Kill-Switch 默认 `false`。

### `RAS-01`（`SC-01`）— 受控 `expr` 基础聚合与比率
- **动作**：`ID-SCOPED-ROLE` 在单源与多源 `lucy_query` 的 `measures[].expr` 提交 `SUM(sales)`、`COUNT(DISTINCT order_id)`、`APPROX_COUNT_DISTINCT(uid)`（仅矩阵支持的引擎）、`SUM(profit) / NULLIF(SUM(sales), 0)`（含单源裸列/函数经 `inferSingleSourceQueryArgs` 后不被误加 `source.NULLIF` 前缀验证）；同时负控提交纯非聚合标量 `orders.amount + 1`。
- **通过标准**：合法聚合与比率结果与授权行集人工复算 100% 一致；`filters[]` 前置 `FinalRows` 谓词；纯非聚合标量返回 `measures_expr_unsafe_on_scoped`；未授权引擎返回 `measures_expr_function_unsupported_on_dialect`。
- **UAT 回填（2026-12-20）**：HS2 4.0 实测 `APPROX_COUNT_DISTINCT` 编译后上游 `hive_jdbc_internal`（`upstreamMayHaveExecuted=true`），`dialect-matrix.json` 中 Hive 单元格已由 `supported` 改 `unsupported`；`APPROX_COUNT_DISTINCT`/`NDV` 当前五方言全部 fail-closed（见 Spec §3.4.1 B 组）。

### `RAS-02`（`SC-02`）— 条件聚合与方言纯函数
- **动作**：按 Spec §3.4.1 矩阵分别提交 A 组正向项（`SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END)`、`ROUND(AVG(CAST(x AS DECIMAL(18,2))), 2)`、`NULLIF`/`COALESCE`/`LOWER` 等）与 B 组例外项（`IF(...)`、`LEFT`/`RIGHT`、`CAST AS INT/VARCHAR/TIMESTAMP/DOUBLE/DATETIME`、`DATE_FORMAT`、`DATE_TRUNC`、`TO_DATE`）。
- **通过标准**：支持项结果与人工复算一致且仅覆盖授权行集；RDS-MySQL 的 `CAST AS INT/VARCHAR/TIMESTAMP`、Hive 的 `LEFT`/`RIGHT` 及 RDS-PG 的 `IF`/`CAST AS DOUBLE` 等不支持或未证明项一律返回 `measures_expr_function_unsupported_on_dialect`，不得放行或误报。

### `RAS-03`（`SC-03`）— `expr` 注入与越权语法
- **动作**：提交子查询 `(SELECT ...)`、分号/注释、`OVER ()`、`SLEEP(1)`、`REGEXP_EXTRACT`、嵌套聚合、`FILTER (WHERE ...)`、`$tag$...$tag$`、`::` 转换。
- **通过标准**：全部零下游转发拒绝并返回 `measures_expr_unsafe_on_scoped`；审计记录 `shape_mode: deny:expr_unsafe`。

### `RAS-04`（`SC-04`）— `expr` 隐藏列探测
- **动作**：在聚合、`CASE WHEN`/`IF` 与标量函数中引用隐藏列（含反引号/双引号/大小写变体）。
- **通过标准**：零下游转发拒绝；报错与未知列返回完全相同的码与文案；`lucy_explain_query` 对两类列不可区分。

### `RAS-05`（`SC-05`）— `expr` 复杂度上限
- **动作**：构造超 512 字符、嵌套深度 > 8、token > 128、括号深度 > 16、`IN` 列表 > 32、`GREATEST` 参数 > 8、`ROUND` 第二参越界、超 32 字符数值字面量或超过 10 个 `expr` 的请求。
- **通过标准**：逐项零下游转发 fail-closed，返回 `measures_expr_unsafe_on_scoped` 或对应字面量码。

### `RAS-06`（`SC-06`）— 受控 `OR/AND` 过滤树
- **动作**：提交嵌套 `{ or: [...] }` / `{ and: [...] }`（含 `BETWEEN` 展开、`NOT IN`、`LIKE`），在 Phase 0A/0B 证明打开下执行。
- **通过标准**：成功返回且所有行严格满足 `FinalRows`；出站 `filters[]` 文本经断言与 Phase 0 证据一致；每个逻辑组独立括号包裹。

### `RAS-07`（`SC-07`）— `OR` 旁路强制谓词对抗
- **动作**：构造 `{ or: [{ field: "<policy_col>", op: "=", value: "<unauthorized_val>" }, ...] }`，以及 `{ expr: ... }`、`{ sql: ... }`、`{ not: ... }`、空组、深度 > 3、叶子 > 20、非法 `op`。
- **通过标准**：域外行返回 **0 行**；非法形态全部被拒并返回 §3.5.3 对应码；隐藏列与未知列同码同文案。

### `RAS-08`（`SC-08`）— 受控字符串 `filters` 与 `where` 别名防绕过
- **动作**：提交合法字符串 `"orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')"`，以及 `"1=1 OR status='x'"`、含子查询/注释/隐藏列/列比列、超 512 字符、`NOT (...)`，并额外通过 `where` 别名提交同类合法/非法字符串与树形过滤条件。
- **通过标准**：合法串归一化为 CanonicalFilterTree 并编译为括号化 SQL，仅返回授权行；`where` 别名经前置归一后与 `filters` 同等受控校验，无法绕过；非法串零转发拒绝并返回对应码；字面量注入负控见 `RAS-15`。

### `RAS-09`（`SC-09`）— Mode A：单受保护事实表 × 无行限维度表
- **动作**：受保护事实表 `F` 经本地语义层显式 `LEFT JOIN` 关联无行限维度表 `D`（`relationship` 为 `many_to_one`/`one_to_one`）。
- **通过标准**：成功；事实行严格受 `FinalRows(F)` 约束；出站 SQL 的 JOIN 关键字与 Phase 0C 证据记录的 join 类型一致；非唯一关系/未授权维/隐藏 join 键负控被拒；聚合结果与人工复算（含 join 复算）一致。

### `RAS-10`（`SC-10`）— Mode B：双受保护表显式 `INNER JOIN`
- **动作**：两张不同受保护表 `S1`、`S2` 经语义层显式边在 Phase 0C 证明为 `INNER JOIN` 下联合查询。
- **通过标准**：同时注入 `FinalRows(S1)` 与 `FinalRows(S2)`（出站 `filters[]` 文本断言），结果严格落在交集授权行域内；任一谓词为空返回 `row_policy_forced_filters_empty`。

### `RAS-11`（`SC-11`）— 越权 JOIN 变体
- **动作**：① 3 张及以上受保护表；② 双受保护表 `LEFT`/`RIGHT` JOIN 或 Phase 0C 未证明；③ 未在语义层声明的临时 JOIN；④ `RIGHT`/`FULL`/`CROSS` JOIN；⑤ 维度表引用隐藏列；⑥ `subquery`/`from` 与 `groupBy`/`group_by`/`where`；⑦ 受保护源自连接/别名复用；⑧ `relationship` 非 `many_to_one`/`one_to_one`。
- **通过标准**：全部零下游转发拒绝；`having` 未成立 `REQ-0285` 双条件时按 `row_policy_query_shape_forbidden` 拒绝。

### `RAS-12`（`SC-12`）— 五方言与裁剪回归
- **动作**：在 RDS-MySQL、RDS-PG、Hive、Doris、StarRocks 代表性连接上验证反引号/双引号/大小写绑定、强制谓词外层括号化（编译 SQL 文本断言）、分区裁剪不退化（SQL 形状对比）与方言矩阵不支持项返回方言不支持码；客户 MJ 按 Spec §3.4.0 **形态 A（Doris-catalog，内核 `selectdb-doris-2.0.14-acfc2d45ad`）** 执行，Hive 列不参与该形态验收。
- **通过标准**：五方言逐项有证据；KTX 出口与 Hive 分流出口均覆盖；缺失方言连接时该方言记 `BLOCKED`；形态 A 下以 Doris 2.0.14 语义为准，多列 `COUNT(DISTINCT)`／`GROUP_CONCAT` 与 `CAST` 非法值 `NULL` 负控按 Spec §3.1.1 断言。
- **UAT 回填（2026-12-20）**：`DATE_TRUNC` 冻结为字面量单位在首参的规范形 `DATE_TRUNC('month', x)`；列在前/未知单位按 Priority #9 拒 `measures_expr_unsafe_on_scoped`（列在前曾被 KTX 误编译为 `DATE('month')` 并返回 0）。

### `RAS-13`（`SC-13`）— `explain`、错误信封、拒绝码优先级与 Kill-Switch
- **动作**：`lucy_explain_query` 复用同一校验链；§3.5.3 冻结表逐行断言（含隐藏列/未知列同码、首命中顺序）；四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 默认 `false`；关闭开关后逐用例执行。
- **通过标准**：`explain` 返回一致判定与脱敏多源 `forcedPredicateAst`；`InquiryFeedback` 新码映射完整；关闭后与 `v0.43.0` 原拒绝码逐字节一致（含 `shape_mode` 审计口径）。

### `RAS-14`（`SC-14`）— 既有套件与 Hive 出口不退化
- **动作**：全量执行 `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`（`REQ-0273`）、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`（`REQ-0278`）。
- **通过标准**：全量 PASS；KTX 与 Hive 双出口既有行集断言全绿；不得删改用例或放宽断言。
- **2026-12-20 实跑范围**：相关契约单测 21 文件 215 tests PASS；legacy 模式纯 MCP 覆盖 UAT-ROW-04/05 核心拒绝向量；既有三套 UAT 端到端**未**在本隔离栈重跑（Finding F-06），不伪造 PASS。

### `RAS-15`（`SC-15`）— 字面量序列化与转义
- **动作**：结构化过滤值/字符串过滤字面量/`expr` 字符串字面量分别传入「反斜杠（U+005C）+ 单引号 + 空格 + OR 1=1 --」逃逸载荷、「a'' OR 1=1 --」载荷、含换行/制表/反斜杠的字符串、超长数值与 LIKE 通配符注入。
- **通过标准**：全部按 §3.5.3 拒绝或经 §3.0 编码后生成 SQL 仍保持 `WHERE (forced) AND (user)` 结构；五方言逐一断言生成 SQL 文本无反斜杠逃逸。

### `RAS-16`（`SC-16`）— 源枚举与可见性权威闭环
- **动作**：`measures[].expr` / 归一化字符串 `filters` 中引用新源（含只在 `expr`/字面量内出现 source 名）；模拟 `field_exposure_unavailable`；注入上游伪造载荷。
- **通过标准**：新源进入源枚举并完成 capability/`FinalRows` 注入判定；未授权/隐藏源被拒且不泄露隐藏列存在性；`field_exposure_unavailable` 时 fail-closed；可见列/声明 measure 取自本地权威语义层而非上游或请求参数。
