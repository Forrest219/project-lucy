# UAT-SUITE-REQ0344-MANAGED-BATCH

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-REQ0344-MANAGED-BATCH |
| 文档类型 | UAT Suite |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [REQ-0344](../../../../backlog/entries/REQ-0344-managed-batch-consumption.md) · [Spec](../../../../specs/lucy-20261228-managed-batch-consumption-spec.md) |
| 适用范围 | 内部 UAT 模拟数据 · S-005、SC-01～10 已执行 |
| 输出位置 | docs/qa/uat/suites/req0344-managed-batch-consumption/suite.md |

[计划](../../../../plans/lucy-20261228-managed-batch-consumption-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

前置为独立开发授权、已具备对应实现与受信合成证明。来源区分用户任务、功能合同、对抗与性能回归。首轮执行真实本地进程和纯 MCP，前台浏览器、API 及关联 MIP 分列。先测 SC-01～05，再测 SC-06～10。真实受限数据的跨仓线上验收另开跑次。

[12-29 内部联合验收](runs/2026-12-29-lucy-moz-s005.md) · [平台内部跑次](runs/2026-12-29-req0344-platform.md) **PASS WITH FINDINGS**，发布级 MIP 未验。2026-12-29 按委托人授权取消内部模拟数据的现场确认、真人签批、独立 QA 到场前置。保留真实调度、隔离账户登录、审批职责分离、定向重载和跨产品对照。

[12-29 常驻装配与 MIP 复验](runs/2026-12-29-req0344-mip.md) · Moz 已合入。Lucy 主干接入阻断，发布档确定性 MCP 单独测量 FAIL，正式联合性能验收 BLOCKED。
