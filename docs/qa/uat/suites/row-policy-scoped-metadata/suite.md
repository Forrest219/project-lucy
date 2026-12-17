# UAT-SUITE-ROW-POLICY-SCOPED-METADATA — 行权限受限源只读元数据主路径与拒绝文案套件

> 关联 Spec：[行权限受限源只读元数据主路径打通与拒绝文案修正 Spec](../../../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)（v1.0）
> 关联 Plan：[行权限受限源只读元数据主路径打通与拒绝文案修正 实施计划](../../../plans/lucy-20261216-row-policy-scoped-metadata-main-path-plan.md)（v1.0）
> 稳定 ID：`REQ-0278` · 架构对齐：`MCP §1.6 · MCP §4.3 · AUTH-02 · AUTH-04`

---

## 1. 套件元数据

| 字段 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-ROW-POLICY-SCOPED-METADATA` |
| 目标版本 | `v0.43.0` |
| 验证面 | 纯 MCP / 后端契约（无 WebUI 改动，默认无需浏览器验收臂） |
| 夹具分级 | `lean`（见 `docs/qa/uat/scale-baseline.md` §0；单机隔离 Docker compose 演示栈 + 合成 KTX/Hive 语义源；收尾 `docker compose down` 保留命名卷） |
| MIP 门禁 | `mip local`（局部对照，2026-12-17 委托人确认按 `DEVELOPMENT.md`「同文件的局部分支」降档：`git diff` 核验 `row_access: all` 未命中路径零改动，同环境命中 vs 未命中 MCP 计时对照 PASS） |
| 当前状态 | **PASS**（[2026-12-17 lean 隔离 Docker 跑次](./runs/2026-12-17-req0278-lean-docker/report.md)，候选 `d56fbf48`：`RSM-R0`、`RSM-01`–`RSM-09` 与 `mip local` 局部对照全 PASS；`S5｜功能合同已收口`；≠ 可上线；≠ 发布取证） |
| 用例清单 | [cases.md](./cases.md)（`RSM-R0` + `RSM-01`–`RSM-09`，共 10 项） |
| 夹具定义 | [fixtures.md](./fixtures.md) |
| 索引与账本 | [UAT INDEX](../../INDEX.md) · [E2E Ledger](../../../governance/e2e-ledger.md) |

---

## 2. 覆盖范围与门禁关系

1. **受限主路径闭环（`RSM-01` / `RSM-02` / `RSM-07`）**：验证角色 `row_policy` 与 `Role: all` + Agent `constraints` 两类受限身份（`FinalRows ≠ TRUE`）均能走通 `lucy_catalog → lucy_read_source → lucy_query`（含规范名、别名/限定名及 `forced_filters` 下受限分组发现）与 `lucy_freshness`（纯本地 `metadata_only`、`physicalDataUpdatedAt: null`、零上游/零 DB）。
2. **安全边界与投影 fail-closed（`RSM-03` / `RSM-04`）**：验证双臂负控（E2E 臂 `entity_details`/`sl_validate` 命中 `unscoped_metadata_requires_full_inventory`；单测纵深防御臂 `authorizeAndRewrite` `ROW_POLICY_UNWRAPPED_TOOLS` 分支命中 `row_policy_requires_wrapped_tool`；越权连接/表/工具与越界 `Southwest` 零行返回）与 A/B/C 三类递归白名单投影（含 Hive 原生 `physicalTable`/`partitionStatus`/`partitionKeys` 与 `requiredFilterColumns` 隐藏列治理 fail-closed）、双载体一致性、KTX `sl_query === 0`、Hive `readAuthorizedSource` `jdbcInvokeCount === 0` 及全部篡改/禁键 `fail-closed`。
3. **拒绝文案与下一步引导（`RSM-05` / `RSM-06`）**：验证 4 类拒绝码 × `InquiryFeedback`（`category`、`userMessage`、`impact`、`userAction`）与审计 `decision_reason`，以及 `next_tools` 6 组本地门禁组合。
4. **既有回归与 MIP（`RSM-R0` / `RSM-08` / `RSM-09`）**：验证 5 套既有行权限测试/脚本、`REQ-0259` 反馈测试、`row_access: all` 零回归与 `mip local` 同环境命中 vs 未命中 MCP 计时对照。

---

## 3. 执行与收口规则

- 执行前确认目标实现分支已合入或处于隔离 worktree，且未污染主工作区。
- 所有 `RSM-*` 用例必须记录精确命令、关键响应摘要与断言结果，严禁口头或仅凭单测替代 MCP 端到端链路断言。
- 隔离 Docker 栈收尾统一执行 `docker compose down`（保留命名卷，不使用 `-v`）。
- 仅当 `RSM-R0` + `RSM-01`–`RSM-09` 全部实跑 `PASS` 且 `mip local` 同环境命中 vs 未命中 MCP 计时对照 `PASS` 后，方可将 [UAT INDEX](../../INDEX.md) 与 [E2E Ledger](../../../governance/e2e-ledger.md) 中本套件结论更新为 `PASS`。
