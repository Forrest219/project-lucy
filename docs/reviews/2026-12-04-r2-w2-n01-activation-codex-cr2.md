# R2-W2续／N-01 · YAML Proxy 激活确认 · 独立 CR2

| 字段 | 内容 |
|---|---|
| 日期／审阅人 | 2026-12-04／先本地独立 CR2；后经 TaiShanNet `127.0.0.1:7890` 重跑 **`codex exec -m o3`**（模型 o3）独立复核并定稿 |
| 基线 | `lucy-v0.40`，HEAD `bfb2582c7af7ab3e0a75272bf3cab9e648207f47`＋送审工作区（含 [CR1](2026-12-04-r2-w2-n01-activation-cr1.md)） |
| 结论 | **有条件通过**：N-01 切片可保留。本地 CR2 已修 **B-01**（cutoff 失败幂等诚实）；Codex CLI 另发现 **B-02／P1**（`releaseCommitted` 失败仍写 released 标记）——已修并由 Codex 复验 **Pass**。 |
| 条件 | 不放行 G-171-FENCE／G-171-WRITE；不登记 TB-171-D 整项 DONE；保留 T07 SSE、Docker split 实跑、T08、N-02／N-03 出口限制。 |

## 审阅基线与限制

已阅读 [CR1](2026-12-04-r2-w2-n01-activation-cr1.md)、先验 CR2 N-01（[171d fence CR2](2026-12-04-r2-w2-171d-fence-codex-cr2.md)）、合同 [REQ-0171 Spec §3 Steps 3–4](../specs/lucy-20261202-control-data-plane-decoupling-spec.md)（`persisted` vs `runtimeAck`；activate → 2s drain → release）。逐项核对委托文件：`access-config.ts` 成功路径／`AccessWriteGuardSync`、`access-guard-client.ts`、`start-split-test-plane.ts` `policyLegacy.switch`、`authorization-barrier.ts` 标记、`legacy.ts` `readGuardState` 及相关单测。CR1 自述不替代源码证据。

本轮额外修改：`webui/server/proxy/authorization-barrier.ts`（cutoff 恢复标记）、`webui/server/admin/access-config.ts`（落盘标记＋幂等回放诚实化）、`webui/server/admin/access-write-status.ts`（状态查询）、两处测试与本记录。未 git commit；未改 Spec／Plan／需求台／测试台现值；未主张 G-171-FENCE／WRITE DONE。

## 强制清单对照

| # | 审查项 | 结果 | 证据 |
|---|---|---|---|
| 1 | `guardSync` 配置时能否仍无 Proxy confirm 却报 `runtimeAck:true`？ | **PASS** | 成功路径 `runtimeAck = !guardSync`，有 sync 时仅 `confirmCommittedPolicy(...).runtimeAck === true` 才置真；缺方法保持 false（`access-config.ts` ~1008–1037）。单测：纯增补无 confirm ⇒ `runtimeAck:false`。 |
| 2 | `beforePublish` 是否过早把 durable terminal 写成 `runtimeAck:true`？ | **PASS** | `beforePublish` 写入 `runtimeAck: !guardSync`（有 sync 则为 false），确认后再 `patchCommittedAuditSummary`（~976–1051）。 |
| 3 | cutoff 失败是否保留远程保护、不 `releaseCommitted`？ | **PASS** | `!drained` 分支不调用 `releaseCommitted`／本地 release；测例断言 release 次数为 0（~1059–1072；audit-closure 测例）。 |
| 4 | legacy `readGuardState` 是否会从裸 `committed` 发明 drained？ | **PASS** | 仅当 durable 激活标记＋合法 `policyRev` 成立；`AWL_DOWNSTREAM_DRAINED_KEY` 才返回 `committed_and_drained`；裸 committed → `null`（`legacy.ts` ~271–282；store 测例）。 |
| 5 | legacy switch 的 epoch／deadline？ | **PASS** | client `requestWithEpoch`＋`beforeDeadline`／`signal.aborted`；handler 校验 `dataPlaneEpoch === epoch` 与 listening（`access-guard-client.ts` ~88–106；`start-split-test-plane.ts` ~394–433）。 |
| 6 | T06 回滚远程 `releaseUncommitted` 回归？ | **PASS** | `rollbackOrClose` 在 durable `rolled_back` 后仍调用 `guardSync.releaseUncommitted`（~890–897）；既有 CR2 回滚测例保留。 |

## 发现列表

### B-01／P1：cutoff 失败后幂等回放／状态查询虚报 settled committed（已修复）

送审成功路径在 HTTP 上回了 `recovery_required`＋`runtimeAck:true`＋不释放保护，但 durable 行仍是 `write_status=committed`，且 `racsReceipt.terminal.runtimeAck=true`（激活补丁），**没有**可区分的 cutoff 恢复证明。

