# REQ-030-115 问数原文采集 P0 止血（begin 措辞与必填性）

P1 · 目标 v0.43.0 · 2026-12-14 挂号。承接客户《Lucy问数原文采集-开发方案-20261211》P0 条目与 [修复 Plan](../../plans/lucy-20261214-question-verbatim-capture-fix-plan.md) 的 2026-12-14 代码核实结论。委托人确认未修复部分统一落 `lucy-v0.43`，不走 `v0.41` hotfix。

已修复部分：服务端采集链路已随 [REQ-0218](REQ-0218-inquiry-question-capture.md) 合入 `v0.41.1`（`5e1cc4f8`）。本条只承接未修复部分：`lucy_begin_question` 描述与 instructions 由 "Recommended" 改为强制口径、删除"跳过 begin 无代价"语义；（确权时裁决）`question` 是否进入 `required`。

边界：超出 REQ-0218 v1.2 冻结范围（SC-01–12），须独立 Spec、终稿确权与开发授权后方可改运行代码。改动前须完成生产取证（生产版本是否 ≥ `v0.41.1`、`LUCY_STORE_QUESTION_PREVIEW` 现值、2026-10-08 中断归因）。`question` 必填属合同变更，须验证旧客户端与纯 MCP 主路径不回归。

后续关联：客户端钩子与 ingest 按 [修复 Plan](../../plans/lucy-20261214-question-verbatim-capture-fix-plan.md) 在 v0.43.0 采集轨另行立项或并入 REQ-0218 增量；数据工具必填 `question` 走 REQ-0218 P1-B（v0.45.0）。
