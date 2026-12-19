# UAT-SUITE-RLS-ANALYTICAL-SHAPES — RLS 受保护表分析型查询形态受控扩展套件

> 关联 Spec：[RLS 受保护表分析型查询形态受控扩展 Spec](../../../../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.2）
> 关联 Plan：[RLS 受保护表分析型查询形态受控扩展 Plan](../../../../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v1.2）
> 稳定 ID：`REQ-0137` · 架构对齐：`MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004`

---

## 1. 套件元数据

| 字段 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-RLS-ANALYTICAL-SHAPES` |
| 目标版本 | `v0.44.0` |
| 验证面 | 纯 MCP / 后端契约（`row-policy.ts`、`acl.ts`、`mcp-proxy.ts`、`hive/row-policy.ts`；无 WebUI 页面改动，默认无需浏览器臂） |
| 夹具分级 | `lean`（见 `docs/qa/uat/scale-baseline.md` §0；单机隔离 Docker compose 演示栈＋合成 KTX／Hive 语义源＋五引擎代表性连接；收尾 `docker compose down` 保留命名卷） |
| MIP 门禁 | `mip linked`（核心链路调整：共享代理文件与权限热路径；开工与合入前按实际 diff 复核，关联 [UAT-MIP pr](../mcp-inquiry-performance/suite.md) 实测；局部对照不替代完整版本 MIP；本轮仅完成文档关联，未执行 MIP 性能跑次） |
| 当前状态 | **PASS WITH FINDINGS**（**S5｜v1.2** 功能合同收口；2026-12-20 隔离 lean Docker 五方言纯 MCP 实跑 [2026-12-20-mavis-req0137-lean-docker](./runs/2026-12-20-mavis-req0137-lean-docker/report.md)：legacy 10/10、partial 9/9、enabled 90/90，0 FAIL／0 BLOCKED；UAT 暴露缺陷已修复并回填 Spec v1.2；保留 Finding 见跑次报告 §7；≠ 可上线） |
| 用例清单 | [cases.md](./cases.md)（`RAS-R0` + `RAS-01`–`RAS-16`，共 17 项） |
| 夹具定义 | [fixtures.md](./fixtures.md) |
| 索引与账本 | [UAT INDEX](../../INDEX.md) · [E2E Ledger](../../../../governance/e2e-ledger.md) |

---

## 2. 覆盖范围与门禁关系

1. **受控 `measures[].expr`（`RAS-01`–`RAS-05`）**：验证白名单 AST、权威可见列绑定、方言矩阵、复杂度上限与注入对抗；隐藏列与未知列同码同文案，`lucy_explain_query` 不可作为隐藏列探针。
2. **受控过滤树与字符串 `filters`（`RAS-06`–`RAS-08`）**：验证结构化 `OR/AND` 树、`BETWEEN`/`NOT IN` 归一化、字符串 AST 解析重写、括号化出站 SQL 与 Phase 0A 未证明时的 fail-closed；`OR` 不得旁路强制谓词。
3. **受控语义多表关联（`RAS-09`–`RAS-11`）**：验证 Mode A（单受保护事实表 × 无行限维度表）与 Mode B（双受保护表显式 `INNER JOIN` 双重 canonical 谓词注入），以及自连接/行放大/未声明 join 的拒绝。
4. **五方言与双出口（`RAS-12`）**：验证 RDS-MySQL、RDS-PG、Hive、Doris、StarRocks 的代表性连接、标识符大小写/引号绑定、强制谓词外层括号化与分区裁剪不退化；覆盖 KTX 出口与 Hive 分流出口。
5. **解释、错误信封、Kill-Switch 与回归（`RAS-13`–`RAS-16`）**：验证拒绝码优先级冻结表逐行断言、四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 默认 `false`、全关时与 `v0.43.0` 逐字节等价、既有三套行权限 UAT 回归、字面量转义矩阵与源枚举权威闭环。

---

## 3. 执行与收口规则

- 执行前确认目标实现分支已合入或处于隔离 worktree，且未污染主工作区。
- 所有 `RAS-*` 用例必须记录精确命令、关键响应摘要与断言结果；严禁口头、仅单测或 Code Review 替代纯 MCP 端到端链路断言。
- 五方言覆盖按 `fixtures.md` 的代表性连接执行；未具备某方言连接时，该方言对应用例记 `BLOCKED` 并写明缺口，不得用其他方言结果冒充。
- 隔离 Docker 栈收尾统一执行 `docker compose down`（保留命名卷，不使用 `-v`）。
- 仅当 `RAS-R0` + `RAS-01`–`RAS-16` 全部实跑 `PASS`（或必做项全过、可选项按 `PASS WITH GAP` 登记）且 `mip linked` 关联实测完成后，方可将 [UAT INDEX](../../INDEX.md) 与 [E2E Ledger](../../../../governance/e2e-ledger.md) 中本套件结论更新为 `PASS`。
- 关闭四组 Kill-Switch 时，必须逐用例等价 `v0.43.0` 原拒绝码与文案；任何「关闭后仍返回新码」都记 `FAIL`。
