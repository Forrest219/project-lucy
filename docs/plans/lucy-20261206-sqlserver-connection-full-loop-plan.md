# SQL Server 通用数据连接全链路闭环与 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0196**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-3） |
| 状态 | S5｜**功能合同已收口（2026-12-07）**：Task 1–5 已随提交 `61126d37` 全部落地；隔离 Docker `smoke:p0:sqlserver-demo` exit 0；前台浏览器 UAT 跑次 [`2026-12-07-antigravity-mssql-r1`](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md) 严格 PASS（`MSSQL-R0`–`MSSQL-08` 全绿）；支持矩阵已晋级 `verified` 并关闭冲突 C2；[收口记录](../reviews/2026-12-07-req0196-s5-closure-record.md)。≠ 伞形总册 `REQ-0190` 闭口；≠ 可上线 |
| 授权边界 | 终稿已确权；未获开发授权，禁止修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) · [对抗审阅报告](../reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md) · [需求正文](../backlog/entries/REQ-0196-sqlserver-connection-full-loop.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.1 | 2026-12-07 **S5 收口**：Task 1–5 全部落地并合入主干（提交 `61126d37`）；`smoke:p0:sqlserver-demo` exit 0；UAT 跑次 `2026-12-07-antigravity-mssql-r1` 严格 PASS；支持矩阵晋级 `verified` 并关闭冲突 C2；[收口记录](../reviews/2026-12-07-req0196-s5-closure-record.md)。≠ `REQ-0190` 闭口；≠ 可上线。 |
| v1.0 | 2026-12-06 **终稿确权（S2）**：同步配对 Spec `v1.0` 定稿，未获开发授权前禁改运行代码。 |
| v0.3-draft | 2026-12-06 同步配对 Spec `v0.3-draft`：在 Task 1 `sqlserver-readonly-guard.ts` 补齐引号/方括号业务列名（`[enable]`/`[save]`/`[send]` 等）`__IDENT__` 占位防误杀与 T-SQL 无分号多顶层 `SELECT` 拦截单测。 |
| v0.2-draft | 2026-12-06 吸收独立对抗审阅 F-01–F-14：补齐容器内 KTX `0.16.0` SQL Server TLS 键名实查前置硬门禁；补全 `connection-errors.ts`/`index.ts`/`proxy/acl.ts`/`types.ts` 目标文件清单；明确受影响的 3 处既有负例单测迁移至 `oracle`；收窄端点编辑不改 `database`；移除已 EOL 的 Azure SQL Edge 风险备选并写实 `mssql/server:2022-latest` + `sqlcmd` 路径与幂等初始化细节；补充 SC ↔ Task ↔ UAT 追踪。 |
| v0.1-draft | 2026-12-06 初稿落盘。 |

## 目标

在不修改上游 `@kaelio/ktx@0.16.0` 源码的前提下，补齐 SQL Server 连接从强制只读、TDS TLS 参数、库内表清单发现、持续感知、自动读取表结构（两段物理表名 `schema.table`，同时 100% 兼容既有三段名表身份合同）到 T-SQL 只读守卫与 ACL／行级策略／MCP 问数的完整闭环，并在隔离 Docker 环境中基于冻结样本真值产出可复跑 `verified` 证据，关闭对外手册冲突 C2。

## 开工前置

1. Spec `v1.0` 已终稿确权（S2）；待取得委托人开发授权（S3）后开工。
2. **KTX `0.16.0` SQL Server 连接器只读实查硬门禁（F-01）**：在容器镜像内只读核查 `/usr/local/lib/node_modules/@kaelio/ktx/dist/connectors/sqlserver/` 对 `encrypt` / `trustServerCertificate`（或蛇形/嵌套键名）、只读账号查询与 30s/120s 超时参数的确切实现，确认 `ktx.yaml` 键名与无需上游改码后再动 `project.ts`。
3. 确认 `REQ-0196` 已挂 `v0.40.0-scope.md` 波次 4 与连接闸目标矩阵、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：服务端强制只读、TDS TLS 参数、错误分类与 T-SQL 只读守卫（TDD）

- **目标文件**：`webui/server/project.ts`、`webui/server/index.ts`、`webui/server/connection-errors.ts`、`webui/server/proxy/sqlserver-readonly-guard.ts`（新增）、`webui/server/proxy/acl.ts` 及配套单测。
- 对 `driver === "sqlserver"` 在 `createConnection`、`probeConnection`、`updateConnectionEndpoint` 强制落盘 `readonly: true`（显式 `readonly: false` 抛错并在 `index.ts` 映射为 HTTP `400 SQLSERVER_READONLY_REQUIRED`）；保留存量 `ktx.yaml` 历史连接加载兼容性（`project.create-connection.test.ts` L578 与 `api.save.test.ts` L290–415 保持全绿）。
- 依据开工前置实查结果，在 `project.ts` 与 `index.ts` 端到端建模可选 `encrypt`（默认 `true`）与 `trustServerCertificate`（默认 `false`）；端点编辑沿用既有 `host`/`port`/`username`/`password`（不改 `database`）＋ 可选 TLS 选项与失败回滚。
- 在 `connection-errors.ts` 新增 `tls` 错误分类（含自签证书握手提示）。
- 实现 `sqlserver-readonly-guard.ts` 并挂接于 `proxy/acl.ts`（`lucy_query`/`lucy_explain_query`/`sql_execution`）：剥离 `--`、嵌套 `/* ... */`、`'...'`/`N'...'`、`"..."` 与含 `]]` 转义的 `[...]`，拒绝独立 `GO` 批分隔符与顶层多语句，CTE 深度扫描仅放行尾句 `SELECT`，阻断 `SELECT ... INTO` 与全量高危 T-SQL 关键字，返回 `SQLSERVER_READONLY_VIOLATION` 并审计记 `denied`（SC-01、SC-02、SC-03、SC-09）。

### Task 2：SQL Server 库内表清单发现、视图口径对齐与持续感知（`live-tables`）

- **目标文件**：`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/admin/live-discovery.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`webui/src/lib/types.ts` 及单测（含迁移 `webui/server/__tests__/live-tables.test.ts` L113 反向夹具至 `oracle`）。
- 窄取代 Spec 190（不动 MySQL/PG 模板、不放行 `oracle`、不改 Spec 190 状态与历史跑次）：扩展 `LiveTableWireProtocol` 包含 `"sqlserver"`，使用 `assertSchemaIdent` 校验内联字面量执行 3 列 `INFORMATION_SCHEMA.TABLES` 查询（`BASE TABLE` + `VIEW`，排除 `sys`/`INFORMATION_SCHEMA`/`guest`）配专用 `parseSqlServerNameRows`；0 行时查 `sys.schemas` 精确区分空 Schema 与 `SCHEMA_NOT_FOUND`。
- 对齐 `live-catalog.ts` `SQLSERVER_LIVE_SQL` 包含 `BASE TABLE` + `VIEW`，确保卡片「库内表数」与表清单一致；打通持续感知、`table-diff` 与 `table-structure-diff`（SC-04）。

### Task 3：SQL Server 自动读取表结构、类型映射与两段名 Manifest（`schema-structure`）

- **目标文件**：`webui/server/schema-structure.ts`、`webui/src/lib/setupAssistant.ts` 及单测（含迁移 `webui/src/__tests__/setup-assistant.test.tsx` L1330 反向夹具至 `oracle`）。
- `canRead`、`protocolOf` 与 `canReadDatabaseStructure` 放行 `sqlserver`。
- `mapColumnType` 增补 `datetime2`/`smalldatetime`/`datetimeoffset`、`money`/`smallmoney`、`nvarchar`/`nchar`/`ntext`/`uniqueidentifier`/`xml`。
- 实现 `EXISTS` 主键子查询（防多 Schema/复合主键笛卡尔重复，6 列对齐 `parseColumns`）与 `sys.extended_properties` 独立二次查询 `try/catch` 降级；支持 `list-names`、`per-table`（`TABLE_NAME IN (...)` + `missing` rejection）、`schema-wide` 三档；自动生成两段名 `schema.table` Manifest（`semantic-query-bind.ts` 零 `QUERY_BIND_DIALECT_HINT` 告警），**同时保持既有已收口合同 `lucy-20261030-sqlserver-table-identity-spec.md`（三段物理名保存与大小写不敏感归一化）100% 回归通过**（SC-05、SC-06）。

### Task 4：WebUI 新建／向导／编辑／概览适配与单测

- **目标文件**：`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及组件单测（含迁移 `webui/src/__tests__/connection-overview.test.tsx` L3056 `I-2` 反向夹具至 `oracle`）。
- SQL Server 在新建抽屉、接入向导、编辑弹窗统一展示固定态「预期只读」；新增可选 TLS 开关（`encrypt` / `trustServerCertificate`）及自签证书提示；开放「查看库内表清单」与「从数据库读取表结构」按钮；技术标识（`SQL Server`、`sqlserver`、`TDS`、`TLS`、`dbo`、表名）添加 `translate="no"` 与 `notranslate`（SC-01、SC-03、SC-05、SC-06、SC-11）。

### Task 5：隔离 Docker 冻结样本夹具、冒烟脚本、UAT 取证与支持矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.sqlserver-demo.yml`（新增）、`scripts/smoke/p0-sqlserver-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 构建确定性 SQL Server 2022 容器夹具（`mcr.microsoft.com/mssql/server:2022-latest`，`platform: linux/amd64`，≥2GB 内存，`ACCEPT_EULA=Y`，强密码策略，`/opt/mssql-tools18/bin/sqlcmd -C` 健康检查，幂等初始化脚本创建 `lucy_ro` 仅授 `db_datareader`；冻结样本 `dbo.orders` 6 行含 `INT`/`NVARCHAR`/`DECIMAL`/`DATETIME2` 总额 `600`／`East` 3 行总额 `300`、`dbo.people` 3 行；严禁自插自查）。
- 跑通 `npm run smoke:p0:sqlserver-demo`（含超时边界与全链路断言）与前台 Chrome UAT（`MSSQL-R0`–`MSSQL-07`）并落盘跑次报告 → 更新支持矩阵（`experimental` → `verified`，关闭 §5 冲突 C2）、用户手册与 `version-matrix.md` §4（仅更新命令指针）→ 执行 `MSSQL-08` 核验矩阵指针后整体判 PASS（SC-07–SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：docs/reviews/2026-12-07-req0196-s5-closure-record.md

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测（含既有 SQL Server 三段名身份合同回归）、隔离 Docker 冻结样本冒烟（`npm run smoke:p0:sqlserver-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）验收证据，记入 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。

## 完成定义

Spec 终稿确权 → 开发授权 → 开工前置 KTX `0.16.0` SQL Server 连接器 TLS 键名实查 → Task 1–5 实施与单测全绿 → 隔离 Docker `smoke:p0:sqlserver-demo` 与 `MSSQL-R0`–`MSSQL-07`（含真实前台浏览器与分列计时）全必做通过并落盘跑次报告 → 更新 `database-support-matrix.md` 晋级 `verified`（关闭冲突 C2）与 `version-matrix.md` §4 命令指针 → `MSSQL-08` 核验矩阵指针后整体宣告 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` PASS → 委托人验收与功能合同收口（S5）。

## 风险

| 风险 | 缓解 |
|---|---|
| Apple Silicon（arm64）本机运行官方 `mcr.microsoft.com/mssql/server:2022-latest`（仅 `linux/amd64`）存在冷启慢与 ≥2GB 内存硬需求 | Compose 显式声明 `platform: linux/amd64`、明确 ≥2GB 内存要求、`start_period >= 60s` 与 `/opt/mssql-tools18/bin/sqlcmd -C` 健康检查；**不采用**已于 2025-09 EOL 的 Azure SQL Edge |
| KTX `0.16.0` `dist/connectors/sqlserver/` 的 TLS YAML 键名未在宿主机核实 | 锁为开工前置第 2 项硬门禁：容器内只读实查源码确认确切字段后再动 `project.ts`，严禁猜测或修改 KTX 源码 |
| TDS 自签证书导致默认 TLS 握手失败 | D1 端到端建模可选 `encrypt` / `trustServerCertificate`，`connection-errors.ts` 增 `tls` 分类提示，隔离夹具与单测双验 |
| 目标库限制 `sys.extended_properties` 权限导致读取表结构报错 | D3 强制列注释拆为独立二次查询 + `try/catch` 降级为空字符串，绝不写入主 `LEFT JOIN` |
| 放行 `sqlserver` 表清单/读结构破坏既有三段名表身份合同或反向单测 | 保留 `enabled-tables.ts` 三段名与大小写归一化逻辑并全量跑 `api.save.test.ts`；将 3 处反向单测迁移至 `oracle` 保持覆盖 |