- `respondRacsIdempotencyReplay` 原逻辑：`committed`＋`terminal.runtimeAck` ⇒ 直接当作 `status:"committed"`／`recoveryRequired:false`（原 ~1306–1317）。MCP／RACS 同 `operationId` 重放会把 Spec §3 Step 4 的 503 恢复态伪装成成功。
- `queryAccessWriteStatus`／`mapRowToOutcome` 同样把 `committed`＋`runtimeAck` 报成 settled `outcome:"committed"`，前端可能停止轮询／误判收敛。

**修复：**

1. 新增 durable 标记 `awlCutoffRecoveryRequired`（`markCutoffRecoveryRequiredInSummary`）。
2. cutoff 失败路径写入该标记（权威仍 committed，保护不释放）。
3. 幂等回放：有该标记 → `503`／`recovery_required`／`persisted:true`／保留 `runtimeAck`；`committed`＋`runtimeAck:false` → 返回可轮询的 `persisted:true, runtimeAck:false`（不再 409 unknown）。
4. 状态查询：cutoff 恢复 → `outcome:"unknown"`＋`disclosure:"recovery_required"`＋`persisted/runtimeAck`；`runtimeAck:false` → `disclosure:"runtime_activation_pending"`。

回归：`access-config-audit-closure` 断言 durable 标记；`access-write-status` 新增回放／状态两例。

### B-02／P1：`releaseCommitted` 失败仍 durable 标记已释放（Codex CLI 发现；已修复）

Codex CLI（经代理重跑）指出 drained 分支在 `releaseCommitted(...).catch()` 后**无条件**调用 `markNarrowingGuardReleasedInSummary`：远程释放失败时 Proxy 保护仍在，但审计已写 `awlNarrowingGuardReleased`，`readGuardState` 随后返回 `null`，无法再对账释放。

**修复：** 仅在 `releaseCommitted` 成功返回后写 released 标记并本地 release；失败或缺方法 → `recovery_required`，保留 drained 标记、不写 released。回归：`N-01 Codex P1: releaseCommitted failure does not durable-mark the guard released`。Codex CLI 定点复验：**Pass**。

**本切片无未修复的代码阻塞项。**

## Codex CLI 强制清单（重跑）

| # | 审查项 | Codex 结果 |
|---|---|---|
| 1–7 | 与上文本地清单同题（含 cutoff-fail 幂等） | **全部 PASS**（见 exec 输出） |
| B-02 | released 标记诚实性 | 初审 **P1** → 修复后复验 **Pass** |

## 非阻塞／整项出口残项

| ID | 项 |
|---|---|
| T07 SSE | 2s 下游截断的真实 MCP／SSE 长连接取证未本轮 |
| Docker split | demo.split／跨进程提交→激活→排空实跑未本轮；本切片以单测＋handler 接线为主 |
| T08 | 正式身份＋两工具公共 MCP 配置写／幂等重放未本轮 |
| N-02 | 释放失败后重连／重启按持久终态收敛仍缺完整运行证据（先验 fence CR2） |
| N-03 | 默认 split 写口仍 `splitReadOnlyTest:true`；不得据本切片开放 legacy split 写入 |
| N-04 | `confirmCommittedPolicy` 迟到 envelope 的专用 deadline 单测弱于 `confirmCutoff`（现有 mismatch／epoch 拒绝覆盖；可补齐） |
| N-05 | `access-config.ts` §14.3.2 注释表仍写 `recovery_required ⇒ written:false, runtimeAck:false`，与 Spec §3 cutoff-fail（`persisted:true, runtimeAck`）及现行 `accessWriteResponseBody` 不一致——文档债，非运行路径 |

**不放行** G-171-FENCE／G-171-WRITE；不登记 TB-171-D 整项 DONE；不升 Spec 阶段；不主张 UAT PASS、功能合同收口或可上线。先验 fence CR2 的 N-01（本地 commit 冒充 runtime ACK）由本切片闭合；整项出口仍受上表约束。

## 补充验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/access-config-audit-closure.test.ts \
  server/runtime/access-guard-client.test.ts \
  server/__tests__/access-store-legacy.test.ts \
  server/__tests__/access-write-status.test.ts
→ 4 files / 59 tests passed（含 B-02 回归）
```

未执行 Docker 重建／split 实跑、正式 UAT、浏览器、SSE 长连接、全库 lint／build。未 git commit。

**CR2（含 Codex CLI 定稿）仅有条件通过 R2-W2续／N-01 激活确认切片；不放行 G-171-FENCE／G-171-WRITE。**
