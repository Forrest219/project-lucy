# REQ-0149：语义执行门禁逃生与 Schema Manifest 度量边界 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0149 语义执行门禁逃生与 Schema Manifest 度量边界 Spec |
| 文档类型 / 版本 | 产品功能合同（事故修复＋生产止血）／**v1.0** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心止血） |
| 功能编号 / 优先级 | **REQ-0149**／**P0** |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口（2026-12-12；[跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-12-ksxc-uat/report.md) · [收口记录](../reviews/2026-12-12-req0149-req0208-s5-closure-record.md)；目标列车 v0.42.0。≠ 可上线） |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P0-1：`semantic_execution_stale` 永久锁死 2 张核心表）＋ 2026-12-01 ksc 现场取证（Manifest 内度量不入编译） |
| 关联合同 | [REQ-0148 语义正式发布后问数面装载新口径](lucy-20261201-semantic-publish-execution-reload-spec.md) · [REQ-0225 发布权威可观测与恢复](lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) |
| 需求正文 | [REQ-0149](../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md) |
| 配套 Plan | [lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md](../plans/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md) |
| 评审记录 | [2026-12-11 REQ-0149／REQ-0208 终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md)（含 Codex CLI 第 1–3 轮 R1–R14／N1–N7；第 3 轮后订正未经复核） · [开发授权申请](../reviews/2026-12-11-req0149-req0208-authorization-request.md) |

## 交互合同豁免

- 原因：本条为语义发布前置校验、Owner 诊断/恢复 API 与执行层门禁状态机修复，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不改变问数面正常放行语义。
- 不改变：无新 MCP 问数工具、无浏览器人审新路由；若后续需在现有运维面板暴露一键重试按钮，另立 UI 增量，不在本条出口。

## 闭口层级

- 层级：功能合同
- 本条承诺：① 语义正式发布路径统一拦截 Schema Manifest 条目内的 `measures`／`segments`／`grain`，从源头阻断不可执行度量造成的永久 `stale`；② 提供 `semantic_execution_stale` 只读诊断接口，精确披露每个受阻源的阻断原因与 KTX `config.updatedAt`／digest 对账差值；③ 提供带实测核验与审计留痕的 Owner 门禁重核与受控逃生接口，消除「`reload`／`canary` 全绿却无法解除 `stale`」的死锁，同时坚持 fail-closed。
- 本条出口：SC-01–SC-06（单元＋集成自动化＋隔离 Docker 实测）。
- 不在本条出口：修改 KTX 源码；修改发布权威链 `serving-generation.json`（归 REQ-0225）；修改 `ops-evidence` 就绪态（归 REQ-0235）；WebUI 新页面或导航变更；历史存量错误 Manifest 的静默自动迁移。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`OVERLAY_FIELD_IN_MANIFEST`** | 既有校验错误码在语义正式发布路径的统一复用：当 `_schema/<schema>.yaml` 条目包含 `measures`／`segments`／`grain` 等业务语义字段时，发布前校验拒绝并指引迁移至独立 overlay 文件 |
| **执行门禁受控逃生（Controlled Gate Escape）** | 当 `.ktx-ui/semantic-execution-stale.json` 持续锁死某源表时，管理员经只读诊断确认原因后，触发带二次核验（重跑 `retrySemanticExecution` 或显式附原因强制解除并记审计）的恢复动作 |
| **`ktx_config_digest_lag`** | 诊断分类码：`reload` 接口返回 200，但上游 KTX 实际生效的 `config.updatedAt` 或配置摘要落后于磁盘最新发布摘要的状态 |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 已修复或已完成 reload 的核心表不再被 `semantic_execution_stale` 永久阻断；真未生效的语义仍 fail-closed 返回明确提示，不返回错误口径数据 | 不适用 |
| P2 治理方 | `＝` | 在发布工作台提交包含 Manifest 内度量的变更时，发布前即收到明确错误与迁移至独立 overlay 的指引，避免发布成功后问数面永久失效 | 不适用（拦截属前置纠错，较“发布后永久不可问”为正向） |
| P3 运维方 | `↑` | 无需翻阅磁盘 `.ktx-ui/semantic-execution-stale.json` 或手工重启容器，通过单一诊断 API 即可看清每个源的阻断原因与 KTX digest 滞后，并执行带审计留痕的恢复动作 | 不适用 |
| P4 管理层 | `↑` | 生产核心表（如 GPU 成本明细表）因门禁死锁导致的长期业务中断时长（MTTR）从小时/天级降至分钟级，且每次强制解除均有不可抵赖的审计记录 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **主路径保护**：正常无 stale 源表的 `lucy_query` 与 `lucy_read_source` 零额外开销；仅读取既有内存/文件门禁态。
2. **Fail-Closed 底线**：未验证生效的新语义不得静默放行；Owner「强制解除（force-clear）」必须显式传入 `reason`、仅限 Owner 权限、仅清除指定 `sourceName` 并强制写入配置审计账本（`config_change_log`）。
3. **单一事实源**：`.ktx-ui/semantic-execution-stale.json` 与 `retrySemanticExecution` 保持唯一门禁状态机，诊断接口与逃生接口直接消费同一状态机，禁止双写状态文件。

