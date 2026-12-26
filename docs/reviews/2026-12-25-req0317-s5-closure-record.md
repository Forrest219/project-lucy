# REQ-0317 S3→S5 功能合同收口记录

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0317 S3→S5 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-25 |
| 撰写人 | Antigravity（协同 Claude Code 实施与独立只读 CR） |
| 委托人 | forrest（2026-12-25 明示授予 S3 开发授权） |
| 基于材料 | [Spec v1.1](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) · [Plan v1.1](../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) · [S2 独立对抗终审](2026-12-25-req0317-s2-final-review.md) · [2026-12-25 lean+scale UAT 跑次报告](../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md) · 分支 `fix/uat-greenwash-and-process-runid-gate` |
| 适用范围 | `REQ-0317` S3→S5 工程门禁合同收口依据；**零产品运行时代码改动**；**≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-25-req0317-s5-closure-record.md` |

## 1. 收口结论

| 需求 | 类型 | 测试台结论 | 阶段 | 实栈跑次证据 |
| --- | --- | --- | --- | --- |
| `REQ-0317` | 工程治理 P0（不入核心分母） | **PASS WITH FINDINGS**（`UGCG-R0, 01, 02, 04, 05, 06, 07, 08` 全绿；`UGCG-03` 正控 `24h,7d` 1,316/1,316 全 200 PASS，默认 `24h,7d,30d` 诚实拦截产品侧 Finding `F-01`） | **S5** | [2026-12-25 lean+scale 跑次报告](../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md) |

- 本条为工程治理门禁合同收口，**不修改任何 `webui/server/` 或 `webui/src/` 产品运行时代码**，不触及 MCP 问询热路径与 WebUI 前台可见面。
- 功能合同收口与测试台 `PASS WITH FINDINGS` **均不等于可上线**；代码位于分支 `fix/uat-greenwash-and-process-runid-gate`，待后续评审合入 `main`。

## 2. 协作实施与独立代码评审（Wave 1–2）

- **Claude Code 协同实施**：严格按 Spec v1.1 与 Plan v1.1 分波次落地：
  - **Wave 1**：`scripts/uat/lib/process-continuity-gate.mjs`（HTTP 纯服务端时钟锚定 + `totalMatched` + 容器黑盒 `tsMs`/`ENOENT` vs 读错/解析损坏/`runtime-heartbeat.prev.json` 5s 兜底 + 6 条 fail-closed 硬红线）、`scripts/uat/stability-sentinel.mjs`（默认严格门禁缺凭据 `exit 2`、`--continuity-mode=http|container|off`、`--allow-unauthenticated-no-continuity`、401 当轮即时重登复采、服务端时钟锚定与 `lastUncleanExitDetectedAt` 校验）、`scripts/uat/lib/soak-sentinel-companion.mjs` 透传与 `scripts/uat/integration-mcp-capacity-run.mjs` 迁移。
  - **Wave 2**：`scripts/uat/req0296-0297-scale-uat.mjs`（双缓冲分钟桶 fixed-rate 20s Epoch 轮换预热、`100% HTTP 200`、失败退避完整 `intervalMs`、`failureReasons`/`summaryMetrics` 与 30,146 次 503 历史样本回放）、`scripts/uat/roles-agent-scale-stress.mjs`（去 `cmdVerify` 静默吞 503、修 `cmdLoad` 提前 `resolve()` 竞态、完整 `retryTotals` 留痕与全命令连续性门禁）、`scripts/uat/ops-step-suite.mjs`（`UAT-OPS-STEP-07` 精确 200/202 与顶层平铺字段断言、`--only=07`/`--only 07`、延迟按需加载 Playwright 与套件连续性门禁）、静态防回潮门禁 `scripts/lint/uat-anti-greenwash-gate.mjs` + 只减不增基线 `scripts/lint/uat-anti-greenwash-baseline.json`（6 条历史 `docker-inspect-only-restart` 存量、5 个已治理脚本零基线豁免）、以及 `package.json` / `scripts/gates/run-spec-suite.sh` / `scripts/gates/lucy-ci-workflow.test.mjs` / `scripts/gates/root-test-registry.json` / `docs/governance/test-layers-and-release-gates.md` 同步登记。
- **独立只读 Code Review（`4f74791b`）**：首轮检出 3 项 Major（`stability-sentinel` 在 `window.until` 缺失时误回退数小时前的 `startedAt`、`interruptibleSleep` 长间隔定时器泄漏、Epoch 轮换 fixed-delay vs fixed-rate 节拍偏差）与 4 项 Minor，由 Claude Code 全部修复并补齐单测后，复审裁决 **`PASS`**。
- **实栈 UAT 顺带修复**：Scale 实栈诊断期间捕获 `runEpochRotationLoop` 在轮换预热失败时 `waitMs=0` 空转重试边界缺陷，已修补为退避完整 `intervalMs` 并补齐单测回归。

## 3. 自动化与实栈证据链

| 验证项 | 范围与结果 | 结论 |
| --- | --- | --- |
| 门禁单元测试（7 文件） | `process-continuity-gate`、`stability-sentinel`、`req0296-0297-scale-uat`、`roles-agent-scale-stress`、`ops-step-suite`、`uat-anti-greenwash-gate`、`req0310-continuity` 合计 **73/73 PASS** | **PASS** |
| 静态防回潮门禁 | `npm run lint:uat-anti-greenwash` 扫描 246 文件，基线内历史违规 6，新增 0，STALE 0 | **PASS** |
| CI 契约与测试登记 | `npm run test:ci-workflow-contracts` **100/100 PASS**（含 `root-test-registry` 与 `run-spec-suite.sh` 精确命令数组） | **PASS** |
| Spec 与三台账门禁 | `npm run lint:spec-suite` & `npm run lint:evidence-redaction` 零违规 | **PASS** |
| 隔离 Docker `lean` Day-0 | `project-lucy:demo @ 88eb2127`（`gitDirty=false`），`UGCG-R0/01/02/05/06/07/08` **7/7 PASS**（含精确 PID `467` `SIGKILL` 后 Docker `RestartCount: 0 → 0` 且双门禁 100% 捕获 `process_run_id_changed` + `unclean_exit_detected`） | **PASS** |
| 隔离 Docker `scale` 复验 | 同隔离栈灌满 `scale-baseline`（审计 `1,001,238` 行 / 30d `200,525` 行，`check-uat-scale-baseline` 退 `0`）：`UGCG-04` 实栈触发 `22/30`（`73.33%`）503 诚实退出 `1` **PASS**；`UGCG-03` 正控 `24h,7d` **1,316/1,316 全 200 PASS**，默认 `24h,7d,30d` 诚实拦截产品侧 Finding **`F-01`** 退出 `1` | **PASS WITH FINDINGS** |

## 4. 遗留与边界（不洗绿）

1. **外置产品 Finding `F-01`（不在 `REQ-0317` 范围 → `REQ-0321`）**：`project-lucy:demo @ 88eb2127` 在 `200,535` 行 30d 审计数据下，单次空载 `30d` `includeSummary=1` 查询耗时 `7,175ms > 5,000ms` 触发 `summaryDegraded: true` 且无法缓存，导致含 `30d` 的默认 `UGCG-03` 压测必然触发 503 与预热失败。因本需求严禁修改 `webui/server/`，保留为外置 Finding 并已由 `REQ-0321` 独立承接推进。
2. **Phase 2 存量迁移（不在本条出口）**：`scripts/lint/uat-anti-greenwash-baseline.json` 中登记的 6 个历史 `docker-inspect-only-restart` UAT 脚本继续由只减不增基线冻结，归 Phase 2 后续分批迁移至 `process-continuity-gate.mjs`。
3. **无产品运行时改动确认**：本次交付 `git diff --name-only origin/main...HEAD` 严控在 `scripts/uat/`、`scripts/lint/`、`scripts/gates/`、`package.json` 与 `docs/`，零触碰 `webui/server/` 与 `webui/src/`。
