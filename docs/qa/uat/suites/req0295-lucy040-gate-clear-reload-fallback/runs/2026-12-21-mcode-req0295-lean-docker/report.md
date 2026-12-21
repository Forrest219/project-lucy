# REQ-0295（LUCY-040 P-01 + P-03）隔离 Docker lean Day-0 UAT 跑次（2026-12-21）

| 元数据 | 内容 |
|---|---|
| 任务 | REQ-0295／`LUCY-040`（P-01 described-only 结算清门禁；P-03 `POST /api/admin/mcp-runtime/reload` `unsupported` 回退热重载） |
| 分支 / 提交 | 工作区 HEAD `dfc0c8c41559505a5959de71425580fa3f5de9ed`（`gitDirty=true`；REQ-0295 修复尚未提交进镜像基线） |
| 栈 | 本机 Docker `lean`：Compose 项目 `lucy-req0295-uat`，WebUI `http://127.0.0.1:55395`，MCP `http://127.0.0.1:57995/mcp` |
| 镜像 | `project-lucy:req0295-uat`，image id `sha256:c6870505aff277449634d0a8fa670813a0f3ec749bcebc0848aceb738f59e323`（`LUCY_GIT_SHA=dfc0c8c4…`、`LUCY_GIT_DIRTY=1`） |
| 内置 KTX | `0.16.0`（`/api/health` `ktxRuntime.ready=true`） |
| 夹具档 | `lean`（`deploy/compose/docker-compose.demo.yml` ＋隔离端口／镜像 override；复用 named volume `lucy-req0295-uat_lucy-demo-data`，未删卷） |
| 日期 | 2026-12-21（UTC 16:04–16:18；本机 2026-12-22 00:04–00:18） |
| 判定 | **PASS**（R0、U-01～U-05 必做实测全部通过；漏斗推进 `S4.1 → S5`；≠ 可上线；≠ 替代 Release Gate） |

## 1. 验证目标与边界

本跑次只验证 `REQ-0295` Track A 最小修复的两条承诺：

1. **P-01**：`semantic-execution-settle.ts` 在结算 `confirmed` 时清除 `[...changed, ...described]` 对应 stale 门禁；失败分支仍按 `changed`（`gateSources`）fail-closed 武装，不扩大失败锁面。
2. **P-03**：主重载返回 `reloadStatus="unsupported"` 时回退 `reloadKtxMcpExecutionRuntime`，补齐 `requestId`／`requestedDigest`，成功时持久化 `ktx-reload.state.json` 并触发 REQ-0149 D3 语义联动；`skipped` 保持 `unsupported`，`failed`／异常映射为 `failed`＋`unverified` 并落审计。

不覆盖：WebUI 页面可见面（无浏览器必做臂）、独立 `UAT-MIP` 性能取证、生产部署与 Release Gate。本跑次为 `mip local` 局部对照（见 §9）。

## 2. 环境指纹与 Step 1 单测复验

- 基线：`HEAD=dfc0c8c41559505a5959de71425580fa3f5de9ed`（`gitDirty=true`），`VERSION=0.43.0`，`/api/health` 返回 `lucyVersion=0.43.0`、`gitSha=dfc0c8c4…`、`gitDirty=true`、`bundledKtxVersion=0.16.0`、`ktxRuntime.ready=true`、`policyHealthy=true`；宿主 Node `v24.13.1`。
- 容器：`state=running`、`health=healthy`；端口映射 `5174/tcp → 55395`（WebUI）、`7879/tcp → 57995`（MCP）；挂载 named volume `lucy-req0295-uat_lucy-demo-data`（rw）。
- Step 1 单测与类型检查（镜像构建前复验，全绿）：
  - `cd webui && npx vitest run server/__tests__/semantic-execution-settle-spx05.test.ts`：**4/4 PASS**。
  - `cd webui && npx vitest run server/__tests__/mcp-runtime-reload.test.ts -t "REQ-0295"`：**4 passed / 28 skipped**。
  - `cd webui && npx tsc --noEmit`：**exit 0**。

## 3. 夹具源映射（S_A／S_B／S_C）

