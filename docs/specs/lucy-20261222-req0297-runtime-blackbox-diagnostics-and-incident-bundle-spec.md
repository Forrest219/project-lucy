# 进程生命周期黑匣子、轻量入口访问日志与一键故障诊断包 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.3 |
| 需求 ID | REQ-0297 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 测试台 PASS WITH FINDINGS（2026-12-22，[跑次](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/runs/2026-12-22-req0297-uat/report.md)，[收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)）：lean RBDB-01–07 通过，真实浏览器复核诊断面板与诊断包导出通过；UAT 中修复心跳覆盖 `cleanExit`、访问日志路径为目录时 500、卡顿时徽标误报三处缺陷；宿主挂起记为卡顿观察项转 REQ-0303。提交前合规整改（v1.3）：黑匣子文件 I/O 改为 `node:fs/promises` 异步，正常退出遗言在排空循环前 `await`，崩溃路径尽力异步写入并由下次启动尸检兜底。代码在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`，待 PR 合入 `main` |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 关联缺陷 | `LUCY-010`（P1，入口反复 503 与进程更替未定性） |
| 关联需求 | `REQ-0296`（审计护栏与冷启动防阻塞）、`REQ-0235`（ops 证据库就绪） |
| 需求正文 | [REQ-0297 正文](../backlog/entries/REQ-0297-runtime-blackbox-diagnostics-and-incident-bundle.md) |
| 配对 Plan | [REQ-0297 Plan](../plans/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-plan.md) |
| UAT 套件 | [`UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/suite.md)（**PASS WITH FINDINGS**，[跑次](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/runs/2026-12-22-req0297-uat/report.md)） |
| S2 终审记录 | [2026-12-22 S2 独立终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md) |

## 交互合同

