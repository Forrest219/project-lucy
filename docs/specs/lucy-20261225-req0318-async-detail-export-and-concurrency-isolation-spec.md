# REQ-0318 Spec：大明细异步导出、响应压缩与令牌级并发隔离

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 功能合同 Spec（重负载治理与并发隔离） |
| 稳定 ID | `REQ-0318` |
| 台账号 | 无 |
| 版本 | `v1.1` |
| 阶段 | S3 |
| 状态 | S3｜v1.1 开发授权已获得（2026-12-27 委托人明示授予 S3，允许与 `REQ-0319` 并行；按本版设计与配对 Plan 实施，以本地 Docker 收口为目标，≠ 可上线） |
| 优先级 | P1（目标版本 `v0.46.0`） |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联 Backlog | [REQ-0318](../backlog/entries/REQ-0318-async-detail-export-and-concurrency-isolation.md) |
| 关联 Plan | [REQ-0318 Plan](../plans/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-plan.md) |
| 关联 UAT | [`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../qa/uat/suites/req0318-async-detail-export/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../roadmap/lucy-20261225-field-gap-remediation-program.md) |
| 独立终审 | [REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 授权与并行裁定 | [REQ-0318 S3 开发授权与 REQ-0319 并行设计裁定记录](../reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md) |
| 更新日期 | 2026-12-27 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `v0.46.0` 版本中，建立与 `503` 重载治理完全解耦的重负载保护能力：提供大明细异步导出与流式下载通道（支持 TTL 自动清理与跨令牌 `403` 隔离）、面向非 SSE 响应的 `br`/`gzip` 协商压缩，以及令牌级交互/批量双泳道并发隔离（超限返回标准 `429` + `Retry-After`）。
- 本条出口：`SC-01`–`SC-06` 全部具备大明细异步导出状态机、流式压缩、双泳道隔离单测与压测、[`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../qa/uat/suites/req0318-async-detail-export/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`）`PASS` 证据，以及受影响热路径的 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 验证；不破坏既有小结果集同步返回行为。
- 不在本条出口：不修改 Watchdog 状态机与 `trace/evidence` 清理（由 [REQ-0316](lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) 承接）；不修改热重载 `503` 准入缓冲与 `ReloadCoordinator`（由 [REQ-0319](lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) 承接）；不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 限流槽位（由 `REQ-0317` `ed58e5f6` `UGCG-04` 验证）；不新增 WebUI 前端管理页面。
- 上线关系：本条收口不表示可上线

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（仅提供服务端异步导出 API/工具合同、HTTP 协商压缩中间件与后端令牌级并发隔离调度器）
- 不改变：WebUI 管理台页面路由、交互控件布局、既有小结果集同步响应格式与 MCP 基础协议路径

## 问题定义与解耦边界

| 编号 | 场景与性能痛点 | 设计边界与解耦说明 |
| --- | --- | --- |
| E-01 | 大明细结果（如 `> 2,000` 行或序列化载荷 `> 2 MiB`）在同步链路一次性构建 JSON 字符串，推高 RSS 尖峰并阻塞主线程 | 引入显式异步导出作业合同（`queued → running → ready / failed / expired`），流式分片写入临时文件（CSV/JSONL），与同步小结果查询共存且提供渐进兼容开关 |
| E-02 | 大体积 JSON / 导出下载响应未压缩，增加传输时延与网关超时风险 | 仅对非 SSE、非已压缩媒体且体积 `>= 1024B` 的响应按 `Accept-Encoding` 协商启用 `br` / `gzip` 流式压缩，严格跳过 `text/event-stream` 与探活端点 |
| E-03 | 批量导出或重查询在共享执行池中耗尽并发槽位，导致同令牌或相邻租户交互式问答饥饿 | 建立令牌级（Token-level）`interactive` 与 `batch` 双泳道信号量 + 全局总量上限，明确归类超限为 `429 Too Many Requests`（带 `Retry-After`），与 `REQ-0319` 的 `503` 重载语义及 `REQ-0317` 验证的 `/api/admin/audit` `503 AUDIT_QUERY_BUSY` 严格解耦 |

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不留空、不写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 批量导出或重明细拉取会拖慢交互式问答，大 JSON 传输慢且易超时；但历史客户端默认期望同步返回完整结果 | **P1·交互式问数 ↑**（双泳道预留 `>= 70%` 槽位防饥饿，大响应压缩降传输体积 `>= 65%`）；**P1·未适配异步导出的历史大明细客户端 ↓**（若自动切换 `202` 异步句柄，旧客户端可能无法解析） | `P1·交互式问数 ↑／P1·历史大明细客户端 ↓` | `SC-01`、`SC-02`、`SC-03`；`UAT-0318-01/02/03` | ① 小结果集（`<= 2000` 行且 `<= 2 MiB`）100% 保持原同步返回零变化；② 默认仅在调用方显式传 `mode: "async_export"` 或管理员显式开启自动降级开关时切换异步句柄（并提供可配置同步兼容阈值），避免静默打断存量 MCP 客户端主路径；③ 异步句柄附带清晰轮询与下载指引；对应 `SC-01`、`UAT-0318-01` |
| P2 治理方 | 治理控制台与权限/语义模型零改动；导出下载无额外配置负担 | 治理页面与权限模型零改动；导出文件自动按令牌/租户隔离（跨令牌 `403`），不引入额外授权心智模型 | `＝` | 未触碰 `webui/src/` 治理页面与 `access.yaml` 授权模型；`SC-01` 复用既有令牌身份 | — |
| P3 运维方 | **P3·运行观察面**：无法区分重载 `503` 与并发超限；大明细引发 RSS 尖峰与慢客户端连接滞留；**P3·交付运维面**：无临时导出目录清理压力 | **P3·运行观察面 ↑**：`429` 与 `503` 语义彻底分离，暴露泳道 `in_flight`/`queued`/`rejected_429_total` 指标，堆内存增量 `< 80MB`；**P3·交付运维面 ＝**：临时目录受 `512 MiB` 硬配额与 `30m` TTL + 启动期孤儿清理自动兜底，不增加人工运维步骤 | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-01`、`SC-03`、`SC-04`、`SC-05`；`UAT-0318-01/03/04` | — |
| P4 管理层 | 概览与业务指标口径未触碰 | 概览与报表页面零改动；交互式问数尾延迟更稳 | `＝` | 未触碰 `webui/src/` 概览/报表与业务指标定义 | — |

## 功能合同与设计要求

### 1. 大明细异步导出通道（E-01）

1. **触发与渐进兼容阈值**：
   - 当调用方显式指定 `mode: "async_export"`，或在开启自动异步阈值开关后明细查询超过同步阈值（默认 `syncMaxRows = 2000` 或 `syncMaxBytes = 2 MiB`，可配置）时，系统创建异步导出任务并返回 `202 Accepted`（或 MCP 工具结构化句柄），包含 `exportId`、`status: "queued"`、`pollAfterMs` 与 `expiresAt`。
   - 小于阈值的结果及未开启自动降级时的默认路径保持原有同步返回，确保既有 P1 纯 MCP 客户端主路径零破坏。
2. **流式写出与资源上限**：
   - 导出执行器以分块游标/分页方式从数据源拉取记录，逐块写入受控临时目录（格式支持 `csv` 与 `jsonl`，默认 `csv`），每块写出后 `await yieldToEventLoop()`（遵循 `REQ-0316` 主线程让出原则），严禁将全量结果常驻 Node 堆内存。
   - 实施硬性上限保护：单次导出最大行数（默认 `200,000`）、最大文件体积（默认 `100 MiB`）、单任务超时（默认 `180s`），超限即中止并清理未完成临时分片、标记 `failed`（附清晰截断/超限错误码）。
3. **鉴权与生命周期清理**：
   - 导出状态查询与文件下载严格绑定创建者令牌/租户身份（跨令牌访问一律返回 `403`）。
   - 导出文件默认 TTL 为 `30` 分钟，到期由后台周期清理器（分批让出）自动删除物理文件并将状态收敛为 `expired`；服务启动期自动清理孤儿临时文件；单 Pod 临时目录总容量受磁盘配额（默认 `512 MiB`）封顶。

### 2. HTTP 响应协商压缩（E-02）

1. **协商与排除规则**：
   - 依据请求头 `Accept-Encoding` 优先协商 `br`（低 CPU 档位，quality `4`，支持环境变量降级为仅 `gzip`），其次 `gzip`（level `6`），不支持则透传原文；响应头必带 `Vary: Accept-Encoding`。
   - **严格排除**：`Content-Type: text/event-stream`（SSE）、已压缩二进制/归档格式、响应体 `< 1024` 字节以及 `/api/livez`、`/api/readyz`、`/api/internal/liveness-progress` 探活端点。
2. **流式背压**：使用 Node `zlib` 流式管道（`createBrotliCompress` / `createGzip`）并透传背压与 `REQ-0316` 统一 `onResponseCleanup` 注册器，防止慢客户端引发内存积压或 `close` 监听器泄漏。

### 3. 令牌级交互/批量并发隔离（E-03）

1. **双泳道配额模型**：
   - 按请求意图自动划分泳道：
     - `interactive`：常规 MCP 工具调用、元数据查询、交互式问答、轻量状态轮询。
     - `batch`：大明细异步导出执行、批量重索引触发、重型明细扫描。
   - 每个令牌（`tokenId`）独立维护 `interactive` 并发上限（默认 `8`）与 `batch` 并发上限（默认 `2`），同时受全局 `interactive` 预留池（至少保留全局并发容量 `70%`）与全局 `batch` 上限池（至多占 `30%`）双重约束，确保 `batch` 永不挤占 `interactive` 预留槽位。
2. **超限响应合同（与 `503` 严格解耦）**：
   - 任一泳道达到并发上限且短等待（默认 `interactive` `500ms`、`batch` `0ms`）仍无槽位时，立即返回 `429 Too Many Requests`（**禁止**复用 `503`），携带：
     - `Retry-After: <seconds>`
     - JSON 响应体：`code: "CONCURRENCY_LIMIT_EXCEEDED"`、`lane: "interactive" | "batch"`、`retryable: true`、`retryAfterMs`。
3. **可观测指标**：按泳道暴露 `in_flight`、`queued`、`rejected_429_total` 与 `wait_duration_ms` 指标，便于定位单令牌热点。

## 核心流程（伪代码）

```text
# 1. 令牌级双泳道准入调度器
async function acquire_lane_slot(tokenId, lane):
  waitBudget = (lane == "interactive") ? 500 : 0
  if try_acquire(globalPool[lane], tokenPool[tokenId][lane]):
    return slot_handle
  if waitBudget > 0:
    slot = await wait_for_slot(tokenId, lane, timeoutMs = waitBudget)
    if slot:
      return slot
  throw HttpError(429, code="CONCURRENCY_LIMIT_EXCEEDED", lane=lane, retryAfterSec=2)

# 2. 大明细异步导出执行器
async function run_async_export_job(job):
  slot = await acquire_lane_slot(job.tokenId, lane="batch")
  try:
    writer = create_temp_stream(job.filePath, maxBytes=100_MiB, diskQuota=512_MiB)
    rowCount = 0
    for await chunk of query_rows_chunked(job.querySpec, chunkSize=500):
      rowCount += chunk.length
      if rowCount > job.maxRows:
        throw ExportLimitError("MAX_ROWS_EXCEEDED")
      await writer.write_chunk(chunk)
      await yieldToEventLoop()
    await writer.close()
    mark_job_ready(job.id, rowCount, expiresAt = now() + 30m)
  catch (err):
    cleanup_partial_file(job.filePath)
    mark_job_failed(job.id, err.code)
  finally:
    slot.release()
```

## 验收标准（SC-01–SC-06）

| 编号 | 验收场景 | 必过条件 | 对应 UAT / 自动化 |
| --- | --- | --- | --- |
| `SC-01` | 大明细异步导出全生命周期、跨令牌鉴权与兼容保护 | `100,000` 行明细经 `queued → running → ready` 完成，Node 堆内存增量 `< 80MB`；跨令牌下载返回 `403`，创建令牌流式下载行数精确 `100,000`；TTL 到期后物理文件删除且状态为 `expired`；小结果集同步返回行为零变化 | `UAT-0318-01` · 导出状态机单测 |
| `SC-02` | HTTP 响应协商压缩与 SSE/探活严格排除 | `50KB` JSON 按 `Accept-Encoding` 协商返回 `br` / `gzip` + `Vary: Accept-Encoding`（压缩率 `>= 65%`）；`< 1024B` 响应、`/api/livez`、`/api/readyz`、`/api/internal/liveness-progress` 与 `GET /mcp` SSE 严格不压缩；慢客户端断连无 `close` 监听器泄漏 | `UAT-0318-02` · 压缩中间件单测 |
| `SC-03` | 令牌级双泳道并发隔离与标准 `429` 响应 | `token-A`（`batch=2, interactive=8`）同时提交 5 路导出时超限 3 路立即返回 `429`（含 `Retry-After`、`CONCURRENCY_LIMIT_EXCEEDED`、`lane: "batch"`，绝不返回 `503`）；同期 30 路交互式查询 100% HTTP 200 且 P95 延迟增幅 `< 20%` | `UAT-0318-03` · `TokenLaneLimiter` 单测 |
| `SC-04` | 导出硬上限、磁盘配额与重启孤儿文件清理 | 超出 `maxRows`/`maxBytes`/`512 MiB` 配额时安全中止、删除未完成分片并标 `failed`，无 OOM 或磁盘打满；重启后自动清理残留临时文件 | `UAT-0318-04` · 配额与清理单测 |
| `SC-05` | 与 `REQ-0317` 门禁协同（防洗绿与连续性） | 新增 UAT 脚本零违规通过 `npm run lint:uat-anti-greenwash`；全部实栈压测接入 `process-continuity-gate` / `stability-sentinel --mode=gate` 验证无进程意外重启；不改动 `/api/admin/audit` `503 AUDIT_QUERY_BUSY` 合同 | `UAT-0318-R0` · `UAT-0318-01`–`04` |
| `SC-06` | 代理与压缩热路径无性能回退（`mip linked`） | 执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，常规交互式问询无回退 | `UAT-MIP` |

## 夹具与验证边界

- **最低充分档位**（引用 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，禁止无故抬档至 `target-10k`）：
  - **第一梯队 Day-0（隔离 Docker `lean` 栈，2C/2Gi 限额）**：自建 100,000 行明细测试表与 2 个独立令牌，快验 `UAT-0318-R0`、`UAT-0318-01`–`04`。
  - **第二梯队混部压测与 MIP（隔离 Docker `lean` / `scale` 2C/2Gi 栈）**：2 路 100k 行导出 + 30 路交互查询混部压测 + 受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，全程挂接 `REQ-0317` `stability-sentinel --mode=gate`。
- **MIP 分级**：`mip linked`（新增全站压缩中间件与令牌级并发调度热路径，须执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)）。

