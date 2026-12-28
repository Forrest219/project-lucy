# REQ-0319 Plan：热重载无损治理、多管理员变更合批与 MCP 会话自愈

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 实施计划 Plan（运行时重载与会话韧性） |
| 稳定 ID | `REQ-0319`（原 S1 草案暂编 `REQ-0317`，S2 评审重编为 `REQ-0319`） |
| 版本 | `v1.1` |
| 阶段 | S5 |
| 状态 | S5｜v1.1 功能合同已收口（2C/4Gi r10 7/7 + 10 分钟混部压测 PASS；M7 Docker 臂与 UAT-MIP 为 accepted gap） |
| 授权边界 | 2026-12-27 已获委托人明示 S3 开发授权，范围仅限本 Spec 与配对 Plan 的重载无损、合批重载、孤儿收敛与会话自愈；正式发布／客户交付另需授权；不得改变导航 IA 或宣称可上线 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 对应 Spec | [REQ-0319 Spec](../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) |
| 对应 Backlog | [REQ-0319](../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) |
| 验收 | [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) + 并发重载压测、会话自愈集成测试与受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`） |
| 目标版本 | `v0.45.0`（P0） |
| 独立终审 | [S2 独立终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| CR 处置 | [2026-12-28 Codex CLI CR 处置与收口复核](../reviews/2026-12-28-req0319-codex-cr-disposition.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-28-req0319-s5-closure-record.md) |
| 更新日期 | 2026-12-28 |

## 目标

面向 `v0.45.0`，根治配置热重载导致的 `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` `503` 风暴、SSE 非正常断流与重启后会话失步：
1. 为 `mcp-proxy.ts:15853-15883`（及内部 `SERVICE_DRAINING` 分支 11997/13760/14613）全部 `503` 拒绝路径补齐基于 `deadlineAt` 与单调时钟的标准 `Retry-After` 响应头与 `retryable` / `retryAfterMs` 结构化载荷（复用已落库 `webui/server/runtime/unavailable-retry-after.ts`；不改动 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT` 合同，也不吞并 REQ-0327 的 `DAILY_WRITE_UNAVAILABLE` 维护写闸）。
2. 将 `webui/server/runtime/mcp-process-work.ts:41-61` 既有 `waitForTableReload` 泛化为通用有界短窗口准入缓冲 `ReloadAdmissionQueue`（`reloadHoldTimeoutMs=4000ms`、`reloadHoldMaxQueue=256`，覆盖 `POST`/`GET /mcp` 全部重载场景）与存量 SSE 优雅排空通知（`lucy_runtime_reload`），复用 `webui/server/proxy/response-cleanup.ts:45` `onResponseCleanup`。
3. 将已落库 `webui/server/runtime/reload-coordinator.ts` 接线至实际配置写入口（`index.ts:278` `settleExecutionRuntime`、`semantic-execution-settle.ts:490`、`ktx-mcp-reload.ts:286`、`admin/mcp-runtime.ts:638` 等），对多管理员并发配置写入执行去抖合批（`1500ms` / 上限 `5000ms`）与单飞代次队列重载。
4. 实现启动期孤儿执行态收敛（A 口径：`semantic-batch-tasks` 的 `queued`/`running` 旧运行代次 → `interrupted_by_restart`）与 MCP `MCP_SESSION_EXPIRED` 结构化自动重建（`mcp-proxy.ts:6244-6317` 路径 + 已落库 `mcp-session-resilience.ts` 接线）。

## 开工前置