- 路由：/admin/audit
- 基准页：/admin/agents
- 一件事：当现场无法取得 K8s Pod Events 或 Nginx access log 时，Lucy 自身持久化进程心跳、退出遗言、重启尸检、轻量 HTTP 入口访问日志与事件循环卡顿抓拍，并提供受时间窗与并发护栏保护的一键故障诊断包导出。
- 状态：首访：展示最近一次进程启动/异常退出摘要与诊断包导出入口（默认最近 2 小时）；空：窗口内无异常退出、卡顿或访问日志时明确提示「当前窗口无异常记录」；加载：诊断包打包导出期间展示加载态且不阻塞正常业务请求；错误：超出最大导出时间窗（24 小时）返回 400，并发许可耗尽返回 503 与 `Retry-After`；0 条：诊断包中某子日志文件为空时仍打包并在 `manifest.json` 注明 0 条原因；成功：下载脱敏后的故障诊断包（有界缓冲组包，见 D4）（含心跳快照、因果日志、访问日志切片、事件循环卡顿记录与版本信息）；部分：若某只读源文件不可读或超大小截断，则在 `manifest.json` 显式标记 `truncated` 或 `missingFiles` 而不阻断整体导出。
- 主动作：保持「导出诊断包」为 action group 唯一 primary 主动作；本条不做完整 APM 链路追踪、不做外部日志采集代理、不暴露明文凭证。
- 决定信息：运维人员凭 `unclean_exit_detected` 的最后心跳时间、`rssMb`/`cgroupMemoryLimitMb`、在途路由、`event_loop_stall` 堆栈摘要及 `http-access.jsonl` 的 5xx/断开记录定性重启原因（内存逼近上限 vs 事件循环卡死 vs 收到 `SIGTERM`）。
- 术语：已登记（诊断包、心跳快照、退出遗言、访问日志、事件循环卡顿、脱敏）。
- 台账：无新台账
- 状态维度：窗口超限（400 `DIAGNOSTIC_RANGE_EXCEEDED`）、并发许可耗尽（503 `DIAGNOSTIC_EXPORT_BUSY`）、部分截断成功（200 `manifest.truncated: true`）与完整成功（200）互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/audit｜首访｜展示当前 `processRunId`、启动时间、上次异常退出标识与诊断包导出控件｜不依赖外部 K8s/Nginx 日志即可判断近期是否非正常重启
- E2｜/admin/audit｜空｜选定窗口内无 `unclean_exit_detected` 或 `event_loop_stall` 记录时显示空态说明｜不误报异常
- E3｜/admin/audit｜加载｜点击导出诊断包后展示打包中状态｜防止重复并发下载
- E4｜/admin/audit｜错误｜时间窗超过 24 小时返回 400，并发许可耗尽返回 503 与 `Retry-After`｜保留当前选择并提示稍后重试
- E5｜/admin/audit｜0 条｜某个子日志（如卡顿记录）为空时仍生成完整结构诊断包｜在 `manifest.json` 中显式标注条目数为 0
- E6｜/admin/audit｜成功｜返回 `lucy-incident-bundle-<ts>.tar.gz` 诊断包（有界缓冲组包）｜严格脱敏不含 token/cookie/SQL 参数值
- E7｜/admin/audit｜部分｜访问日志超过切片上限被截断时仍在 `manifest.json` 记录 `truncated: true` 与保留区间｜不因单文件过大导致导出失败
- E8｜/admin/audit｜主动作｜导出诊断包按钮（action group 唯一 primary）｜发起 `GET /api/admin/diagnostics/incident-bundle?hours=2`
- E9｜/admin/audit｜决定信息｜上次退出信号、最后心跳 RSS 与 cgroup 限额对比、在途高耗时请求路由、卡顿持续时长｜支撑无 K8s 权限下的根因定性

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `.ktx-ui/` 既有诊断目录体系下补齐四项无外部依赖的自包含黑匣子能力：（1）`runtime-heartbeat.json` 周期心跳快照 + `process_exit` 退出遗言 + 重启后 `unclean_exit_detected` 尸检（含 RSS 与 cgroup 内存限额对比）；（2）`.ktx-ui/http-access.jsonl` 全局 Fastify 轻量入口访问日志（24h / 20 MiB 轮转，严格脱敏，含 `clientAborted`/`hasSince`）；（3）`event_loop_stall`（>1,000ms）卡顿抓拍写入 `causal-diagnostics.jsonl`；（4）受时间窗与 `withHeavyWorkPermit`（扩展 `HeavyWorkClass` 新增 `"diagnostic_bundle"`）保护的 `GET /api/admin/diagnostics/incident-bundle` 只读一键导出接口及 `/admin/audit` 页内最小入口。
- 本条出口：SC-01–SC-07 全部通过，覆盖正常 `SIGTERM` 退出、模拟 `SIGKILL` 非正常退出启动尸检、访问日志轮转与脱敏、>1,000ms 事件循环卡顿捕获、一键诊断包有界导出与并发护栏。最低充分夹具档：`lean`（独立隔离 Docker Compose 栈，复用已有卷＋小批量自建并配置显式 cgroup 内存上限，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：接入外部 Prometheus/OTel/ELK 栈；采集 K8s 宿主机内核 `dmesg`；在访问日志中记录请求体或敏感鉴权头。
- 上线关系：本条收口不表示可上线。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对当前仓库代码）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/index.ts` | 全局搜索确认存在 **0** 个 Fastify `onResponse` 钩子，应用层未落盘轻量 HTTP 入口访问日志（含状态码、耗时、路由、`clientAborted`）。 |
| F-A2 | `webui/server/runtime/causal-diagnostics.ts` | 已有 `.ktx-ui/causal-diagnostics.jsonl`（保留 `24h`、上限 `10_000` 条 / `8 MiB`），但 `CausalDiagnosticKind` 仅含 `"role_save" \| "ktx_reload" \| "watchdog_event" \| "display_degraded" \| "probe_congestion" \| "policy_compile"`，缺少 `process_exit`、`unclean_exit_detected` 与 `event_loop_stall`。 |
| F-A3 | `webui/server/runtime/process-drain.ts:214` | 已监听 `process.on("SIGTERM", this.boundSignalHandler)` 执行排空，但退出前未同步落盘包含内存水位与在途请求的退出遗言。 |
| F-A4 | `webui/server/runtime/diagnostic-snapshot.ts`、`event-loop-delay.ts`、`heavy-work-capacity.ts` | 仓库已存在诊断快照、事件循环延迟监控与重任务并发许可模块，可直接复用扩展。 |

### B. 现场取证（Grade B — 2026-12-21 `forrest-20261221-2328-审计日志导出`）

- 现场交付环境无法提供 K8s Pod Events（无法直接查看 `OOMKilled` / `Liveness probe failed` / 驱逐事件）和 Nginx access log。
- 2026-12-21 `18:38`、`18:41`、`18:46–19:04` 多次重启中，部分窗口在 `access_log` 中无 `SERVICE_DRAINING` 记录，无法仅靠现有审计日志区分 `OOMKilled`、探针失活重启还是上游网关断开。
- 2026-12-21 `23:26:23` 无界 `GET /api/admin/audit` 返回 `502` 且随后发生进程重启，但缺少“重启前最后 10 秒哪个路由在途、RSS 占 cgroup 限额多少、是否出现 >1s 事件循环卡顿”的直接证据。

### C. 待验证假设（Grade C — 实施阶段实测确认）

- H1：不同容器运行时（cgroup v1 `/sys/fs/cgroup/memory/memory.limit_in_bytes` vs cgroup v2 `/sys/fs/cgroup/memory.max`）的限额读取兼容性与无限制值（如 `max` 或超大哨兵值）判定需在单测与容器实测中确认。

---

## 2. 第一性原理、范围边界与关键权衡

### 2.1 第一性原理

1. **自证清白原则（不依赖客户基础设施权限）**：交付到客户私有云/K8s 环境的产品，常常无法拿到宿主机日志、K8s Events 或外部 Nginx 日志。Lucy 必须在自身可写持久卷（`.ktx-ui/`）中保留**有界、脱敏、自轮转**的生命周期与入口访问黑匣子。
2. **先落盘后退出，重启即尸检**：正常退出（`SIGTERM`/`SIGINT`）在排空循环开始前以异步 I/O 写入并等待退出遗言落盘；未捕获异常（崩溃）路径尽力异步写入遗言，若进程在写入完成前退出（或遭 `SIGKILL`/`OOMKilled` 无法执行 JS 退出钩子），则依赖每 5–10 秒原子刷新的心跳快照，在下次启动时比对缺失退出遗言或 `cleanExit !== true` 的心跳并立即写入 `unclean_exit_detected`（v1.3）。

### 2.2 范围边界

- **In Scope**：
  - `.ktx-ui/runtime-heartbeat.json` 周期快照 + `process_exit` 退出遗言 + `unclean_exit_detected` 启动尸检（含 RSS 与 cgroup 限额）。
  - `.ktx-ui/http-access.jsonl` 全局 Fastify `onRequest`/`onResponse`/`onError` 轻量访问日志（24h / 20 MiB 轮转，严格脱敏）。
  - `event_loop_stall`（>1,000ms）事件循环卡顿抓拍写入 `causal-diagnostics.jsonl`。
  - 只读受护栏的 `GET /api/admin/diagnostics/incident-bundle?hours=2` 一键导出接口（及最小管理端入口）。
- **Out of Scope**：
  - 不记录 HTTP 请求体、响应体、Authorization/Cookie 明文或完整 SQL/查询参数值。
  - 不替代外部 APM 或集群级日志平台。
  - 不在本条实现审计查询护栏与冷启动分片（见 `REQ-0296`）。

### 2.3 关键设计权衡

| 编号 | 权衡问题 | 正式决策 |
| --- | --- | --- |
| D-Q1 | 心跳快照写入频率如何平衡“尸检精度”与“磁盘 IO”？ | 默认每 5–10s 原子写入（写 `.tmp` 后 `rename`）单文件 `runtime-heartbeat.json`（<4 KiB），开销极低且覆盖 OOM/卡死前最后几秒上下文。 |
| D-Q2 | `http-access.jsonl` 磁盘膨胀如何控制？ | 硬性双上限：保留 24h **且**单文件轮转上限 20 MiB（仅保留当前文件 + 1 个历史归档，总计 ≤40 MiB），达到阈值异步轮转；高频 `/api/livez` 仅记录非 200 异常避免刷爆日志。 |
| D-Q3 | 访问日志记录哪些 query 参数信息？ | 严禁落盘敏感 query 原值；仅记录安全结构元数据（如路由模板、`hasSince`、`hasUntil`、`writeStatus`、`includeSummary`、`limitBucket`），杜绝凭证或业务值泄露。 |
| D-Q4 | 一键诊断包导出本身会不会拖垮线上进程？ | 必须受时间窗上限（默认 2h，最大 24h）与 `withHeavyWorkPermit({ class: "diagnostic_bundle", ... })` 保护，且各子文件按条数/字节有上限后在内存组包（见 D4 内存上界）；单文件超切片上限时截断并标注 `manifest.truncated: true`。 |

---

## 3. 关键设计

### D1：扩展 `causal-diagnostics.jsonl`、`runtime-heartbeat.json` 与启动尸检

- **修改点**：`webui/server/runtime/causal-diagnostics.ts`、`webui/server/runtime/process-drain.ts` 及启动入口。
- **行为规则**：
  1. 扩展 `CausalDiagnosticKind` 新增 3 类事件：`"process_exit" | "unclean_exit_detected" | "event_loop_stall"`。
  2. **周期心跳（`.ktx-ui/runtime-heartbeat.json`）**：服务启动生成唯一 `processRunId`，每 5–10s 通过临时文件 + `rename` 原子写入：
     `{ processRunId, pid, startedAt, updatedAt, uptimeS, rssMb, heapUsedMb, cgroupMemoryLimitMb, eventLoopP99Ms, eventLoopMaxMs, inFlightRequests: [{ route, method, elapsedMs, hasSince? }], cleanExit: false }`。
     同时兼容读取 cgroup v2（`/sys/fs/cgroup/memory.max`）与 cgroup v1（`/sys/fs/cgroup/memory/memory.limit_in_bytes`），读不到或为 `max` 时置 `null`。
  3. **退出遗言（`process_exit`）**：在 `process-drain.ts` 的 `SIGTERM` / `SIGINT` 排空处理器中，于排空循环开始前**等待（`await`）**异步写入完成：以 `node:fs/promises` 向 `causal-diagnostics.jsonl` 追加 `process_exit`（含 `signal` / `reason`、`uptimeS`、`rssMb`、`cgroupMemoryLimitMb`、`inFlightCount`），并更新 `runtime-heartbeat.json` 的 `cleanExit: true`；写入遗言时停止周期心跳并等待在途心跳写完成，避免排空期间的心跳把 `cleanExit` 覆盖回 `false`（v1.2）。全部黑匣子文件 I/O（心跳、尸检、cgroup 限额读取、遗言）走 `node:fs/promises` 异步路径，以满足 `lint:server-sync-io` 对 `webui/server/**/*.ts` 零新增同步 I/O 的门禁；单次文件写失败仅吞错、不阻断排空（v1.3）。崩溃路径使用 `uncaughtExceptionMonitor`（仅记录，不替换 Node 默认的堆栈打印与退出码；`reason` 只记 `origin:错误类名`，不记 `error.message` 以免带出凭证），以尽力而为（fire-and-forget）方式异步触发遗言；进程若在写入落盘前退出，遗言可能缺失，此时由下次启动的 `unclean_exit_detected` 尸检按最后心跳兜底归因（v1.3）；`unhandledRejection` 在默认 throw 模式下经同一 monitor 记录。
  4. **启动尸检（`unclean_exit_detected`）**：下次启动若发现上一份 `runtime-heartbeat.json` 存在且 `cleanExit !== true`，立即向 `causal-diagnostics.jsonl` 写入 `unclean_exit_detected`，并将上一份心跳另存为 `.ktx-ui/runtime-heartbeat.prev.json`（新进程首个心跳会覆盖 `runtime-heartbeat.json`，`.prev` 保留完整 `inFlightRequests` 供诊断包取证）。因 `CausalDiagnosticEntry.evidence` 仅支持扁平原始值（`string | number | boolean | null`，最多 24 键、单字符串 ≤256 字符），完整 `inFlightRequests` 数组保留在 `runtime-heartbeat.json` 中，写入 `causal-diagnostics.jsonl` 的 `evidence` 时须展平为原始字段：`prevRunId`、`lastHeartbeatAt`、`lastRssMb`、`cgroupMemoryLimitMb`、`memoryUtilizationRatio`、`lastEventLoopMaxMs`、`inFlightCount`、`topInFlightRoute`、`topInFlightMethod`、`topInFlightElapsedMs`、`inFlightSummary`（紧凑白名单串 ≤256 字符），便于在无 K8s 事件下区分内存逼近上限与主线程卡死且不被 `sanitizeCausalEvidence` 丢弃。

### D2：全局 Fastify 轻量入口访问日志（`.ktx-ui/http-access.jsonl`）

- **修改点**：`webui/server/index.ts`（新增全局 `onRequest`/`onResponse`/`onError` 钩子，及内存态 `inFlightRequests` 注册表供 D1/D3 读取）；同进程 MCP 入口（`webui/server/proxy/mcp-proxy.ts`，`:7879`）同样登记 in-flight 并写同一访问日志，`route` 仅取已知路由集合（`/`、`/mcp`、`/livez`、`/readyz`、来源歧义确认路径），其余记 `<other>`，不落原始路径。
- **行为规则**：
  1. 每条记录采用单行 JSONL：`{ ts, processRunId, requestId, method, route, statusCode, durationMs, clientAborted, rssMb, hasSince?, hasUntil?, writeStatus?, includeSummary? }`。
  2. `/api/livez` 仅在 `statusCode !== 200` 或 `durationMs >= 200` 时落盘，避免健康探针噪音淹没业务请求。
  3. 严格脱敏：严禁记录 `Authorization`、`Cookie`、`Set-Cookie`、请求体、响应体及任意非白名单 query 参数值。
  4. `clientAborted` 通过监听 `reply.raw.on("close")` 且 `!reply.raw.writableEnded` 准确标记客户端提前断开（如 Nginx 502/504 超时断开）。
  5. 双重轮转：保留 24h，单文件达 20 MiB 自动轮转至 `.1` 并丢弃更旧文件（总磁盘占用封顶 ≤40 MiB）；写入采用异步缓冲刷盘（每 200ms 或缓冲达 64 KiB 批量追加一次；轮转/保留检查最多 30s 一次或预计超出 20 MiB 时立即检查；单批可使单文件超出 20 MiB 至多一批），排队字节（缓冲＋待写）封顶 8 MiB，超出即丢弃并计 `dropped`；磁盘异常时仅计数 `writeErrors`，两者均在 `runtime-summary` 与 `manifest.json` 透出，绝不阻塞或崩溃主业务。

### D3：`event_loop_stall` 事件循环卡顿抓拍

- **修改点**：基于 `webui/server/runtime/event-loop-delay.ts` 增加卡顿检测定时器。
- **行为规则**：
  1. 当单次事件循环延迟超过阈值（默认 `1,000ms`，环境变量 `LUCY_EVENT_LOOP_STALL_THRESHOLD_MS` 可调）时，向 `causal-diagnostics.jsonl` 写入 `event_loop_stall`，其 `evidence` 遵循扁平原始值约束，记录 `stallMs`、`rssMb`、`cgroupMemoryLimitMb`、`inFlightCount`、`topInFlightRoute`、`topInFlightMethod`、`topInFlightElapsedMs`、`inFlightSummary`（≤256 字符）与 `suppressedCount`（v1.1：不记录活动阶段标签，阶段信息由在途路由摘要承担；v1.3：检测回调以异步方式读取 `cgroupMemoryLimitMb`，冷却计数与时间戳在首次 `await` 前同步更新，并发触发仍正确合并）。
  2. 增加防风暴冷却时间（默认 10s 合并同类连续卡顿并记录 `suppressedCount`），避免持续卡死期间打爆 `causal-diagnostics.jsonl`。

### D4：受护栏的一键故障诊断包导出（`GET /api/admin/diagnostics/incident-bundle`）

- **修改点**：新增管理端只读路由（仅限管理员角色），前端最小入口复用既有 `/admin/audit` 页内面板（不新增路由或导航项）。
- **行为规则**：
  1. 查询参数 `hours`（默认 `2`，允许 `1..24`，超限返回 `400 DIAGNOSTIC_RANGE_EXCEEDED`）。
  2. 在 `webui/server/runtime/heavy-work-capacity.ts` 扩展 `HeavyWorkClass`（及 `CLASS_ORDER`）新增 `"diagnostic_bundle"`，以标准对象签名 `withHeavyWorkPermit({ class: "diagnostic_bundle", identity, deadlineMs, signal, run })` 限流；路由层捕获 `WorkloadCapacityBusyError` 映射为 `503 DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`。
  3. 打包以下脱敏内容（有界缓冲：各子文件先按上限读入内存，再组 ustar tar 并 gzip 一次性返回；委托人 2026-12-22 确认以有界缓冲替代 v1.0 的流式打包）：
     - `manifest.json`（版本/SHA、时间窗、各文件条目数、`truncated`、`missingFiles`、当前 `memory`/`uptime` 摘要）
     - `runtime-heartbeat.json` 与（若存在）`runtime-heartbeat.prev.json`
     - `causal-diagnostics.slice.jsonl`（窗口内事件，含 `process_exit`/`unclean_exit_detected`/`event_loop_stall`；至多 10,000 条，超出标 `truncated`）
     - `http-access.slice.jsonl`（窗口内访问日志切片，默认上限 8 MiB、保留最新，环境变量 `LUCY_INCIDENT_BUNDLE_ACCESS_SLICE_MAX_BYTES` 可调；读取时边读边淘汰最旧行，峰值约为上限本身）
     - `config-audit-summary.json`（窗口内含 `failed`/`pending`/`rolled_back` 在内的配置写入摘要，最近非 committed 记录至多 200 条，含脱敏 `errorReason`）
  4. 全程只读、零修改运行态状态，禁止打包 `.env`、证书、SQLite 全量原库或未脱敏密钥。
  5. **内存上界**：单次导出峰值约为「访问切片上限（8 MiB）＋因果切片（≤10,000 条，每条证据 ≤24 键×256 字符）＋配置审计摘要（≤200 条）」的约 2–3 倍（原始内容、tar、gzip 三份并存）；`diagnostic_bundle` 类许可同时只允许 1 个导出，第二个返回 `503 DIAGNOSTIC_EXPORT_BUSY`。
  6. **运行摘要**：`GET /api/admin/diagnostics/runtime-summary?hours=`（同权限、同 `hours` 校验）返回 `processRunId`、`startedAt`、`uptimeS`、窗口、`lastUncleanExit`、`lastProcessExit`、`eventLoopStalls{count,maxStallMs,latestAt}`、`accessLog{entries5xx,clientAborted,writeErrors,dropped}`，供 `/admin/audit` 页内面板展示，不打包、不占 `diagnostic_bundle` 许可。
  7. **许可池权衡**：`diagnostic_bundle` 与 `audit_summary` 共用 `HEAVY_MAX_RUNNING_TOTAL=2` 全局重任务池；排障导出可能与审计汇总或其他重任务互相让位并返回 503（带 `Retry-After`），以此换取全局 CPU/内存上限不被突破。

## 核心流程（伪代码）

```text
# D1: 启动尸检与心跳
function initRuntimeBlackbox(ktxUiDir):
  prev = tryReadJson(path.join(ktxUiDir, "runtime-heartbeat.json"))
  if prev && prev.cleanExit !== true:
    appendCausalDiagnostic({
      kind: "unclean_exit_detected",
      evidence: {
        prevRunId: prev.processRunId,
        lastHeartbeatAt: prev.updatedAt,
        lastRssMb: prev.rssMb,
        cgroupMemoryLimitMb: prev.cgroupMemoryLimitMb,
        lastEventLoopMaxMs: prev.eventLoopMaxMs,
        ...flattenInFlightForCausalEvidence(prev.inFlightRequests)
      }
    })
  const runId = randomUUID()
  writeHeartbeatAtomic({ processRunId: runId, cleanExit: false, ...sampleRuntime() })
  setInterval(() => writeHeartbeatAtomic(sampleRuntime(runId, inFlightMap)), 5000).unref()

