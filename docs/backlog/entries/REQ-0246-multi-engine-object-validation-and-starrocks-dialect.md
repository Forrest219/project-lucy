# REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固（P2-1／P2-2）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0246` |
| 类型 | 需求 |
| 优先级 | P1（`v0.42.0` 生产止血与多引擎兼容核心） |
| 阶段 | S5（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.42.0` |
| 关联制品 | [Spec](../../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan](../../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) · [R1](../../reviews/2026-12-11-req0246-adversarial-review-r1.md) · [R2](../../reviews/2026-12-11-req0246-adversarial-review-r2.md) · [R3](../../reviews/2026-12-11-req0246-adversarial-review-r3.md) · [S2 终稿确权](../../reviews/2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](../../reviews/2026-12-12-req0246-s3-development-authorization.md) · [S5 缺口](../../reviews/2026-12-12-req0246-s5-gap-record.md) |
| 授权边界 | 2026-12-12 委托人明示授权 S3 开发（多 Agent、Docker 构建与测试、目标 S5）；当前 **S5｜功能合同收口（scoped）**：21 文件／303 测试通过（exit 0）；2026-12-14 StarRocks-only 真实 UAT（外部 `lucy_ro` `10.69.65.62:8090`）`MEV-R0`／`MEV-03`／`MEV-05` PASS、`MEV-04` 受控载荷手工，[跑次](../../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-32-09-574Z-req0246-multi-engine/report.md)；[StarRocks S5 收口](../../reviews/2026-12-14-req0246-starrocks-s5-closure-record.md)；UAT 历史 BLOCKED 保留；两项硬前置（样本回填、KTX 键名实查）为发布前事项；≠ 可上线 |

## 来源与背景

2026-12-11 客户生产工单（`Lucy平台问题工单-20261211.md`）暴露两类高频多引擎语法与对象名报错（合计 93 次线上失败）：

1. **P2-1（SQL Server 两段名缺 `dbo` 报错 30 次）**：`Invalid object name 'BIDM.dm_app_test_voucher_sum'`、`BIODS.uss_instance_info`。虽然 `lucy-20261030-sqlserver-table-identity-spec` 已落地 `table:` 对齐，但部分手工/历史语义资产仍以两段名（`db.table`）发布，缺少发布前强校验与运行时补全/诊断，导致查数期反复命中上游 `Invalid object name`。
2. **P2-2（StarRocks 中文列名反引号与方言语法报错 37 + 26 = 63 次）**：`webui/server/project.ts` 当前将 `starrocks` 映射为 `mysql` 引擎；当 StarRocks 表包含中文列名或特殊标识符、或表达式使用非 StarRocks 兼容语法时，线上出现 37 次反引号/标识符报错与 26 次 `Unexpected input '('` 语法报错。

## 期望方向

在**不修改 KTX 源码**的前提下，于 Lucy 校验层与 MCP 代理层建立多引擎对象名与 StarRocks 方言防线：

1. **SQL Server 三段名发布门禁与诊断**：语义发布前校验对 SQL Server 连接下的 source 物理表名做段数检查，拒绝缺失 schema 的两段名（如 `BIDM.dm_app_test_voucher_sum`），返回稳定错误码 `SQLSERVER_SCHEMA_SEGMENT_MISSING` 与三段名修正建议（如 `BIDM.dbo.dm_app_test_voucher_sum`）；运行时若命中存量两段名引发的 `Invalid object name`，归类为可操作配置提示而非笼统 `upstream_error`。
2. **StarRocks 中文列名与方言护栏**：在 `lucy_read_source`／语义校验中显式标注 StarRocks 引擎方言提示（含中文/特殊列名须反引号包裹及已知与 MySQL 的函数/子查询差异）；在 `lucy_query` 代理层对 StarRocks 目标源的中文/非 ASCII 字段引用做安全规范化校验，并对上游返回的 StarRocks 词法/语法错误（含 `Unexpected input '('`）做结构化纠错指引，减少 Agent 盲目重试耗尽预算。

## 边界

- 延续并补充 [lucy-20261030-sqlserver-table-identity-spec](../../specs/lucy-20261030-sqlserver-table-identity-spec.md)，不推翻既有 `table:` 写入规则。
- 不修改 KTX SQL 编译器源码；若 StarRocks 深层方言（如 KTX 内部生成的 SQL 括号语法）需 KTX 引擎侧升级，本条明确记录边界并在代理层提供诊断与规避指引，不承诺在代理层做任意 SQL AST 重写。
- 不改 WebUI 导航 IA。

## 2026-12-12 CR 修复补充

- 委托人已批准修复 0.42 相对 main 的 CR 发现：R2 成功查询行值被误判为方言错误、R3 SQL Server overlay 保存缺少完整 Manifest 上下文。
- 执行与证据：[0.42 CR 修复记录](../../reviews/2026-12-12-v042-cr-fixes.md)。本轮仅代码修复、定向自动化和 CR，不构建镜像，不新增 UAT／上线通过主张；不改既有阶段码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P2-1、P2-2）
- 历史相关：[SQL Server 逻辑名与物理名对齐 Spec](../../specs/lucy-20261030-sqlserver-table-identity-spec.md) · [StarRocks R1 支持边界](../../specs/starrocks-r1-support-plan.md)
