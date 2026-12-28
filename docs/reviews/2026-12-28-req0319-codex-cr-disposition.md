# REQ-0319 Codex CLI CR 处置与收口复核

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0319 Codex CLI CR 处置与收口复核 |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | REQ-0319 Spec v1.2 / Plan v1.1 / UAT suite；Codex CLI 只读 CR（`gpt-6.3-astra`）；本地 Docker UAT r2–r8 跑次 |
| 适用范围 | REQ-0319 本地 Docker Day-0 收口评审；不替代腾讯云现场复测、第二梯队压测与 UAT-MIP |
| 输出位置 | `docs/reviews/2026-12-28-req0319-codex-cr-disposition.md` |

## 审查基线

- 首次 CR：2026-12-27，Codex CLI `0.180.0`（`gpt-6.3-astra`），只读；基线 `b352f3be7`，审查 HEAD `fd59178b1`；结论 `REQUEST CHANGES`（5 BLOCKING、8 MAJOR、3 MINOR）。
- 处置提交：`e026edb9b`（首轮 CR 修复 + UAT r2–r6 证据）、`9cf7ad080`（会话合同裁定）、`bd9bc2e11`（同步 `origin/main`）、本轮后续提交（B1/B2/M1/M3/m3 修复 + UAT r7）。
- 复核 CR（第二轮）：2026-12-28，Codex CLI `0.180.0`（`gpt-6.3-astra`），只读；结论 `REQUEST CHANGES`（2 BLOCKING、7 MAJOR、3 MINOR）。两项 BLOCKING 已在本轮修复并以 r7 复验；未闭合 MAJOR/MINOR 见“二轮遗留”。
- 本轮验证：`webui tsc --noEmit` 通过；相关 Vitest 文件通过（`--maxWorkers=1`）；合并 `origin/main` 后 7 个代理/准入文件 123 用例通过；`lint:spec-docs` / `lint:e2e-ledger` / `lint:uat-anti-greenwash` 通过；本地 Docker `lean` UAT r7 `6/6 PASS`。

## 阻塞项处置（B01–B05）

| 编号 | 首次 CR 问题 | 处置 | 证据 |
| --- | --- | --- | --- |
| B01 | semantic publish / manual_reindex 绕过统一合批 | `config-reload-coalescer` 增加 `exclusive` 任务；`settleSemanticExecution` 改走独占合批并保留读回窗口；管理台手动 reload 与 recovery 验证仍保留直达路径（见“保留取舍”） | `webui/server/runtime/config-reload-coalescer.ts`、`webui/server/semantic-execution-settle.ts`、`req0319-config-reload-coalescer.test.ts` |
| B02 | 保存回执同步等待去抖与重载 | 复核后**保留同步结算合同**：REQ-0162／REQ-0302／endpoint-edit SC-21 明确要求 `executionRuntimePending` 与 `503 EXECUTION_RUNTIME_NOT_LOADED` 反映实际重载结果；REQ-0319 Spec v1.2 增补 OQ-04 明确裁定，不改为异步回执 | Spec v1.2 OQ-04、§3 |
| B03 | 会话恢复使用写工具黑名单 | 改为 `TOOL_REGISTRY` 非写工具 + `CONTROL_PLANE_TOOLS` 非写工具显式白名单；未知工具与写工具默认不重放 | `webui/server/proxy/mcp-proxy.ts` `IDEMPOTENT_SESSION_REPLAY_TOOLS` |
| B04 | 重启成功但配置验证失败仍放行等待请求 | `reloadExecutionRuntime` 仅在 `reloadStatus === "succeeded" && configVerification === "verified" && activation === "current"` 时释放 `ok` | `webui/server/admin/mcp-runtime-reload.ts` |
| B05 | SSE 准备通知即视为已交付 | 仅在 `res.write` 成功回调后置 graceful；`forwardDurableSubscription` 仅在 `res.writableFinished` 时按 delivered 结算 | `webui/server/runtime/mcp-process-work.ts`、`webui/server/security/sse-subscription.ts` |

## 主要项处置（M01–M08）