async function onProcessExitSignal(signalOrReason):
  # SIGTERM/SIGINT: awaited inside process-drain before the drain loop starts
  await appendCausalDiagnostic({ kind: "process_exit", reason: signalOrReason, ...sampleRuntime() })
  await writeHeartbeatAtomic({ ...sampleRuntime(), cleanExit: true })

# crash path (uncaughtExceptionMonitor): best-effort async fire-and-forget;
# if the write does not land before the process dies, the next start's
# startup autopsy reports unclean_exit_detected from the last heartbeat

# D2: Fastify 轻量访问日志钩子
app.addHook("onRequest", (req) => {
  req._diagStart = performance.now()
  inFlightMap.set(req.id, sanitizeInFlightMeta(req))
})
app.addHook("onResponse", (req, reply) => {
  const durationMs = performance.now() - req._diagStart
  inFlightMap.delete(req.id)
  if req.routeOptions.url === "/api/livez" && reply.statusCode === 200 && durationMs < 200:
    return
  accessLogRing.write(buildSanitizedAccessEntry(req, reply, durationMs))
})

# D3: 事件循环卡顿抓拍
if stallMs >= STALL_THRESHOLD_MS && (now - lastStallLogAt >= 10_000):
  appendCausalDiagnostic({
    kind: "event_loop_stall",
    evidence: { stallMs, suppressedCount, ...flattenInFlightForCausalEvidence(snapshotInFlight()) }
  })

