# REQ-0317：UAT 防 503 洗绿与进程连续性硬门禁实施计划

| 字段 | 值 |
| --- | --- |
| 文档类型 | 实施计划 Plan（工程治理门禁） |
| 稳定 ID | `REQ-0317` |
| 版本 | `v1.1` |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS WITH FINDINGS 已收口（2026-12-25 Wave 1–3 全部落地、独立 CR PASS 与隔离 Docker `lean`+`scale` 实栈验收完成；零产品运行时改动；外置产品 Finding `F-01` 如实保留；≠ 可上线） |
| 授权边界 | 2026-12-25 委托人明示授予 S3 开发授权，允许按本 Plan 实施 `scripts/uat/`、`scripts/lint/`、`scripts/gates/`、`package.json` 与测试门禁文档更新；**严格禁止修改 `webui/server/` 与 `webui/src/` 产品运行时代码** |
| 验收 | 完成 3 个实施波次、全部单测与静态防回潮门禁、`npm run test:ci-workflow-contracts` 绿灯、隔离 Docker `lean` Day-0（`UGCG-R0/01/02/05/06/07/08`）与 `scale` 复验（`UGCG-03/04`）实跑并落盘 `runs/` 证据，测试台 `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` 判 `PASS` 后，方可申请 S5 收口 |
| 关联 Backlog | [`REQ-0317`](../backlog/entries/REQ-0317-uat-greenwash-and-process-continuity-gate.md) |
| 关联 Spec | [`lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md`](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) |
| 关联 UAT | [`UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE`](../qa/uat/suites/uat-greenwash-and-continuity-gate/suite.md) |
| 独立终审 | [S2 独立对抗终审记录（三轮闭环，裁决 READY）](../reviews/2026-12-25-req0317-s2-final-review.md) |
| 收口记录 | [S3→S5 功能合同收口记录](../reviews/2026-12-25-req0317-s5-closure-record.md) · [2026-12-25 lean+scale 跑次报告](../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md) |
| 最后更新 | 2026-12-25 |

## 1. 目标

落地 [`REQ-0317` Spec v1.1](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) 定义的 UAT 进程连续性硬门禁、全局哨兵与伴随封装升级、三类核心脚本去洗绿修复、静态防回潮门禁与 CI 契约同步，使容器内 supervisor 进程重启（`RestartCount === 0`）与非预期 `503`/`5xx`/`4xx` 100% 暴露并判 `FAIL`，不修改任何产品运行时代码。

## 2. 开工前置

1. 完成独立对抗评审并闭合全部阻断项（`B1–B4`, `M1–M4`, `N1–N2`），将 Spec / Plan / 需求池同步冻结至 **S2（终稿已确权）**。
2. 取得委托人针对 `REQ-0317` 的明示 **S3 开发授权**。
3. **物理提交隔离与预研脚本处置**：当前工作树 `inbox/wt-fix-uat-greenwash-gate`（分支 `fix/uat-greenwash-and-process-runid-gate`）留有 S1 阶段预先编写的 8 个 `scripts/uat/` 预研原型文件；**S2 冻结阶段严禁暂存或提交该 8 个文件**。获 S3 授权开工后，以 Spec v1.1 为唯一合同，逐项重写/修复上述缺陷并补齐测试与 CI 契约登记。
4. 核对分支基准 `origin/main` 与 `webui/server/admin/diagnostics-incident-bundle.ts`、`causal-diagnostics-routes.ts`、`audit.ts`、`ops-step-uat.ts`、`ops-steps.ts` 无新增契约漂移。
5. 环境档位准备：Day-0 用隔离 `lean` Compose 项目（开启 `LUCY_OPS_STEP_UAT=1` 以覆 `UGCG-06`，可丢弃以覆 `UGCG-07` 精确 PID `SIGKILL`）；第二梯队复用已达标 `scale` named volume（先 `npm run uat:scale-baseline` 校验退出码 0，严禁无故抬档至 `target-10k`）。

## 3. 分波次实施方案

### Wave 1：共享连续性硬门禁库、稳定性哨兵与伴随封装升级（`SC-01`, `SC-02`）

