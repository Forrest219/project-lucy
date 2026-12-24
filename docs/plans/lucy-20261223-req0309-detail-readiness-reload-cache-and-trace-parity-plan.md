# REQ-0309 执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0309 执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 稳定 ID | REQ-0309 |
| 目标版本 | v0.44.1 |
| 本次优化计划版本 | v0.44.1 |
| 日期 | 2026-12-23 |
| 撰写人 | Agent-B3（架构师 / Coder） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 优先级 | P1（合并 0.44.0 现网验证 U-04 与 U-03；不入既有核心分母） |
| 状态 | S5｜v1.0（PR #204 已合入 `main`；2026-12-23 完成隔离 Docker `lean` UAT **PASS** 收口，见 [`2026-12-23-req0309-s5-closure-record.md`](../reviews/2026-12-23-req0309-s5-closure-record.md)） |
| 授权边界 | 仅允许按本 Plan 修改指定运行代码与单测；严禁修改 `webui/server/index.ts`、`docs/backlog/README.md`、`docs/releases/`；不执行 git commit |
| 验收 | [Spec v1.0](../specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md) SC-01–SC-05 |
| 基于材料 | [REQ-0309](../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md)；[REQ-0286 Spec](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) v1.1；[S2 独立终审](../reviews/2026-12-23-req0309-s2-review.md) |

## 目标

在 `v0.44.1` 承接 [REQ-0309](../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md) 三项稳定性修复，并按主干开发规范从最新 `origin/main` 开单任务短分支（当前工作分支 `fix/req0309-readiness-reload-trace`，PR 回 `main`）落地：

1. `POST /api/admin/mcp-runtime/reload` 成功收尾路径同步刷新 `detailReadiness` 缓存；不改 `webui/server/index.ts`，不在 `/api/health` 高频轮询做同步重算；
2. 校准 `detail-readiness-self-check.ts` 中 `detailBlockedSourcesCount` 与 `blockedReasonCodes`，不再在 `pa.proven === true` 时硬编码归零，传入受阻源计数或单源阻塞时如实反映；
3. 在 `field_exposure_unavailable`（含 `definition_or_generation_unavailable`）拒绝路径补齐 `mcp_tools_call` trace 的结构化 `detailExecution` 阶段／原因字段。

## 开工前置

1. ~~须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）~~——已完成：[S2 独立终审](../reviews/2026-12-23-req0309-s2-review.md) 通过（0 P0 / 0 P1），委托人 2026-12-23 明示授权 Wave 2 实施，5 项 P2 守卫项同批吸收（见下）。
2. 开工前从最新 `origin/main` 拉取基线并记录完整 SHA；核对当前分支 `fix/req0309-readiness-reload-trace` 与 PR 目标 `main`。
3. 复核在途 `REQ-0302` 是否触及 `webui/server/admin/mcp-runtime.ts` 或 `webui/server/proxy/mcp-proxy.ts`；本条明确**不触碰** `webui/server/index.ts`。
4. 核对 `REQ-0286 v1.2` 与 `REQ-0212` 既有白名单／枚举（`DetailReadinessState`、`DetailReadinessRecommendedAction`、`DetailSyncMappedReason`、`DETAIL_EXECUTION_STAGES`、`DETAIL_EXECUTION_CAUSES`），锁定不新增、不改名。
5. 运行基线单测确认既有矩阵全绿：`cd webui && npx vitest run --maxWorkers=1 server/__tests__/detail-readiness-self-check.test.ts server/__tests__/detail-readiness-runtime.test.ts server/__tests__/mcp-runtime-reload.test.ts server/__tests__/mcp-proxy-trace.test.ts`。

## S2 终审 P2 守卫项（S3 同批落实）

1. **统一刷新器签名**：刷新器与注入缝统一为 `(projectRoot: string, input?: { checkedAt?: string })`；`admin/mcp-runtime.ts` 仅 `import type` 引入 `DetailReadinessReport`，清除未使用 `finishedAt` 参数声明。
2. **路由层 catch 写回 fail-closed 缓存**：刷新外壳抛错时动态调用 `recordDetailReadinessRefreshFailure(...)` 同步写回 `runtimeState.lastReport`，避免遗留旧 `ready`。
3. **冻结 `recommendedAction` 多原因优先级**：`recovery_pending` → `close_recovery_first`；`detail_grain_internal_error` / `definition_or_generation_unavailable` → `inspect_integrity_error`；`index_not_synced` / `generation_mismatch` / `execution_unconfirmed` → `reconfirm_generation_via_reindex`；不新增枚举。
4. **`serializeDetailExecutionForAudit` 条件写入**：仅白名单 `reason`（`"field_exposure_unavailable"`）与 `detailReason`（`DetailSyncMappedReason`）条件写入，缺失/非法省略，既有序列化断言不回归。
5. **`dispatch` 如实填写**：规划/ACL/执行前 recheck 拒绝双 `not_sent`；上游已发送 KTX `read_source` 形状裁剪 `upstreamRequest: "sent", directRead: "not_sent"`；Hive 分流 `directRead` 按 `jdbcInvokeCount > 0` 如实填写。