# D4: 一键诊断包导出
function handleIncidentBundle(req, reply):
  hours = parseHours(req.query.hours, default: 2, min: 1, max: 24)
  if invalid: return errorEnvelope(400, "DIAGNOSTIC_RANGE_EXCEEDED", { maxHours: 24 })
  try:
    return await withHeavyWorkPermit({
      class: "diagnostic_bundle",
      identity: trustedActorFromRequest(req).actorId,
      signal: req.abortSignal,
      run: () => assembleBoundedIncidentBundleTarGz(hours)  # 有界缓冲，见 D4.5
    })
  catch err:
    if err instanceof WorkloadCapacityBusyError:
      return errorEnvelope(503, "DIAGNOSTIC_EXPORT_BUSY", { retryAfterSeconds: 3 }, headers: { "Retry-After": "3" })
    throw err
```

## 4. 验收标准

| 编号 | 维度 | 验收标准 |
| --- | --- | --- |
| SC-01 | 退出遗言 | 向进程发送 `SIGTERM` 后，排空循环开始前等待异步写入完成：`causal-diagnostics.jsonl` 记录 `process_exit` 且 `runtime-heartbeat.json` 标记 `cleanExit: true`（崩溃路径尽力异步写入，缺失时由 SC-02 尸检兜底，v1.3）。 |
| SC-02 | 启动尸检 | 模拟进程在 `cleanExit: false` 下被 `SIGKILL` 后重启，启动时自动写入 `unclean_exit_detected`，含上一进程的 `rssMb`、`cgroupMemoryLimitMb`、`lastInFlightRequests` 与 `lastHeartbeatAt`。 |
| SC-03 | 访问日志 | 请求管理端与 MCP 接口后 `.ktx-ui/http-access.jsonl` 写入脱敏单行 JSONL，正确标记 `statusCode`/`durationMs`/`clientAborted`/`hasSince`，且不包含 `Authorization`/`Cookie`/请求体/非白名单 query 原值；正常快速的 `/api/livez` 不刷屏。 |
| SC-04 | 日志轮转 | 写入超 20 MiB 或超 24h 后自动触发轮转，总占用不超过上限（≤40 MiB），磁盘写失败不导致主进程崩溃。 |
| SC-05 | 卡顿抓拍 | 人工注入 >1,200ms 同步阻塞后，`causal-diagnostics.jsonl` 自动生成 `event_loop_stall` 记录（含 `stallMs` 与在途请求快照）；连续阻塞触发冷却合并。 |
| SC-06 | 诊断包导出 | 管理员调用 `GET /api/admin/diagnostics/incident-bundle?hours=2` 成功下载诊断包（有界缓冲组包），内含 `manifest.json`、心跳、因果切片、访问切片与配置审计摘要；非管理员访问返回 403。 |
| SC-07 | 导出护栏 | `hours > 24` 返回 `400 DIAGNOSTIC_RANGE_EXCEEDED`；并发超限返回 `503 DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`；单文件超切片上限时正常返回并在 `manifest.json` 标 `truncated: true`。 |

---

## 5. SC → 任务 → 证据追踪

| SC | 任务 | 单测/集成证据 |
| --- | --- | --- |
| SC-01 | T1（`process_exit` 退出遗言） | `runtime-blackbox.test.ts` |
| SC-02 | T1（心跳原子写 + `unclean_exit_detected` 尸检 + cgroup v1/v2 兼容） | `runtime-blackbox.test.ts` |
| SC-03 | T2（Fastify 全局访问日志钩子 + 脱敏白名单 + `clientAborted`） | `http-access-log.test.ts` |
| SC-04 | T2（24h / 20 MiB 轮转 + 异常容错） | `http-access-log.test.ts` |
| SC-05 | T3（`event_loop_stall` 检测与冷却） | `event-loop-stall-capture.test.ts` |
| SC-06 | T4（一键诊断包有界导出 + 权限校验） | `incident-bundle.test.ts` |
| SC-07 | T4（时间窗上限 + permit + 截断清单） | `incident-bundle.test.ts` |

---

## 6. 风险与门禁

| 风险 | 影响 | 缓解措施与门禁 |
| --- | --- | --- |
| 访问日志或诊断包意外泄露令牌/凭证/敏感业务值 | P0 安全事故 | 白名单字段序列化（严禁全量 dump headers/query/body）；单测断言包含敏感头请求在落盘与导出包中零出现。 |
| 访问日志高频磁盘 IO 影响请求延迟 | 性能退化 | 批量异步刷盘（200ms／64 KiB）、轮转检查节流、排队字节 8 MiB 封顶后丢弃计数、忽略正常快速的 `/api/livez`、20 MiB 上限轮转、写失败降级仅做内部计数。 |
| 诊断包导出占用过多内存 | 排障操作反向触发 OOM | 有界缓冲组包：各子文件条数/字节封顶（D4.5），受 `hours<=24`、字节切片上限与 `withHeavyWorkPermit`（同类并发 1）三重约束；SC-06 UAT 记录导出期间 RSS 增量。 |
| 心跳 `rename` 与读端并发竞态 | 尸检读取失败 | 原子写入（写 `.tmp` 后 `rename`），启动读取异常时记录诊断告警不阻塞服务启动。 |
| 崩溃路径异步遗言在进程退出前未落盘 | 单次崩溃缺少 `process_exit` 遗言 | 正常 `SIGTERM`/`SIGINT` 在排空循环前 `await` 遗言写完成；崩溃路径尽力异步写入，若丢失由下次启动的 `unclean_exit_detected` 尸检按最后心跳兜底归因（SC-02）；心跳每 5s 原子刷新以缩小证据窗口（v1.3）。 |

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 遭遇 502/503 后无法在应用侧追踪客户端断开与服务重启前现场 | 不改变问数接口与响应；异步轻量日志开销极低，不影响问数体验 | `＝` | `SC-03`、`SC-04`（异步写、异常不崩、未改 MCP 协议） | — |
| P2 治理方 | 配置变更与服务重启的因果关系难以从现有界面核对 | 诊断包内附带含失败态的配置审计摘要，辅助与管理员对齐变更时间线 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-06`；未改权限模型或语义层口径 | — |
| P3 运维方 | 无 K8s Pod Events 与 Nginx access log 时，进程重启原因长期处于“未定性”黑盒状态 | 通过心跳、退出遗言、启动尸检、访问日志、卡顿抓拍与一键诊断包，直接在 Lucy 内完成重启归因与现场取证 | `P3·运行观察面 ↑／P3·交付运维面 ↑` | `SC-01`–`SC-07`；不依赖外部集群权限 | — |
| P4 管理层 | 故障复盘周期长、根因反复未定性 | 缩短故障定性周期，概览与业务指标口径无变化 | `＝` | 未触碰概览指标与报告口径 | — |

