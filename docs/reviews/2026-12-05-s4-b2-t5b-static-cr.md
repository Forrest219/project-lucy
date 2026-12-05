# S4-B2 静态 Code Review（T5b／T07 · `ops-ktx-batch` `discardGroup` 补齐与 SC-07 单测闭环）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4-B2 静态 Code Review（T5b／T07 · `ops-ktx-batch` `discardGroup` 补齐与 SC-07 单测闭环） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 审阅角色 | Wave 3 独立静态 Code Review（Task: CR-T5b） |
| 审阅对象 | DEV-T5b 工作区交付（基于 `lucy-v0.40` HEAD `9938916d`，2 修改文件：`webui/server/ops/ops-ktx-batch.ts`、`webui/server/ops/__tests__/ops-ktx-batch.test.ts`） |
| 合同对照 | [REQ-0173 Spec](../specs/lucy-20261202-runtime-work-deduplication-spec.md)（Ops 批量／SC-07）；[REQ-0173 Plan](../plans/lucy-20261202-runtime-work-deduplication-plan.md)（T07 Ops 批量） |
| 结论 | **静态 CR-PASS（无阻塞项）**。可纳入 S4-B2 静态收口；不放行 UAT／功能合同收口，不升 Spec 阶段。 |
| 输出位置 | `docs/reviews/2026-12-05-s4-b2-t5b-static-cr.md` |

## 1. 审阅基线

本轮独立审阅 DEV-T5b 在 `lucy-v0.40`（`HEAD 9938916d`）工作区修改的 2 个文件：

1. `webui/server/ops/ops-ktx-batch.ts`（工作区 diff 共 `+7 / -1`，其中 `L371-L372` 为既有 REQ-0191 `state.driver` 改动，`L774-L777` 为 DEV-T5b 新增 `discardGroup`）
2. `webui/server/ops/__tests__/ops-ktx-batch.test.ts`（`+334 / -0`，新增 `L1512-L1844` 4 组 SC-07 专项单测）

并交叉核对编排层 `webui/server/ops/ops-batch.ts`（`L286-L293`、`L1070-L1215`）、恢复层 `webui/server/ops/ops-recovery.ts`（`L120-L184`）与 `webui/server/enabled-tables.ts`（`L377-L400`）。本轮仅做静态审阅、独立复跑验证与报告落盘，未修改任何运行代码，未修改 `docs/plans/`，未执行 `git commit`。

## 2. 改动与重点核验清单

### 2.1 逐文件变更核对

| 文件 | 变更内容 | 合同对照与核验结果 |
|---|---|---|
| `webui/server/ops/ops-ktx-batch.ts` | 新增 `OpsConnectionTablesAdapter.discardGroup(ctx)`（`L774-L777`），执行 `KTX_GROUP_STATES.delete(ctx.executionId)`；完整保留 `L368-L373` 向 `validateEnabledTables` 透传 `state.driver` 的 REQ-0191 改动。 | **通过**。补齐了未写拒绝（如 `OpsAuthorityRecheckDeniedError` 且 `effectPhase === "none"`）与组撤销完成后的内存前像清理，且与编排层调用时机严格对齐。 |
| `webui/server/ops/__tests__/ops-ktx-batch.test.ts` | 新增 `describe("REQ-0173 T07 / SC-07 授权门禁、多目标漂移、幂等重放与恢复审计")`（`L1512-L1844`），包含 4 组端到端／适配器级单测，覆盖空授权与部分连接授权拒绝、多目标同组一次落盘＋去重重载＋同操作幂等重放、多目标 `schemas` 外部漂移原子拒绝与零补丁解析、失败组 `rollbackGroup` 逐字节复原＋无前像保守返回＋混合目标 `verifyGroup` 一次解析。 | **通过**。4 组用例均走真实 `runOpsPreview`／`runOpsCommit`／`OpsConnectionTablesAdapter` 与计数探针（`opsKtxSharedInputCountsForTests`、`ktxYamlPatchParseCountsForTests`），真实验证 REQ-0173 T07／SC-07 的静态与单机合同口径。 |