## 与 v0.44.1 同列车热点文件编排

- **共享热点文件**：`webui/server/detail-readiness-runtime.ts`、`webui/server/detail-readiness-self-check.ts`、`webui/server/admin/mcp-runtime.ts`、`webui/server/proxy/mcp-proxy.ts`。
- **避让文件**：`webui/server/index.ts`（在途 REQ-0302 占用）——本条零改动；`webui/server/publish-authority.ts`、`webui/server/proxy/detail-grain.ts`、`webui/server/proxy/detail-sync-guidance.ts` 不改口径，只复用。
- **建议合入波次**：短分支 `fix/req0309-readiness-reload-trace` 单 PR 回 `main`；若与 REQ-0302 在 `admin/mcp-runtime.ts` 或 `mcp-proxy.ts` 有文本冲突，串行 rebase 后复跑下述验证命令。

## 实施任务拆分（S3 已授权执行）

### Task 1：重载成功收尾同步刷新 `detailReadiness` 缓存（SC-01）

- 文件：`webui/server/detail-readiness-runtime.ts`、`webui/server/admin/mcp-runtime.ts`；**不改** `webui/server/index.ts`。
- 改动清单：
  1. `detail-readiness-runtime.ts`：
     - 新增 `refreshDetailReadinessAfterExecutionReload(projectRoot: string, input?: { checkedAt?: string }): Promise<DetailReadinessReport>`：用 `refreshExecutionHealthTimestamps(runtimeState.executionHealth, { checkedAt: input?.checkedAt ?? nowIso, triggeredExecutionReload: true })` 更新内存 `executionHealth`，再调用既有 `runDetailReadinessSelfCheck(projectRoot)` 写 `runtimeState.lastReport`；捕获异常时写入 `buildFailClosedDetailReadinessReport("reload_readiness_refresh_failed")` 到 `runtimeState.lastReport` 并返回。
     - 新增 `recordDetailReadinessRefreshFailure(sanitizedCode?, checkedAt?)` 供路由层 catch 写回 fail-closed 缓存（P2 守卫项 2）。
     - `resetDetailReadinessRuntimeForTests` 保持重置两字段，不新增全局状态。
  2. `admin/mcp-runtime.ts`：
     - `McpRuntimeDependencies` 增加可选 `refreshDetailReadinessAfterReload?: (projectRoot: string, input?: { checkedAt?: string }) => Promise<DetailReadinessReport>` 注入缝（返回类型仅 `import type` 引入）。
     - 在 `POST /api/admin/mcp-runtime/reload` 成功收尾路径（`effectiveResult.reloadStatus === "succeeded"`，位于 `recordReloadAudit` 与 `triggerSemanticExecutionLinkage` 之后、`return` 之前）`await` 调用刷新器；默认实现通过动态 `import("../detail-readiness-runtime.js")` 取得，避免与 `peekExecutionProbe` 形成模块初始化静态环；调用失败仅 `console.warn`（不改变已成功 reload 响应），并动态写回 fail-closed 缓存。
     - 响应体字段与 `semanticExecutionLinkage` 保持不变；其余路由（status/canary/等）不改。
- 验证：SC-01 新增单测（成功刷新、失败/已运行/未授权不刷新、刷新异常不放宽 reload 成功、缓存 fail-closed）。

### Task 2：单源受阻计数与 `blockedReasonCodes` 校准（SC-02）

- 文件：`webui/server/detail-readiness-self-check.ts`、`webui/server/detail-readiness-runtime.ts`。
- 改动清单：
  1. `detail-readiness-self-check.ts`：
     - 新增导出 `SourceBlockedSignals`；`buildDetailReadinessReport` 入参扩展可选 `sourceBlocked?: SourceBlockedSignals`（保留既有 `blockedSourcesCount?: number`）。
     - 删除 `detailBlockedSourcesCount: pa.proven ? 0 : Math.max(0, input.blockedSourcesCount ?? 0)` 硬编码；按 §2.2 计算 `blockedCount = max(..., 0)`，`pa.proven` 不参与归零。
     - 合并并去重既有全局 reason 与传入 reason（仅白名单 `DetailSyncMappedReason`，非法值回退 `definition_or_generation_unavailable`）；`blockedCount > 0` 且无原因时 fail-closed 追加 `definition_or_generation_unavailable`。
     - `pa.proven === true && blockedCount > 0`：`detailReadiness = "protected_blocked"`，`recommendedAction` 按冻结多原因优先级（P2 守卫项 3）；`aggregateAvailable` 保持 `true`。
     - 不新增／不改名枚举；`buildFailClosedDetailReadinessReport` 与 `refreshExecutionHealthTimestamps` 结构不变。
  2. `detail-readiness-runtime.ts`：
     - `RunDetailReadinessDeps` 增加可选 `readSourceBlockedSignals?: () => Promise<SourceBlockedSignals>`（默认不扫描来源）；在 `runDetailReadinessSelfCheck` 内传给 `buildDetailReadinessReport`。
     - 保持只读（零磁盘写、零自动 reindex、零下游 SQL）与异常 fail-closed 行为。
