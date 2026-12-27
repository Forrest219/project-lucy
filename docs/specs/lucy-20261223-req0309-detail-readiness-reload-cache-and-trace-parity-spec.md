# REQ-0309 执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0309 执行层重载同步刷新明细就绪缓存、单源受阻口径校准与 field_exposure_unavailable trace 补齐 Spec |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 本次优化计划版本 | v0.44.1（2026-12-23 由 0.44.0 现网验证 U-04 / U-03 承接立稿） |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Agent-B3（架构师 / Coder） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 基于材料 | [REQ-0309 需求正文](../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md)；[REQ-0286 Spec](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) v1.1；[REQ-0212 纯明细同步索引引导 Spec](lucy-20261218-detail-query-sync-index-guidance-spec.md)；[REQ-0270 detailExecution 诊断](../specs/lucy-202608-reliable-delivery-upgrade-spec.md) 现有 `detail-execution-diagnostics.ts` allowlist；[S2 独立终审记录](../reviews/2026-12-23-req0309-s2-review.md)；`webui/server/admin/mcp-runtime.ts` L722–898；`webui/server/detail-readiness-runtime.ts`；`webui/server/detail-readiness-self-check.ts` L88–181；`webui/server/proxy/mcp-proxy.ts` L9441–9527、L13791–13812、L8150–8164 |
| 适用范围 | `v0.44.1` 稳定性修复：重载成功后同步刷新 `detailReadiness` 缓存、校准单源受阻计数与 `blockedReasonCodes`、补齐 `field_exposure_unavailable` 拒绝路径的 `mcp_tools_call` trace 结构化 `detailExecution` 字段 |
| 输出位置 | `docs/specs/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md` |
| 关联评审 | [REQ-0309 S2 独立终审与确权](../reviews/2026-12-23-req0309-s2-review.md)（S2 通过：0 P0 / 0 P1；5 项 P2 守卫项纳入 S3） |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜v1.0（PR #204 已合入 `main`；2026-12-23 完成隔离 Docker `lean` Admin API + 纯 MCP + `trace_events` UAT **PASS** 与功能合同收口，见 [`2026-12-23-req0309-s5-closure-record.md`](../reviews/2026-12-23-req0309-s5-closure-record.md)；≠ 可上线） |
| 关联需求 | [REQ-0309](../backlog/entries/REQ-0309-detail-readiness-reload-cache-and-trace-parity.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-plan.md) |
| 目标版本 | `v0.44.1` |
| 关联合同 | [REQ-0286](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)（只读自检、时间戳刷新、fail-closed）· [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md)（`detail_reason` 白名单）· [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（统一失败信封） |
| 授权边界 | S3 开发授权：仅允许按 Plan 修改 `webui/server/detail-readiness-runtime.ts`、`webui/server/detail-readiness-self-check.ts`、`webui/server/admin/mcp-runtime.ts`、`webui/server/proxy/detail-execution-diagnostics.ts`、`webui/server/proxy/mcp-proxy.ts` 与对应单测；**严禁修改 `webui/server/index.ts`**；不修改 `docs/backlog/README.md`、`docs/releases/`；不执行 git commit |

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不改 `webui/server/index.ts`、不在 `/api/health` 高频轮询引入同步重算、不放宽 `REQ-0183` / `REQ-0286` fail-closed 契约、不新增 `DetailReason` / `DetailReadinessState` 枚举**的前提下，闭合三处现网观测缺口：① `POST /api/admin/mcp-runtime/reload` 成功收尾路径同步刷新 `detailReadiness` 缓存；② `detail-readiness-self-check.ts` 不再在 `pa.proven === true` 时硬编码 `detailBlockedSourcesCount: 0`，如实反映传入的受阻源计数或单源阻塞并附 `blockedReasonCodes`；③ 本地 `field_exposure_unavailable` 拒绝路径（含 `definition_or_generation_unavailable` 及 4 个 publish-sync 子码 / `detail_grain_internal_error`）在 `mcp_tools_call` trace 中附着 allowlist 化的结构化 `detailExecution` 阶段与原因字段，且不改变公开响应体。
- 本条出口：SC-01–SC-05 对应运行代码与单测全部落地并通过；功能合同收口 ≠ 可上线。
- 不在本条出口：放宽 `field_exposure_unavailable` fail-closed 拦截；修改 `webui/server/index.ts` 或 `/api/health` 路由；新增全量单源扫描或后台周期任务；新增/改名 `DetailReadinessState`、`DetailSyncMappedReason` 或公开 API 字段；修改 ACL／字段暴露／行策略／发布权威计算；WebUI 页面或导航改动；生产客户现场操作。
- 上线关系：本条功能合同收口不表示可上线。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（纯服务端观测、缓存刷新与 trace 诊断修复）。
- 不改变：WebUI 页面、路由、导航与前端交互组件。

## 1. 背景与现场事实

`0.44.0` 现网能力修复验证暴露三处观测层缺口（来源：`FP-14 / REQ-0295` 用例 `FP14-04`、`FP-10 / REQ-0212 / REQ-0286` 用例 `FP10-05 / 06`）：

1. **U-04（重载缓存粘滞）**：`POST /api/admin/mcp-runtime/reload` 成功路径（`webui/server/admin/mcp-runtime.ts` L757–897）完成执行层重载、持久化 reload state、写审计并触发语义执行联动后直接返回，未刷新 `detail-readiness-runtime.ts` 持有的 `runtimeState.lastReport`。`/api/health` 消费 `getCachedDetailReadinessReport()` 时仍读到旧缓存 `degraded_unverified`，需额外调用 `publish-authority` 或再次自检才刷成 `ready`。
2. **U-03a（单源受阻口径撕裂）**：`detail-readiness-self-check.ts` L157 写死 `detailBlockedSourcesCount: pa.proven ? 0 : Math.max(0, input.blockedSourcesCount ?? 0)`，逻辑上忽略所有传入的 `blockedSourcesCount`，也无法表达全局发布权威 `proven=true` 时某个来源因定义／grain 不可用而实际受阻；`blockedReasonCodes` 亦仅由全局 `pa` 分支生成，单源受阻原因被掩盖。
3. **U-03b（trace 缺失）**：`mcp-proxy.ts` 中 `lucy_query` 明细计划拒绝（L13791–13812 → `respondInvalidArguments` L9441–9527）与执行前复查失败（L13878–13894）等 `field_exposure_unavailable` 拒绝路径，调用 `recordMcpTraceForTool`（L9513–9526）时只传 `argsSummary`，没有附着 `detailExecution` 的结构化阶段与原因；`writeLucySemanticResponse`（L8150–8164）的 trace 写入同样在 `semanticFailureContext.reason === "field_exposure_unavailable"` 时缺该诊断字段，导致 `mcp_tools_call` trace 无法区分规划阶段拒绝、执行前复查过期、`definition_or_generation_unavailable` 与 `definition_grain_internal_error`。

受约束条件（来自需求正文）：不破坏 `REQ-0286 v1.2` 的 API 枚举兼容与 fail-closed 契约；不改 `webui/server/index.ts`（避免与在途 `REQ-0302` 冲突）；不在 `/api/health` 高频轮询做同步重算。

## 1.1 S3 吸收的 S2 P2 守卫项

来源：[REQ-0309 S2 独立终审](../reviews/2026-12-23-req0309-s2-review.md) §1 P2 守卫项（S2 通过：0 P0 / 0 P1，5 项在 S3 同批落实）：

1. **统一刷新器签名**：`McpRuntimeDependencies.refreshDetailReadinessAfterReload` 与 `detail-readiness-runtime.ts` 的 `refreshDetailReadinessAfterExecutionReload` 统一为 `(projectRoot: string, input?: { checkedAt?: string })`；`admin/mcp-runtime.ts` 仅使用 `import type` 引入 `DetailReadinessReport`，默认实现通过成功分支内动态 `import("../detail-readiness-runtime.js")`，不保留未使用的 `finishedAt` 参数声明。
2. **路由层 catch 同步写回 fail-closed 缓存**：`POST /api/admin/mcp-runtime/reload` 成功分支的刷新外壳抛错时，除 `console.warn` 脱敏日志外，还动态调用 `recordDetailReadinessRefreshFailure("reload_readiness_refresh_failed", checkedAt)` 写回 `runtimeState.lastReport`，防止遗留旧 `ready` 缓存。
3. **冻结 `recommendedAction` 多原因优先级**：`pa.proven === true && detailBlockedSourcesCount > 0` 时按如下固定顺序推导动作：`recovery_pending` → `close_recovery_first`；`detail_grain_internal_error` 或 `definition_or_generation_unavailable` → `inspect_integrity_error`；`index_not_synced` / `generation_mismatch` / `execution_unconfirmed` → `reconfirm_generation_via_reindex`；其余兜底 `inspect_integrity_error`。不新增枚举值。
4. **`serializeDetailExecutionForAudit` 条件写入**：仅当输入 `reason === "field_exposure_unavailable"` 时保留 `reason`；仅当 `detailReason` 命中 `DetailSyncMappedReason` 白名单时保留 `detailReason`；字段缺失或非法时省略，不破坏既有序列化键集合断言（无该字段时仍只输出 `stage` / `cause` / `dispatch` / 可选计数与耗时）。
5. **`dispatch` 诚实填写**：`respondInvalidArguments` 规划阶段拒绝与 ACL 本地 `field_exposure_unavailable` 拒绝为 `{ upstreamRequest: "not_sent", directRead: "not_sent" }`；已真实发送上游的 `read_source` 裁剪失败路径为 `{ upstreamRequest: "sent", directRead: "not_sent" }`；Hive 分流按 `jdbcInvokeCount > 0` 如实填 `directRead`（`"sent"` / `"not_sent"`），`upstreamRequest` 为 `"not_sent"`，绝不谎报 `not_sent`。

## 2. 功能合同

### 2.1 重载成功后同步刷新 `detailReadiness` 缓存（U-04）

1. **刷新对象与时机**：
   - 仅在 `POST /api/admin/mcp-runtime/reload` 的**成功收尾路径**触发：`effectiveResult.reloadStatus === "succeeded"`。`failed` / `already_running` / `unsupported` 以及 400/401/403 拒绝路径不刷新，避免把未成功重载误记为就绪。
   - 刷新发生在重载状态已持久化、`recordReloadAudit` 与 `triggerSemanticExecutionLinkage` 之后、HTTP 响应返回之前，**同步 await**（不是 fire-and-forget），使紧随其后的 `/api/health` 读取同一请求已完成刷新后的缓存。
   - 调用系统 `clock` 取 `effectiveResult.finishedAt ?? new Date().toISOString()` 作为 `checkedAt` / `reloadFinishedAt`（真实执行层重载完成，允许并应刷新 `reloadFinishedAt`；与 REQ-0286「未发生真实 reload 不得伪造 `reloadFinishedAt`」不冲突）。
2. **实现边界（不改 `webui/server/index.ts`）**：
   - 在 `webui/server/detail-readiness-runtime.ts` 增加导出函数 `refreshDetailReadinessAfterExecutionReload(projectRoot: string, input?: { checkedAt?: string }): Promise<DetailReadinessReport>`：先用 `refreshExecutionHealthTimestamps(runtimeState.executionHealth, { checkedAt, triggeredExecutionReload: true })` 更新内存 `executionHealth`（`verificationCheckedAt`、`reloadFinishedAt` 均刷新），再调用既有 `runDetailReadinessSelfCheck(projectRoot)` 读只读权威与执行健康，写入 `runtimeState.lastReport`；复用既有只读自检，不另写第二套计算逻辑。
   - 为避免新增 `admin/mcp-runtime.ts ↔ detail-readiness-runtime.ts` 模块初始化静态环（后者已静态依赖 `peekExecutionProbe`），`McpRuntimeDependencies` 增加可选注入缝 `refreshDetailReadinessAfterReload?: (projectRoot: string, input?: { checkedAt?: string }) => Promise<DetailReadinessReport>`（`admin/mcp-runtime.ts` 仅以 `import type` 引入返回类型）；默认实现在路由成功分支内按需动态导入 `../detail-readiness-runtime.js`。单测通过依赖注入验证调用时序，无需真实磁盘通道。
   - `/api/health` 与 `publish-authority` 只读端点继续消费既有 `getCachedDetailReadinessReport()` / 既有缓存口径，**不做**同步重算、不新增磁盘读、不新增字段；除本路径外不改变其它入口刷新时机。
   - 运行代码允许改动的文件仅限 Plan 清单（`detail-readiness-runtime.ts`、`admin/mcp-runtime.ts` 及相关 trace 文件）；明确**不改** `webui/server/index.ts`。
3. **失败与一致性**：
   - 刷新自身异常不得把已成功的 reload 响应变成失败；必须落日志（脱敏）并保证不留下「假就绪」缓存：`refreshDetailReadinessAfterExecutionReload` 内部捕获异常时调用既有 `buildFailClosedDetailReadinessReport("reload_readiness_refresh_failed")` 写回 `runtimeState.lastReport`（`degraded_unverified` / `inspect_integrity_error`），与 REQ-0286 fail-closed 语义一致；路由层刷新外壳 catch 同时通过 `recordDetailReadinessRefreshFailure(...)` 同步写回 fail-closed 缓存（P2 守卫项 2）。
   - reload 响应体既有字段（`reloadStatus`、`configVerification`、`mcpReachable`、`semanticExecutionLinkage` 等）不增不删不改名；刷新结果通过既有 `/api/health` 的 `detailReadiness` 缓存体现，不在 reload 响应中新增破坏兼容的字段。
   - 不修改 `REQ-0286` 已定义的 `DetailReadinessState`（`ready` / `protected_blocked` / `degraded_unverified`）与 `DetailReadinessRecommendedAction` 枚举集合。

### 2.2 单源受阻计数与 `blockedReasonCodes` 校准（U-03a）

1. **输入契约扩展（纯函数，向后兼容）**：`buildDetailReadinessReport` 的入参在既有 `blockedSourcesCount?: number` 基础上，允许调用方传入单源／多源受阻信号（结构不放磁盘、只经内存/依赖注入传入）：

```ts
interface SourceBlockedSignals {
  /** 调用方已知的受阻来源数；0 或省略表示无已知受阻源。 */
  blockedSourcesCount?: number;
  /** 与受阻源对应的原因码，必须来自 REQ-0212 / REQ-0286 既有白名单。 */
  blockedReasonCodes?: DetailSyncMappedReason[];
  /** 单源阻塞信号：至少产生 1 个受阻源与 1 个受阻原因。 */
  singleSourceBlock?: { detailReason: DetailSyncMappedReason };
}
```

   - `buildDetailReadinessReport` 新增可选输入 `sourceBlocked?: SourceBlockedSignals`（或等价平铺可选字段；实现择一并保持单测锁死行为）。
   - `runDetailReadinessSelfCheck` 的 `RunDetailReadinessDeps` 增加可选 `readSourceBlockedSignals?: () => Promise<SourceBlockedSignals>`（默认不提供＝当前无已知单源信号）；提供时在自检内调用并把结果传给 `buildDetailReadinessReport`。**本条不新增全量单源磁盘扫描／周期任务**，避免把单源枚举塞进高频路径或扩大 I/O 面；后续若需默认扫描来源另立 REQ。
2. **计数与原因校准规则（冻结）**：
   - **删除硬编码** `pa.proven ? 0 : ...`。`detailBlockedSourcesCount` 计算为 `Math.max(0, input.blockedSourcesCount ?? 0, singleSourceBlock ? 1 : 0, input.sourceBlocked?.blockedSourcesCount ?? 0, input.sourceBlocked?.singleSourceBlock ? 1 : 0)`（取各传入来源的最大值，非负整数；`pa.proven` 不再参与归零）。
   - `blockedReasonCodes` 合并并去重（保序）：既有全局 `pa` 分支生成的 reason（`recovery_open` / `proofReason` 映射）＋ `input.sourceBlocked.blockedReasonCodes` ＋ `singleSourceBlock.detailReason`；只接受 `DetailSyncMappedReason` 白名单值，非法值不进入并回退 `definition_or_generation_unavailable`（不发明第二套原因码）。
   - 若最终 `detailBlockedSourcesCount > 0` 而合并后 `blockedReasonCodes` 为空，按 fail-closed 追加白名单兜底 `definition_or_generation_unavailable`，保证「有受阻计数必有原因码」，不报告「受阻但原因不明」。
3. **就绪态与推荐动作（避免 `ready` 掩盖单源受阻）**：
   - `pa.proven === true` 且 `detailBlockedSourcesCount === 0` 时沿用既有分支（`health` 决定 `ready` / `degraded_unverified`）。
   - `pa.proven === true` 且 `detailBlockedSourcesCount > 0`（单源或多源受阻）时不得返回 `detailReadiness: "ready"`：置 `detailReadiness: "protected_blocked"`，`aggregateAvailable` 仍为 `true`（带度量聚合查询边界不变），`recommendedAction` 由合并后的 `blockedReasonCodes` 按冻结多原因优先级推导（见 §1.1 P2 守卫项 3：`recovery_pending` → `close_recovery_first`；`detail_grain_internal_error` / `definition_or_generation_unavailable` → `inspect_integrity_error`；允许一键同步的 publish-sync 子码 `index_not_synced` / `generation_mismatch` / `execution_unconfirmed` → `reconfirm_generation_via_reindex`）。
   - `pa.proven === false` 时既有的 `protected_blocked` 分支、原因映射与动作优先级保持不变，只把 `detailBlockedSourcesCount` 从「硬编码 0 或仅取非 proven」改为如实取传入计数（未传入仍为 0，保持既有回归）。
   - 不改变 `executionReloadSummary`、`publishAuthoritySummary` 字段结构、枚举值与 fail-closed 报告结构。

### 2.3 `field_exposure_unavailable` 拒绝路径补齐 `mcp_tools_call` trace 结构化 `detailExecution`（U-03b）

1. **统一 allowlist 结构（仅 trace metadata，不进公开响应）**：
   - 在 `webui/server/proxy/detail-execution-diagnostics.ts` 增加共享纯函数（建议 `buildFieldExposureRejectionDetailExecution`）与稳定结构：

```ts
type FieldExposureRejectionDetailExecution = {
  stage: DetailExecutionStage;      // 既有 DETAIL_EXECUTION_STAGES 白名单
  cause: DetailExecutionCause;      // 既有 DETAIL_EXECUTION_CAUSES 白名单
  reason: "field_exposure_unavailable";
  detailReason?: DetailSyncMappedReason; // REQ-0212 既有白名单子码
  dispatch: { upstreamRequest: DetailDispatchState; directRead: DetailDispatchState };
};
```

   - `stage` 按实际拒绝点取值：明细计划／执行前复查前的规划拒绝取 `"planning"`；执行前复查视图过期（`view_stale` / 执行前 recheck）取 `"view"`；`lucy_read_source` / Hive 下行字段暴露裁剪失败取 `"shape"`。所有取值必须在既有 `DETAIL_EXECUTION_STAGES` 内。
   - `cause` 按 `detailReason` 确定性映射到既有 `DETAIL_EXECUTION_CAUSES`：`definition_or_generation_unavailable` / `generation_mismatch` / 4 个 publish-sync 子码 → `"view_stale"`；`detail_grain_internal_error` → `"unknown"`；无明确 `detailReason` 的通用 `field_exposure_unavailable`（如 discovery trim catch 兜底）→ `"unknown"`。不新增不在既有 allowlist 的原因枚举。
   - `detailReason` 仅允许来自既有 `DetailSyncMappedReason`（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch` / `definition_or_generation_unavailable` / `detail_grain_internal_error`），缺省时省略字段；非法值丢弃并降级为 `definition_or_generation_unavailable` 或省略，不带入自由文本。
   - `dispatch` 必须诚实反映事实：所有 dispatch 前拒绝（规划、执行前 recheck、read_source 裁剪前失败、ACL 本地 `field_exposure_unavailable` 拒绝）为 `{ upstreamRequest: "not_sent", directRead: "not_sent" }`；已发送上游 KTX 响应后的 `read_source` 形状裁剪失败为 `{ upstreamRequest: "sent", directRead: "not_sent" }`；Hive 分流按 `jdbcInvokeCount > 0` 如实填 `directRead`（`upstreamRequest: "not_sent"`）。`serializeDetailExecutionForAudit` 条件保留白名单 `reason`（仅 `"field_exposure_unavailable"`）与 `detailReason`（仅 `DetailSyncMappedReason`），无该字段时省略（P2 守卫项 4），其余未知键仍丢弃；继续满足 `detailExecutionContainsSensitive` 与 `assertPublicBodyHasNoDetailExecution` 既有约束。
2. **接入点（所有本地构造的 `field_exposure_unavailable` 拒绝统一接入）**：
   - `mcp-proxy.ts` `respondInvalidArguments`（L9441–9527）：新增可选参数接收 `traceDetailExecution?: FieldExposureRejectionDetailExecution`；当 `invalidArgumentsReason === "field_exposure_unavailable"` 或 `data?.detail_reason` 为上述白名单子码时，构造 `traceArgsSummary = { ...(argsSummary ?? {}), detailExecution }` 仅传给 `recordMcpTraceForTool`（access_log 的 `argsSummary` 与公开响应体保持不变）；公开响应仍通过 `renderFailureBody` 输出既有 `data.detail_reason` / `message` / `repair` / `next_step` / `recovery`。
   - `planLucyDetailQuery` 拒绝路径（L13791–13812）：把 `prepared.detailReason`（含 `definition_or_generation_unavailable`、`detail_grain_internal_error`、publish-sync 子码）与 `auditDetail` 映射为结构化 `detailExecution` 一并传入 `respondInvalidArguments`，trace 不依赖解析 `auditDetail` 字符串。
   - 执行前复查失败路径（L13878–13894）：`reason = definition_or_generation_unavailable` 时 `stage: "view"`, `cause: "view_stale"`, `detailReason: "definition_or_generation_unavailable"`；内部错误时 `reason`: 既有 `detail_grain_internal_error`、`cause: "unknown"`。
   - `writeLucySemanticResponse`（L8150–8164）与 Hive 分流（L5787–5802）的 trace 写入：当 `semanticFailureContext?.reason === "field_exposure_unavailable"` 或 Hive payload `reason === "field_exposure_unavailable"` 时，在传给 `recordMcpTraceForTool` 的 `argsSummary`（trace 专用副本）中附加同构 `detailExecution`（`stage: "shape"`，依据路径填 `directRead` / `upstreamRequest` 真实状态）；公开响应与 access_log 行不新增 `detailExecution`。
   - ACL 本地拒绝路径（`mcp-proxy.ts` 决策拒绝且 `reason === "field_exposure_unavailable"`）：同样在 trace 专用 `argsSummary` 副本附加 `stage: "planning"`、双 `not_sent` 的 `detailExecution`；仅补 trace 诊断，不改公开信封与 ACL 结果。
   - 仅补 trace 诊断，不新增拦截、不改变拒绝原因与文案、不放宽 `REQ-0183` / `REQ-0124` fail-closed；`field_not_exposed` / 参数错误 / ACL 拒绝路径不附加该字段（除非本REQ另行明确）。

## 核心流程（伪代码）

```text
// 2.1 重载成功收尾同步刷新（mcp-runtime.ts 成功分支）
async function handleReloadSuccess(effectiveResult, projectRoot, deps):
  await recordReloadAudit(...)                       // 既有
  linkage = await triggerSemanticExecutionLinkage(...) // 既有，fail-open
  if effectiveResult.reloadStatus == "succeeded":
    checkedAt = effectiveResult.finishedAt ?? nowUtcIso()
    try:
      // 可实现为依赖注入缝；默认动态导入 detail-readiness-runtime，避免模块初始化静态环
      await (deps.refreshDetailReadinessAfterReload ?? lazyRefresh)(projectRoot, { checkedAt })
    catch err:
      // 不改变成功 reload 响应；刷新器内部已落 fail-closed 缓存并记录脱敏日志
      logWarn("reload readiness refresh failed")
  return { ok: true, data: linkage ? { ...effectiveResult, semanticExecutionLinkage: linkage } : effectiveResult }

// 2.1 缓存刷新器（detail-readiness-runtime.ts）
async function refreshDetailReadinessAfterExecutionReload(projectRoot, input):
  try:
    checkedAt = input.checkedAt ?? nowUtcIso()
    runtimeState.executionHealth = refreshExecutionHealthTimestamps(runtimeState.executionHealth, {
      checkedAt,
      triggeredExecutionReload: true                 // 真实 reload 完成，允许刷新 reloadFinishedAt
    })
    return await runDetailReadinessSelfCheck(projectRoot) // 内部写入 runtimeState.lastReport
  catch:
    report = buildFailClosedDetailReadinessReport("reload_readiness_refresh_failed")
    runtimeState.lastReport = report
    return report

// 2.2 单源受阻口径（detail-readiness-self-check.ts）
function buildDetailReadinessReport(input):
  globalReasons = evaluateExistingGlobalBranches(pa, health)   // 保持 REQ-0286 分支与动作优先级
  blockedCount = max(0,
    input.blockedSourcesCount ?? 0,
    input.sourceBlocked?.blockedSourcesCount ?? 0,
    input.sourceBlocked?.singleSourceBlock ? 1 : 0)
  reasons = dedupeWhitelist([
    ...globalReasons,
    ...(input.sourceBlocked?.blockedReasonCodes ?? []),
    ...(input.sourceBlocked?.singleSourceBlock ? [input.sourceBlocked.singleSourceBlock.detailReason] : [])
  ])
  if blockedCount > 0 and reasons.isEmpty():
    reasons = ["definition_or_generation_unavailable"]          // fail-closed 兜底，白名单内

  if pa.proven and blockedCount == 0:
    readiness/action = existingHealthBranches(health)            // 既有
  else if pa.proven and blockedCount > 0:
    readiness = "protected_blocked"                             // 不再 ready 掩盖单源受阻
    action = actionFromGuidance(reasons)                        // 复用 mapDetailUnavailableToGuidance 口径
  else:
    readiness/action = existingNotProvenBranches(pa)            // 既有

  return {
    ...existingFields,
    detailImpact: {
      aggregateAvailable: true,
      detailBlockedSourcesCount: blockedCount,                  // 不再 pa.proven ? 0 : ...
      blockedReasonCodes: reasons
    }
  }

// 2.3 field_exposure_unavailable trace detailExecution（mcp-proxy.ts + detail-execution-diagnostics.ts）
function respondInvalidArguments(reason, hint, data, audit, traceDetail?):
  publicBody = renderFailureBody(existingEnvelope(data), ...)
  sendResponse(publicBody)                                      // 公开体不含 detailExecution
  recordRequestAudit(...)                                      // 既有 argsSummary 不变
  traceArgs = argsSummary
  if reason == "field_exposure_unavailable":
    traceArgs = { ...(argsSummary ?? {}), detailExecution: buildFieldExposureRejectionDetailExecution({ detailReason: data?.detail_reason, ...traceDetail }) }
  recordMcpTraceForTool({ ..., argsSummary: traceArgs })        // mcp_tools_call metadata 含结构化 detailExecution
```

## 3. 验收场景（S3 实施，单测矩阵覆盖）

| 场景 | 类别 | 验证要点 |
|---|---|---|
| **SC-01** 重载成功同步刷新 `detailReadiness` 缓存（U-04） | 正向+负控 | 构造缓存停留在旧 `degraded_unverified`（如重启后未刷新）且执行层可重载就绪；以 owner 触发 `POST /api/admin/mcp-runtime/reload` 且 `effectiveResult.reloadStatus === "succeeded"`：断言响应返回前 `getCachedDetailReadinessReport()` 已更新（`selfCheckCheckedAt`、`verificationCheckedAt`、`reloadFinishedAt` 刷新为本次完成时间，`detailReadiness` 按实际权威与连接就绪态产出，全连接就绪时为 `ready`）；随后 `/api/health` 直接读取刷新后的缓存。负控：`failed` / `already_running` / `unsupported`、401/403/400 路径不触发刷新且不会把旧缓存改为 `ready`；刷新器异常时 reload 仍成功、缓存落 `degraded_unverified`（`reload_readiness_refresh_failed`）而非假就绪；断言 `/api/health` 路径无同步重算调用（`webui/server/index.ts` 未改）。 |
| **SC-02** 单源受阻计数与原因码校准（U-03a） | 正向+回归 | `pa.proven === true` 且传入 `blockedSourcesCount: 2` + `blockedReasonCodes: ["definition_or_generation_unavailable"]`：`detailBlockedSourcesCount === 2`，`blockedReasonCodes` 含该白名单码且去重，`detailReadiness !== "ready"`（为 `protected_blocked`），`recommendedAction` 按原因映射（无 publish-sync 时为 `inspect_integrity_error`）；`singleSourceBlock: { detailReason: "definition_or_generation_unavailable" }` 时计数 ≥1 且原因码包含该值；仅传计数无原因时按 fail-closed 附 `definition_or_generation_unavailable`；`pa.proven === true` 且无任何信号时仍为 `detailBlockedSourcesCount: 0` / `ready`（不误报）；`pa.proven === false` 时 REQ-0286 SC-01/SC-04/SC-05 既有断言保持通过；非法原因码不进入白名单。`runDetailReadinessSelfCheck` 注入 `readSourceBlockedSignals` 时缓存报告如实携带；未注入时默认行为不变。 |
| **SC-03** `field_exposure_unavailable` 拒绝路径 trace `detailExecution` 补齐（U-03b） | 正向+对抗 | 触发 `lucy_query` 明细计划拒绝 `definition_or_generation_unavailable`（以及 `detail_grain_internal_error`、4 个 publish-sync 子码分支与执行前复查 `view_stale`）：断言 `mcp_tools_call` trace event 的 metadata 含 `detailExecution`，包含 allowlist 内 `stage`（`planning`／`view`／`shape`）、`cause`（`view_stale`／`unknown`）、`reason: "field_exposure_unavailable"`、可选 `detailReason` 白名单值及诚实 `dispatch`（dispatch 前拒绝为双 `not_sent`）；公开 JSON-RPC 响应体（含 SSE/JSON）不含 `detailExecution` 键且仍含既有 `detail_reason` / `message` / `repair` / `next_step` / `recovery`；trace metadata 无路径／原始 SQL／令牌／敏感键（复用 `detailExecutionContainsSensitive`）；非 `field_exposure_unavailable` 拒绝（如 `field_not_exposed`）不被误加该字段；`read_source` 裁剪失败与 Hive `field_exposure_unavailable` 路径同样补齐且 `dispatch` 与实际发送事实一致。 |
| **SC-04** 兼容性与 REQ-0286 / REQ-0212 契约不回归 | 回归+治理 | diff 确认未修改 `webui/server/index.ts`、未修改 `DetailReadinessState` / `DetailReadinessRecommendedAction` / `DetailSyncMappedReason` 枚举集合、未改 `/api/health` 与 `publish-authority` 公开字段结构、未改 `field_exposure_unavailable` 公开信封与 fail-closed 拒绝行为、未触发自动 reindex 或磁盘基线写入；REQ-0286 既有单测 99/99 同口径用例全部通过；本变更新增单测矩阵全过；reload 响应既有三事实与 `semanticExecutionLinkage` 字段保持不变。 |
| **SC-05** 权限、脱敏、异常与轮询边界 | 对抗+边界 | 仅 owner 且 auth mode required 的成功 reload 触发刷新（开放/bootstrap/非 owner/未登录路径零刷新）；刷新器与 trace 构建器只输出白名单枚举/受控字段，不泄漏本地路径、凭据、未授权表名或自由异常文本；`/api/health` 连续高频访问不触发同步重算或新增磁盘 I/O（缓存只读）；并发/重复刷新（成功重载后再次读取）幂等、不产生第二套状态口径；写入失败或自检异常按 fail-closed 输出 `degraded_unverified` / `inspect_integrity_error` 并记录脱敏日志；无遗留进程、无数据面 ACL／行策略／授权边界改动。 |

## 4. 风险与门禁

- **模块循环依赖风险**：`detail-readiness-runtime.ts` 已静态依赖 `admin/mcp-runtime.ts` 的 `peekExecutionProbe`，若反向静态导入形成初始化环。应对：`McpRuntimeDependencies` 注入缝 + 成功分支内动态导入；单测注入 fake，不依赖模块加载顺序。
- **缓存刷新顺序/竞态风险**：若在重载状态持久化前刷新，或对失败/已运行路径刷新，会写错就绪态。应对：仅 `effectiveResult.reloadStatus === "succeeded"` 且在 audit/linkage 后 await；负控测试覆盖失败/已运行/未授权路径。
- **单源口径误报风险**：把未提供的扫描结果谎报为受阻或新增健康轮询磁盘扫描。应对：只有显式传入的 `sourceBlocked` 信号参与计数；默认不扫全量来源；原因码严格白名单；无原因时 fail-closed 兜底。
- **trace 诊断泄漏风险**：`detailExecution` 进入公开响应或带入自由文本/SQL/路径。应对：仅 trace 专用 `argsSummary` 副本；结构 allowlist 投影；单测断言公开体无 `detailExecution`、trace 键不触发敏感检测。
- **与在途 REQ-0302 冲突风险**：`webui/server/index.ts` 为共享热点。应对：本条明确不改 `webui/server/index.ts`，只改 `admin/mcp-runtime.ts`、`detail-readiness-*.ts` 与 proxy trace 相关文件；合入前核对同列车改动仅触及上述文件。
- **与 REQ-0212 / REQ-0286 口径漂移风险**：另写原因码或状态词。应对：强制复用 `DetailSyncMappedReason` 白名单与 `mapDetailUnavailableToGuidance`，单测锁死枚举兼容；不新增公开 API 字段。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。按 4 画像与冻结子面逐行判定；未改问数成功路径、未放宽 fail-closed，不引入主路径退化。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 明细查询在受阻时仍被 fail-closed 拒绝并给出既有 `detail_reason`／`repair`；成功的聚合与明细问数路径不变。 | 问数成功／拒绝信封与可执行下一步不变；单源受阻不再被健康观测掩盖，明细查询仍按既有 fail-closed 语义披露与拒绝；无新增交互步骤。 | P1·问数面 ＝ / P1·报告面 ＝（未触碰：公开 MCP 拒绝信封与成功查询路径，`mcp-proxy.ts` 仅补 trace 元数据） | SC-02、SC-03、SC-04 | — |
| P2 治理方 | 全局发布权威 `proven=true` 时，单源定义／grain 受阻在就绪报告中显示为 `detailBlockedSourcesCount: 0`，无法通过原因码判断真实受阻。 | 就绪报告如实呈现传入的受阻来源数与 `blockedReasonCodes` 白名单原因，治理方可从同一 `/api/health` 口径识别单源定义／grain 不可用，不再被全局证明结果掩盖。 | P2·语义口径面 ↑ / P2·权限授权面 ＝（未改 ACL／字段暴露／行策略与授权配置） | SC-02、SC-04 | — |
| P3 运维方 | 执行层重载成功后 `/api/health` 的 `detailReadiness` 仍停留旧缓存，需要额外调用 `publish-authority` 才刷新；字段暴露拒绝在 `mcp_tools_call` trace 中缺少阶段／原因，排障需比对代码与审计文本。 | 重载成功收尾同步刷新 `detailReadiness` 缓存（含 `verificationCheckedAt`／`reloadFinishedAt`），`/api/health` 立即反映真实就绪态；`field_exposure_unavailable` 拒绝在 trace 中带结构化 `stage`／`cause`／`detailReason`，排障可按阶段定位，不必等待额外调用或解析文本。 | P3·运行观察面 ↑ / P3·交付运维面 ＝（未改部署／升级／出包流程） | SC-01、SC-03、SC-05 | — |
| P4 管理层 | 升级/重载后观测就绪态可能滞后，影响对平台可用性的判断；业务指标口径不变。 | 业务数据、统计口径与报告不变；运维观测的明细就绪态更真实及时，减少「已恢复但健康仍旧」的误判。 | P4·口径质量面 ＝ / P4·业务结果面 ＝（未改指标口径与业务结果链路） | SC-04、SC-05 | — |

## 6. 非目标与边界

1. **明确不改**：
   - 不修改 `webui/server/index.ts`（规避与在途 REQ-0302 冲突）；不在 `/api/health`、`/api/version` 或任何高频轮询中做同步重算、不新增磁盘读。
   - 不修改 `DetailReadinessState`、`DetailReadinessRecommendedAction`、`DetailSyncMappedReason` 枚举集合与 `/api/health`、`publish-authority` 公开字段结构；不新增 HTTP 路由。
   - 不放宽 `REQ-0183` / `REQ-0124` / `REQ-0286` 的 fail-closed 拒绝语义；不改变 `field_exposure_unavailable` 公开 `message`/`repair`/`detail_reason`/`recovery`/`next_step`；不触发自动 `reindex`、不写发布基线、不改 `reloadFinishedAt` 既有「无真实 reload 不伪造」口径。
   - 不修改 ACL、字段暴露台账、行策略、发布权威计算、`publish-authority.ts`、`detail-grain.ts`、`detail-sync-guidance.ts` 映射口径与既有 WebUI 页面／导航／术语。
   - 不新增全量单源扫描任务、后台周期自检或新的持久化存储；单源受阻信号仅由显式传入／依赖注入提供，后续如需默认枚举来源另立 REQ。
   - 不改变 reload 路由的权限模型（400/401/403 行为与审计）、成功三事实字段与 `semanticExecutionLinkage` 返回语义；不修改 `webui/server/admin/mcp-runtime-reload.ts` 的重载协议。
2. **边界与授权**：
   - S3 开发授权：仅按配对 Plan 修改运行代码与单测；不修改 `webui/server/index.ts`、`docs/backlog/README.md`、`docs/releases/`；不执行 git commit。
   - 目标环境为 Lucy WebUI Server & MCP Proxy（目标版本 `v0.44.1`）；测试与验证采用既有 vitest 单测矩阵与最小必要门禁，不启动生产环境操作。
   - Trace 字段仅服务诊断观测，写入 `mcp_tools_call` trace metadata；受 `trace/evidence.ts` 的元数据边界与既有 `detailExecutionContainsSensitive` 约束，不写入原始 SQL、路径、凭据、结果集或未授权对象名。

## 7. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-23 | 首稿（S1）：承接 REQ-0309 与 0.44.0 现网验证 U-04 / U-03；冻结重载成功路径同步刷新 `detailReadiness` 缓存（不改 `webui/server/index.ts`、不在 `/api/health` 同步重算）、`detailBlockedSourcesCount` / `blockedReasonCodes` 单源口径校准、`field_exposure_unavailable` 拒绝路径 `mcp_tools_call` trace 结构化 `detailExecution` 补齐；定义 SC-01–SC-05、4 画像判定、非目标与边界。 |
| v1.0 | 2026-12-23 | 阶段推进至 S3；吸收 [S2 独立终审](../reviews/2026-12-23-req0309-s2-review.md) 5 项 P2 守卫项（统一刷新器签名与 `import type`、路由层 catch 写回 fail-closed 缓存、冻结多原因 `recommendedAction` 优先级、`serializeDetailExecutionForAudit` 条件写入 `reason` / `detailReason`、`dispatch` 诚实填写）；补充 ACL 本地 `field_exposure_unavailable` 拒绝接入说明；逐条落位 SC-01–SC-05 单测矩阵。 |

— 完
