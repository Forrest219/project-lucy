# 错题：UAT 把故障洗绿（AAGC-04 出现 30,146 次 503 仍判 PASS）且全库缺 `processRunId` 恒定与 `unclean_exit_detected == 0` 硬失败门禁

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-25 |
| 标签 | `gate-gap` `contract-stack` `ux-regression` `sev-high` |
| 环境 | 本机 scale UAT 栈（`admin-audit-guardrails-compile-relief` / `2026-12-22-req0296-uat`、`legacy-c8`）及 `scripts/uat/` 全库门禁 |
| 相关 | [`REQ-0317` 需求正文](../backlog/entries/REQ-0317-uat-greenwash-and-process-continuity-gate.md) · [`REQ-0317` Spec](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) · [`REQ-0317` Plan](../plans/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-plan.md) · [REQ-0296 UAT 报告](../qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md) · [S5 收口记录](../reviews/2026-12-22-req0296-req0297-s5-closure-record.md) · [REQ-0310 运行时稳定性 Spec](../specs/lucy-20261224-req0310-runtime-stability-spec.md) · 前科：[2026-12-01 lean UAT 503 重试放行](2026-12-01-lean-uat-missed-scale-process-stall.md) · [2026-12-09 症状被裁为既有设计](2026-12-09-symptom-seen-classified-as-design-no-followup.md) |
| 状态 | `mitigated`（Phase 1 `REQ-0317` 已 S5 收口，Phase 2 存量 6 个历史脚本迁移待排期） |

## 1. 症状与影响

- 在 `admin-audit-guardrails-compile-relief` 的 2026-12-22 scale UAT（`legacy-c8/AAGC-04.json`）中，8 并发持续 60 秒请求 `/api/admin/audit?includeSummary=1`，共发出 **30,348** 次调用，其中 **30,146 次返回 `503 AUDIT_QUERY_BUSY`（失败率 99.33%）**、仅 202 次返回 `200`（0.67%），但用例直接判 **PASS** 并进入 S5 收口记录。
- 同一次 UAT 跑次（`2026-12-22-req0296-uat/report.md`）中，浏览器 30 天 trace 读取触发了 JS 堆 OOM，容器内 Node 进程被 supervisor 重启 **2 次**（`unclean_exit_detected` × 2，18:39Z / 18:56Z），但 Docker 容器本身未重启（`RestartCount == 0`），导致基于容器级检查的 UAT 脚本对进程崩溃重启完全失明。
- 影响面：属于 **门禁失守**。一旦 UAT 允许 99%+ 503 或进程内崩溃重启仍标绿，验收结论将失去阻断能力，直接把线上级可用性故障放行进发布候选。

## 2. 复现要点

1. 触发 `scripts/uat/req0296-0297-scale-uat.mjs` 的 `AAGC-04`（`concurrency=8`、`durationMs=60000`），请求带 `includeSummary=1` 的审计摘要接口。
2. 脚本在每次循环中实时生成毫秒级 `since`/`until`（`new Date().toISOString()`），且遇到 `503` 后无任何退避立即紧循环重发；服务端 `audit_summary` 并发槽位（单身份上限 5：1 running + 4 waiting）瞬间打满，60 秒内刷出 30,146 次 503。
3. 脚本仅检查 `calls.every((c) => c.status !== 502)` 和 `docker inspect` 的 `RestartCount`/`State.StartedAt`，因此将 99.33% 的 503 与潜在的进程内 supervisor 重启全部判为 `PASS`。

## 3. 根因

分层拆解：