## 1. 现状问题与根因拆解

1. **源头泄漏（Manifest 度量死循环）**：`webui/server/semantic-layer.ts` 规定 Schema Manifest 为 `semantic-layer/<connection>/_schema/<schema>.yaml`，独立 overlay 为 `semantic-layer/<connection>/<source>.yaml`。上传路径已有 `OVERLAY_FIELD_IN_MANIFEST` 校验，但语义正式发布路径缺失该门禁；一旦度量写入 Manifest，KTX 问数编译永远不加载该度量，`semantic-execution-settle.ts` 的 `retrySemanticExecution` 永远无法将其推进为 `confirmed`，导致该源表永久停留在 `semantic_execution_stale`。
2. **门禁黑盒与死锁（P0-1 实测）**：2026-12-11 生产工单中，两张 SQL Server 成本表被 `semantic_execution_stale` 永久拒绝；运维执行 `POST /api/admin/mcp-runtime/reload`、`POST /api/catalog/reload`、`POST /api/admin/mcp-runtime/canary` 全部成功，但 KTX 侧 `config.updatedAt` 停滞在 `2026-12-09T13:18:48`（digest `e4e7852c…`）。现有代码存在三处缺口：
   - `reload` 与 `canary` 返回 200 时未与 `.ktx-ui/semantic-execution-stale.json` 中的待确认源表做联动重核；
   - 无只读诊断端点展示「为何仍处于 stale」（是 KTX 配置未刷新、还是发布校验产物本身不可编译、还是 retry 未触发）；
   - 当误报或已人工修复后，除直接 SSH 删文件外无受控的管理员恢复路径。

## 2. 关键设计裁决（D1–D4）