1. [REQ-0316](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)（`v0.44.3`）已于 2026-12-26 S5 收口并合入 main，主线程防阻塞与 `onResponseCleanup` 清理注册器就绪（`webui/server/proxy/response-cleanup.ts:45`）。✅ 已满足
2. 本 Spec 套件已完成 S2 终稿确权（见[终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md)），2026-12-27 获委托人明示 **S3 开发授权**；终审提及的“REQ-0316 合入并随 G-K8S 发布后授权”建议前置按本次明示授权覆盖，G-K8S 仍属发布门禁。✅ 已满足
3. `REQ-0317`（`ed58e5f6`）防洗绿与进程连续性门禁已在 main，`npm run lint:uat-anti-greenwash` 可用；本条新增 UAT 脚本须零违规接入。✅ 已满足
4. 合并顺序：`REQ-0327` v0.5 集成分支先合入 main（含 `guardDailyMcp` 写闸与索引更新）；本需求在最新 main 上 rebase 后合并，保证单文件单写者。⏳ 开工前确认
5. 环境档位准备：遵循 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，Day-0 采用隔离 Docker `lean` 栈（2 个管理员账号 + 50 路并发 MCP 客户端），第二梯队执行受影响场景 `UAT-MIP`；本机使用本地 `.worktrees/` worktree，不强制外接盘。

## 已落库基线（2026-12-27 main）

- PR #241（`b3e5436fa` → `170f13aa9`）已合入 4 个 standalone 模块与 4 个测试文件（51/51 PASS），均未接线：`reload-coordinator.ts`、`unavailable-retry-after.ts`、`orphan-execution-reconcile.ts`、`mcp-session-resilience.ts`。
- 本 Plan 的 Phase 1 为全量待做；Phase 2/3 的模块已存在，剩余为按现行 main 真实调用点接线与按 A 口径实现 `semantic-batch-tasks` 收敛器。

## 浏览器验证

不适用：本需求不改变用户可见 WebUI 表面（仅治理服务端 MCP 代理准入缓冲、SSE 排空、HTTP `503` 重试头、配置重载合批与会话自愈逻辑），无需浏览器验证。

## 实施分步

### Phase 1：`503` `Retry-After` 合同与通用准入缓冲器（R-01 & R-02）
- 封装/接线 `sendUnavailableWithRetryAfter()`（复用 `unavailable-retry-after.ts`），统一替换 `mcp-proxy.ts:15853-15883`（及内部 `SERVICE_DRAINING` 分支 11997/13760/14613）的 `EXECUTION_RUNTIME_RELOADING` 与 `SERVICE_DRAINING` `503` 响应构造，确保 `Retry-After`（`1..30` 秒）与 `retryAfterMs` 严格由单调时钟与 `deadlineAt` 推算。
- 将 `mcp-process-work.ts:41-61` 既有 `waitForTableReload` 演进为通用有界 `ReloadAdmissionQueue`（覆 `POST`/`GET /mcp` 全部重载场景，FIFO 释放、单请求超时、队列上限熔断，并通过 `REQ-0316` `onResponseCleanup` 在客户端提前断连时自动摘除）。
- 为存量 `GET /mcp` SSE 流增加优雅排空等待窗口（`inFlightGraceMs=5000ms`）与平滑关闭通知事件 `event: lucy_runtime_reload`。
- 补专项单测：队列满、客户端提前断连清理、重载失败、等待释放后旧代次策略失效、纯 MCP 合法访问不被误拒。

### Phase 2：`ReloadCoordinator` 多管理员变更去抖合批（R-03）
- 复用已落库 `webui/server/runtime/reload-coordinator.ts`（去抖 `1500ms`、最大合批等待 `5000ms`、单飞串行代次推进），补齐与真实写入口的接线。
- 将**实际触发执行面重载**的写入口接入 `ReloadCoordinator`：`index.ts:278` `settleExecutionRuntime`（连接创建/endpoint/schemas/enabled-tables/remove 等）、`semantic-execution-settle.ts:490`（publish / manual_reindex / restore / retry）、`ktx-mcp-reload.ts:286`、`admin/mcp-runtime.ts:638`（手动 reload）及 `consistent-recovery.ts:1757` / `self-heal.ts:136` 的实际调用路径；写接口返回 `reloadScheduled: true` 与 `targetGeneration`，输出合批审计日志（含 `actors[]`、`changeTypes[]`、`mergedChangeCount`、`bufferedRequestsReleased`、`rejected503Count`）。`row_policy_update` / `agent_patch` 不触发执行面重载，不纳入。

