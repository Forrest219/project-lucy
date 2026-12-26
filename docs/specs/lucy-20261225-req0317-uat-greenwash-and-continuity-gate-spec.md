# REQ-0317：UAT 防 503 洗绿与进程连续性硬门禁 Spec

| 字段 | 值 |
| --- | --- |
| 文档类型 | 功能合同 Spec（工程治理门禁） |
| 稳定 ID | `REQ-0317` |
| 台账号 | 无 |
| 版本 | `v1.1` |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS WITH FINDINGS 已收口（2026-12-25 完成 Wave 1–3、独立 CR PASS 与隔离 Docker `lean`+`scale` 实栈 UAT；零产品运行时代码改动；外置产品 Finding `F-01` 如实暴露未洗绿；≠ 可上线） |
| 目标版本 | `—`（工程门禁治理，不入产品核心分母；随主干合入后立即保护全部后续版本 UAT） |
| 关联 Backlog | [`REQ-0317`](../backlog/entries/REQ-0317-uat-greenwash-and-process-continuity-gate.md) |
| 关联 Plan | [`lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md`](../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) |
| 关联 UAT | [`UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE`](../qa/uat/suites/uat-greenwash-and-continuity-gate/suite.md) |
| 关联错题 | [`2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md`](../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md) |
| 独立终审 | [S2 独立对抗终审记录（三轮闭环，裁决 READY）](../reviews/2026-12-25-req0317-s2-final-review.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-25-req0317-s5-closure-record.md) · [2026-12-25 lean+scale 跑次报告](../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md) |
| 最后更新 | 2026-12-25 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `scripts/uat/` 门禁工具层建立 fail-closed 进程连续性校验（`processRunId` 恒定与 `unclean_exit_detected === 0`）、消除已定性 3 个 UAT 脚本的 503/5xx/4xx 洗绿与静默重试（含伴随封装兼容），并为新增及已治理脚本建立静态防回潮检查，使容器内进程崩溃重启与非预期 503 无法再被标为 `PASS`。
- 本条出口：`SC-01`–`SC-09` 全部具备可复核自动化单测、静态门禁、`npm run test:ci-workflow-contracts` 及隔离 Docker `lean` / `scale` 实栈跑次证据（含精确 PID `SIGKILL` 进程内重启对抗负控与 `UAT_CACHE_BUST=1` 503 负控），测试台 `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` 为 `PASS`。
- 不在本条出口：产品运行时代码改动（`webui/server/`、`webui/src/`）、`audit_summary` 服务端单飞合并或限流槽位调整、全库其余历史 `docker inspect` UAT 脚本的批量迁移（归 Phase 2 后续分批收口）、整库发布取证与客户环境现场验证。
- 上线关系：本条收口不表示可上线。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本 Spec 仅涉及 `scripts/uat/` 验收门禁脚本、单元测试、静态门禁检查与 CI 契约测试登记，不改动 `webui/src/` 与 `webui/server/` 运行时行为）。
- 不改变：所有既有 WebUI 路由、页面布局、导航与前端交互控件，默认不做前台浏览器验证。

## 1. 背景与源码事实基线

本 Spec 承接 2026-12-25 错题 [`2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md`](../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md)，并经主干基线 `origin/main @ c902d0d1` 源码逐项核对，确认下列现网事实约束本合同设计：

1. **`processRunId` 与 `unclean_exit_detected` 的权威数据源**：
   - `GET /api/health`（`webui/server/index.ts:1494-1508`、`webui/server/runtime/health-observability.ts:16-31`）**不返回 `processRunId`**，仅返回 `uptimeS`、`eventLoop`、`displayBusy`、`selfHeal`、`mcpCapacity` 等字段。
   - HTTP 权威入口为管理员端点：
     - `GET /api/admin/diagnostics/runtime-summary?hours=1`（`webui/server/admin/diagnostics-incident-bundle.ts:587-710`）：返回 `data.processRunId`、`data.startedAt`、`data.uptimeS`、`data.window.until`（服务端时间戳）与 `data.lastUncleanExit`（含 `detectedAt`；`readCausalDiagnosticsV2` 按 `tsMs` 降序返回，故 `entries.find(...)` 为最新一条）。
     - `GET /api/admin/diagnostics/causal?kind=unclean_exit_detected&sinceMs=<ms>&limit=50`（`webui/server/admin/causal-diagnostics-routes.ts:53-98`、`webui/server/runtime/causal-diagnostics.ts:343-385`）：返回 `data.entries`（最新优先）、`data.totalMatched`（真实命中总数，不受 `limit` 截断）与 `data.processRunId`。
   - 容器内黑盒文件权威入口为 `/data/lucy/.ktx-ui/runtime-heartbeat.json`（含 `processRunId`、`pid`、`startedAt`、`updatedAt`、`cleanExit`，每 `5_000ms` 周期刷新，见 `webui/server/runtime/runtime-blackbox.ts:27-92, 128-193`）、重启归档文件 `runtime-heartbeat.prev.json` 与 `/data/lucy/.ktx-ui/causal-diagnostics.jsonl`（权威时间戳字段为数字 `tsMs`，见 `webui/server/runtime/causal-diagnostics.ts:224`）。
2. **容器内 Supervisor 重启模型**：
   - `scripts/runtime/docker-entrypoint.sh:1293-1325, 1621` 通过 `lucy_supervise_webui_and_ktx` 托管 WebUI Node 子进程。当 WebUI Node 进程因 OOM 或 `SIGKILL` 退出时，supervisor 调用 `lucy_webui_supervisor_replace "unexpected_exit"` 在容器内原地拉起新进程，启动时执行 `initRuntimeBlackbox` 尸检写入 `unclean_exit_detected` 并生成新 `PROCESS_RUN_ID`，但 Docker `RestartCount` 与 `State.StartedAt` 均不变。