| 代号 | 源键 | 角色 | 说明 |
|---|---|---|---|
| S_A | `demo-mysql/superstore_returns` | described-only 目标与恢复源 | `ktx sl validate` 接受；U-01 起被故障缝武装，U-02 失败保锁，U-03 成功清锁并恢复纯 MCP |
| S_B | `demo-mysql/superstore_orders` | stale 对比源／U-04 待恢复源 | U-01 与 S_A 同批武装；U-02/U-03 不在 `described` 中，故须保持 stale；U-04 由兜底重载后 D3 联动恢复 |
| S_C | `demo-mysql/superstore_people` | 健康对照源 | 全程不在故障缝与任何发布变更内，用于证明未受影响源持续可问数 |

> **夹具选择原因（如实披露）**：U-01 为验证 P-01 `changedSources` 多源门禁，对 `superstore_orders.yaml` 追加了 measure 并将 overlay 固化为 standalone shadow（带 `table:`）；该 overlay 后续被 `ktx sl validate superstore_orders` 判为引用了未声明列（exit 1，见 §8 信息项）。因此 U-02／U-03 的 described-only 目标改用 ktx-valid 的 `S_A=demo-mysql/superstore_returns`，而把 `superstore_orders` 保留为 stale 对比与 U-04 恢复目标。该选择不影响 P-01 断言：U-02 证明 described-only 失败不误清、U-03 证明 described-only 成功只清 S_A 且不误清 S_B。

## 4. 基线对照（故障缝武装前）

通过真实管理 HTTP API 建立 overlay 并验证纯 MCP 合法基线（`allowManifestShadow:true`、`confirmOverwrite:true`、`acknowledgeQueryBindRisk:true`）：

| 项 | 结果 |
|---|---|
| `superstore_returns.yaml` validate／publish | HTTP 200／200；862 ms／928 ms；release `rel_20261221_160617_482_0bab6032`，`published/confirmed/confirmed`，`changedSources=[demo-mysql/superstore_returns]` |
| `superstore_people.yaml` validate／publish | HTTP 200／200；934 ms／967 ms；release `rel_20261221_160622_096_cdf3fd95`，`published/confirmed/confirmed`，`changedSources=[demo-mysql/superstore_people]` |
| 纯 MCP initialize | HTTP 200；16 ms |
| `superstore_orders.total_sales` | HTTP 200；441 ms；`isError=false`（4 行） |
| `superstore_returns.return_count` | HTTP 200；336 ms；`isError=false`（`return_count=60`） |
| `superstore_people.region_manager_count` | HTTP 200；365 ms；`isError=false` |
| reload 状态（`GET /api/admin/mcp-runtime/status`） | `activation=current`、`reload.state=succeeded`、`verification.state=verified` |

## 5. R0（环境与指纹取证）— PASS

- `GET /api/health`：HTTP 200；15 ms；`status=ok`、`lucyVersion=0.43.0`、`gitSha=dfc0c8c41559505a5959de71425580fa3f5de9ed`、`gitDirty=true`、`bundledKtxVersion=0.16.0`、`ktxRuntime.ready=true`。
- Owner 登录：HTTP 200；62 ms；获得会话 Cookie（仅用于本机管理 API 调用，未写入本文档）。
- 纯 MCP Token 签发：HTTP 200；32 ms；返回 `token`／`token_hint` 等字段；**明文仅写入本机 `/tmp/req0295-token.txt`（0600），未入仓、未输出**。
- 纯 MCP initialize：HTTP 200；53 ms；获得 session id；`lucy_query` 合法问数 `superstore_orders.total_sales` HTTP 200；1517 ms（冷启动）、`isError=false`。
- `GET /api/admin/mcp-runtime/status`：HTTP 200；2 ms；`config.projectRoot=/data/lucy`、`config.ktxYamlDigest=f7137b9162cbbe86b0b507719b56b12b5a1c795638ca59dbaf0a5a564805e664`、`connectionIds=[demo-mysql,lucy-ops]`。
- `GET /api/admin/semantic-execution/status`：HTTP 200；2 ms；`staleCount=0`、`degraded=false`。
- 容器文件：`/data/lucy/.ktx-ui/` 存在 `audit.sqlite`、`ktx-reload.capability`（PRESENT）、`ktx-supervisor.pid`、`ktx.pid` 等；`/data/lucy/semantic-layer/demo-mysql/` 含基线 overlay。