### Phase 3：重启执行态对齐与 MCP 会话自愈（R-04）
- 按 A 口径实现启动期孤儿执行态扫描：`semantic-batch-tasks` 持久化记录 `queued`/`running` + 旧运行代次（进程级 `runtimeRunId`，非持久化 `instanceId`）收敛为 `interrupted_by_restart` 并写 `finishedAt`/恢复原因；扩展 `SemanticBatchTaskStatus` 类型与查询投影；不覆写终态、不新建 `execution_records` 表；不接入 `orphan-execution-reconcile.ts` 的 SQLite 适配。
- 为失效会话响应（`mcp-proxy.ts:6244-6317` 路径）增加结构化错误码 `MCP_SESSION_EXPIRED` 与 `action: "reinitialize"`；复用 `mcp-session-resilience.ts` 的 `executeWithSingleSessionReinit` 在内置 MCP 客户端/桥接层实现单次透明 `initialize` 重建与幂等读/查询重试（带防死循环保护，不自动重放写工具）；补 SSE `lucy_runtime_reload` 通知送达测试。

## 验收

1. **自动化单测与集成测试**：覆盖 `Retry-After` 单调时钟边界计算、通用准入队列超时/满载/客户端断连释放/重载失败/旧代次策略失效、`ReloadCoordinator` 并发 12–16 写合批为 `<= 2` 次重载、孤儿状态收敛幂等性与二次启动不覆写、`MCP_SESSION_EXPIRED` 单次自动重建防循环、纯 MCP 合法访问、写工具零重放与 SSE 通知送达。
2. **第一梯队 Day-0（隔离 Docker `lean` 栈）**：完成 [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) 全部用例 `UAT-0319-R0` + `UAT-0319-01`–`05`（短重载期间严格 100% HTTP 200、`503 = 0`、`subscription_closed_before_finish = 0`，接入 `REQ-0317` `process-continuity-gate`）。
3. **第二梯队压测与 `UAT-MIP`**：在 50 路并发 `GET/POST /mcp` 流量下持续触发多管理员变更，挂接 `stability-sentinel --mode=gate`，并执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 确认代理热路径无回退。

## 完成定义

- `SC-01`–`SC-07` 全部具备本机自动化、隔离 Docker 实栈 `runs/` 与 `UAT-MIP` 可复核证据，CI 与 `lint:uat-anti-greenwash` 全绿。
- 测试台 `INDEX.md` 与 `e2e-ledger.md` 同步登记 `PASS`；写入 S5 收口记录并同步 Spec/Plan/Backlog 状态镜像。
- 更新运维手册与发布说明，说明 `Retry-After` 响应头及 `reloadHoldTimeoutMs` 等可调参数默认值。
- 仅证明本条功能合同收口，不表示可上线或替代发布取证。

## 风险

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| 准入缓冲超时设置过大导致调用方网关先触发 `504` | 客户端收到不可重试的网关超时 | 默认 `reloadHoldTimeoutMs=4000ms` 严控在常见网关超时阈值内，超时立即返回带 `Retry-After` 的 `503` |
| 多管理员配置合批引入 `1.5s`–`5s` 生效延迟 | 管理员立即验证配置时短暂读到旧快照 | 管理台写接口响应明确返回 `reloadScheduled: true` 与 `targetGeneration`，且设 `maxCoalesceWaitMs=5000ms` 硬上限 |
| 会话自动重建误重试非幂等写工具 | 潜在重复副作用 | 自动重试仅限幂等读/查询类请求或尚未进入下游执行器的阶段，对已提交副作用写工具仅重建会话并上抛明确错误 |
| 孤儿方案 A 修改 `semantic-batch-tasks` 状态机与投影 | 旧 UI/查询兼容风险 | Spec v1.1 明确新增终态与运行代次；补持久化、旧代次识别、终态兼容与重复启动测试；旧状态不受影响 |
| 与 REQ-0327 同改 `mcp-proxy.ts` | 合并冲突或 503 边界串扰 | 先合 REQ-0327 v0.5，本需求 rebase 后合；`guardDailyMcp` 外层 503 明示排除于 0319 `Retry-After` 合同并加边界测试 |