3. **`audit_summary` 服务端并发、超时与缓存契约**：
   - `webui/server/admin/audit.ts:488-515, 4983-5046`：`GET /api/admin/audit?includeSummary=1` 按 `makeSummaryCacheKey(since, until, filterHash)` 查 `30_000ms`（30s）TTL 内存缓存；**缓存 miss 时无单飞合并，拿到许可后也不再复查缓存**，直接进入 `withHeavyWorkPermit({ class: "audit_summary", identity: actor.actorId, deadlineMs: 5000 })`。
   - `webui/server/runtime/heavy-work-capacity.ts:13-17, 352`：`HEAVY_MAX_RUNNING_PER_CLASS = 1`（严格串行）、`HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`（单身份共 5 槽）、单请求排队上限 `deadlineMs = 5_000ms`（加 `100ms` 调度容差 = `5.1s`），超时触发 `queueTimeout` → 返回 `503 AUDIT_QUERY_BUSY`。
   - 2026-12-22 百万行 `scale` 实测（`2026-12-22-req0296-uat/scale/legacy-c8/AAGC-04.json`）显示单次冷查 `audit_summary` 耗时 p50 = `1.34s–1.68s`、p95 = `1.89s–2.11s`、max = `2.40s`。且 `getSummaryFromCache(key)` 命中时**不刷新 `expiresAt`（固定 30s TTL，非滑动 TTL）**。因此在 60s 压测窗内，即便固定单一 `anchorMs`，`t = 30s` 过期瞬间 4 路并发同时 miss 仍会令第 4 路排队约 `3 × 1.8s = 5.4s > 5.1s` 确定性触发 `503 AUDIT_QUERY_BUSY`。可用性压测必须采用**双缓冲分钟桶 Epoch 轮换预热**（每 20s 由单路刷新器预热新缓存键 `anchor_0 - epoch * 60_000` 后原子切换 `activeAnchorMs`，确保冷未命中并发严格为 `1` 且旧桶过期前无缝切入新桶），把超额冷未命中严格留给 `UGCG-04` 负控。
4. **`UAT-OPS-STEP-07` 与 `GET /api/admin/ops-steps` 真实路由契约**：
   - `webui/server/admin/ops-step-uat.ts:39-41, 74, 167-188, 204-211`：`POST /api/admin/ops-step-uat/stdout-failure` 返回 HTTP `200 { ok: true }`；`POST /api/admin/ops-step-uat/sync-section` 固定返回 HTTP `202`；上述路由受容器环境变量 `LUCY_OPS_STEP_UAT=1` 门控（未开启时未注册，返回 `404`）。
   - `webui/server/admin/ops-steps.ts:76-96` 与 `webui/server/runtime/ops-step-journal.ts:76-88`：`GET /api/admin/ops-steps` 返回 HTTP `200`，其 `data` 直接**顶层平铺** `stdoutWriteFailed`（boolean）、`stdoutDroppedCount`（number）、`fileWritable`（`"ok" | "error" | "unknown"`）、`fileDroppedCount`、`formatDroppedCount`、`fileWriteReason`、`historyResidual` 等字段，**不存在 `data.writeHealth` 嵌套对象**。
5. **哨兵既有伴随调用与 CI 契约门禁边界**：
   - `scripts/uat/lib/soak-sentinel-companion.mjs:17-50` 封装启动 `stability-sentinel --mode=gate`，当前未透传连续性参数；既有调用方 `scripts/uat/integration-mcp-capacity-run.mjs:229-239` 未提供管理员凭据。`stability-sentinel` 默认严格门禁升级必须同步改造伴随封装与迁移调用方。
   - `scripts/gates/lucy-ci-workflow.test.mjs:403-407` 对 `scripts/gates/run-spec-suite.sh` 做精确命令数组断言；`scripts/gates/root-test-registry.test.mjs:25-39` 强制要求 `git ls-files scripts` 下全部 `*.test.mjs` 精确登记在 `scripts/gates/root-test-registry.json`。
6. **隔离工作树物理隔离边界**：
   - 当前分支 `fix/uat-greenwash-and-process-runid-gate` 留有 S1 阶段预先编写的 8 个 `scripts/uat/` 预研原型文件（未改动 `webui/server/` 与 `webui/src/`）。**S2 冻结提交严格仅包含 `docs/` 目录与终审记录，严禁夹带任何 `scripts/uat/` 预研文件**；待委托人明示授予 S3 开发授权后，按本 Spec v1.1 逐项重写/修复上述缺陷并补齐 CI 契约登记。

## 2. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 仅间接承受门禁失守风险；门禁脚本不触碰 MCP 问数或 Live Report 路径 | 门禁拦截 503 洗绿与容器内崩溃重启，降低线上可用性回归流入发布候选的概率；纯 MCP 问数与 Live Report 路径代码零改动 | `＝` | 未触碰 `webui/server/proxy/`、MCP 协议与 Live Report 路径；`SC-01`–`SC-09` 仅限 `scripts/uat/` 与静态/CI 门禁 | — |
| P2 治理方 | 治理控制台与权限/语义模型零改动；管理端审计与角色名册在压测中出现 99% 503 或进程重启时可能被错误放行 | 治理控制台代码零改动；`AAGC-04` 与角色压测门禁如实暴露 503 与进程重启，阻断带病变更进入发布候选 | `＝` | 未触碰 `webui/src/` 与治理写路径；`SC-03`、`SC-04`、`SC-05` 仅改进 UAT 验收脚本 | — |
| P3 运维方 | **P3·运行观察面**：UAT 脚本与 `stability-sentinel` 对容器内 supervisor 进程重启失明、允许 99% 503 洗绿，导致运维发版前误判健康（`2026-12-22 AAGC-04` 实证）；**P3·交付运维面**：无凭据运行 `stability-sentinel --mode=gate` 或通过 `startSoakSentinel` 调用可直接退出 0，但连续性实际未核验 | **P3·运行观察面 ↑**：`processRunId` 漂移与 `unclean_exit_detected > 0` 100% 触发 fail-closed FAIL（`SC-01`、`SC-02`、`SC-07`）；**P3·交付运维面 ↓**：`stability-sentinel --mode=gate` 默认要求提供管理员凭据或容器通道，无法再零配置静默过关 | `P3·运行观察面 ↑／P3·交付运维面 ↓` | `SC-01`、`SC-02`、`SC-07`、`UGCG-01`/`02`/`07`；`scripts/uat/stability-sentinel.mjs`、`scripts/uat/lib/soak-sentinel-companion.mjs`、`scripts/uat/integration-mcp-capacity-run.mjs` | ① 无管理员凭据但具备容器执行权的隔离 Docker 实况：CLI 传 `--continuity-mode=container --container=<name>`（或 `startSoakSentinel({ continuityMode: "container", container })`）走黑盒文件核验；② 纯外部只读拨测或明确无需连续性门禁的实况：用 `--mode=observe` 或显式 `--allow-unauthenticated-no-continuity`（`startSoakSentinel({ allowUnauthenticatedNoContinuity: true })`，报告标注 `continuityVerified: false`，严禁主张连续性通过）；③ 同步迁移既有无凭据调用方 `integration-mcp-capacity-run.mjs`，对应 `SC-02`、`UGCG-02`。产品级复核结论：仅收紧仓库内部测试门禁脚本，不阻断任何产品运行主路径（含纯 MCP），不违反「主路径可用性优先」原则 |
| P4 管理层 | **P4·口径质量面**：验收报告仅展示 `verdict: "PASS"`，掩盖 99.33% 503 与 2 次进程重启，导致发布质量评估失真；**P4·业务结果面**：对外经营指标与报告模板未触碰 | **P4·口径质量面 ↑**：验收产物强制输出 `statuses` 原始分布、`ratio503`、`continuityVerified` 与重试留痕，拒绝以洗绿结果宣称就绪；**P4·业务结果面 ＝**：不触碰对外报告、指标口径与客户叙事代码 | `P4·口径质量面 ↑／P4·业务结果面 ＝` | 口径质量面：`SC-03`、`SC-04`、`SC-05`、`UGCG-03`/`04`/`05` 结构化报告字段；业务结果面：未触碰 `webui/src/`、报告模板与业务指标定义 | — |

