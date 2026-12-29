# REQ-0319：热重载无损治理、多管理员变更合批与 MCP 会话自愈

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0319`（原 S1 草案曾暂编 `REQ-0317`，因 `ed58e5f6` 已先冻结 `REQ-0317` 为 UAT 防洗绿门禁，S2 评审重编为 `REQ-0319`） |
| 阶段 | `S5`（2026-12-28 功能合同收口；以实测结果为准，M7 Docker 臂/UAT-MIP 为 accepted gap） |
| 优先级 | P0（目标版本 `v0.45.0`） |
| 领域 | 运行时重载治理 / MCP 代理与会话韧性 / 多管理员变更合批 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| Spec | [REQ-0319 Spec](../../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md)（v1.2，S5） |
| Plan | [REQ-0319 Plan](../../plans/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-plan.md)（v1.1，S5） |
| UAT 套件 | [`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`](../../qa/uat/suites/req0319-reload-zero-disruption/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../../roadmap/lucy-20261225-field-gap-remediation-program.md) · [2026-12-27 502/503 稳定性收口总纲](../../roadmap/lucy-20261227-502-503-stability-closure-program.md) |
| 独立终审 | [S2 独立终审记录](../../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| CR 处置 | [2026-12-28 Codex CLI CR 处置与收口复核](../../reviews/2026-12-28-req0319-codex-cr-disposition.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../../reviews/2026-12-28-req0319-s5-closure-record.md) |
| 创建日期 | 2026-12-25 |

## 背景与现场证据

依据 `证据/运维取证-20261225/`（`http-access.slice.jsonl`、`config-change-actors.txt`、`container-7.log`）与 `webui/server/proxy/mcp-proxy.ts`（现行 main 锚点 L15803、L15853–15883、L11997/L13760/L14613）及 `webui/server/runtime/mcp-process-work.ts:41-61` 的源码核对，线上 2 小时窗口内出现的 **71 次 HTTP `503`** 已精确定位根因，并非资源打满或数据库宕机，而是配置热重载期间的硬拒绝与流中断机制叠加多管理员并发配置写入所致：

1. **热重载硬返回 `503` 且缺失 `Retry-After` 与通用短缓冲**：
   - 71 次 `503` = **69 次 `EXECUTION_RUNTIME_RELOADING`**（`66 GET /mcp` + `3 POST /mcp`：其中 `10:44:51–10:46:04` 因 `manual_reindex` 9 个数据源触发 49 次；`10:50:25–10:50:26` 因 `enabled_tables_update` 更新 `starrocks-prd` 22→26 张表触发 20 次）+ **2–4 次 `SERVICE_DRAINING`**（`11:13:47–11:13:50`）。
   - `mcp-proxy.ts:15853-15883` 返回 `503` 时仅写入 `{"content-type":"application/json","cache-control":"no-store"}`，虽在 `denied` 对象中已有 `deadlineAt`，却**未下发标准 `Retry-After` 响应头**；既有 `waitForTableReload`（`mcp-process-work.ts:41-61`）仅覆盖 `enabledTables` 触发的 `POST /mcp`（未覆盖 `GET /mcp` 及 `manual_reindex`/`semantic_table_import` 等其他重载），且直接断开存量 `GET /mcp` SSE 长连接，进而诱发级联故障：`44x subscription_closed_before_finish`、`91x clientAborted`，随后引发 `32–54x GET /mcp 404` 会话失效风暴。
2. **多管理员高频并发写配置引发级联重载**：
   - `config-change-actors.txt` 记录同一窗口内 `local-admin` 与 `lucy_admin` 跨 8 个不同会话哈希并发执行 `manual_reindex`、`schema_add`、4 次 `semantic_table_import`、`enabled_tables_update`、2 次 `row_policy_update` 与 7 次 `agent_patch`，每次写入各自触发执行面重载（`reloadExecutionRuntime`），放大不可用窗口。
3. **重启/重载后执行状态对齐与 MCP 会话自愈不足**：
   - 重载或进程重启后，历史运行中执行记录与客户端持有的 MCP `sessionId` 状态失步，客户端收到 `session_expired` / `404` 后无法通过标准重连提示快速无感重建会话。

## 范围界定

- **纳入本条（`v0.45.0` P0）**：
  1. `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` 标准重试合同：基于 `deadlineAt` 计算并下发 `Retry-After` 响应头及结构化 `retryable` / `retryAfterMs` 响应体。
  2. 将现有 `waitForTableReload` 泛化为通用短窗口准入缓冲（Admission Buffering，覆 `POST /mcp` 与 `GET /mcp`）与存量 SSE 优雅排空（Graceful SSE Drain），替代重载瞬间的硬 `503` 与粗暴断流。
  3. 多管理员并发配置写入的去抖合批（Debounce / Coalesce）与代次串行重载队列（`ReloadCoordinator`）。
  4. 重启/重载后的执行态对齐（孤儿运行态收敛）与 MCP `MCP_SESSION_EXPIRED` 自动重建合同。
- **明确排除**：
  - UAT 防 503 洗绿与进程连续性硬门禁 → 见 `REQ-0317`（`ed58e5f6`，S2 工程门禁；本条不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 合同，且本条 UAT 须接入 `REQ-0317` 门禁）。
  - Watchdog 止血、事件循环防阻塞与遥测净化 → 见 [REQ-0316](REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md)（`v0.44.3`）。
  - 大明细异步导出、响应压缩与令牌级并发隔离 → 见 [REQ-0318](REQ-0318-async-detail-export-and-concurrency-isolation.md)（`v0.46.0`）。

## 预期收益

- 常规配置变更（如 `enabled_tables_update`、单源索引刷新）期间，MCP `POST /mcp` 与 `GET /mcp` 端到端 `503` 降至零（短重载被准入缓冲平滑吸收）。
- 即使在长重载或排空窗口必须拒绝请求，调用方也可依据 `Retry-After` 与 `MCP_SESSION_EXPIRED` 自愈合同自动退避重连，消除 `subscription_closed_before_finish` 与 `404` 风暴。
- 多管理员并发配置写入合并为最小必要重载次数，显著缩短配置生效抖动窗。

### 2026-12-29 · 共享索引切换期间的连续问数

委托人授权修复和测试 REQ-0310 [切换实测](../../qa/uat/suites/req0310-runtime-stability/runs/2026-12-29-field-043-044/p0-report.md) 暴露的两段中断。共享索引 STOP 至代次对齐及关联的执行确认使用有界等待，在业务准入前生效，不重放请求。普通重载保持原 SC-02。验证持续查询结果与耗时、撤权、未对齐、断连、队满、超时和排空。未授权公开提交或上线，不改既有阶段和整套验收结论。

[切换复验、排队上限和权限边界](../../qa/uat/suites/req0310-runtime-stability/runs/2026-12-29-field-043-044/switch-report.md)。共享切换默认单次等候上限 40 秒，积压 POST 最多两笔并行恢复，普通重载保持 4 秒。发布互斥期间的管理撤销写入仍有限制。未调整阶段或正式验收判定。
