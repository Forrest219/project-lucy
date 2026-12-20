# REQ-0137 受限行权限受控分析查询形态证据台账

- **对应规格**：`docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md`（v1.2）
- **对应实施计划**：`docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md`（v1.2）
- **隔离开发分支**：`feat/req0137-rls-analytical-shapes`
- **构建与实测边界**：2026-12-20 按委托人 S5 授权完成隔离 Docker `lean` 五方言栈（MySQL 8.4／PostgreSQL 16／Apache Hive 4.0.0 HS2／Doris 2.0.14／StarRocks 3.3.3）纯 MCP 端到端 UAT 与 Phase 0A–0D 实证，镜像重建 3/3 次用满，跑后 `docker compose down` 保留命名卷；UAT 判定 **PASS WITH FINDINGS**（见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)）。

## 1. Kill-Switches 与 Phase 0 证明标志默认态

全部 4 个功能 Kill-Switch 与 4 个 Phase 0 证明标志默认均为 `false`（逐请求读取环境变量，支持单测注入）：

| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `LUCY_RLS_CONTROLLED_EXPR_ENABLED` | `false` | 受控 `measures[].expr` 白名单 AST 守卫 |
| `LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED` | `false` | 受控 `and`/`or` 过滤树规范化 |
| `LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED` | `false` | 受控字符串 `filters` 规范化 |
| `LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED` | `false` | 受控多源语义 JOIN（Mode A / Mode B） |
| `LUCY_RLS_PHASE0_A_PROVEN` | `false` | Phase 0A 外层括号 / wire 形态 / KTX 版本锁证明 |
| `LUCY_RLS_PHASE0_B_PROVEN` | `false` | Phase 0B 五引擎字面量转义证明 |
| `LUCY_RLS_PHASE0_C_PROVEN` | `false` | Phase 0C 语义 JOIN 类型方向与双规范前缀证明 |
| `LUCY_RLS_PHASE0_D_PROVEN` | `false` | Phase 0D Hive 出口一致性证明 |

全开关关闭时，行为与 `v0.43.0` 拒绝码保持字节级等价（SC-13 已通过本地单测验证）。

## 2. 已完成的本地自动化验证（无 Docker）

| 验证项 | 测试文件 | 覆盖场景 | 状态 |
|---|---|---|---|
| 统一字面量序列化与三处收口 | `webui/server/proxy/scoped-sql-literal.test.ts` | 5 方言归一化、字面量词法预检、Phase 0B 门控、`CanonicalFilterTree` 外层括号编译 | PASS（本地单测） |
| 度量表达式 AST 守卫与五方言矩阵 | `webui/server/proxy/scoped-expr-guard.test.ts`、`webui/server/proxy/dialect-matrix.test.ts` | 白名单词法/递归下降 AST、可见列绑定、隐藏列与未知列同码拒绝、优先级 #9 > #10、Group A/B 方言矩阵 | PASS（本地单测） |
| 过滤树与字符串过滤规范化 | `webui/server/proxy/scoped-filter-guard.test.ts` | 嵌套 `and`/`or`、深度/叶子限额、受控字符串过滤、Phase 0A/0B 门控、Priority #5 字面量预检 | PASS（本地单测） |
| 多源受控 JOIN Mode A/B 与双强制谓词 | `webui/server/proxy/scoped-multi-source-join.test.ts`、`webui/server/__tests__/row-policy-ac-p1.test.ts` | SC-09/10/11/16、双源强制谓词、跨连接/自连接/超源拒绝、`BY-11` 向后兼容 | PASS（本地单测） |
| Hive 出口一致性与 Phase 0D 门控 | `webui/server/__tests__/p1-hive-rls-analytical-parity.test.ts`、`p1-hive-row-policy.test.ts`、`p1-hive-ast-check.test.ts`、`p1-hive-compile-chain.test.ts` | Phase 0D 关闭保底 v0.43.0、开启后 `CanonicalFilterTree`/方言矩阵/双强制谓词/矛盾检测 | PASS（本地单测） |
| 新拒绝码、优先级、Kill-Switch 与 `shape_mode` | `webui/server/__tests__/rls-analytical-reject-codes-and-explain.test.ts` | SC-12..16、`inquiry-feedback.ts` 5 个新 `input` 拒绝码、`lucy_explain_query` 本地诊断 | PASS（本地单测） |
| TypeScript 全量类型检查 | `cd webui && npm run typecheck` | 全仓库服务端与前端类型一致 | PASS |

## 3. 隔离 Docker lean 五方言 UAT 与 Phase 0 实测（2026-12-20）

