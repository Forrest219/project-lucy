# 语义执行门禁 `semantic_execution_stale` 恢复 SOP（REQ-0292）

> 适用版本：含 REQ-0149／REQ-0292 的诊断与恢复字段。
> 关联：[REQ-0292 Spec](../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md)（Wave 4 裁定后实现）· [REQ-0149](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md)。
> 原则：**不放宽 fail-closed、不手工删除 `.ktx-ui/semantic-execution-stale.json`、不把 `ktx.yaml` digest 相等或 canary 全绿当语义已装载证据**。唯一确认证据是结算函数内部 `sl_read_source` 读回覆盖发布接受定义。

## 1. 只读定位

```bash
curl -s -H "Cookie: <owner-session>" \
  http://127.0.0.1:55176/api/admin/semantic-execution/status | jq .data
```

- 仅所有者可调用（`required` 模式下非 Owner 返回 `403 OWNER_REQUIRED`；`open` 模式按实例所有者放行）。
- 响应只读：不会修改门禁文件、release 记录或配置。
- 关注字段：
  - `staleSources[].reasonCode`：固定优先级 7 类原因码（下表）。
  - `staleSources[].manifestViolationDetail`：`{table, key}` 或 `null`（不含路径）。
  - `staleSources[].releaseContext`：`releaseId`、`semanticExecutionStatus`、`reloadRequestId`、`windowStartedAt`、`windowFinishedAt`、`lastRetryAt`、`lastRetryError`。
  - `staleSources[].waitingDigest` / `waitingGeneration`：门禁武装时记录的等待语义定义摘要（`sha256:<hex>`，按接受度量定义的规范序列化计算）与等待世代（`gen-<releaseId>`）；旧门禁条目无此字段时为 `null`。
  - `staleSources[].runtimeDigest`：执行层已验证的 `ktx.yaml` 摘要，`verification.state !== "verified"` 时为 `null`。
  - `staleSources[].digestScope`：标明口径——`waitingDigest=semantic_definitions_sha256`，`runtimeDigest` / `expectedDigest=ktx_yaml_sha256`（**不覆盖 `semantic-layer/**`**）。
  - `staleSources[].reloadState`：`{activation, state, requestId, finishedAt}`。
  - `staleSources[].blockedCause`：`{reasonCode, message}`；`suggestedAction`：固定枚举。
- 门禁文件损坏/结构非法：`summary = {staleCount:null, degraded:true, reason:"stale_store_unreadable"}`，按失败关闭处理（见 §4）。

## 2. 按原因码恢复

> 全部写动作均需 Owner 会话；`recover` / `reload` 为 Owner-only，`retry-semantic-execution` 为既有管理员路由（非 Owner，不扩权）。

| `reasonCode` | `suggestedAction` | 恢复步骤 |
|---|---|---|
| `manifest_measure_unsupported` | `migrate_manifest_to_overlay` | ① 把 `_schema/<schema>.yaml` 中表级／顶层的 `measures`／`segments`／`grain` 迁移到独立覆盖文件 `semantic-layer/<connection>/<source>.yaml`；② 走正式发布，或在「语义资产 / 同步索引并生效」触发 `POST /api/semantic-assets/reindex`（内部执行 `reindexProject`：内容根→兄弟视图镜像 + `ktx admin reindex`，随后调用 `settleSemanticExecution` 读回）；③ 轮询 `status` 直到 `staleCount=0`。仅改 Manifest 不迁移到独立文件时，结算必然失败并保持门禁。 |
| `reload_unverified` / `ktx_config_digest_lag` | `run_reload` | ① Owner 调用 `POST /api/admin/mcp-runtime/reload`；② 仅当响应 `reloadStatus=succeeded && configVerification=verified && actualDigest=requestedDigest` 时才触发 `semanticExecutionLinkage` 异步重核；③ **裸 reload 只重启 KTX daemon，不 reindex、不做兄弟视图镜像**：若重核后仍卡在 `retry_failed`（读回不一致/取不到定义），按下一行第 ② 步走正式发布／手动 reindex。 |
| `retry_failed` | `retry_semantic_execution` | ① 单 release 重试 `POST /api/semantic-assets/releases/:id/retry-semantic-execution`（仅 `semanticExecutionStatus=failed` 可重试；60 秒冷却返回 `429 SEMANTIC_RETRY_COOLING_DOWN`；非 failed 返回 `409 SEMANTIC_RETRY_NOT_FAILED`）或 Owner `POST /api/admin/semantic-execution/recover {"mode":"reverify","sources":["<connection>/<source>"]}`；② 若 `lastRetryError` 为「内部读回未取得度量定义」/「读回度量定义与发布接受内容不一致」且多次重试仍失败，说明执行层语义快照／兄弟视图未重建 → 走正式发布或手动 reindex（同上，现有 `POST /api/semantic-assets/reindex` 已覆盖，无需额外 rebuild 端点），再 `reverify`。 |
| `stale_clear_failed` | `retry_semantic_execution` | release 已 `confirmed` 但门禁仍存在：再执行一次 `recover {mode:"reverify",sources:[...]}`；仍不清除时方可由 Owner 使用显式兜底 `force_clear`（必须逐源点名 `sources[]`、`reason` ≥10 字、Manifest 违规需 `acknowledgeRisk:true`，全程写审计）。 |
| `unknown` | `inspect_integrity_error` | 检查门禁条目 `releaseId` 对应的 release 是否存在且字段完整；ghost release 无法 `reverify`（返回 `release_missing`），核实后只能由 Owner 逐源 `force_clear` 并记录原因。 |
| `stale_store_unreadable`（`summary.reason`） | — | 门禁文件 JSON/结构损坏：先备份并用 `ls -l`/`cat` 人工核对，禁止直接删除；修复为合法结构后重读 `status`，或在确认风险后由 Owner `force_clear` 指定源并审计。 |