| 编号 | 问题 | 处置 |
| --- | --- | --- |
| M01 | coalescer actor 未透传、changeType 笼统 | `settleExecutionRuntime` 透传 `actorIdFromRequest(request)` 与具体 `changeType`（connection_create / endpoint_update / connection_path_update / enabled_tables_update / connection_remove / schema_add / schema_remove） |
| M02 | `reloadInflightGraceMs()` 无生产调用 | 三处排空默认值改为 `reloadInflightGraceMs()`（仍受 20s 封顶与环境变量覆盖）；SSE 通知时机保持重载确认时立即下发，避免 5s 延迟超过 4s 准入预算 |
| M03 | DRAINING 时已排队请求未唤醒 | 注册 `registerDrainingSyncListener`，同步释放等待队列为 `draining`，由顶层门禁返回标准 `503 SERVICE_DRAINING` |
| M04 | 503 未透传单调时钟 deadline | `acquireMcpReloadWindow` 记录 `deadlineMonoMs`，`McpReloadInProgressError` 与 mcp-proxy 503 响应透传 `deadlineMonoMs` |
| M05 | semantic-batch-tasks JSON 非原子、prune 可能删活跃任务 | 写临时文件后 `rename` 原子替换；`pruneDirectory` 仅清理超出上限的终态记录（保留 queued/running） |
| M06 | 裸客户端 `MCP_SESSION_EXPIRED` 合同未完整接通 | 复核后保留 P1-37 上游会话透明恢复合同；Spec v1.2 增补 OQ-05：幂等读/查询单次透明重握手并重试；非幂等写工具零重放并返回结构化 `MCP_SESSION_EXPIRED` |
| M07 | UAT-03 设计不符合 SC-03 | 改为两个管理员、11 次 schema_add + 1 次 enabled_tables_update、100ms 均匀发起；r5 暴露出 enabled-tables 锁外预读导致的真实并发丢写，已修复为写锁内重读重算；r6 12/12 200、2 次合批、mergedChangeCount=12、双 actor/双 changeType、最终快照完整 |
| M08 | UAT-02 同步停止、地址错误、缺响应合同断言 | 改为异步 `compose stop` + 真实在途配置写维持排空窗口 + 直连 MCP 地址采样 POST/GET；断言 `503 SERVICE_DRAINING`、`Retry-After` 1..30、`cache-control: no-store`、`retryable: true`、`retryAfterMs > 0`；r6 采集 62 个合法 503 |

## 次要项处置（N01–N03）

| 编号 | 问题 | 处置 |
| --- | --- | --- |
| N01 | `maxCoalesceWaitMs` 环境变量上限 30s 超过 Spec 5s 硬上限 | 收紧为 5000ms |
| N02 | `latestConfigReloadReceipt` 无生产读取方；部分回退值合成 | 保留导出供测试；本轮未移除以避免扩大改动面 |
| N03 | UAT-04 未验证既有终态不被改写 | 预置 completed / cancelled / failed 三条旧记录，断言两次重启均不覆写；r6 PASS |

## 第二轮 CR 处置

