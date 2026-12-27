# 错题：升级 v0.43.0 后 API 语义配置频繁 503——审计增强读与大规模编译拖垮共享主线程，叠加执行层重载单飞

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-22 |
| 标签 | `ops-delivery` `ux-regression` `contract-stack` `gate-gap` `sev-high` |
| 环境 | Lucy `v0.43.0`（`f55b9b68d`／现场 `b6ee54b1f43b`）对比 `v0.42.3`（`cdca36517`）；KTX `0.16.0`；3,378+ 源规模 |
| 相关 | [REQ-0296 Spec](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md) · [REQ-0297 Spec](../specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) · [REQ-0301](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md) · [REQ-0302](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md) · [v0.44.1 补丁范围](../releases/v0.44.1-scope.md) |
| 状态 | `mitigated`（`v0.44.0` `15bfc3c3d` 已合入 `REQ-0296`/`REQ-0297`/`REQ-0294`/`REQ-0295` 止血；`REQ-0301`、`REQ-0302` 已定稿并获 S3 开发授权，`REQ-0302` 实现已合入 `main`（PR #198 `d1e3c5f2`，2026-12-23），`REQ-0301` 实施未开始） |

## 1. 症状与影响

- 从 `0.42` 升级到 `0.43.0` 后，通过 API 连续执行语义配置（新建连接、更新启用表、导入/保存语义资产、更新行策略）时频繁遇到 `503`（及伴随 `502` 与进程重启），体感稳定性明显劣于 `0.42`。
- 现场 `v0.43.0`（`LUCY-010`）在 18 分钟内发生 5 次进程重启，冷启动阶段（`uptimeS=34–66s`）反复出现 5.6–11.3s 事件循环停顿；触发无界审计查询时直接引发 `502`/nginx `503` 与进程重启。
- 影响面：管理端语义配置 API、WebUI 概览与 MCP 问数入口因共享同一 Node.js 进程而级联不可用。

## 2. 复现要点

1. **主线程级联 503（0.43 回归放大）**：在百万行审计库 / 3,378+ 源规模的 `v0.43.0` 实例上，并发进行语义配置写入的同时，打开 `/admin/audit`（走 `traceSchema=1` 增强读）或发起无 `since`/`until` 的 `GET /api/admin/audit`；主线程阻塞或 JS 堆 OOM 后，`/api/livez` 超时触发容器重启，语义配置 API 连续返回 `502`/`503`（`SERVICE_DRAINING` 或网关 503）。
2. **重载单飞 503 与策略滞后（既有结构性缺陷）**：在 1 秒内并发或以 100ms 间隔连续调用 5 次 `POST /api/connections`，后到请求在 `settleExecutionRuntime` 重载单飞处即抛出 `503 EXECUTION_RUNTIME_NOT_LOADED`，且跳过 `commitEffectivePolicy()`，导致 `ktx.yaml` 已落盘但运行时策略落后于磁盘。

## 3. 根因

1. **核心事实（语义配置路由本身几乎未改）**：对比 `v0.42.0..v0.43.0`，`semantic-assets.ts`、`semantic-execution-*`、`publish-coordinator.ts`、`heavy-work-capacity.ts`、`schema-structure.ts` 与 `runtime/*` 均未新增 `503` 逻辑（仅 `ktx-mcp-reload.ts` 有 29 行超时防晚停修复）。
2. **0.43 新增主线程与堆内存杀手**：`v0.43.0` 合入 `audit-inquiry-trace-read.ts`（+3,441 行）、`inquiry-feedback.ts`（+1,822 行）、`question-cost-capture.ts`/`question-cost-summary.ts`（+1,542 行）及 `scoped-read-source-projection.ts`（+1,176 行）。`GET /api/admin/audit` 无默认时间窗（同步 3 次全表扫描），且新增 `traceSchema=1` 路径将时间窗内全量调用 `SELECT *` 读入 JS 堆在主线程逐行计算（2C/2Gi 容器实测：3 天窗阻塞 1.1s，7 天窗 2.9s，30 天窗直接 OOM 重启）。
3. **大规模源冷启动/编译缺分片让出 + 失败态审计不可见**：3,378+ 源冷启动与全量策略编译缺少外层 `yieldToEventLoop`，叠加 `0.43` 新增的 `recordCommittedAccessWrite` 写屏障持久化，导致 5.6–11.3s 事件循环停顿饿死 `/api/livez`；同时 `GET /api/admin/config-audit` 硬编码 `write_status = 'committed'` 且未查 `error_reason`，隐藏了重启/重载失败期间的写入报错。
4. **执行层重载单飞先于策略编译**：`POST /api/connections` 写盘后先等单飞重载再编译策略；单飞期间后到请求直接返回 `503` 并中断后续编译（`v0.44.0` 的 `scheduleCoalescedPolicyCompile` 位于重载之后，同样接不到被 `503` 拦截的请求）。

