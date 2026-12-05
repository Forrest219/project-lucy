# SQL Server 通用数据连接全链路闭环与 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0196**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-3） |
| 状态 | S1｜v0.1-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 草案；终稿未确权；未获开发授权，禁止修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP`](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) · [需求正文](../backlog/entries/REQ-0196-sqlserver-connection-full-loop.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |

## 目标

在不修改上游 `@kaelio/ktx@0.16.0` 源码的前提下，补齐 SQL Server 连接从强制只读、库内表清单发现、持续感知、自动读取表结构（两段物理表名 `schema.table`）到 T-SQL 只读守卫与 ACL／行级策略／MCP 问数的完整闭环，并在隔离 Docker 环境中基于冻结样本真值产出可复跑 `verified` 证据，关闭对外手册冲突 C2。

## 开工前置

1. 完成 Spec `v0.1-draft` 评审与委托人终稿确权并取得开发授权。
2. 只读核查当前容器镜像内 `@kaelio/ktx@0.16.0` `dist/connectors/sqlserver/` 对 `encrypt`/`trustServerCertificate`、只读账号查询与超时参数的行为，确认无需上游改码。
3. 确认 `REQ-0196` 已挂 `v0.40.0-scope.md` 波次 4 与连接闸目标矩阵、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：服务端强制只读、T-SQL 只读语句守卫与单测（TDD）

- **目标文件**：`webui/server/project.ts`、`webui/server/proxy/`（新增 T-SQL 只读守卫）。
- 对 `driver === "sqlserver"` 强制落盘 `readonly: true`（显式 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`），支持可选 TLS/自签证书选项与端点编辑回滚。
- 实现 T-SQL 只读语句守卫：剥离注释与字符串／方括号字面量、顶层分号拒多语句，拒绝 `SELECT ... INTO`、DML/DDL、`EXEC`/`EXECUTE`/`SP_EXECUTESQL`/`XP_CMDSHELL`/`OPENROWSET`/`BULK`/`WAITFOR`/事务写，返回 `SQLSERVER_READONLY_VIOLATION` 并审计记 `denied`（SC-01、SC-02、SC-03、SC-09）。

### Task 2：SQL Server 库内表清单发现与持续感知（`live-tables`）

- **目标文件**：`webui/server/live-tables.ts`、`webui/server/admin/live-discovery.ts`、`webui/src/lib/liveCatalogEligibility.ts`。
- 针对 `wireProtocol === "sqlserver"` 新增 `INFORMATION_SCHEMA.TABLES` 查询分支，移除 `TABLE_LIST_UNSUPPORTED` 硬阻断；支持表与视图清单、持续感知、`table-diff` 与 `table-structure-diff`，更新原有单测断言并补齐正反例单测（SC-04）。

### Task 3：SQL Server 自动读取表结构与两段名 Manifest（`schema-structure`）

- **目标文件**：`webui/server/schema-structure.ts`、`webui/src/lib/setupAssistant.ts`。
- `canRead` 与 `canReadDatabaseStructure` 放行 `sqlserver`。
- 实现 `INFORMATION_SCHEMA.COLUMNS` + 主键约束查询与 `sys.extended_properties` 降级读取，支持 `list-names`、`per-table`、`schema-wide` 三档，产出合规两段名 `schema.table` Manifest，与既有 `enabled-tables.ts` 和 `semantic-query-bind.ts` 严格对齐（SC-05、SC-06）。

### Task 4：WebUI 新建／向导／概览适配与单测

- **目标文件**：`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及组件单测。
- SQL Server 统一固定态「预期只读」；开放「查看库内表清单」与「从数据库读取表结构」按钮；技术标识添加 `translate="no"` 与 `notranslate`（SC-01、SC-05、SC-11）。

### Task 5：隔离 Docker 冻结样本夹具、冒烟脚本、UAT 取证与支持矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.sqlserver-demo.yml`（新增）、`scripts/smoke/p0-sqlserver-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 构建确定性 SQL Server 容器夹具（独立只读账号 `lucy_ro`；冻结样本 `dbo.orders` 6 行总额 `600`／`East` 3 行总额 `300`、`dbo.people` 3 行；严禁自插自查）。
- 跑通 `npm run smoke:p0:sqlserver-demo` 与前台 Chrome UAT（`MSSQL-R0`–`MSSQL-07`）并落盘跑次报告 → 更新支持矩阵（`experimental` → `verified`，关闭 §5 冲突 C2）、用户手册与 `version-matrix.md` §4 → 执行 `MSSQL-08` 核验矩阵指针后整体判 PASS（SC-07–SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker 冻结样本冒烟（`npm run smoke:p0:sqlserver-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）验收证据，记入 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。

## 完成定义

Spec 终稿确权 → 开发授权 → Task 1–5 实施与单测全绿 → 隔离 Docker `smoke:p0:sqlserver-demo` 与 `MSSQL-R0`–`MSSQL-07`（含真实前台浏览器与分列计时）全必做通过并落盘跑次报告 → 更新 `database-support-matrix.md` 晋级 `verified`（关闭冲突 C2）与 `version-matrix.md` §4 指针 → `MSSQL-08` 核验矩阵指针后整体宣告 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` PASS → 委托人验收与功能合同收口（S5）。

## 风险

| 风险 | 缓解 |
|---|---|
| Apple Silicon（arm64）本机运行官方 `mssql/server` x86_64 镜像存在冷启慢或仿真兼容风险 | Compose 明确支持 `platform: linux/amd64` 或轻量兼容镜像（如 Azure SQL Edge / 官方 2022），Task 5 实测并设合理 healthcheck start_period |
| TDS 自签证书导致 KTX `sqlserver` 驱动默认 TLS 握手失败 | D1 明确暴露／透传可选 `trustServerCertificate` 与 `encrypt` 参数，隔离夹具与单测双验 |
| 目标库限制 `sys.extended_properties` 权限导致读取表结构报错 | D3 强制列注释查询独立 try/catch 降级为空字符串，绝不阻断 `INFORMATION_SCHEMA.COLUMNS` 主链路 |
