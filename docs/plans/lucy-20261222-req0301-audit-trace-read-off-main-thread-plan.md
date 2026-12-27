# 调用审计增强读（traceSchema=1）移出主线程 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.0 |
| 稳定 ID | `REQ-0301` |
| 阶段 | S5 |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 状态 | S5｜v1.0 测试台 PASS（2026-12-23，[跑次](../qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md)，[S5 收口记录](../reviews/2026-12-23-req0301-s5-closure-record.md)；配对 Spec [v1.0](../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md)）；默认上限实测收敛 50,000；≠ 可上线） |
| 授权边界 | 2026-12-22 委托人明示批准优化定稿并授予 S3 开发授权，授权范围为本 Plan T1–T4（从最新 `origin/main` 切短分支 `feat/req0301-audit-trace-read-worker`）；严禁修改审计写入路径与 SQLite Schema，严禁修改 `P1-62` 全局总并发上限，严禁将 HMAC 签名密钥或 `SecurityStore` 写句柄传入 Worker；≠ 可上线 |
| 验收 | Spec `SC-01`–`SC-07`（既有 `REQ-0220` 增强读合同零回归、100 万行 `scale` 2C/2Gi 下 1–4 管理员并发 `/api/livez` P99 < 200ms 且单人首屏三请求不误报 503、行数上限放宽至 100k/保守 ≥ 50k、Worker 256MB 堆 OOM 隔离主进程存活、`P1-62` 许可限流与 8s 超时/断连 `registerSettle` 清理、`audit.db`+`security.db` 只读安全边界、`legacy` 与 `handleTraceTurnDetail` 零变化） |
| 主 Spec | [REQ-0301 Spec](../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) |
| 关联 | [REQ-0301 正文](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md) · [S2 终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md) · [v0.44.1 补丁范围](../releases/v0.44.1-scope.md) · 关联错题本 [2026-12-22](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 目标

将 `/admin/audit` 页面真实路径（`traceSchema=1`：`handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets`）的 SQLite 只读事务快照查询（含 `audit.db` 与可选 `security.db` 只读回查）、逐行投影、过滤与分页全面移出 Node.js 主线程至受 `P1-62` 并发许可与 256MB 堆上限保护的只读 Worker，使百万行规模（2C/2Gi）下 1–4 名管理员并发访问时 `/api/livez` P99 < 200ms 且无主进程 OOM。

## 开工前置

1. **S1 → S2 评审与终稿确权（已完成）**：2026-12-22 完成独立评审并闭环全部形态与技术阻断项（[S2 终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md)）。
2. **S3 开发授权（已获得）**：2026-12-22 委托人明示批准定稿并推进至 S3，授权范围为本 Plan T1–T4。
3. **开发分支**：从最新 `origin/main` 切出短开发分支 `feat/req0301-audit-trace-read-worker`。
4. **夹具档与复用**：功能/契约臂使用 `lean`（复用已有卷）；100 万行压测臂使用 `scale` 档并**优先复用**既有 `AAGC-04` 隔离卷（先 `check` 水位，不无故重灌；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。

---

## 1. 实施波次与任务拆解

### Wave 1：纯查询计算核与只读 Ledger Reader 抽离（T1）

#### T1：抽离无主线程副作用的 `audit-inquiry-trace-query-core.ts`
- **目标文件**：
  - 新增 `webui/server/admin/audit-inquiry-trace-query-core.ts`
  - 重构 `webui/server/admin/audit-inquiry-trace-read.ts`
- **改造内容**：
  - 将 `audit-inquiry-trace-read.ts` 中主线程状态入口（`captureFreshInputs`、`verifyTokenContext`、`encodeToken`/`decodeToken`、`readAuditWriteHealth()`、`inferredRebuildStatus()`）与纯数据查询/投影/过滤/分页逻辑（calls list、turns list、facets、既有 `buildCallsWhere`、`traceWindowTooLarge`、`auditDb.transaction()` 只读快照）彻底解耦；
  - 新增轻量只读 `security.db` 适配器（仅封装 `firstSeqByOperations`、`listEventsByOperationsAt`、`projectionStatus` 所需的只读 SQL 查询，不引入 `SecurityStore` 写句柄、迁移逻辑或 Fastify）；
  - 将默认 `TRACE_WINDOW_MAX_ROWS_DEFAULT` 从 `20_000` 调整为 `100_000`（保留 `LUCY_AUDIT_TRACE_MAX_ROWS` 覆写）；
  - 保留 `:memory:` SQLite 夹具（仅单测模式）直接调用同步 core 的路径，生产文件库强制走 Worker。
- **验证**：重构后既有 `audit-inquiry-trace-contract.test.ts` 与 `audit-inquiry-trace-watermark.test.ts` 100% 绿灯。

### Wave 2：只读 Worker 执行器与 `P1-62` 并发许可接线（T2、T3）

#### T2：实现 `audit-trace-read-worker.mjs` 与 `audit-trace-read-worker-client.ts`
- **目标文件**：
  - 新增 `webui/server/admin/audit-trace-read-worker.mjs`
  - 新增 `webui/server/admin/audit-trace-read-worker-client.ts`
- **改造内容**：
  - 参照 `audit-summary-worker-client.ts` / `audit-summary-worker.mjs` 实现默认 **one-shot 只读 Worker** 客户端；
  - Worker 启动设置 `execArgv: []` 与 `resourceLimits: { maxOldGenerationSizeMb }`（默认 256MB，支持 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB`），以 `{ readonly: true, fileMustExist: true, timeout: 4000 }` 打开 `audit.db` 与可选 `security.db` 并配置 `busy_timeout = 4000`；
  - 完整保留 `auditDb.transaction(() => ...)` 只读快照事务，`finally` 必然关闭双库连接；
  - 支持 8,000ms 超时强杀（`LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS` 可配）与 `AbortSignal` 联动 `worker.terminate()`，并向调用方暴露 `settled: () => Promise<void>` 供 `withHeavyWorkPermit` 的 `ctx.registerSettle` 使用；
  - 基准实测冷起耗时：若 `tsx/esm` 单次冷起 > 150ms 导致并发排队紧张，启用容量为 1、30s 空闲自动回收的预热 Worker（每次 job 内短开短关 DB，异常/超时/OOM/测试复位即销毁重建）。

#### T3：接入 `withHeavyWorkPermit("audit_trace_read")` 与路由接线
- **目标文件**：
  - `webui/server/runtime/heavy-work-capacity.ts`
  - `webui/server/admin/audit-inquiry-trace-read.ts`
  - `webui/server/admin/audit.ts`
- **改造内容**：
  - 在 `HeavyWorkClass` 与 `CLASS_ORDER` 新增 `"audit_trace_read"`，**严格保持** `P1-62` 既有全局参数（`HEAVY_MAX_RUNNING_TOTAL = 2`、`HEAVY_MAX_RUNNING_PER_CLASS = 1`、`HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`），避免饿死其他重任务类并保证单管理员并发加载 `calls`+`turns`+`facets` 自动排队不误报 503；
  - `handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets` 在主线程完成 `captureFreshInputs` / `verifyTokenContext` + `readAuditWriteHealth()` + `inferredRebuildStatus()` 快照后，以 `deadlineMs: 3_000`、`signal: request.signal` 申请 `"audit_trace_read"` 许可并在 `run(ctx)` 中登记 `ctx.registerSettle`；
  - 错误映射：`WorkloadCapacityBusyError` → `503 AUDIT_QUERY_BUSY`（`Retry-After: 3`）、Worker 超时 → `503 AUDIT_TRACE_READ_TIMEOUT`（`Retry-After: 3`）、Worker OOM/异常退出 → `503 AUDIT_TRACE_READ_OVERLOADED`（`Retry-After: 3`）；
  - 主线程拿到 Worker 返回的 `watermark` 后再使用主线程进程内 HMAC 签名密钥签发 `readToken`。

### Wave 3：单测与分层验证（Day-0 + 百万行 `scale` 压测）（T4）

#### T4：功能单测、OOM 隔离单测与 `scale` 档分层验证
- **新增单测**：`webui/server/__tests__/req0301-audit-trace-read-worker.test.ts`，覆盖 `SC-01`–`SC-07`（文件库 Worker 正常返回与 `security.db` 回查、`readToken` 跨页一致、100k 行放宽与超限 400、低压堆上限触发 Worker OOM 主进程存活、`P1-62` 排队与 503 限流、单用户 3 并发排队成功、超时/断连 `terminate` 与 `registerSettle`）。
- **回归单测**：`audit-inquiry-trace-contract.test.ts`、`audit-inquiry-trace-watermark.test.ts`、`admin-audit-guardrails.test.ts`、`admin-audit-worker-permit.test.ts`、`heavy-work-capacity.test.ts`。
- **第一梯队 Day-0 快验（约 5–10 分钟，优先复用既有 `scale` 卷，2C/2Gi）**：
  1. 1 名管理员并发请求 `calls` + `turns` + `facets`（24h 视图）验证全 200 且无误报 503，记录 `/api/livez` 响应与内存水位；
  2. 100k 行（或中等密度 50k 行）窗口实测确认在 256MB 堆与 8s 内返回 `200`（若 100k 在 2C/2Gi 下触顶则收敛默认值至 50,000 并记录实测依据）；
  3. 同步执行一次前台浏览器打开 `/admin/audit` 的端到端加载计时回归（与 API 耗时分列）。
- **第二梯队规模压测（Day-0 通过后执行）**：复用 100 万审计行 `AAGC-04` 隔离卷（2C/2Gi 容器），1–4 名管理员持续并发访问 `traceSchema=1` 24h 视图（calls + turns + facets），实测 `/api/livez` P99 < 200ms 与容器 RSS 曲线。

---

## 验收

| 用例 / 套件 | 对应 SC | 验证环境与梯队 |
| --- | --- | --- |
| `audit-inquiry-trace-contract.test.ts` + `audit-inquiry-trace-watermark.test.ts` | SC-01, SC-06, SC-07 | Vitest 回归（本机 + CI） |
| `req0301-audit-trace-read-worker.test.ts` + `heavy-work-capacity.test.ts` | SC-03, SC-04, SC-05, SC-06 | Vitest 单测（本机 + CI） |
| 隔离 Docker `scale` 档 Day-0 快验（单人 3 并发 + 中大窗口 + 浏览器耗时复核） | SC-02, SC-03, SC-07 | Docker `scale`（2C/2Gi 复用卷，第一梯队） |
| 隔离 Docker `scale` 档 100 万行 1–4 并发压测（`AAGC-04` 真实路径） | SC-02, SC-04 | Docker `scale`（2C/2Gi 复用卷，第二梯队） |

## 浏览器验证

不适用：本需求豁免交互合同（不改变 `webui/src/` 或 `/admin/audit` 用户可见 WebUI 表面，沿用 `REQ-0296` E1–E9 交互合同）；T4 Day-0 仍附带一次 `/admin/audit` 前台浏览器加载计时复核作为端到端补充证据。

## 风险

| 风险 | 缓解与回滚 |
| --- | --- |
| 2C/2Gi 下 100,000 行物化触顶 256MB 堆上限或 8s 超时 | 因 `per-class = 1` 单实例最多 1 个活跃 Worker，峰值额外堆 ≤ 256MB；Day-0 实测若 100k 行触顶，将默认上限收敛至 `50,000` 并保留环境变量调优。 |
| `tsx/esm` 冷起耗时偏高 | T2 实测冷起耗时，超 150ms 时切换为 1 槽短空闲（30s）预热 Worker，异常/超时即销毁重建。 |
| `security.db` 只读回查与主线程写入竞争 | 强制 WAL + `readonly: true` + `busy_timeout = 4000`，读不阻塞写。 |
| 回滚需求 | 不改动 SQLite Schema 与前端契约；如需紧急回退，直接 revert 该 PR 即可恢复 `REQ-0296` 的 20,000 行主线程护栏基线，零数据迁移风险。 |

## 完成定义

- `SC-01`–`SC-07` 全部单测与回归测试通过，`npx tsc --noEmit` 退出码为 0；
- Day-0 快验与 100 万行规模臂 `AAGC-04` 增强读真实路径 `/api/livez` P99 < 200ms 实测落盘；
- 同步更新 `docs/backlog/README.md`、`docs/plans/README.md`、`docs/releases/v0.44.1-scope.md` 与错题本状态。