**判定：PASS**（D／A／M／S 夹具就绪）。

## 6. U-01（P-01：故障缝武装 stale ＋ 纯 MCP 拒绝）— PASS

- 写故障缝 `/data/lucy/.ktx-ui/semantic-settle-fault.json`：`{"version":1,"mode":"readback_mismatch","sources":["demo-mysql/superstore_orders","demo-mysql/superstore_returns"],"consume":false}`。
- Owner 登录：HTTP 200；49 ms。经 `POST /api/semantic-assets/validate`（200；1971 ms；`valid=true`；warnings 含 `TARGET_EXISTS`／`MANIFEST_SHADOW`／`QUERY_BIND_REF_UNKNOWN` 等）→ `POST /api/semantic-assets/publish`（200；1782 ms；`accepted=true`）。
- release `rel_20261221_160652_792_0a2ae742`：`status=published`、`activationStatus=confirmed`、`semanticExecutionStatus=failed`；`changedSources=[demo-mysql/superstore_orders, demo-mysql/superstore_returns]`、`describedTotal=0`、`reloadRequestId=ser-647d1289-848b-4ae0-976d-12cdcc2b8793`、`windowStartedAt=2026-12-21T16:06:55.541Z` → `windowFinishedAt=2026-12-21T16:06:56.977Z`、`detail="源 demo-mysql/superstore_orders 的读回度量定义与发布接受内容不一致"`。审计 id 11 落盘 `semantic_execution_settle / failed / committed`（`changedSourceCount=2`）。
- `GET /api/admin/semantic-execution/status`：HTTP 200；5 ms；`summary.staleCount=2`、`degraded=false`；两源均 `reasonCode=retry_failed`、`waitingGeneration=gen-rel_20261221_160652_792_0a2ae742`、`waitingDigest` 非空。故障缝仍 PRESENT。
- 纯 MCP（initialize 200／25 ms）：
  - 查询 `superstore_orders.total_sales`：HTTP 200；29 ms；`isError=true`；`reason="semantic_execution_stale"`。
  - 查询 `superstore_returns.return_count`：HTTP 200；30 ms；`isError=true`；`reason="semantic_execution_stale"`。
  - 查询未受影响源 `superstore_people.region_manager_count`：HTTP 200；441 ms；`isError=false`。

**判定：PASS**（stale 门禁武装、两源拒绝、健康源不受影响）。

## 7. U-02（P-01 负向保护：described-only 失败不误清）— PASS

- 编辑 `semantic-layer/demo-mysql/superstore_returns.yaml` **仅**新增根级复数 `descriptions:` 对象（不改 `measures`），使本轮 `changed=[]`、`described=[demo-mysql/superstore_returns]`。
- 故障缝改为 `sources=["demo-mysql/superstore_returns"]`、`mode=readback_mismatch`、`consume:false`（保留武装）。
- beforeStatus（200；12 ms）：`staleCount=2`（orders／returns 均指向 `rel_20261221_160652_792_0a2ae742`、`retry_failed`）。
- validate：HTTP 200；1519 ms；`valid=true`；无 errors。publish：HTTP 200；1302 ms；`accepted=true` → release `rel_20261221_161043_415_29406be8`：
  - `status=published`、`activationStatus=confirmed`、`semanticExecutionStatus=failed`；
  - `changedSources=[]`、`describedSources=[demo-mysql/superstore_returns]`、`describedTotal=1`；
  - `reloadRequestId=ser-23a6af6d-70cd-408f-bc09-09433c4e85be`、window `16:10:45.773Z → 16:10:47.322Z`；
  - `detail="源 demo-mysql/superstore_returns 的读回度量定义与发布接受内容不一致"`。
  - 审计 id 14 `semantic_execution_settle / failed / committed`（`changedSourceCount=0, describedSourceCount=1`）。
