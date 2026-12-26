# UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE 实栈验收跑次报告（2026-12-25）

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` |
| 关联需求 | `REQ-0317`（工程治理 P0，不入产品核心分母） |
| 关联合同 | [Spec v1.1](../../../../../../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) · [Plan v1.1](../../../../../../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) · [用例清单](../../cases.md) · [夹具契约](../../fixtures.md) |
| 验收面 | `api`（`tier: strict`，`mip exempt`；零产品运行时改动，不触及 WebUI 前台与 MCP 问询热路径） |
| 执行时间 | 2026-12-25 21:16–21:49 CST（`2026-12-25T13:16:56Z`–`2026-12-25T13:49:58Z`） |
| 目标镜像 | `project-lucy:demo`（`sha256:879b3dc15171a2050e79378f02ce2c9f826ad94f44fd7e67f128003a24ae13d6`） |
| 服务端版本 | `lucyVersion=0.44.2` · `gitSha=88eb21271ca43aae44e07915f5e1ec0d1b33484e` · `gitDirty=false` |
| 隔离 Compose 项目 | `lucy-uat-req0317-lean`（`deploy/compose/docker-compose.demo.yml`，端口 `55328/57928/53328`，启用 `LUCY_OPS_STEP_UAT=1`） |
| 环境档位与卷复用 | 第一梯队 Day-0：`lean`；第二梯队 Scale 复验：同隔离项目按 `docs/qa/uat/scale-baseline.md` 灌数并经 `check-uat-scale-baseline.mjs` 退出码 `0` 校验（审计总行 `1,001,238`，近 30 天 `200,525`）；测后 `docker compose -p lucy-uat-req0317-lean down` 停栈并保留 named volume `lucy-uat-req0317-lean_lucy-demo-data` |
| 总体结论 | **PASS WITH FINDINGS**（`UGCG-R0, 01, 02, 04, 05, 06, 07, 08` 全绿；`UGCG-03` 在 `24h,7d` 正控臂 1,316/1,316 全 200 PASS，默认 `24h,7d,30d` 臂如实拦截产品侧 Finding **`F-01`** 并返回 `exit 1`，零洗绿） |

> 本报告经脱敏处理，不含任何口令、Cookie、Token 或业务数据明细。本跑次不代表产品可上线。

## 1. 结论摘要

- **门禁目标 100% 达成**：`REQ-0317` 交付的进程连续性双通道硬门禁、`stability-sentinel --mode=gate` fail-closed 升级、三类核心 UAT 脚本去洗绿修复、静态防回潮门禁 `lint:uat-anti-greenwash` 及 CI 契约同步，经本机 73/73 自动化单测、100/100 `test:ci-workflow-contracts` 与隔离 Docker `lean` + `scale` 双档实栈全量验证。
- **对抗负控 100% 实栈捕获**：
  - `UGCG-07`（精确 PID `SIGKILL`）：强杀容器内 WebUI Node 进程（PID `467` → supervisor 拉起新 PID `6304`），Docker `RestartCount` 保持 **`0 → 0`**；`stability-sentinel --mode=gate`（exit `1`）与 `evaluateProcessContinuity` 均 100% 捕获 `process_run_id_changed`（`aa296854-... → cc22f55c-...`）及 `unclean_exit_detected`（`uncleanExitCount=1`）。
  - `UGCG-04`（百万行 `scale` 栈冷缓存背压负控）：`UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 实栈触发真实 `503 AUDIT_QUERY_BUSY`（`22/30`，`ratio503=73.33%`），脚本如实退出 `1`（`verdict=FAIL`）并在 `failureReasons` / `summaryMetrics` 中完整落盘，杜绝历史 99.33% 503 洗绿。
- **如实暴露产品侧 Finding `F-01`（零洗绿）**：在 `1,001,238` 行审计表的 `scale` 栈上（`project-lucy:demo @ 88eb2127`），`UGCG-03` 的 `24h,7d` 正控臂（`UAT_WINDOWS=24h,7d UAT_CONCURRENCY=2`，45s，3 轮双缓冲 Epoch 轮换）达成 **1,316/1,316 HTTP 200（`0 × 503`）、`warmup.failureCount=0`、`/api/livez` 203/203 P99=`110ms < 200ms`、`processContinuity.pass=true`**；但包含 `30d` 的默认压测臂（`24h,7d,30d`，`concurrency=4`，60s）实测 `9/765` 次 `503`（`1.18%`）、`warmupFailures=3`、`/api/livez` P99=`1454ms` 并被门禁诚实判 `FAIL`（exit `1`）。单请求空载探针证实：`200,535` 行 30d 窗口下，即便零并发，单次 `GET /api/admin/audit?limit=50&includeSummary=1` 的 `30d` 摘要聚合耗时 **`7,175ms > 5,000ms`**（返回 `summaryDegraded: true` 且不写入缓存，二次请求仍 `7,455ms`），而 `24h`（`1,219ms → 73ms`）与 `7d`（`3,436ms → 102ms`）缓存命中正常。因 `REQ-0317` 严格禁止修改 `webui/server/` 产品运行时代码，该现象记为外置产品 Finding **`F-01`**，同步印证本门禁不会将真实产品性能退化洗绿为 `PASS`。

