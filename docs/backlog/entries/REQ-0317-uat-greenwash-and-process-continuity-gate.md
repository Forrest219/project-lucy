# REQ-0317：UAT 防 503 洗绿与进程连续性硬门禁治理

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0317` |
| 类型 | `工程治理` |
| 优先级 | `P0（不入核心分母）` |
| 阶段 | `S5`（UAT PASS WITH FINDINGS 已收口，零产品运行时代码改动，≠ 可上线；以配对 Spec 头部「阶段」格为唯一事实源） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入 S3 开发实施前须完成独立终审（S2 终稿确权）并取得委托人明示开发授权 |

## 来源与背景

- **提出日期 / 来源**：2026-12-25 · 错题复盘 [`2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md`](../../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md)（源自 `REQ-0296` `AAGC-04` 2026-12-22 scale UAT 洗绿事件与全库 `scripts/uat/` 排查）
- **现象与痛点**：
  1. **状态码洗绿**：`scripts/uat/req0296-0297-scale-uat.mjs` 在 `AAGC-04` 出现 **30,146 / 30,348 次 `503 AUDIT_QUERY_BUSY`（99.33%）** 时仍因 `calls.every(c => c.status !== 502)` 判 `PASS`；`scripts/uat/roles-agent-scale-stress.mjs` 的 `cmdVerify` 对 `503`/`429` 静默重试达 10 次洗绿且 `cmdLoad`/`cmdBurst` 无非零退出码门禁；`scripts/uat/ops-step-suite.mjs` `UAT-OPS-STEP-07` 使用 `status < 500` 放行 4xx。
  2. **容器内进程重启失明**：容器内由 `lucy_supervise_webui_and_ktx` 托管 Node 子进程，OOM 或未捕获异常导致进程被原地拉起时 Docker `RestartCount` 与 `State.StartedAt` 均不变。2026-12-22 scale UAT 期间发生 2 次 `unclean_exit_detected`，但仅检查 `docker inspect` 的脚本与仅看 `uptimeS` 的 `stability-sentinel.mjs` 均未将其作为 fail-closed 硬门禁阻断。
  3. **缺少防回潮门禁**：仓库缺乏针对已治理脚本及新增 UAT 脚本的反模式静态检查（防止再次引入 `!== 502`、`< 500` 等洗绿断言）。

## 期望方向（非实现承诺）

- 抽离并规范化共享进程连续性门禁库 `scripts/uat/lib/process-continuity-gate.mjs`（HTTP 诊断端点 + 容器黑盒文件双通道，全字段 **fail-closed**，校验 `processRunId` 恒定、`totalMatched` 与 `lastUncleanExit` 零异常退出）。
- 升级 `scripts/uat/stability-sentinel.mjs` `--mode=gate`，纳入 `processRunId` 恒定、`unclean_exit_detected === 0` 与诊断缺失 fail-closed 硬红线，补齐 401 重登复采与无凭据显式降级边界。
- 修复 `req0296-0297-scale-uat.mjs`、`roles-agent-scale-stress.mjs` 与 `ops-step-suite.mjs` 的弱断言、静默吞 503、竞态收口与负载/负控混账问题，统一非零退出码。
- 建立轻量静态防回潮门禁（只减不增基线），对已治理脚本及新增 `scripts/uat/*.mjs` 阻断典型洗绿反模式。

## 非目标与边界

- **不修改 `webui/server/` 与 `webui/src/` 产品运行时代码**（不新增或改动产品 API、不改 `audit_summary` 限流槽位或缓存算法、不改 MCP 问询热路径）。
- 本期不一次性重写全库剩余 10 个仅查 `docker inspect` 的历史存量 UAT 脚本（分批迁移归 Phase 2 后续条目，保留基线登记）。
- 不替代产品功能 UAT、发布取证或 UAT-MIP 性能基线。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 错题本：[2026-12-25 UAT 洗绿与缺 processRunId 门禁](../../lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md)
- 配对 Spec：[lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md](../../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md)（v1.1，S5）
- 配对 Plan：[lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md](../../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md)（v1.1，S5）
- 独立终审：[2026-12-25 REQ-0317 S2 独立对抗终审记录](../../reviews/2026-12-25-req0317-s2-final-review.md)
- 收口记录：[2026-12-25 REQ-0317 S3→S5 功能合同收口记录](../../reviews/2026-12-25-req0317-s5-closure-record.md)
- 测试台套件：[UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE](../../qa/uat/suites/uat-greenwash-and-continuity-gate/suite.md)（[2026-12-25 lean+scale 跑次报告](../../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md)，`PASS WITH FINDINGS`）