- afterStatus（200；5 ms）：`staleCount=2` 未降；两源仍指向**旧 release** `rel_20261221_160652_792_0a2ae742`、`reasonCode=retry_failed`、`waitingDigest` 非空；`.ktx-ui/semantic-execution-stale.json` 门禁文件内容未被清空。
- 纯 MCP（initialize 200／18 ms）：returns 拒绝 26 ms（`isError=true`、`reason=semantic_execution_stale`）；orders 拒绝 23 ms；people 正常成功 771 ms。故障缝仍 PRESENT。

**判定：PASS**（described-only 失败保持 fail-closed，不误清旧门禁）。

## 8. U-03（P-01 主路径恢复：described-only confirmed 清门禁且多源隔离）— PASS

- 移除故障缝文件（ABSENT）；再次修改 `superstore_returns.yaml` 根级 `descriptions` 文案（仍为 described-only，不改 measures）。
- beforeStatus（200；33 ms）：`staleCount=2`。validate：200；1550 ms。publish：200；1559 ms → release `rel_20261221_161102_135_383c99dc`：
  - `status=published`、`activationStatus=confirmed`、`semanticExecutionStatus=confirmed`；
  - `changedSources=[]`、`describedSources=[demo-mysql/superstore_returns]`、`describedTotal=1`；
  - `reloadRequestId=ser-75fdaf67-5856-44e7-9596-ecbe0d1dfed3`、window `16:11:04.898Z → 16:11:06.363Z`、`detail="执行层已加载 3 个连接"`。
  - 审计 id 17 `semantic_execution_settle / confirmed / committed`（`changedSourceCount=0, describedSourceCount=1`）。
- afterStatus（200；3 ms）：**`staleCount=1`**；唯一残留 `demo-mysql/superstore_orders` 仍指向旧 release `rel_20261221_160652_792_0a2ae742`、`reasonCode=retry_failed`；S_A 已被清除；门禁文件仅剩 orders。
- `GET /api/admin/mcp-runtime/status`（200；3 ms）：`activation=current`、`reload.state=succeeded`、`requestId=d5ca9bc2-940f-4646-83c5-3ca60139c145`、`verification.state=verified`（digest `f7137b91…`）。
- 纯 MCP（initialize 200／19 ms）：
  - S_A `superstore_returns.return_count`：**恢复成功** HTTP 200；416 ms；`isError=false`。
  - S_B `superstore_orders.total_sales`：仍拒绝 HTTP 200；30 ms；`isError=true`、`reason=semantic_execution_stale`。
  - S_C `superstore_people.region_manager_count`：成功 HTTP 200；425 ms；`isError=false`。

**判定：PASS**（described-only confirmed 只清本轮 described 源，不误清未包含的 stale 源；纯 MCP 恢复）。

## 9. U-04（P-03 无 supervisor 通道回退重载＋状态持久化＋D3 联动）— PASS

### 9.1 夹具构造（隔离栈内，如实披露）