## 非功能性约束与兼容性

- **前置依赖**：依赖 [REQ-0316](lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) 的 `onResponseCleanup` 清理注册器与事件循环让出基础（已 S5 合入 main）；与 [REQ-0319](lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) 共享标准 `Retry-After` 响应工具但语义完全独立（`503` 仅表重载/排空，`429` 仅表并发配额超限）。
- **并行边界（2026-12-27 授权裁定）**：与 `REQ-0319` 并行实施；不修改 `REQ-0319` 模块（`reload-coordinator.ts`、`unavailable-retry-after.ts` 的 503 合同/常量、`mcp-session-resilience.ts`、`orphan-execution-reconcile.ts`、`mcp-process-work.ts` 的 `ReloadAdmissionQueue`）及 `mcp-proxy.ts` 的 503/会话分支，429 独立实现；判定顺序为重载准入/503 先于并发泳道/429；启动孤儿仅管导出临时文件/TTL，不读写 `semantic-batch-tasks`；`REQ-0318` 实栈 UAT 排在 `REQ-0319` 并入镜像后。详见[并行裁定记录](../reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md)。
- **磁盘与内存保护**：在 2C/2Gi 容器下并发执行 2 个 `100,000` 行 CSV 导出任务时，Node 堆内存增量 `< 80MB`，临时磁盘占用受 `512 MiB` 上限约束。

## 开放问题与取舍裁定

| 编号 | 问题 | 裁定结论 |
| --- | --- | --- |
| `OQ-01` | 大明细自动切 `202` 异步导出是否默认全局强制开启？ | 裁定：**渐进启用**。显式 `mode: "async_export"` 立即生效；自动阈值降级通过环境变量开关控制并附清晰文档，保护未适配异步句柄的历史 P1 纯 MCP 客户端。 |
| `OQ-02` | `br` 压缩在 2C CPU 节流环境下是否会放大尾延迟？ | 裁定：固定低 CPU 档位 `quality=4`，且支持环境变量动态降级为仅 `gzip`，压测由 `UAT-MIP` 兜底验证。 |

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md).
New terms: none (reuses existing terms `MCP`, `SSE`, `WebUI`, `Retry-After`, `TTL`).
