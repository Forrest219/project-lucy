# 新建连接遇执行层重载 503 后策略补编译与滞后可观测 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.0 |
| 需求 ID | `REQ-0302` |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS WITH GAP**，[跑次](../qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md)，[收口记录](../reviews/2026-12-23-req0302-s5-closure-record.md)）：SC-01/03/04/05/06 与 SC-02 五连接落盘/策略收敛/503 信封/lagging/livez 全通过；委托人明示接受 SC-02 真实写锁+CLI 串行合并比（5/5）为 PASS WITH GAP（单测已证合并器）；代码已合入 `main`（PR #198）；≠ 可上线 |
| 目标版本 | `v0.44.1`（挂车补丁候选） |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 关联需求 | `REQ-0296`（`AAGC-07` UAT 观察项）、`REQ-0162`（配置写盘与执行层重载解耦） |
| 需求正文 | [REQ-0302 正文](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md) |
| 配对 Plan | [REQ-0302 Plan](../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md) |
| S2 终审记录 | [2026-12-22 REQ-0301/REQ-0302 S2 独立终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md) |
| UAT 跑次 | [2026-12-23 REQ-0302 隔离 Docker lean Day-0 跑次](../qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md) |
| S5 收口记录 | [2026-12-23 REQ-0302 S5 收口记录](../reviews/2026-12-23-req0302-s5-closure-record.md) |
| 关联错题本 | [2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本条仅调整后端 `POST /api/connections` 写盘后策略补编译控制流、`503 EXECUTION_RUNTIME_NOT_LOADED` 错误信封 `detail` 及 `GET /api/health` 纯内存 `policySync` 观测字段）
- 不改变：不新增或改动任何 WebUI 页面、路由、导航、表单控件或既有 `200` 正常态渲染结构

## 闭口层级

- 层级：功能合同
- 本条承诺：（1）将 `POST /api/connections`（非 `dryRun`）中 `scheduleCoalescedPolicyCompile()` 的触发从 `settleExecutionRuntime()` 异常路径解耦，保证只要 `ktx.yaml` 已写盘，即便重载单飞抛 `503 EXECUTION_RUNTIME_NOT_LOADED` 也必定按最新磁盘状态完成一次合并策略编译；（2）规范 `POST /api/connections` 写盘后遇 `503 EXECUTION_RUNTIME_NOT_LOADED` 的标准错误信封与中文提示，明确透出 `written: true`、`writtenFiles`（脱敏相对路径数组）、`policyCompiled`、`policyVersion`、`policyRuntimeAck`、`retryable: true` 与下一步恢复动作；（3）在 `GET /api/health`（纯内存只读，零磁盘 I/O）新增 `policySync` 轻量观测字段，采用「防抖后、读盘前」捕获单调写盘序号的机制，诚实反映连接创建写盘后的策略滞后或编译失败态。
- 本条出口：`SC-01`–`SC-06` 全部通过，后端定向单测与隔离 Docker `lean` 档并发新建连接 Day-0 回归全绿（100ms 间隔连续 5 次新建后运行时策略覆盖全部 5 个连接）。最低充分夹具档：`lean`（复用已有 named volume，小批量自建 5 条临时连接；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：修改 `ktx-mcp-reload.ts` / `mcp-process-work.ts` 的执行层重载单飞锁语义；将重载失败伪装成 HTTP `200`；改动 `PUT /api/connections/:connId/enabled-tables` 的 `ktx.yaml` 写锁内串行编译逻辑；重构 `updateConnectionEndpoint` / `removeConnection` / `addSchema` / `removeSchema` 等其他非本条范围路由的重载流程（本条 `policySync` 明确标注覆盖范围为连接创建写盘与合并策略编译路径）。
- 上线关系：本条收口不表示可上线。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对 `v0.44.0` `15bfc3c3d`）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/index.ts:2728-2775` | `POST /api/connections`（`!dryRun`）先写 `ktx.yaml` 与密钥文件（`writtenFiles` 为 `{ filePath: string }[]`），再执行 `reloadCatalog`，随后 `await settleExecutionRuntime(projectRoot, digestBefore, body.id)`，最后才调用 `await scheduleCoalescedPolicyCompile()`。 |
| F-A2 | `webui/server/index.ts:246-261` | `settleExecutionRuntime` 调用 `reloadKtxMcpAfterConfigWrite`；重载失败或单飞拒绝时直接抛出 `statusCode = 503`、`code = "EXECUTION_RUNTIME_NOT_LOADED"`，中断路由执行，后续 `scheduleCoalescedPolicyCompile()` 根本不会执行。 |
| F-A3 | `webui/server/proxy/policy-compile-coalescer.ts:59-100` & `webui/server/proxy/acl.ts:5644-5661` | `scheduleCoalescedPolicyCompile` 基于 `createLatestCoalescer` 实现，先等待 300ms 防抖窗口再执行 `compileFn()`（`queueEffectivePolicyCommit()`），窗口内并发 N 次请求折叠为最多 2 次编译（在途 + 1 次按最新磁盘状态的尾随编译），且记录 `causal-diagnostics` 的 `policy_compile` 事件。 |
| F-A4 | `webui/server/index.ts:1490-1503` | `GET /api/health` 仅从内存读取 `probeDataFromMemory`、`readHealthObservabilitySnapshot()` 与 `getCachedDetailReadinessReport()`，不触发同步磁盘扫描。 |
| F-A5 | `webui/server/index.ts:1441-1466` | 全局 `setErrorHandler` 支持透传 `error.detail` 与 `error.retryAfterSeconds`（映射为 `Retry-After` 响应头），统一输出 `{ ok: false, error: { code, message, detail? } }`。 |

### B. 测试与现场证据（Grade B）

- `REQ-0296` `AAGC-07` UAT（2026-12-22）：100ms 间隔连续 5 次 `POST /api/connections` 可全部触发 `503 EXECUTION_RUNTIME_NOT_LOADED`，5 个连接均已落盘 `ktx.yaml`，但运行时策略未重编译，直到后续无关写入触发编译才追平。

---

## 2. 关键设计

### D1：写盘后策略编译与重载异常彻底解耦（`webui/server/index.ts`）

- 在 `POST /api/connections` 的 `if (!dryRun)` 分支中，`createConnection` 成功写盘后立即调用 `markPolicyDiskWrite("connection_create")`；
- `settleExecutionRuntime(projectRoot, digestBefore, body.id)` 用 `try/catch` 包裹，**仅捕获重载未就绪异常**（`statusCode === 503 || code === "EXECUTION_RUNTIME_NOT_LOADED"`，记为 `reloadError`），非重载类未知异常不吞咽、不伪装成 `EXECUTION_RUNTIME_NOT_LOADED`（仍保证触发策略补编译后原样抛出或按既有错误处理）；
- **无论 `reloadError` 是否存在**，统一执行 `await scheduleCoalescedPolicyCompile()`：
  - 编译成功且 `policyRuntimeAck === true`：记录最新 `policyVersion` 与 `policyRuntimeAck: true`；
  - 编译成功但 `policyRuntimeAck === false`（例如 `degradedGlobal === true` 或存在运行时告警）：`policyCompiled: true`、`policyRuntimeAck: false`，不将 `policySync.lagging` 误报为健康收敛，记录脱敏原因；
  - 编译抛错：`policyCompiled: false`、`policyRuntimeAck: false`，保留滞后标记并记录脱敏失败原因（`lastCompileError`），不覆盖 `reloadError` 的主错误码 `EXECUTION_RUNTIME_NOT_LOADED`；
- **并发收敛性质**：100ms 间隔连续 5 次新建连接时，即使第 2–5 次在 `settleExecutionRuntime` 处命中重载单飞 `503`，5 次请求全部都会落入 `scheduleCoalescedPolicyCompile()`，由 `createLatestCoalescer` 合并为 1–2 次最新磁盘态全量编译，最终运行时策略必定包含全部 5 个新连接。

### D2：`503 EXECUTION_RUNTIME_NOT_LOADED` 回执语义澄清

- 当 `POST /api/connections` 在 `ktx.yaml` 已写盘后遭遇 `settleExecutionRuntime` 重载未就绪（`503`）时，保持 HTTP `503` 与 `Retry-After: 3`（可配），返回标准信封：
  ```json
  {
    "ok": false,
    "error": {
      "code": "EXECUTION_RUNTIME_NOT_LOADED",
      "message": "连接配置已保存，但执行层重载忙或暂未就绪，请稍后刷新状态或重试重载（无需重复新建）。",
      "detail": {
        "connectionId": "<id>",
        "written": true,
        "writtenFiles": ["ktx.yaml"],
        "policyCompiled": true,
        "policyVersion": "<version-or-null>",
        "policyRuntimeAck": true,
        "retryable": true,
        "nextAction": "retry_reload_or_refresh",
        "reloadHint": "等待当前重载完成后刷新连接列表，或调用运行时重载入口使执行层加载最新配置。"
      }
    }
  }
  ```
- **`writtenFiles` 脱敏约定**：从路由内 `{ filePath: string }[]` 提取相对文件名/路径字符串数组（如 `["ktx.yaml"]`；若写入密钥文件，仅展示脱敏占位名或项目内相对路径，**绝不**泄露绝对宿主机路径或密钥内容）。
- 若补编译失败，则 `policyCompiled: false`、`policyRuntimeAck: false`，并附带脱敏后的 `policyCompileError` 摘要。
- **执行层边界诚实声明**：补编译保证 Lucy 代理侧运行时策略与磁盘最新连接一致；若连续突发新建中后到请求被 `ktx-mcp-reload.ts` 单飞拒绝，KTX MCP 进程自身仍需待当前重载结束后的下一次重载或运维刷新动作加载最新 `ktx.yaml`，回执通过 `503` + `nextAction` + `reloadHint` 明确告知，绝不伪装成 `200 OK`。

### D3：`/api/health` 暴露内存态策略滞后观测（`policySync`）

- 新增轻量纯内存状态追踪器（`webui/server/proxy/policy-sync-state.ts`，零磁盘 I/O）：
  - `markPolicyDiskWrite(reason: string)`：写盘后单调递增 `diskWriteSeq`、更新 `lastDiskWriteAt` 与 `lastWriteReason`；
  - `currentPolicyDiskWriteSeq()`：返回当前 `diskWriteSeq`；
  - **关键时序约束（防防抖窗口竞态）**：`capturedSeq = currentPolicyDiskWriteSeq()` **必须在 `createPolicyCompileCoalescer` 内部的 300ms 防抖窗口结束之后、`compileFn()` 真正开始读盘之前**捕获（严禁在 `scheduleCoalescedPolicyCompile()` 入口外侧捕获）。这样：
    - 在防抖窗口内到达并合并进当次编译的所有写盘，`seq <= capturedSeq`，编译成功且 `ack === true` 后准确推进 `compiledWriteSeq = Math.max(compiledWriteSeq, capturedSeq)`，当 `compiledWriteSeq >= diskWriteSeq` 时 `lagging` 自动归零；
    - 在读盘开始之后到达的新写盘，`diskWriteSeq > capturedSeq`，当前编译完成不会误清 `lagging`，直到尾随编译完成才归零；
  - `recordPolicyCompileFailure(errorSummary)`：保持 `lagging = (compiledWriteSeq < diskWriteSeq) || lastCompileFailed`，记录脱敏 `lastCompileError` 与 `lastErrorAt`。
- `GET /api/health` 的 `data` 增量返回：
  ```json
  "policySync": {
    "scope": "connection_create_and_coalesced_compile",
    "lagging": false,
    "diskWriteSeq": 5,
    "compiledWriteSeq": 5,
    "lastCompiledPolicyVersion": "...",
    "lastDiskWriteAt": "2026-12-22T15:30:00.000Z",
    "lastCompileError": null
  }
  ```
- 范围诚实性：`scope` 字段明确标示其追踪口径为连接创建写盘与合并策略编译路径，不冒充覆盖未接入的其他配置写盘路由。

---

## 核心流程（伪代码）

```text
// A. 策略编译合并器内部（policy-compile-coalescer.ts / acl.ts）
function runCoalescedCompile():
  if windowMs > 0:
    await sleep(windowMs)                              // 300ms 防抖窗口
  capturedSeq = currentPolicyDiskWriteSeq()            // 防抖后、读盘前捕获，避免窗口内并发写导致 lagging 永久不归零
  try:
    status = await queueEffectivePolicyCommit()        // 读取最新磁盘态并提交运行时策略
    ack = ackKtxWritePolicyRuntime(status)
    if ack.policyRuntimeAck:
      recordPolicyCompileSuccess(status.policyVersion, capturedSeq)
    else:
      recordPolicyCompileDegraded(status.policyVersion, summarizeIssues(ack.policyRuntimeIssues))
    return status
  catch err:
    recordPolicyCompileFailure(sanitizeError(err))
    throw err

// B. POST /api/connections（!dryRun）
function handleCreateConnection(body):
  validate(body)                                       // 400 / 409 提前退出，不调用 markPolicyDiskWrite (SC-05)
  result = await createConnection(projectRoot, body, false, opts)
  writtenFilePaths = sanitizeWrittenFilePaths(result)
  markPolicyDiskWrite("connection_create")             // 写盘成功即递增 diskWriteSeq

  try:
    catalogRun = await reloadCatalog(projectRoot, { connectionId: body.id })
  catch catalogErr:
    logError(catalogErr)

  reloadError = null
  unexpectedError = null
  try:
    executionRuntimePending = await settleExecutionRuntime(projectRoot, digestBefore, body.id)
  catch err:
    if isExecutionRuntimeNotLoaded(err):               // statusCode === 503 || code === "EXECUTION_RUNTIME_NOT_LOADED"
      reloadError = err
    else:
      unexpectedError = err

  // 无论 reloadError / unexpectedError 是否存在，已写盘必须触发合并策略补编译 (SC-01, SC-02)
  policyCompiled = false
  policyVersion = null
  policyRuntimeAck = false
  policyCompileError = null
  try:
    status = await scheduleCoalescedPolicyCompile()
    policyCompiled = true
    policyVersion = status.policyVersion || null
    ack = ackKtxWritePolicyRuntime(status)
    policyRuntimeAck = ack.policyRuntimeAck
    if !policyRuntimeAck:
      policyCompileError = summarizeIssues(ack.policyRuntimeIssues)
  catch compileErr:
    policyCompiled = false
    policyRuntimeAck = false
    policyCompileError = sanitizeError(compileErr)     // SC-04: 诚实披露，不覆盖主错误码

  if unexpectedError != null:
    throw unexpectedError

  if reloadError != null:                              // SC-03: 保持 503 + Retry-After，增量 detail 明确已落盘与补编译状态
    reply.header("Retry-After", String(retryAfterSec))
    return reply.code(503).send({
      ok: false,
      error: {
        code: "EXECUTION_RUNTIME_NOT_LOADED",
        message: "连接配置已保存，但执行层重载忙或暂未就绪，请稍后刷新状态或重试重载（无需重复新建）。",
        detail: {
          connectionId: body.id,
          written: true,
          writtenFiles: writtenFilePaths,
          policyCompiled,
          policyVersion,
          policyRuntimeAck,
          retryable: true,
          nextAction: "retry_reload_or_refresh",
          reloadHint: "等待当前重载完成后刷新连接列表，或调用运行时重载入口使执行层加载最新配置。",
          ...(policyCompileError ? { policyCompileError } : {})
        }
      }
    })

  // SC-06: 既有 200 成功路径保持完全向后兼容
  executionAck = await executionAckForConnection(body.id)
  return { ok: true, data: { ...result, policyVersion, policyRuntimeAck, ... } }
```

---

## 3. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 重载 503 后补编译 | 模拟 `settleExecutionRuntime` 抛出 `503 EXECUTION_RUNTIME_NOT_LOADED` 时，`POST /api/connections` 仍调用 `scheduleCoalescedPolicyCompile()`，运行时策略包含新写入的连接，且 `policySync.lagging === false`、`compiledWriteSeq >= diskWriteSeq`。 |
| SC-02 | 并发突发收敛与窗口竞态 | 以 100ms 间隔连续发起 5 次 `POST /api/connections`（后到请求命中重载单飞 503），全部 5 个连接均写入 `ktx.yaml` 且合并编译结束后运行时策略覆盖全部 5 个连接（编译次数 < 请求次数，记录在 `causal-diagnostics.jsonl`），且 `/api/health.data.policySync.lagging === false`（验证防抖窗口内写盘不会导致 `lagging` 卡死）。 |
| SC-03 | 503 回执语义与异常区分 | 写盘后遇重载 503 时，响应状态为 `503`、含 `Retry-After`，`error.code === "EXECUTION_RUNTIME_NOT_LOADED"`，`error.detail.written === true`、`writtenFiles` 为脱敏相对路径字符串数组、`policyCompiled === true`、`policyVersion` 非空，中文提示明确告知已保存且无需重复新建；非重载类异常不被误包装为 `EXECUTION_RUNTIME_NOT_LOADED`。 |
| SC-04 | 编译失败/降级诚实披露 | 模拟重载 503 且补编译同时抛错（或 `policyRuntimeAck === false`）时，回执 `policyCompiled`/`policyRuntimeAck` 与 `policyCompileError` 诚实反映失败态，`/api/health` 中 `policySync.lagging === true` 且 `lastCompileError` 非空（脱敏）；随后一次成功编译后 `lagging` 自动恢复为 `false`。 |
| SC-05 | 未落盘失败不误报 | 校验失败（400）或重名冲突（409）未写盘时，不触发 `markPolicyDiskWrite`、不触发策略编译、不改变 `policySync.diskWriteSeq` 与 `policySync.lagging`。 |
| SC-06 | 兼容性与单飞不变 | 既有单次 `POST /api/connections` 成功路径（200）响应体向后兼容；执行层重载单飞并发保护测试全绿；`/api/health` 保持纯内存读取（零磁盘 I/O）。 |

---

## 4. 风险与边界

| 风险 | 缓解措施 |
| --- | --- |
| 重载 503 场景下等待 `scheduleCoalescedPolicyCompile()` 增加 300ms 合并窗口耗时 | 合并窗口默认 300ms 且仅在写盘后执行，远低于客户端超时；相比遗留永久策略滞后，300ms 确定性收敛收益显著大于延迟。 |
| 并发写盘发生在 300ms 防抖窗口内导致旧序号覆盖新写盘或 `lagging` 卡死 | 强制在防抖窗口结束后、读盘开始前捕获 `capturedSeq`，仅推进 `compiledWriteSeq = Math.max(compiledWriteSeq, capturedSeq)`，`lagging` 由 `compiledWriteSeq < diskWriteSeq || lastCompileFailed` 派生。 |
| 已有调用方断言 503 响应体不含顶层破坏字段 | 所有新增字段均增量放入 `error.detail`，保持既有 `ok: false` / `error.code` / `error.message` 顶层结构不变。 |
| 突发新建后 KTX MCP 自身尚未加载第 2–5 个连接 | 本条明确不改执行层单飞语义，通过 `503` + `nextAction` + `reloadHint` 诚实告知调用方执行层待重载，避免误以为执行层已加载。 |

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 并发新建连接触发重载 503 后，运行时策略长期落后于磁盘，新连接可能处于策略未收敛状态 | 写盘后必经合并策略补编译收敛，新连接在策略层不再出现静默滞后；未触碰报告渲染路径 | `P1·问数面 ↑／P1·报告面 ＝` | `SC-01`、`SC-02`；未触碰 Live Report 渲染路径 | — |
| P2 治理方 | 连续/批量新建连接遇 503 时回执仅提示「执行层未加载」，易误判未保存而重复提交触发 409，且需额外无关写入才能触发策略编译 | 503 回执明确告知配置已保存（`written: true`）、无需重复新建与策略编译状态，且并发新建自动收敛策略编译 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-01`–`SC-05`；未触碰语义层建模与口径路径 | — |
| P3 运维方 | `/api/health` 无法看出策略是否落后于磁盘写盘或补编译是否失败 | `/api/health` 纯内存暴露 `policySync`（`lagging`、`diskWriteSeq`、`compiledWriteSeq`、`lastCompileError`），便于巡检与排障 | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-01`、`SC-04`、`SC-06`；不改部署脚本与持久化 Schema | — |
| P4 管理层 | 不直接调用连接创建接口与健康检查底层字段 | 入口配置一致性与排障透明度提升，概览与指标口径未变 | `＝` | 未触碰管理层概览与指标报告路径 | — |

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「连接」「执行层」「策略编译」「健康检查」等既有术语；`EXECUTION_RUNTIME_NOT_LOADED`、`policySync`、`policyCompiled`、`policyVersion`、`policyRuntimeAck` 为接口机器字段，错误提示面向用户使用规范中文文案）。

---

## 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.0` | `2026-12-22` | 完成 S2 独立终审闭环（[终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md)）并获委托人批准定稿与 S3 开发授权：补齐形态门禁（元数据阶段/状态、交互合同豁免、闭口层级上线关系与 `lean` 夹具档、标准伪代码小节、4 画像表、Terminology Compliance、索引登记）；修正 `capturedSeq` 为「防抖后、读盘前」捕获消除窗口竞态；明确 `policySync.scope` 边界、`reloadError` 异常过滤、`writtenFiles` 脱敏数组与编译降级处理。阶段推进至 `S3`。 |
| `v1.0`（S5） | `2026-12-23` | 委托人明示接受 SC-02 真实栈合并比子项 GAP（PASS WITH GAP），补齐 [S5 收口记录](../reviews/2026-12-23-req0302-s5-closure-record.md) 并正式推进至 `S5`。 |
| `v1.0`（UAT） | `2026-12-23` | 完成 T1–T4 实施、44/44 单测回归与隔离 Docker `lean` Day-0 UAT；首跑修复会话级 `writtenFiles` 并发串扰；复跑 5 连接全落盘、运行时策略覆盖 5 连接、503 信封合规、`policySync.lagging=false`、livez P99 7ms；SC-02 合并比在真实写锁+CLI 测试串行下未观测（5/5），登记 GAP 至 `S4.1` 待委托人裁决。 |
| `v0.1-draft` | `2026-12-22` | S1 初始草案。 |
