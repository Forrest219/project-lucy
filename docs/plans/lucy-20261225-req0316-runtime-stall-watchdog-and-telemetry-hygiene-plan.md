# REQ-0316 Plan：运行时主线程防阻塞、Watchdog 止血与遥测口径清理

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 实施计划 Plan（运行时稳定性止血） |
| 稳定 ID | `REQ-0316` |
| 版本 | `v1.0` |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-26 隔离 Docker `lean` 2C/4Gi 实栈 UAT PASS：Day-0 与第二梯队 15 分钟混部压测全绿；≠ 可上线） |
| 授权边界 | 已获终稿确权（S2）与运行代码开发授权（S3，2026-12-25 委托人明示）。授权范围仅限本 Spec 闭口层级与配对 Plan：Watchdog 止血、主线程防阻塞、监听器清理、Prompt 兜底与遥测口径；不实施 REQ-0319／REQ-0318。发布取证／上线另需授权；UAT 须按测试台约定执行 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 对应 Spec | [REQ-0316 Spec](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md) |
| 对应 Backlog | [REQ-0316](../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) |
| 验收 | [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md) + 单元测试与故障注入回归（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`） |
| 目标版本 | `v0.44.3`（P0 紧急止血） |
| 独立终审 | [S2 独立终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-26-req0316-s5-closure-record.md) |
| 更新日期 | 2026-12-26 |

## 目标

面向 `v0.44.3` 紧急止血补丁，交付 6 项可独立验证、零 WebUI 表面变更的运行时修复：
1. 修复 `scripts/runtime/docker-entrypoint.sh:1357-1367` 中 `budget denied` 仍调用 `lucy_stop_webui_for_replace` 杀进程不拉起的致命状态机缺陷，并严格保持 `REQ-0317` 进程连续性黑盒契约。
2. 消除 `webui/server/trace/evidence.ts:958, 1003, 1267` 主线程同步 `dbstat` 全扫与大事务删除阻塞，并收敛 `auto_vacuum=INCREMENTAL` 迁移告警。
3. 为 `webui/server/proxy/ambiguity-catalog-share.ts` / `mcp-proxy.ts:8896, 13206` 的 `resolveAmbiguityCatalogForGuard` 补齐同代发布证明的 `verifyManagedContentFence` 校验复用，并将 `webui/server/proxy/acl.ts` 的 `policy_compile` 切片让出收紧至 `16ms`。
4. 通过 `onResponseCleanup` 统一注册器修复 `mcp-proxy.ts` 12+ 处 `ServerResponse` `close` 监听器泄漏（消除 `MaxListenersExceededWarning`），并为 `webui/server/runtime/diagnostic-collector.ts:138-144` 增加单飞收敛与 `SIGTERM → 3s → SIGKILL` 优雅超时阶梯。
5. 为 `mcp-proxy.ts:4091-4129` 的 `loadDataQaInstructions()` 增加版本化内建兜底模板（`source=builtin_fallback`）与可观测计数。
6. 将无会话 `GET /mcp 404` 探活/失活重连响应从 `webui/server/proxy/usage-classification.ts:255-299` 的 `defaultUsageConditionSql()` 业务用量统计中剥离，并保留独立 `mcp_get_404_total` 计数。

## 开工前置

1. 本 Spec 套件已完成 S2 终稿确权（见[终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md)），并取得委托人针对 `REQ-0316` 的明示 **S3 开发授权**。
2. 确认目标基线分支基于 `origin/main`（`0.44.2`），且工作区无未归档脏改动干扰回归测试。
3. 协同确认 `REQ-0317`（`ed58e5f6`，UAT 防 503 洗绿与进程连续性硬门禁）进展：本条所有新增 UAT 脚本须零违规通过 `npm run lint:uat-anti-greenwash` 并接入 `process-continuity-gate` / `stability-sentinel --mode=gate`。
4. 环境档位准备：遵循 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，Day-0 采用隔离 Docker `lean`（2C/2Gi 限额）+ 自建小批量 50k trace / 500 条行级策略夹具，严禁无故抬档至 `target-10k`。

## 浏览器验证

不适用：本需求不改变用户可见 WebUI 表面（仅修复运行时守护脚本、事件循环防阻塞、响应监听器清理、Prompt 兜底模板与遥测口径），无需浏览器验证。

## 实施分步

### Phase 1：Watchdog 预算状态机止血（G-01）
- 修改 `scripts/runtime/docker-entrypoint.sh:1357-1367` `budget denied` 分支：预算被拒时严禁调用 `lucy_stop_webui_for_replace` 发送 `SIGTERM`/`SIGKILL`，改为 `budget_denied_hold` 保留现存进程（保持 `processRunId` 不变）并输出结构化状态日志。
- 补齐冷却窗内自愈清零逻辑（`recovered_during_cooldown`）、冷却结束后的原子替换逻辑与连续替换失败熔断退出逻辑（`circuit_open_exit`），确保不破坏 `runtime-heartbeat.json` 与 `unclean_exit_detected` 写入契约。
- 新增 shell/集成故障注入测试，覆盖：`budget_denied_hold` 进程与 `processRunId` 存活验证、冷却期恢复验证、连续失活熔断退出验证。

### Phase 2：事件循环主线程防阻塞（G-02 & G-03）
- 重构 `webui/server/trace/evidence.ts`：移除热路径 `dbstat`（L958）同步查询，改为 `PRAGMA`/增量字节估算；将 `selectPurgeCandidates()`（L1003）与删除改造为带索引分页（`<= 200`）+ `setImmediate` 分片让出 + 单轮 `150ms` 时间预算。
- 收敛 `auto_vacuum != 2` 日志刷屏（24h 节流告警）并实现受控启动期迁移开关（默认 `< 512 MiB` 或显式开关）。
- 在 `webui/server/proxy/ambiguity-catalog-share.ts` 与 `mcp-proxy.ts:8896, 13206` 为 `resolveAmbiguityCatalogForGuard` 接入同代发布证明的 `verifyManagedContentFence` 校验复用（遵守 `REQ-0173` 无 TTL/mtime 纪律）；将 `webui/server/proxy/acl.ts` 的 `policy_compile` 让出片收紧至 `16ms` 并增加 `maxSliceMs` 因果诊断字段与 generation 校验。

### Phase 3：资源泄漏、兜底模板与遥测口径（G-04, G-05, G-06）
- 引入 `onResponseCleanup(res, fn)`（`WeakMap<ServerResponse, Set<CleanupFn>>`）统一响应清理注册器，收敛 `mcp-proxy.ts` 分散的 12+ 处 `res.once/on("close", ...)` 绑定。
- 为 `webui/server/runtime/diagnostic-collector.ts:138-144` 及调度入口增加单飞锁、最短冷却间隔（`30s`）与 `SIGTERM → 3s → SIGKILL` 超时阶梯。
- 为 `mcp-proxy.ts:4091-4129` `loadDataQaInstructions()` 补齐版本化内建兜底模板（`source=builtin_fallback`）与 `data_qa_instructions_fallback_total` 计数告警。
- 调整 `webui/server/proxy/usage-classification.ts:255-299` 的 `protocolConditionSql()` / `defaultUsageConditionSql()`（及 TS 分类），排除无会话 `GET /mcp 404` 探活噪声并保留 `access_log` 原始行与独立计数 `mcp_get_404_total`。

## 验收

1. **自动化单测与集成测试**：全部既有测试通过，且新增 Watchdog 状态机测试、`trace/evidence` 分片压测、`ServerResponse` 监听器计数测试（100 并发 SSE 连接监听器数量恒为 `1`）、`dataQaInstructions` 缺失回退测试、`usage-classification.test.ts` 回归单测全部通过。
2. **第一梯队 Day-0（隔离 Docker `lean` 2C/2Gi 栈）**：5–10 分钟快验 [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md) 核心用例 `UAT-0316-R0` + `UAT-0316-01`–`06`（含纯 MCP `mip local` 局部对照），全程挂接 `REQ-0317` `process-continuity-gate`。
3. **第二梯队 2C 受限容器混部压测**：在 `cpus=2` 限额下并发执行 trace 清理、策略编译与 50 路 MCP 请求持续 15 分钟，挂接 `stability-sentinel --mode=gate`，满足 `MaxListenersExceededWarning = 0`、`/api/internal/liveness-progress` P99 `< 150ms`、`budget denied` 杀进程次数 `= 0`、`processRunId` 恒定。

## 完成定义

- `SC-01`–`SC-08` 全部具备本机自动化与隔离 Docker 实栈 `runs/` 可复核证据，CI 与 `lint:uat-anti-greenwash` 全绿。
- 测试台 `INDEX.md` 与 `e2e-ledger.md` 同步登记 `PASS`。
- 发布说明中明确标注与 [2026-12-25 现场故障修复总纲](../roadmap/lucy-20261225-field-gap-remediation-program.md) 的 K8s 探针漂移核查门禁 `G-K8S-01`–`G-K8S-04`。
- 仅证明本条功能合同收口，不表示可上线或替代发布取证。

## 风险

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| `budget denied` 不杀进程后，真实死锁进程停留至冷却结束 | 冷却窗口内局部卡顿时间延长 | 配合总纲 K8s `/api/livez` 独立探活与连续替换失败 `circuit_open_exit` 熔断退出机制，避免超过 60s 悬空 |
| 启动期 `VACUUM` 在超大 `audit.sqlite`（>2GB）上耗时过长阻塞 `startupProbe` | 启动超时重启 | 默认仅在体积 `< 512 MiB` 或显式维护开关开启时执行，否则仅 24h 节流告警并走分批删除 |
| `policy_compile` 让出期间并发配置写入导致状态竞争 | 策略快照不一致 | 通过编译版本号（`generation`）校验，旧代次编译结果直接丢弃不覆盖新代次 |
| 排除 `GET /mcp 404` 后运维误以为客户端无会话失效 | 掩盖上游断连问题 | 保留 `access_log` 原始行与独立诊断指标 `mcp_get_404_total`，仅从业务用量口径剥离 |

## 与 REQ-0136 的验证边界（2026-12-27）

[异步持久化隔离](../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md)承接安全库与审计库同步写入、锁等待和投影积压的隔离。独立候选曾复现主线程文件写入等待和探活失败，尚不能据此给历史换代唯一归因。集成候选先核对两库写入与恢复，再以同一镜像执行冻结恢复、三次熔断、旧库、权限和混部，另留每笔真值、进程代次和探活全集。[AP-10](../qa/uat/suites/req0136-async-persistence-isolation/cases.md)的补充断言归 0136。原 v1.0 跑次仅对应其原候选，现值与历史证据保留。