## 3. 功能范围与详细合同

### 3.1 共享进程连续性硬门禁库（`scripts/uat/lib/process-continuity-gate.mjs`）

1. **HTTP 通道 `captureProcessContinuityHttp({ baseUrl, cookie, sinceMs, timeoutMs, fetchFn })`**：
   - 并行请求：
     - `GET /api/admin/diagnostics/runtime-summary?hours=1`
     - `GET /api/admin/diagnostics/causal?kind=unclean_exit_detected&sinceMs=<safeSince>&limit=50`
   - 提取字段：
     - `processRunId`：优先取 `summaryJson.data.processRunId`，非空 trim 字符串；缺失置 `null`。
     - `serverNowMs`：解析 `summaryJson.data.window.until` 的毫秒时间戳（服务端权威时钟，缺失置 `null`）。
     - `startedAt`、`uptimeS`、`lastUncleanExit`（来自 `summaryJson.data`）。
     - `uncleanExitCount`：当 `causalRes.status === 200` 且 `Array.isArray(causalJson?.data?.entries)` 时，取 `Math.max(filteredEntries.length, Number.isFinite(causalJson.data.totalMatched) ? causalJson.data.totalMatched : 0)`，防止超过 `limit=50` 时截断漏计；端点非 200、JSON 解析失败或 `entries` 非数组时置 `null`（触发 fail-closed）。
   - **纯服务端时钟锚定（消除宿主机时钟偏移陷阱）**：
     - 跑前先采 `before = captureProcessContinuityHttp(...)`。窗口权威起点 `effectiveSinceMs` 优先取 `before.serverNowMs`（精确对齐服务端写 `causal-diagnostics.jsonl` 的时钟）；**仅当 `before.serverNowMs === null` 时**回退宿主机 `Math.max(0, sinceMs - 1000)`。禁止使用 `Math.min(sinceMs, before.serverNowMs)` 混用两套时钟。
