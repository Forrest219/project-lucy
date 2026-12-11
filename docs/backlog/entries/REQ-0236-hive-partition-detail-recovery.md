# REQ-0236：Hive 分区明细查询恢复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0236` |
| 类型 | 事故修复 |
| 优先级 | 建议 P0（不入既有核心分母） |
| 阶段 | S4.1，以 Spec 头部为准 |
| 目标版本 | `v0.41.0` |
| 授权边界 | 2026-12-10 终稿已确权，同日开发授权已获得 |

## 来源与背景

2026-12-10 委托人要求优先恢复用户通过 Lucy 查询 Hive 分区明细。现场 LUCY-017 中，合法用户指定分区并请求无业务度量明细，在生成 SQL 前收到 `field_exposure_unavailable`。0.41 本机 Docker 已验证发布状态正常时，Doris 外部 Catalog 上的 Hive 夹具能返回 1,000 行。REQ-0225 已修复发布基线证据被挤出和部分手动重建索引漏确认的路径。现场持续报错的触发条件仍待归因。[交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)

## Action 1｜现场 FDE 配置与恢复

现场实施与 0.41 联合验收见 [FDE 工作指南](../../runbooks/v0.41-hezhou-fde-guide.md) 和 [发布硬门禁](../../releases/v0.41.0-scope.md#hezhou-release-gate)。

1. 用原业务集成身份固定受影响的连接、表、分区值和所需明细列。取一张原报错表与一张业务大表，记录每行的业务含义、可证明唯一的单列或组合键、分区列类型和值格式、明确启用和授权的字段。发现键无法证明唯一时，记录差异及样例，由数据所有者确认真实颗粒度。
2. 按已有语义资产流程发布，核验实际生效的来源定义、明细颗粒度、字段授权和发布状态。按发布状态给出的恢复动作处理后，用原身份重跑同一个请求。分区说明包含格式和示例。业务确有计数需求时，可配置 `row_count`，明细验收使用无业务度量的请求。
3. 对单分区分别请求 1 行和 1,000 行，对照 Doris 直查的所选列、行数和分区。若已发布且授权正确的请求仍被拒，记录 `traceId`、阶段、原因、生成 SQL 与否及发布前后结果，移交产品定位。实际受影响的连接形态用原入口复测。

## Action 2｜建议纳入 0.41 的产品恢复

- 合法用户在原纯 MCP 入口指定日期或分区、所需字段和 `limit=1000`，首次请求可返回真实明细。以原故障同形复现为红测，升级或语义发布后以相同身份、相同请求返回正确结果为绿测。
- 配置缺失、发布未生效、产品内部故障和数据源失败分别返回易懂的原因、是否已执行、由谁处理、可执行下一步与追踪号。可恢复状态恢复后，用户可直接重试原请求。权限负例继续覆盖。
- 复用 REQ-0225 的状态与恢复能力。若根因落在其已覆盖机制，交付重点为升级后的恢复与症状回归。若确认剩余产品缺口，评审后合入对应的最小修复。REQ-0235 及 Hive 连接管理面另按已有合同推进。

## 关联

- [产品、语义与 UAT 三线补齐计划](../../plans/lucy-20261211-hezhou-detail-gap-closure-plan.md)：优先定位客户取 1 行仍 FE 的断点，再独立推进 ORC 取全；不改变本条 scoped 收口状态。
- [常青需求池](../README.md) · [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md) · [REQ-0237 全量取数](REQ-0237-hive-partition-complete-detail-retrieval.md)
- [Spec](../../specs/lucy-20261210-hive-partition-detail-recovery-spec.md) · [Plan](../../plans/lucy-20261210-hive-partition-detail-recovery-plan.md) · [UAT](../../qa/uat/suites/hive-partition-upgrade/suite.md)