- 首次尝试（另存 `/tmp/req0295-evidence/u04-attempt1-supervised-foreground.json`）直接移除 capability 后调用 reload：supervisor 托管的 `--foreground` daemon 无法被 `ktx mcp stop` 替换，回退重载返回 `failed`（`detail` 含 `Port 7878 is already in use. Choose another port with --port <n>.`；HTTP 200；590 ms；`durationMs=584`；`requestId=cli-085a0360-54b8-4941-bd9c-6fdc59f9e90e`、`requestedDigest=f7137b91…`、`actualDigest=null`、`semanticExecutionLinkage=null`）。随后 `GET /api/admin/mcp-runtime/status`（3 ms）持久化为 `activation=reload_required`／`reload.state=failed`／`verification.state=unverified`，`.ktx-ui/ktx-reload.state.json` 同值；审计 id 18 `execution_runtime_reload / operation=failed / write_status=failed`（`targetId=cli-085a0360-…`，`errorReason` 同 detail）。该首次尝试真实作为「`failed` 持久化＋审计不丢失」的补充证据保留。
- 正式 U-04 夹具（`fixtureMode="no-supervisor-channel: supervisor SIGSTOP + capability removed + CLI managed daemon (ktx mcp start without --foreground)"`）：冻结 supervisor（pid 510）、终止其 `ktx --foreground` 子进程（pid 24782）并确认 7878 端口关闭；删除 `.ktx-ui/ktx-reload.capability`（ABSENT）；以容器内 CLI 托管模式启动 daemon（`ktx --project-dir /data/lucy mcp start --host 127.0.0.1 --port 7878 --token <取自进程环境，未输出>`），写入 `/data/lucy/.ktx/mcp.json`（pid 38715，`tokenAuth=true`），并验证 `ktx mcp stop`／start 循环可用（stop 后端口关闭，restart 匹配 `ktx MCP daemon started: http://127.0.0.1:7878/mcp`）。
- 夹具后纯 MCP 预检：initialize 200／49 ms；returns 合法问数 200／420 ms；`isError=false`。
- 夹具前 `GET /api/admin/semantic-execution/status`（200；25 ms）：`staleCount=1`，仅 `demo-mysql/superstore_orders`，`releaseId=rel_20261221_160652_792_0a2ae742`、`reasonCode=reload_unverified`；该 release `semanticExecutionStatus=failed`、`lastAttemptAt=16:06:55.541Z`、`reloadRequestId=ser-647d1289-…`。

### 9.2 重载调用与断言

- Owner 登录（200；48 ms）后调用 `POST /api/admin/mcp-runtime/reload`：HTTP 200；**1072 ms**；`ok=true`；`reloadStatus="succeeded"`；`configVerification="verified"`；`mcpReachable="reachable"`；`requestId="cli-606a1330-7e1c-47d6-a6ba-af906afc7e36"`；`requestedDigest="f7137b9162cbbe86b0b507719b56b12b5a1c795638ca59dbaf0a5a564805e664"` 且 `actualDigest` 与之相等；`startedAt=2026-12-21T16:16:06.500Z`、`finishedAt=16:16:07.563Z`、`durationMs=1063`；`detail` 含 `ktx MCP daemon started: http://127.0.0.1:7878/mcp`；`semanticExecutionLinkage={"triggered":true,"releaseIds":["rel_20261221_160652_792_0a2ae742"],"acceptedAt":"2026-12-21T16:16:07.565Z"}`。
- 紧随 `GET /api/admin/mcp-runtime/status`（HTTP 200；17 ms）：`execution.activation="current"`、`execution.reload.state="succeeded"`（`requestId` 同 `cli-606a1330-…`、digest 同 `f7137b91…`）、`execution.verification.state="verified"`（`checkedAt=16:16:07.563Z`）。磁盘 `.ktx-ui/ktx-reload.state.json` 持久化一致（`activation=current`、`reload.state=succeeded`、`verification.state=verified`、`activationDigest=verifiedDigest=f7137b91…`）。
- 进程观察：重载后 `/data/lucy/.ktx/mcp.json` 指向新 daemon（pid 39004，`startedAt=16:16:07.078Z`）；capability 保持 ABSENT。
- 审计（容器内只读查询 `config_change_log`）：
  - id 19：`execution_runtime_reload`；`operation=succeeded`；`write_status=committed`；`target_id=cli-606a1330-7e1c-47d6-a6ba-af906afc7e36`；`new_summary={outcome:succeeded, reloadStatus:succeeded, configVerification:verified, requestedDigest=actualDigest=f7137b91…}`；`error_reason=null`；`ts=2026-12-21T16:16:07.564Z`。
  - id 20：`semantic_execution_settlement`；`operation=semantic_execution_retry`；`write_status=committed`；`target_id=rel_20261221_160652_792_0a2ae742`；`new_summary={trigger:retry, semanticExecutionStatus:confirmed, reloadRequestId:ser-5c113523-2511-4ab6-9f29-08ccebe1cc8d, windowStartedAt:2026-12-21T16:16:07.566Z, windowFinishedAt:2026-12-21T16:16:08.799Z, changedSourceCount:2, describedSourceCount:0}`；`ts=16:16:08.800Z`；`error_reason=null`。