- **门禁断言层（直接洗绿）**：`scripts/uat/req0296-0297-scale-uat.mjs` L144 仅断言 `calls.every((c) => c.status !== 502)`，把 `503`、`500`、`504`、4xx 乃至网络超时 `status=0` 全部放行，未设定 200 占比/非预期 5xx 上限。
- **进程存活观测层（结构性盲区）**：Lucy 容器内由 supervisor（`lucy_supervise_webui_and_ktx`）托管 Node 进程，Node OOM 或未捕获异常退出后由 supervisor 在容器内原地拉起，Docker `State.StartedAt` 与 `RestartCount` 均不变；同时 `/api/health` 本身不返回 `processRunId`。脚本仅调用 `docker inspect` 查容器状态，未在跑前/跑后校验 `/api/admin/diagnostics/runtime-summary` 的 `processRunId` 恒定，也未校验 `/api/admin/diagnostics/causal` 的 `unclean_exit_detected == 0`（及 `totalMatched`）。
- **压测负载与缓存契约叠加层**：`webui/server/runtime/heavy-work-capacity.ts` 将 `audit_summary` 限流为 `HEAVY_MAX_RUNNING_PER_CLASS = 1`、`HEAVY_MAX_WAITING_PER_IDENTITY_CLASS = 4`（单身份最多 5 个并发槽）；`webui/server/admin/audit.ts` 的 `makeSummaryCacheKey(since, until, filterHash)` 按精确毫秒字符串做缓存键。压测脚本每次循环重算 `new Date().toISOString()` 导致 100% cache miss，并在 503 后无退避紧循环轰炸，制造出 30,146 次 503 风暴；而脚本却未区分「受控背压验证」与「正常可用性压测」。

## 4. 为何漏检

1. **反模式断言未被静态或人工拦截**：`!== 502` 这种「只排一个状态码」的断言没有在 UAT 脚本审阅时被驳回；S5 收口只看 `verdict: "PASS"` 与 `/api/livez` 307/307，未核对 `statuses` 原始分布。
2. **全局伴随门禁同样缺口**：`scripts/uat/stability-sentinel.mjs`（L314–320、L327–355）仅靠默认 15s 采样比较 `uptimeS < lastUptimeS - 1` 与 `selfHeal.phase` 判断重启，未纳入 `processRunId` 恒定与 `unclean_exit_detected == 0`，无法兜底首采前崩溃或短窗内快重启。
3. **同类漏洞在全库广泛存在（2026-12-25 全库排查结果，基于 `origin/main @ c902d0d1` 扫描 `scripts/uat/` 386 个文件与 `docs/qa/uat/INDEX.md` 144 个已绿 / 174 个总套件）**：
   - **静默重试吞 503/5xx**：`scripts/uat/roles-agent-scale-stress.mjs`（`c902d0d1` 改前行号 L114、L269）中 `apiRetry` 对 `429` 和所有 `>= 500` 静默退避重试（`cmdVerify` 达 10 次，注释明写应对 503 `DISPLAY_SNAPSHOT_BUSY` 退避至 30 秒），仅返回最后一次响应，把真实 503 洗成绿；且 `cmdLoad`/`cmdBurst` 无非零退出码门禁。
   - **宽泛 `< 500` 断言**：`scripts/uat/ops-step-suite.mjs`（`c902d0d1` 改前行号 L684，`UAT-OPS-STEP-07`）仅断言 `status < 500`，放行所有 4xx。
   - **`unclean_exit_detected == 0` 全库零覆盖**：全库 386 个 UAT 脚本中仅 `scripts/uat/req0296-0297-lean-uat.mjs` 引用过 `unclean_exit_detected`（且仅用于 RBDB-01/02 正向验黑盒捕获），**0 个**常规 UAT 脚本将其设为 `== 0` 硬失败门禁。
   - **`processRunId` 恒定覆盖极低**：全库仅 6 个文件引用 `processRunId`（其中 4 个为 `req0310-*` 及其单测，且未配 `unclean_exit_detected == 0`；`req0296-aagc06-coldstart.mjs` 仅拿它过滤日志而未断言恒定）。另有 10 个脚本（含 `cold-start-slow-disk.mjs`、`req0296-0297-scale-uat.mjs`、`mcp-session-regression.mjs`、`verify-begin-zero-binding.py` 等）仍只靠 `docker inspect RestartCount/State.StartedAt` 查重启；`req0301-audit-trace-read-worker` 2026-12-23 scale UAT 报告也仍依赖容器 PID 与 `restarts=0`。

## 5. 举一反三

