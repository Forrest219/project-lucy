# REQ-0272 · 隐藏字段后仍可发现可见来源信息

| 元数据 | 内容 |
|---|---|
| 类型与阶段 | 正确性修复 · P1（建议） · S4.1 · 目标 v0.42.3，开发授权已获得 |
| 来源 | [三表模拟复测](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md) HDP-11，2026-12-14 |
| 关联 | [REQ-030-012](../../specs/lucy-20261107-semantic-source-field-exposure-spec.md) D20–22、SC-21；[REQ-0271](REQ-0271-hive-grain-disclosure.md) 负责粒度解释 |

已授权表隐藏非粒度列后，合法日期查询成功，来源说明连续不可用。恢复字段后说明恢复。目标是让纯 MCP 调用者发现可见列并完成原查询，同时对无法证明安全的输出保持拒绝。保留发布时对隐藏粒度引用的检查。原始故障仅在本机模拟确认。

配对文档 · [Spec](../../specs/lucy-20261214-visible-source-discovery-spec.md) · [Plan](../../plans/lucy-20261214-visible-source-discovery-plan.md)