- D3 联动结算：release `rel_20261221_160652_792_0a2ae742` 由 `failed` → `semanticExecutionStatus=confirmed`（`reloadRequestId=ser-5c113523-…`）；`GET /api/admin/semantic-execution/status`（200；2 ms）`staleCount=0`、`staleSources=[]`；门禁文件为 `{"version":1,"sources":{}}`。
- 联动在途窗口探针（已记录）：重载后立即 MCP initialize 收到 `503` `EXECUTION_RUNTIME_RELOADING`（`requestId=ser-5c113523-…`），属于 D3 结算持窗期的预期行为，非失败。
- 联动完成后纯 MCP（initialize 200／12 ms）：returns 200／414 ms（`isError=false`）；people 200／290 ms（`isError=false`）；orders 200／455 ms（`isError=true`，通用 trace 错误，见 §10 信息项，非 U-04 必做断言）。
- 夹具恢复：停止托管 daemon（`ktx MCP daemon stopped.`），`SIGCONT` 恢复 supervisor（pid 510），supervisor 重建 capability（`protocol=lucy-ktx-reload/1`、`supervisorPid=510`、`state=idle`、`heartbeatAt=16:16:09.000Z`），MCP initialize 14 ms 恢复可用。
- `u04.json.requiredChecks` 全部 `true`（16 项：HTTP 200／succeeded／verified／reachable／`cli-*`／digest 相等／linkage triggered／status current+succeeded+verified／审计 id 19+20／联动 confirmed／stale 清零／MCP returns+people 正常）。

**判定：PASS**。

## 10. U-05（P-03 负向对照：`LUCY_KTX_MCP_RELOAD=0`）— PASS

- 使用隔离 override（`/tmp/compose-req0295-u05-override.yml`：`services.lucy.environment.LUCY_KTX_MCP_RELOAD: "0"`）在原项目重建 `lucy` 容器（`up -d --no-build lucy`，保留 named volume），等待 healthy；容器内 WebUI 进程环境确认 `LUCY_KTX_MCP_RELOAD=0`（pid 2588／2595／291）。
- 重建后 `GET /api/admin/mcp-runtime/status`（200；3 ms）：`activation=current`、`reload.state=succeeded`（沿用 `cli-606a1330-…`）、`verification.state=verified`（`f7137b91…`）。
- capability 移除前存在（`protocol=lucy-ktx-reload/1`、`supervisorPid=231`、`state=idle`、`heartbeatAt=16:17:56.000Z`）；紧邻 reload 前删除为 ABSENT；纯 MCP 预检 initialize 59 ms、returns 200／1551 ms（`isError=false`）。
- Owner 登录（200；63 ms）后 `POST /api/admin/mcp-runtime/reload`：HTTP 200；**4 ms**；`ok=true`；`requestId="cli-cf644393-aef1-44ed-aee5-0280270eed60"`；`reloadStatus="unsupported"`；`configVerification="unverified"`；`mcpReachable=null`；`requestedDigest="f7137b91…"`；`actualDigest=null`；`startedAt=16:18:02.891Z`、`finishedAt=16:18:02.892Z`、`durationMs=1`；`detail="LUCY_KTX_MCP_RELOAD=0"`；无 `semanticExecutionLinkage`（`null`）。
- `GET /api/admin/mcp-runtime/status`（200；6 ms）：状态未被误改，仍 `activation=current`／`reload.state=succeeded`／`verification.state=verified`。
- 审计 id 21：`execution_runtime_reload`；`operation=unsupported`；`write_status=committed`；`target_id=cli-cf644393-aef1-44ed-aee5-0280270eed60`；`new_summary={outcome:unsupported, reloadStatus:unsupported, configVerification:unverified, requestedDigest:f7137b91…, detail:"LUCY_KTX_MCP_RELOAD=0"}`；`error_reason=null`。
- 纯 MCP（initialize 17 ms）：returns 200／314 ms（`isError=false`），回退禁用不影响既有查询可用性；约 6 s 后 supervisor 心跳重建 capability（`heartbeatAt=16:18:06.000Z`）。
- `u05.json.finalChecks` 全部 `true`（11 项）；`verdict="PASS"`。
- `failed` 分支证据边界：本跑次未单独构造 U-05 `failed` 复跑；`failed` 持久化与审计由 §9.1 首次尝试（审计 id 18）与单测 `mcp-runtime-reload.test.ts -t "REQ-0295"` 覆盖。

