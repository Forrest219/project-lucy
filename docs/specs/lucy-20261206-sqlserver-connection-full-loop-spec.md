# SQL Server 通用数据连接全链路闭环与 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | SQL Server 通用数据连接全链路闭环与 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-06／产品线 `0.40.0`（`lucy-v0.40`） |
| 功能编号 / 优先级 | **REQ-0196**／**P0（0.40 核心·波次 4·连接闸）**，承接总册 `REQ-0190`（W4-3） |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 需求来源 | 委托人 2026-12-05 将 SQL Server 升级纳入 0.40 核心连接闸（波次 4）并要求达到 `verified`、消除对外手册冲突 C2；2026-12-06 授权起草本 Spec 套件 |
| 实施主体 | `webui/server/project.ts`、`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/admin/live-discovery.ts`、`webui/server/proxy/`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`webui/src/lib/setupAssistant.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`deploy/compose/`、`scripts/smoke/`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`；不修改 `@kaelio/ktx` 源码；不改 WebUI 主导航 IA |
| 实施计划 | [Plan](../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) |
| 测试台 | [UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-06 初稿落盘。承接 `REQ-0190`（W4-3），定义 SQL Server 库内表清单发现、自动读取表结构（两段物理表名 `schema.table`）、强制只读与 T-SQL 只读守卫、隔离 Docker 冻结样本夹具与可复跑 `smoke:p0:sqlserver-demo`、以及由 `experimental` 晋级 `verified` 并关闭冲突 C2 的完整验收合同（SC-01–SC-12）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方可在 WebUI（`/connections` 与接入向导）或无头 `ktx.yaml` 中安全创建并编辑 SQL Server 数据连接（默认端口 `1433`，强制只读 `readonly: true`），完成连通测试、库内 Schema 与表清单发现、持续感知、自动读取表结构生成合规两段名 Schema Manifest（`schema.table`，如 `dbo.orders`）、维护启用表范围，并让授权 Agent 在 ACL、Row Policy 与 T-SQL 只读守卫保护下通过 MCP `lucy_query` 稳定查询 SQL Server 数据；同时在隔离 Docker 环境中基于冻结样本真值产出可复跑实机证据，使 SQL Server 在 `database-support-matrix.md` 正式晋级 `verified` 并消除用户手册冲突 C2。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker 冻结样本夹具自动化冒烟（`npm run smoke:p0:sqlserver-demo`）、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 问数／越权／T-SQL 只读拦截验收（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`）。
- 不在本条出口：Oracle／Amazon Athena／ClickHouse／DuckDB／Hive 连接器开发；SQL Server 写操作／DML、存储过程执行（`EXEC`）、Linked Server 跨库联邦查询或 Windows Integrated Auth（Kerberos/NTLM 域认证）；修改 `@kaelio/ktx` 上游源码；改变既有 MySQL／PostgreSQL／SQLite 契约；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：SQL Server 仅有实验驱动、零实机验证，且缺少自动建表结构链路，问数可靠性无保障；**报告面**：未触碰 | **问数面**：经治理方一键接入并授权后，可通过同一 MCP 入口稳定查询 SQL Server 数据，并受相同 ACL、Row Policy 与 T-SQL 只读守卫保护；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-08`、`SC-09`、`SC-10` | — |
| P2 治理方 | **语义口径面**：SQL Server 虽可列 Schema，但无法查看库内表清单（报 `TABLE_LIST_UNSUPPORTED`）、无法自动读取表结构、无法开启持续感知，只能手写上传 YAML；**权限授权面**：复用既有 Role/ACL，但缺少强制只读收紧 | **语义口径面**：在 `/connections` 可像 MySQL／PG 一样查看库内表数与表清单、开启持续感知、点击「从数据库读取表结构」自动生成两段名 Manifest；**权限授权面**：强制 `readonly: true` 且无缝复用两段名 `enabled_tables` 与 Role/ACL | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-07`、`SC-11` | — |
| P3 运维方 | **交付运维面**：`scripts/` 与 `deploy/` 对 SQL Server 零命中，矩阵处 `experimental` 且手册存在冲突 C2；**运行观察面**：复用既有审计 | **交付运维面**：具备标准化隔离 Docker Compose 夹具、可复跑 `smoke:p0:sqlserver-demo` 实机证据，矩阵晋级 `verified` 并消除冲突 C2；**运行观察面**：配置变更、发现与只读拦截审计完整留痕 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-02`、`SC-10`、`SC-12` | — |
| P4 管理层 | 对外手册写「支持 SQL Server」但矩阵为 `experimental`（冲突 C2），存在售前过度承诺风险 | SQL Server 具备真实可复跑实机证据与完整治理闭环，对外口径与实机证据完全一致 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。既有 MySQL／PostgreSQL／Doris／StarRocks／SQLite 主路径以及 SQL Server 已有的 `live-catalog` 与两段名 `enabled_tables` 行为零退化。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。T-SQL 只读守卫与配置层强制只读拒绝时均返回明确错误码与指引；治理方仍保留手动上传 Schema Manifest 作为逃生入口。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-09` 验显式 `readonly: false`、越权、T-SQL DML/DDL/`EXEC`/`SP_EXECUTESQL`/`OPENROWSET`/多语句拦截；`SC-01`/`SC-05`/`SC-08` 验合法创建、读结构、启用与冻结真值 MCP 问数成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker Compose 内置确定性 SQL Server 容器与只读账号夹具，可全真本地执行，零外部依赖。 |

## 1. 关键设计裁决（D1–D6）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 配置层强制只读与端点编辑闭环** | ① 服务端 `createConnection`、`probeConnection` 与端点编辑对 `driver === "sqlserver"` 强制落盘 `readonly: true`、`wireProtocol: "sqlserver"`、默认端口 `1433`（支持可选 TLS/`encrypt` 与 `trustServerCertificate` 选项，以适配常见本地与自签证书 TDS 实例）；若请求显式传入 `readonly: false`，硬拒返回 HTTP `400 SQLSERVER_READONLY_REQUIRED`；② 前端新建抽屉、接入向导与编辑弹窗对 SQL Server 统一展示固定态「预期只读」，不提供取消只读勾选；③ 复用既有网络端点编辑与回滚链路（dryRun diff、连通探测、失败自动回滚、配置审计、`executionRuntimePending: true`）。 | 连通探测失败或显式 `readonly: false` 零 `ktx.yaml` 落盘副作用；端点编辑失败必须完整回滚。 |
| **D2 库内表清单发现与持续感知（`live-tables`）** | 扩展 `webui/server/live-tables.ts` 与 `webui/server/admin/live-discovery.ts`，针对 `wireProtocol === "sqlserver"` 新增 T-SQL 查询分支（不改动 MySQL／PostgreSQL／SQLite 模板）：查询 `INFORMATION_SCHEMA.TABLES`（按 `TABLE_SCHEMA = <schema>` 过滤 `BASE TABLE` 与 `VIEW`，排除系统架构 `sys`、`INFORMATION_SCHEMA`），返回标准表与视图清单（视图不默认启用）；前端 `liveCatalogEligibility.ts` 正式放行 `sqlserver`，打通「库内表数」、表清单、持续感知、`table-diff` 与 `table-structure-diff`。 | 非法或不存在 Schema 返回 `status: "error", reason: "SCHEMA_NOT_FOUND"`；权限不足时透出清晰只读元数据报错。 |
| **D3 自动读取表结构与两段名契约（`schema-structure`）** | 扩展 `webui/server/schema-structure.ts` 与前端 `setupAssistant.ts`（`canReadDatabaseStructure`）正式放行 `sqlserver`：① 通过 KTX 既有只读查询通道查询 `INFORMATION_SCHEMA.COLUMNS` 联合主键约束视图（`INFORMATION_SCHEMA.TABLE_CONSTRAINTS` + `KEY_COLUMN_USAGE`）及 `sys.extended_properties`（可选列注释，无权限时安全降级为空字符串，不得阻断读结构）；② 支持 `list-names`、`per-table`、`schema-wide` 三档读取；③ **物理表名契约**：复用既有 `semantic-query-bind.ts` 与 `enabled-tables.ts` 的 SQL Server 两段名约束（`schema.table`，如 `dbo.orders`），Manifest 落点为 `semantic-layer/<connId>/_schema/<schema>.yaml`，`tables.<sourceName>.table` 与 `enabled_tables` 统一写 `schema.table`（禁止三段 `db.schema.table` 触发 query-bind 拒绝）。 | 严禁生成三段物理表名；严禁因 `sys.extended_properties` 无权限导致整个表结构读取失败。 |
| **D4 运行时 T-SQL 只读守卫** | MCP Proxy 对 `sqlserver` 连接执行查询前强制只读语句解析与守卫：① **预处理**：剥离单行注释（`--...\n`）、块注释（`/* ... */`）及单引号字符串／方括号标识符字面量，按顶层分号 `;` 切句（忽略末尾空分号），存在 **>1 条语句**直接拒绝；② **语句分类**：仅放行单条顶层 `SELECT` 或尾句为 `SELECT` 的 `WITH ... SELECT`；**显式拒绝** `INSERT`、`UPDATE`、`DELETE`、`MERGE`、`CREATE`、`ALTER`、`DROP`、`TRUNCATE`、`EXEC`、`EXECUTE`、`SP_EXECUTESQL`、`XP_CMDSHELL`、`OPENROWSET`、`OPENDATASOURCE`、`OPENQUERY`、`BULK`、`BACKUP`、`RESTORE`、`GRANT`、`REVOKE`、`DENY`、`BEGIN`、`COMMIT`、`ROLLBACK`、`INTO`（`SELECT ... INTO` 建表写穿透）与 `WAITFOR`。 | 拦截返回稳定拒绝码 `SQLSERVER_READONLY_VIOLATION`、零上游执行、审计记 `access_log.outcome = denied`。 |
| **D5 隔离 Docker 冻结样本夹具与可复跑冒烟** | 按 `database-support-matrix.md` §2／§6，新增隔离 Docker Compose 夹具（`deploy/compose/docker-compose.sqlserver-demo.yml`，内置确定性 SQL Server 容器与只读查询账号 `lucy_ro`，种数账号 `sa` 仅用于初始化且不写入 Lucy `ktx.yaml`）与可复跑脚本 `npm run smoke:p0:sqlserver-demo`：**冻结样本真值**（测试启动前一次性建表灌数，运行期严禁自插自查）：① `dbo.orders`（6 行：`East` 3 行金额 `100, 100, 100` 小计 `300`、`West` 2 行金额 `100, 100` 小计 `200`、`North` 1 行金额 `100` 小计 `100`；全量 `row_count = 6`、`total_amount = 600`）；② `dbo.people`（3 行：`East`/`West`/`North` 各 1 行）。全链路覆盖新建 → 连通测试 → 库内发现 → 自动读取表结构 → 启用表 → ACL／行策略（`region = 'East'`）→ 冻结真值 MCP 问数 → 越权与 T-SQL 写绕过拦截。 | 禁止脚本边插数据边自比对；禁止把种数高权限账号写入 Lucy 业务连接；禁止用单测替代 Docker 实机证据。 |
| **D6 支持矩阵晋级 `verified` 与冲突 C2 关闭** | 冒烟通过且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`（`MSSQL-R0`–`MSSQL-07`，含真实前台 Chrome 1920×1080 与分列计时）跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（SQL Server 由 `experimental` **晋级 `verified`**，登记 `smoke:p0:sqlserver-demo` 与 UAT 跑次指针，§5 冲突 C2 标为 ✅ 已处理）、同步 `docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针，不造第二状态真源），再执行 `MSSQL-08` 核验矩阵指针后整体判 PASS。 | 未有实机 evidence 落盘前不得将矩阵改为 `verified`；不得提前关闭冲突 C2。 |

## 2. 核心流程（伪代码）

```text
// 1. SQL Server 库内表清单与列结构读取（webui/server/live-tables.ts, schema-structure.ts）
function readSqlServerLiveTables(conn, schema):
  // SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES
  // WHERE TABLE_SCHEMA = @schema AND TABLE_TYPE IN ('BASE TABLE', 'VIEW') ORDER BY TABLE_NAME
  return tables

function readSqlServerSchemaColumns(conn, schema, requestedTables):
  // 查询 INFORMATION_SCHEMA.COLUMNS + 主键约束（TABLE_CONSTRAINTS / KEY_COLUMN_USAGE）
  // 列注释从 sys.extended_properties 尽力读取，无权限时降级 ""
  // Manifest 物理表名固定两段式 `${schema}.${table}`（与 enabled-tables.ts / semantic-query-bind.ts 一致）
  return { status: "ok", columns, tables, rejections }

// 2. 运行时 T-SQL 只读语句守卫（webui/server/proxy/）
function assertSqlServerReadOnlySql(rawSql):
  stripped = stripCommentsAndLiterals(rawSql)
  stmts = splitTopLevelSemicolons(stripped).filter(nonEmpty)
  if stmts.length != 1: throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  if containsSelectInto(stmts[0]) or containsForbiddenTsqlKeyword(stmts[0]):
    // 拦截 DML/DDL/EXEC/SP_EXECUTESQL/XP_CMDSHELL/OPENROWSET/BULK/WAITFOR/事务写
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  if not isPureSelectOrCteSelect(stmts[0]):
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
```

## 3. 合同与验收（SC）

| ID | 必做验收 |
|---|---|
| SC-01 | 服务端 `createConnection`、`probeConnection` 对 `driver: "sqlserver"` 强制落盘 `readonly: true`、`wireProtocol: "sqlserver"`、默认端口 `1433`（支持可选 TLS/自签证书选项）；显式传 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`；前端新建与接入向导移除可写勾选并展示固定态「预期只读」 |
| SC-02 | 连通测试对错误凭据、不可达端口、TLS 握手失败按原因分类提示，零 `ktx.yaml` 副作用 |
| SC-03 | 支持在 `/connections` 编辑 SQL Server 端点（host/port/database/username/password），含 dryRun diff、连通测试、失败自动回滚、配置审计与 `executionRuntimePending` 回执 |
| SC-04 | `live-schemas`、`live-tables`（不再返回 `TABLE_LIST_UNSUPPORTED`）、持续感知（`discovery`）、`table-diff` 与 `table-structure-diff` 对 SQL Server 可用，准确返回 `dbo` 等用户 Schema 下的表与视图（排除 `sys`/`INFORMATION_SCHEMA`），不存在 Schema 返回 `SCHEMA_NOT_FOUND` |
| SC-05 | `schema-structure`（`list-names`、`per-table`、`schema-wide`）与前端「从数据库读取表结构」对 SQL Server 开放，正确读取列类型、`nullable`、主键并生成合规两段名 Schema Manifest（`table: dbo.orders`），`sys.extended_properties` 无权限时安全降级不中断 |
| SC-06 | 在启用表范围（`/connections/enabled-tables`）可正常勾选／保存 SQL Server 两段名表（`dbo.orders`、`dbo.people`），与 `semantic-query-bind.ts`、`acl.ts` 严格对齐无死锁，连接概览页三计数与执行层热重载确认一致 |
| SC-07 | 隔离 Docker 环境中验证 `@kaelio/ktx@0.16.0` `dist/connectors/sqlserver` 在只读账号 `lucy_ro` 下连通测试、查询与 30s/120s 超时受控，不改 KTX 源码 |
| SC-08 | 隔离 Docker 环境中，对基于冻结只读样本（`dbo.orders` 6 行总金额 `600`、`dbo.people` 3 行）新建并启用的 SQL Server 连接，授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，返回与写死真值完全一致的聚合（`row_count = 6`、`total_amount = 600`）与明细结果 |
| SC-09 | 对冻结样本配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；② 受限 Agent 查 `dbo.orders` 严格返回 `row_count = 3`、`total_amount = 300`；③ 尝试 `INSERT`、`UPDATE`、`DROP`、`SELECT * INTO tmp FROM dbo.orders`、`EXEC sp_who`、`SP_EXECUTESQL`、`OPENROWSET`、分号多语句均返回 `SQLSERVER_READONLY_VIOLATION`、`access_log.outcome = denied` |
| SC-10 | 新增可复跑冒烟脚本 `npm run smoke:p0:sqlserver-demo`（使用冻结只读样本夹具与独立只读账号 `lucy_ro`，严禁自插自查），完整覆盖全链路并全绿退出 0 |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 SQL Server 新建、端点编辑、查看库内表清单、点击「从数据库读取表结构」生成 Manifest 与启用表闭环；所有技术标识（`SQL Server`、`sqlserver`、`dbo`、表名）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` |
| SC-12 | 冒烟通过且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（SQL Server 由 `experimental` 晋级 `verified` 并关闭 §5 冲突 C2）、`docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针） |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页创建或编辑 SQL Server 连接、查看库内表清单并一键读取表结构生成两段名 Schema Manifest，使 SQL Server 表进入可启用、可授权、可问数状态。
- 状态：首访：连接概览页展示 SQL Server 连接卡片（含类型徽标 `SQL Server`、端点、固定「预期只读」与 Schema 行）；空：不适用：沿用既有连接列表空态；加载：连通测试、拉取库内目录与读取表结构期间沿用按钮禁用与进行中文案；错误：连通测试失败（认证失败／端口不可达／TLS 握手失败）或元数据权限不足时就地展示可读原因与修复指引，不静默吞错；0 条：目标 Schema 无用户表时明确提示「库内未发现用户表」；成功：保存后卡片展示「预期只读」、可展开库内表清单并可通过「从数据库读取表结构」写入 Manifest；部分：批量读取表结构时单表异常按既有 `rejections` 逐表说明原因。
- 主动作：新建连接抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」为各自弹窗内唯一 primary，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：新建表单选择 SQL Server 自动带出默认端口 `1433` 与可选加密参数；连接卡片展示固定「预期只读」、库内表数、已发现表数、已启用表数与持续感知状态。
- 术语：复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」等已登记术语；技术标识 `SQL Server`、`sqlserver`、`dbo`、`SQLSERVER_READONLY_REQUIRED`、`SQLSERVER_READONLY_VIOLATION` 等均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与 Manifest 状态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜SQL Server 连接卡片头与键值区｜展示引擎徽标 `SQL Server`（`translate="no"`）、主机／端口／库名、固定「预期只读」及连通健康状态
- E2｜/connections｜加载｜连通探测与读取表结构进行态｜连通测试、拉取库内目录与读取表结构期间禁用主动作按钮并展示进行中文案
- E3｜/connections｜错误｜新建／编辑连通与只读校验失败提示｜认证失败／端口不可达／TLS 失败分类提示，不静默吞错
- E4｜/connections｜0 条｜空 Schema 读取表结构提示｜当目标 Schema 无用户表时明确提示未发现用户表，不生成损坏 YAML
- E5｜/connections｜成功｜Schema 行「库内表数」、表清单与读取表结构结果｜`dbo` 行展示物理表数、可展开库内表清单与持续感知，保存两段名 Manifest 后刷新本地目录并可直达「维护启用表范围」
- E6｜/connections｜部分｜批量读取表结构部分异常提示｜单表异常时按既有 `rejections` 逐表说明原因，其余合法表正常产出
- E7｜/connections｜主动作｜新建／编辑／读取表结构唯一 primary 入口｜新建抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」各自作为唯一 primary
- E8｜/connections｜决定信息｜表单与卡片决定信息｜自动填充默认端口 `1433`、固定「预期只读」、库内／已发现／已启用三计数与两段名 Manifest 预览 YAML

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」等已登记术语；技术标识 `SQL Server`、`sqlserver`、`dbo`、`TDS`、`SQLSERVER_READONLY_REQUIRED`、`SQLSERVER_READONLY_VIOLATION`、`SCHEMA_NOT_FOUND` 及表名／列名 DOM 节点须加 `translate="no"` 与 `className="notranslate"`）。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

完全复用 `/connections` 既有连接卡片、`CreateConnectionDrawer`、`EditConnectionDialog`、`PrepareSchemaStructureDrawer` 与 `StatusPill` 原语；不新增一级／二级主导航或页内 Tab；落地前须通过 `npm run lint:design-system` 与 `npm run lint:terminology`。

### Exceptions (If Any)

无。

### Follow-up Needed

本稿现处 `S1｜v0.1-draft`，待交叉评审与委托人终稿确权及开发授权后进入实施；开发与隔离 Docker 冒烟、真实前台浏览器跑次（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`）全绿并回填支持矩阵（关闭冲突 C2）后方可收口（S5）。