## 2. 逐用例实测结果

| 用例 ID | 档位 | 预期 | 实测关键指标与连续性快照 | 结论 |
| --- | --- | --- | --- | --- |
| `UGCG-R0` | `lean` / `scale` | 镜像干净、`/api/livez` 200、`runtime-summary` 含 `processRunId`、`causal` 基线为 0；`scale` 档 `check-uat-scale-baseline` 退出 0 | `lean`：`/api/livez` `200`、`/api/health` `200`（`healthHasProcessRunId=false`）、`processRunId=aa296854-1988-4487-94b3-3af9c76b5239`、`uncleanExitCount=0`、`restartCount=0`。`scale`：`check-uat-scale-baseline.mjs` 退出 `0`（MySQL 1,201 表、`w_1000` 1,000 列、角色 200、Agent 503、Wiki 301、Skill 101、审计总行 `1,001,238` / 30d `200,525` / 活跃 Agent `499`） | **PASS** |
| `UGCG-01` | `lean` | 双通道正常窗均 PASS，负控分支均精准判 FAIL；单测全绿 | `process-continuity-gate.test.mjs` 全绿；实栈 HTTP 与容器双通道均 `PASS` 且返回一致 `processRunId=aa296854-...`；合成漂移负控精准触发 `process_run_id_changed`，合成异常退出精准触发 `unclean_exit_detected` | **PASS** |
| `UGCG-02` | `lean` | 无凭据 `--mode=gate` 退 `2`；显式降级退 `0` 且 `continuityVerified=false`；容器/HTTP 通道退 `0` 且 `continuityVerified=true`；单测全绿 | 无凭据直接退 `2`；冷启 60s 窗口回落后复测：`--allow-unauthenticated-no-continuity` 退 `0`（`verdict=PASS`，`continuityVerified=false`）、`--continuity-mode=container` 退 `0`（`verdict=PASS`，`continuityVerified=true`，`runId=cc22f55c-...`）、HTTP 凭据模式退 `0`（`verdict=PASS`，`continuityVerified=true`，`maxObservedEventLoopMs=618.136ms`）；`stability-sentinel.test.mjs` 全绿 | **PASS** |
| `UGCG-03` | `scale` | 百万行栈双缓冲 Epoch 轮换预热正控全 200 PASS；任何 503/预热失败/P99 超标必须判 FAIL 不洗绿 | ① **`24h,7d` 正控臂**（`UAT_WINDOWS=24h,7d UAT_CONCURRENCY=2`，45s，3 个 Epoch 轮换）：退 `0`（`verdict=PASS`），`statuses={"200":1316}`（`non200=0`，`ratio503=0`），`warmup.failureCount=0`，`/api/livez` `203/203` P50=`19ms` / P99=`110ms < 200ms`，`processRunId` 恒定 `afdb17bc-...` 且 `uncleanExitCount=0`。② **默认 `24h,7d,30d` 臂**（`concurrency=4`，60s，WAL truncate 后）：退 `1`（`verdict=FAIL`），`statuses={"200":756,"503":9}`（`ratio503=1.18%`），`warmup.failureCount=3`，`/api/livez` `241/241` P99=`1454ms`，`processContinuity.pass=true`。触发产品侧 Finding **`F-01`**，门禁拒绝洗绿 | **PASS WITH FINDINGS**（`F-01`） |
| `UGCG-04` | `scale` | 单测 2026-12-22 30,146 次 503 回放判 FAIL；实栈 `UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 触发真实 503 且退出 `1` 不洗绿 | 单测 30,146 次 503 回放 `PASS`（精准判 FAIL）；实栈 20s 跑次退 `1`（`verdict=FAIL`），`statuses={"200":8,"503":22}`（`non200=22/30`，`count503=22`，`ratio503=73.33%`），`failureReasons` 明确列出 503 计数与占比，`processContinuity.pass=true`（`afdb17bc-...` 恒定、`uncleanExitCount=0`） | **PASS** |
| `UGCG-05` | `lean` | `seed`/`verify`/`load`/`burst`/`cleanup` 零静默洗绿、全收口、留痕完整且零残留 | `seed`（4 角色 / 4 Agent / 8 Token）退 `0`，`failures=0`，`retryTotals={retried5xx:0, retried429:0, firstAttemptNon200:0}`，`continuity.pass=true`；`verify` 退 `0`（`200/200`，`continuity.pass=true`）；`load`（5 RPS × 10s）退 `0`（`planned=50/completed=50/dropped=0/non200=0`，`actualRps=4.93`，`continuity.pass=true`）；`burst`（10 并发）退 `0`（`statuses={"200":10}`，`p99=653.46ms`，`continuity.pass=true`）；`cleanup` 退 `0`（`retryTotals={0,0,0}`，`leftoverFixtureRoles=0`，`leftoverFixtureAgents=0`） | **PASS** |
| `UGCG-06` | `lean` | 显式 `LUCY_OPS_STEP_UAT=1` 下 `--only=07` 与 `--only 07` 均无需 Playwright 跑通，精确 200/202 与顶层平铺字段 + 连续性 PASS | `--only=07` 退 `0`（`stdoutFailure=[200/200]`、`sync=[202/202/202]`、`model=200`、`stdoutWriteFailed=true`、`stdoutDroppedCount=5`、`fileWritable=ok`，`processRunId` 恒定 `aa296854-...`、`uncleanExitCount=0`）；`--only 07` 退 `0`（同上，`stdoutDroppedCount=11`）；`ops-step-suite.test.mjs` 全绿 | **PASS** |
| `UGCG-07` | `lean` | 精确强杀容器内 WebUI Node PID，Docker `RestartCount===0`，哨兵与连续性门禁均 100% 判 FAIL（exit `1`） | 读 `runtime-heartbeat.json` 得精确 PID `467` 并 `SIGKILL` → supervisor 原地拉起 PID `6304`；`docker inspect` 证实 **`RestartCount: 0 → 0`**；`processRunId` 由 `aa296854-...` 变为 `cc22f55c-...`，`uncleanExitCount=1`（`detectedAt=2026-12-25T13:17:52.605Z`）；`stability-sentinel --mode=gate` 退 `1`（`verdict=FAIL`，`uncleanExitSignals=3`，规则含 `process_run_id_changed`、`unclean_exit_detected`、`unexpected_restart`）；`evaluateProcessContinuity` 判 `pass=false`（`["process_run_id_changed","unclean_exit_detected"]`） | **PASS** |
| `UGCG-08` | `lean` | 静态防回潮门禁、其单测、CI 契约与 Spec 套件全绿 | `npm run lint:uat-anti-greenwash` 退 `0`（扫描 246 文件，基线内历史违规 6，新增 0，STALE 0）；`npm run lint:uat-anti-greenwash:test` 退 `0`；`npm run test:ci-workflow-contracts` **100/100 PASS**；`npm run lint:spec-suite` 退 `0`；7 个门禁单元测试文件合计 **73/73 PASS** | **PASS** |

## 3. 发现项（Findings）

### F-01（外置产品性能退化，不在 `REQ-0317` 运行时范围）

- **现象**：在满足 `scale-baseline.md` 的 `1,001,238` 行审计 SQLite 库（近 30 天 `200,535` 行，WAL 已执行 `wal_checkpoint(TRUNCATE)` 降至 `109 KB`）上，目标镜像 `project-lucy:demo @ 88eb2127` 处理单次无并发 `GET /api/admin/audit?limit=50&includeSummary=1` 的 `30d` 窗口耗时 **`7,175ms`**，超过服务端 `5,000ms` 摘要截止时间，响应返回 `summaryDegraded: true` 且不写入 `auditSummaryCache`（紧接第二次相同请求耗时 **`7,455ms`**）；同期 `24h`（冷查 `1,219ms` → 热查 `73ms`）与 `7d`（冷查 `3,436ms` → 热查 `102ms`）缓存工作正常。
- **影响**：在 4 并发 60s 含 `30d` 窗口的 `UGCG-03` 默认压测中，每次 `30d` 请求均穿透缓存占满 `HEAVY_MAX_RUNNING_PER_CLASS = 1` 串行槽位 5s 以上，连带导致 `9/765` 次 `503 AUDIT_QUERY_BUSY`（`1.18%`）、`3` 次预热失败与 `/api/livez` P99 升至 `1,454ms`。
- **处置与边界**：
  - `REQ-0317` 合同明确禁止改动 `webui/server/` 运行时代码，不在此需求内修复 SQLite 30 天聚合耗时；
  - 实测同步暴露了 `runEpochRotationLoop` 在单次轮换预热失败时 `waitMs = 0` 空转重试的脚本边界缺陷，已在 `scripts/uat/req0296-0297-scale-uat.mjs` 修补为失败退避完整 `intervalMs` 并补齐单测回归；
  - 已单独立项为 **`REQ-0321`** 推进产品侧 30d 审计摘要超时与主线程回退治理；在产品侧优化落地并复验通过前，保留 `F-01` 不得洗绿。

## 4. 环境清理与复现说明

- 本次实栈 UAT 使用独立隔离项目 `lucy-uat-req0317-lean`，未触碰本机其他运行中的容器或主工作区；全部用例执行完毕后已执行 `docker compose -p lucy-uat-req0317-lean -f deploy/compose/docker-compose.demo.yml down`，容器与网络均已移除，named volume `lucy-uat-req0317-lean_lucy-demo-data` 按规范保留以便后续复用。
- 本机完整门禁复验命令：`node --test scripts/uat/__tests__/{process-continuity-gate,stability-sentinel,req0296-0297-scale-uat,roles-agent-scale-stress,ops-step-suite,req0310-continuity}.test.mjs scripts/lint/uat-anti-greenwash-gate.test.mjs`、`npm run lint:uat-anti-greenwash`、`npm run test:ci-workflow-contracts`、`npm run lint:spec-suite`。