**判定：PASS**。

## 11. 信息项（非必做断言，如实保留）

- `superstore_orders` 在 U-01 夹具中被改为 standalone shadow overlay（含 `table:` 与新增 measure），后续 `ktx sl validate superstore_orders` 报 grain／segment／measure 引用未声明列（exit 1）。因此 U-04 门禁清除完成后查询 orders 返回通用 trace 错误（`isError=true`、`trace_…`，非 `semantic_execution_stale`）。该信息项已从 `u04.json.requiredChecks` 分离到 `informational`，不影响 U-01～U-05 任何必做断言；U-03 已证明 S_B 的 stale 隔离，U-04 已证明其门禁经 D3 联动清零。生产侧该夹具不会存在，属 UAT 夹具遗留。

## 12. MCP 计时（`mip local` 局部对照）

本项属普通 MCP／局部正确性修复，不触发独立 `UAT-MIP`；以下为同身份（本机签发的纯 MCP Token）、同隔离栈实测的局部耗时对照（单位 `ms`，单次调用样本，用于局部功能对照而非性能验收）：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 | 说明 |
|---|---|---|---|---|
| MCP 计时 | `demo-mysql.superstore_orders.total_sales`（合法基线 vs U-01 stale 拒绝） | 441 ms | 29 ms | 对照＝基线合法问数（`isError=false`，4 行）；候选＝U-01 门禁拒绝（HTTP 200、`isError=true`、`reason=semantic_execution_stale`） |
| MCP 计时 | `demo-mysql.superstore_returns.return_count`（合法基线 vs U-01 stale 拒绝） | 336 ms | 30 ms | 对照＝基线合法问数；候选＝U-01 stale 拒绝（`isError=true`） |
| MCP 计时 | `demo-mysql.superstore_returns.return_count`（合法基线 vs U-03 恢复） | 336 ms | 416 ms | 对照＝基线合法问数；候选＝U-03 described-only confirmed 清门禁后恢复（`isError=false`） |
| MCP 计时 | `demo-mysql.superstore_people.region_manager_count`（合法基线 vs U-04 重载后） | 365 ms | 290 ms | 对照＝基线合法问数；候选＝U-04 回退重载后合法问数（`isError=false`）；U-02 未受影响对照实测 771 ms |
| MCP 计时 | `demo-mysql.superstore_returns.return_count`（合法基线 vs U-05 回退禁用后） | 336 ms | 314 ms | 对照＝基线合法问数；候选＝U-05 `unsupported` 后仍可问数（`isError=false`） |

> 样本性质：每场景 1 次真实 HTTP／MCP 往返（含网络与 KTX 执行）；对照为同一隔离栈故障武装前基线；错误调用（29–30 ms）走门禁快速拒绝路径，不返回数据。未主张任何 p95／吞吐性能判定。

## 13. 判定汇总

| 用例 | 结果 | 关键实测 | 真实耗时 |
|---|---|---|---|
| R0 | PASS | 镜像指纹、healthy、Owner 会话、纯 MCP 合法问数、三源就绪 | health 15 ms；login 62 ms；token 32 ms；initialize 53 ms；query 1517 ms |
| U-01 | PASS | `failed`＋`changedSources=2`；`staleCount=2`；MCP orders／returns 拒绝；people 正常 | validate 1971 ms；publish 1782 ms；MCP 29 ms／30 ms／441 ms |
| U-02 | PASS | described-only 失败：`staleCount` 保持 2、旧 release 未清、fail-closed；MCP 仍拒绝 | validate 1519 ms；publish 1302 ms；MCP 26 ms／23 ms／771 ms |
| U-03 | PASS | described-only confirmed：`staleCount=1` 只清 S_A；S_B 保持 stale；MCP 恢复 S_A | validate 1550 ms；publish 1559 ms；MCP 416 ms／30 ms／425 ms |
| U-04 | PASS | `succeeded/verified/reachable`、digest 相等、`cli-*`、status `current/succeeded/verified`、审计 id 19／20、D3 联动 `confirmed`、`staleCount=0` | reload 1072 ms（`durationMs=1063`）；status 17 ms；MCP init 12 ms；returns 414 ms／people 290 ms |
| U-05 | PASS | `unsupported`＋`detail=LUCY_KTX_MCP_RELOAD=0`＋`cli-*`＋审计 id 21；状态未误改；MCP 仍可用 | reload 4 ms（`durationMs=1`）；status 6 ms；MCP init 17 ms；returns 314 ms |
| **总判定** | **PASS** | **6/6 必做全绿；无 FAIL／BLOCKED** | — |