2. **容器黑盒文件通道 `captureProcessContinuityContainer(containerName, sinceMs)`**：
   - 在容器内读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json`、`runtime-heartbeat.prev.json` 与 `/data/lucy/.ktx-ui/causal-diagnostics.jsonl`（容器内同步读取 `Date.now()` 作为 `serverNowMs` 返回）。
   - **时间戳解析优先级**：过滤 `causal-diagnostics.jsonl` 时优先比较数字权威字段 `typeof e.tsMs === "number" ? e.tsMs : Date.parse(e.ts)` >= `safeSince`。
   - **区分 `ENOENT` 与真实读错误（消除 fail-open）**：
     - `runtime-heartbeat.json` 缺失、JSON 损坏、或 `processRunId` 非非空字符串 → `processRunId = null`（fail-closed）。
     - `causal-diagnostics.jsonl`：仅当 `err.code === "ENOENT"` 且 `runtime-heartbeat.json` 有效读取时，记 `causalFileState = "enoent"`、`uncleanExitCount = 0`；若遇权限错误（`EACCES`）、IO 错误或文件存在但存在 JSON 解析损坏行（`causalParseErrors > 0`），须置 `uncleanExitCount = null`，触发 fail-closed。
   - **交叉兜底（非唯一判据）**：同步读取 `runtime-heartbeat.prev.json`（注：`runtime-blackbox.ts:189` 心跳间隔 `5_000ms`，其 `updatedAt` 可能早于崩溃时刻最多 5s）。若存在且 `cleanExit !== true` 且 `(Date.parse(updatedAt) >= safeSince - 5000)` 且 `prev.processRunId !== current.processRunId`，置 `prevHeartbeatUnclean = true`。
3. **统一评估器 `evaluateProcessContinuity(before, after, options)`**：
   - 选项：`{ sinceMs?: number, allowPreexistingUnclean?: boolean }`，默认 `allowPreexistingUnclean = false`。
   - 全部 6 条硬红线（任一违背即 `pass: false, verdict: "FAIL"`，并输出精确 `violations[].rule`）：
     1. `process_run_id_missing_before`：`before.processRunId` 缺失或空串。
     2. `process_run_id_missing_after`：`after.processRunId` 缺失或空串。
     3. `process_run_id_changed`：`before.processRunId !== after.processRunId`。
     4. `unclean_exit_unverified`：`before.uncleanExitCount === null` 或 `after.uncleanExitCount === null`（含容器通道 `causalParseErrors > 0`）。
     5. `unclean_exit_detected_before_window`：当 `allowPreexistingUnclean !== true` 且 `before.uncleanExitCount > 0` 时，拒绝在已污染基线上继续判绿。
     6. `unclean_exit_detected`：满足以下任一即触发——
        - `after.uncleanExitCount > 0`（若 `allowPreexistingUnclean === true` 且跑前已存在记录，仅在新增计数 > 0 或出现新 `detectedAt > beforeDetectedAtMs` 时触发）；
        - `after.lastUncleanExit?.detectedAt` 有效且 `Date.parse(detectedAt) >= effectiveSinceMs`（当 `allowPreexistingUnclean === true` 时仅当严格晚于 `before.lastUncleanExit?.detectedAt` 触发）；
        - 容器通道 `after.prevHeartbeatUnclean === true`。
   - 返回固定结构 `{ pass, verdict, violations, detail: { processRunIdBefore, processRunIdAfter, uncleanExitCount, lastUncleanExit, effectiveSinceMs } }`。

### 3.2 全局稳定性哨兵硬门禁与伴随封装升级（`stability-sentinel.mjs` + `soak-sentinel-companion.mjs`）

1. **CLI 参数与伴随封装同步升级**：
   - `scripts/uat/stability-sentinel.mjs` 新增：
     - `--continuity-mode=http|container|off`（默认：`--mode=gate` 下为 `http`；`--mode=observe` 下在提供凭据时自动开启 `http`，否则 `off`）；
     - `--container=<name>`（供 `--continuity-mode=container` 使用）；
     - `--allow-unauthenticated-no-continuity`（仅当显式传入时允许 `--mode=gate` 在无凭据/无容器模式下关闭连续性核验，输出摘要顶层写入 `continuityVerified: false`，测试台严禁据此主张连续性通过）。
   - `scripts/uat/lib/soak-sentinel-companion.mjs` 的 `startSoakSentinel()` 同步扩展透传 `continuityMode`、`container`、`allowUnauthenticatedNoContinuity` 参数至子进程 CLI。
   - **既有调用方迁移**：更新 `scripts/uat/integration-mcp-capacity-run.mjs:229-239`（优先传管理员凭据或 `--continuity-mode=container`，在无凭据/无容器实况下显式传 `allowUnauthenticatedNoContinuity: true` 并如实标注），并同步更新 `scripts/uat/__tests__/stability-sentinel.test.mjs` 中原有无凭据 `--mode=gate` 夹具测试。
2. **`--mode=gate` 下 Fail-Closed 合同**：
   - 若 `--mode=gate` 且 `--continuity-mode=http` 且未提供 `--admin-id`+口令且未传 `--allow-unauthenticated-no-continuity` → 参数校验直接报错返回退出码 `2`；若 `--continuity-mode=container` 但缺 `--container` → 返回退出码 `2`。
   - **服务端时钟锚点**：首次成功调用 `runtime-summary` 时，将 `runtimeContext.serverStartedAtMs = cont.serverNowMs`（仅在未成功获取服务端时间时回退 `startedAt`），用于后续每轮 `sinceMs` 与 `lastUncleanExitDetectedAt` 判定，消除宿主机与容器时钟偏差。
   - **401 即时重登与失败落盘契约**：
     - 当 `cont.summaryStatus === 401 || cont.causalStatus === 401` 且配置了管理员凭据时，当轮**立即**发起一次 `POST /api/auth/login`（不受 `--login-every` 间隔延迟）；
     - 若重登成功（`200 && ok === true && cookie`）：更新 `runtimeContext.cookie` 并立刻复采一次 `captureProcessContinuityHttp` 写入 `sample.runtime`；
     - 若重登失败（如重启瞬间返回 `0`/`503`/`401`）：清空过期 `runtimeContext.cookie = ""`，将本次失败结果写入 `sample.login`（`ok: false`），并保留原失败的 `sample.runtime`（`processRunId: null, uncleanExitCount: null`），确保 `evaluateGate` 同轮触发 `login_availability` 与 `continuity_unverified` 双重硬失败，绝不静默吞掉。
   - **`evaluateGate(samples, thresholds, gateOptions)` 新增硬红线**：
     - `continuity_unverified`：当 `requireContinuity === true`（`gate` 模式非显式降级默认）时，若任意一轮 `sample.runtime == null`、`processRunId == null` 或 `uncleanExitCount == null`，或整程 `observedProcessRunIds.length === 0`，必判 `FAIL`。
     - `process_run_id_changed`：`observedProcessRunIds.size > 1`。
     - `unclean_exit_detected`：任一轮 `uncleanExitCount > 0`，或 `lastUncleanExitDetectedAt` 晚于等于 `serverStartedAtMs`（或回退 `startedAt`）。
   - 汇总输出新增 `continuityVerified: boolean`、`continuityUnverifiedTicks: number`、`observedProcessRunIds: string[]`、`uncleanExitSignals: number`。

### 3.3 `AAGC-04` 压测防洗绿与容量校准分账（`scripts/uat/req0296-0297-scale-uat.mjs`）

1. **硬门禁断言 `evaluateAagc04(...)`**：
   - 彻底移除 `calls.every(c => c.status !== 502)` 弱断言，替换为 6 项硬红线：
     1. 夹具水位 `rows >= 1_000_000`；
     2. `/api/livez` 100% HTTP `200` 且样本数 > 0；
     3. `/api/livez` P99 < 200ms；
     4. 审计查询请求 **100% HTTP `200`**（`calls.length > 0 && non200 === 0`，含 `warmupFailures.length === 0`，零 503/5xx/4xx/超时）；
     5. 进程连续性门禁通过（`evaluateProcessContinuity` `pass === true`）；
     6. 容器运行稳定（`containerBefore` 与 `containerAfter` 一致且 `running === true`）。
   - 返回结构必须包含顶层 `verdict`（`"PASS" | "FAIL"`）、`failureReasons: string[]`（含非 200 计数、`count503` 与 `ratio503` 百分比）、`summaryMetrics: { totalCalls, ok200, non200, count503, ratio503, count5xx }`、`warmup`、`livez`、`perWindow`、`continuity`、`checks`。
   - CLI 主进程当 `verdict !== "PASS"` 时必须以退出码 `1` 退出；保留 `isMain` 守卫供单测直接导入。
2. **凭据契约与 `UAT_TRACE=1` 兼容**：
   - 登录凭据优先读取 `LUCY_DEMO_ADMIN_ID` / `LUCY_DEMO_ADMIN_PASSWORD` 或 `LUCY_DEMO_LOGIN_FILE`（与 `fixtures.md` 对齐），回退兼容原 `adminId: "uatowner0296"` + `path.join(UAT_OUT, ".owner-password")`。
   - `UAT_TRACE=1`（`traceSchema=1` 路径不走 `includeSummary=1` 的 30s 摘要缓存）时，跳过 `includeSummary=1` 摘要预热与 Epoch 轮换预热，仅记录 `warmup: { skipped: true, reason: "trace_path" }`。
3. **可用性压测与冷缓存背压负控严格分账（按真实容量算术校准）**：
   - **默认可用性压测模式（`UAT_CACHE_BUST=0`，默认，双缓冲 Epoch 轮换预热）**：
     - 基准锚点 `anchor_0 = Math.floor(runStartedAtMs / 60_000) * 60_000`，默认 `UAT_CONCURRENCY = 4`（支持环境变量覆写）；
     - `t = 0s`：开压前对 `epoch = 0`（`anchor_0`）全部目标窗口串行执行 1 次缓存预热（`warmup` 结果落盘，任一预热非 200 记入 `warmupFailures` 直接判 FAIL，不洗绿），预热成功后发布 `activeAnchorMs = anchor_0`，启动并发 worker 始终读取当前 `activeAnchorMs`；
     - 每 `20_000ms`（早于当前桶 30s 固定 TTL 到期前 10s，留足 3 窗口串行预热 `3 × 2.4s = 7.2s < 10s` 余量）：独立单路刷新器递增 `epoch += 1`，构造**新缓存键** `nextAnchorMs = anchor_0 - epoch * 60_000`（严格 `<= runStartedAtMs`，不触碰未来时间），单路串行预热新桶全部目标窗口（冷未命中并发严格 = 1，零排队；若任一预热非 200 记入 `warmupFailures` 判 FAIL），全部 200 后**原子切换 `activeAnchorMs = nextAnchorMs`**，确保 60s+ 压测窗内并发 worker 始终在旧桶过期前无缝切入已预热新桶，同时每 20s 真实驱动百万行汇总 worker；
     - 若压测期间仍出现任意 `503`，遵循 `Retry-After` 退避防风暴，但**原始 `503` 如实计入 `calls` 并直接判 `FAIL`**。
   - **缓存穿透背压负控模式（`UAT_CACHE_BUST=1`）**：
     - 显式关闭双缓冲 Epoch 轮换预热、启用毫秒级抖动时间窗并默认 `UAT_CONCURRENCY = 8`，刻意触发 `503 AUDIT_QUERY_BUSY`；
     - 脚本**仍判 `FAIL`（exit 1）** 并在 `failureReasons` 与 `summaryMetrics` 中完整输出 `non200`、`count503` 与 `ratio503`，证明门禁绝不将背压 503 洗绿为 `PASS`。

### 3.4 角色与 Agent 规模压测脚本治理（`scripts/uat/roles-agent-scale-stress.mjs`）

1. **模块可测试化改造**：增加 `isMain` 入口守卫，将 `mkdirSync(OUT_DIR)` 与命令分发移入 `main()`，导出 `apiRetry`、`evaluateVerify`、`runLoadLoop`、`evaluateLoad`、`evaluateBurst` 等纯函数/可注入函数，供 `scripts/uat/__tests__/roles-agent-scale-stress.test.mjs` 直接单测。
2. **`cmdVerify`**：禁止调用 `apiRetry` 静默吞 503；首尝直调 `GET /api/admin/roles` 与 `GET /api/admin/agents?view=roster`，严格要求双 `200` + 合法数组载荷 + `evaluateProcessContinuity` 通过，失败返回退出码 `1`。
3. **`cmdLoad`**：
   - **修复竞态提前 `resolve()` 缺陷**：当 `planned >= planTotal` 时仅调用 `clearInterval(timer)`，**严禁在此时 `resolve()`**；必须在请求 `.finally()` 中满足 `records.length + dropped >= planTotal`（或达到安全截止超时）后才 `resolve()` 收口。
   - 接入跑前/跑后 `captureProcessContinuityHttp` + `evaluateProcessContinuity`，要求 `non200Count === 0 && completed === planTotal && continuity.pass` 才判 `PASS`（exit 0），否则 `FAIL`（exit 1）。
4. **`cmdBurst`**：接入进程连续性硬门禁，要求 `non200Count === 0 && continuity.pass` 才判 `PASS`（exit 0），否则 `FAIL`（exit 1）。
5. **`cmdSeed` 与 `cmdCleanup` 重试留痕**：
   - 保留 `apiRetry` 用于大批量造数/清理的抗抖动能力（`apiRetry` 内退避判断行须按 §3.6 加唯一机读豁免注释），但**严禁静默丢弃重试轨迹**：每次调用必须在 `report.roleCreates` / `agentCreates` / `tokenIssues` / `agentDeletes` / `roleDeletes` 中落盘 `firstStatus`、`attemptsUsed`、`retried5xx`、`retried429`，并在报告顶层输出 `retryTotals: { retried5xx, retried429, firstAttemptNon200 }`；
   - `cmdSeed` 结束后执行进程连续性校验，若造数阶段触发进程重启则记 `continuity.pass === false` 并返回非零退出码。

### 3.5 `ops-step-suite.mjs` 弱断言收紧、CLI/凭据兼容与连续性接入

1. **模块可测试化与参数/凭据兼容**：
   - 增加 `isMain` 守卫，延迟按需动态加载 `playwright`（仅当执行需要浏览器的用例时加载，`--only=07` 无需 Playwright 即可运行），导出 `evaluateCase07` 与 `parseOnlyArg` 供 `scripts/uat/__tests__/ops-step-suite.test.mjs` 单测；
   - CLI 参数同时兼容 `--only=07` 与空格分隔 `--only 07`；
   - 登录凭据优先支持 `LUCY_DEMO_ADMIN_ID` / `LUCY_DEMO_ADMIN_PASSWORD` / `LUCY_DEMO_LOGIN_FILE`（与 `fixtures.md` 一致），回退兼容原 `/private/tmp/lucy-p168-ops-step-uat/login.json`。
2. **`case07`（`UAT-OPS-STEP-07`）精确白名单与真实读模型断言**：
   - 两次故障注入 `POST /api/admin/ops-step-uat/stdout-failure`（`mode: "error"` / `mode: "short"`）均须严格断言返回 HTTP `200`；
   - 三次 `POST /api/admin/ops-step-uat/sync-section` 须精确断言返回 HTTP `202`（对齐 `webui/server/admin/ops-step-uat.ts:177`，消除 `< 500` 弱断言）；
   - `GET /api/admin/ops-steps` 须断言返回 HTTP `200`，且校验真实顶层平铺字段（`webui/server/runtime/ops-step-journal.ts:76-88`）：`typeof data.stdoutWriteFailed === "boolean"`、`typeof data.stdoutDroppedCount === "number"`、`["ok", "error", "unknown"].includes(data.fileWritable)`，且在注入 `error`/`short` 后 `data.stdoutWriteFailed === true && data.stdoutDroppedCount > 0`。
3. **套件级进程连续性**：`ops-step-suite.mjs` `main()` 在 `doLogin()` 后采基线 `continuityBefore`，在所有选中用例结束后采 `continuityAfter` 并执行 `evaluateProcessContinuity`；若连续性失败，写入 `report.processContinuity` 并将整套 `report.verdict` 判 `FAIL`（exit 1）。

### 3.6 静态防回潮门禁与 CI 契约同步（`scripts/lint/uat-anti-greenwash-gate.mjs`）

- **扫描范围**：递归扫描 `scripts/uat/**/*.{mjs,js,mts,ts,py}`，自动排除 `__tests__/` 目录与 `*.test.*` 测试文件（防止子目录或 `.py` 脚本绕过）。
- **三条反模式规则**：
  1. `single-status-exclusion`：拦截断言语句中的单一状态码负向排除洗绿（`status !== 502`、`status != 502`、`status !== 500`、`status !== 503`），**显式排除**非断言的数组预筛（如 `.filter((r) => r.status !== 503)` 紧接严格白名单断言）与注释行；
  2. `broad-lt-500`：拦截 `\.status\s*<\s*500\b`（放行 4xx 的宽泛断言）；
  3. `docker-inspect-only-restart`：拦截同时出现 `docker inspect` + `RestartCount`/`State.StartedAt` 却未引用 `process-continuity-gate`、`stability-sentinel` 或 `req0310-continuity` 的脚本。
- **唯一行内豁免语法**：`// anti-greenwash-allow: <rule> (<non-empty reason>)`（Python 用 `# anti-greenwash-allow: <rule> (<non-empty reason>)`）。
  - 在本期已治理的 5 个核心文件（`process-continuity-gate.mjs`、`stability-sentinel.mjs`、`req0296-0297-scale-uat.mjs`、`roles-agent-scale-stress.mjs`、`ops-step-suite.mjs`）中：**断言行零豁免**，仅允许 `roles-agent-scale-stress.mjs` `apiRetry` 退避重试循环条件 1 行携带合法行内豁免注释。