1. **完善 `scripts/uat/lib/process-continuity-gate.mjs`**：
   - `captureProcessContinuityHttp`：新增 `serverNowMs`（解析 `runtime-summary.data.window.until`）与 `totalMatched` 采信（`Math.max(entries.length, totalMatched)`）；窗口锚点优先采用纯服务端时钟 `before.serverNowMs`（仅在缺失时回退宿主机 `sinceMs - 1000`）；
   - `captureProcessContinuityContainer`：优先比较数字 `e.tsMs`（回退 `Date.parse(e.ts)`）；严格区分 `causal-diagnostics.jsonl` 的 `ENOENT`（仅在 `runtime-heartbeat.json` 有效时计 0）与非 `ENOENT` 读错 / JSON 解析损坏（置 `uncleanExitCount: null` fail-closed）；补读 `runtime-heartbeat.prev.json` 5s 兜底；
   - `evaluateProcessContinuity`：统一实现全部 6 条红线（含 `unclean_exit_detected_before_window`）与 `allowPreexistingUnclean`（默认 `false`）语义。
2. **修复 `scripts/uat/stability-sentinel.mjs` 并同步伴随封装与调用方**：
   - 新增 `--continuity-mode=http|container|off`、`--container=<name>` 与 `--allow-unauthenticated-no-continuity`；`--mode=gate` 默认缺凭据或 container 模式缺 `--container` 返回 `exit 2`；
   - 首次成功调用 `runtime-summary` 时锚定 `serverStartedAtMs`；遇 `401` 当轮即时重登复采，若重登失败清空过期 `cookie` 并将失败落入 `sample.login` 触发 `login_availability` + `continuity_unverified` 双重失败；
   - `evaluateGate` 补齐 `continuity_unverified`、`lastUncleanExitDetectedAt >= serverStartedAtMs` 与 `continuityVerified`、`continuityUnverifiedTicks` 汇总指标；
   - 同步更新 `scripts/uat/lib/soak-sentinel-companion.mjs` 透传新参数，迁移既有无凭据调用方 `scripts/uat/integration-mcp-capacity-run.mjs`，并更新 `scripts/uat/__tests__/stability-sentinel.test.mjs` 原有无凭据 `--mode=gate` 夹具测试。
3. 扩充 `process-continuity-gate.test.mjs` 与 `stability-sentinel.test.mjs`，覆盖 `totalMatched`、纯服务端时钟锚定、容器 `tsMs` 与读错 fail-closed、缺凭据 `exit 2`、401 重登成功与失败、诊断 500 `continuity_unverified`、`lastUncleanExitDetectedAt` 与 `startSoakSentinel` 透传。

### Wave 2：三大 UAT 脚本去洗绿修复、静态防回潮门禁与 CI 契约同步（`SC-03`–`SC-06`, `SC-08`）

1. **`scripts/uat/req0296-0297-scale-uat.mjs`**：
   - 登录凭据优先支持 `LUCY_DEMO_ADMIN_ID`/`LUCY_DEMO_ADMIN_PASSWORD`/`LUCY_DEMO_LOGIN_FILE`（回退原 `uatowner0296` + `.owner-password`）；
   - 默认可用性压测模式（`UAT_CACHE_BUST=0`、`UAT_TRACE=0`）采用双缓冲分钟桶 Epoch 轮换预热：`t=0s` 单路预热 `anchor_0`（预热失败计入 `warmupFailures` 不洗绿）、默认 `UAT_CONCURRENCY=4`，每 20s 单路递增 `epoch` 预热新键 `anchor_0 - epoch * 60_000` 全部目标窗口后原子切换 `activeAnchorMs`（避开服务端 30s 固定非滑动 TTL 到期惊群，保证冷未命中并发严格 = 1）；`UAT_TRACE=1` 时显式跳过摘要预热与轮换；
   - `evaluateAagc04` 补齐顶层 `failureReasons: string[]` 与 `summaryMetrics`（含 `ratio503`），并在 `req0296-0297-scale-uat.test.mjs` 补齐 2026-12-22 30,146 次 503 历史样本回放测试。
