# UAT Suite: `UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`

| 字段 | 内容 |
| --- | --- |
| 套件编号 | `UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG` |
| 目录 | `docs/qa/uat/suites/req0316-runtime-stall-watchdog/` |
| 对应需求 | [REQ-0316](../../../../backlog/entries/REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md) |
| 对应 Spec | [REQ-0316 Spec](../../../../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)（v1.1，S4.2） |
| 对应 Plan | [REQ-0316 Plan](../../../../plans/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-plan.md)（v1.1，S4.2） |
| 目标版本 | `v0.44.3` |
| 验证面 | `api` · `mcp`（`mip local` 局部对照；不改变 WebUI 表面，免浏览器臂） |
| 门禁协同 | 强制接入 `REQ-0317`（`ed58e5f6`）`process-continuity-gate` / `stability-sentinel --mode=gate` 与 `npm run lint:uat-anti-greenwash` |
| 状态 | S4.2｜FAIL（[首败 39/48 与错峰 48/48](runs/2026-12-27-strict/report.md) · [v1.1 严格路径复验](../../../../reviews/2026-12-27-req0316-split-and-0310-handoff.md)。[v1.0 候选复测](runs/2026-12-27-recheck/report.md)缺少真实目录证明。[旧跑次](runs/2026-12-26-req0316-lean-2c4g/report.md)与[复核](../../../../reviews/2026-12-27-req0316-recheck.md)保留） |

## 套件文件

- [用例清单（cases.md）](cases.md)
- [夹具与环境档位（fixtures.md）](fixtures.md)

## 验收范围与退出准则

- **第一梯队 Day-0（隔离 Docker `lean` 2C/4Gi 栈）**：`UAT-0316-R0` 及 `UAT-0316-01`–`07` 全部 `PASS`，全程 `processRunId` 恒定（`UAT-0316-02` 熔断负控除外）、`unclean_exit_detected === 0`、`MaxListenersExceededWarning === 0`，纯 MCP `mip local` 局部对照无回退。
- **第二梯队（2C/4Gi 15 分钟混部压测）**：挂接 `stability-sentinel --mode=gate`，`/api/internal/liveness-progress` P99 `< 150ms`、`budget denied` 杀进程次数 `= 0`。
- 跑次脱敏报告落本目录 `runs/` 并同步登记 `docs/qa/uat/INDEX.md`。