- **存量豁免基线（只减不增）**：未迁移的历史存量脚本按 `file + rule` 粒度冻结在 `scripts/lint/uat-anti-greenwash-baseline.json`；**已治理 5 文件与全部新增脚本零基线豁免，违规即 `exit 1`**；基线条目在原脚本修复后报 `STALE` 强制清理。
- **CI 契约同步（强制）**：
  - `package.json` 注册 `lint:uat-anti-greenwash` 与 `lint:uat-anti-greenwash:test`；
  - `scripts/gates/run-spec-suite.sh` 接入 `npm run --silent lint:uat-anti-greenwash`，并同步更新 `scripts/gates/lucy-ci-workflow.test.mjs:403-407` 精确命令数组期望；
  - `scripts/gates/root-test-registry.json` 登记本期全部 5 个新增 `*.test.mjs` 文件，确保 `npm run test:ci-workflow-contracts` 全绿；
  - `docs/governance/test-layers-and-release-gates.md` §2 与 §8 同步登记新增门禁命令。

## 核心流程（伪代码）

```text
// 1. 共享进程连续性门禁（HTTP / Container 双通道，纯服务端时钟锚定，Fail-Closed）
function runWithProcessContinuity(ctx, workloadFn):
  before = captureContinuity(ctx, sinceMs = now())
  if before.processRunId == null:
    return FAIL("process_run_id_missing_before")
  if before.uncleanExitCount == null:
    return FAIL("unclean_exit_unverified")
  if before.uncleanExitCount > 0 and not ctx.allowPreexistingUnclean:
    return FAIL("unclean_exit_detected_before_window")

  effectiveSinceMs = (before.serverNowMs != null)
    ? before.serverNowMs
    : max(0, before.sinceMs - 1000)

  workloadResult = await workloadFn()

  after = captureContinuity(ctx, sinceMs = effectiveSinceMs)
  cont = evaluateProcessContinuity(before, after, {
    sinceMs: effectiveSinceMs,
    allowPreexistingUnclean: ctx.allowPreexistingUnclean ?? false,
  })
  // evaluateProcessContinuity 校验全部 6 条红线：
  //   1. process_run_id_missing_before
  //   2. process_run_id_missing_after
  //   3. process_run_id_changed (before.processRunId !== after.processRunId)
  //   4. unclean_exit_unverified (before/after uncleanExitCount == null 或 causalParseErrors > 0)
  //   5. unclean_exit_detected_before_window (!allowPreexistingUnclean && before.uncleanExitCount > 0)
  //   6. unclean_exit_detected:
  //      - HTTP: max(entries.length, totalMatched) > 0 或 lastUncleanExit.detectedAt >= effectiveSinceMs
  //      - Container: 按 tsMs 优先过滤 > 0，或 prevHeartbeatUnclean === true (5s 心跳兜底)
  if not cont.pass:
    return FAIL(cont.violations)
  return workloadResult

// 2. stability-sentinel --mode=gate 连续性采样、服务端时钟锚定与 401 即时重登
function sentinelStartValidation(opts):
  if opts.mode == "gate":
    if opts.continuityMode == "http" and not hasAdminCredentials(opts) and not opts.allowUnauthenticatedNoContinuity:
      exit(2) // 拒绝静默失明
    if opts.continuityMode == "container" and not opts.container:
      exit(2)

function sentinelGateTick(opts, tickIndex, runtimeContext):
  sample = probeLivezReadyzHealthMcp(opts)
  if opts.continuityMode == "http" and runtimeContext.cookie:
    cont = captureProcessContinuityHttp(baseUrl, runtimeContext.cookie, runtimeContext.anchorSinceMs)
    if (cont.summaryStatus == 401 or cont.causalStatus == 401) and hasAdminCredentials(opts):
      relogin = postAdminLogin(opts)
      if relogin.ok and relogin.cookie:
        runtimeContext.cookie = relogin.cookie
        cont = captureProcessContinuityHttp(baseUrl, runtimeContext.cookie, runtimeContext.anchorSinceMs)
      else:
        runtimeContext.cookie = ""
        sample.login = relogin // 记 login_availability 违规，不静默吞掉
    if runtimeContext.serverStartedAtMs == null and cont.serverNowMs != null:
      runtimeContext.serverStartedAtMs = cont.serverNowMs
      runtimeContext.anchorSinceMs = cont.serverNowMs
    sample.runtime = cont
  else if opts.continuityMode == "container":
    sample.runtime = captureProcessContinuityContainer(opts.container, runtimeContext.anchorSinceMs)

function sentinelEvaluateGate(samples, thresholds, { requireContinuity, anchorStartMs }):
  for each s in samples:
    checkHttpAvailability(s)
    checkLoginAvailability(s)
    if requireContinuity:
      if s.runtime == null or s.runtime.processRunId == null or s.runtime.uncleanExitCount == null:
        addViolation("continuity_unverified")
    if s.runtime?.processRunId != null:
      trackObservedRunId(s.runtime.processRunId) // >1 => addViolation("process_run_id_changed")
    if s.runtime?.uncleanExitCount > 0 or (s.runtime?.lastUncleanExitDetectedAt >= anchorStartMs):
      addViolation("unclean_exit_detected")
    checkSelfHealAndEventLoopAndUptime(s, thresholds)
  if requireContinuity and observedProcessRunIds.size == 0:
    addViolation("continuity_unverified")
  return (samples.length > 0 && violations.length == 0) ? PASS : FAIL

// 3. AAGC-04 双缓冲 Epoch 轮换预热可用性压测 vs 冷缓存背压负控
function runAagc04(env):
  cacheBust = (env.UAT_CACHE_BUST == "1")
  traceMode = (env.UAT_TRACE == "1")
  concurrency = env.UAT_CONCURRENCY ?? (cacheBust ? 8 : 4)
  continuityBefore = captureProcessContinuityHttp(...)
  anchor0 = Math.floor(runStartedAtMs / 60_000) * 60_000
  activeAnchorMs = anchor0
  epoch = 0
  if not cacheBust and not traceMode:
    for each w in windows:
      warmRes = callAuditSummary(fixedWindow(anchor0, w))
      if warmRes.status != 200: recordWarmupFailure(epoch, w, warmRes)
    // 服务端为固定 30s TTL（非滑动）：每 20s 单路递增 epoch 预热新缓存键后原子切换，冷未命中并发恒 = 1
    startSingleWriterEpochRotator(every = 20_000ms):
      epoch += 1
      nextAnchorMs = anchor0 - epoch * 60_000
      allOk = true
      for each w in windows:
        warmRes = callAuditSummary(fixedWindow(nextAnchorMs, w))
        if warmRes.status != 200:
          recordWarmupFailure(epoch, w, warmRes)
          allOk = false
      if allOk: activeAnchorMs = nextAnchorMs
  calls = runConcurrentWorkers(concurrency, durationMs, () => cacheBust ? jitteredNow() : activeAnchorMs)
  stopRotator()
  // 遇 503：按 Retry-After 退避防风暴，但原始 503 如实写入 calls，直接判 FAIL
  continuityAfter = captureProcessContinuityHttp(...)
  result = evaluateAagc04({ rows, probes, calls, warmupFailures, continuityBefore, continuityAfter, ... })
  exit(result.verdict == "PASS" ? 0 : 1)
```

