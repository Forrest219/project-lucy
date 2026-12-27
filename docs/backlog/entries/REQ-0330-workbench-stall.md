# REQ-0330 发布工作台阻塞隔离与 503 回归

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0330 |
| 阶段 | S5｜ |
| 优先级 | P0 |

2026-12-27 腾讯云旧版唯一路由 GET /api/diff 在途期间事件循环停顿 6746 ms，父进程 confirmed_stall 后替换 WebUI。两份各 6,748,186 字节的合成清单在空变更影响分析中复现两次约 9 秒停顿。缺少现场 CPU 栈，保留触发归因限制。委托人批准 A 工作台修复、B 全系统同步阻塞审计、C 回归门禁及验收。未授权发布或换版。

[Spec](../../specs/lucy-20261227-req0330-workbench-stall-spec.md) · [Plan](../../plans/lucy-20261227-req0330-workbench-stall-plan.md) · [UAT](../../qa/uat/suites/req0330-workbench-stall/suite.md)（PASS）