---

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「诊断包」「心跳快照」「访问日志」「脱敏」等既有运维术语；`process_exit`、`unclean_exit_detected`、`event_loop_stall`、`DIAGNOSTIC_RANGE_EXCEEDED`、`DIAGNOSTIC_EXPORT_BUSY` 为接口与日志机器字段）。

---

## 9. 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.3` | `2026-12-22` | 提交 PR 前合规整改（契约语义不变）：`lint:server-sync-io` 门禁要求 `webui/server/**/*.ts` 零新增同步 I/O，故 D1 退出遗言、心跳/尸检与 cgroup 限额读取改为 `node:fs/promises` 异步实现；`SIGTERM`/`SIGINT` 遗言在 `process-drain` 排空循环前 `await` 完成，并等待在途心跳写完成后再写 `cleanExit:true`；`uncaughtExceptionMonitor` 崩溃路径改为尽力异步 fire-and-forget，若未落盘由下次启动 `unclean_exit_detected` 尸检兜底（SC-01/SC-02 语义与 UAT 结论不变）；D3 卡顿抓拍改为异步读取 cgroup 限额且冷却状态在首次 `await` 前同步更新；核心流程伪代码同步为 `async`。 |
| `v1.2` | `2026-12-22` | S3→S4→S5：同日实施完成进入 UAT（S4），lean／真实浏览器跑次判 PASS WITH FINDINGS 后收口（S5），见 [收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)。UAT 中修订（缺陷修复，契约不变）：有卡顿记录时诊断面板徽标改为「有卡顿记录」、空态仅在无异常退出且无卡顿时显示（E2）；退出遗言写入后停止周期心跳（RBDB-01 实测排空 20s 内心跳曾把 `cleanExit:true` 覆盖回 `false` 致误报尸检）；访问日志路径被占为目录等非常规文件时，`runtime-summary` 与诊断包读取跳过该文件而非返回 500（RBDB-04 写入故障演练）。 |
| `v1.1` | `2026-12-22` | S3 实施中修订（委托人 2026-12-22 确认）：D4 由流式打包改为有界缓冲组包并写明内存上界（D4.5）；新增 `runtime-heartbeat.prev.json` 留存上一份心跳；崩溃路径改用 `uncaughtExceptionMonitor` 且不记 `error.message`；访问日志覆盖同进程 MCP 入口并限定路由集合；访问日志批量刷盘与 8 MiB 排队封顶（`dropped` 计数）；新增 `runtime-summary` 只读端点（D4.6）；记录 `diagnostic_bundle` 与 `audit_summary` 共用重任务池的权衡（D4.7）；访问日志在客户端先断开时由连接关闭事件结算（`clientAborted: true`，在途表同步清理），未匹配路由记 `<unmatched>`；D3 不记录活动阶段标签。阶段仍为 S3。 |
| `v1.0` | `2026-12-22` | 委托人明示授予 S3 开发授权（S2→S3）：按配对 Plan T1–T5 在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` 实施；版本号不变；UAT NOT RUN；≠ 可上线。 |
| `v1.0` | `2026-12-22` | 完成 S2 独立终审（[终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md)）：闭环 `S2-F01`–`S2-F05`（对齐 `HeavyWorkClass` 新增 `"diagnostic_bundle"` 与 `withHeavyWorkPermit` 对象签名及 `WorkloadCapacityBusyError → 503 DIAGNOSTIC_EXPORT_BUSY` 映射；明确 `causal-diagnostics.jsonl` 扁平原始值展平规则避免 `sanitizeCausalEvidence` 静默丢弃；修正 D4 路由表述为 `/admin/audit` 页内入口；补齐闭口层级夹具档与 `scale-baseline.md` §0 引用；补全 Backlog 正文与三台账勾连），正式推进至 `S2`（终稿已确权）。 |
| `v1.0-draft` | `2026-12-22` | 初版正式 Spec：基于 `LUCY-010` 2026-12-21 现网无法取得 K8s Pod Events / Nginx access log 的痛点与源码核查，制定进程心跳/遗言/尸检、轻量访问日志、事件循环卡顿抓拍与一键故障诊断包设计方案。 |
