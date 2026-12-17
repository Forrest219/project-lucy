# UAT-SUITE-MYSQL-DETAIL-DUPLICATE-PRESERVATION

| 项目 | 内容 |
|---|---|
| 范围 | [REQ-0267](../../../../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md) · [Spec](../../../../specs/lucy-20261215-mysql-detail-duplicate-preservation-spec.md) · [Plan](../../../../plans/lucy-20261215-mysql-detail-duplicate-preservation-plan.md) |
| 验收面 | strict / mcp，Docker lean，真实纯 MCP 双身份，无 WebUI 变更 |
| 输入 | [夹具](fixtures.md) · [必测用例](cases.md) · [RG42-20 历史入口](../hive-partition-upgrade/suite.md) |
| 性能 | `mip linked` · 完整改动涉及共享代理的执行路径、权限复核和预算结算。须跑同候选 [UAT-MIP pr](../mcp-inquiry-performance/suite.md) 和 MD-08 受影响场景专项对照。 |
| 判定 | **BLOCKED（PARTIAL）**。[2026-12-17 候选 36567168 推进](runs/2026-12-17-36567168/report.md)：MD-05 发布切代窗口、MD-06 单名额因果、MD-07 MySQL 5.7/8.0/8.4 × 仅 driver/显式六组均 PASS；[0c5d2766 复验](runs/2026-12-17-0c5d2766/report.md) MD-01–04 与 MD-08 审计/预算、UAT-MIP pr 双侧 340/340 无回退。MD-07 原生 Doris/Hive、兼容代理与升级前端点清单仍缺证，未达 S5。[最终候选复验](runs/2026-12-16-6c4952c1/report.md)保留审计等待间隙首败与修复证据。[主干复验](runs/2026-12-16-75967c04/report.md)双身份原例 12/12，MD-05–07 未完成，MD-08 PR 档和稳定性哨兵失败。[2026-12-15 双身份实测](runs/2026-12-15-e9613ea0-dirty/report.md)保留 BLOCKED 及执行器零尝试失败。[工程回归](../../../../reviews/2026-12-15-req0267-fix-verification.md)单独记录。[历史实查](../../../../reviews/evidence/2026-12-14-v042-full.json#L4754-L4795) FAIL 单独保留。 |

先锁定候选提交、镜像摘要、架构、配置及权限代、数据和请求摘要、有效限额、客户端版本和局部对照请求。修复前复现与候选分别记录。真实客户端独立建会话，经公开入口调用，逐例检查协议错误、业务载荷、独立真值、实际派发与审计。Day-0 先跑 MD-01 原请求、04 行列正反对照、07 聚合与 Doris/Hive。之后完成全套和性能对照。禁止用 mock、直接查库、规划或代码审查替代 MCP。

在本目录 `runs/<日期>-<候选>/` 留报告与逐次清单，按请求关联 SC、用例、身份、追踪号、预期及实际结果摘要、耗时、行数、重复数、派发、错误与恢复。仅限脱敏证据，不提交令牌、客户行或私有配置。保留首败及重试，失败优先记 FAIL，缺环境、独立证据或基线记 BLOCKED，尚未执行记 NOT RUN。八项均必做且性能门禁满足方可 PASS。变更候选后整套重跑，不能拼接通过。