### 2.2 四项重点专项核查

| 核查项 | 判定 | 核验依据 |
|---|---|---|
| 1. `discardGroup(ctx)` 对 `KTX_GROUP_STATES` 的释放是否与编排层调用时机匹配，无误清正在回滚的 `preImage` | **PASS** | 逐一核查 `ops-batch.ts` 中 `discardGroup` 的全部 3 处调用点：① `OpsAuthorityAfterLockIgnoredError` 分支（`L1089`→`L1104`）：先调用 `rollbackGroup`，仅当 `uncheckedRollback.complete === true` 才调用 `discardGroup`；若回滚未完成则转 `recovery_required` 并 `continue`，保留 `preImage`。② `OpsAuthorityRecheckDeniedError` 分支（`L1122`→`L1123`）：仅当所有成员 `effectPhase === "none"`（零效果、不走回滚）才调用 `discardGroup` 释放前像，修复原实现该路径的内存泄漏；若已产生效果（契约外）则转 `recovery_required` 不调用 `discardGroup`。③ `outcome.kind === "failed"` 分支（`L1155`→`L1171`）：先调用 `rollbackGroup`，仅当 `rollback.complete === true` 才调用 `discardGroup`；若回滚未完成则转 `recovery_required` 并 `continue`。④ `pending_activation`、`recovery_required` 与未知异常分支（`L1187-L1215`）均不调用 `discardGroup`，确保 `ops-recovery.ts:152` 可按相同 `executionId` 找回 `preImage` 执行回滚。 |
| 2. 是否完整保留了 `ops-ktx-batch.ts` 中 REQ-0191 的 `state.driver` 改动 | **PASS** | `git diff webui/server/ops/ops-ktx-batch.ts` 确认 `L368-L373` 的 `validateEnabledTables(normalized.tables, catalog.physicalTables, new Set(state.enabledTables), state.driver)` 完整保留，与 `webui/server/enabled-tables.ts:377-382`（REQ-0191 D5 SQLite 裸表名校验）签名一致且通过 `typecheck`。 |
| 3. 4 组新增 SC-07 单测是否真实覆盖授权拒绝、多目标一次落盘＋去重重载＋重放、多目标漂移原子拒绝与失败恢复核验 | **PASS** | ① `L1517-L1573`：验证 `grants: []` 与仅授权 `conn_a`（缺 `conn_b`）均返回 `ops_grant_unmatched`，`ktx.yaml` 零字节变化、`ktxTextParses === 0`、`batchValidationParses === 0`、`config_change_log` 计数为 `0`。② `L1575-L1687`：用 `vi.spyOn` 监控真实 `safeWriteAtomic` 与 `reloadCatalog`，3 目标跨 2 连接（`conn_b` 同时含 `enabledTables` 与 `removeSchema`）验证首次提交仅写 1 次、去重重载 2 次、`ktxTextParses === 3`、`batchDocParses === 1`、`batchValidationParses === 1`、审计落表；同 `idempotencyKey` 重放返回 `replayed: true` 且写入／重载／解析／审计计数零增量，最终落盘状态逐连接校验。③ `L1689-L1735`：仅外部漂移 `conn_b` 的 `schemas` 时，整批 2 目标全拒（`succeeded: 0, failed: 2`），未漂移的 `conn_a` 也不落盘、外部修改原样保留、`ktxTextParses === 2` 且补丁解析 `0/0`。④ `L1737-L1843`：真实写入后模拟 `reloadCatalog` 失败，验证 `rollbackGroup` 逐字节恢复 `preImage`、再次调用返回 `ops_ktx_preimage_unavailable`；混合目标（`tables:conn_a` 成功、`schema:conn_b:s1` 失败）调用 `verifyGroup` 返回精确分项判定且仅解析 `ktx.yaml` 1 次。 |
| 4. 是否未触碰任何禁区文件 | **PASS** | DEV-T5b 改动严格收敛于 `webui/server/ops/ops-ktx-batch.ts` 与 `webui/server/ops/__tests__/ops-ktx-batch.test.ts` 两个目标文件；未触碰 `ops-batch.ts`、`ops-source-batch.ts`、`ops-ktx-shared-inputs.ts`、`docs/plans/` 或其他禁区文件（工作区其余未提交改动来自同分支其他并发任务）。 |

