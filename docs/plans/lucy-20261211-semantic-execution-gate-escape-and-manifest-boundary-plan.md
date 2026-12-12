# REQ-0149 语义执行门禁逃生与 Schema Manifest 度量边界 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0149**（P0，目标列车 **`v0.42.0`**） |
| 状态 | S5｜UAT PASS 已收口（2026-12-12；[跑次](../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-12-ksxc-uat/report.md) · [收口记录](../reviews/2026-12-12-req0149-req0208-s5-closure-record.md)） |
| 授权边界 | 开发授权已获得（2026-12-12），实现与 UAT 已收口；`S5` ≠ 可上线 ≠ 发布取证 |
| 验收 | Spec `SC-01`–`SC-06`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [需求正文](../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) · [终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md) · [开发授权申请](../reviews/2026-12-11-req0149-req0208-authorization-request.md) |

## 目标

从源头拦截写入 Schema Manifest 的业务语义字段（D1），并为 `semantic_execution_stale` 门禁补齐只读根因诊断（D2）、reload 验证后联动重核（D3）及带审计留痕的管理员受控逃生恢复（D4），消除生产核心表永久锁死问题。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2）；评审记录见 [2026-12-11 终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md)。
2. 委托人明示 `REQ-0149` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`。
4. **生产现场取证（建议并行）**：在现网 `10.69.95.109` 或同构环境采集 `.ktx-ui/semantic-execution-stale.json` 原始快照与两张锁死表的 YAML 路径，确认是否还存在其他未枚举的 `reasonCode`。

## 实施步骤（未开工）

### Task 1：语义正式发布前置校验拦截 Manifest 业务字段（D1）— 映射 `SC-01`

- 文件：`webui/server/semantic-assets.ts`（`validateSemanticAssets`、`classifyYaml`、`SemanticAssetErrorCode` 枚举）、`webui/server/catalog-assets.ts`（`parseManifestUncachedAsync` 顶层检查）。
- 改动：抽取单个 Manifest 字段检查 helper，以 `classification.kind === "schemaManifest"` 判定，同时覆盖 YAML 顶层与 `tables[*]` 条目；上传路径与正式发布路径共用，返回统一错误码 `OVERLAY_FIELD_IN_MANIFEST`、命中表名与目标 overlay 路径指引；扩展 `SemanticAssetErrorCode` 枚举以容纳该码。
- 单测：覆盖顶层与表条目内的 `measures`／`segments`／`grain` 拦截、合法 overlay 放行、两条路径同输入同错误码同提示，以及枚举可编译。

### Task 2：门禁只读诊断状态机与 API（D2）— 映射 `SC-02`

- 文件：`webui/server/semantic-execution-settle.ts`、`webui/server/index.ts`（或既有 Admin 路由模块）。
- 改动：抽取只读状态组装器；门禁文件只读 `{releaseId, armedAt}`，`lastRetryAt`／`lastRetryError` 从 release 记录读取；`expectedDigest = readKtxYamlDigest`；`ktxActualDigest = readReloadState().verification.digest`（仅 `state=verified` 时非空）；`ktxVerifiedAt = verification.checkedAt`。暴露 `GET /api/admin/semantic-execution/status`（`requireOwnerForOps`，脱敏）。同批修 `readStaleStore`：损坏时不得用空 store 覆盖既有快照；无快照时写 `semantic_execution_gate_degraded` 审计（每进程每 5 分钟最多一条，按 sourceKey 去重），不静默放行。
- 单测：覆盖 7 类 `reasonCode`（含 `reload_unverified`、`ktx_config_digest_lag`、`retry_failed`、`stale_clear_failed`、`stale_store_unreadable`、`unknown`）、固定优先级、`summary.degraded`、`usingLastKnownSnapshot`、热路径损坏负例与只读无副作用断言。

### Task 3：Reload 验证通过联动重核（D3）— 映射 `SC-03`

- 文件：`webui/server/admin/mcp-runtime-reload.ts`、`webui/server/semantic-execution-settle.ts`。
- 改动：仅在 `reloadStatus === "succeeded"` 且 `configVerification === "verified"` 且 `actualDigest === requestedDigest` 时，按去重后的 `releaseId` **异步触发** `retrySemanticExecution`；reload 响应增加 `data.semanticExecutionLinkage = {triggered, releaseIds, acceptedAt}`，不等待结算完成。`failed`／`unverified`／`already_running`／`unsupported` 严禁清除 stale；异步任务 `catch` 全部异常；超时预算 `min(5000, remainingDeadline)`。同批修 `settleSemanticExecution`：把 `settlementInFlight = true` 与首个 `updateReleaseRecord` 纳入同一 `try/finally`，消除永久 `already_running` 卡死路径。
- 单测：验证 verified 自愈、unverified／digest 不一致保持 fail-closed、异步触发标记、轮询后状态收敛、异常被吞噬、超时不拖死 reload、不掩盖 reload 自身结果，且 `updateReleaseRecord` 置位失败路径下 `settlementInFlight` 仍释放。

### Task 4：管理员受控逃生恢复与审计落盘（D4）— 映射 `SC-04`／`SC-05`

- 文件：`webui/server/semantic-execution-settle.ts`、Admin 路由模块、`config_change_log` 审计写入口。
- 改动：新增 `POST /api/admin/semantic-execution/recover`，实现 `reverify` 与 `force_clear`（`requireOwner`、参数校验、逐源 outcome）；`reverify` 把 `retrySemanticExecution` 的 `not_failed` 映射为 `still_gated`；`force_clear` 以 `writeStatus=pending` 插入审计，清除后用 `updateConfigChangeStatus` 写 `committed`／`failed` 终态；stale store 全部读-改-写走模块级互斥（单进程串行队列或等价机制）。
- 单测：覆盖 403/400 参数边界、`not_failed → still_gated`、逐源清除隔离、审计写失败拒绝清除、清除失败补写 failed 终态、`force_clear` 与并发 arm 交错（旧快照不得覆盖新武装源）、缓存与盘面一致性。

### Task 5：回归与隔离 Docker `lean` 验证 — 映射 `SC-06`

- 跑全量 `semantic-execution-settle`、`REQ-0148` 相关 vitest；在隔离 Docker `lean` 栈复现 stale → reload 联动恢复与 `force_clear` 审计闭环。

## 验收

`SC-01`–`SC-06` 全部通过；定向 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 存量客户已有 Manifest 内含旧字段导致下次发布被拒 | 错误提示明确给出源路径与目标 overlay 迁移路径；只拦截本次提交涉及的脏文件，不破坏未改动文件 |
| Reload 联动重核耗时过长拖慢管理面 reload 响应 | 强制 5s 有界超时，超时仅记录 `lastRetryError` 并保留 stale，不阻断 reload 200 返回 |
| `force_clear` 被误用导致未生效口径泄露到问数面 | 仅限 Admin、必须逐源点名且填 ≥10 字原因、强制写 `config_change_log` 审计账本 |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为服务端发布校验与 Admin API 合同。
