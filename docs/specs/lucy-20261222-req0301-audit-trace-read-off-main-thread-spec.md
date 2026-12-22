# 调用审计增强读（traceSchema=1）移出主线程 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v0.1-draft |
| 需求 ID | `REQ-0301` |
| 阶段 | `S1｜`（草案；未终审、未确权；**≠ 开发授权；≠ 可上线**） |
| 目标版本 | `v0.44.1`（挂车补丁候选） |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3（事件循环保护与只读 Worker 卸载） |
| 关联需求 | `REQ-0296`（`AAGC-04` 规模臂缺口）、`REQ-0220`（增强审计读合同） |
| 需求正文 | [REQ-0301 正文](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md) |
| 配对 Plan | [REQ-0301 Plan](../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md) |
| 关联错题本 | [2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 交互合同

- 路由：
  - `GET /api/admin/audit?traceSchema=1`（`handleTraceCallsList`）
  - `GET /api/admin/audit/turns?traceSchema=1`（`handleTraceTurnsList`）
  - `GET /api/admin/audit/facets?traceSchema=1`（`handleTraceFacets`）
- 基准页：`/admin/audit`
- 一件事：管理员在 `/admin/audit` 使用增强读路径（`traceSchema=1`）查看调用列表、问询列表与筛选项统计（facets）时，将 SQLite 全量读取、逐行计算与过滤分页全部移出 Node.js 主线程至受限并发与堆上限保护的只读 Worker，使主线程 `/api/livez` 在百万行审计规模并发访问下保持 P99 < 200ms，同时安全放宽既有 20,000 行硬上限。
- 状态：
  - 正常（200）：返回与现行 `REQ-0220` 合同完全一致的分页列表、`readToken`、水位信息与 facets；
  - 并发限流（503 `AUDIT_QUERY_BUSY`）：Worker 并发许可耗尽时快速拒绝并附带 `Retry-After`，不拖慢主线程；
  - 超时（503 `AUDIT_TRACE_READ_TIMEOUT`）：Worker 计算超时后立即终止线程并返回可重试错误，不泄漏内存或僵尸 Worker；
  - 超限（400 `AUDIT_TRACE_WINDOW_TOO_LARGE`）：单次查询窗口行数超过放宽后的 Worker 安全上限（默认 100,000 行，可配置）时拒绝并提示缩小时间窗或增加筛选。
- 决定信息：前端与调用方继续沿用既有 `readToken`、分页游标、时间窗提示与错误信封，无需改写正常态渲染合同。

## 闭口层级

- 层级：功能合同
- 本条承诺：
  1. 将 `handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets` 的 SQLite 只读查询、逐行状态投影、过滤与分页卸载至只读 `worker_threads` Worker（`audit-trace-read-worker.mjs`），主线程仅执行鉴权、`readToken` 校验与极轻量的内存水位快照捕获（`captureFreshInputs` / `verifyTokenContext`）；
  2. 为增强读 Worker 接入独立的 `withHeavyWorkPermit` 许可类（`"audit_trace_read"`）、Worker 堆内存上限（`resourceLimits.maxOldGenerationSizeMb`）与超时强杀（默认 8,000ms），避免单个重查询拖垮主进程 OOM；
  3. 同步推进安全 SQL 侧预过滤下推，并将默认 `LUCY_AUDIT_TRACE_MAX_ROWS` 从 `20,000` 放宽至 `100,000`（保留环境变量覆盖能力）；
  4. 100% 保持 `REQ-0220` 增强读合同（`readToken`、水位、`liveOperationIds`、`facets`、分页一致性）零回归。
- 本条出口：`SC-01`–`SC-07` 全部通过；100 万行审计夹具（2C/2Gi 容器）下 1–4 名管理员并发访问 `/admin/audit` 真实增强读路径（24h 视图）时，`/api/livez` P99 < 200ms 且无 OOM/进程重启。
- 不在本条出口：改动审计写入路径或 SQLite 持久化 Schema；重写 `legacy`（非 `traceSchema=1`）列表与汇总 Worker（已由 `REQ-0296` 收口）；取消所有行数上限放开无界百万行全量内存物化。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对 `v0.44.0` `15bfc3c3d`）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/admin/audit-inquiry-trace-read.ts:427-516` | 主线程强依赖项仅集中在 `captureFreshInputs()` 与 `verifyTokenContext()`：调用 `isTraceReadOwnerAdapterReady()`、`captureIngressLiveSnapshot()`、`readLiveOperationIdsAt(liveReadSeq)`、`store.maxEventSeq()` 与令牌解码/哈希校验，耗时均在亚毫秒级且产出完全可序列化。 |
| F-A2 | `webui/server/admin/audit-inquiry-trace-read.ts:1600-1645` | `traceWindowTooLarge()` 当前通过 `LUCY_AUDIT_TRACE_MAX_ROWS`（默认 `20,000`）在主线程拦截超限窗口；未超限时，`handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets` 仍在主线程同步执行 `better-sqlite3` 全量拉取与逐行计算。 |
| F-A3 | `webui/server/admin/audit-summary-worker-client.ts` & `audit-summary-worker.mjs` | 仓库已有 `REQ-0296` 验证通过的只读 SQLite Worker 模式（`execArgv: []`、`readonly: true`、`busy_timeout`、超时 `worker.terminate()`）及 `withHeavyWorkPermit` 并发许可机制。 |

### B. 规模臂实测证据（Grade B — `REQ-0296` `AAGC-04` 2026-12-22）

- 100 万审计行夹具（2C/2Gi 容器）：
  - `traceSchema=1` 24h 视图（约 1.0–1.4 万行）单请求阻塞主线程 300–400ms；1–4 名管理员持续访问时 `/api/livez` P99 达 220–318ms（超过 `SC-04` 的 200ms 线）。
  - 加 2 万行护栏前，3 天窗阻塞 1.1s、7 天窗阻塞 2.9s、30 天窗（约 20 万行）直接触发主进程 JS 堆 OOM 与重启预算耗尽。

---

## 2. 关键设计

### D1：主线程 / Worker 职责切分（零共享可变状态）

```text
主线程（亚毫秒级）:
  1. 鉴权 + traceSchemaMode 校验 + REQ-0296 时间窗护栏（默认 24h / 上限 31 天）
  2. captureFreshInputs() 或 verifyTokenContext()
     → 产出纯数据快照 { bootId, liveReadSeq, liveOperationIds: [...], asOfMs, asOfIso, maxLedgerSeq, tokenPayload? }
  3. withHeavyWorkPermit({ class: "audit_trace_read", identity, deadlineMs, signal })
  4. runAuditTraceReadInWorker(job, { timeoutMs, maxOldGenerationSizeMb })
  5. 若 fresh 请求且 Worker 成功返回 watermark，在主线程签发 readToken（HMAC 密钥留在主线程，绝不传入 Worker）

只读 Worker（audit-trace-read-worker.mjs）:
  1. 以 { readonly: true, fileMustExist: true } 打开 audit.db，设置 busy_timeout
  2. 执行 SQL 侧预过滤与行数护栏检查（默认上限 100,000）
  3. 复用纯计算逻辑完成 calls / turns / facets 投影、过滤与分页
  4. 关闭连接并 postMessage 返回结果；主线程收到结果或超时后立即 terminate
```

- **安全红线**：`readToken` 签名密钥（HMAC secret）与 `SecurityStore` 写句柄**严格留在主线程**，Worker 仅接收已校验的纯数据参数并以只读方式访问 `audit.db`。

### D2：SQL 侧预过滤下推与放宽安全上限

- 将可安全下推的等值/范围条件（`ts >= @since`、`ts <= @until`、`id <= @maxCallId`、`user_id`、`tool`、`session_id`、`turn_id`、`event_id`）统一在 Worker 的 SQLite 查询阶段过滤，减少跨行物化数量；
- 默认 `LUCY_AUDIT_TRACE_MAX_ROWS` 从 `20,000` 调整为 `100,000`（环境变量仍可覆写）；
- 单个 Worker 配置 `resourceLimits: { maxOldGenerationSizeMb: 256 }`（环境变量 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB` 可配）：即使极端窗口触发 Worker 堆上限，也仅该 Worker 退出并返回 `503 AUDIT_TRACE_READ_OVERLOADED`，**绝不导致主进程 OOM 重启**。

### D3：并发许可与超时隔离

- 在 `webui/server/runtime/heavy-work-capacity.ts` 扩展 `HeavyWorkClass` 新增 `"audit_trace_read"`，设置独立并发槽位（默认单实例最大并发 2，每用户最大 1，等待超时 3,000ms），与 `"audit_summary"` 互不挤占探针；
- 许可耗尽映射为 `503 AUDIT_QUERY_BUSY`（附 `Retry-After: 3`）；
- Worker 单次执行超时默认 8,000ms（`LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS` 可配），超时立即 `worker.terminate()` 并返回 `503 AUDIT_TRACE_READ_TIMEOUT`（附 `Retry-After: 3`）；客户端断连（`AbortSignal`）同步终止 Worker 释放资源。

### D4：单测与同步降级开关

- 提供纯内部测试注入/诊断钩子，便于单测验证 Worker 超时强杀、Worker 异常退出隔离、主线程事件循环延迟测量及 `readToken` 跨页一致性；生产默认开启 Worker 路径。

---

## 3. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 合同零回归 | 既有 `audit-inquiry-trace-contract.test.ts` 与 `audit-inquiry-trace-watermark.test.ts` 全量通过（calls/turns/facets、readToken 续页、水位失效 409、主题不匹配 403 行为完全一致）。 |
| SC-02 | 主线程解耦与探针保活 | 100 万审计行夹具（2C/2Gi 容器）下，1–4 名管理员持续并发访问 `/admin/audit` 增强读 24h 视图（calls + turns + facets），`/api/livez` 持续返回 `200 OK` 且 **P99 < 200ms**。 |
| SC-03 | 行数上限放宽 | 默认上限提升至 `100,000` 行，3 天/7 天中等密度窗口（如 50,000 行）可在 Worker 中正常返回 `200`；超过上限仍返回 `400 AUDIT_TRACE_WINDOW_TOO_LARGE`（带 `detail: { rows, maxRows }`）。 |
| SC-04 | 堆隔离防主进程 OOM | 强制压低 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB` 触发 Worker OOM 时，仅该请求返回 `503` 错误信封，主进程存活（PID 不变、`uptime` 连续、`/api/livez` 持续 200）。 |
| SC-05 | 并发限流与超时清理 | 并发请求超过许可槽位时快速返回 `503 AUDIT_QUERY_BUSY` + `Retry-After`；Worker 超时或客户端中止时立即终止 Worker 线程，无残留句柄/内存泄漏。 |
| SC-06 | 安全边界 | Worker 仅以 `readonly: true` 打开 `audit.db`，不持有 HMAC 签名密钥，不具备写入权限。 |
| SC-07 | 兼容性 | 不改前端正常态渲染协议；`legacy` 路径（未传 `traceSchema=1`）行为零变化。 |

---

## 4. 风险与权衡

| 风险 | 缓解措施 |
| --- | --- |
| 每次请求冷起 `tsx/esm` Worker 带来 ~100–250ms 启动开销 | 优先编译/纯 ESM JS 入口或复用轻量短生命周期只读 Worker（有界空闲回收 + 超时/异常即销毁），在 Plan T1 实测冷起耗时，若单次冷起 > 150ms 则采用容量受限的 1–2 个常驻只读 Worker 池（出错/超时自动重建）。 |
| `audit-inquiry-trace-read.ts` 与主线程模块耦合较深（导入了代理/认证模块） | 先将纯 SQLite 读取与行投影函数抽离为无主线程副作用的 `audit-inquiry-trace-query-core.ts`，由 Worker 与测试共用，避免把 Fastify/SecurityStore 拉进 Worker。 |
| Worker 读取期间与主线程 SQLite 写入锁竞争 | 强制 WAL 模式 + `readonly: true` + `busy_timeout = 4000`，读不阻塞写。 |