## 3. 问题与非阻塞发现

**阻塞项：0。**

**非阻塞发现（不阻塞 T5b 静态收口，记作后续观察）：**

| ID | 发现说明 | 现状与后续边界 |
|---|---|---|
| N-01 | 新增的 4 组 SC-07 单测未直接覆盖 `OpsConnectionTablesAdapter.discardGroup(ctx)` 本身（例如在 `OpsAuthorityRecheckDeniedError` 零效果拒绝后确认 `KTX_GROUP_STATES` 已被释放）。 | `ops-after-lock-recheck.test.ts` 已覆盖编排层对 `discardGroup` 的调用契约，且 `ops-ktx-batch.ts` 实现仅单行 `KTX_GROUP_STATES.delete(ctx.executionId)`，风险极低；后续补测时可顺手加 1 条断言。 |
| N-02 | 第 4 组单测（`L1737-L1843`）通过直接调用 `adapter.executeGroup`／`rollbackGroup`／`verifyGroup` 验证恢复与核验，未串联 `runOpsRecovery` 验证恢复后的 `ops_targets`／`config_change_log` 终态写回。 | `ops-recovery-convergence.test.ts` 已对 `runOpsRecovery` 通用恢复编排建有单测，本用例聚焦适配器本身的前像回滚与单次解析核验，符合 T5b 范围；完整恢复链路另待分进程／Docker 验收覆盖。 |

## 4. 实跑命令与结果

于 2026-12-05 在本机 macOS 独立复跑（PATH 含 `/usr/local/bin`）：

1. **Ops 批量 Vitest 套件**

```bash
export PATH="/usr/local/bin:$PATH" && cd webui && npx vitest run server/ops/__tests__/ops-ktx-batch.test.ts server/__tests__/ops-ktx-batch-ops-step.test.ts server/ops/__tests__/ops-source-batch.test.ts
```

- **结果**：退出码 `0`；**3 test files passed (3)**，**63 tests passed (63)**（总耗时 `1.40s`），其中：
  - `server/__tests__/ops-ktx-batch-ops-step.test.ts`：**3/3 passed**
  - `server/ops/__tests__/ops-ktx-batch.test.ts`：**31/31 passed**（含新增 4 组 SC-07 单测）
  - `server/ops/__tests__/ops-source-batch.test.ts`：**29/29 passed**

2. **WebUI TypeScript 类型检查**

```bash
export PATH="/usr/local/bin:$PATH" && npm --prefix webui run typecheck
```

- **结果**：退出码 `0`（`tsc --noEmit --incremental false -p tsconfig.json`，**0 errors**）。

## 5. 诚实边界

1. **静态 CR-PASS ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线。** 本报告仅确认 DEV-T5b 交付的 2 个文件在静态代码审阅、单测与类型检查口径下无阻塞项。
2. **分进程正式身份实跑与 Docker RWD-07／RWD-08 统一后置。** 本轮全部测试运行在单进程 Vitest 临时目录环境，尚未在隔离 Docker 栈上通过真实纯 MCP（正式 Role 授权身份与写转发）完成分进程控制面接收核对、兼容载体单列取证，以及 RWD-07／RWD-08 局部并压对照验收。
3. **状态与仓库约束。** 本轮仅落盘本审阅报告，未修改任何运行代码，未修改 `docs/plans/`，不升 Spec 阶段，未执行 `git commit`。
