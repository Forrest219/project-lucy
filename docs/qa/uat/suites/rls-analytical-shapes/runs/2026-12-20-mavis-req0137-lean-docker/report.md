# UAT-SUITE-RLS-ANALYTICAL-SHAPES — 2026-12-20-mavis-req0137-lean-docker

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0137 RLS 受保护表分析型查询形态受控扩展 UAT 跑次报告（隔离 lean Docker、五方言、纯 MCP） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | MiniMax Code（UAT / S5 收口） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../../../../../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md) · [Plan v1.2](../../../../../../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md) · [suite](../../suite.md) · [cases](../../cases.md) · [fixtures](../../fixtures.md) · [证据台账](../../../../../../access-control/evidence-scoped-analytical-shapes.md) |
| 适用范围 | 隔离 Docker lean；纯 MCP（无 WebUI 必做臂）；**S5｜功能合同收口**（PASS WITH FINDINGS）；≠ 可上线；≠ 发布取证 |
| 输出位置 | `docs/qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/test-req0137-s5-closure` |
| 分支 | `test/req0137-s5-closure`（基于 `main` `6ad88bcbb22a0ebffa91d72a75ac23245ebbd261`） |
| 候选 SHA | `6ad88bcbb22a0ebffa91d72a75ac23245ebbd261` |
| 工作树脏 | 是（镜像构建时 `LUCY_GIT_DIRTY=1`；本轮 UAT 修复在提交前已入镜像，修复集在同一分支随后落盘，见 Finding F-04） |
| Lucy 版本 | `0.43.0`；打包 KTX `@kaelio/ktx@0.16.0`（`/api/health` `gitSha=6ad88bcb…`、`gitDirty=true`、`status=degraded` 系既有夹具身份 `req0137_unauth` 降级，见 F-07） |
| 候选镜像 | `project-lucy:req0137-uat` · `sha256:17ec918cb28462a510e437f5fbb92984376ef9bfd014b420792c652c12dc0baf`（linux/arm64，第 3 次重建，`2026-12-20T01:34:49+08:00`）；重建预算 3/3 |
| Compose | `deploy/compose/docker-compose.req0137-uat.yml` · project `lucy-req0137-uat` |
| 入口 | WebUI `http://127.0.0.1:55147` · Public MCP `http://127.0.0.1:57947/mcp` |
| 五方言连接 | RDS-MySQL `mysql-uat`（51347，mysql:8.4）· RDS-PG `pg-uat`（51348，postgres:16-alpine）· Hive `hive-hs2`（55137，apache/hive:4.0.0 HS2）· Doris `doris-uat`（18047/19047，selectdb/doris.fe-ubuntu:2.0.14）· StarRocks `starrocks-uat`（59047，starrocks/allin1-ubuntu:3.3.3） |
| 档位 | **lean**（最低充分档）；复用同一隔离栈命名卷 `lucy-req0137-data`／`doris-*`／`starrocks-*`（首次供给后未重灌） |
| 夹具 | [fixtures.md](../../fixtures.md)；供给记录 `provision.json`（Hive 三表 `orders`／`dim_channel`／`orders_archive` 同步、启用并导入覆盖为 `lucy_hive_uat_*`） |
| 收尾 | 2026-12-20 已执行 `docker compose -f deploy/compose/docker-compose.req0137-uat.yml -p lucy-req0137-uat down`（保留命名卷，**不加** `-v`），见 §8 |

## 1. 总判定

**PASS WITH FINDINGS**（开发台阶段 **S5｜功能合同收口**；≠ 可上线；≠ 发布取证）。

三种模式实跑共 **109 条纯 MCP 断言全 PASS、0 FAIL、0 BLOCKED**：legacy（全关，v0.43.0 等价基线）10/10、partial（开关开 + Phase 0 未证明，fail-closed）9/9、enabled（开关 + Phase 0 A/B/C/D 全开）90/90。UAT 暴露的 4 项产品/规格缺陷均已在同一分支修复并随第 3 次镜像生效（§4）；保留 Finding 见 §7，不阻塞功能合同 S5，但需评审裁定或后续跟进。