| 项 | 证据 |
|---|---|
| 候选镜像 | `project-lucy:req0137-uat` · `sha256:17ec918cb28462a510e437f5fbb92984376ef9bfd014b420792c652c12dc0baf`（第 3 次重建，`2026-12-20T01:34:49+08:00`；`gitDirty=true`，见 Finding F-04） |
| 三模式纯 MCP 跑次 | legacy **10/10**、partial **9/9**、enabled **90/90** 全 PASS（0 FAIL／0 BLOCKED）；证据 `runs/2026-12-20-mavis-req0137-lean-docker/run-{legacy,partial,enabled}.json` 与 `provision.json` |
| Phase 0A（外层括号化 / wire 形态） | 结构化 OR 树出站 `WHERE (orders.region = 'East') AND (orders.channel = 'A' OR orders.channel = 'B')`；字符串 `filters` 归一化 `WHERE (orders.region = 'East') AND (orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B'))` → `East=550` |
| Phase 0B（字面量转义矩阵） | 4 条逃逸载荷零转发拒 `filters_literal_unsafe_on_scoped`；LIKE 保留用户通配符且强制谓词外层不退化：`WHERE (orders.region = 'East') AND orders.status LIKE '%paid%'` → `East=350` |
| Phase 0C（语义 join / 双源谓词） | Mode A `dim_channel LEFT JOIN orders ... WHERE (orders.region = 'East')` → `Alpha=400/Beta=250`；Mode B `orders LEFT JOIN orders_archive ... WHERE (orders.region = 'East') AND (orders_archive.region = 'East')` → `orders=400/archive=400`（East 交集；字面差异见 F-02/F-03） |
| Phase 0D（Hive 分流出口） | `lucy_hive_uat_orders` 分组 `East=650`；`DATE_TRUNC` 与 `APPROX_COUNT_DISTINCT` 均拒 `measures_expr_function_unsupported_on_dialect`（`shape_mode=deny:expr_dialect_unsupported`） |
| KTX 版本锁 | 打包 `@kaelio/ktx@0.16.0`，与 [KTX 强制谓词实证](evidence-ktx-forced-filters.md)一致 |

### 3.1 本轮 UAT 暴露并修复的缺陷（同一分支，第 3 次镜像生效）

1. **Hive 出口 `measures[].expr` 默认源缺失**（误报列不可见）：`hive/production-context.ts` 优先用请求显式 `source` 作为 `defaultSource`，expr 请求构造 `buildRlsGuardContext` 权威可见列；`mcp-proxy.ts` `predefinedMeasuresOnly` 仅在 `exprEnabled && phase0DProven && 含 expr` 时放开，Hive 信封透传 `invalid_arguments:lucy_query:*` 供反馈分类。
2. **`DATE_TRUNC` 参数顺序误编译**（Doris/StarRocks `COUNT(DATE('month'))` 返回 0）：`scoped-expr-guard.ts` 新增 `DATE_TRUNC_UNITS` 白名单并要求首参为字面量单位，列在首参按 Priority #9 拒 `date_trunc_requires_literal_unit_first`；Spec §3.4.1 B 组冻结规范形。
3. **Hive `APPROX_COUNT_DISTINCT` 矩阵回填**：HS2 4.0 编译可通过但上游 `hive_jdbc_internal` 执行失败，`dialect-matrix.json` Hive 单元格改 `unsupported`，Spec §3.1.1／§3.4.1／SC-01 同步，五方言该函数全部 fail-closed。
4. **探针/规格对齐项**（非产品缺陷）：`COUNT(DISTINCT fn(...))` 仅允许单列；ghost source 先被 ACL 能力门拒 `table_forbidden`；PG `DATE_FORMAT` 由 `MAX(DATE_FORMAT(...))` 触发；超长数值字面量经字符串过滤路径验证。

### 3.2 保留 Finding（不阻塞功能合同 S5；需评审裁定或后续跟进）

- **F-01** `mip linked` 仅文档关联，未执行 `UAT-MIP` 性能跑次（不主张问数暖态性能通过）。
- **F-02** Mode B 语义层 `many_to_one` 边由 KTX 编译为 `LEFT JOIN`，非 Spec §3.3.3 字面 `INNER JOIN`；双源强制谓词使结果收敛到交集（400/400），INV-01/INV-04 成立。规范文本未放宽，待评审裁定。
- **F-03** Mode A 出站 SQL 为 `dim_channel LEFT JOIN orders`，与 Spec §3.3.2 字面「F 在左表」不一致；强制谓词过滤后结果正确（`Alpha=400/Beta=250`）。
- **F-04** 镜像以 `gitDirty=true` 构建（UAT 修复在提交前入镜像）；发布候选须重新构建干净镜像复核。
- **F-05** Hive 夹具 overlay `hiddenColumnsBySourceName` 全空，Hive 出口隐藏列投影本轮未断言（隐藏列同码同文案已在 MySQL 侧 RAS-04 实测）。
- **F-06** RAS-14 既有三套行权限 UAT（`UAT-SUITE-ROW-POLICY`／`SQL-CONDITIONS`／`SCOPED-METADATA`）未在本隔离栈端到端重跑，改由 21 文件 215 tests ＋ legacy 纯 MCP 等价探针覆盖；不伪造 PASS。
- **F-07** `/api/health` `status=degraded`（`degradedAgents=["req0137_unauth"]`、`ktxRuntime.ready=false`），系既有夹具身份配置事实。
