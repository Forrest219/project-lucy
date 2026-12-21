# REQ-0293：视图与物化视图作为一等可接入源（第一梯队五类连接）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0293` |
| 类型 | `需求`（数据源对象模型能力补齐） |
| 优先级 | `P1`（能力补齐；不入既有核心分母） |
| 阶段 | `S4`（Spec v1.4＋Plan v1.4 代码已合入 `main` `f014b944`＋`dfc0c8c4`，单测 321/321 与 CR PASS；2026-12-21 T0 PostgreSQL 活库 B 级跑次 PASS（SC-01/02/04/05 与 SC-03 确认缺失分支，见 [T0 报告](../../reviews/2026-12-21-req0293-t0-pg-live-verification.md)）；同日 SC-03 `unknown` 故障注入补充跑次：`permission_denied` 三子路径、`truncated` 三子路径与 HTTP 端到端 PASS，v1.4 timeout 补测经授权做最小探针超时识别修复后取得 PG 驱动 `unknown(timeout)` B 级证据（1409ms），MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW CREATE TABLE` 恒 `probe_error`（Finding F-1，登记 [REQ-0298](REQ-0298-mysql-existence-probe-show-guard.md)，未改代码），见 [故障注入报告](../../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)；SC-09 与其余第一梯队驱动仍 `BLOCKED`；T9 前台浏览器验证未执行；≠ 可上线） |
| 目标版本 | `—`（待排期确认） |
| 授权边界 | 已获委托人明示 **S2 终稿确权** 与 **S3 开发／CR／Docker 验证授权**；严格遵守只读边界与 SC-12 四文件最小 UI 白名单；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-21，委托人在 `project-lucy` 会话中要求评估「当前系统是否支持接入视图（含物化视图）」并落盘授权 Spec 套件，指定第一梯队为 MySQL、PostgreSQL、SQL Server、SQLite、Doris／SelectDB 外部 Catalog。
- 仓库事实（A 级）：`ktx.yaml` 已把 MySQL 视图 `dataforai.kx_vw_balance_sheet_detail`、`kx_vw_cash_flow_statement_detail`、`kx_vw_income_statement_detail` 与 `dataforai.superstore_orders_huadong` 写入 `enabled_tables`；`docs/governance/project-overview.md` §5 语义层现状表登记为「视图／manifest 为主」。
- 生产环境是否已长期运行这些视图、以及是否经由官方发布流程装载，属 C 级未核实；本条不得把「已写入配置」外推为「已在生产端到端验证」。
- 能力缺口（A 级，逐驱动）：MySQL／PostgreSQL 的发现、结构读取与表清单硬编码 `BASE TABLE` 白名单；SQL Server 与 SQLite 已含 `VIEW`；物化视图没有专用类型；持续感知只有名称集合差异；明细取数只有 `row_identity_unproven`／`no_grain` 两条拒绝码。

## 现状事实（`main` @ `290a6324` 只读调研）

> 证据等级：A＝源码已证实；B＝隔离环境已实测；C＝未核实。本表当前只有 A 级与 C 级。

| 环节 | MySQL | PostgreSQL | SQL Server | SQLite | 外部 Catalog（Doris／SelectDB） |
|---|---|---|---|---|---|
| 库内目录计数 | A：仅 `BASE TABLE` | A：仅 `relkind IN ('r','p')` | A：`BASE TABLE`＋`VIEW` | A：`table`＋`view` | A：`SHOW TABLES` 行数 |
| 库内表清单 | A：仅 `BASE TABLE` | A：仅 `relkind IN ('r','p')` | A：`BASE TABLE`＋`VIEW` | A：`table`＋`view` | A：`SHOW TABLES`，类型固定 `BASE TABLE` |
| 结构读取 | A：仅 `BASE TABLE` | A：仅 `relkind IN ('r','p')` | A：`BASE TABLE`＋`VIEW` | A：`PRAGMA table_info` | A：`DESC`／`SHOW COLUMNS` 生成路径 |
| 视图端到端问数 | C：仅手工 Manifest／overlay | C：仅手工 | C：未跑 | C：未跑 | C：未跑 |
| 物化视图 | 无该对象 | A：`relkind='m'` 被排除 | A：索引视图等同 `VIEW` | 无该对象 | C：Hive MV 以表／视图出现，类型不可辨识 |

## 期望方向（非实现承诺）

1. **统一对象类型模型**：把「表／视图／物化视图／未知」提升为发现、结构、类型元数据与取数共用的显式类型，未知不得折叠为基表。
2. **第一梯队端到端可接入**：MySQL、PostgreSQL、SQL Server、SQLite、Doris／SelectDB 外部 Catalog 的视图与物化视图（按各引擎对象模型）在已证实能力范围内走完发现→结构→启用→问数链路。
3. **存在性三态**：`exists`／`missing`／`unknown` 分离，只有确认不存在才计入删除告警，权限／超时／截断不得误报。
4. **第二梯队显式排期**：ClickHouse、DuckDB、Oracle、Amazon Athena、Hive 直连与 Doris／StarRocks 原生异步 MV 只做「必要不退化回归」与排期登记；「可选类型改造」不在本期出口。

## 非目标与边界

- 不提供写库能力：不执行 `CREATE VIEW`／`REFRESH MATERIALIZED VIEW`／任何 DDL 或 DML。
- 不把类型元数据写入 Schema Manifest；落 Lucy 自有 `.ktx-ui/object-types.json` sidecar，避免触碰 KTX 未知键编译边界。
- 不提供跨源联邦查询、不做 BI Dashboard 替代。
- 不为物化视图提供强制刷新或新鲜度保证；只做只读查询与 `freshness: unknown` 披露。
- 不修改 KTX 上游源码；不改既有行权限、字段围栏与发布权威合同。
- 前端改动严格限定于 SC-12 四文件最小 UI 白名单（`webui/src/lib/types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`，用于对象类型标识、`UNKNOWN`「类型未识别」文案与证据来源提示）；类型筛选控件、`EditConnectionDialog.tsx`、其他页面与导航 IA 不在本条范围（富 UI 增量另立 Spec）。

## 未核实清单（出门前必须补 B 级证据）

1. KTX `ingest`／编译对 Manifest 未知键、旧 Manifest 缺字段、视图扫描的真实行为。
2. 目标 SelectDB／Doris 2.0.14 对 `SHOW FULL TABLES`／`SHOW CREATE TABLE`／`DESC` 的支持、返回列、权限与耗时。
3. PostgreSQL 物化视图在目标版本只读账号下的列读取、空值与类型映射。
4. 各部署实际加载的 SQLite 运行库版本。
5. Doris／StarRocks 原生异步物化视图的可直接 `SELECT` 版本边界。
6. `webui/src/lib/types.ts` 迁移后前端构建与 `ConnectionOverview.tsx` 消费端兼容验证（自动化构建已通过，待前台浏览器复核）。
7. 错误码可达性：`ktx sql` CLI 通道（MySQL／PostgreSQL／SQL Server）stderr 是否稳定输出数字型 vendor 错误码，及外部 Catalog `mysql2` 对 Doris／SelectDB 1044／1142 的映射。
8. MySQL 权限隐藏对象的真实错误码（仅对象级授权、同 schema 可见对照表时 `SHOW CREATE TABLE` 返回 1146 还是 1142）。
9. **MySQL／外部 Catalog 存在性探针通道（Finding F-1，2026-12-21 隔离 MySQL 8.0.46 实测）**：探针经 `ktx sql` 发送 `SHOW CREATE TABLE` 被 KTX 0.16.0 只读 SQL 守卫拒绝（`SQL contains read/write operation: Show`），恒返回 `unknown(probe_error)`（不折叠为 `missing`）；该边界见 `docs/specs/lucy-20261111-catalog-scan-read-path-spec.md` 与 `lucy-20261113-external-catalog-column-read-spec.md`（「`SHOW` 不得再交给 `ktx sql`」）。修复建议改走 mysql2 直连，已登记 backlog [REQ-0298](REQ-0298-mysql-existence-probe-show-guard.md)，未改代码；修复前 MySQL 驱动 `missing`／`permission_denied`／`timeout` 均不可经该通道取得。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec v1.4](../../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v1.4](../../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md)
- 后继 finding backlog：[REQ-0298 MySQL／外部 Catalog 存在性探针 SHOW 只读守卫阻塞](REQ-0298-mysql-existence-probe-show-guard.md)
- 对抗性评审与验证：[第 1 轮](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) · [第 4 轮（Kimi）](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r4.md) · [第 5 轮（Kimi）](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r5.md) · [第 6 轮（Kimi）](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r6.md) · [第 7 轮（设计评审）](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r7.md) · [CR 与验证报告](../../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cr-and-verify.md) · [T0 PostgreSQL 活库验证报告](../../reviews/2026-12-21-req0293-t0-pg-live-verification.md) · [SC-03 unknown 故障注入报告](../../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)
- 关联现状文档：[数据库支持矩阵](../../governance/database-support-matrix.md) · [项目概览 §5 语义层现状](../../governance/project-overview.md) · [CIO Demo 华东区域 VIEW 红线豁免记录](../../../inbox/cio-demo-huadong-red-line-exception-2026-06-22.md)
- 关联代码：`webui/server/live-tables.ts` · `webui/server/live-catalog.ts` · `webui/server/schema-structure.ts` · `webui/server/schema-structure-batch.ts` · `webui/server/enabled-tables.ts` · `webui/server/semantic-layer.ts` · `webui/server/proxy/detail-grain.ts` · `webui/server/proxy/detail-sync-guidance.ts` · `webui/server/live-table-discovery.ts` · `webui/src/lib/types.ts`
