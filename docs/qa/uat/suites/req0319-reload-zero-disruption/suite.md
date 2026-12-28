# UAT Suite: `UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`

| 字段 | 内容 |
| --- | --- |
| 套件编号 | `UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION` |
| 目录 | `docs/qa/uat/suites/req0319-reload-zero-disruption/` |
| 对应需求 | [REQ-0319](../../../backlog/entries/REQ-0319-reload-zero-disruption-and-session-resilience.md) |
| 对应 Spec | [REQ-0319 Spec](../../../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md)（v1.2，S4.1） |
| 对应 Plan | [REQ-0319 Plan](../../../plans/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-plan.md)（v1.1，S4.1） |
| 目标版本 | `v0.45.0` |
| 验证面 | `api` · `mcp`（`mip linked` 关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)；不改变 WebUI 表面，免浏览器臂） |
| 门禁协同 | 强制接入 `REQ-0317`（`ed58e5f6`）`process-continuity-gate` / `stability-sentinel --mode=gate` 与 `npm run lint:uat-anti-greenwash` |
| 状态 | S4.1｜Day-0 本地 Docker **2C/4Gi** r10 `7/7 PASS`（[report](runs/2026-12-28-local-docker-r10/report.md)）：UAT-01 绑定 `targetGeneration=3`/`sseGeneration=3`、20/20 SSE 单帧、`closedBeforeFinish=0`；UAT-06 长重载负控 7/7 为 `503 EXECUTION_RUNTIME_RELOADING` 标准信封并恢复 200。第 3 轮复核的 M4/M5/M6/m1 已闭合（[CR 处置](../../../reviews/2026-12-28-req0319-codex-cr-disposition.md)）；第二梯队/MIP/M7/m2 待补；≠ 可上线 |

## 套件文件

- [用例清单（cases.md）](cases.md)
- [夹具与环境档位（fixtures.md）](fixtures.md)

## 验收范围与退出准则

- **第一梯队 Day-0（隔离 Docker `lean` 栈）**：`UAT-0319-R0` 及 `UAT-0319-01`–`05` 全部 `PASS`，短重载期间严格 **100% HTTP 200（`503 = 0`）**、`subscription_closed_before_finish = 0`，`UAT-0319-01`/`03` 进程连续性门禁 `PASS`。
- **第二梯队**：多管理员高频并发混部压测（挂接 `stability-sentinel --mode=gate`）及受影响场景 [UAT-MIP](../mcp-inquiry-performance/suite.md) 无性能回退。
- 跑次脱敏报告落本目录 `runs/` 并同步登记 `docs/qa/uat/INDEX.md`。
