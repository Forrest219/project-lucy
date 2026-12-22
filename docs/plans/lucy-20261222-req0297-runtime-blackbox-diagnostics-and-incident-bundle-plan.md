# 进程生命周期黑匣子、轻量入口访问日志与一键故障诊断包 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.2 |
| 稳定 ID | REQ-0297 |
| 阶段 | S5 |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 状态 | S5｜v1.2（配对 Spec [v1.3](../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md)） 测试台 PASS WITH FINDINGS（2026-12-22，[跑次](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/runs/2026-12-22-req0297-uat/report.md)，[收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md)）：lean RBDB-01–07 通过，真实浏览器复核诊断面板与诊断包导出通过；UAT 中修复心跳覆盖 `cleanExit`、访问日志路径为目录时 500、卡顿时徽标误报三处缺陷；宿主挂起记为卡顿观察项转 REQ-0303。提交前合规整改（Spec v1.3）：黑匣子文件 I/O 改为异步，正常退出遗言在排空循环前 `await`，崩溃路径尽力异步写入并由下次启动尸检兜底。代码在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`，待 PR 合入 `main` |
| 授权边界 | 2026-12-22 委托人明示授予 S3 开发授权，授权范围为本 Plan T1–T5（开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`）；授权范围外的运行态改动仍须另行授权；严格遵守不采集明文凭证/请求体/响应体、不依赖外部 K8s/APM 栈、不修改只读导出外的运行态状态；≠ 可上线 |
| 验收 | Spec SC-01–SC-07（`SIGTERM` 在排空循环前等待异步落盘 `process_exit` 与 `cleanExit: true`（崩溃路径尽力异步写入，缺失由重启尸检兜底）、`SIGKILL` 重启后自动写入 `unclean_exit_detected` 含 RSS/cgroup 限额/展平在途请求摘要、`.ktx-ui/http-access.jsonl` 轻量脱敏访问日志与 24h/20 MiB 双上限轮转及异常不崩、>1,000ms `event_loop_stall` 抓拍与 10s 冷却、`GET /api/admin/diagnostics/incident-bundle` 管理员有界导出及 403/400/503/截断护栏）；S3 后按本 Plan T1–T5 及 `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`（夹具档 `lean`）执行 |
| 主 Spec | [REQ-0297 Spec](../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) |
| 关联 | [REQ-0297 正文](../backlog/entries/REQ-0297-runtime-blackbox-diagnostics-and-incident-bundle.md) · [`UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/suite.md) · [S2 终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md) · 关联缺陷 `LUCY-010` · 姊妹需求 [REQ-0296 Spec](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) |

## 目标

解决客户私有云/K8s 现场无法提供 K8s Pod Events 与 Nginx access log 导致进程重启长期“未定性”的排障盲区，在 `.ktx-ui/` 既有诊断目录体系下建设自包含、有界轮转、严格脱敏的进程黑匣子（周期心跳 + 退出遗言 + 启动尸检）、轻量全局 HTTP 访问日志、事件循环卡顿抓拍，以及受时间窗与并发许可保护的一键故障诊断包有界导出能力。

## 开工前置

1. **S1 → S2 评审与终稿确权（已完成）**：2026-12-22 完成 S2 独立终审（[终审报告](../reviews/2026-12-22-req0296-req0297-s2-final-review.md)），全部发现已闭环并推进至 `S2`。
2. **S3 开发授权（已获得）**：2026-12-22 委托人明示授予 S3 开发授权，授权范围为本 Plan T1–T5，在开发分支 `feat/req-0296-0297-audit-guardrails-blackbox` 实施。
3. **安全脱敏红线核对**：开工前冻结 `http-access.jsonl` 与 `incident-bundle` 允许落盘的白名单字段集合，明确禁止序列化 `Authorization`、`Cookie`、`Set-Cookie`、请求体、响应体、非白名单 query 原值、`.env`、证书与全量 SQLite 原库。
4. **UAT 环境与夹具**：S3 实施完成后按 `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE` 在最低充分夹具档 `lean`（水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）+ Docker Compose（支持受控 `SIGTERM`/`SIGKILL` 与卡顿注入）+ 真实 Chrome `1920×1080` 下实跑 `RBDB-R0` 与 `RBDB-01`–`RBDB-07`。

## 1. 实施策略与波次划分

本需求拆分为 **3 个顺序波次（5 个原子任务 T1–T5）**，按“生命周期黑匣子与访问日志采集底座 → 卡顿抓拍与一键诊断包导出 → WebUI 入口与全链路验证”的顺序推进。

> **阶段门禁声明**：2026-12-22 委托人明示授予 `S3` 开发授权，以下 T1–T5 已获授权实施；授权范围外的运行态改动仍须另行授权。

### Wave 1：生命周期黑匣子与轻量入口访问日志底座（T1、T2）

#### T1：扩展 `causal-diagnostics.jsonl`、`runtime-heartbeat.json` 原子心跳、退出遗言与启动尸检
- **归属文件**：
  - `webui/server/runtime/causal-diagnostics.ts`
  - `webui/server/runtime/process-drain.ts`
  - 启动初始化入口及新增心跳/cgroup 辅助模块
  - 新增单测：`webui/server/__tests__/runtime-blackbox.test.ts`
- **关键改动**：
  1. 扩展 `CausalDiagnosticKind`，新增 `"process_exit" | "unclean_exit_detected" | "event_loop_stall"`。
  2. 实现 cgroup v2（`/sys/fs/cgroup/memory.max`）与 cgroup v1（`/sys/fs/cgroup/memory/memory.limit_in_bytes`）兼容读取（`max` 或哨兵超大值归为 `null`），每 5–10s 以 `.tmp` + `rename` 原子写入 `.ktx-ui/runtime-heartbeat.json`（含 `processRunId`、`pid`、`startedAt`、`updatedAt`、`uptimeS`、`rssMb`、`heapUsedMb`、`cgroupMemoryLimitMb`、`eventLoopP99Ms`、`eventLoopMaxMs`、`inFlightRequests`、`cleanExit: false`）。
  3. 在 `process-drain.ts` 的 `SIGTERM`/`SIGINT` 排空处理器中以异步 I/O（`node:fs/promises`）写入 `process_exit` 并将 `runtime-heartbeat.json` 标记为 `cleanExit: true`，排空循环开始前 `await` 该遗言完成；`uncaughtExceptionMonitor` 崩溃路径尽力异步触发，未能落盘时由下次启动的 `unclean_exit_detected` 尸检兜底（满足 `lint:server-sync-io` 零新增同步 I/O 门禁，见 Spec v1.3）。
  4. 服务启动时读取上一份 `runtime-heartbeat.json`：若存在且 `cleanExit !== true`，立即写入 `unclean_exit_detected`（遵循 `CausalDiagnosticEntry.evidence` 扁平原始值约束，将完整 `inFlightRequests` 保留在心跳文件，向因果日志写入 `prevRunId`、`lastHeartbeatAt`、`lastRssMb`、`cgroupMemoryLimitMb`、`memoryUtilizationRatio`、`lastEventLoopMaxMs`、`inFlightCount`、`topInFlightRoute`、`topInFlightMethod`、`topInFlightElapsedMs`、`inFlightSummary` ≤256 字符），文件损坏时仅打告警不阻断启动（对应 `SC-01`、`SC-02`）。

#### T2：全局 Fastify 轻量访问日志钩子与 24h / 20 MiB 双上限轮转
- **归属文件**：
  - `webui/server/index.ts`
  - 新增轻量访问日志与内存 `inFlightRequests` 注册表模块
  - 新增单测：`webui/server/__tests__/http-access-log.test.ts`
- **关键改动**：
  1. 注册全局 `onRequest` / `onResponse` / `onError` 钩子，维护内存态 `inFlightRequests`（仅保留脱敏路由、方法、耗时及安全结构元数据供 D1/D3 读取）。
  2. 以白名单字段序列化单行 JSONL 写入 `.ktx-ui/http-access.jsonl`：`{ ts, processRunId, requestId, method, route, statusCode, durationMs, clientAborted, rssMb, hasSince?, hasUntil?, writeStatus?, includeSummary? }`；快速成功的 `/api/livez`（`statusCode === 200 && durationMs < 200`）跳过落盘。
  3. 监听 `reply.raw.on("close")` 结合 `!reply.raw.writableEnded` 标记 `clientAborted: true`。
  4. 实现异步缓冲写与双重轮转上限（24h 且单文件 20 MiB 轮转至 `.1`，总占用封顶 ≤40 MiB）；磁盘写异常仅内部计数告警、绝不阻塞或崩溃主业务（对应 `SC-03`、`SC-04`）。

---

### Wave 2：事件循环卡顿抓拍与一键诊断包有界导出（T3、T4）

#### T3：`event_loop_stall`（>1,000ms）卡顿抓拍与防风暴冷却
- **归属文件**：
  - `webui/server/runtime/event-loop-delay.ts`（及 `causal-diagnostics.ts` 接入）
  - 新增单测：`webui/server/__tests__/event-loop-stall-capture.test.ts`
- **关键改动**：
  1. 在既有 `event-loop-delay.ts` 采样循环基础上检测单次停顿 >= `LUCY_EVENT_LOOP_STALL_THRESHOLD_MS`（默认 `1,000ms`），自动写入 `event_loop_stall`（`evidence` 遵循扁平原始值约束：含 `stallMs`、`rssMb`、`cgroupMemoryLimitMb`、`inFlightCount`、`topInFlightRoute`、`topInFlightMethod`、`topInFlightElapsedMs`、`inFlightSummary` ≤256 字符与当前活动阶段标签）。
  2. 增加 10s 冷却合并窗口并输出 `suppressedCount`，避免连续卡死期间写爆 `causal-diagnostics.jsonl`（对应 `SC-05`）。

#### T4：受护栏的只读一键诊断包导出接口 `GET /api/admin/diagnostics/incident-bundle`
- **归属文件**：
  - 新增管理端只读路由与有界缓冲打包模块（接入 `webui/server/runtime/heavy-work-capacity.ts`）
  - 新增单测：`webui/server/__tests__/incident-bundle.test.ts`
- **关键改动**：
  1. 严格限制仅管理员角色可访问（非管理员返回 `403`）；校验 `hours`（默认 `2`，允许 `1..24`，越界返回 `400 DIAGNOSTIC_RANGE_EXCEEDED`）。
  2. 在 `webui/server/runtime/heavy-work-capacity.ts` 扩展 `HeavyWorkClass`（及 `CLASS_ORDER`）新增 `"diagnostic_bundle"`，以对象签名 `withHeavyWorkPermit({ class: "diagnostic_bundle", identity, signal, run })` 限流；路由层捕获 `WorkloadCapacityBusyError` 映射为 `503 DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`。
  3. 有界缓冲打包脱敏诊断包（`lucy-incident-bundle-<ts>.tar.gz` 或 `.zip`），包含 `manifest.json`、`runtime-heartbeat.json`、`causal-diagnostics.slice.jsonl`、`http-access.slice.jsonl`（受最大字节上限保护，超限时截断并在 `manifest.json` 标 `truncated: true`）与窗口内 `config-audit-summary.json`（含 `failed`/`pending`/`rolled_back` 与脱敏 `errorReason`）；某子日志为空或缺失时在 `manifest.json` 显式标注 `0` 条或 `missingFiles`（对应 `SC-06`、`SC-07`）。

---

### Wave 3：WebUI 管理端入口与全链路验证（T5）

#### T5：`/admin/audit` 运行诊断摘要与一键导出入口（E1–E9）及 UAT 执行
- **归属文件**：
  - WebUI `/admin/audit` 诊断摘要与导出按钮组件及前端单测
  - UAT 实跑报告
- **关键改动**：
  1. 在 `/admin/audit` 面板内集成当前 `processRunId`、启动时间、上次异常退出标识与「导出诊断包」按钮（action group 唯一 primary，默认 2 小时窗口）。
  2. 完整实现 E1–E9 状态呈现：空态说明、导出中加载态、400/503 错误提示（保留当前选择、不静默重试）、0 条子日志与截断说明。
  3. 运行前后端全部相关单测与类型检查，并按 [`UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`](../qa/uat/suites/runtime-blackbox-diagnostics-bundle/suite.md) 完成 `RBDB-R0` 与 `RBDB-01`–`RBDB-07` 实跑及 Chrome `1920×1080` E1–E9 留证。

---

## 2. 测试矩阵

| 层级 | 测试文件 / 套件 | 覆盖目标 |
| --- | --- | --- |
| 后端单测（生命周期黑匣子） | `webui/server/__tests__/runtime-blackbox.test.ts` | `SC-01`, `SC-02` |
| 后端单测（轻量访问日志） | `webui/server/__tests__/http-access-log.test.ts` | `SC-03`, `SC-04` |
| 后端单测（事件循环卡顿） | `webui/server/__tests__/event-loop-stall-capture.test.ts` | `SC-05` |
| 后端单测（诊断包导出与脱敏） | `webui/server/__tests__/incident-bundle.test.ts` | `SC-06`, `SC-07` |
| 前端组件单测 | `/admin/audit` 诊断摘要与一键导出状态单测 | `E1`–`E9` |
| 端到端 UAT | `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`（`RBDB-R0`, `RBDB-01`–`RBDB-07`） | `SC-01`–`SC-07` 全链路 |

---

## 3. 回滚与降级方案

- **运行期降级**：可通过 `LUCY_EVENT_LOOP_STALL_THRESHOLD_MS` 动态调整卡顿阈值；访问日志与心跳磁盘写失败自动降级静默吞错仅计内部告警数，不影响任何业务或 MCP 请求。
- **代码级回滚**：新增日志与心跳文件均独立存放于 `.ktx-ui/` 既有诊断目录，不改动数据库 Schema 与业务配置文件，任一异常均可按 commit 直接 revert 回滚。

---

## 验收

- 以 Spec SC-01–SC-07 为准：`SIGTERM` 退出在排空循环前等待异步落盘 `process_exit` 与 `cleanExit: true`（崩溃路径尽力异步写入，缺失由重启尸检兜底）；`SIGKILL` 重启自动生成 `unclean_exit_detected`（含 RSS、cgroup 限额与最后在途请求）；`.ktx-ui/http-access.jsonl` 白名单脱敏落盘、准确标记 `clientAborted`/`hasSince`、跳过正常快速 `/api/livez`、24h/20 MiB 轮转且写错不崩；>1,000ms 阻塞自动触发 `event_loop_stall` 与 10s 冷却；管理员有界导出 `incident-bundle` 完整脱敏且 403/400/503/截断护栏全生效。
- 前台浏览器验证：真实 Chrome `1920×1080` 按 Spec 元素清单 E1–E9 实测并留证；未执行前不得宣称已完成。

## 完成定义

- Spec/Plan/UAT 经对抗性审阅、S2 终稿确权并获委托人 S3 开发授权后，T1–T5 全部落地且前后端单测与类型检查全绿。
- UAT 套件 `UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE`（`RBDB-R0` 与 `RBDB-01`–`RBDB-07`）实跑全绿，证据回填至 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md`。
- 关联问题台账 `LUCY-010` 状态同步更新；未实跑前不虚标 S5。

## 浏览器验证

- 路由：/admin/audit
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行
