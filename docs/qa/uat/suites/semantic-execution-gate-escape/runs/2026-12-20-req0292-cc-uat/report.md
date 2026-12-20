# REQ-0292 `semantic_execution_stale` 恢复 SOP 隔离 Docker 验证（2026-12-20）

| 元数据 | 内容 |
|---|---|
| 任务 | Wave 4 CC-1（REQ-0292 / LUCY-031） |
| 分支 / 提交 | `feat/req0292-stale-execution-recovery` @ `39658ceb`（镜像以 `LUCY_GIT_DIRTY=1` 如实标记） |
| 栈 | 本机 Docker `lean`：Compose 项目 `lucy-uat-req0292`，WebUI `http://127.0.0.1:55292`，MCP `http://127.0.0.1:57922/mcp` |
| 镜像 | `project-lucy:uat-req0292-cc1`，image id `sha256:ceac37d4a76667fc570015243222935d872f2b2d7fbc96d5ca996f00b86dc3db` |
| 内置 KTX | `0.16.0`（`/api/health` ready） |
| 夹具档 | `lean`（`deploy/compose/docker-compose.demo.yml`，复用 demo 模板与 named volume） |

## 验证目标

按 2026-12-20 裁定，先在隔离栈验证既有正式发布/手动 reindex SOP 能否重建语义快照并解除 `semantic_execution_stale`；仅在无法重建时再补最小 Owner-only `rebuild` 端点。

## 执行记录

1. **基线建立**：全新卷首次 `POST /api/semantic-assets/reindex` 返回 `idx_20261220_094941_083_3ea14a53`，`baselineState=ready`、`baselineGeneration=1`。
2. **构造语义变更 + 结算故障**：在 `/data/lucy/config/semantic-layer/demo-mysql/superstore_orders.yaml` 新增度量 `uat_req0292_probe`（`count(distinct row_id)`），并写入 `.ktx-ui/semantic-settle-fault.json`（`readback_mismatch`，仅隔离栈夹具）。
3. **手动 reindex 重放**：`POST /api/semantic-assets/reindex` 返回 `idx_20261220_095128_734_f7877383`：
   - `reindex.ok=true`、`exitCode=0`、`updated=1`（`sl/demo-mysql`）；
   - settle 因故障缝失败，门禁被武装：
     - `.ktx-ui/semantic-execution-stale.json` 记录 `releaseId`、`armedAt`，并新增记录 `waitingDigest=sha256:4e4a60d52a1baea8cd2912871c27ca959cdad5b7a630c6185ccda030d7ed249c`、`waitingGeneration=gen-idx_20261220_095128_734_f7877383`。
   - `GET /api/admin/semantic-execution/status` 返回新字段：
     - `reasonCode=retry_failed`、`suggestedAction=retry_semantic_execution`、`blockedCause.reasonCode=retry_failed`；
     - `manifestViolationDetail=null`、`waitingDigest`/`waitingGeneration` 如上；
     - `runtimeDigest`、`expectedDigest` 均为 `ktx.yaml` sha256 `f7137b9162cbbe86b0b507719b56b12b5a1c795638ca59dbaf0a5a564805e664`，`digestScope` 明确 `waitingDigest=semantic_definitions_sha256`、`runtimeDigest/expectedDigest=ktx_yaml_sha256`；
     - `releaseContext` 含 `reloadRequestId=ser-305d398f-...`、`windowStartedAt`、`windowFinishedAt`、`lastRetryAt`、`lastRetryError`；
     - `reloadState={activation:"current", state:"succeeded", requestId:"1cf2ddcd-4267-4574-a547-7d74a190ab83", finishedAt:"2026-12-20T09:51:30.000Z"}`。
4. **digest 口径确认**：手动 reindex 前后 `/data/lucy/.ktx-ui/ktx-reload.state.json` 的 `ktx.yaml` 摘要保持 `f7137b91…` 不变——`reindex` 不修改 `ktx.yaml` 字节，digest 相等不是语义装载证据；解闸证据来自内部 `sl_read_source` 读回。
5. **冷却与恢复**：
   - 冷却窗口内 `POST /api/semantic-assets/releases/idx_20261220_095128_734_f7877383/retry-semantic-execution` 返回 `429 SEMANTIC_RETRY_COOLING_DOWN`（`retry-after: 46`）；
   - 冷却后 `POST /api/admin/semantic-execution/recover {"mode":"reverify","sources":["demo-mysql/superstore_orders"]}` 返回 `outcome=cleared`（`detail: 执行层已加载 3 个连接`）；
   - 再次 `GET /api/admin/semantic-execution/status` 返回 `staleCount=0`、`staleSources=[]`。
6. **结论**：既有「正式发布 / 手动 reindex（`reindexProject`，内容根→兄弟视图镜像 + `ktx admin reindex`）+ `recover(reverify)`」SOP 可在不手工删除门禁文件的情况下重建语义快照并解闸；因此按裁定**不新增** Owner-only `rebuild` 端点。SOP 已落盘 `docs/runbooks/semantic-execution-stale-recovery.md`。

## P0-2 `sn` 冒烟

`dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）：**BLOCKED**。隔离 `lean` demo 栈仅配置 `demo-mysql` / `lucy-ops`，无 SQL Server 源与现场授权身份，客户现场不可达；未以单测或隔离 demo 夹具冒充现场 PASS。

## 自动化验证

- Node `v24.14.1` 定向 vitest：10 个测试文件 / 105 tests passed（含新增 `semantic-execution-routes-http.test.ts` 三条 HTTP 路由集成测试：`status` / `recover` / `retry-semantic-execution`）。
- `npm run typecheck`：exit 0。

## 清理

`docker compose ... -p lucy-uat-req0292 down` 已执行（保留 named volume），无遗留运行中容器；未修改客户环境或 KTX 源码。
