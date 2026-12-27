# REQ-0328 调用监控长窗口隔离与可用性回归

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0328 |
| 阶段 | S3｜ |
| 优先级 | P0 |

[手动预检](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/manual-01/report.md) 出现 WebUI 替换及 502/503。解决调用监控长窗口占用主线程的风险，补充并发存活和进程连续性回归，单独保留生产归因缺口。委托人 2026-12-27 批准三个并行专项。前两项归本条，第三项仅按 REQ-0327 升级保障范围推进。

[Spec](../../specs/lucy-20261227-req0328-call-monitor-spec.md) · [Plan](../../plans/lucy-20261227-req0328-call-monitor-plan.md) · [UAT](../../qa/uat/suites/req0328-call-monitor/suite.md)（NOT RUN）
