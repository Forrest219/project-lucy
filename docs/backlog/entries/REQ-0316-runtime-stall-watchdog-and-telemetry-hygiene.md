# REQ-0316：运行时主线程防阻塞、Watchdog 止血与遥测口径清理

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0316` |
| 阶段 | `S4.2`（[v1.1 拆分与复验](../../reviews/2026-12-27-req0316-split-and-0310-handoff.md)） |
| 优先级 | P0（紧急止血，目标版本 `v0.44.3`） |
| 领域 | 运行时稳定性 / Watchdog 守护 / 事件循环治理 / 遥测口径 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| Spec | [REQ-0316 Spec](../../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)（v1.1，S4.2） |
| Plan | [REQ-0316 Plan](../../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md)（v1.1，S4.2） |
| UAT 套件 | [`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`](../../qa/uat/suites/req0316-runtime-stall-watchdog/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../../roadmap/lucy-20261225-field-gap-remediation-program.md) |
| 独立终审 | [S2 独立终审记录](../../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 创建日期 | 2026-12-25 |

## 背景与现场证据

结合 `20-现场故障与取证` 与 `证据/运维取证-20261225/`（`container-7.log`、`container-8.log`、`cgroup.txt`、`describe-pod.txt`、`docker-entrypoint.sh`）的交叉取证，以及与 `origin/main`（`0.44.2`）源码核对，确认当前线上仍存在 5 类高危运行时止血缺口：

1. **Watchdog `budget denied` 杀进程不拉起缺陷（导致 111–116s 断流与 Kubelet `Exit 143`）**：
   - `container-7.log`（`Restart Count: 8`）于 `11:25:33.794` 尚以 `0.479ms` 正常响应 `/api/internal/liveness-progress`，`11:25:34.312` 触发 `[trace-evidence] purge skips incremental_vacuum`，7.58s 后（`11:25:41.889`）Watchdog 判定 `budget denied reason=confirmed_stall`，却在 `scripts/runtime/docker-entrypoint.sh:1357-1367` 的 `else` 分支仍对 WebUI 执行 `lucy_stop_webui_for_replace`（`TERM` → `KILL`）并置 `cooling=1` 且不启动替代进程；精确 60.0s 后（`11:26:47.134`）Kubelet 探针连续失败触发 `SIGTERM`（`Exit Code: 143`）。该逻辑在 `0.44.2` 主干仍原样存在。
   - `cgroup.txt` 已排除 OOM（`oom=0`、`oom_kill=0`、`memory.peak=1132MB` vs `2Gi`），但确认 2C 限额下存在 `6.15%` CPU 节流（`nr_throttled=2778/45155`，累计 `389.4s`）。
2. **`trace/evidence.ts` 主线程同步扫描触发事件循环假死**：
   - `webui/server/trace/evidence.ts:958, 1003, 1267` 的 `purgeTraceEvidence()` 在 Node 主线程同步执行 `SELECT COALESCE(SUM(pgsize), 0) FROM dbstat WHERE name IN (...)` 及 `selectPurgeCandidates()`（`GROUP BY` + 逐条 `COUNT(*)`），且存量 `audit.sqlite` 未迁移至 `auto_vacuum=INCREMENTAL`。
   - A/B 对照：`container-8.log`（45 分钟 6,920 行）期间 `purge skips incremental_vacuum: 0`，对应 `confirmed_stall: 0`、`webui-replace: 0`、`503: 0`。
3. **热路径同步计算与资源泄漏**：
   - MJ `0.44.2` 现场 12h 出现 31 次 `confirmed_stall`+`KILL`，`policy_compile` 峰值 `13,410.6ms`（虽已有 `policy-compile-coalescer.ts` 与 `acl.ts` `<= 100ms` 切片，但在 2C CPU 节流下仍易触发 stall）；`resolveAmbiguityCatalogForGuard`（`webui/server/proxy/mcp-proxy.ts:8896, 13206` 与 `webui/server/proxy/ambiguity-catalog-share.ts`）缺少同代发布证明的 `verifyManagedContentFence` 校验复用。
   - `container-7.log` 出现 49 次、`container-8.log` 出现 27 次 `MaxListenersExceededWarning: 11 close listeners added to [ServerResponse]`（`mcp-proxy.ts` 存在 12+ 处分散 `res.once("close")` / `res.on("close")` 绑定）；`webui/server/runtime/diagnostic-collector.ts:138-144` 超时直接向进程组发送 `SIGKILL` 且缺少单飞收敛（c7 11 次运行，c8 184 次运行含 1 次 `SIGKILL`）。
4. **Prompt 装配退化**：
   - `LUCY-046` 现场出现 `dataQaInstructions` `source=missing`（长度 0，`webui/server/proxy/mcp-proxy.ts:4091-4129`），缺少内建兜底模板。
5. **遥测与用量口径污染**：
   - `X-01` 现场客户端探活/重连产生的 `GET /mcp 404` 污染 `defaultUsageConditionSql()`（`webui/server/proxy/usage-classification.ts:255-299`），虚高错误率与请求统计。

## 范围界定

- **纳入本条（`v0.44.3` P0 紧急止血）**：
  1. 修复 `scripts/runtime/docker-entrypoint.sh:1357-1367` `budget denied` 分支语义（拒绝预算即禁止杀进程；增加受控自愈/熔断逃生阀与结构化告警，严格保持 `REQ-0317` 黑盒心跳与 `unclean_exit_detected` 契约）。
  2. 治理 `webui/server/trace/evidence.ts` 主线程阻塞（拆批/让出事件循环、避免热路径全表 `dbstat`、安全迁移 `auto_vacuum=INCREMENTAL`）。
  3. 治理 `resolveAmbiguityCatalogForGuard` 严格校验（同代复用转 [REQ-0327](REQ-0327-catalog-fence-proof-and-reuse.md)）、`policy_compile` 更细粒度分片让出（`<= 16ms`）、`ServerResponse` `close` 监听器泄漏及 `diagnostic-collector` 单飞与优雅超时阶梯。
  4. 为 `dataQaInstructions` 增加可观测内建兜底模板与启动自检告警。
  5. 净化 `GET /mcp 404` 遥测与用量统计口径（`webui/server/proxy/usage-classification.ts`）。
- **明确排除（已拆出至独立 REQ / Roadmap）**：
  - UAT 防 503 洗绿与进程连续性硬门禁 → 见 `REQ-0317`（`ed58e5f6`，S2 工程门禁，本条 UAT 须接入其连续性门禁与静态防回潮检查）。
  - `EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING` `503` 无损重载与会话自愈 → 见 [REQ-0319](REQ-0319-reload-zero-disruption-and-session-resilience.md)（`v0.45.0`）。
  - 大明细异步导出、响应压缩与令牌级并发隔离 → 见 [REQ-0318](REQ-0318-async-detail-export-and-concurrency-isolation.md)（`v0.46.0`）。
  - K8s/Helm 探针漂移（`/api/health` → `/api/livez` + `/api/readyz`）与 `initContainers` 版本对齐 → 见 [现场故障修复总纲](../../roadmap/lucy-20261225-field-gap-remediation-program.md)。

## 预期收益

- 消除 Watchdog `budget denied` 导致的 60–116s 无替代进程断流与非预期 Pod `Exit 143` 重启。
- 将 `trace-evidence` 清理与 `policy_compile` 单次事件循环阻塞压至 `< 50ms`，显著降低 `confirmed_stall` 触发率。
- 消除 `ServerResponse` `MaxListenersExceededWarning` 泄漏与 `GET /mcp 404` 用量口径污染。
