# UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` |
| 归属与来源 | **`REQ-0317`**（工程治理 P0，不入产品核心分母；错题 [`2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md`](../../../../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md)；关联 `REQ-0296` `AAGC-04` 与 `REQ-0310` 进程连续性门禁） |
| 关联合同 | [Spec v1.1（S5）](../../../../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) · [Plan v1.1（S5）](../../../../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) · [S2 终审](../../../../reviews/2026-12-25-req0317-s2-final-review.md) · [S5 收口](../../../../reviews/2026-12-25-req0317-s5-closure-record.md) · [正文](../../../../backlog/entries/REQ-0317-uat-greenwash-and-process-continuity-gate.md) |
| 验收面 | `api`（`tier: strict`，`mip exempt`；不修改 `webui/server/` 与 `webui/src/` 产品运行时代码，不触及 MCP 问询热路径） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`UGCG-R0`, `UGCG-01`–`UGCG-08`） |
| 当前状态 | **PASS WITH FINDINGS**（[2026-12-25 lean+scale 跑次报告](runs/2026-12-25-req0317-lean-scale/report.md)；`UGCG-R0/01/02/04/05/06/07/08` 全绿，`UGCG-03` `24h,7d` 正控 1,316/1,316 全 200 PASS、默认 `24h,7d,30d` 诚实拦截产品侧 Finding `F-01`；`REQ-0317` 已收口至 **S5**，≠ 可上线） |

## 验收目标

针对 2026-12-22 `AAGC-04` 出现 30,146 次 `503 AUDIT_QUERY_BUSY`（99.33%）仍判 `PASS`，且容器内 supervisor 拉起进程重启（`unclean_exit_detected` × 2、`RestartCount == 0`）未被检测的严重 UAT 失守，建立可重复执行的正反验收套件，确保：

1. **进程连续性硬红线 fail-closed 生效（`SC-01`, `SC-02`）**：
   - `scripts/uat/lib/process-continuity-gate.mjs` 通过 `/api/admin/diagnostics/runtime-summary`（纯服务端 `window.until` 时钟锚定）与 `/api/admin/diagnostics/causal`（采信 `totalMatched`）或容器黑盒文件（优先 `tsMs`、区分 `ENOENT` 与读错/解析损坏，并交叉校对 `runtime-heartbeat.prev.json`）校验 6 条连续性硬红线，诊断缺失一律 **fail-closed**。
   - `scripts/uat/stability-sentinel.mjs --mode=gate` 默认拒绝无凭据静默失明（`exit 2`，同步扩展 `soak-sentinel-companion.mjs` 透传 `--continuity-mode=container` 与显式 `--allow-unauthenticated-no-continuity` 并迁移 `integration-mcp-capacity-run.mjs`），首次以服务端时间锚定 `serverStartedAtMs`，遇 401 当轮即时重登复采（失败落 `login_availability` + `continuity_unverified`），同步核验 `lastUncleanExitDetectedAt`。
2. **彻底封堵 503/5xx/4xx 与静默重试洗绿（`SC-03`–`SC-06`）**：
   - `scripts/uat/req0296-0297-scale-uat.mjs` 取消 `!== 502` 弱断言，强制 100% HTTP 200、`livez` 100% 200（P99 < 200ms）与进程连续性硬门禁，输出 `failureReasons` 与 `summaryMetrics.ratio503`，失败 `exit 1`；可用性压测默认双缓冲分钟桶 Epoch 轮换预热（`t=0s` 单路预热 `anchor_0`，每 20s 单路预热新键 `anchor_0 - epoch * 60_000` 后原子切换 `activeAnchorMs`，冷未命中并发严格 = 1）+ `UAT_CONCURRENCY=4`，`UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 作为冷缓存背压负控验证绝不洗绿。
   - `scripts/uat/roles-agent-scale-stress.mjs` 禁止 `cmdVerify` 10 次静默吞 503，修复 `cmdLoad` 提前 `resolve()` 竞态，`cmdVerify`/`cmdLoad`/`cmdBurst`/`cmdSeed` 接入进程连续性门禁与非零退出码，`cmdSeed`/`cmdCleanup` 完整落盘 `apiRetry` 重试留痕（`firstStatus`/`attemptsUsed`/`retried5xx`/`retried429` 与 `retryTotals`）。
   - `scripts/uat/ops-step-suite.mjs` 将 `UAT-OPS-STEP-07`（`stdout-failure` 故障注入 + `sync-section` + `GET /api/admin/ops-steps`）收紧为精确白名单（注入 `200`、`sync-section` `202`、模型 `200` 且平铺字段 `stdoutWriteFailed === true && stdoutDroppedCount > 0`、`fileWritable` 合法），兼容 `--only=07`/`--only 07` 与 `LUCY_DEMO_ADMIN_*`，延迟加载 Playwright 并接入套件级进程连续性门禁。
3. **对抗性实栈证伪、静态防回潮与 CI 契约同步（`SC-07`, `SC-08`, `SC-09`）**：
   - 在隔离 Docker 栈内读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json` 精确 WebUI `pid` 触发 `SIGKILL`（确保容器 `RestartCount === 0`），验证新门禁 100% 捕获 `process_run_id_changed` 与 `unclean_exit_detected > 0` 并判 `FAIL`（exit 1）。
   - 静态防回潮门禁 `npm run lint:uat-anti-greenwash` 递归扫描 `scripts/uat/**/*.{mjs,js,mts,ts,py}`（排除测试），同步更新 `root-test-registry.json` 与 `lucy-ci-workflow.test.mjs` 并通过 `npm run test:ci-workflow-contracts`，确保健康隔离栈合法路径零误伤。

## 执行顺序与分层优先级

按 [`DEVELOPMENT.md`「修复后验证分层：Day-0 与长周期」](../../../../governance/DEVELOPMENT.md) 执行：

1. **前置与本机自动化门禁（秒级）**：运行 `node --check`、全量门禁 `node --test`、`npm run test:ci-workflow-contracts` 以及 `npm run lint:uat-anti-greenwash`、`npm run lint:uat-verdict`、`npm run lint:spec-suite`。仅作工程门禁前置，**不替代**实栈 UAT。
2. **第一梯队 Day-0（隔离 Docker `lean` 栈，约 5–10 分钟）**：执行 `UGCG-R0`、`UGCG-01`、`UGCG-02`、`UGCG-05`、`UGCG-06`（需 `LUCY_OPS_STEP_UAT=1`）、`UGCG-07`（精确 PID `SIGKILL` 进程内重启对抗负控）、`UGCG-08`。
3. **第二梯队 Scale 复验（隔离 Docker `scale` 栈，百万级审计行）**：先跑 `npm run uat:scale-baseline`（退出码 0），再执行 `UGCG-03`（默认双缓冲 Epoch 轮换预热 + `concurrency=4` 压测）与 `UGCG-04`（`UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 实栈负控不洗绿）。不得在 `lean` 档缩水数据或仅靠单测回放主张 `UGCG-03`/`UGCG-04` PASS。

## 跑次留证要求

- 跑次报告落 `runs/YYYY-MM-DD-<agent>-<short>/report.md`，记录镜像摘要、`gitSha`、`gitDirty`、环境档位、是否复用卷、逐用例预期/实测、原始 `statuses` 计数、`ratio503`、`retryTotals` 与进程连续性快照（`processRunIdBefore`、`processRunIdAfter`、`uncleanExitCount`、`continuityVerified`）。
- 禁止用单测绿灯或 Code Review 替代本套件 `runs/` 实栈结果；未实跑前 `INDEX.md` 保持 `NOT RUN`。