## 4. 为何漏检

- `v0.43.0` 验收集中在小样本功能夹具（`lean`），未在“百万行审计库 + 3,378+ 源规模 + 高频 API 语义配置并发打开 `/admin/audit`”组合工况下压测 `/api/livez` P99 与 JS 堆水位。
- `config-audit` 默认过滤掉了 `failed`/`pending`/`rolled_back` 记录且无进程退出黑匣子，导致线上反复 `503` 与重启后无法从应用侧直接定性是 OOM、探针失活还是重载单飞。
- `POST /api/connections` 的并发重载单飞 `503` 长期被视为既有保护行为，未核验 503 后磁盘与运行时策略是否一致（直至 `REQ-0296` `AAGC-07` 压测才暴露）。

## 5. 举一反三

- 下次在共享主线程的 WebUI/API 进程中新增读多行 SQLite 或全量内存聚合路径（如 `traceSchema=1`、导出、统计），**必须**同时加时间窗/行数硬护栏，并在百万行规模夹具下实测 `/api/livez` P99 与容器内存上限，禁止把无界 `SELECT *` 放进主线程。
- 下次新增冷启动预热或大规模源/策略全量扫描逻辑，**必须**接入分片让出（`yieldToEventLoop`），确保单次同步片远低于探针超时窗口。
- 涉及“配置写盘 → 执行层重载 → 策略编译”的写入接口，重载失败或单飞拒绝时**不得**留下“磁盘已变但运行时策略永久落后”的半收敛状态，且必须给调用方明确的“已保存待生效”语义。
- 审计与排障接口默认视图可只看成功态，但**必须**提供失败/未提交态查询与脱敏 `errorReason`，避免事故窗口出现空白审计盲区。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| `REQ-0296`（审计时间窗/Worker 化/2 万行上限、失败态配置审计、20ms 冷启动分片、连接创建编译合并） | 完成（已入 `v0.44.0`） | `71ccdd8a3`，已止血 OOM 与 5–11s 长停顿 |
| `REQ-0297`（进程黑匣子、事件循环停顿捕获、全局 HTTP 访问日志、一键故障包） | 完成（已入 `v0.44.0`） | `71ccdd8a3`，补齐 503/重启应用侧取证 |
| `REQ-0294` / `REQ-0295`（角色保存锁外准备预算解耦、described-only 清门禁与重载回退） | 完成（已入 `v0.44.0`） | `061a0ba96` / `391261d18` |
| `REQ-0301`（调用审计增强读 `traceSchema=1` 移出主线程） | 已定稿并获 S3 开发授权（`v0.44.1` 挂车）；实施未开始 | Spec/Plan v1.0 已定稿（[S2 终审](../reviews/2026-12-22-req0301-req0302-s2-final-review.md)），代码未落地 |
| `REQ-0302`（新建连接遇执行层重载 503 后策略补编译） | 实现已合入 `main`（PR #198 `d1e3c5f2`）；UAT 未执行 | S3；待隔离 Docker `lean` Day-0 复测（`AAGC-07`）与 S5 功能合同收口 |

## 7. 证据指针

- 源码对比：`git diff --stat v0.42.3..v0.43.0`（`cdca36517..f55b9b68d`）与 `v0.43.0..v0.44.0`（`f55b9b68d..15bfc3c3d`）。
- 现场与规模压证：[REQ-0296 Spec §1.B / §9](../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md)、[REQ-0296 UAT 跑次](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md)、[REQ-0301 正文](../backlog/entries/REQ-0301-audit-trace-read-off-main-thread.md)、[REQ-0302 正文](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md)。