- 验证：SC-02 单测覆盖 `pa.proven=true` + 计数 / 单源阻塞 / 无原因兜底 / 非法原因 / 多原因优先级 / 无信号不误报，以及 `pa.proven=false` 既有行为回归。

### Task 3：`field_exposure_unavailable` 拒绝路径补齐 trace `detailExecution`（SC-03）

- 文件：`webui/server/proxy/detail-execution-diagnostics.ts`、`webui/server/proxy/mcp-proxy.ts`。
- 改动清单：
  1. `detail-execution-diagnostics.ts`：
     - 新增导出类型 `FieldExposureRejectionDetailExecution` 与纯函数 `buildFieldExposureRejectionDetailExecution`（输入：`stage?`、`detailReason?`、`dispatch?`，默认双 `not_sent`；输出 `{ stage, cause, reason: "field_exposure_unavailable", detailReason?, dispatch }`），`stage` / `cause` / `detailReason` 全部走既有 allowlist（`DETAIL_EXECUTION_STAGES`、`DETAIL_EXECUTION_CAUSES`、`DetailSyncMappedReason`），映射表按 Spec §2.3 固化；导出 `isDetailSyncMappedReason`。
     - 扩展 `serializeDetailExecutionForAudit` 条件保留 allowlist 的 `reason` / `detailReason`（P2 守卫项 4），其余未知键仍丢弃；保持 `detailExecutionContainsSensitive`、`assertPublicBodyHasNoDetailExecution` 行为。
  2. `mcp-proxy.ts`：
     - `respondInvalidArguments` 增加可选参数 `traceDetailExecution`；当 `invalidArgumentsReason === "field_exposure_unavailable"` 或 `data?.detail_reason` 命中白名单时，构造 trace 专用 `traceArgsSummary` 传给 `recordMcpTraceForTool`，access_log `recordRequestAudit` 与公开响应体不改。
     - `planLucyDetailQuery` 拒绝路径（`prepared.detailReason` / `auditDetail`）与执行前复查失败路径（L13878–13894）传入结构化 `traceDetailExecution`（规划 `stage: "planning"`，复查 `stage: "view"`；`cause` 映射 `definition_or_generation_unavailable` / publish-sync → `view_stale`，`detail_grain_internal_error` → `unknown`）。
     - `writeLucySemanticResponse`（L8150–8164）与 Hive 分流（L5787–5802）在 `field_exposure_unavailable` 时向 trace 专用 `argsSummary` 副本附同构 `detailExecution`（`stage: "shape"`，`dispatch` 按真实发送状态，不谎报 `not_sent`）。
     - ACL 本地 `field_exposure_unavailable` 拒绝（`errorMsg === "field_exposure_unavailable"`）同样在 trace 副本附加 `stage: "planning"`、双 `not_sent` 的 `detailExecution`。
     - 公开响应文本／信封／`detail_reason` 不变，不放宽 fail-closed。
- 验证：SC-03 单测与 trace 序列化边界断言（公开体无 `detailExecution`，trace 有结构化字段，敏感检查通过）。

### Task 4：单测矩阵落点