### 关键请求示例

```bash
# Owner：重载执行层（只重启 daemon）
curl -s -X POST -H "Cookie: <owner-session>" -H "content-type: application/json" \
  -d '{}' http://127.0.0.1:55176/api/admin/mcp-runtime/reload | jq .data

# Owner：按源重核（failed release）
curl -s -X POST -H "Cookie: <owner-session>" -H "content-type: application/json" \
  -d '{"mode":"reverify","sources":["<conn>/<source>"]}' \
  http://127.0.0.1:55176/api/admin/semantic-execution/recover | jq .data

# Owner：显式兜底（逐源点名 + 审计）
curl -s -X POST -H "Cookie: <owner-session>" -H "content-type: application/json" \
  -d '{"mode":"force_clear","sources":["<conn>/<source>"],"reason":"<至少10字的核实说明>","acknowledgeRisk":true}' \
  http://127.0.0.1:55176/api/admin/semantic-execution/recover | jq .data

# 管理员：单 release 重试（仅 failed；非 failed 409，冷却 429）
curl -s -X POST -H "Cookie: <admin-session>" -H "content-type: application/json" \
  -d '{}' http://127.0.0.1:55176/api/semantic-assets/releases/<releaseId>/retry-semantic-execution | jq .
```

### 手动 reindex 与 digest 口径

- `POST /api/semantic-assets/reindex` 调用 `reindexProject`：先做内容根→兄弟视图镜像（`prepareSemanticLayerForKtx`），再 `ktx admin reindex`，成功后对度量/描述有变的源执行 `settleSemanticExecution`（含重载窗与内部 `sl_read_source` 读回）。
- 该路径**不修改 `ktx.yaml` 字节**：`expectedDigest` / `runtimeDigest` 不变属正常态，不是失败证据；解闸证据是 `status` 的 `staleCount` 变为 0 且 release `semanticExecutionStatus=confirmed`。

## 3. 恢复后受控冒烟（P0-2 `sn`）

仅在目标源 `staleCount=0` 且 `semanticExecutionStatus=confirmed` 后，在经授权环境（或隔离等价夹具，不冒充客户现场）对 `dwd_cost_gpu_server_price_info_dtl` 执行一次授权 `lucy_query`：

- `fields` 包含 `sn` 与采购单价字段，过滤 `dt=2026-12-09`，`limit=1`；
- 预期：不再出现 `Column 'dwd_cost_gpu_server_price_info_dtl.sn' is hidden and cannot be queried`，字段可返回；
- 客户现场不可达时如实记 `BLOCKED`，隔离夹具结果单列。

## 4. 禁止项与审计边界

- 禁止手工删除 `.ktx-ui/semantic-execution-stale.json` 作为恢复主路径；禁止绕过 `semantic-manifest-guard.ts` 将 `measures`／`segments`／`grain` 写回 Schema Manifest；不修改 KTX 源码与 ACL。
- `force_clear` 仅 Owner 可调用，必须逐源点名、提供原因；Manifest 违规需 `acknowledgeRisk:true`；先写 `config_change_log` 意图再清除，写失败拒绝清除。
- `POST /api/admin/mcp-runtime/reload` 与 `POST /api/admin/semantic-execution/recover` 在 `required` 模式下为 Owner-only；`open` 模式按既有约定返回 `400 AUTH_NOT_CONFIGURED`。
- 诊断与恢复响应不包含本地路径、凭据或原始上游 SQL。
