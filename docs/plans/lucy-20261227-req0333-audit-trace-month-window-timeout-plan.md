# REQ-0333 Plan：审计问询追踪月窗（720h）时间预算与 Worker 8 秒超时残留 503

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 实施计划 Plan（审计问询追踪性能与可用性修复） |
| 稳定 ID | `REQ-0333` |
| 版本 | `v1.1` |
| 阶段 | S4.1 |
| 状态 | S4.1｜v1.1 UAT 进行中（2026-12-28 本地 2C/4Gi r1 5/5 PASS + 腾讯云第 1 轮 720h 200；第 3 轮复核指出 SC-01/03/04 证据缺口待补） |
| 授权边界 | 2026-12-27 委托人批准：按测试发现和主仓库规范新建必要 Spec 套件并推进功能落地或 bug 修复；仅限本 Spec 的审计月窗查询/聚合/Worker 路径；正式发布与客户交付另需授权 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 对应 Spec | [REQ-0333 Spec](../specs/lucy-20261227-req0333-audit-trace-month-window-timeout-spec.md) |
| 对应 Backlog | [REQ-0333](../backlog/entries/REQ-0333-audit-trace-month-window-timeout.md) |
| 验收 | [`UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW`](../qa/uat/suites/req0333-audit-trace-month-window/suite.md) + 隔离 Docker `scale` 实栈、`req0314-turns-probe` 矩阵与回归 |
| 目标版本 | 待排期 |
| 验证记录 | [UAT 进展与 S5 证据缺口记录](../reviews/2026-12-28-req0333-uat-progress-record.md) |
| 更新日期 | 2026-12-28 |

## 目标

关闭 `write-paths` 报告暴露的 main 月窗残留：`GET /api/admin/audit/turns`（`traceSchema=1`）在 31 天 / 720h、`site-scale` 合成库上暖读 8053ms 触发 8 秒 `AUDIT_TRACE_READ_TIMEOUT`。在保持精确结果、授权、分页与 3 秒/8 秒预算不变的前提下，将冷/暖读稳定压到预算内并保留可复核证据。

## 开工前置

1. 基线取证：main `b352f3be7` + `write-paths` 报告；确认当前源码未包含该残差修复（REQ-0314/0301 已 S5，仅覆盖分页下推与 Worker 化）。
2. 隔离 `scale` 夹具与 `req0314-turns-probe.mjs` 可用（合成库/临时目录，不触碰腾讯云现场）。
3. 2026-12-27 委托人已批准新建 Spec 套件并推进修复（S3）；本次不再等待分阶段授权。

## 浏览器验证

不适用：本条只优化管理端审计追踪在 Worker 的查询与聚合耗时，不改变用户可见 WebUI 表面（无路由、布局、表单交互变化）；验收通过隔离 Docker `scale` 的 API/探针与 `req0314-turns-probe` 完成，若后续需要改前端交互再按规范补浏览器臂。

## 实施分步

### Step 1：可重复的基线取证

- 运行 `webui` 内 `node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --daily-month`（trace/legacy × interactive/all，冷/暖）与 `--site-scale --profile-sql --day --month`，记录每条读/聚合耗时、Worker 启动与终止时刻、许可状态。
- 复跑 `--inject-event-lag` 负控；保留首败与机器负载。

### Step 2：定位与修复月窗聚合/慢调用统计

- 优先核实 `audit-inquiry-trace-query-core.ts` 的月窗聚合/慢调用统计与缓存键（是否覆盖 720h、是否在单次请求重复扫描、是否跨身份隔离）。
- 在**不改变精确结果与默认 API 契约**前提下选择最小修复：聚合复用/缓存、单次快照复用或 SQL/索引优化；不改变 3 秒排队与 8 秒 Worker 截止。
- 如实现需要 worker 侧额外限制或显式 `totalExact:false`，先回写 Spec 并获确认后再做；默认目标为精确结果。

### Step 3：自动化回归

- 新增/更新测试覆盖：720h 精确总数与翻页、缓存隔离（不同身份/窗口）、`--inject-event-lag` 仍超时、超时/取消后许可释放、499 不计 503。
- 运行 `webui` 相关 Vitest（`req0314-audit-sql-pagination`、`req0301-audit-trace-read-worker`、`admin-audit-worker-permit`、`heavy-work-capacity` 等）与 `typecheck`。

### Step 4：隔离 Docker `scale` UAT 与 S5

- 在隔离 Docker `scale` 夹具跑 `UAT-REQ0333-R0/01–04`；采集探针与事件循环延迟；落盘 `runs/` 与 SHA-256。
- 产出 S5 收口记录，更新 `docs/qa/uat/INDEX.md`、`e2e-ledger.md`、Backlog 与索引镜像。

## 验收

1. `SC-01`–`SC-04` 全绿：720h 冷/暖读无 `AUDIT_TRACE_READ_TIMEOUT`/503（基线），精确结果；`--inject-event-lag` 仍诚实超时并恢复；探针稳定。
2. 回归：REQ-0314/0301 既有用例与 `AUDIT_QUERY_BUSY` 合同不回退；`lint:uat-anti-greenwash`、`lint:e2e-ledger` 通过。
3. 证据：`runs/` 报告、首败/重试、SQL/聚合耗时、SHA-256。

## 完成定义

- 修复代码 + 单测/探针 + 隔离 Docker `scale` UAT PASS；S5 收口记录与三台账登记完成。
- 不改变 `/api/admin/audit` `AUDIT_QUERY_BUSY` 合同，不放宽 3s/8s 预算；不宣称可上线。

## 风险

| 风险 | 缓解 |
| --- | --- |
| 本机负载高导致探针耗时不可比 | 隔离低争用环境 + 固定夹具；保留负载与首败；不把本机抖动当产品回归 |
| 优化引入跨身份缓存泄露 | 缓存键含权限/身份/窗口条件；加跨身份隔离测试 |
| 部分降级掩盖错误 | 默认禁止静默截断；若需显式 `totalExact:false` 先改 Spec 评审 |
| 仅调大截止掩盖慢查询 | 明确禁止（OQ-01）；保持 8s/3s 原合同 |