- 文件与新增用例：
  1. `webui/server/__tests__/detail-readiness-self-check.test.ts`：新增 SC-02 用例（`pa.proven=true` 计数／单源／缺省原因兜底、非法原因过滤、多原因优先级、`pa.proven=false` 不回归）。
  2. `webui/server/__tests__/detail-readiness-runtime.test.ts`：新增 SC-01/SC-02 用例（`refreshDetailReadinessAfterExecutionReload` 刷新 `verificationCheckedAt`/`reloadFinishedAt`/`lastReport`、`recordDetailReadinessRefreshFailure` 落 fail-closed、`readSourceBlockedSignals` 透传、默认不扫描来源）。
  3. `webui/server/__tests__/mcp-runtime-reload.test.ts`：扩展 `buildApp` 依赖注入 `refreshDetailReadinessAfterReload`，新增 SC-01/SC-05 路由用例（成功在响应前回调、failed/already_running/unsupported/403 不回调、回调抛错不影响 reload 成功并写回 fail-closed 缓存、响应字段不变）。
  4. `webui/server/__tests__/req0309-field-exposure-trace.test.ts`（新增 REQ-0309 专项单测）：覆盖 `lucy_query` 明细规划 `field_exposure_unavailable` 拒绝的 `mcp_tools_call` trace `metadata.detailExecution`、公开响应无 `detailExecution`、非 `field_exposure_unavailable` 拒绝不误加、access_log `argsSummary` 不含 `detailExecution`。
  5. `webui/server/proxy/req0270-detail-execution-diagnostics.test.ts`：补充 `buildFieldExposureRejectionDetailExecution` 映射 / 白名单 / `dispatch` 与 `serializeDetailExecutionForAudit` 条件写入断言。
- 验证：上述定向单测全绿；全量回归与类型检查见下。

## 验证命令

- 定向单测（本 REQ 核心矩阵）：
  - `cd webui && npx vitest run --maxWorkers=1 server/__tests__/detail-readiness-self-check.test.ts server/__tests__/detail-readiness-runtime.test.ts server/__tests__/mcp-runtime-reload.test.ts server/__tests__/mcp-proxy-trace.test.ts server/proxy/req0270-detail-execution-diagnostics.test.ts server/__tests__/req0309-field-exposure-trace.test.ts`
- 关联既有 REQ-0286 回归（同一文件集合）与新增 trace 序列化测试（如新增文件）：
  - `cd webui && npx vitest run --maxWorkers=1 server/__tests__/detail-readiness-self-check.test.ts server/__tests__/detail-readiness-runtime.test.ts server/__tests__/mcp-runtime-reload.test.ts server/__tests__/mcp-proxy-trace.test.ts server/proxy/req0270-detail-execution-diagnostics.test.ts server/__tests__/req0309-field-exposure-trace.test.ts server/__tests__/trace-evidence.test.ts`
- 类型检查：
  - `npm --prefix webui run typecheck`
- 文档与服务器门禁（合入前）：
  - `npm run lint:spec-docs`
  - `npm run lint:spec-suite`
  - `npm run lint:server-sync-io`（确认未引入同步磁盘重算）
- 全量 WebUI 单测（CI / 合入前）：
  - `npm --prefix webui test`
- 静态 diff 边界核验（人工/CI）：
  - 确认 diff 无 `webui/server/index.ts`、无台账 README、无 `REQ-0286 v1.2` / `REQ-0212` 枚举集合改动。

## 完成定义

- 仅上述 Task 1–3 指定文件发生运行代码改动并附 Task 4 单测；`webui/server/index.ts` 零 diff。
- 本 REQ 定向单测全绿、REQ-0286 既有单测同口径全绿、`npm --prefix webui run typecheck` 通过。
- `npm run lint:spec-docs`、`npm run lint:spec-suite`、`npm run lint:server-sync-io`、`npm --prefix webui test` 全绿。
- SC-01–SC-05 在配对 Spec 中逐条可核对；功能合同收口后按 Spec / 台账治理流程更新状态与记录（需 S3 授权后执行）；≠ 可上线。

## 风险

- **循环依赖与模块初始化顺序**：`detail-readiness-runtime.ts` 与 `admin/mcp-runtime.ts` 已存在单向依赖。应对：注入缝 + 成功分支动态导入，单测使用注入，不做运行期静态双向 import。
- **刷新时机与竞态**：只在 `reloadStatus === "succeeded"` 且状态持久化后、响应前 await；失败 / 已运行 / 未授权零刷新；刷新异常落 fail-closed 缓存且不失败 reload。
- **单源口径过报或漏报**：只采信显式传入的受阻计数／单源信号，不默认扫描全量来源；原因码严格 `DetailSyncMappedReason` 白名单，缺原因 fail-closed 兜底。
- **trace 泄漏公开面**：`detailExecution` 仅写 `mcp_tools_call` trace metadata 副本；公开响应与 access_log 结构与敏感边界不变，单测断言 `assertPublicBodyHasNoDetailExecution` 与 `detailExecutionContainsSensitive`。
- **与 REQ-0302 冲突**：明确不触碰 `index.ts`；合入前核对共享热点文件冲突并串行 rebase。
- **时间戳语义误改**：仅真实 reload 成功时刷新 `reloadFinishedAt`；保留 REQ-0286「零变更重索引不伪造 `reloadFinishedAt`」口径与既有单测。

## 浏览器验证

不适用：本次无 WebUI 用户可见页面变更，仅服务端缓存／报告口径与 trace 诊断；按仓库规则非 WebUI 默认不测浏览器。