| 编号 | 第二轮问题 | 处置 |
| --- | --- | --- |
| B1 | 语义结算 `leaseOverride` 绕开 `verified+current` 判定 | `settleSemanticExecution` 的监管重载成功判定改为 `reloadStatus === "succeeded" && configVerification === "verified" && (activation ?? "current") === "current"`；`reloadThroughSupervisor` 同步补 `activation` 判定 |
| B2 | enabled-tables 持写锁等待合批，同类并发写无法合批 | 路由拆为锁内持久化（重读、重新校验、写 YAML、catalog、policy）与锁外执行面结算；持久化后释放 enabled-tables 写槽再等待结算。r7 用 3 次 enabled-tables + 9 次 schema 写验证为 1 次合批、1 次物理重载 |
| M1 | 语义结算在入队后才登记 in-flight，并发 retry 可双跑 | 在 `scheduleConfigReload` 入队前同步设置 `settlementInFlight`，失败/异常路径统一释放 |
| M2 | 单批审计无法区分调度批次与物理重载 | UAT-03 增加统计 `[lucy-reload] {"event":"acquire"}` 物理重载次数并断言 `<=2`（r7=1）；协调器仍每调度批输出 1 条 `reload_coalesced` |
| M3 | 语义回执未透传、连接创建 503 丢弃 receipt | `SettlementOutcome` 增加 `reloadScheduled`/`targetGeneration`；manual_reindex 响应透传；连接创建 503 错误体保留 receipt 字段 |
| m3 | 锁外旧值仍用于校验与响应 | 锁定段内按最新旧值重新校验并通过 `persisted` 回传 `oldEnabledTables`/`newEnabledTables`/`warnings` |
| M4 | SSE 在 GET 握手期间可能错过 reload 通知 | **已修复**（`611aabbcb` + 第 3 轮复核后修正）：`sse-subscription.ts` 增加 `onHandshakeOpen`；`mcp-proxy.ts` 在握手后重查窗口；第 3 轮复核指出“窗口在握手完成前已关闭则仍遗漏”，已将未握手订阅的通知缓存为 pending，握手后由 `flushPendingReloadSseNotice` 消费（即使窗口已关闭），并对每条流只写一次通知帧；单测覆盖窗口先关后握手与重复通知两条路径 |
| M5 | UAT-01 未证明 POST 实际进入重载等待队列 | **已闭合（r10 增强）**：驱动将写回执 `targetGeneration` 与 `reload_coalesced.generation` 绑定，逐条解析 SSE 帧（唯一帧、`retryAfterMs`/`reason`/`generation`、与 `acquire` 日志代次一致）、断言 `closedBeforeFinish=0`、流关闭与配置恢复入 `finally`；r10：`targetGeneration=3`/`sseGeneration=3`、`bufferedRequestsReleased=30`、20/20 帧 |
| M6 | UAT-02 缺 8s 长重载负控与 GET/POST 分别强断言 | **已闭合（r10 新增 UAT-06）**：compose override `LUCY_RELOAD_HOLD_TIMEOUT_MS=1000` + 全量 reload 1482ms，7/7 样本（6 POST + 1 GET）均为 `503 EXECUTION_RUNTIME_RELOADING` 标准信封（Retry-After 1..30、no-store、retryable、retryAfterMs>0），重载后恢复 200（等效短化负控；字面 8s 不另跑） |
| M7 | UAT-05 未拆分读写与握手次数 | **部分覆盖（遗留）**：r7 仅验幂等 `tools/list` 透明恢复；非幂等写零重放由单测覆盖，未在 Docker 臂执行 |
| m1 | `notifyReloadSseSubscriptions` 返回值同步为 0 | **已闭合**（`611aabbcb`）：返回值改为「已提交写入数」（`scheduled`），并新增单流 API 供握手后补发 |
| m2 | 白名单依赖可选 `write` 字段；非重放写记录 `recoveryFailed` | **遗留**：白名单已收紧，未新增显式 `replaySafe` 字段 |

## 保留取舍与剩余风险

