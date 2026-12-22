# 调用审计增强读（traceSchema=1）移出主线程 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v0.1-draft |
| 需求 ID | `REQ-0301` |
| 阶段 | `S1｜`（草案；未终审、未获 S3 开发授权；**≠ 可开工；≠ 可上线**） |
| 目标版本 | `v0.44.1` |
| 配对 Spec | [REQ-0301 Spec](../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md)（`v0.1-draft`） |
| 日期 | 2026-12-22 |

## 目标

将 `/admin/audit` 页面真实路径（`traceSchema=1`：`handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets`）的 SQLite 只读查询、逐行投影、过滤与分页全面移出 Node.js 主线程至只读 Worker，使百万行规模下 1–4 名管理员并发访问时 `/api/livez` P99 < 200ms，并隔离 Worker 堆上限防止主进程 OOM。

## 开工前置

1. 本 Plan 与配对 Spec 完成 S2 独立审阅并获委托人终稿确权；
2. 委托人明示授予 `REQ-0301` 的 S3 开发授权；
3. 从最新 `origin/main` 切出短开发分支 `feat/req0301-audit-trace-read-worker`。

---

## 1. 实施波次与任务拆解

### Wave 1：纯查询计算核抽离（T1）

#### T1：抽离无主线程副作用的 `audit-inquiry-trace-query-core.ts`
- **目标文件**：
  - 新增 `webui/server/admin/audit-inquiry-trace-query-core.ts`
  - 重构 `webui/server/admin/audit-inquiry-trace-read.ts`
- **改造内容**：
  - 将 `audit-inquiry-trace-read.ts` 中依赖主线程全局状态的入口（`captureFreshInputs`、`verifyTokenContext`、`issueToken`、`encodeToken`/`decodeToken`）与纯数据查询/投影/过滤/分页逻辑（calls list、turns list、facets、SQL 预过滤条件构建与 `traceWindowTooLarge`）彻底解耦；
  - 确保 `audit-inquiry-trace-query-core.ts` 仅依赖 `better-sqlite3` 与纯工具函数，不导入 Fastify、`SecurityStore`、代理实时注册表或签名密钥；
  - 将默认 `TRACE_WINDOW_MAX_ROWS_DEFAULT` 从 `20_000` 调整为 `100_000`（保留 `LUCY_AUDIT_TRACE_MAX_ROWS` 覆写）。
- **验证**：重构后既有 `audit-inquiry-trace-contract.test.ts` 与 `audit-inquiry-trace-watermark.test.ts` 100% 绿灯。

### Wave 2：只读 Worker 执行器与并发许可保护（T2、T3）

#### T2：实现 `audit-trace-read-worker.mjs` 与 `audit-trace-read-worker-client.ts`
- **目标文件**：
  - 新增 `webui/server/admin/audit-trace-read-worker.mjs`
  - 新增 `webui/server/admin/audit-trace-read-worker-client.ts`
- **改造内容**：
  - 参照 `audit-summary-worker-client.ts` / `audit-summary-worker.mjs` 实现只读 Worker 客户端；
  - Worker 启动时设置 `resourceLimits: { maxOldGenerationSizeMb }`（默认 256MB，支持 `LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB`），以 `{ readonly: true, fileMustExist: true }` 打开 `audit.db` 并配置 `busy_timeout = 4000`；
  - 支持单次超时强杀（默认 8,000ms，`LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS`）与请求 `AbortSignal` 联动终止；
  - 实测冷起开销：若 `tsx/esm` 单次冷起 > 150ms，启用容量为 1–2 的短空闲自动回收只读 Worker 池（异常/超时/OOM 时立即销毁并重建，绝不复用脏线程）。

#### T3：接入 `withHeavyWorkPermit("audit_trace_read")` 与路由接线
- **目标文件**：
  - `webui/server/runtime/heavy-work-capacity.ts`
  - `webui/server/admin/audit-inquiry-trace-read.ts`
  - `webui/server/admin/audit.ts`
- **改造内容**：
  - 在 `HeavyWorkClass` 与 `CLASS_ORDER` 新增 `"audit_trace_read"`（默认并发 2，每身份 1，等待超时 3,000ms）；
  - `handleTraceCallsList`、`handleTraceTurnsList`、`handleTraceFacets` 在主线程完成 `captureFreshInputs` / `verifyTokenContext` 后，申请 `"audit_trace_read"` 许可并调度 `runAuditTraceReadInWorker`；
  - 映射 `WorkloadCapacityBusyError` → `503 AUDIT_QUERY_BUSY`（带 `Retry-After: 3`）、Worker 超时 → `503 AUDIT_TRACE_READ_TIMEOUT`、Worker OOM/异常退出 → `503 AUDIT_TRACE_READ_OVERLOADED`；
  - 主线程拿到 Worker 返回的 `watermark` 后再签发 `readToken`。

### Wave 3：单测与百万行规模臂压测（T4）

#### T4：功能单测、OOM 隔离单测与 `scale` 档压测
- **新增单测**：`webui/server/__tests__/req0301-audit-trace-read-worker.test.ts`，覆盖 `SC-01`–`SC-07`（Worker 正常返回与 `readToken` 跨页一致、100k 上限放宽与超限 400、低堆上限触发 Worker OOM 主进程存活、并发许可 503、超时/客户端断连立即终止 Worker）。
- **回归单测**：`audit-inquiry-trace-contract.test.ts`、`audit-inquiry-trace-watermark.test.ts`、`admin-audit-guardrails.test.ts`、`admin-audit-worker-permit.test.ts`。
- **规模压测（`scale` 档）**：复用 `REQ-0296` `AAGC-04` 100 万审计行夹具（2C/2Gi 容器），1–4 名管理员并发访问 `traceSchema=1` 24h 视图（calls + turns + facets），实测 `/api/livez` P99 < 200ms 与容器内存曲线。

---

## 2. 测试矩阵

| 用例 / 套件 | 对应 SC | 验证环境 |
| --- | --- | --- |
| `audit-inquiry-trace-contract.test.ts` + `audit-inquiry-trace-watermark.test.ts` | SC-01, SC-06, SC-07 | Vitest 回归 |
| `req0301-audit-trace-read-worker.test.ts` | SC-03, SC-04, SC-05, SC-06 | Vitest 单测 |
| 隔离 Docker `scale` 档 100 万行并发压测（`AAGC-04` 真实路径） | SC-02, SC-04 | Docker `scale`（2C/2Gi） |

## 3. 回滚与降级方案

- 不改动 SQLite Schema 与前端契约；若需紧急回退，直接 revert 该 PR 即可恢复 `REQ-0296` 的 20,000 行主线程护栏基线，无数据迁移风险。

## 完成定义

- `SC-01`–`SC-07` 全部单测与回归测试通过，`npx tsc --noEmit` 退出码为 0；
- 100 万行规模臂 `AAGC-04` 增强读真实路径 `/api/livez` P99 < 200ms 实测落盘；
- 同步更新 `docs/backlog/README.md`、`docs/plans/README.md`、`docs/releases/v0.44.1-scope.md` 与错题本状态。