## 4. 验收标准（SC-01–SC-09）

| 编号 | 验收场景 | 必过条件 | 对应 UAT 用例 / 自动化 |
| --- | --- | --- | --- |
| `SC-01` | 共享连续性库正负控与 Fail-Closed | `processRunId` 恒定且 `uncleanExitCount === 0` 判 `PASS`；纯服务端时钟锚定生效；`processRunId` 变更、`uncleanExitCount > 0`、`totalMatched > entries.length`、`unclean_exit_detected_before_window`、`lastUncleanExit.detectedAt >= effectiveSinceMs`、诊断端点 `401/500/超时`、容器文件非 `ENOENT` 读错/损坏或 `prevHeartbeatUnclean` 均判 `FAIL` | `UGCG-01` · `process-continuity-gate.test.mjs` |
| `SC-02` | `stability-sentinel --mode=gate` 与伴随封装升级 | 默认 `--mode=gate` 缺凭据直接 `exit 2`（提供 `--continuity-mode=container` 与显式 `--allow-unauthenticated-no-continuity` 逃生，且 `soak-sentinel-companion.mjs` 完整透传、`integration-mcp-capacity-run.mjs` 兼容）；诊断 500 判 `continuity_unverified` FAIL；401 当轮即时重登复采（成功捕获重启、失败落 `login_availability` + `continuity_unverified`）；`processRunId` 变更或 `unclean_exit_detected > 0` 或 `lastUncleanExitDetectedAt >= serverStartedAtMs` 立即判 `FAIL`（exit 1） | `UGCG-02` · `stability-sentinel.test.mjs` |
| `SC-03` | `AAGC-04` 正常可用性压测（百万行 `scale` 栈） | 默认 `UAT_CACHE_BUST=0`、双缓冲 Epoch 轮换预热（`epoch=0` 开压前单路预热 + 每 20s 单路预热新键 `anchor_0 - epoch * 60_000` 后原子切换 `activeAnchorMs`）+ `concurrency=4` 下，支持 `LUCY_DEMO_ADMIN_*` 与原 `.owner-password`，输出完整 `statuses`、`ratio503`、`warmup` 与 `continuity`；仅当 100% HTTP 200、`livez` 100% 200 且 P99 < 200ms、进程连续性通过时判 `PASS`（exit 0） | `UGCG-03` · `req0296-0297-scale-uat.test.mjs` |
| `SC-04` | `AAGC-04` 503 背压负控绝不洗绿 | 单测回放 2026-12-22 30,146 次 503 样本必判 `FAIL` 且 `failureReasons` 与 `summaryMetrics` 含 `non200`/`count503`/`ratio503`；`scale` 实栈运行 `UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 触发真实 `503 AUDIT_QUERY_BUSY` 时脚本以 `exit 1` 失败且 `verdict: "FAIL"` | `UGCG-04` · `req0296-0297-scale-uat.test.mjs` |
| `SC-05` | `roles-agent-scale-stress.mjs` 止血、竞态修复与留痕 | `isMain` 守卫可单测；`verify` 首尝直调（零静默重试）；`load` 完整等待全部 `planTotal` 请求收口（无提前 `resolve` 竞态）；`verify`/`load`/`burst`/`seed` 均接入进程连续性门禁与非零退出码；`seed`/`cleanup` 落盘 `firstStatus`/`attemptsUsed`/`retried5xx`/`retried429` 与 `retryTotals` | `UGCG-05` · `roles-agent-scale-stress.test.mjs` |
| `SC-06` | `ops-step-suite.mjs` `UAT-OPS-STEP-07` 精准断言与兼容 | 支持 `--only=07` 与 `--only 07`、延迟加载 Playwright、`LUCY_DEMO_ADMIN_*` 与 `isMain` 守卫；在 `LUCY_OPS_STEP_UAT=1` 隔离栈执行：`stdout-failure` 返回 `200`、`sync-section` 精确返回 `202`、`GET /api/admin/ops-steps` 返回 `200` 且平铺字段 `stdoutWriteFailed === true && stdoutDroppedCount > 0`、`fileWritable` 合法；4xx/5xx 必判 `FAIL`；整套集成进程连续性校验 | `UGCG-06` · `ops-step-suite.test.mjs` |
| `SC-07` | 对抗性容器内 `SIGKILL` 证伪实测 | 在可丢弃隔离 `lean` Docker 栈挂起哨兵与 `captureProcessContinuityHttp` 窗口期间，读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json` 精确 `pid` 发送 `SIGKILL`；确认容器 `RestartCount === 0` 且 supervisor 自动拉起新进程后，门禁 100% 捕获 `process_run_id_changed` 与 `unclean_exit_detected` 并判 `FAIL`（exit 1） | `UGCG-07` |
| `SC-08` | 静态防回潮门禁与 CI 契约同步 | `npm run lint:uat-anti-greenwash` 扫描 `scripts/uat/**/*.{mjs,js,mts,ts,py}`（排除测试），对已治理 5 文件与新增脚本零基线豁免拦截 `!== 502`、`< 500` 及裸 `docker inspect`；唯一行内豁免语法生效；`root-test-registry.json` 与 `lucy-ci-workflow.test.mjs` 同步更新且 `npm run test:ci-workflow-contracts`、`npm run lint:spec-suite` 全绿 | `UGCG-08` · `uat-anti-greenwash-gate.test.mjs` |
| `SC-09` | 合法路径零误伤与既有测试回归 | 正常健康隔离栈上 `UGCG-R0`/`01`/`02`/`05`/`06` 与 `npm run uat:stability-sentinel:test`、`req0310-continuity.test.mjs`、`npm run test:ci-workflow-contracts`、`npm run lint:spec-suite` 全绿，无因门禁收紧导致的合法主路径误红 | `UGCG-R0`/`01`/`02`/`05`/`06` |