## 14. 保留边界与 Findings

- **F-01 镜像 `gitDirty=true`**：镜像基于含未提交 REQ-0295 改动的工作区构建（`LUCY_GIT_DIRTY=1`、`LUCY_GIT_SHA=dfc0c8c4…`）。发布候选须在提交后重建干净镜像复核；本跑次不主张干净镜像已验。
- **F-02 U-04 使用隔离夹具模拟“无 supervisor 通道”**：并非真实生产无 supervisor 部署；通过冻结 supervisor、移除 capability 与 CLI 托管 daemon 构造。首次受 supervisor 托管 `--foreground` 的尝试产生 `failed` 并对齐“失败持久化＋审计不丢失”补充证据。
- **F-03 `superstore_orders` 夹具遗留**：U-01 改写导致该 overlay 后续 `ktx sl validate` 不通过，U-04 恢复后 orders 查询返回通用 trace 错误（信息项，非必做断言）；生产不涉及该夹具。
- **F-04 U-05 `failed` 分支未独立实跑**：由 U-04 首次尝试与单测覆盖，不虚称已完成独立 `failed` 跑次。
- **F-05 无 WebUI 必做臂、无 `UAT-MIP`**：本套件仅 `api`＋`mcp` 面，`mip local`；不主张问数性能通过或生产已上线，不替代 Release Gate。
- 凭据脱敏：本文档不含明文 Token、密码、Cookie、Secret；`requestId`、digest、审计 actor（`req0295-owner`）为可公开标识。

## 15. 清理与复现

- 收口清理：`docker compose -p lucy-req0295-uat -f deploy/compose/docker-compose.demo.yml -f /tmp/compose-req0295-override.yml -f /tmp/compose-req0295-u05-override.yml down`（保留 named volume `lucy-req0295-uat_lucy-demo-data`，不删卷）。
- 启动与重建：`LUCY_DEMO_WEBUI_HOST_PORT=55395 LUCY_DEMO_PROXY_HOST_PORT=57995 docker compose -p lucy-req0295-uat -f deploy/compose/docker-compose.demo.yml -f /tmp/compose-req0295-override.yml up -d --no-build lucy`（U-05 追加 `/tmp/compose-req0295-u05-override.yml` 并 `up -d --no-build lucy`）。
- 关键入口：`POST /api/semantic-assets/validate`、`POST /api/semantic-assets/publish`、`GET /api/semantic-assets/releases/:id/status`、`GET /api/admin/semantic-execution/status`、`POST /api/admin/mcp-runtime/reload`、`GET /api/admin/mcp-runtime/status`、纯 MCP `POST /mcp`（`initialize`＋`lucy_query`）。

## 16. 证据落盘（本机临时目录，未入仓）

- `/tmp/req0295-evidence/r0.json`、`step-baseline.json`、`u01.json`、`u02.json`、`u03.json`、`u04.json`、`u04-attempt1-supervised-foreground.json`、`u05.json`（均含脱敏后的请求状态、耗时、ID 与断言布尔值）。
- 执行脚本：`/tmp/req0295-uat/`（`lib.mjs`、`baseline.mjs`、`u01.mjs`～`u05b.mjs` 等）；Token 明文与 Owner 密码仅存本机临时文件，未写入本仓库任何文档。