2. **`scripts/uat/roles-agent-scale-stress.mjs`**：
   - 增加 `isMain` 守卫并将 `mkdirSync(OUT_DIR)` 移入 `main()`，导出 `apiRetry`、`evaluateVerify`、`runLoadLoop`、`evaluateLoad`、`evaluateBurst` 供单测直接导入；
   - 修复 `cmdLoad` 在 `planned >= planTotal` 时提前 `resolve()` 的竞态 Bug（仅 `clearInterval(timer)`，等待全部在途请求收口）；
   - 将 `apiRetry` 返回的 `firstStatus`/`attemptsUsed`/`retried5xx`/`retried429` 完整写入 `cmdSeed`/`cmdCleanup` 报告与 `retryTotals`，为 `cmdSeed` 补齐进程连续性校验，并为 `apiRetry` 退避循环条件行加唯一行内豁免注释；
   - 新增 `scripts/uat/__tests__/roles-agent-scale-stress.test.mjs` 单测。
3. **`scripts/uat/ops-step-suite.mjs`**：
   - 增加 `isMain` 守卫、延迟按需加载 Playwright、同时兼容 `--only=07` 与 `--only 07`、优先支持 `LUCY_DEMO_ADMIN_*`（回退原 `PRIV/login.json`）；
   - `case07` 补齐两次 `stdout-failure` 返回 `200` 断言、`sync-section` 精确 `202` 断言、`GET /api/admin/ops-steps` 返回 `200` 且校对真实顶层平铺字段（`stdoutWriteFailed === true && stdoutDroppedCount > 0`、`fileWritable` 枚举合法）；
   - `main()` 接入套件级进程连续性门禁，并新增 `scripts/uat/__tests__/ops-step-suite.test.mjs` 单测。
4. **静态防回潮门禁与 CI 契约同步**：
   - 新增 `scripts/lint/uat-anti-greenwash-gate.mjs`（递归扫描 `scripts/uat/**/*.{mjs,js,mts,ts,py}`，排除测试；支持 `// anti-greenwash-allow: <rule> (<reason>)` 唯一语法）、`scripts/lint/uat-anti-greenwash-baseline.json` 与 `scripts/lint/uat-anti-greenwash-gate.test.mjs`；
   - 在 `package.json` 注册 `lint:uat-anti-greenwash` / `lint:uat-anti-greenwash:test`，接入 `scripts/gates/run-spec-suite.sh`；
   - **同步更新 `scripts/gates/lucy-ci-workflow.test.mjs:403-407`**（追加 `"lint:uat-anti-greenwash"` 至精确命令数组断言）；
   - **同步更新 `scripts/gates/root-test-registry.json`**（登记全部 5 个新增 `*.test.mjs`：`process-continuity-gate.test.mjs`、`req0296-0297-scale-uat.test.mjs`、`roles-agent-scale-stress.test.mjs`、`ops-step-suite.test.mjs`、`scripts/lint/uat-anti-greenwash-gate.test.mjs`）；
   - 同步登记 [`docs/governance/test-layers-and-release-gates.md`](../governance/test-layers-and-release-gates.md) §2 与 §8（落盘清单第 8 条）。

### Wave 3：隔离实栈 UAT 执行与收口（`SC-07`, `SC-09`）

