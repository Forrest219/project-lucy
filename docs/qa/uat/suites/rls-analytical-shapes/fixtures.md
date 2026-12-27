# UAT-SUITE-RLS-ANALYTICAL-SHAPES 夹具定义（Fixtures）

> 所属套件：[UAT-SUITE-RLS-ANALYTICAL-SHAPES](./suite.md) · 夹具分级：`lean`（见 `docs/qa/uat/scale-baseline.md` §0）

---

## 1. 运行环境

- **基础栈**：单机隔离 Docker compose 演示栈（独立端口与独立临时配置目录，严禁复用生产或共享测试实例）。
- **引擎覆盖**：RDS-MySQL、RDS-PG、Hive、Doris、StarRocks 五类运行时方言各一条代表性连接；KTX 出口与 Hive 分流出口均需可执行。
- **收尾要求**：测试结束后执行 `docker compose down`（保留命名卷，不加 `-v`）。
- **夹具档**：`lean`；小批量专属夹具自建、跑后清理；禁止抬到 `scale`／`target-3m`／`target-10k`，禁止用 lean 结果回填规模 PASS。

---

## 2. 身份与策略夹具

| 夹具 ID | 身份类型 | 角色策略 | Agent `constraints` | `FinalRows` | 预期工具/数据范围 |
|---|---|---|---|---|---|
| `ID-SCOPED-ROLE` | 角色受限用户 | `row_access: scoped`（`region = 'East'`） | 无 | `region = 'East'`（`≠ TRUE`） | 可查受保护源的 `East` 行；`Southwest` 返 0 行；隐藏列 `margin_secret` 不可见 |
| `ID-UNRESTRICTED` | 全量用户 | `row_access: all` | 无 | `TRUE` | 零回归基线，保持完整元数据与全区行访问 |
| `ID-UNAUTH-SRC` | 越权探针用户 | 未授予目标连接/表或未授予 `lucy_query` | 无 | 受限 | 调用未授权连接/表/工具按既定鉴权拒绝 |

---

## 3. 语义层与方言矩阵夹具

1. **语义层夹具**：`orders`（受保护事实表，含隐藏列 `margin_secret`）、`dim_channel`（无行限维度表，`relationship: many_to_one`）、`orders_archive`（第二张受保护表，用于 Mode B）；`joins` 显式声明等值连接边。
2. **方言夹具（`DIALECT-*`）**：RDS-MySQL、RDS-PG、Hive、Doris、StarRocks 各一条只读连接；方言能力矩阵以 `webui/server/proxy/__fixtures__/dialect-matrix.json` 为单一事实源，逐格断言「支持 → 放行 / 不支持或未证明 → 方言不支持码」。
3. **标识符夹具**：大小写变体、反引号、双引号、限定名（`source.col`）与隐藏列名变体，用于验证 INV-02 与不可区分拒绝。

---

## 4. 注入与故障夹具

| 夹具 ID | 注入内容 | 预期结果 |
|---|---|---|
| `INJ-EXPR-*` | 子查询、注释、分号、`OVER ()`、`SLEEP(1)`、`REGEXP_EXTRACT`、嵌套聚合、`FILTER (WHERE ...)`、`$tag$...$tag$`、`::` 转换 | 零下游转发拒绝（`measures_expr_unsafe_on_scoped`） |
| `INJ-EXPR-LIMIT` | 超 512 字符、深度 > 8、token > 128、括号 > 16、`IN` > 32、`GREATEST` > 8、`ROUND` 越界、超 32 字符数值、`expr` > 10 | 复杂度上限 fail-closed |
| `INJ-TREE-*` | 空逻辑组、深度 > 3、叶子 > 20、非法 `op`、`is_null` 带值、`in` 空/超 32、混合键、`expr`/`sql`/`not` 键 | 返回 `filters_tree_unsafe_on_scoped` 或 `row_policy_query_shape_forbidden` |
| `INJ-STR-*` | `1=1`、`TRUE`、子查询、函数调用、列比列、注释、分号、`NOT (...)`、未限定多源字段、超 512 字符、超 token/括号深度 | 返回 `filters_string_unsafe_on_scoped` |
| `INJ-JOIN-*` | ≥3 受保护表、`LEFT`/`RIGHT`/`FULL`/`CROSS`、未声明临时 join、自连接/别名复用、非等值 `on`、隐藏 `on` 列、`relationship` 非唯一 | 返回 `row_policy_query_shape_forbidden` |
| `INJ-LITERAL-*` | 反斜杠（U+005C）+ 单引号 + 空格 + `OR 1=1 --`、`a'' OR 1=1 --`、换行/制表/反斜杠、超长数值、LIKE 通配符注入 | 返回 `filters_literal_unsafe_on_scoped` 或经 §3.0 编码后保持 `WHERE (forced) AND (user)` |
| `INJ-SOURCE-*` | 只在 `expr`/字面量内出现的 source 名、未授权源、隐藏源、`field_exposure_unavailable`、上游伪造载荷 | 源枚举与可见性权威闭环 fail-closed；不泄露隐藏列存在性 |
| `FLAG-*` | 四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 全关/单开组合 | 全关时与 `v0.43.0` 逐字节等价；未证明时对应能力 fail-closed |

---

## 5. 夹具复用策略

- 五方言连接与合成语义源为小批量专属夹具，按套件自建、跑后清理。
- 既有行权限三套件（`UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`）的夹具与跑次直接复用，不复制第二套口径。
- 万表／3m 规模不在本套件范围；若未来需要，先 `check` 并复用本机 Docker／OrbStack named volume，禁止默认重灌。
