# 新建连接遇执行层重载 503 后策略补编译与滞后可观测 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v0.1-draft |
| 需求 ID | `REQ-0302` |
| 阶段 | `S1｜`（草案；未终审、未确权；**≠ 开发授权；≠ 可上线**） |
| 目标版本 | `v0.44.1`（挂车补丁候选） |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3（写盘—重载—策略生效一致性） |
| 关联需求 | `REQ-0296`（`AAGC-07` UAT 观察项）、`REQ-0162`（配置写盘与执行层重载解耦） |
| 需求正文 | [REQ-0302 正文](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md) |
| 配对 Plan | [REQ-0302 Plan](../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md) |
| 关联错题本 | [2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 交互合同

- 路由：`POST /api/connections`（非 `dryRun`）、`GET /api/health`
- 一件事：管理员或自动化脚本连续/并发调用 `POST /api/connections` 新建连接时，即便执行层（KTX MCP）因单飞保护返回 `503 EXECUTION_RUNTIME_NOT_LOADED`，服务端仍须保证已落盘的 `ktx.yaml` 触发最新策略重编译，在 `503` 回执中明确告知「配置已保存、执行层待重载」并附带策略编译状态，且在 `/api/health` 中可观测是否存在策略滞后。
- 状态：
  - 成功（200）：连接已写盘、执行层重载已接受/完成、运行时策略已按最新磁盘状态完成编译；
  - 部分生效（503 `EXECUTION_RUNTIME_NOT_LOADED`）：连接已写入 `ktx.yaml`（`written: true`），执行层因重载单飞或超时未就绪，但运行时策略已触发合并重编译（或如编译亦失败则显式标记 `policyCompiled: false` 并置位健康滞后告警）；
  - 校验/冲突错误（400/409）：未落盘，不触发重载与策略重编译。
- 决定信息：调用方凭 `503` 回执中的 `detail.written`、`detail.policyCompiled`、`detail.policyVersion`、`detail.retryable` 与中文提示判断「无需重发新建（避免 409），仅需等待重载收敛或手动触发重载」；运维方凭 `/api/health` 的 `policySync.lagging` 判断运行时策略是否落后于磁盘。

## 闭口层级

- 层级：功能合同
- 本条承诺：
  1. 将 `POST /api/connections`（非 `dryRun`）中 `scheduleCoalescedPolicyCompile()` 的触发从 `settleExecutionRuntime()` 异常路径解耦，保证只要 `ktx.yaml` 已写盘，即便重载单飞抛 `503` 也必定按最新磁盘状态完成一次合并策略编译；
  2. 规范 `POST /api/connections` 写盘后遇 `503 EXECUTION_RUNTIME_NOT_LOADED` 的标准错误信封与中文提示，明确透出 `written: true`、`policyCompiled`、`policyVersion`、`retryable: true`；
  3. 在 `GET /api/health`（纯内存只读，零磁盘 I/O）新增 `policySync` 轻量观测字段，反映磁盘写入后策略是否滞后或编译失败。
- 本条出口：`SC-01`–`SC-06` 全部通过，后端定向单测与隔离 Docker `lean` 并发新建连接回归全绿（100ms 间隔连续 5 次新建后运行时策略覆盖全部 5 个连接）。
- 不在本条出口：修改 `ktx-mcp-reload.ts` / `mcp-process-work.ts` 的执行层重载单飞锁语义；将重载失败伪装成 HTTP `200`；改动 `PUT /api/connections/:connId/enabled-tables` 的 `ktx.yaml` 写锁内串行编译逻辑。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对 `v0.44.0` `15bfc3c3d`）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/index.ts:2720-2765` | `POST /api/connections`（`!dryRun`）先写 `ktx.yaml` 与密钥文件，再执行 `reloadCatalog`，随后 `await settleExecutionRuntime(projectRoot, digestBefore, body.id)`，最后才调用 `await scheduleCoalescedPolicyCompile()`。 |
| F-A2 | `webui/server/index.ts:248-260` | `settleExecutionRuntime` 调用 `reloadKtxMcpAfterConfigWrite`；重载失败或单飞拒绝时直接抛出 `statusCode = 503`、`code = "EXECUTION_RUNTIME_NOT_LOADED"`，中断路由执行，后续 `scheduleCoalescedPolicyCompile()` 根本不会执行。 |
| F-A3 | `webui/server/proxy/policy-compile-coalescer.ts:1-95` | `scheduleCoalescedPolicyCompile` 基于 `createLatestCoalescer` 实现，300ms 合并窗口内并发 N 次请求折叠为最多 2 次编译（在途 + 1 次按最新磁盘状态的尾随编译），且记录 `causal-diagnostics` 的 `policy_compile` 事件。 |
| F-A4 | `webui/server/index.ts:1490-1503` | `GET /api/health` 仅从内存读取 `probeDataFromMemory`、`readHealthObservabilitySnapshot()` 与 `getCachedDetailReadinessReport()`，不触发同步磁盘扫描。 |

### B. 测试与现场证据（Grade B）

- `REQ-0296` `AAGC-07` UAT（2026-12-22）：100ms 间隔连续 5 次 `POST /api/connections` 可全部触发 `503 EXECUTION_RUNTIME_NOT_LOADED`，5 个连接均已落盘 `ktx.yaml`，但运行时策略未重编译，直到后续无关写入触发编译才追平。

---

## 2. 关键设计

### D1：写盘后策略编译与重载异常彻底解耦（`webui/server/index.ts`）

- 在 `POST /api/connections` 的 `if (!dryRun)` 分支中，`ktx.yaml` 落盘后立即记入待编译代际（`markPolicyDiskDirty()`）：
  1. 正常执行 `reloadCatalog` 与 `settleExecutionRuntime(projectRoot, digestBefore, body.id)`，捕获 `settleExecutionRuntime` 抛出的错误（记为 `reloadError`）而不提前 `return`/`throw`；
  2. **无论 `reloadError` 是否存在**，统一执行 `await scheduleCoalescedPolicyCompile()`：
     - 编译成功：清除滞后标记，记录最新 `policyVersion` 与 `policyRuntimeAck`；
     - 编译失败：保留滞后标记并记录脱敏失败原因（`lastCompileError`），不覆盖 `reloadError` 的主错误码；
  3. 若 `reloadError` 存在，抛出/返回增强后的 `503 EXECUTION_RUNTIME_NOT_LOADED`（见 D2）；否则按既有逻辑返回 `200 OK`。
- **并发收敛性质**：100ms 间隔连续 5 次新建连接时，即使第 2–5 次在 `settleExecutionRuntime` 处命中重载单飞 `503`，5 次请求全部都会落入 `scheduleCoalescedPolicyCompile()`，由 `createLatestCoalescer` 合并为 1–2 次最新磁盘态全量编译，最终运行时策略必定包含全部 5 个新连接。

### D2：`503 EXECUTION_RUNTIME_NOT_LOADED` 回执语义澄清

- 当 `POST /api/connections` 在 `ktx.yaml` 已写盘后遭遇 `settleExecutionRuntime` 失败（`503`）时，响应保持 HTTP `503` 与 `Retry-After: 3`（可配），返回标准信封：
  ```json
  {
    "ok": false,
    "error": {
      "code": "EXECUTION_RUNTIME_NOT_LOADED",
      "message": "连接配置已保存，但执行层重载忙或暂未就绪，请稍后重试重载或刷新状态（无需重复新建）。",
      "detail": {
        "connectionId": "<id>",
        "written": true,
        "writtenFiles": ["ktx.yaml"],
        "policyCompiled": true,
        "policyVersion": "<version-or-null>",
        "policyRuntimeAck": true,
        "retryable": true,
        "nextAction": "retry_reload_or_refresh"
      }
    }
  }
  ```
- 若该次补编译亦失败，则 `policyCompiled: false`、`policyRuntimeAck: false`，并附带脱敏后的 `policyCompileError` 摘要。

### D3：`/api/health` 暴露内存态策略滞后观测（`policySync`）

- 新增轻量内存状态追踪器（位于 `webui/server/proxy/acl.ts` 或 `webui/server/proxy/policy-compile-coalescer.ts`，零磁盘 I/O）：
  - `markPolicyDiskWrite(reason: string)`：写盘后递增 `diskWriteSeq`、记录 `lastDiskWriteAt`；
  - `recordPolicyCompileSuccess(policyVersion, capturedDiskWriteSeq)`：仅当 `capturedDiskWriteSeq >= diskWriteSeq` 时将 `lagging` 置 `false`（防止旧编译覆盖更新的写盘）；
  - `recordPolicyCompileFailure(errorSummary)`：保持 `lagging: true` 并记录脱敏 `lastError` 与 `lastErrorAt`。
- `GET /api/health` 的 `data` 增量返回：
  ```json
  "policySync": {
    "lagging": false,
    "diskWriteSeq": 5,
    "compiledWriteSeq": 5,
    "lastCompiledPolicyVersion": "...",
    "lastDiskWriteAt": "2026-12-22T15:30:00.000Z",
    "lastCompileError": null
  }
  ```

---

## 3. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 重载 503 后补编译 | 模拟 `settleExecutionRuntime` 返回 `503 EXECUTION_RUNTIME_NOT_LOADED` 时，`POST /api/connections` 仍调用 `scheduleCoalescedPolicyCompile()`，运行时策略包含新写入的连接，且 `policySync.lagging === false`。 |
| SC-02 | 并发突发收敛 | 以 100ms 间隔连续发起 5 次 `POST /api/connections`（后到请求命中重载单飞 503），全部 5 个连接均写入 `ktx.yaml` 且合并编译结束后运行时策略覆盖全部 5 个连接（编译次数 < 请求次数，记录在 `causal-diagnostics.jsonl`）。 |
| SC-03 | 503 回执语义 | 写盘后遇重载 503 时，响应状态为 `503`、含 `Retry-After`，`error.code === "EXECUTION_RUNTIME_NOT_LOADED"`，`error.detail.written === true`、`policyCompiled === true`、`policyVersion` 非空，中文提示明确告知已保存且无需重复新建。 |
| SC-04 | 编译失败诚实披露 | 模拟重载 503 且补编译同时失败时，回执 `policyCompiled === false`，`/api/health` 中 `policySync.lagging === true` 且 `lastCompileError` 非空（脱敏）；随后一次成功编译后 `lagging` 自动恢复为 `false`。 |
| SC-05 | 未落盘失败不误报 | 校验失败（400）或重名冲突（409）未写盘时，不触发 `markPolicyDiskWrite`、不触发策略编译、不改变 `policySync.lagging`。 |
| SC-06 | 兼容性与单飞不变 | 既有单次 `POST /api/connections` 成功路径（200）响应体向后兼容；执行层重载单飞并发保护测试全绿；`/api/health` 保持纯内存读取。 |

---

## 4. 风险与边界

| 风险 | 缓解措施 |
| --- | --- |
| 重载 503 场景下等待 `scheduleCoalescedPolicyCompile()` 增加 300ms 合并窗口耗时 | 合并窗口默认 300ms 且仅在写盘后执行，远低于客户端超时；且相比遗留永久策略滞后，300ms 确定性收敛收益显著大于延迟。 |
| 旧编译完成晚于新写盘导致 `lagging` 被误清 | 使用单调递增 `diskWriteSeq`，仅当编译开始前捕获的序号 `>=` 当前最新 `diskWriteSeq` 时才清零 `lagging`。 |
| 已有调用方断言 503 响应体不含额外字段 | 所有新增字段均增量放入 `error.detail`，保持既有 `ok: false` / `error.code` / `error.message` 顶层结构不变。 |