| 模式 | 容器环境（4 Kill-Switch / 4 Phase0） | 命令 | 结果 | 证据 |
|---|---|---|---|---|
| legacy | 全 `false` | `node scripts/uat/req0137-rls-analytical-shapes/run-uat.mjs --mode legacy` | **10/10 PASS**，0 FAIL，0 BLOCKED | `run-legacy.json` |
| partial | 4 开关 `true` / 4 Phase0 `false` | `node scripts/uat/req0137-rls-analytical-shapes/run-uat.mjs --mode partial` | **9/9 PASS**，0 FAIL，0 BLOCKED | `run-partial.json` |
| enabled | 4 开关 `true` / 4 Phase0 `true` | `node scripts/uat/req0137-rls-analytical-shapes/run-uat.mjs --mode enabled` | **90/90 PASS**，0 FAIL，0 BLOCKED | `run-enabled.json` |

> 跑次时间（UTC）：enabled `2026-12-19T17:35:33Z`、partial `17:35:51Z`、legacy `17:36:06Z`（均晚于镜像构建完成 `17:34:49Z`；同一镜像仅切换环境变量后 `--force-recreate` 执行，未重建镜像）。

## 2. 单测与类型检查（本地，非沙箱）

| 批次 | 范围 | 结果 |
|---|---|---|
| TypeScript | `cd webui && npm run typecheck` | exit 0 |
| RLS 分析形态与 Hive 对齐 | 12 文件：`scoped-sql-literal`／`scoped-expr-guard`／`scoped-filter-guard`／`scoped-multi-source-join`／`dialect-matrix`／`row-policy-ac-p1`／`rls-analytical-reject-codes-and-explain`／`p1-hive-rls-analytical-parity`／`p1-hive-row-policy`／`p1-hive-ast-check`／`p1-hive-compile-chain`／`req0273-hive-detail-and-doubles` | **Test Files 12 passed · Tests 94 passed** |
| 既有三套行权限契约单测 | 9 文件：`mcp-proxy-row-policy-by01-by18`／`req-0278-row-policy-scoped-metadata`／`req0273-row-policy-sql`／`p1-hive-compile-bridge`／`p1-hive-source-closure`／`p1-row-policy-closure`／`p1-row-policy-reconciliation`／`row-policy-audit`／`p1-row-policy-templates` | **Test Files 9 passed · Tests 121 passed** |

## 3. 逐用例结果（enabled 模式 90 探针；legacy/partial 另记）