1. **前置自动化与 CI 契约门禁**：执行全部 `node --check`、`node --test`、`npm run test:ci-workflow-contracts`、`npm run lint:uat-anti-greenwash`、`npm run lint:spec-suite`。
2. **第一梯队 Day-0（隔离 Docker `lean` 栈）**：
   - 启动隔离 Compose 项目（显式注入 `LUCY_OPS_STEP_UAT=1`），依次执行 `UGCG-R0`、`UGCG-01`、`UGCG-02`、`UGCG-05`、`UGCG-06`、`UGCG-08`；
   - 执行 `UGCG-07`：读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json` 精确 WebUI Node `pid`，在哨兵与连续性窗运行期间发送 `SIGKILL`，验证容器 `RestartCount === 0` 且门禁 100% 捕获 `process_run_id_changed` + `unclean_exit_detected` 并返回 `exit 1`。
3. **第二梯队 Scale 复验（隔离 Docker `scale` 栈）**：
   - 先跑 `npm run uat:scale-baseline` 确认退出码 0；
   - 依次执行 `UGCG-03`（默认双缓冲 Epoch 轮换预热 + `concurrency=4` 压测 100% 200 PASS）与 `UGCG-04`（`UAT_CACHE_BUST=1 UAT_CONCURRENCY=8` 实栈触发 503 且门禁 `FAIL` exit 1）。
4. 全部隔离栈跑后 `docker compose -p <project> down`（保留 named volume），脱敏跑次报告落 `docs/qa/uat/suites/uat-greenwash-and-continuity-gate/runs/`，同步更新三台账与错题本状态。

## 4. 验收

- **本机自动化**：`process-continuity-gate.test.mjs`、`stability-sentinel.test.mjs`、`req0296-0297-scale-uat.test.mjs`、`roles-agent-scale-stress.test.mjs`、`ops-step-suite.test.mjs`、`uat-anti-greenwash-gate.test.mjs`、`req0310-continuity.test.mjs` 全部 PASS。
- **CI 契约与静态门禁**：`npm run test:ci-workflow-contracts`、`npm run lint:spec-suite`、`npm run lint:uat-anti-greenwash`、`npm run lint:status-vocab`、`npm run lint:status-funnel`、`npm run lint:inventory-stage`、`npm run lint:e2e-ledger` 全部 0 违规。
- **实栈 UAT**：`UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE` 全部用例 `UGCG-R0`、`UGCG-01`–`UGCG-08` 在隔离 Docker `lean` + `scale` 栈实跑通过并落盘 `runs/` 报告。

## 5. 完成定义（DoD）

- `SC-01`–`SC-09` 全部具备本机自动化、CI 契约与隔离 Docker 实栈可复核证据；
- 未改动任何 `webui/server/` 或 `webui/src/` 产品运行时文件；
- `root-test-registry.json`、`lucy-ci-workflow.test.mjs` 与 `docs/governance/test-layers-and-release-gates.md` 已同步登记并通过 `npm run test:ci-workflow-contracts`；
- 错题 `2026-12-25` 状态更新与三台账（需求池、Spec 头部、测试台 INDEX、`e2e-ledger.md`）一致同步；
- 仅证明本工程门禁功能合同收口，不表示产品版本可上线或替代发布取证。

## 6. 风险与缓解

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| 工作树既有 8 个 S1 预研脚本被误随 S2 冻结 PR 提交 | 违反 S2≠S3 且因未登记 `root-test-registry.json` 打红 CI | S2 提交前严格核查 `git diff --cached --name-only` 仅含 `docs/`；S3 获授权后按 Spec v1.1 逐项重写并同步 CI 契约 |
| `stability-sentinel --mode=gate` 缺凭据 `exit 2` 打断既有压测入口 | 影响 `integration-mcp-capacity-run.mjs` 等自动化压测 | Wave 1 同步改造 `soak-sentinel-companion.mjs` 透传连续性参数并迁移调用方，补齐 `stability-sentinel.test.mjs` 回归 |
| `scale` 栈 60s 压测跨固定 30s TTL（非滑动）或分钟边界触发 `audit_summary` 串行排队超时（5.1s） | `UGCG-03` 因脚本自身同时击穿缓存而误红 | 采用双缓冲分钟桶 Epoch 轮换预热（`t=0s` 预热 `anchor_0`，每 20s 单路预热新键 `anchor_0 - epoch * 60_000` 后原子切换 `activeAnchorMs`，冷未命中并发严格 = 1），超额冷未命中独立归 `UGCG-04` |
| `UGCG-07` `SIGKILL` 误杀 supervisor 或非目标容器 | 导致共享开发栈中断或测不准 `RestartCount === 0` | 强制使用独立 Compose 项目名与端口，且通过读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json` 的精确 `pid` 发送 `SIGKILL`，禁止模糊 `pkill -f` |
| 静态防回潮门禁误伤全库既有历史脚本导致 CI 阻塞 | 阻断无关 PR 合入 | 采用只减不增基线文件 `uat-anti-greenwash-baseline.json` 冻结历史存量，仅对 5 个已治理文件及新增脚本零基线豁免硬拦截 |

## 浏览器验证

不适用：本条仅涉及 `scripts/uat/` 门禁脚本、静态反模式检查与 CI 契约登记，不改变用户可见 WebUI 表面，默认不做前台浏览器验证。