| 编号 | 裁决 | 约束与失败边界 |
|---|---|---|
| **D1 发布前拦截 Manifest 业务语义字段** | 上传路径（`catalog-assets.ts` 的 `parseManifestUncachedAsync`）与发布路径（`semantic-assets.ts` 的 `validateSemanticAssets`／`classifyYaml`）共用同一个 Manifest 字段检查器；判定口径统一为 `classification.kind === "schemaManifest"`（内容分类，不按路径猜测）：不仅检查 YAML 顶层，还逐项检查 `tables[*]` 条目。任一表条目包含 `measures`、`segments` 或 `grain` 即拒绝发布，返回稳定错误码 `OVERLAY_FIELD_IN_MANIFEST`，并指出命中的表与建议目标路径 `semantic-layer/<connection>/<source>.yaml`。同时扩展 `SemanticAssetErrorCode` 枚举以容纳该码（发布路径当前枚举不含它）。 | 不修改历史已落盘文件（防静默破坏）；对既有合法 overlay 文件零影响；不改 KTX 源码。现行上传路径只检查顶层 `root` 的 `hasOwnProperty`；发布路径的 `classifyYaml` 对 manifest 完全不查 overlay 键。两条路径必须收敛到同一 helper，且发布路径的枚举、错误体与上传路径保持同码同提示；否则视为实现缺口。 |
| **D2 只读诊断接口** | 新增 `GET /api/admin/semantic-execution/status`（Owner 只读；open 模式由 `requireOwnerForOps` 放行），返回：`staleSources[]`（每项含 `sourceKey`、`sourceName`、`connection`、`releaseId`、`markedAt`、`reasonCode`、`manifestViolation`、`expectedDigest`、`ktxActualDigest`、`ktxVerifiedAt`、`lastRetryAt`、`lastRetryError`）及汇总 `summary`。数据来源必须写死：门禁文件只提供 `{releaseId, armedAt}`；`lastRetryAt`／`lastRetryError` 从该 `releaseId` 的 `semanticExecution` 记录读取；`expectedDigest = readKtxYamlDigest(projectRoot)`；`ktxActualDigest = readReloadState(projectRoot).verification.digest`，且**仅当** `verification.state === "verified"` 时可信，否则为 `null`；`ktxVerifiedAt = verification.checkedAt`（Lucy 侧最近一次 verified 证据时间，**不声称**等于 KTX daemon 的 `config.updatedAt`）。`reasonCode` 枚举（7 个）：`manifest_measure_unsupported`、`reload_unverified`、`ktx_config_digest_lag`、`retry_failed`、`stale_clear_failed`、`stale_store_unreadable`、`unknown`。优先级固定：`manifest_measure_unsupported` → `reload_unverified`（`!verified`）→ `ktx_config_digest_lag`（`verified && digest != disk`）→ `retry_failed`（release failed 且有 detail）→ `stale_clear_failed`（release confirmed 但 stale 残留）→ `unknown`（release 缺失）。 | 纯只读，不修改磁盘状态；响应脱敏，不暴露数据库密码或内部绝对路径。**门禁文件损坏时热路径不得 fail-open**：`readStaleStore` 不得用空 store 覆盖既有非空缓存；有上一次成功快照时继续按快照拦截，无快照时保持 `degraded` 并写 `semantic_execution_gate_degraded` 审计（每进程每 5 分钟最多一条，按 sourceKey 去重，避免热路径洪泛），不得静默把 stale 源全部放行。诊断接口对损坏文件返回 `stale_store_unreadable`、`summary.degraded=true`，并披露「当前使用的是最后一次成功快照还是未知」。 |
| **D3 Reload 联动重核** | 当 `POST /api/admin/mcp-runtime/reload` 返回 `reloadStatus === "succeeded"` 且 `configVerification === "verified"` 且 `actualDigest === requestedDigest` 时，若当前存在 `staleSources`，按去重后的 `releaseId` 集合**异步触发** `retrySemanticExecution`（每个 release 一次）；reload 响应增加 `data.semanticExecutionLinkage = { triggered, releaseIds, acceptedAt }`，不等待结算完成。联动任务必须 `catch` 全部异常（防 `unhandledRejection`），超时预算取 `min(5000, remainingDeadline)`；核验通过则由 settle 内部移出 `staleSources`，仍失败则更新 release 记录的 `lastAttemptAt`／`detail`。`already_running`、`unsupported`、`failed`、`unverified` 一律不得触发清除。 | 严禁在未同时满足上述三条件时清除任何 stale 源；**只允许异步触发，不得同步等待完整 settle**（settle 内含 60s deadline、20s drain 与逐源读回，5s 不可能完成）。`settlementInFlight` 必须在 `finally` 释放；实现必须把置位与首个 `updateReleaseRecord` 纳入同一 `try/finally`，否则 release 记录置位失败会永久卡死所有重试。超时只记录 `lastRetryError` 并保留 stale，不得拖死 reload 接口；不得把 `McpRuntimeReloadResult` 误写成不存在的 `verification.state`。 |
| **D4 管理员受控逃生接口** | 新增 `POST /api/admin/semantic-execution/recover`（仅 Owner，`requireOwner`；**不做 open 特判**：open 模式无会话时按既有 Owner 路由模式返回 400 `AUTH_NOT_CONFIGURED`，有会话时按 `role=owner` 判定），支持两种显式模式：① `mode: "reverify"`（默认）：对指定 `sources[]` 按 release 去重后重新执行 `retrySemanticExecution`，仅核验通过者解除 stale；② `mode: "force_clear"`：须显式传入非空 `sources[]` 与 `reason`（≥ 10 字），仅当目标源不存在 `manifest_measure_unsupported` 硬阻断（或明确传入 `acknowledgeRisk: true`）时，先以 `writeStatus=pending` 插入 `config_change_log` 审计（含操作人、源列表、reason、清除前快照 digest），审计成功后再清除指定源 stale，最后用 `updateConfigChangeStatus` 写终态（`committed`／`failed`）。响应必须逐源返回 outcome：`cleared`、`still_gated`、`release_missing`、`cooling_down`、`already_running`、`denied`；`retrySemanticExecution` 返回 `not_failed` 时映射为 `still_gated`（该源 release 不是 failed 状态，reverify 不具备解除条件，只能走 `force_clear`）。 | 禁止无参一键清空全部 stale（`force_clear` 必须逐源点名）；审计写入抛错则拒绝清除；清除失败必须补写 `failed` 终态。stale store 的全部读-改-写必须走模块级互斥（单进程串行队列或等价机制），否则 `force_clear` 与并发 arm 交错会以旧快照写回、抹掉刚武装的源（fail-open）或造成重启后 stale 复活；不得把 `recordConfigChange` 的 best-effort 调用当成可回滚事务，也不得依赖相同 `idempotency_key` 的三次重插。**已披露依赖链**：release 状态落盘失败（非 failed）时，reverify 会被 `not_failed` 挡成 `still_gated`，仅 `force_clear` 可兜底；该源在诊断中应归入 `stale_clear_failed` 或 `unknown`，不得伪装为 `cleared`。 |