| 用例 | 探针数 | 判定 | 实测摘要 |
|---|---|---|---|
| `RAS-R0` | 5（enabled 4 + legacy 基线 1） | **PASS** | `ID-UNRESTRICTED` `lucy_catalog`／`lucy_read_source`／`lucy_freshness`（`metadata_only`）／`lucy_query` 三区真值 `East=650/Southwest=900/Northeast=600` 无退化 |
| `RAS-01` | 6 | **PASS** | `SUM(amount)` 分组 `East=650`；`COUNT(DISTINCT order_id)=3`；比率 `SUM(profit)/NULLIF(SUM(sales),0)=0.0923076923`；非聚合负控拒 `measures_expr_unsafe_on_scoped`；MySQL 与 Hive 的 `APPROX_COUNT_DISTINCT` 均按矩阵 fail-closed 拒 `measures_expr_function_unsupported_on_dialect`（`shape_mode=deny:expr_dialect_unsupported`） |
| `RAS-02` | 6 | **PASS** | MySQL `SUM(CASE WHEN …)=350`、`ROUND(AVG(CAST AS DECIMAL(18,2)))=216.67`、`SUM(IF(…))=350`、`COUNT(DATE_FORMAT(order_date,'%Y-%m'))=3`；PG `SUM(IF(…))` 与 `MAX(DATE_FORMAT(…))` 拒方言不支持码（后者 `shape_mode=deny:expr_dialect_unsupported`） |
| `RAS-03` | 8 | **PASS** | subquery／semicolon／window `OVER`／`SLEEP`／nested aggregate／`::INT`／dollar tag／`FILTER WHERE` 全部拒 `measures_expr_unsafe_on_scoped`（`shape_mode=deny:expr_unsafe`） |
| `RAS-04` | 6 | **PASS** | 隐藏列 `margin_secret` 明文／反引号／双引号／大写四变体全部拒；隐藏列与未知列 `codeSet` 与脱敏文案完全一致（`sameCodes=true`、`sameMasked=true`）；`lucy_explain_query` 对两类列不可区分（`explainSame=true`） |
| `RAS-05` | 2（MCP 子集；其余由单测覆盖） | **PASS** | 超 512 字符与 11 条 `expr` 均拒 `measures_expr_unsafe_on_scoped` |
| `RAS-06` | 4 | **PASS** | OR 树（A/B）`East=650`（`shape_mode=filters_tree`）；嵌套 AND(OR)+status=paid `East=350`；`not_in` refund `East=300`；`like 'Ea%'` `East=650`；出站 SQL 见 §5 Phase 0A |
| `RAS-07` | 10 | **PASS** | OR 旁路 Southwest/Northeast **0 行**；`expr`／`sql`／`not` 键拒 `row_policy_query_shape_forbidden`；空组／深度 >3／21 叶子／非法 `op`／隐藏列／未知列均拒 `filters_tree_unsafe_on_scoped` |
| `RAS-08` | 10 | **PASS** | 合法字符串与 `where` 别名归一结果一致 `East=550`（`shape_mode=filters_string_normalized`）；`1=1 OR`／子查询／注释／隐藏列／未知列／列比列／`NOT (…)`／超 512 字符均拒 `filters_string_unsafe_on_scoped` |
| `RAS-09` | 1 | **PASS** | Mode A：`orders × dim_channel` 分组 `Alpha=400/Beta=250`（`shape_mode=join_mode_a`）；出站 SQL 见 §5 Phase 0C（F-03） |
| `RAS-10` | 1 | **PASS** | Mode B：`orders × orders_archive` 双源强制谓词，结果 `orders=400 / archive=400`（East/East 交集，`shape_mode=join_mode_b`）；出站 SQL 见 §5 Phase 0C（F-02） |
| `RAS-11` | 6 | **PASS** | `joins`／`join`／`having`（`REQ-0285` 开关关）／`subquery`／`from`／`groupBy` 全部拒绝，零下游转发 |
| `RAS-12` | 15 | **PASS** | 五方言 `SUM(sales)=650`；PG/Hive 方言不支持项正确拒码；Doris/StarRocks `COUNT(DATE_TRUNC('month', order_date))=3` 且 `shape_mode=expr_ast`；Doris/StarRocks `DATE_TRUNC(order_date,'month')` 列在前拒绝 `measures_expr_unsafe_on_scoped`（`shape_mode=deny:expr_unsafe`）；Doris `SUM(IF(DATE_FORMAT(order_date,'%Y-%m')='2026-03', amount,0))=300`；PG/Doris/StarRocks Mode A `Alpha=400/Beta=250`；Hive 出口简单查询 `East=650` |
| `RAS-13` | 3（enabled）+ 5（legacy） | **PASS** | `lucy_explain_query` 合法受控 `expr` 返回 `wouldDeny=false shape_mode=expr_ast`；拒绝优先级 `filters` 先于 `expr`、字面量先于语法；legacy 下 `measures_expr_forbidden_on_scoped`／`filters_string_forbidden_on_scoped`／`row_policy_query_shape_forbidden`／双受保护表拒均与 v0.43.0 一致（`shape_mode=legacy_denied`）；partial 下 OR 树／OR 串／Mode A／Mode B fail-closed 且受控 `expr` 仍 `East=650` |
| `RAS-14` | 21 单测文件 / 215 tests + legacy 纯 MCP | **PASS（范围见 §6）** | 相关契约单测全绿；legacy 模式纯 MCP 覆盖 UAT-ROW-04/05 核心拒绝向量；**既有三套行权限 UAT 未在本隔离栈端到端重跑**（Finding F-06） |
| `RAS-15` | 5 | **PASS** | 树值反斜杠逃逸载荷／换行／字符串反斜杠／超长数值均拒 `filters_literal_unsafe_on_scoped`；`like '%paid%'` 仍限 East `350` 且 SQL 保持 `WHERE (orders.region='East') AND orders.status LIKE '%paid%'` |
| `RAS-16` | 3 | **PASS** | `expr`／字符串过滤引用 ghost source 分别拒 `table_forbidden`（ACL 能力门先于形状守卫）与 `filters_string_unsafe_on_scoped`；`req0137_unauth` 身份被拒（`role_resolution_failed`，夹具身份） |

