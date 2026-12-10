# 行数披露 FUP｜2026-12-10 Hive 共用取证

| 项 | 记录 |
|---|---|
| Suite | `UAT-SUITE-MCP-ROW-CAP-DISCLOSURE-FUP` |
| 判定 | **BLOCKED**，仍有必做项缺少验证 |
| 环境 | OrbStack Docker，Doris 外部 HMS Catalog，真实纯 MCP；候选 `3445b52b30f276755dd69239c9cc8fb1755a727e` |
| 共用跑次 | [Hive 0.41 升级 UAT](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/report.md) |

| 用例 | 本轮判定 | 证据或剩余项 |
|---|---|---|
| RCD-F03 | 通过 | 真实聚合触顶与短页均对账。请求 5,000 行时，获准的 500 行如实披露没有更多。受控上游验证截断、不可得行数、注入失败最小载荷。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/rcd-f03-aggregate.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-policy-window.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-controlled-assertions.log) |
| RCD-F05 | 部分 | 纯 MCP 两分区合查已证明全局上限。仍需真实 ksxc 载体验证不把截断称作完整，并保留去重、全局 Top-N 行为证据。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/rowcap-partition-summary.json) |
| RCD-F06 | 部分 | 已复现无可信行标识拦截。复合键回执有受控测试，待补发布后的真实复合键来源与改前权限和结果对照。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/hdr03-unproven-identity.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-controlled-assertions.log) |
| RCD-F07 | 部分 | 已有字节预算受控断言，聚合实测也在预算内。待补真实宽行临界及按同游标缩小批次后重试。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/rcd-f03-aggregate.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/fup-controlled-assertions.log) |
| RCD-F08 | 通过 | 完整、基础与回退握手下发分批和预算耗尽后的指引，相关合同与手册已勾对。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/rcd-f08-instructions.json) |
| RCD-F09 | 通过，记录既有漂移 | 工具定义与改前镜像无差异，旧解析器读取新可选字段维持原有结果。兼容冒烟的 REQ-0205 既有漂移保留。 [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/hdr05-old-tools.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/hdr05-legacy-parser.json) [证据](../../../hive-partition-upgrade/runs/2026-12-10-formal-hive-upgrade/evidence/rcd-f09-smoke-summary.json) |
