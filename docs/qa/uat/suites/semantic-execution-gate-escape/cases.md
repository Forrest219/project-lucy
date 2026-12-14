# REQ-0149 UAT 用例

> 合同：[Spec v0.4-draft](../../../../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md)。本文件只展开用例步骤，不复制合同状态。

## SEG-R0 环境门禁

1. 记录候选镜像 ID、`gitSha`、`gitDirty`、KTX 版本、WebUI／MCP 地址。
2. 确认隔离 compose 项目名与卷复用情况；`docker compose ps` 全部 healthy。
3. 记录 `lean` 档；不抬档。
4. 记录 `LUCY_WEBUI_AUTH` 模式；SEG-05 的 403 臂必须在 `auth=required` 下执行，open 模式只能验证「本机即 Owner 放行」。

## SEG-01 发布前拦截 Manifest 业务语义字段

1. 构造 `_schema/<schema>.yaml`：顶层含 `measures`，提交正式发布校验。
2. 构造 `tables.<table>.segments`，再次提交。
3. 构造 `tables.<table>.grain`，再次提交。
4. 三种输入均须返回 `OVERLAY_FIELD_IN_MANIFEST`，错误体含命中表名（顶层为 `null`）与 `semantic-layer/<conn>/<source>.yaml` 提示。
5. 构造合法独立 overlay，确认放行。
6. 对同一输入分别走上传校验（`parseManifestUncachedAsync`）与正式发布校验（`validateSemanticAssets`），确认错误码与提示一致。
7. 确认 `SemanticAssetErrorCode` 枚举包含 `OVERLAY_FIELD_IN_MANIFEST`，且以 `classification.kind === "schemaManifest"` 判定。

## SEG-02 只读诊断

1. 构造 `manifest_measure_unsupported`：stale 源对应 Manifest 条目含度量。
2. 构造 `reload_unverified`：`readReloadState().verification.state !== "verified"`。
3. 构造 `ktx_config_digest_lag`：`verification.state === "verified"` 且 `verification.digest` 与磁盘 digest 不一致。
4. 构造 `retry_failed`：release 为 failed 且 `semanticExecution.detail` 非空。
5. 构造 `stale_clear_failed`：release 为 confirmed 但 stale 残留（模拟 gate clear 失败）。
6. 构造 `unknown`：stale 源指向不存在的 releaseId。
7. 构造损坏门禁文件：`GET /api/admin/semantic-execution/status` 返回 `stale_store_unreadable`、`summary.degraded=true`、`usingLastKnownSnapshot` 正确。
8. 损坏文件时热路径负例：已有非空快照 → stale 源仍被拦截；无快照 → 写 `semantic_execution_gate_degraded` 审计（节流去重），不得静默全部放行。
9. 校验 7 个 `reasonCode` 的固定优先级；每次请求前后对门禁文件与 release 记录做字节比对，确认只读。

## SEG-03 Reload 联动重核

1. 让源表处于 stale，并准备对应 failed release。
2. 调用 `POST /api/admin/mcp-runtime/reload`，构造 `reloadStatus=succeeded`、`configVerification=verified`、`actualDigest=requestedDigest`。
3. 确认 reload 响应含 `data.semanticExecutionLinkage.triggered=true` 与 releaseIds，且不等待结算完成。
4. 轮询状态接口（上限 60s），确认按 release 去重触发、通过的源移出 stale，随后 `lucy_query` 恢复正常；异步任务无 `unhandledRejection`。
5. 分别构造 `failed`、`unverified`、`already_running`、`unsupported`、digest 不一致，确认 stale 不被清除、reload 响应语义不变。
6. 注入 `updateReleaseRecord` 置位失败，确认 `settlementInFlight` 仍释放，下一次重试不被永久挡成 `already_running`。

## SEG-04 受控逃生 `reverify`

1. 准备两个 release：一个已就绪、一个仍未就绪。
2. 调用 `POST /api/admin/semantic-execution/recover`，`mode=reverify`，点名两个源。
3. 已就绪源解除 stale；未就绪源保持 fail-closed，release 的 `lastRetryError` 更新；响应逐源返回 `cleared`／`still_gated`。
4. 传不存在的 release，确认返回 `release_missing` 而非 500。
5. 传一个非 failed 状态的 release，确认返回 `still_gated`（不得伪装 `cleared`），并记录「仅 force_clear 兜底」。

## SEG-05 受控逃生 `force_clear`

1. 非 Owner 调用，确认 403（`auth=required` 前提下；open 模式按既有 Owner 路由返回 400 `AUTH_NOT_CONFIGURED`）。
2. 空 `sources`、`reason` 少于 10 字，确认 400。
3. 合法请求：确认先以 `writeStatus=pending` 写 `config_change_log`，再清除指定源，最后用 `updateConfigChangeStatus` 写 `committed`；未点名源不受影响。
4. 注入审计写失败，确认拒绝清除。
5. 注入清除失败，确认补写 `failed` 终态。
6. 并发交错：在 `force_clear` 读快照后、写回前并发触发一次 arm，确认新武装源不被旧快照抹掉，缓存与盘面一致。

## SEG-06 主路径回归

1. 跑 REQ-0148 发布重载相关 vitest。
2. 跑 `lucy_query` 正常路径 vitest。
3. 在隔离 Docker 中执行一次正常 `lucy_query`，确认无额外拦截或开销。