## 4. 本轮 UAT 暴露并修复的产品缺陷

| # | 现象 | 根因 | 修复（同一分支，第 3 次镜像生效） | 复验 |
|---|---|---|---|---|
| 1 | Hive `measures[].expr` 裸列在 Hive 出口误报 `measures_expr_unsafe_on_scoped`（列不可见） | `inferSingleSourceQueryArgs` 的 `qualifySqlExpr` 对不在 `SQL_WORDS` 的函数名整条 expr 原样返回；Hive 源闭包含 `orders` + 无行限 `dim_channel` 两个物理源，旧代码仅在单物理源时设 `defaultSource`，导致 AST 列绑定无默认源 | `webui/server/hive/production-context.ts`：优先用请求显式 `source` 映射为 `defaultSource`；expr 请求构造 `buildRlsGuardContext` 权威可见列（语义层 − field-exposure − Hive closure hidden），guard 失败在开关/Phase 0D 成立时直接 fail-closed；`mcp-proxy.ts`：`predefinedMeasuresOnly` 仅在 `exprEnabled && phase0DProven && 含 expr` 时置 false，Hive 信封将 `invalid_arguments:lucy_query:*` 原文透给反馈分类（公开 `reason` 仍折叠） | enabled RAS-01/RAS-12 均 PASS |
| 2 | Doris/StarRocks `COUNT(DATE_TRUNC(order_date,'month'))` 生成 `COUNT(DATE('month'))` 返回 0（静默误编译） | KTX/sqlglot 规范形为 `DATE_TRUNC(unit, x)`（单位在前）；列在前形态被误编译，且矩阵未冻结参数顺序校验 | `scoped-expr-guard.ts`：新增 `DATE_TRUNC_UNITS` 白名单（year/quarter/month/week/day/hour/minute/second，大小写不敏感），要求首参为白名单内字符串字面量，否则按 Priority #9 拒 `date_trunc_requires_literal_unit_first`（→ `measures_expr_unsafe_on_scoped`）；`dialect-matrix.test.ts` 新增冻结用例 | Doris/StarRocks 单位在前返回 3、列在前拒绝、Doris `DATE_FORMAT` 值语义 300，均 PASS |
| 3 | Hive（HS2 4.0）`APPROX_COUNT_DISTINCT` 矩阵标「支持」：显式限定列后编译通过但上游执行失败 `hive_jdbc_internal`（`upstreamMayHaveExecuted=true`） | 矩阵 Hive 单元格为 `supported` 无实证支撑；HS2 4.0 实测无法承载该函数 | fail-closed 回填：`dialect-matrix.json` `APPROX_COUNT_DISTINCT.hive="unsupported"`；Spec §3.4.1 B 组行与 SC-01 同步；`dialect-matrix.test.ts` 新增五方言 fail-closed 断言；runner 探针改为期望 `measures_expr_function_unsupported_on_dialect` | enabled RAS-01 Hive 探针 PASS（`shape_mode=deny:expr_dialect_unsupported`） |
| 4 | 探针/规格对齐项（非产品缺陷）：`COUNT(DISTINCT fn(...))` 按 v1.1 规格仅允许单列 `COUNT(DISTINCT x)`；ghost source 先被 ACL 能力门拒 `table_forbidden`；PG `DATE_FORMAT` 改由 `MAX(DATE_FORMAT(...))` 触发方言不支持码；超长数值字面量预检经字符串过滤路径验证 | — | runner 探针按规范口径调整（`scripts/uat/req0137-rls-analytical-shapes/run-uat.mjs`），未放宽任何安全断言 | 对应探针全 PASS |

