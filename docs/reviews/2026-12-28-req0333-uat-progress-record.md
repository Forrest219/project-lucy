# REQ-0333 UAT 进展与 S5 功能合同收口记录（2026-12-28）

| 字段 | 内容 |
| --- | --- |
| 需求 ID | [REQ-0333](../backlog/entries/REQ-0333-audit-trace-month-window-timeout.md) |
| Spec / Plan | [Spec v1.1](../specs/lucy-20261227-req0333-audit-trace-month-window-timeout-spec.md) · [Plan v1.1](../plans/lucy-20261227-req0333-audit-trace-month-window-timeout-plan.md) |
| 来源授权 | [REQ-0333 来源与开发授权记录](../reviews/2026-12-27-req0333-origin-and-authorization.md) |
| 候选提交 / 镜像 | 最终本地 UAT 镜像 `project-lucy:uat-req0319` @ 提交 `40c133f44215705ba8f0ff817c0269016795910e`（arm64，`gitDirty=false`，含 r7–r10 驱动/探针修正）；腾讯云第 1 轮实测镜像 `project-lucy:req0319-amd64-1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c`（amd64，`sha256:b6f1bdaecc71832373a59d63da367e94405fefca4d1ae6790d23f7fa0a4ecd0c`，rev `1e9e29b6a`） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW` · [最终本地 2C/4Gi r10 5/5](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r10/report.md) · [首败（夹具限流）](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-attempt1-fail/report.md) · [腾讯云第 1 轮实测](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r1/report.md) · [腾讯云第 2 轮升级+压测](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r2/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**：本地 2C/4Gi r10 5/5（含 M2 同进程 SC-04 证据）与腾讯云第 1 轮 720h 实测通过；不构成可上线结论 |

## 收口依据

1. **源码根因取证**：腾讯云真实库（`audit.sqlite` 约 4.5GB，`access_log` 471,458 行，720h 窗内 406,630 行）上，SQLite 3.53.2 对 `p95LatencyMs` 与 `loadWindowCallCountsFor` 选择了**非覆盖** `idx_al_ts`（逐行回表 406,940 行），count/sum 实测 13,301ms、p95 13,143ms；强制 `INDEXED BY idx_al_ts_duration` 后 count+sum 86ms、p95 239ms。同一查询升级前 34–36s 返回 `503 AUDIT_TRACE_READ_TIMEOUT`。
2. **修复实现**：`webui/server/admin/audit-inquiry-trace-query-core.ts` 新增 `tsDurationIndexHint()`（仅在 `idx_al_ts_duration` 存在时注入 `INDEXED BY idx_al_ts_duration`），应用于 `loadWindowCallCountsFor` 的 3 条查询与 `p95LatencyMs` 的 count/p95 查询；不改 8s Worker 截止、不改 3s `AUDIT_QUERY_BUSY` 合同、不改返回字段与精确计数。
3. **隔离 Docker 2C/4Gi 本地 UAT（5/5 PASS）**：
   - `UAT-0333-R0`：`/api/livez`、`/api/readyz` 200，`/api/health.ok=true`；容器限额 `Memory=4294967296`、`NanoCpus=2000000000`；`processRunId` 非空、`uncleanExitCount=0`；`lint:uat-anti-greenwash` PASS。
   - `UAT-0333-01`：`--site-scale --profile-sql --day --month` 退出 0，月窗冷读 479ms / 暖读 391ms、全部 200 且 `valid=true`（≤5s）；`--daily-month` 退出 0，8 条月窗答案全部 200；探针 `maxLagMs=72`（≤1000ms）。
   - `UAT-0333-02`：`--pair` 24 条答案全部 200、`permitLeaks=0`；容器内回归 Vitest（`req0314-audit-sql-pagination`、`req0301-audit-trace-read-worker`、`admin-audit-worker-permit`）退出 0；栈内 24h 与 720h `/api/admin/audit/turns` 均 200。
   - `UAT-0333-03`：`--inject-event-lag` 负控（探针退出码 1 为预期）返回 `503 AUDIT_TRACE_READ_TIMEOUT`、`Retry-After: 3`、`injectedWaits=43`、terminate；超时后许可 `running=0/waiting=0`，恢复请求 200 且 `injectedWaits=0`。
   - `UAT-0333-04`：`stability-sentinel --mode=gate` 71 采样 `verdict=PASS`、`continuityVerified=true`、`violations=0`、`maxObservedP99Ms=108.79`（<250）、`maxObservedEventLoopMs=284.43`（<1000）；`processRunId` 恒定。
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

## 第 3 轮 Codex 只读复核（2026-12-28，`gpt-6.3-astra`，只读）结论与处置

- 复核范围 `1c2b3581a..766cb14e7`；结论 BLOCKING 1 / MAJOR 5 / MINOR 5，建议 REQ-0333 不晋级 S5。
- **已修复**：
  - `B1`：0331 驱动改为 `mkdtemp()` 独占密钥目录，仅清理本次创建的目录，外部 `UAT_SECRET_DIR` 不递归删除。
  - `m1`：`req0314-turns-timing.mjs` 分类正则兼容可选 `INDEXED BY` 与多空白，`windowTotal` 不再落入 `other`。
  - `m2`：`tsDurationIndexHint()` 改为 `PRAGMA index_list('access_log')` 校验索引属于 `access_log` 且非 partial，避免强制 partial 索引触发 `no query solution`。
  - `m4`：负控注入按精确 `audit.sqlite` 路径匹配（替代文件名后缀），并同步探针 CLI 注释。
  - `m5`：驱动统一脱敏探针/sentinel/Vitest 日志与错误正文，清理失败登记为 `UAT-0333-CLEANUP` 并使退出码非零。
- **待补证（保留在 S4.1）**：
  - `M2`：哨兵监控 Compose 栈，而 site-scale/负控探针在独立 `docker run` 容器执行，二者进程/许可池不同；需用 Compose `run --rm` 并使大窗负载接受同窗健康与连续性检查。
  - `M3`：`--site-scale --day --month` 的 month 臂请求 `hours=24`（30 天 `since`），未显式命中 `hours=720` 的 `p95LatencyMs`/`totalSince`；需在 scale 夹具覆盖 trace/legacy × interactive/all 的 720h 冷/暖矩阵并断言 ≤5s。
  - `M4`：缺真实客户端取消（499）臂与严格许可字段校验（当前 `?? 0` 可能掩盖缺失字段）。
  - 其他：Vitest 回归容器未挂 2C/4Gi；`--skip` 之外的 Compose 生命周期建议统一。
- 腾讯云第 1 轮 720h 实测（真实 4.5GB 库冷 3258ms/暖 1092ms、10/10 与并发 2 路均 200）仍有效，可作为性能改善的现场证据，但不能替代上述本地 scale 矩阵。

## r6 补证进展（2026-12-28，镜像 `2bfcb5175`，驱动 `e6ead2d45`）

- **M3 已补**：`--site-scale --day --month` 改为显式 `hours=720` 并覆盖 trace/legacy × interactive/all 四臂（共 8 条冷/暖）；r6 全部 200 且精确 `total=413246`：trace 冷/暖最大 533ms / 342ms；legacy 冷/暖最大 1925ms / 110ms（legacy 为既有同步读路径，不纳入 trace 事件循环门禁，单独记录 `legacyMonthMaxLagMs=1915`）。
- **M4 已补**：新增 `--cancel` 真实 HTTP 取消臂——15ms abort 观测到客户端取消、许可 `{running:0,waiting:0}`（严格整数字段校验）、`cancelJobs=1`（无静默重试）、恢复请求 200 且 `recoveryJobs=1/outcome`；负控与 pair 的许可快照改为严格字段断言。
- **M2 仍未闭合**：同进程 720h 负载 + 三探针证据仍缺。r5 曾尝试在 demo 栈用 `seed-scale-audit-rows` 灌 100 万行后发起 720h HTTP（[r5 失败记录](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r5/report.md)）：灌库期间栈事件循环 max 4.5s、p99 2.8s，720h 首请求 fetch 超时（30s）；该臂已从驱动移除并保留失败记录，不作为通过证据。需在合适 scale 栈夹具上重新取证。
- **跑次链**：r1 5/5 → 第 3 轮复核 → r2 3/5（同进程夹具缺 base class）、r3 3/5（legacy profile 误判）、r4 4/5（legacy 同步读事件循环峰值）、r5 3/5（栈上灌库臂失败）→ **r6 5/5 PASS**（[report](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r6/report.md)）。全部失败 run 保留。

## r7–r10 补证与 M2 闭合（2026-12-28）

- **M2 闭合方案**：把 `seed-scale-audit-rows`（`UAT_WINDOW_ROWS=200000`、`UAT_HISTORY_ROWS=0`，30 天窗 200,563 行，满足 `scale-baseline` 30 天 20 万口径）移到哨兵启动之前执行；种子后按生产 DDL 建立 `idx_al_ts`/`idx_al_ts_duration` 并做 `wal_checkpoint(PASSIVE)`；等待 `/api/health` 事件循环回落到 `p99Ms ≤ 50`、`maxMs ≤ 200`（约 93s）后再启动 sentinel 与探针。
- **同进程 720h 证据（r10 `UAT-0333-01`）**：`EXPLAIN QUERY PLAN SELECT COUNT(*) … FROM access_log INDEXED BY idx_al_ts_duration WHERE ts >= ?` 返回 `SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)`；真实服务进程经 HTTP 处理 `hours=720&accessClass=all`：冷读 **928ms** / 暖读 **198ms**，均 200、`totalExact=true`、`partialScan=false`（total 151534/150883）。
- **同窗三探针与连续性（r10 `UAT-0333-04`）**：sentinel 97 采样 `verdict=PASS`、`continuityVerified=true`、`violations=0`、`maxObservedP99Ms=38.8`（<250）、`maxObservedEventLoopMs=156.5`（<1000）；`probeMaxLagMs=37`。
- **失败保留**：r7（4/5，栈 DB 未建索引导致 EXPLAIN 失败）、r8（4/5，EXPLAIN 未绑定窗口参数）、r9（4/5，取消后迟到 outcome 与恢复 outcome 并存触发过严断言）均保留；r10 **5/5 PASS**（[report](../qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r10/report.md)）。
- **证据边界**：同进程栈臂使用 20 万窗内行（`scale-baseline` 30 天口径），与 probe 的 47 万 calls 合成库互补；本机未能裸复现旧版 8 秒超时，真实退化证据仍以腾讯云 4.5GB 库实测为准。

## 环境清理

- 本地隔离栈 `lucy-uat-req0333` 已 `down`（复跑前因登录限流重置过隔离卷，最终 run 后保留卷）；临时 secret 目录已删除；残留容器 0。
- 腾讯云保留回退镜像 `project-lucy:pre-upgrade-20261228-3da0b0fcc`；当前 `project-lucy:local` 指向 `0.45.0 / 1e9e29b6`。
