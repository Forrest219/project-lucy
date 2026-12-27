# UAT Suite: `UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`

| 字段 | 内容 |
| --- | --- |
| 套件编号 | `UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT` |
| 目录 | `docs/qa/uat/suites/req0318-async-detail-export/` |
| 对应需求 | [REQ-0318](../../../backlog/entries/REQ-0318-async-detail-export-and-concurrency-isolation.md) |
| 对应 Spec | [REQ-0318 Spec](../../../specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md)（v1.1，S3） |
| 对应 Plan | [REQ-0318 Plan](../../../plans/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-plan.md)（v1.1，S3） |
| 目标版本 | `v0.46.0` |
| 验证面 | `api` · `mcp`（`mip linked` 关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)；不改变 WebUI 表面，免浏览器臂） |
| 门禁协同 | 强制接入 `REQ-0317`（`ed58e5f6`）`process-continuity-gate` / `stability-sentinel --mode=gate` 与 `npm run lint:uat-anti-greenwash` |
| 状态 | S3｜v1.1 开发授权已获得（2026-12-27，允许与 `REQ-0319` 并行；NOT RUN，纯模块/单测可先行，实栈 UAT 待在 `REQ-0319` 并入镜像后执行） |

## 套件文件

- [用例清单（cases.md）](cases.md)
- [夹具与环境档位（fixtures.md）](fixtures.md)

## 验收范围与退出准则

- **第一梯队 Day-0（隔离 Docker `lean` 2C/2Gi 栈）**：`UAT-0318-R0` 及 `UAT-0318-01`–`04` 全部 `PASS`，全程 `processRunId` 恒定、`unclean_exit_detected === 0`、`MaxListenersExceededWarning === 0`。
- **第二梯队**：2 路 100k 行导出 + 30 路交互查询混部压测（挂接 `stability-sentinel --mode=gate`，堆内存增量 `< 80MB`，交互 P95 增幅 `< 20%`）及受影响场景 [UAT-MIP](../mcp-inquiry-performance/suite.md) 无回退。
- 跑次脱敏报告落本目录 `runs/` 并同步登记 `docs/qa/uat/INDEX.md`。