> 历史底账：第 2 次镜像我方 enabled 为 85 PASS / 3 FAIL（`RAS-01 Hive APPROX`、`RAS-12 doris/starrocks DATE_TRUNC`）；第 1 次镜像另有 Hive 出口引号/字面量与 `where` 归一相关失败，已在修复后清零。第 3 次镜像 90/90 PASS。

## 5. Phase 0A–0D 实证（enabled 模式，审计 `generated_sql` 原文）

| 阶段 | 实证点 | 证据（审计 SQL 文本／结果） |
|---|---|---|
| **0A** 外层括号与 wire 形态 | 结构化 OR 树 | `SELECT orders.region AS region, SUM(orders.sales) AS total_sales FROM lucy_uat.orders AS orders WHERE (orders.region = 'East') AND (orders.channel = 'A' OR orders.channel = 'B') GROUP BY orders.region ORDER BY 1 LIMIT 100` → `East=650` |
| **0A** | 字符串过滤归一化为括号化树 | `WHERE (orders.region = 'East') AND (orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B'))` → `East=550`（`filters` 与 `where` 别名一致） |
| **0B** 字面量转义 | 反斜杠/换行/超长载荷 | 4 条逃逸载荷全部零转发拒 `filters_literal_unsafe_on_scoped`；LIKE 保留用户通配符且强制谓词外层不退化：`WHERE (orders.region = 'East') AND orders.status LIKE '%paid%'` → `East=350` |
| **0C** 多表 join 实证 | Mode A `orders × dim_channel` | `SELECT dim_channel.channel_name AS channel_name, SUM(orders.sales) AS total_sales FROM lucy_uat.dim_channel AS dim_channel LEFT JOIN lucy_uat.orders AS orders ON dim_channel.channel = orders.channel WHERE (orders.region = 'East') GROUP BY dim_channel.channel_name ORDER BY 1 LIMIT 100` → `Alpha=400, Beta=250` |
| **0C** | Mode B `orders × orders_archive` 双源强制谓词 | `SELECT SUM(orders.amount) AS total_amount, SUM(orders_archive.amount) AS archive_amount FROM lucy_uat.orders AS orders LEFT JOIN lucy_uat.orders_archive AS orders_archive ON orders.order_id = orders_archive.order_id WHERE (orders.region = 'East') AND (orders_archive.region = 'East') LIMIT 100` → `orders=400`、`archive=400`（East 交集） |
| **0D** Hive 出口 | 简单受控查询与方言矩阵 | Hive 出口（`hive-hs2` `lucy_hive_uat_orders`）：分组 `East=650`；`MAX(DATE_TRUNC('MONTH', order_date))` 拒 `measures_expr_function_unsupported_on_dialect`（`shape_mode=deny:expr_dialect_unsupported`）；`APPROX_COUNT_DISTINCT(uid)` fail-closed 同上；Hive 出口 expr 的 `predefinedMeasuresOnly` 仅在开关 + Phase 0D + 含 expr 时放开 |
| **版本锁** | `@kaelio/ktx` | 打包 `0.16.0`，与 [KTX 强制谓词实证](../../../../../../access-control/evidence-ktx-forced-filters.md) 记录一致（CI `lint:ktx-rls-lock`） |

## 6. RAS-14 回归范围与证据

- 相关契约单测：**21 文件 / 215 tests PASS**（§2 两批：12/94 + 9/121）；覆盖 `scoped-*` 五方言/过滤树/字符串过滤/多源 join/字面量、`row-policy-ac-p1`（`BY-01…BY-18`）、`rls-analytical-reject-codes-and-explain`、Hive `row-policy`/`ast-check`/`compile-chain`/`compile-bridge`/`source-closure`/`rls-analytical-parity`、`req0273-*` 与 `req-0278-*` 契约。
- legacy 模式纯 MCP：`measures_expr_forbidden_on_scoped`／`filters_string_forbidden_on_scoped`／`row_policy_query_shape_forbidden`（含一次点名两张受保护表 = UAT-ROW-04 合同向量）与 explain `wouldDeny=false` 均与 v0.43.0 一致。
- **未执行**：既有三套行权限 UAT（`UAT-SUITE-ROW-POLICY`／`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`／`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`）在本隔离栈的端到端复跑（其夹具与跑次绑定 demo 栈，未在本栈重建）；按 Finding F-06 诚实登记，不伪造 PASS。