## 3. 核心流程（伪代码）

```text
// D1 — 发布前校验拦截 Schema Manifest 内业务语义字段（上传与正式发布共用）
function findManifestOverlayField(doc):
  // 顶层：兼容既有 classifyYaml 行为
  if hasAnyKey(doc, ["measures", "segments", "grain"]):
    return { table: null, key: firstPresentKey(doc) }
  // 条目级：真实泄漏面在 tables[*]
  for (tableName, entry) in (doc.tables ?? {}):
    if entry is object and hasAnyKey(entry, ["measures", "segments", "grain"]):
      return { table: tableName, key: firstPresentKey(entry) }
  return null

function validatePublishCandidate(files):
  for file in files:
    if file.classification.kind == "schemaManifest":   // 内容分类，不按路径猜测
      violation = findManifestOverlayField(parseYaml(file.content))
      if violation:
        return reject(
          code = "OVERLAY_FIELD_IN_MANIFEST",
          path = file.logicalPath,
          table = violation.table,
          hint = "请将 measures/segments/grain 迁至 semantic-layer/<conn>/<source>.yaml"
        )
  return ok()

// D2 — 只读诊断（GET /api/admin/semantic-execution/status）
function getSemanticExecutionStatus():
  staleRead = readStaleFileStrict(".ktx-ui/semantic-execution-stale.json")
  if staleRead.unreadable:
    return {
      summary: {
        staleCount: null,
        degraded: true,
        reason: "stale_store_unreadable",
        usingLastKnownSnapshot: staleRead.hasLastKnownSnapshot
      },
      staleSources: []
    }
  ktxState = readReloadState()         // {activation, reload, verification}
  diskDigest = readKtxYamlDigest()
  ktxVerified = ktxState.verification.state == "verified"
  items = []
  for sourceKey, src in staleRead.sources:
    release = readSemanticAssetRelease(src.releaseId)   // 缺失时 reason=unknown
    exec = release?.semanticExecution
    hasManifestMeasure = checkManifestHasOverlayFields(sourceKey)
    reason =
      if hasManifestMeasure                                -> "manifest_measure_unsupported"
      else if !ktxVerified                                 -> "reload_unverified"
      else if ktxState.verification.digest != diskDigest   -> "ktx_config_digest_lag"
      else if release?.semanticExecutionStatus == "failed" && exec?.detail
                                                           -> "retry_failed"
      else if release?.semanticExecutionStatus == "confirmed"
                                                           -> "stale_clear_failed"
      else                                                 -> "unknown"
    items.push({
      sourceKey,
      releaseId: src.releaseId,
      markedAt: src.armedAt,
      reasonCode: reason,
      manifestViolation: hasManifestMeasure,
      expectedDigest: diskDigest,
      ktxActualDigest: ktxVerified ? ktxState.verification.digest : null,
      ktxVerifiedAt: ktxVerified ? ktxState.verification.checkedAt : null,
      lastRetryAt: exec?.lastAttemptAt ?? null,
      lastRetryError: exec?.detail ?? null
    })
  return { summary: { staleCount: items.length, degraded: false }, staleSources: items }

// D3 — reload 验证通过后联动重核
function onMcpRuntimeReloadVerified(result):
  verified = result.reloadStatus == "succeeded"
          && result.configVerification == "verified"
          && result.actualDigest == result.requestedDigest
  if !verified: return
  staleState = readStaleFileStrict()
  if staleState.unreadable || staleState.sources.isEmpty(): return
  releaseIds = unique(staleState.sources.values().map(s => s.releaseId))
  // 只异步触发，不等待完整 settle；响应先返回 linkage 标记
  fireAndForget(async () => {
    for releaseId in releaseIds:
      release = readSemanticAssetRelease(releaseId)
      if !release: continue
      outcome = await retrySemanticExecution({ release, trigger: "reload_verified" })
      // already_running / not_failed / cooling_down 都只记录，不阻断 reload 200
      recordLinkageOutcome(releaseId, outcome)
  }).catch((error) => recordLinkageFailure(error))
  return { triggered: true, releaseIds, acceptedAt: new Date().toISOString() }

// D4 — 管理员受控逃生（POST /api/admin/semantic-execution/recover）
function recoverSemanticExecution(actor, req):
  requireOwner(actor)                       // open 模式不适用；不做 Admin/Ops 泛化
  if req.mode == "reverify":
    return forEachDistinctRelease(req.sources, release => {
      outcome = retrySemanticExecution({ release })
      return outcome.kind == "not_failed" ? "still_gated" : mapOutcome(outcome)
    })
  if req.mode == "force_clear":
    assert(req.sources.length > 0 && req.reason.trim().length >= 10)
    return withStaleStoreMutex(async () => {   // 全部读-改-写串行化
      beforeSnapshot = snapshotStaleSources(req.sources)
      auditId = await insertConfigChangeRow({ // 抛错即拒绝清除
        actor, action: "semantic_execution_force_clear",
        sources: req.sources, reason: req.reason, beforeSnapshot,
        outcome: "intent", writeStatus: "pending"
      })
      try:
        clearStaleSourcesAtomically(req.sources)
      catch error:
        await updateConfigChangeStatus({
          id: auditId, writeStatus: "failed",
          newSummary: { ...same, outcome: "failed", error: error.message }
        })
        throw error
      await updateConfigChangeStatus({
        id: auditId, writeStatus: "committed",
        newSummary: { ...same, outcome: "cleared" }
      })
      return { ok: true, cleared: req.sources }
    })
```

