# REQ-0331 S3→S5 功能合同收口记录（2026-12-28）

| 字段 | 内容 |
| --- | --- |
| 需求 ID | [REQ-0331](../backlog/entries/REQ-0331-audit-trace-month-window-timeout.md) |
| Spec / Plan | [Spec v1.1](../specs/lucy-20261227-req0331-audit-trace-month-window-timeout-spec.md) · [Plan v1.1](../plans/lucy-20261227-req0331-audit-trace-month-window-timeout-plan.md) |
| 来源授权 | [REQ-0331 来源与开发授权记录](../reviews/2026-12-27-req0331-origin-and-authorization.md) |
| 候选提交 / 镜像 | 提交 `1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c`（`gitDirty=false`）；同源多架构镜像：arm64 `project-lucy:uat-req0319` = `sha256:eb43d8704f752352f8e1edc570dc93505d172a9509ea85eaeb4994c27d48e541`；amd64 `project-lucy:req0319-amd64-1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c` = `sha256:b6f1bdaecc71832373a59d63da367e94405fefca4d1ae6790d23f7fa0a4ecd0c` |
| UAT 套件与跑次 | `UAT-SUITE-REQ0331-AUDIT-TRACE-MONTH-WINDOW` · [本地 2C/4Gi 跑次报告](../qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi/report.md) · [首败（夹具限流）](../qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-attempt1-fail/report.md) · [腾讯云第 1 轮实测](../qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-tencent-r1/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；不构成可上线结论；不替代 Release Gate |

## 收口依据

1. **源码根因取证**：腾讯云真实库（`audit.sqlite` 约 4.5GB，`access_log` 471,458 行，720h 窗内 406,630 行）上，SQLite 3.53.2 对 `p95LatencyMs` 与 `loadWindowCallCountsFor` 选择了**非覆盖** `idx_al_ts`（逐行回表 406,940 行），count/sum 实测 13,301ms、p95 13,143ms；强制 `INDEXED BY idx_al_ts_duration` 后 count+sum 86ms、p95 239ms。同一查询升级前 34–36s 返回 `503 AUDIT_TRACE_READ_TIMEOUT`。
2. **修复实现**：`webui/server/admin/audit-inquiry-trace-query-core.ts` 新增 `tsDurationIndexHint()`（仅在 `idx_al_ts_duration` 存在时注入 `INDEXED BY idx_al_ts_duration`），应用于 `loadWindowCallCountsFor` 的 3 条查询与 `p95LatencyMs` 的 count/p95 查询；不改 8s Worker 截止、不改 3s `AUDIT_QUERY_BUSY` 合同、不改返回字段与精确计数。
3. **隔离 Docker 2C/4Gi 本地 UAT（5/5 PASS）**：
   - `UAT-0331-R0`：`/api/livez`、`/api/readyz` 200，`/api/health.ok=true`；容器限额 `Memory=4294967296`、`NanoCpus=2000000000`；`processRunId` 非空、`uncleanExitCount=0`；`lint:uat-anti-greenwash` PASS。
   - `UAT-0331-01`：`--site-scale --profile-sql --day --month` 退出 0，月窗冷读 479ms / 暖读 391ms、全部 200 且 `valid=true`（≤5s）；`--daily-month` 退出 0，8 条月窗答案全部 200；探针 `maxLagMs=72`（≤1000ms）。
   - `UAT-0331-02`：`--pair` 24 条答案全部 200、`permitLeaks=0`；容器内回归 Vitest（`req0314-audit-sql-pagination`、`req0301-audit-trace-read-worker`、`admin-audit-worker-permit`）退出 0；栈内 24h 与 720h `/api/admin/audit/turns` 均 200。
   - `UAT-0331-03`：`--inject-event-lag` 负控（探针退出码 1 为预期）返回 `503 AUDIT_TRACE_READ_TIMEOUT`、`Retry-After: 3`、`injectedWaits=43`、terminate；超时后许可 `running=0/waiting=0`，恢复请求 200 且 `injectedWaits=0`。
   - `UAT-0331-04`：`stability-sentinel --mode=gate` 71 采样 `verdict=PASS`、`continuityVerified=true`、`violations=0`、`maxObservedP99Ms=108.79`（<250）、`maxObservedEventLoopMs=284.43`（<1000）；`processRunId` 恒定。
4. **腾讯云 Linux 实机第 1 轮复测**（`2 vCPU / 3.6GiB`、真实 4.5GB 库、平滑升级 `0.44.2 → 0.45.0`）：
   - 升级前 720h-all/interactive 均 30s+ → `503 AUDIT_TRACE_READ_TIMEOUT`；升级后 720h-all 冷读 3258ms、暖读 1092ms，均 **200**、`total=393836`、`totalExact=true`、`partialScan=false`。
   - 连续 10 次全部 200（min 1095 / median 1186 / max 1416ms）；并发 2 路 200（1209 / 3142ms）；24h/72h/168h 200；`verify_reuse.py --query` PASS（3400 源、角色与网关 MCP 保持）。
   - 升级后日志 `AUDIT_TRACE_READ_TIMEOUT` / `AUDIT_QUERY_BUSY` 计数 0；4 条 503 全为启动期 `/api/readyz` 探针；容器 `RestartCount=0`。
5. **自动化与门禁**：`webui tsc --noEmit` 0；相关 Vitest 7 文件 87/87（含既有分页/Worker watermark 与 REQ-0319 套件）；`lint:uat-anti-greenwash` 0 新增；`lint:spec-docs` / `lint:e2e-ledger` / `lint:status-funnel` 通过。
6. **首败与诚实登记**：首败 run `2026-12-28-local-docker-2c4gi-attempt1-fail` 为 **夹具限流**（sentinel 每 4s 登录触发 `AUTH_RATE_LIMITED`，非产品缺陷），调整为每 10 分钟一次登录并重置隔离卷后复跑 5/5 PASS；本地 2C/4Gi 空载环境复现不出旧版 8 秒失败，真实退化证据来自腾讯云 4.5GB 库实测与 SQL 探针。

## 遗留与边界（不洗绿）

1. 腾讯云 `accessClass=interactive` 在该库因缺 `inquiry_base_access_class` 列而归 `unclassified`（`total=0`），本轮以 `all`/`unclassified` 验证性能；该口径属旧库 schema 既有行为，不是本次回归。
2. 负控 `--inject-event-lag` 仅在本地 2C/4Gi 隔离容器执行；腾讯云现场未注入故障。
3. 本收口不包含 REQ-0319 重载排空、REQ-0327 维护写闸与腾讯云日测套件；不表示可上线，发布前仍需 Release Gate。

## 环境清理

- 本地隔离栈 `lucy-uat-req0331` 已 `down`（复跑前因登录限流重置过隔离卷，最终 run 后保留卷）；临时 secret 目录已删除；残留容器 0。
- 腾讯云保留回退镜像 `project-lucy:pre-upgrade-20261228-3da0b0fcc`；当前 `project-lucy:local` 指向 `0.45.0 / 1e9e29b6`。