## 7. 保留 Finding（不阻塞功能合同 S5；需评审裁定或后续跟进）

| ID | 摘要 | 影响／处置 |
|---|---|---|
| **F-01** | `mip linked` 仅完成文档关联：本轮未执行 UAT-MIP 性能实测，不主张问数暖态性能通过 | 关联表见下；性能取证仍归发布候选 MIP 门禁 |
| **F-02** | Mode B 语义层边（`many_to_one`）由 KTX 编译为 `LEFT JOIN`（非 Spec §3.3.3 字面 `INNER JOIN`）；双源强制谓词在 WHERE 层将结果收敛到交集（400/400），安全不变量 INV-01/INV-04 成立 | 规范文本未放宽；是否收紧为字面 INNER 或修订 §3.3.3 待评审裁定；本轮不改代码、不重建 |
| **F-03** | Mode A 出站 SQL 中 KTX 将 `dim_channel` 置于 LEFT JOIN 左表（`dim_channel LEFT JOIN orders`），与 Spec §3.3.2 字面「F 在左表」不一致；强制谓词 `(orders.region = 'East')` 过滤后结果 `Alpha=400/Beta=250` 正确 | 同上，登记待评审；夹具维度无孤立行，未观察到结果偏差 |
| **F-04** | 镜像以 `gitDirty=true` 构建（UAT 修复在提交前入镜像）；候选 SHA 为 `6ad88bcb…` + 工作树 diff | 修复集在同一分支 `test/req0137-s5-closure` 同批提交；需发布候选重新构建干净镜像复核 |
| **F-05** | Hive 夹具 overlay 未置 hidden（closure `hiddenColumnsBySourceName` 全为空数组，语义层未标 hidden），Hive 出口隐藏列投影未在本轮断言 | 预存夹具/暴露配置事实，非本轮回归；隐藏列同码同文案断言已在 MySQL 侧（RAS-04）实测通过 |
| **F-06** | RAS-14 的既有三套行权限 UAT 端到端未在本隔离栈复跑（改由 21 文件 215 tests + legacy 纯 MCP 等价探针覆盖） | 不伪造 PASS；如需完整回归，另开栈复跑三套并落盘 |
| **F-07** | `/api/health` `status=degraded`（`degradedAgents=["req0137_unauth"]`、`ktxRuntime.ready=false`）；`req0137_unauth` 为故意越权夹具身份；`bundledKtxVersion=0.16.0` 在 proxy 进程内运行 | 既有夹具配置事实，不阻塞纯 MCP 断言；`RAS-16` 越权身份被拒符合预期 |

| UAT-MIP 关联 | 说明 |
|---|---|
| [UAT-MIP pr](../../../mcp-inquiry-performance/suite.md) | `mip linked`：关联 MIP 套件文档；本轮**未执行** `UAT-MIP pr` 性能跑次（F-01），不主张性能通过 |

## 8. 收尾

- 证据冻结：`run-legacy.json`／`run-partial.json`／`run-enabled.json`／`provision.json` 已随本报告落盘；审计明细可由 `docker cp lucy-req0137-uat-lucy-1:/data/lucy/.ktx-ui/audit.sqlite` 复取（未入库 7.4 MB 的 sqlite 库本身）。
- 收尾命令（已执行，2026-12-20）：`docker compose -f deploy/compose/docker-compose.req0137-uat.yml -p lucy-req0137-uat down`（保留命名卷，不加 `-v`）；执行后 `docker ps -a` 无 `lucy-req0137-uat-*` 残留容器，7 个命名卷（`lucy-req0137-uat_*`）保留。
