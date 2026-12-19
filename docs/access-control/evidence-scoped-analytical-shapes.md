# REQ-0137 受限行权限受控分析查询形态证据台账

- **对应规格**：`docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md`（v1.1）
- **对应实施计划**：`docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md`（v1.1）
- **隔离开发分支**：`feat/req0137-rls-analytical-shapes`
- **构建与实测边界**：本次按委托人指令「暂不重建 docker」，仅完成代码开发、静态类型检查、本地单元测试与代码审查（CR）；**未执行** Docker 重建及 5 引擎实时数据库集成证明（Phase 0A/0B/0C/0D 实测待后续单独执行）。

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

## 3. 待后续执行的实测门禁（Docker 重建后）

- **Phase 0A / 0B / 0C / 0D 实测**：需在重建 Docker 镜像后，针对 RDS-MySQL、RDS-PG、Hive（HS2）、Doris、StarRocks 5 个真实引擎完成 KTX `@kaelio/ktx@0.16.0` 编译 SQL 捕获、字面量转义验证、多源 JOIN 双强制谓词验证与 Hive 出口实测，方可依据实测证据评估开启对应 Phase 0 证明标志与 Kill-Switch。
- **UAT 实时套件执行**：`docs/qa/uat/suites/rls-analytical-shapes/` 需在 Docker 环境重建后实跑并落盘 `runs/` 结论；当前不得宣称 UAT PASS 或可上线。
