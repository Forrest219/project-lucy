# 用例清单：`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`

| 用例编号 | 对应 Spec | 梯队 | 场景与核心步骤 | 必过断言 |
| --- | --- | --- | --- | --- |
| `UAT-0319-R0` | `SC-06` | Day-0 | 隔离 Docker `lean` 栈（含 `REQ-0316`）就绪校验：检查 `/api/livez`、`/api/readyz`、2 个管理员账号登录、50 路 MCP 客户端握手与 `REQ-0317` `process-continuity-gate` 基线 | 全探针 HTTP `200`，`processRunId` 非空、`uncleanExitCount === 0`；新增脚本零违规通过 `lint:uat-anti-greenwash` |
| `UAT-0319-01` | `SC-01`, `SC-06` | Day-0 | **短重载窗口准入缓冲零 `503`**：保持 30 路 `POST /mcp` + 20 路 `GET /mcp` 并发，分别触发耗时 `1.5s` 的 `enabled_tables_update` 与 `manual_reindex` 热重载 | 全程 **100% HTTP 200（`503 = 0`）**，所有等待请求由新代次执行面返回；`subscription_closed_before_finish = 0`、`MaxListenersExceededWarning = 0`；`processRunId` 恒定 |
| `UAT-0319-02` | `SC-02` | Day-0 | **长重载超时与 `SERVICE_DRAINING` 标准 `Retry-After` 负控**：注入 `8s` 模拟长重载（超过 `4000ms`），并另行触发 `SIGTERM` 排空（`SERVICE_DRAINING`），发送 `POST`/`GET /mcp` | 严格返回 `503`，必含 `Retry-After: <1..30>`、`Cache-Control: no-store`、`retryable: true`、`retryAfterMs > 0`（单调时钟推算无负数）；`/api/admin/audit` `503 AUDIT_QUERY_BUSY` 契约不受影响 |
| `UAT-0319-03` | `SC-03`, `SC-06` | Day-0 | **多管理员并发配置写入去抖合批**：`local-admin` 与 `lucy_admin` 在 `3s` 内并发提交 12 次混合配置写（`enabled_tables_update`/`row_policy_update`/`agent_patch`/`semantic_table_import`） | 写接口返回 `reloadScheduled: true` 与 `targetGeneration`；底层重载严格单飞且次数 `<= 2`；合批审计日志含 `mergedChangeCount`、`actors[]`、`changeTypes[]`；最终快照含全部 12 次提交；`processRunId` 恒定 |
| `UAT-0319-04` | `SC-04` | Day-0 | **重启后孤儿执行态幂等收敛**：构造 3 条 `running`/`pending` 执行记录后模拟实例重启，检查状态并二次重启复验 | 3 条旧实例残留记录均收敛为 `interrupted_by_restart`；二次重启不覆盖已终结状态 |
| `UAT-0319-05` | `SC-05` | Day-0 | **MCP `MCP_SESSION_EXPIRED` 结构化响应与单次自动重建**：建立 10 个 MCP 会话后重启清空内存会话，分别用裸客户端与内置桥接层携带旧 `Mcp-Session-Id` 发起幂等查询及写工具测试 | 裸客户端收到 `MCP_SESSION_EXPIRED`（`retryable: true`、`action: "reinitialize"`）；内置桥接层透明重建 1 次并完成幂等查询（零 `404` 风暴、不自动重放写工具） |
