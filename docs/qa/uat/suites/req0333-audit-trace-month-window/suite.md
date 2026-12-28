# UAT Suite: `UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW`

| 字段 | 内容 |
| --- | --- |
| 套件编号 | `UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW` |
| 目录 | `docs/qa/uat/suites/req0333-audit-trace-month-window/` |
| 对应需求 | [REQ-0333](../../../backlog/entries/REQ-0333-audit-trace-month-window-timeout.md) |
| 对应 Spec | [REQ-0333 Spec](../../../specs/lucy-20261227-req0333-audit-trace-month-window-timeout-spec.md)（v1.1，S4.1） |
| 对应 Plan | [REQ-0333 Plan](../../../plans/lucy-20261227-req0333-audit-trace-month-window-timeout-plan.md)（v1.1，S4.1） |
| 目标版本 | 待排期 |
| 验证面 | `api`（管理端审计追踪；`mip exempt`，不影响 MCP 问询算法） |
| 门禁协同 | 强制接入 `REQ-0317` `process-continuity-gate` / `stability-sentinel --mode=gate` 与 `npm run lint:uat-anti-greenwash` |
| 状态 | S4.1｜`UAT-0333-R0` + `01`–`04` 本地 2C/4Gi **r6 5/5 PASS**（[report](runs/2026-12-28-local-docker-2c4gi-r6/report.md)）：scale 720h trace/legacy × interactive/all 矩阵 8 条（trace 冷/暖最大 533/342ms）、真实 499 取消臂（许可清零、恢复 200、无静默重试）、负控 503 合同、sentinel 88 采样 PASS；腾讯云第 1 轮 720h 200（[report](runs/2026-12-28-tencent-r1/report.md)）；同进程 SC-04 证据仍缺（r5 demo 栈灌库臂失败保留：[r5](runs/2026-12-28-local-docker-2c4gi-r5/report.md)） |

## 套件文件

- [用例清单（cases.md）](cases.md)
- [夹具与环境档位（fixtures.md）](fixtures.md)

## 验收范围与退出准则

- 隔离 Docker `scale`（或经批准的更高资源）执行 `UAT-0333-R0` 与 `01`–`04`；基线 720h 冷/暖读无 `AUDIT_TRACE_READ_TIMEOUT`/503，精确结果；`--inject-event-lag` 负控仍诚实超时。
- 探针与进程连续性证据同窗；首败与重试保留；证据落本目录 `runs/` 并同步登记 `docs/qa/uat/INDEX.md`。