## 5. 夹具与验证边界

- **最低充分档位**：遵守 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不复制水位数字、禁止无故抬档至 `target-10k`：
  - **第一梯队 Day-0（隔离 Docker `lean` 栈）**：覆盖 `UGCG-R0`、`UGCG-01`、`UGCG-02`、`UGCG-05`、`UGCG-06`（开启 `LUCY_OPS_STEP_UAT=1`）、`UGCG-07`（可丢弃隔离栈执行精确 PID `SIGKILL`）、`UGCG-08`。
  - **第二梯队 Scale 复验（隔离 Docker `scale` 栈）**：复用已达标 `scale` named volume（先 `npm run uat:scale-baseline` 只读检查通过，缺数据水位再 `ensure`），覆盖 `UGCG-03`、`UGCG-04`；`lean` 档下该两项记 `BLOCKED`。
- **MIP 分级**：`mip exempt`（不改动 `webui/server/` 与 MCP 问询执行路径，不含性能主张；性能归 `UAT-MIP`）。

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: 无（本 Spec 仅涉及仓库内部 UAT 门禁脚本、诊断规则码与测试台用例标识，不引入任何面向最终用户的 WebUI 或 MCP 新术语）。

## 7. 开放问题与取舍裁定

| 编号 | 问题 | 裁定结论 |
| --- | --- | --- |
| `OQ-01` | `stability-sentinel --mode=gate` 未提供管理员凭据时是静默降级还是报错阻断？ | 裁定：**默认 `exit 2` 拒绝静默失明**；同步扩展 `soak-sentinel-companion.mjs` 透传 `--continuity-mode=container` 与显式 `--allow-unauthenticated-no-continuity`（标 `continuityVerified: false`），并迁移既有无凭据调用方 `integration-mcp-capacity-run.mjs`。 |
| `OQ-02` | `AAGC-04` 如何避免在 `HEAVY_MAX_RUNNING_PER_CLASS = 1` + `deadlineMs = 5000` + 固定 `30s TTL`（非滑动）下因脚本自身同时击穿缓存产生假 503？ | 裁定：可用性压测默认 `UAT_CACHE_BUST=0` + 双缓冲分钟桶 Epoch 轮换预热（`t=0s` 单路预热 `anchor_0`，每 20s 单路预热新键 `anchor_0 - epoch * 60_000` 全部窗口后原子切换 `activeAnchorMs`，冷未命中并发严格 = 1）+ `UAT_CONCURRENCY=4`；超额冷未命中（`UAT_CACHE_BUST=1 UAT_CONCURRENCY=8`）独立归 `UGCG-04` 背压负控。不借机修改产品运行时限流槽位或缓存算法。 |
| `OQ-03` | 本期是否同步改造全库其余历史 `docker inspect` 脚本？ | 裁定：**否**。本期聚焦止血 5 个核心脚本、伴随封装与调用方并落地只减不增的静态防回潮门禁；其余历史脚本冻结进基线，作为 Phase 2 分批迁移。 |
| `OQ-04` | 工作树内既有的 8 个 S1 预研 `scripts/uat/` 文件如何与 S2 冻结隔离？ | 裁定：**物理提交隔离**。S2 确权提交仅含 `docs/`（含终审记录），不提交任何 `scripts/uat/` 预研文件；S3 获委托人明示授权后按本 Spec v1.1 逐项重写修复并同步 `root-test-registry.json` 与 `lucy-ci-workflow.test.mjs`。 |