- **写接口同步结算（B02）**：按 Spec v1.2 OQ-04 保留 REQ-0162／REQ-0302／endpoint-edit SC-21 合同，合批只减少重复重载，不改成异步回执。
- **管理台手动 reload 与 recovery 验证直达**：`/api/admin/mcp-runtime/reload`（owner-only）与 `consistent-recovery` 恢复验证仍直接调用 `reloadExecutionRuntime`；config write 与 semantic publish 已统一接入 `ReloadCoordinator`。两者均为低频显式动作，且依赖 `reloadExecutionRuntime` 自身单飞与验证语义。
- **P1-37 与 M06 合同张力**：保留幂等读透明重握手；仓库未拆分裸客户端与桥接层协议标识，不在 REQ-0319 内重开 P1-37。
- **UAT-05 证据**：r7 观测 `transparent_reinit`（幂等 `tools/list`）；非幂等写工具零重放由 `req0319-mcp-session-resilience` 单测与白名单合同覆盖，未在 Docker 中新增写工具臂。
- **二轮遗留 MAJOR/MINOR**：M4（SSE 握手竞态）、M5（POST 实际排队证据）、m1（返回值）已闭合（M4 含第 3 轮复核后的 pending 通知修正）；**M6（8s 长重载注入）、M7（读写差异化 Docker 臂）、m2（显式 `replaySafe` 元数据）仍为遗留**，不阻塞本地 Day-0 证据留存，但影响完整 S5 收口。
- **第 3 轮 Codex 只读复核（2026-12-28）**：0319 判定 S4.1 合理；UAT-01 绑定 generation/逐帧 SSE 与 `finally` 恢复已在 r10 闭合；M6 已在 r10（UAT-06）闭合；m2 显式 `replaySafe` + 缺 toolName fail-closed 已实现（提交 `840b62af4`，单测 42/42）；第二梯队 10 分钟混部压测 PASS（17,000 请求全 200、23 次合批重载、sentinel PASS）；剩余 **M7 写工具零重放 Docker 臂** 与 **UAT-MIP**（需专用 kscc Agent lane + MySQL 隔离栈，本轮 BLOCKED，基线 SEED_ONLY）。
- **未验证范围**：第二梯队高频混部压测、`UAT-MIP`（`mip linked`）仍 `NOT RUN`；REQ-0319 更新为 **S4.1（UAT 进行中）**，不宣称可上线。
- **本机 UAT 入口**：r8 已按仓库统一 **2C/4Gi** 档位取证（驱动 compose 叠加 `docker-compose.customer-stability.yml`，`HostConfig.Memory=4Gi`/`NanoCpus=2C` 已校验）；r6/r7 为未挂 overlay 的历史 `lean` 证据仍保留。

## 本地 Docker UAT 跑次链

| 跑次 | 结果 | 目的 |
| --- | --- | --- |
| [2026-12-27-local-docker](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker/report.md) | 4/6（03、02 FAIL） | 首次失败保留：03 同接口 429 单飞；02 同步停止/错误地址 |
| [r2](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r2/report.md) | 4/6（05、02 FAIL） | 驱动环境变量未透传、重启后 MCP 未就绪 |
| [r3](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r3/report.md) | 5/6（02 FAIL） | compose up 端口环境未透传导致健康检查超时 |
| [r4](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r4/report.md) | 6/6 | 首次全绿（SSE 仍共用会话） |
| [r5](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r5/report.md) | 5/6（03 FAIL） | 50 独立握手与 20 独立 SSE 通过；暴露 enabled-tables 并发丢写 |
| [r6](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r6/report.md) | **6/6 PASS** | 中间全绿证据（50 握手、20 SSE 20 通知、12 写 2 合批、SIGTERM 62 个 503） |
| [r7](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r7/report.md) | **6/6 PASS** | 最新证据（3 enabled-tables + 9 schema = 12 写、1 次合批、1 次物理重载、SIGTERM 50 个 503；B1/B2/M1/M3/m3 复验） |
| [r8](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-27-local-docker-r8/report.md) | **6/6 PASS** | **2C/4Gi 门禁档**；M4/M5/m1 修复复验：UAT-01 `bufferedRequestsReleased=30`、POST 503=0、20/20 SSE 通知；UAT-03 12 写 1 合批 1 物理重载；UAT-02 SIGTERM GET/POST `SERVICE_DRAINING` 60 样本 |
| [r9](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-r9/report.md) | **6/6 PASS** | **2C/4Gi**；镜像 `13ee93ca0`（含 SSE pending 通知/去重与索引校验修复）：UAT-01 30 POST 503=0 / `bufferedRequestsReleased=30` / 20/20 SSE；UAT-02 68 个 `SERVICE_DRAINING`；UAT-03 12 写 1 合批 1 物理重载 |
| [r10](../qa/uat/suites/req0319-reload-zero-disruption/runs/2026-12-28-local-docker-r10/report.md) | **7/7 PASS** | **2C/4Gi**；镜像 `3c0ba051f`：UAT-01 生成代次与 SSE 帧绑定；UAT-06 长重载准入超时负控 7/7 标准 503 + 恢复；UAT-03 12 写 2 合批 2 物理重载；UAT-02 66 个 `SERVICE_DRAINING` |