1. **禁止「负向排除单一状态码」与「静默重试洗绿」**：下次编写或审阅 UAT 脚本，禁止出现 `status !== 502`、`status < 500` 等宽松断言；非显式负控用例必须使用正向状态白名单（如严格 `=== 200`）并限制非预期 5xx/503 计数为 0。对齐 `scripts/uat/interactive-read-resilience.mjs`（L183）范式：**首尝必须成功，任何首个 503（即使后续重试成功）记失败，重试成功不得抵销失败**。
2. **所有非刻意杀进程的 UAT 必须把进程连续性设为硬失败红线**：跑前采样 `processRunId`，跑后强制断言 `processRunId_after === processRunId_before` 且黑盒诊断 `unclean_exit_detected === 0`；禁止再用 `docker inspect RestartCount` 或容器 PID 替代应用进程连续性校验。
3. **全局伴随哨兵必须升级为统一硬门禁**：`scripts/uat/stability-sentinel.mjs` 的 `evaluateGate` 应把 `processRunId` 漂移与 `unclean_exit_detected > 0` 纳入硬红线，使所有挂载哨兵的套件自动继承该保护，避免每个脚本重复造轮子或遗漏。
4. **背压负控与可用性压测必须严格分账**：验证 `503 + Retry-After` 契约的用例（如 `AAGC-03`、`RBDB-07`）只能作为独立负控用例存在；任何代表用户/系统可用性的压测用例（如 `AAGC-04`）不得把 99% 503 解释为「护栏生效」而判 PASS，报告必须强制展示 `200 / 503 / 5xx` 原始计数与占比。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 入账常青需求池 `REQ-0317`、冻结 Spec/Plan（`v1.1`，**S2 终稿已确权**，见 [S2 终审记录](../reviews/2026-12-25-req0317-s2-final-review.md)）并完善修复验收套件 `UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE`（`UGCG-R0, 01–08`） | **已完成（S2→S5）** | 分支 `fix/uat-greenwash-and-process-runid-gate`；三台账已同步 S5（[S5 收口记录](../reviews/2026-12-25-req0317-s5-closure-record.md)） |
| 按 `REQ-0317` Spec v1.1 完成 `process-continuity-gate.mjs`、`stability-sentinel.mjs`、`soak-sentinel-companion.mjs`、`integration-mcp-capacity-run.mjs`、`req0296-0297-scale-uat.mjs`、`roles-agent-scale-stress.mjs`、`ops-step-suite.mjs` 修复，落地静态防回潮门禁 `lint:uat-anti-greenwash` 与 CI 契约同步，并完成隔离 Docker `lean`+`scale` 实栈复验 | **已完成（S5，UAT PASS WITH FINDINGS）** | 73/73 单测 + 100/100 CI 契约全绿；[2026-12-25 跑次报告](../qa/uat/suites/uat-greenwash-and-continuity-gate/runs/2026-12-25-req0317-lean-scale/report.md) 全覆盖 `UGCG-R0, 01–08`，且诚实拦截外置产品 Finding `F-01`（零洗绿） |
| 梳理剩余仅查 `docker inspect` 的旧 UAT 脚本，统一迁移至 `process-continuity-gate.mjs`（或强制挂载升级后的哨兵） | 未开（Phase 2 后续分批迁移） | 已通过 `scripts/lint/uat-anti-greenwash-baseline.json` 只减不增基线冻结 6 个历史文件，待按套件分批收口 |

## 7. 证据指针

- 洗绿原始结果：`docs/qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/scale/legacy-c8/AAGC-04.json`（`n=30348`，`200: 202`，`503: 30146`，`verdict: "PASS"`）
- 同跑次进程内重启实证：`docs/qa/uat/suites/admin-audit-guardrails-compile-relief/runs/2026-12-22-req0296-uat/report.md`（L29：2 次 `unclean_exit_detected`）
- 缺陷断言脚本：`scripts/uat/req0296-0297-scale-uat.mjs`（L144 `!== 502` 及 `docker inspect` 检查）
- 全库排查关联脚本：`scripts/uat/roles-agent-scale-stress.mjs`（L114、L269）、`scripts/uat/ops-step-suite.mjs`（L684）、`scripts/uat/stability-sentinel.mjs`（L314–355）、`scripts/uat/interactive-read-resilience.mjs`（L183 正面范式）
- 同源重启盲区报告：`docs/qa/uat/suites/req0301-audit-trace-read-worker/runs/2026-12-23-req0301-scale-day0/report.md`（仅验容器 PID 与 `restarts=0`）
