# REQ-0319 Plan：热重载无损治理、多管理员变更合批与 MCP 会话自愈

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 实施计划 Plan（运行时重载与会话韧性） |
| 稳定 ID | `REQ-0319`（原 S1 草案暂编 `REQ-0317`，S2 评审重编为 `REQ-0319`） |
| 版本 | `v1.0` |
| 阶段 | S2 |
| 状态 | S2｜终稿已确权（设计冻结，待 S3 开发授权；未改运行代码，≠ 可上线） |
| 授权边界 | 仅完成 S2 终稿确权与设计冻结；未获委托人明示 S3 开发授权前，禁止修改运行代码、禁止部署、禁止宣称可上线 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 对应 Spec | [REQ-0319 Spec](../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md) |
| 对应 Backlog | [REQ-0319](../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) |
| 验收 | [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) + 并发重载压测、会话自愈集成测试与受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`） |
| 目标版本 | `v0.45.0`（P0） |
| 独立终审 | [S2 独立终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 更新日期 | 2026-12-25 |

## 目标

面向 `v0.45.0`，根治配置热重载导致的 `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` `503` 风暴、SSE 非正常断流与重启后会话失步：
1. 为 `mcp-proxy.ts:11654, 13402, 15416-15447` 全部 `503` 拒绝路径补齐基于 `deadlineAt` 与单调时钟的标准 `Retry-After` 响应头与 `retryable` / `retryAfterMs` 结构化载荷（不改动 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 合同）。
2. 将 `webui/server/runtime/mcp-process-work.ts:41-60` 既有 `waitForTableReload` 泛化为通用有界短窗口准入缓冲 `ReloadAdmissionQueue`（`reloadHoldTimeoutMs=4000ms`、`reloadHoldMaxQueue=256`，覆盖 `POST`/`GET /mcp` 全部重载场景）与存量 SSE 优雅排空通知。
3. 引入 `ReloadCoordinator`，包裹 `reloadExecutionRuntime`（`mcp-runtime-reload.ts:747`、`semantic-execution-settle.ts:490`、`ktx-mcp-reload.ts:286`），对多管理员并发配置写入执行去抖合批（`1500ms` / 上限 `5000ms`）与单飞代次队列重载。
4. 实现启动期孤儿执行态收敛（`interrupted_by_restart`）与 MCP `MCP_SESSION_EXPIRED` 结构化自动重建（`mcp-proxy.ts:6177` 路径扩展）。

## 开工前置

1. [REQ-0316](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)（`v0.44.3`）已完成合入，确保主线程防阻塞与 `onResponseCleanup` 清理注册器就绪。
2. 本 Spec 套件已完成 S2 终稿确权（见[终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md)），并取得委托人针对 `REQ-0319` 的明示 **S3 开发授权**。
3. 协同确认 `REQ-0317`（`ed58e5f6`）防洗绿与进程连续性门禁已就绪，确保本条新增 UAT 脚本零违规接入。
4. 环境档位准备：遵循 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，Day-0 采用隔离 Docker `lean` 栈（2 个管理员账号 + 50 路并发 MCP 客户端），第二梯队执行受影响场景 `UAT-MIP`。

## 浏览器验证

不适用：本需求不改变用户可见 WebUI 表面（仅治理服务端 MCP 代理准入缓冲、SSE 排空、HTTP `503` 重试头、配置重载合批与会话自愈逻辑），无需浏览器验证。

## 实施分步

### Phase 1：`503` `Retry-After` 合同与通用准入缓冲器（R-01 & R-02）
- 封装 `sendUnavailableWithRetryAfter()` 辅助函数，统一替换 `mcp-proxy.ts:11654, 13402, 15416-15447` 的 `EXECUTION_RUNTIME_RELOADING` 与 `SERVICE_DRAINING` `503` 响应构造，确保 `Retry-After`（`1..30` 秒）与 `retryAfterMs` 严格由单调时钟与 `deadlineAt` 推算。
- 将 `mcp-process-work.ts:41-60` 既有 `waitForTableReload` 演进为通用有界 `ReloadAdmissionQueue`（覆 `POST`/`GET /mcp` 全部重载场景，FIFO 释放、单请求超时、队列上限熔断，并通过 `REQ-0316` `onResponseCleanup` 在客户端提前断连时自动摘除）。
- 为存量 `GET /mcp` SSE 流增加优雅排空等待窗口（`inFlightGraceMs=5000ms`）与平滑关闭通知事件 `event: lucy_runtime_reload`。

### Phase 2：`ReloadCoordinator` 多管理员变更去抖合批（R-03）
- 抽象统一 `ReloadCoordinator`（去抖 `1500ms`、最大合批等待 `5000ms`、单飞串行代次推进）。
- 将 6 类高频配置写入口（`manual_reindex`、`schema_add`、`semantic_table_import`、`enabled_tables_update`、`row_policy_update`、`agent_patch`）统一接入 `ReloadCoordinator`，写接口返回 `reloadScheduled: true` 与 `targetGeneration`，输出合批审计日志（含 `actors[]`、`changeTypes[]`、`mergedChangeCount`、`bufferedRequestsReleased`、`rejected503Count`）。

### Phase 3：重启执行态对齐与 MCP 会话自愈（R-04）
- 在服务启动序列增加一次幂等孤儿执行态扫描，将旧实例残留 `running`/`pending` 记录收敛为 `interrupted_by_restart`。
- 为失效会话响应（`mcp-proxy.ts:6177` 路径）增加结构化错误码 `MCP_SESSION_EXPIRED` 与 `action: "reinitialize"`；在内置 MCP 客户端/桥接层实现单次透明 `initialize` 重建与幂等读/查询重试（带防死循环保护，不自动重放写工具）。

## 验收

1. **自动化单测与集成测试**：覆盖 `Retry-After` 单调时钟边界计算、通用准入队列超时/满载/客户端断连释放、`ReloadCoordinator` 并发 12–16 写合批为 `<= 2` 次重载、孤儿状态收敛幂等性、以及 `MCP_SESSION_EXPIRED` 单次自动重建防循环测试。
2. **第一梯队 Day-0（隔离 Docker `lean` 栈）**：完成 [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../qa/uat/suites/req0319-reload-zero-disruption/suite.md) 全部用例 `UAT-0319-R0` + `UAT-0319-01`–`05`（短重载期间严格 100% HTTP 200、`503 = 0`、`subscription_closed_before_finish = 0`，接入 `REQ-0317` `process-continuity-gate`）。
3. **第二梯队压测与 `UAT-MIP`**：在 50 路并发 `GET/POST /mcp` 流量下持续触发多管理员变更，挂接 `stability-sentinel --mode=gate`，并执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 确认代理热路径无回退。

## 完成定义

- `SC-01`–`SC-07` 全部具备本机自动化、隔离 Docker 实栈 `runs/` 与 `UAT-MIP` 可复核证据，CI 与 `lint:uat-anti-greenwash` 全绿。
- 测试台 `INDEX.md` 与 `e2e-ledger.md` 同步登记 `PASS`。
- 更新运维手册与发布说明，说明 `Retry-After` 响应头及 `reloadHoldTimeoutMs` 等可调参数默认值。
- 仅证明本条功能合同收口，不表示可上线或替代发布取证。

## 风险

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| 准入缓冲超时设置过大导致调用方网关先触发 `504` | 客户端收到不可重试的网关超时 | 默认 `reloadHoldTimeoutMs=4000ms` 严控在常见网关超时阈值内，超时立即返回带 `Retry-After` 的 `503` |
| 多管理员配置合批引入 `1.5s`–`5s` 生效延迟 | 管理员立即验证配置时短暂读到旧快照 | 管理台写接口响应明确返回 `reloadScheduled: true` 与 `targetGeneration`，且设 `maxCoalesceWaitMs=5000ms` 硬上限 |
| 会话自动重建误重试非幂等写工具 | 潜在重复副作用 | 自动重试仅限幂等读/查询类请求或尚未进入下游执行器的阶段，对已提交副作用写工具仅重建会话并上抛明确错误 |
