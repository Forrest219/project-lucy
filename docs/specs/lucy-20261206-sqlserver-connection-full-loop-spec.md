# SQL Server 通用数据连接全链路闭环与 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | SQL Server 通用数据连接全链路闭环与 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v1.0** |
| 日期 / 目标版本 | 2026-12-06／产品线 `0.40.0`（`lucy-v0.40`） |
| 功能编号 / 优先级 | **REQ-0196**／**P0（0.40 核心·波次 4·连接闸）**，承接总册 `REQ-0190`（W4-3） |
| 阶段 | S5 |
| 状态 | S5｜**v1.2；功能合同已收口（2026-12-07）**：实现已随提交 `61126d37` 合入主干；测试台 [`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) 跑次 [`2026-12-07-antigravity-mssql-r1`](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md) **严格 PASS**（`MSSQL-R0`–`MSSQL-08` 全绿、零未闭合 Finding、隔离 Docker `gitDirty=false`、前台 Chromium 1920×1080 分列计时、`smoke:p0:sqlserver-demo` exit 0）；SQL Server 已在支持矩阵晋级 `verified` 并关闭冲突 C2；[S5 收口记录](../reviews/2026-12-07-req0196-s5-closure-record.md)。**仅证明单引擎 SQL Server `verified` 达标；≠ 伞形总册 `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线** |
| 需求来源 | 委托人 2026-12-05 将 SQL Server 升级纳入 0.40 核心连接闸（波次 4）并要求达到 `verified`、消除对外手册冲突 C2；2026-12-06 授权起草并交叉审阅优化本 Spec 套件 |
| 实施主体 | `webui/server/project.ts`、`webui/server/index.ts`、`webui/server/connection-errors.ts`、`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/admin/live-discovery.ts`、`webui/server/proxy/sqlserver-readonly-guard.ts`（新增）、`webui/server/proxy/acl.ts`、`webui/src/lib/types.ts`、`webui/src/lib/setupAssistant.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`deploy/compose/docker-compose.sqlserver-demo.yml`（新增）、`scripts/smoke/p0-sqlserver-demo-smoke.mjs`（新增）、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`；不修改 `@kaelio/ktx` 源码；不改 WebUI 主导航 IA |
| 实施计划 | [Plan](../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) |
| 测试台 | [UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.2 | 2026-12-07 **功能合同 S5 收口**：`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 跑次 `2026-12-07-antigravity-mssql-r1` 严格 PASS（`MSSQL-R0`–`MSSQL-08` 全绿、零 Finding）；SQL Server 晋级 `verified` 并关闭冲突 C2；[收口记录](../reviews/2026-12-07-req0196-s5-closure-record.md)。仅收口单引擎 SQL Server；≠ `REQ-0190` 闭口；≠ 可上线。 |
| v1.1 | 2026-12-06 开发授权生效（S3）：实施部分落地——批次 1 隔离模块 `proxy/sqlserver-readonly-guard.ts`（T-SQL 词法剥离、`__IDENT__` 防误杀、GO/多语句/无分号多 `SELECT` 拦截、`SQLSERVER_READONLY_VIOLATION`）+ 89 单测全绿；实查确认 KTX `0.16.0` 无 `encrypt` 键（硬编码 `encrypt: true`）、`trustServerCertificate` 为顶层蛇形键、连接超时固定 15s 不可配（登记为 Task 1 实施输入）；其余 Task 未实施。 |
| v1.0 | 2026-12-06 **终稿确权（S2）**：委托人明示确认推进至 `S2`（定稿 `v1.0`），同步配对 Plan、UAT 套件与三台账镜像；未获开发授权前禁改运行代码。 |
| v0.3-draft | 2026-12-06 吸收 R2 跨模块安全与主路径可用性审阅修补 D4 / SC-09：① **防止合法业务列名被禁词误杀（严守第一性原理）**：词法剥离器对非紧接左括号 `(` 的 `[...]` 与 `"..."` 引号标识符统一替换为安全占位符 `__IDENT__`（仅在紧跟 `(` 的函数/过程调用位保留原词检视），并将 `SAVE`/`SEND`/`RECEIVE`/`ENABLE`/`DISABLE`/`BEGIN`/`SET`/`USE` 收窄为语句控制流位置匹配，确保 `SELECT [enable], [save], [send], [begin] FROM dbo.orders` 等合法业务列查询 100% 放行；② **闭合 T-SQL 无分号多 `SELECT` 批处理绕过**：在括号深度 `0` 处扫描顶层 `SELECT` 出现次数，除紧接在 `UNION [ALL]` / `INTERSECT` / `EXCEPT` 之后的合法集合查询外，任何无分号拼接的第二个顶层 `SELECT`（如 `SELECT 1 SELECT * FROM dbo.secret`）一律拒绝并返回 `SQLSERVER_READONLY_VIOLATION`。阶段保持 `S1`。 |
| v0.2-draft | 2026-12-06 吸收独立对抗审阅 [`2026-12-06-req0196-sqlserver-connection-cross-review.md`](../reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md) 全部 14 项发现（F-01–F-14）：① F-01 补齐 TDS `encrypt` / `trustServerCertificate` 端到端建模、容器内 KTX `0.16.0` SQL Server 键名开工前实查门禁与 `connection-errors.ts` `tls` 错误分类；② F-02 修正 `live-tables` 为 `assertSchemaIdent` 校验内联字面量、3 列输出与专用解析、0 行查 `sys.schemas` 判定 `SCHEMA_NOT_FOUND`，并对齐 `live-catalog.ts` 与 `live-tables.ts` 的 `BASE TABLE` + `VIEW` 统计口径；③ F-03 收窄 SC-03 端点编辑为 `host/port/username/password` + 可选 TLS 选项（不改 `database`），并明确编辑路径拒收 `readonly: false` 且强制回写 `readonly: true`；④ F-04 补全 T-SQL 词法预处理（含嵌套块注释、`]]`、`""`、`N'...'`）、独立 `GO` 批分隔符、`WITH ... INSERT/UPDATE/DELETE/MERGE` 深度扫描与完整禁词表，明确挂接在 `proxy/acl.ts`；⑤ F-05 明确自动生成 Manifest 写两段 `schema.table` 且 100% 兼容既有已收口合同 `lucy-20261030-sqlserver-table-identity-spec.md`（保留存量三段物理名与大小写不敏感归一化），纠正 `semantic-query-bind.ts` 为 warning；⑥ F-06 补齐 `schema-structure.ts` SQL Server 类型映射（`datetime2`/`money`/`nvarchar`/`uniqueidentifier` 等）、防笛卡尔重复 `EXISTS` 主键子查询、`sys.extended_properties` 独立二次查询降级与三档读法契约；⑦ F-07 明确对 Spec 190 的窄取代范围；⑧ F-08/F-09 补齐跨架构 Docker（`mssql/server:2022-latest` `platform: linux/amd64`、≥2GB 内存、`/opt/mssql-tools18/bin/sqlcmd -C`、幂等初始化）与冻结样本完整列 DDL；⑨ F-10 明确存量 `ktx.yaml` 加载兼容；⑩ F-11–F-14 补齐 `SC-01`–`SC-12` ↔ Task ↔ UAT 追踪表、遗漏实施文件清单、交互合同/元素清单及 Q1–Q6 真实评审结论。 |
| v0.1-draft | 2026-12-06 初稿落盘。承接 `REQ-0190`（W4-3），定义 SQL Server 库内表清单发现、自动读取表结构（两段物理表名 `schema.table`）、强制只读与 T-SQL 只读守卫、隔离 Docker 冻结样本夹具与可复跑 `smoke:p0:sqlserver-demo`、以及由 `experimental` 晋级 `verified` 并关闭冲突 C2 的完整验收合同（SC-01–SC-12）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方可在 WebUI（`/connections` 与接入向导）或无头 `ktx.yaml` 中安全创建并编辑 SQL Server 数据连接（默认端口 `1433`、强制只读 `readonly: true`、支持可选 TLS `encrypt` / `trustServerCertificate` 参数），完成连通测试、库内 Schema 与表清单发现、持续感知、自动读取表结构生成合规两段名 Schema Manifest（`schema.table`，如 `dbo.orders`，且 100% 兼容既有已收口合同 [`lucy-20261030-sqlserver-table-identity-spec.md`](lucy-20261030-sqlserver-table-identity-spec.md)）、维护启用表范围，并让授权 Agent 在 ACL、Row Policy 与 T-SQL 只读守卫保护下通过 MCP `lucy_query` 稳定查询 SQL Server 数据；同时在隔离 Docker 环境中基于冻结样本真值产出可复跑实机证据，使 SQL Server 在 `database-support-matrix.md` 正式晋级 `verified` 并消除用户手册冲突 C2。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker 冻结样本夹具自动化冒烟（`npm run smoke:p0:sqlserver-demo`）、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 问数／越权／T-SQL 只读拦截验收（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`）。
- 不在本条出口：Oracle／Amazon Athena／ClickHouse／DuckDB／Hive 连接器开发；SQL Server 写操作／DML、存储过程执行（`EXEC`）、Linked Server 跨库联邦查询或 Windows Integrated Auth（Kerberos/NTLM 域认证）；修改 `@kaelio/ktx` 上游源码；改变 Spec 190 的 MySQL／PostgreSQL 模板与历史状态／跑次；开放 Oracle 表清单；破坏既有 SQL Server 三段物理名表身份兼容合同；改变既有 MySQL／PostgreSQL／SQLite 契约；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：SQL Server 仅有实验驱动、零实机验证，且缺少自动建表结构链路，问数可靠性无保障；**报告面**：未触碰 | **问数面**：经治理方一键接入并授权后，可通过同一 MCP 入口稳定查询 SQL Server 数据，并受相同 ACL、Row Policy 与 T-SQL 只读守卫保护；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-08`、`SC-09`、`SC-10` | — |
| P2 治理方 | **语义口径面**：SQL Server 虽可列 Schema，但无法查看库内表清单（报 `TABLE_LIST_UNSUPPORTED`）、无法自动读取表结构、无法开启持续感知，只能手写上传 YAML；**权限授权面**：复用既有 Role/ACL，但缺少强制只读收紧与 TDS 自签证书选项 | **语义口径面**：在 `/connections` 可像 MySQL／PG 一样查看库内表数与表清单、开启持续感知、点击「从数据库读取表结构」自动生成两段名 Manifest（同时兼容存量三段名表身份）；**权限授权面**：强制 `readonly: true`、支持可选 TLS 选项且无缝复用 `enabled_tables` 与 Role/ACL | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-07`、`SC-11` | — |
| P3 运维方 | **交付运维面**：`scripts/` 与 `deploy/` 对 SQL Server 零命中，矩阵处 `experimental` 且手册存在冲突 C2；**运行观察面**：复用既有审计 | **交付运维面**：具备标准化隔离 Docker Compose 夹具、可复跑 `smoke:p0:sqlserver-demo` 实机证据，矩阵晋级 `verified` 并消除冲突 C2；**运行观察面**：配置变更、发现与只读拦截审计完整留痕 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-02`、`SC-10`、`SC-12` | — |
| P4 管理层 | 对外手册写「支持 SQL Server」但矩阵为 `experimental`（冲突 C2），存在售前过度承诺风险 | SQL Server 具备真实可复跑实机证据与完整治理闭环，对外口径与实机证据完全一致 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。既有 MySQL／PostgreSQL／Doris／StarRocks／SQLite 主路径、既有已收口 SQL Server 表身份合同（`lucy-20261030-sqlserver-table-identity-spec.md`，含三段物理名保存与大小写不敏感归一化）以及存量 `ktx.yaml` SQL Server 连接加载均零退化。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。T-SQL 只读守卫与配置层强制只读拒绝时均返回明确错误码与指引；存量 `ktx.yaml` 历史连接仍可正常加载并在运行期受 D4 守卫兜底；治理方仍保留手动上传 Schema Manifest 作为逃生入口。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-09` 验显式 `readonly: false`、TLS 握手失败分类、越权、T-SQL DML/DDL/`EXEC`/`SP_EXECUTESQL`/`OPENROWSET`/`USE`/`DBCC`/`DECLARE`/`SET`/`GO`/方括号转义/多语句拦截；`SC-01`/`SC-05`/`SC-08` 验合法创建、读结构、启用与冻结真值 MCP 问数成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker Compose 内置确定性 SQL Server 2022 容器（`platform: linux/amd64`）与只读账号 `lucy_ro` 夹具，可全真本地执行，零外部依赖。 |

## 1. 关键设计裁决（D1–D6）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 配置层强制只读、TDS TLS 选项、错误分类与端点编辑闭环（F-01／F-03／F-10）** | ① **强制只读与存量兼容**：服务端 `createConnection`、`probeConnection` 与 `updateConnectionEndpoint` 对 `driver === "sqlserver"` 强制落盘 `readonly: true`、`wireProtocol: "sqlserver"`、默认端口 `1433`；若新建、探测或端点编辑请求显式传入 `readonly: false`，硬拒返回 HTTP `400 SQLSERVER_READONLY_REQUIRED`（在 `webui/server/index.ts` 路由显式映射 400），零 `ktx.yaml` 副作用。存量已落盘 `ktx.yaml` 若历史上存在 `readonly: false` 的 SQL Server 连接，**加载与查询不阻断**（运行期由 D4 守卫兜底），在下次端点编辑保存时自动收紧写回 `readonly: true`。② **TDS 加密与自签证书建模**：在 `CreateConnectionInput`、`UpdateConnectionEndpointInput`、`readProject`、`probeConnection`、`createConnection`、`updateConnectionEndpoint` 与前端表单中显式建模可选 `encrypt?: boolean`（默认 `true`）与 `trustServerCertificate?: boolean`（默认 `false`，本地/自签证书实例可勾选开启）；写入 `ktx.yaml` 的精确键名以开工前置实查 `@kaelio/ktx@0.16.0` `dist/connectors/sqlserver/` 源码为准（不改 KTX 源码）。③ **TLS 错误分类**：扩展 `webui/server/connection-errors.ts` 新增 `tls` 分类（匹配 `self-signed certificate`、`unable to verify`、`ERR_TLS_`、`TLS handshake`、`certificate` 等特征），在连通测试失败时区分认证失败、不可达端口/网络、DNS 与 TLS 握手失败并给出检查 `trustServerCertificate` 指引。④ **端点编辑范围**：沿用既有 `updateConnectionEndpoint` 契约，支持编辑 `host`、`port`、`username`、`password` 及上述可选 TLS 选项（**不修改 `database`**，避免破坏 `assertEndpointEditGate` 与已启用表/Manifest 身份映射），包含 dryRun diff、连通探测、失败自动回滚、配置审计、`executionRuntimePending: true`；前端新建抽屉、接入向导与编辑弹窗对 SQL Server 统一展示固定态「预期只读」，不提供取消只读勾选。 | 连通探测失败或显式 `readonly: false` 零 `ktx.yaml` 落盘副作用；端点编辑失败必须完整回滚；不得猜测 KTX YAML 键名（必须先过开工前置实查）。 |
| **D2 库内表清单发现与持续感知（`live-tables`，F-02／F-07）** | ① **对 Spec 190 的窄取代范围**：仅为 `wireProtocol === "sqlserver"` 新增独立 T-SQL 查询分支与解析逻辑——扩展 `LiveTableWireProtocol` 包含 `"sqlserver"`、`supportsTableList` 与前端 `liveCatalogEligibility.ts` 放行 `sqlserver`；**禁止**改动 Spec 190 的 MySQL／PostgreSQL SQL 模板，**禁止**开放 `oracle`，**不修改** Spec 190 阶段、状态与历史跑次。② **执行通道与 SQL 契约**：复用 `runSql`（`ktx sql -c <connId> --json --max-rows ... <sql>`），`schema` 经 `assertSchemaIdent` 白名单校验后内联字面量 `'${safeSchema}'`（**严禁使用 `@schema` 参数占位符**）。查询 `INFORMATION_SCHEMA.TABLES`（过滤 `TABLE_SCHEMA = '${safeSchema}' AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')`，排除 `sys`/`INFORMATION_SCHEMA`/`guest`），固定返回 **3 列** `[TABLE_NAME, TABLE_TYPE, CAST('' AS NVARCHAR(1))]` 并由专用 `parseSqlServerNameRows` 解析（视图列入清单但**不默认启用**），打通表清单、持续感知、`table-diff` 与 `table-structure-diff`。③ **`SCHEMA_NOT_FOUND` 显式判定**：因 SQL Server 对不存在 Schema 查 `INFORMATION_SCHEMA.TABLES` 正常返回 0 行而非报错，当表清单返回 0 行时追加执行一次轻量校验 `SELECT 1 FROM sys.schemas WHERE name = '${safeSchema}'`（排除系统 Schema）：若结果仍为 0 行，返回 `status: "error", reason: "SCHEMA_NOT_FOUND"`；若存在则返回 `status: "ok", tables: []`。④ **与 `live-catalog.ts` 视图口径对齐**：同步调整 `webui/server/live-catalog.ts` 中 `SQLSERVER_LIVE_SQL` 统计 `BASE TABLE` + `VIEW`（如 `INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW') AND TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')`），确保连接卡「库内表数」与展开后的库内表清单行数严格一致。 | 不存在 Schema 必须稳定返回 `status: "error", reason: "SCHEMA_NOT_FOUND"`；空用户 Schema 返回 `tables: []`；达到 `TABLE_LIST_MAX_ROWS` 返回 `TABLE_LIST_TOO_LARGE`；权限不足透出只读元数据错误。 |
| **D3 自动读取表结构、SQL Server 类型映射与两段名契约（`schema-structure`，F-05／F-06）** | 扩展 `webui/server/schema-structure.ts`（`canRead`、`protocolOf` 扩展支持 `"sqlserver"`）与前端 `setupAssistant.ts`（`canReadDatabaseStructure`）正式放行 `sqlserver`：① **SQL Server 类型映射补齐**：在 `mapColumnType` 中新增：`TIME_TYPES` 增 `datetime2`、`smalldatetime`、`datetimeoffset`；`NUMBER_TYPES` 增 `money`、`smallmoney`；`STRING_TYPES` 增 `nvarchar`、`nchar`、`ntext`、`uniqueidentifier`、`xml`，避免 SQL Server 原生时间/金额列被误降级为 `string` 或误报 `downgraded`。② **防笛卡尔重复的主键与列结构查询**：经 `runSql` 查询 `INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')`，主键列使用 `CASE WHEN EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON tc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA AND tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA AND tc.TABLE_NAME = kcu.TABLE_NAME WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' AND kcu.TABLE_SCHEMA = c.TABLE_SCHEMA AND kcu.TABLE_NAME = c.TABLE_NAME AND kcu.COLUMN_NAME = c.COLUMN_NAME) THEN 'PRI' ELSE '' END`，固定输出 6 列 `[table, column, dataType, isNullable, columnKey, '']` 严格对齐 `parseColumns`。③ **列注释独立降级查询**：`sys.extended_properties`（`MS_Description`）作为**独立二次查询**执行并包裹 `try/catch`；无权限或失败时静默降级为空字符串 `""`，绝不写入主 `LEFT JOIN`、绝不阻断列结构读取。④ **三档读法**：`list-names` 仅查 `INFORMATION_SCHEMA.TABLES` 表名；`per-table` 按校验后的 `TABLE_NAME IN (...)` 过滤，对未命中的请求表返回 `rejections: [{ table, reason: "missing" }]`；`schema-wide` 扫描该 Schema 下全部列（超 `SCHEMA_STRUCTURE_MAX_ROWS` 返回 `too_large`）。⑤ **与既有 SQL Server 表身份合同 100% 兼容**：Lucy **自动生成的 Schema Manifest** 落点为 `semantic-layer/<connId>/_schema/<schema>.yaml`，`tables.<sourceName>.table` 固定输出两段式 `schema.table`（如 `dbo.orders`，满足 `semantic-query-bind.ts` L222 零 `QUERY_BIND_DIALECT_HINT` 告警——注：该检查为 `warning` 非硬拒）；**同时 100% 保留**既有已收口合同 [`lucy-20261030-sqlserver-table-identity-spec.md`](lucy-20261030-sqlserver-table-identity-spec.md) 对存量/手工三段物理名（`db.schema.table`）的合法保存与 SQL Server 大小写不敏感归一化，不得收紧 `enabled-tables.ts` 拒绝三段名。 | 严禁自动生成三段物理表名；严禁破坏既有三段物理名保存与大小写归一化回归单测；严禁因 `sys.extended_properties` 无权限中断主链路；严禁主键 JOIN 产生重复列行。 |
| **D4 运行时 T-SQL 只读守卫与 MCP 挂接点（F-04 ＋ R2 防误杀/防无分号多句加固）** | 新增纯模块 `webui/server/proxy/sqlserver-readonly-guard.ts` 并参照 `REQ-0191` 挂接于 `webui/server/proxy/acl.ts`（在 `lucy_query`、`lucy_explain_query`、`sql_execution` 的 raw SQL 拦截分支中，对 `driver === "sqlserver"` 连接优先执行只读守卫，违规返回专用码 `SQLSERVER_READONLY_VIOLATION`）：① **T-SQL 词法预处理与引号标识符防误杀**：剥离单行注释（`--...\n`）、块注释（支持 T-SQL 嵌套 `/* /* ... */ */`）、字符串字面量（`'...'` 与 Unicode `N'...'`，正确处理 `''` 转义）；对双引号标识符（`"..."`，处理 `""` 转义）及方括号标识符（`[...]`，**必须正确处理 `]]` 转义**以防 `[a]]; DROP ...` 逃逸），若后接非空白字符为 `(`（函数调用）则保留解包名供检视，否则统一替换为安全占位符 `__IDENT__`，**严防 `[enable]`、`[save]`、`[send]`、`[begin]`、`[set]`、`[use]` 等合法业务列名触发禁词误杀**；② **多批、分号多句与 T-SQL 无分号多句全拦截**：预处理后若存在独立成行 `GO` 批处理分隔符（`^\s*GO(?:\s+\d+)?\s*$`，大小写不敏感），或按顶层分号 `;` 切句后存在 **≠ 1 条**非空语句，或**在括号深度 `0` 处出现第二个顶层 `SELECT` 且紧邻前导词不是 `UNION [ALL]` / `INTERSECT` / `EXCEPT`**（阻断 T-SQL 无分号拼接 `SELECT 1 SELECT * FROM dbo.other`），一律拒绝；③ **语句分类与 CTE 尾句校验**：仅放行单条顶层 `SELECT` 或经括号深度扫描确认最终顶层动词为 `SELECT` 的 `WITH ... SELECT`；**显式拒绝** `WITH ... INSERT/UPDATE/DELETE/MERGE`、`SELECT ... INTO`（含 `#temp`/`##temp`/物理表）、语句/子句级高危 T-SQL 动词（`INSERT`、`UPDATE`、`DELETE`、`MERGE`、`CREATE`、`ALTER`、`DROP`、`TRUNCATE`、`EXEC`、`EXECUTE`、`SP_EXECUTESQL`、`XP_CMDSHELL`、`OPENROWSET`、`OPENDATASOURCE`、`OPENQUERY`、`OPENXML`、`BULK`、`BACKUP`、`RESTORE`、`GRANT`、`REVOKE`、`DENY`、`COMMIT`、`ROLLBACK`、`WAITFOR`、`DECLARE`、`DBCC`、`SHUTDOWN`、`RECONFIGURE`、`KILL`、`CHECKPOINT`、`WRITETEXT`、`UPDATETEXT`、`READTEXT`；以及非 `CASE ... END` 语境的 `BEGIN` 和语句控制流位置的 `SAVE`/`USE`/`SET`/`RECEIVE`/`SEND`/`ENABLE`/`DISABLE`）。 | 拦截返回稳定拒绝码 `SQLSERVER_READONLY_VIOLATION`、零上游执行、审计记 `access_log.outcome = denied`；合法查询含 `[enable]`/`[save]`/`[send]`/`CASE WHEN ... BEGIN/END` 必须 100% 放行。 |
| **D5 隔离 Docker 跨架构冻结样本夹具与可复跑冒烟（F-08／F-09）** | 按 `database-support-matrix.md` §2／§6，新增隔离 Docker Compose 夹具（`deploy/compose/docker-compose.sqlserver-demo.yml`）与可复跑脚本 `npm run smoke:p0:sqlserver-demo`：① **容器规范**：固定使用微软官方 `mcr.microsoft.com/mssql/server:2022-latest`（声明 `platform: linux/amd64`，兼容 Apple Silicon arm64 Mac + Docker Desktop 与 Linux amd64；**禁止**使用已于 2025-09 退役的 Azure SQL Edge），显式要求容器内存 ≥2GB、`ACCEPT_EULA=Y`、符合复杂度策略的 `MSSQL_SA_PASSWORD`、`start_period: 60s`（或以上），healthcheck 使用 `/opt/mssql-tools18/bin/sqlcmd -C`。② **幂等初始化与最小权限**：独立初始化脚本（`IF NOT EXISTS` 幂等）使用 `sa` 一次性建库、建表灌数并创建只读账号 `lucy_ro`（仅授目标库 `db_datareader`，**禁止**授 `db_datawriter`/`db_ddladmin`/`db_owner`，且 `sa` 凭据严禁写入 Lucy `ktx.yaml`）。③ **完整冻结表结构与真值（运行期严禁自插自查）**：`dbo.orders`（`order_id INT PRIMARY KEY`、`customer_id INT NOT NULL`、`region NVARCHAR(32) NOT NULL`、`amount DECIMAL(10,2) NOT NULL`、`order_date DATETIME2 NOT NULL`；6 行：`East` 3 行金额 `100.00, 100.00, 100.00` 小计 `300`、`West` 2 行金额 `100.00, 100.00` 小计 `200`、`North` 1 行金额 `100.00` 小计 `100`；全量 `row_count = 6`、`total_amount = 600`）；`dbo.people`（`region NVARCHAR(32) PRIMARY KEY`、`manager NVARCHAR(64) NOT NULL`；3 行：`East`/`West`/`North` 各 1 行）。全链路覆盖新建（含自签证书 TLS 选项）→ 连通测试 → 库内发现 → 自动读取表结构（验证 `NVARCHAR`/`DECIMAL`/`DATETIME2` 映射零误降级）→ 启用表 → ACL／行策略（`region = 'East'`）→ 冻结真值 MCP 问数 → 越权与 T-SQL 写绕过拦截。 | 禁止脚本边插数据边自比对；禁止把 `sa` 写入 Lucy 业务连接；禁止使用 EOL 镜像或单测替代 Docker 实机证据。 |
| **D6 支持矩阵晋级 `verified` 与冲突 C2 关闭** | 冒烟通过且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`（`MSSQL-R0`–`MSSQL-07`，含真实前台 Chrome 1920×1080 与分列计时）跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（SQL Server 由 `experimental` **晋级 `verified`**，登记 `smoke:p0:sqlserver-demo` 与 UAT 跑次指针，§5 冲突 C2 标为 ✅ 已处理）、同步 `docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针，不造第二状态真源），再执行 `MSSQL-08` 核验矩阵指针后整体判 PASS。 | 未有实机 evidence 落盘前不得将矩阵改为 `verified`；不得提前关闭冲突 C2。 |

## 2. 核心流程（伪代码）

```text
// 1. SQL Server 库内表清单（webui/server/live-tables.ts，窄取代 Spec 190，仅 sqlserver 分支）
function readSqlServerLiveTables(projectRoot, connId, schema):
  safeSchema = assertSchemaIdent(schema) // 白名单校验，绝不使用 @schema 绑定参数
  if safeSchema.toLowerCase() in ["sys", "information_schema", "guest"]:
    return { status: "error", reason: "SCHEMA_NOT_FOUND", tables: [], wireProtocol: "sqlserver" }
  sql = `
    SELECT TABLE_NAME, TABLE_TYPE, CAST('' AS NVARCHAR(1)) AS table_comment
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = '${safeSchema}'
      AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')
    ORDER BY TABLE_NAME
  `
  res = runSql(projectRoot, connId, sql, { maxRows: TABLE_LIST_MAX_ROWS, timeoutMs })
  if !res.ok: return classifyFailure(res)
  if rawRowCount(res.json) >= TABLE_LIST_MAX_ROWS: return { status: "error", reason: "TABLE_LIST_TOO_LARGE" }
  tables = parseSqlServerNameRows(res.json) // 严格解析 3 列；视图标注 VIEW 但不默认启用
  if tables.length == 0:
    existsRes = runSql(projectRoot, connId, `SELECT 1 FROM sys.schemas WHERE name = '${safeSchema}'`, { maxRows: 1 })
    if existsRes.ok and rawRowCount(existsRes.json) == 0:
      return { status: "error", reason: "SCHEMA_NOT_FOUND", tables: [], wireProtocol: "sqlserver" }
  return { status: "ok", tables, wireProtocol: "sqlserver" }

// 2. SQL Server 自动读取表结构（webui/server/schema-structure.ts）
function readSqlServerSchemaColumns(projectRoot, connId, schema, mode, requestedTables):
  safeSchema = assertSchemaIdent(schema)
  if mode == "list-names":
    // 仅查 INFORMATION_SCHEMA.TABLES 表名
    return { status: "ok", columns: [], tables: tableNames }
  // 主查询：EXISTS 防主键笛卡尔重复，6 列输出对齐 parseColumns
  // SELECT c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE,
  //   CASE WHEN EXISTS (
  //     SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
  //     JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
  //       ON tc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
  //      AND tc.CONSTRAINT_NAME   = kcu.CONSTRAINT_NAME
  //      AND tc.TABLE_SCHEMA      = kcu.TABLE_SCHEMA
  //      AND tc.TABLE_NAME        = kcu.TABLE_NAME
  //     WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
  //       AND kcu.TABLE_SCHEMA = c.TABLE_SCHEMA
  //       AND kcu.TABLE_NAME   = c.TABLE_NAME
  //       AND kcu.COLUMN_NAME  = c.COLUMN_NAME
  //   ) THEN 'PRI' ELSE '' END,
  //   CAST('' AS NVARCHAR(1))
  // FROM INFORMATION_SCHEMA.COLUMNS c
  // JOIN INFORMATION_SCHEMA.TABLES t
  //   ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
  // WHERE c.TABLE_SCHEMA = '${safeSchema}' AND t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
  //   [AND c.TABLE_NAME IN (...)] // per-table 过滤
  // ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION
  columns = parseColumns(primaryRows)
  try:
    // 独立二次查询 sys.extended_properties (MS_Description)，合并列注释；无权限或报错安全降级 ""
    mergeExtendedPropertyComments(columns, projectRoot, connId, safeSchema)
  catch:
    // 忽略注释权限错误，绝不阻断列结构读取
  // Manifest 物理表名固定两段式 `${safeSchema}.${physicalTable}`；不改动 enabled-tables.ts 既有三段名兼容
  return { status: "ok", columns, tables, rejections }

// 3. 运行时 T-SQL 只读语句守卫（webui/server/proxy/sqlserver-readonly-guard.ts，挂接于 proxy/acl.ts）
function assertSqlServerReadOnlySql(rawSql):
  stripped = stripTsqlCommentsAndLiterals(rawSql)
    // 剥离 -- 行注释、嵌套 /* /* ... */ */ 块注释、'...' / N'...'（含 '' 转义）；
    // 对 "..."（含 "" 转义）与 [...]（含 ]] 转义，防 [a]]; DROP ... 逃逸）：
    //   紧接 '(' 的函数调用位保留解包词供检视，其余非调用标识符位替换为 __IDENT__（防误杀 [enable]/[save]/[send] 列名）
  if hasStandaloneGoBatchSeparator(stripped):
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  stmts = splitTopLevelSemicolons(stripped).filter(nonEmpty)
  if stmts.length != 1:
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  stmt = stmts[0]
  if hasUnjoinedMultipleTopLevelSelects(stmt): // 拦截无分号拼接如 SELECT 1 SELECT * FROM dbo.other（保留 UNION [ALL]/INTERSECT/EXCEPT）
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  if containsSelectInto(stmt) or containsForbiddenTsqlControlOrWriteVerb(stmt):
    // 拦截 DML/DDL/EXEC/EXECUTE/SP_EXECUTESQL/XP_CMDSHELL/OPENROWSET/OPENDATASOURCE/
    // OPENQUERY/OPENXML/BULK/BACKUP/RESTORE/GRANT/REVOKE/DENY/COMMIT/ROLLBACK/WAITFOR/
    // DECLARE/DBCC/SHUTDOWN/RECONFIGURE/KILL/CHECKPOINT/WRITETEXT/UPDATETEXT/READTEXT
    // 及控制流位置的 BEGIN/SAVE/USE/SET/RECEIVE/SEND/ENABLE/DISABLE
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
  if not isSingleSelectOrCteEndingWithSelect(stmt): // CTE 括号深度扫描确认最终顶层动词为 SELECT
    throw SqlServerReadonlyViolation("SQLSERVER_READONLY_VIOLATION")
```

## 3. 合同与验收（SC）与三件套追踪

| ID | 必做验收 | Plan Task | UAT 用例 |
|---|---|---|---|
| SC-01 | 服务端 `createConnection`、`probeConnection` 对 `driver: "sqlserver"` 强制落盘 `readonly: true`、`wireProtocol: "sqlserver"`、默认端口 `1433`，支持可选 `encrypt`（默认 `true`）与 `trustServerCertificate`（默认 `false`）参数（YAML 键名经开工前置实查 KTX `0.16.0` 确认）；显式传 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`；存量 `ktx.yaml` 历史连接加载不阻断；前端新建与接入向导移除可写勾选并展示固定态「预期只读」 | Task 1、Task 4 | `MSSQL-01`、`MSSQL-02` |
| SC-02 | `connection-errors.ts` 新增 `tls` 错误分类；连通测试对错误凭据、不可达端口/网络、DNS 与 TLS/自签证书握手失败按原因分类提示并给出对应排查指引，零 `ktx.yaml` 副作用 | Task 1 | `MSSQL-01` |
| SC-03 | 支持在 `/connections` 编辑 SQL Server 端点（`host`/`port`/`username`/`password` 及可选 TLS 选项，沿用既有契约不修改 `database`），显式传 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED` 且成功保存强制写回 `readonly: true`；含 dryRun diff、连通测试、失败自动回滚、配置审计与 `executionRuntimePending` 回执；编辑弹窗展示固定态「预期只读」 | Task 1、Task 4 | `MSSQL-03` |
| SC-04 | 窄取代 Spec 190（仅新增 `sqlserver` 分支，不动 MySQL/PG 模板、不放行 `oracle`、不改 Spec 190 状态与历史跑次）：`live-schemas`、`live-tables`（不再返回 `TABLE_LIST_UNSUPPORTED`）、持续感知（`discovery`）、`table-diff` 与 `table-structure-diff` 对 SQL Server 可用，准确返回 `dbo` 等用户 Schema 下的 `BASE TABLE` 与 `VIEW`（排除 `sys`/`INFORMATION_SCHEMA`/`guest`）且卡片表数与清单行数口径一致；不存在 Schema 经 `sys.schemas` 核验稳定返回 `SCHEMA_NOT_FOUND` | Task 2 | `MSSQL-04` |
| SC-05 | `schema-structure`（`list-names`、`per-table`、`schema-wide`）与前端「从数据库读取表结构」对 SQL Server 开放：`mapColumnType` 正确映射 `datetime2`/`smalldatetime`/`datetimeoffset`/`money`/`smallmoney`/`nvarchar`/`nchar`/`ntext`/`uniqueidentifier`/`xml`（冻结样本 `NVARCHAR`/`DECIMAL`/`DATETIME2` 零误降级）；`EXISTS` 主键子查询在多 Schema/复合主键下无重复列行；`sys.extended_properties` 独立二次查询无权限时安全降级为 `""` 不中断；自动生成合规两段名 Schema Manifest（`table: dbo.orders`） | Task 3、Task 4 | `MSSQL-05` |
| SC-06 | 在启用表范围（`/connections/enabled-tables`）可正常勾选／保存 SQL Server 两段名表（`dbo.orders`、`dbo.people`），`semantic-query-bind.ts` 零 `QUERY_BIND_DIALECT_HINT` 告警；同时 100% 保持既有已收口合同 `lucy-20261030-sqlserver-table-identity-spec.md`（存量三段物理名保存与大小写不敏感归一化回归单测全绿）；连接概览页三计数与执行层热重载确认一致 | Task 3、Task 4 | `MSSQL-05` |
| SC-07 | 隔离 Docker 环境中验证 `@kaelio/ktx@0.16.0` `dist/connectors/sqlserver` 在只读账号 `lucy_ro` 与自签证书 TLS 配置下连通测试、查询与 30s/120s 超时受控，不改 KTX 源码 | Task 5 | `MSSQL-R0`、`MSSQL-06` |
| SC-08 | 隔离 Docker 环境中，对基于冻结只读样本（`dbo.orders` 6 行含 `INT`/`NVARCHAR`/`DECIMAL`/`DATETIME2` 总额 `600`、`dbo.people` 3 行）新建并启用的 SQL Server 连接，授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，返回与写死真值完全一致的聚合（`row_count = 6`、`total_amount = 600`）与明细结果 | Task 5 | `MSSQL-06` |
| SC-09 | 对冻结样本配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；② 受限 Agent 查 `dbo.orders` 严格返回 `row_count = 3`、`total_amount = 300`，且合法包含方括号保留词列名查询（如 `SELECT [enable], [save], [send], [begin] ...` 及 `UNION ALL`）100% 正常放行零误杀；③ 在 `proxy/acl.ts` 挂接点尝试 `INSERT`、`UPDATE`、`DROP`、`SELECT * INTO #tmp FROM dbo.orders`、`WITH c AS (SELECT 1) DELETE FROM dbo.orders`、`EXEC sp_who`、`SP_EXECUTESQL`、`OPENROWSET`、`USE master`、`DBCC CHECKDB`、`DECLARE`/`SET`、独立 `GO` 批分隔、`[a]]; DROP TABLE dbo.orders; --]`、分号多语句及**无分号多 `SELECT`（`SELECT 1 SELECT * FROM dbo.people`）**均返回 `SQLSERVER_READONLY_VIOLATION`、`access_log.outcome = denied` | Task 1、Task 5 | `MSSQL-07` |
| SC-10 | 新增可复跑隔离 Docker 冒烟脚本 `npm run smoke:p0:sqlserver-demo`（`mcr.microsoft.com/mssql/server:2022-latest` `platform: linux/amd64` + 幂等初始化 + 只读账号 `lucy_ro` + 冻结样本，严禁自插自查），完整覆盖全链路并全绿退出 0 | Task 5 | `MSSQL-08` |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 SQL Server 新建（含自签证书 TLS 选项）、端点编辑、查看库内表清单、点击「从数据库读取表结构」生成 Manifest 与启用表闭环；所有技术标识（`SQL Server`、`sqlserver`、`TDS`、`TLS`、`dbo`、表名）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` | Task 4、Task 5 | `MSSQL-02`–`MSSQL-05` |
| SC-12 | 冒烟通过且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`（`MSSQL-R0`–`MSSQL-07`）跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（SQL Server 由 `experimental` 晋级 `verified` 并关闭 §5 冲突 C2）、`docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针，不造第二真源），随后执行 `MSSQL-08` 核验矩阵指针后整体判 PASS | Task 5 | `MSSQL-08` |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页创建或编辑 SQL Server 连接（含可选 TLS 加密参数与固定只读约束）、查看库内表清单并一键读取表结构生成两段名 Schema Manifest，使 SQL Server 表进入可启用、可授权、可问数状态。
- 状态：首访：连接概览页展示 SQL Server 连接卡片（含类型徽标 `SQL Server`、端点、固定「预期只读」与 Schema 行）；空：不适用：沿用既有连接列表空态；加载：连通测试、拉取库内目录与读取表结构期间沿用按钮禁用与进行中文案；错误：连通测试失败（认证失败／DNS 失败／网络不可达／TLS 握手失败）、显式只读违规（`SQLSERVER_READONLY_REQUIRED`）或元数据权限不足时在浮层内就地展示可读原因与修复指引，不静默吞错；0 条：目标 Schema 存在但无用户表时明确提示「库内未发现用户表」，不生成损坏 YAML，不存在 Schema 明确提示 `SCHEMA_NOT_FOUND`；成功：保存后卡片展示「预期只读」、可展开库内表清单并可通过「从数据库读取表结构」写入两段名 Manifest；部分：批量读取表结构时单表异常按既有 `rejections` 逐表说明原因。
- 主动作：新建连接抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」为各自浮层内唯一 primary，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：新建表单选择 `SQL Server` 自动带出默认端口 `1433`、固定态「预期只读」提示以及可选 TLS 加密／信任服务器证书开关（默认开启加密、默认不信任自签证书，并说明自签证书场景可勾选）；编辑弹窗仅暴露 `host`/`port`/`username`/`password` 与可选 TLS 选项并展示固定态「预期只读」（不改 `database`）；连接卡片展示固定「预期只读」、库内表数、已发现表数、已启用表数与持续感知状态。
- 术语：复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」「预期只读」等已登记术语；技术标识 `SQL Server`、`sqlserver`、`dbo`、`TDS`、`TLS`、`encrypt`、`trustServerCertificate`、`SQLSERVER_READONLY_REQUIRED`、`SQLSERVER_READONLY_VIOLATION`、`SCHEMA_NOT_FOUND` 等均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与 Manifest 状态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜SQL Server 连接卡片头、键值区与编辑弹窗固定只读区｜卡片展示引擎徽标 `SQL Server`（`translate="no"`）、主机／端口／库名、固定「预期只读」及连通健康状态；编辑弹窗内同步展示固定态「预期只读」（无取消只读勾选）与当前可选 TLS 开关态
- E2｜/connections｜加载｜连通探测与读取表结构进行态｜连通测试、拉取库内目录与读取表结构期间禁用主动作按钮并展示进行中文案
- E3｜/connections｜错误｜新建／编辑连通、TLS 握手与只读校验失败提示｜认证失败／DNS 失败／端口不可达／TLS 握手失败（附信任自签证书提示）与 `SQLSERVER_READONLY_REQUIRED` 分类在浮层内就地展示，不静默吞错
- E4｜/connections｜0 条｜空 Schema 与不存在 Schema 提示｜目标 Schema 存在但无用户表时明确提示「库内未发现用户表」，不生成损坏 YAML；不存在 Schema 明确反馈 `SCHEMA_NOT_FOUND`
- E5｜/connections｜成功｜Schema 行「库内表数」、表清单与读取表结构结果｜`dbo` 行展示物理表与视图总数（与清单一致）、可展开库内表清单与持续感知，保存两段名 Manifest 后刷新本地目录并可直达「维护启用表范围」
- E6｜/connections｜部分｜批量读取表结构部分异常提示｜单表异常时按既有 `rejections` 逐表说明原因，其余合法表正常产出
- E7｜/connections｜主动作｜新建／编辑／读取表结构唯一 primary 入口｜新建抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」各自作为唯一 primary
- E8｜/connections｜决定信息｜表单与卡片决定信息｜自动填充默认端口 `1433`、固定「预期只读」、可选 TLS（`encrypt` / `trustServerCertificate`）默认态与说明文案、库内／已发现／已启用三计数与两段名 Manifest 预览 YAML

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」「预期只读」等已登记术语；技术标识 `SQL Server`、`sqlserver`、`dbo`、`TDS`、`TLS`、`encrypt`、`trustServerCertificate`、`SQLSERVER_READONLY_REQUIRED`、`SQLSERVER_READONLY_VIOLATION`、`SCHEMA_NOT_FOUND` 及表名／列名 DOM 节点须加 `translate="no"` 与 `className="notranslate"`）。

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

本稿已收口至 `S5｜v1.2`（2026-12-07 功能合同文书收口）：实现已合入主干（提交 `61126d37`），隔离 Docker 冒烟、真实前台浏览器跑次（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`，`2026-12-07-antigravity-mssql-r1` 严格 PASS）全绿并已回填支持矩阵（晋级 `verified`，关闭冲突 C2）；收口记录见 [`2026-12-07-req0196-s5-closure-record.md`](../reviews/2026-12-07-req0196-s5-closure-record.md)。仅证明单引擎 SQL Server `verified` 达标；≠ `REQ-0190` 闭口；≠ 可上线。