## 4. 验收标准（SC-01–SC-06）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 发布校验拦截：向 `_schema/<schema>.yaml` 的**顶层**或 `tables[*]` 条目写入含 `measures`、`segments` 或 `grain` 的变更并触发正式发布校验，均返回 `OVERLAY_FIELD_IN_MANIFEST` 且拒绝发布，错误体含命中表名与独立 overlay 路径提示；独立 overlay 文件正常放行；上传路径（`parseManifestUncachedAsync`）与发布路径（`validateSemanticAssets`）对同一输入给出同一错误码与提示；`SemanticAssetErrorCode` 枚举包含该码；以 `classification.kind === "schemaManifest"` 判定，不依赖路径猜测。 | 单元＋集成测试 |
| **SC-02** | 只读诊断准确分类：构造 7 种 stale 现场（Manifest 含度量、reload 未 verified、KTX digest 落后、`retrySemanticExecution` 失败、confirmed 但清除失败残留、release 缺失、门禁文件损坏），`GET /api/admin/semantic-execution/status` 按固定优先级准确返回对应 `reasonCode`、`expectedDigest`、`ktxActualDigest`（仅 verified 时非空）、`ktxVerifiedAt`；门禁文件损坏返回 `stale_store_unreadable`、`summary.degraded=true` 且 `usingLastKnownSnapshot` 正确，不得报告 0 条；损坏时热路径仍按最后一次成功快照拦截，无快照时写 `semantic_execution_gate_degraded` 审计（节流去重）；请求不修改磁盘文件。 | 单测＋API 集成测试 |
| **SC-03** | Reload 联动自愈：源表处于 stale 后，修复并触发 `POST /api/admin/mcp-runtime/reload`，仅当 `reloadStatus=succeeded`、`configVerification=verified` 且 `actualDigest=requestedDigest` 时，异步触发按 release 去重的重核；reload 响应含 `semanticExecutionLinkage.triggered=true` 与 releaseIds，不等待结算完成；轮询状态接口后，通过的源移出 `staleSources`，后续 `lucy_query` 恢复正常；`failed`／`unverified`／`already_running`／`unsupported` 或 digest 不一致时，stale 不得被误清，且 reload 响应仍保持自身成功／失败语义；异步任务异常被捕获，不产生 `unhandledRejection`；`updateReleaseRecord` 置位失败路径下 `settlementInFlight` 仍释放，下一次重试不得被永久挡成 `already_running`。 | 单测＋隔离 Docker 实测 |
| **SC-04** | 受控逃生 `reverify`：调用 `POST /api/admin/semantic-execution/recover`（`mode: "reverify"`），按 release 去重执行；响应逐源返回 `cleared`／`still_gated`／`release_missing`／`cooling_down`／`already_running`／`denied`；已就绪源表解除 stale，仍未就绪源表保持 fail-closed 并更新 release 记录的 `lastRetryError`；`retrySemanticExecution` 返回 `not_failed` 的源映射为 `still_gated`（不得伪装 `cleared`）；不存在的 release 返回 `release_missing` 而非 500。 | 单测＋API 集成测试 |
| **SC-05** | 受控逃生 `force_clear` 审计与权限门禁：非 Owner 返回 403（auth=required 前提下）；空 `sources` 或过短 `reason` 返回 400；合法请求先以 `writeStatus=pending` 写 `config_change_log`，再清除指定源 stale，最后以 `updateConfigChangeStatus` 写 `committed`；未点名源不受影响；审计写入失败时拒绝清除；清除失败时补写 `failed` 终态；`force_clear` 与并发 arm 交错时，stale store 的读-改-写必须串行化，不得以旧快照写回抹掉新武装源，也不得出现缓存已清、盘面残留。 | 单测＋API 集成测试（含并发交错） |
| **SC-06** | 正常主路径回归：既有 `REQ-0148` 发布重载与 `lucy_query` 正常路径 vitest 全绿，无回归。 | 既有 vitest 回归 |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（本条涉及语义发布校验、门禁状态机与管理 API 合同，不依赖万表规模或大目录压测；隔离 Docker `lean` 栈即可完成全链路实测）。

## Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-12 终稿确权：Codex CLI 第 4 轮定向复核通过（N1 CLOSED，无 BLOCKER/HIGH），阶段 S1 → S2。未获开发授权。 |
| v0.4-draft | 2026-12-11 Codex CLI 第 2 轮复核修订（N1–N7）：D2 reasonCode 扩为 7 个并固定优先级（新增 `stale_clear_failed`，修正 `reload_unverified` 与 `ktx_config_digest_lag` 的映射倒置）；degraded 审计增加节流去重；D4 修正 open 模式鉴权表述、补 `not_failed → still_gated` 与「release 非 failed 仅 force_clear 兜底」依赖链；D1 伪代码改为内容分类；UAT 同步 7 类现场。终稿待确权；未获开发授权。 |
| v0.3-draft | 2026-12-11 Codex CLI 第 1 轮对抗性评审修订（R1–R14）：D2 改为真实出参口径（`verification.digest`／`verification.checkedAt`，不再虚构 `verifiedDigest`／`configUpdatedAt`），新增门禁文件损坏时热路径 fail-closed 裁决；D3 改为仅异步触发＋reload 响应 linkage 标记＋异常吞噬＋`settlementInFlight` 置位纳入 try/finally；D4 增加 stale store 模块级互斥、审计 pending→终态、逐源 outcome；D1 修正文件/函数归属、扩 `SemanticAssetErrorCode`、以内容分类判定；SC-01–SC-05 同步。终稿待确权；未获开发授权。 |
| v0.2-draft | 2026-12-11 终稿确权评审修订：D1 明确条目级 `tables[*]` 检查并与上传路径共用 helper；D2 写死门禁文件／release 记录／digest 的真实数据来源并新增 `stale_store_unreadable`；D3 改用 `reloadStatus`／`configVerification`／`actualDigest` 真实合同；D4 收紧为 Owner 并定义审计两阶段；SC-01–SC-05 同步。终稿待委托人确权；未获开发授权。 |
| v0.1-draft | 2026-12-11 初稿：合并原 REQ-0149（Manifest 度量边界）与生产工单 P0-1（`semantic_execution_stale` 门禁诊断与受控逃生），定档 `v0.42.0`，待评审与终稿确权。 |
