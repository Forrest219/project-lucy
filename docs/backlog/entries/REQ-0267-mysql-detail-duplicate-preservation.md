# REQ-0267 普通 MySQL 原始明细保留重复行

| 字段 | 内容 |
|---|---|
| 目标 | [v0.43.0](../../releases/v0.43.0-scope.md)，正确性修复，建议 P1 |
| 阶段 | S5｜功能合同已收口（2026-12-17，候选 `36567168`）；MD-01–08 全项通过；≠ 可上线；≠ 发布取证。 |
| 合同 | [Spec](../../specs/lucy-20261215-mysql-detail-duplicate-preservation-spec.md) · [Plan](../../plans/lucy-20261215-mysql-detail-duplicate-preservation-plan.md) · [配对测试](../../qa/uat/suites/mysql-detail-duplicate-preservation/suite.md) |
| 设计评审 | [评审与终审记录](../../reviews/2026-12-15-req0267-design-review.md)，原设计已冻结，3dd7ecdf、e9613ea0 后续修复见[工程回归记录](../../reviews/2026-12-15-req0267-fix-verification.md)。 |
| 来源 | 2026-12-14 委托人更正及 [APR-042-001](../../releases/v0.42.0-hezhou-regression-checklist.md#apr-042-001)，0.42 不阻断该单项，技术结果仍为 FAIL |

## 现象与影响

在 RG42-20 的 tblu 连接，interactive 身份经纯 MCP 调用 lucy_query，无度量选择 qm_dau_weather_month 的 start_time、app_name 两列。内部 SQL 扩展到五列后 GROUP BY，合并了一条重复记录。独立查询得到 12 行，实际仅 11 行。[原请求](../../qa/uat/suites/hive-partition-upgrade/v0.42-original-incident-inputs.json)及[实测证据](../../reviews/evidence/2026-12-14-v042-full.json)留作回归基线。当前用户不使用 MySQL。启用此类来源前需独立对账。

## 方案评审与验收

2026-12-16 [并行优化复验](../../qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-16-6c4952c1/report.md)记录 `99be12f9` 的新发现、`6c4952c1` 修复及配对结果。

2026-12-16 [主干复验](../../qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-16-75967c04/report.md)记录移植来源、候选摘要、失败证据和返工范围。

普通 MySQL 超出 [REQ-0255](../../specs/lucy-20261212-plain-detail-source-routing-spec.md) 的 Doris 路由合同。独立评审授权、查询编译与执行路径，保留业务聚合语义，不推定开放原始 SQL 或新增取全资格。

- 在同一冻结快照上经纯 MCP 重放原两列请求，另做五列对照，分别取回 12 行。逐列比较类型、顺序、NULL 和重复次数，不用假唯一键或修改预期绕过差异。
- 覆盖投影后重复、限额、过滤、空结果和合法聚合。两类身份分别对账，确认已有 Doris、Hive 路径不回归。
- 行权限、列隐藏、越表和撤权负控均应生效，合法身份仍能按原权限查询。正式验收挂 [Hive 套件](../../qa/uat/suites/hive-partition-upgrade/suite.md) 的 RG42-20 回归及后续配对测试。
