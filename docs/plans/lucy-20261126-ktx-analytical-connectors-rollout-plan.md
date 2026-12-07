# 渐进开放 KTX 已内置分析型连接器（ClickHouse / DuckDB）与 `verified` 认证 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0115**（P0，0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-2） |
| 状态 | S5｜功能合同收口（2026-12-07）：Task 1–5 全部实施并合入主干（合并提交 `61126d37`）；`UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次 [`2026-12-07-antigravity-ana-r1`](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md) 严格 PASS（`ANA-R0`–`ANA-08` 全绿、零未闭合 Finding）；收口记录见 [`docs/reviews/2026-12-07-req0115-s5-closure-record.md`](../reviews/2026-12-07-req0115-s5-closure-record.md)；**≠ `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线** |
| 授权边界 | 终稿已确权；开发授权 2026-12-06 生效，实施已全部完成并合入主干 |
| 验收 | Spec `SC-01`–`SC-12`；测试台 [`UAT-SUITE-ANALYTICAL-CONNECTORS`](../qa/uat/suites/analytical-connectors-full-loop/suite.md) |
| 关联 | [Spec](../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) · [独立对抗审阅](../reviews/2026-12-06-req0115-analytical-connectors-cross-review.md) · [总册 REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · [标杆参考 REQ-0191](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) |

## 目标

在不修改上游 `@kaelio/ktx@0.16.0` 源码、不向 `webui/package.json` 引入新原生数据库驱动的前提下，将 KTX 已内置的 `clickhouse` 与 `duckdb` 驱动安全开放至 Lucy 服务端、WebUI `/connections` 表单与 MCP 运行时，补齐 DuckDB 独立路径沙箱、双引擎配置层唯一只读拒绝码与运行时防穿透语句守卫、`row-policy-capability` 白名单、基于 `runSql`（`ktx sql`）的库内发现与列类型解包读表结构、隔离 Docker 冻结样本夹具与可复跑冒烟，使两类分析型引擎在 `database-support-matrix.md` 正式晋级 `verified`。

## 开工前置

1. Spec `v1.0` 已终稿确权（S2）；待取得委托人开发授权（S3）后开工。
2. 只读核查当前容器镜像内 `@kaelio/ktx@0.16.0` `dist/connectors/clickhouse/` 与 `dist/connectors/duckdb/` 的真实 `ktx.yaml` 字段契约（ClickHouse `username` vs `user`、`password`、`protocol`/`tls`；DuckDB `path` vs `database`、`readonly`）、原生依赖（`amd64`/`arm64`）、物理表名返回值（锁定分支 A `main.<table>` 或分支 B 裸表名）与只读超时行为，确认无需上游改码。
3. 确认 `REQ-0115` 已挂 `v0.40.0-scope.md` 波次 4 与连接闸目标矩阵、`docs/governance/e2e-ledger.md` §2，且 `UAT-SUITE-ANALYTICAL-CONNECTORS` 已同步登记 `docs/qa/uat/INDEX.md` 与 `docs/qa/uat/suite-faces.json`。

## 任务分解

### Task 1：KTX 驱动兼容探测、YAML 字段锁定、锁共存与原生依赖确认（TDD 前置）

- 在隔离容器内核对 `@kaelio/ktx@0.16.0` `clickhouse`（HTTP/HTTPS 端口 `8123`）与 `duckdb`（原生二进制与 `READ_ONLY` 标志）在 `ktx connection test`、`ktx sql --json`、`ktx ingest` 与 MCP `lucy_query` 下的真实表现。
- 明确锁定三项前置事实：① 两引擎 `ktx.yaml` 字段映射（ClickHouse `username`/`password: file:...` 及可选 TLS 键名；DuckDB `path` vs `database`）；② DuckDB 物理表名契约唯一归属 **分支 A（`main.<table>`）** 或 **分支 B（裸表名 `<table>`）**；③ 常驻 KTX MCP 进程打开 `.duckdb` 期间并发执行 `ktx sql --json` 元数据读的跨进程文件锁共存表现。
- 若存在类似 StarRocks 的方言兼容问题或容器原生依赖缺口，设计 Lucy 侧构建层补丁并写入支持矩阵 §4。

### Task 2：服务端类型注册、DuckDB 路径沙箱、连接编辑、Row Policy 能力与防穿透只读守卫（TDD）

- **目标文件**：`webui/server/model.ts`、`webui/server/sqlite-path-guard.ts`（泛化本地文件沙箱内核）、`webui/server/project.ts`、`webui/server/index.ts`、`webui/server/proxy/row-policy-capability.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/sqlite-readonly-guard.ts`（或新增 `analytical-readonly-guard.ts`）及配套单测。
- 在 `model.ts` 扩展 `ConnectionInfo.wireProtocol` 与 `LiveSchemasResponse.wireProtocol` 纳入 `"clickhouse"`/`"duckdb"`；同步更新 `project.ts` 与 `index.ts` 两处 `VALID_CREATE_DRIVERS` 及 `POST /api/connections`、`POST /api/connections/probe`（`skipsHost` 纳入 `duckdb`）；服务端强制 `readonly: true`，显式 `readonly: false` 分别返回 `400 CLICKHOUSE_READONLY_REQUIRED` 与 `400 DUCKDB_READONLY_REQUIRED`。
- 为 DuckDB 接入独立路径沙箱（仅读 `LUCY_DUCKDB_ALLOWED_DIRS`，默认 `db`/`data`；`.duckdb`/`.db`；相对真实 `projectRoot` 解析；实路径空间禁 `.ktx/`/`.ktx-ui/`/`webui/`/`/etc`/`/proc`/`LUCY_AUDIT_DB`；拒空字节/URI/悬空符号链接/真实符号链接逃逸；临时探测绝对化；错误码 `400 DUCKDB_PATH_FORBIDDEN`）。
- 连接编辑（`POST /api/connections/:connId/endpoint`）：`index.ts` 向 `updateConnectionEndpoint` 透传 `body.readonly`，`UpdateConnectionEndpointInput` 增加 `readonly?: boolean`，`updateConnectionEndpoint` 接纳 `clickhouse`（显式 `readonly: false` 返回 `400 CLICKHOUSE_READONLY_REQUIRED` 且强制落盘 `readonly: true`）、拒收 `duckdb`；泛化 `updateSqliteConnectionPath` 为本地文件连接路径编辑并在 `POST /api/connections/:connId/endpoint` 接纳 `duckdb`（仅 `{ path, dryRun }`、不走 `assertEndpointEditGate`、调 `defaultPresenceCheck(..., "duckdb")`、含失败回滚与审计）。
- 在 `row-policy-capability.ts` 的 `CATALOG_CAPABLE_DRIVERS` 加入 `"clickhouse"` 与 `"duckdb"`（确保 Row Policy 能力判定为 `proven`）。
- 补齐 `acl.ts`（含 `connectionId` 提取同步查 `"database"` 键）双引擎防穿透只读语句守卫：词法剥离支持 ClickHouse `\'`/`$tag$` 与 DuckDB `E'...'`/`$$...$$`/嵌套块注释，字面量替换为占位符 `__STR__`；放行 ClickHouse 标量 CTE（`WITH expr AS alias SELECT`）与 `EXPLAIN PLAN/SYNTAX/AST SELECT`；拦截 DuckDB DML/DDL/管理语句、多语句、Replacement Scan（`FROM`/`JOIN __STR__` 与表优先 `FROM`）及本地文件/外联/元信息表函数（`read_csv*`/`read_parquet`/`read_json*`/`read_ndjson`/`read_text`/`read_blob`/`read_xlsx`/`sniff_csv`/`st_read`/`glob`/`*_scan`/`parquet_*`/`*_attach`/`httpfs`/`duckdb_secrets`/`getenv`/`query_table`，返回 `DUCKDB_READONLY_VIOLATION`），拦截 ClickHouse DML/DDL/管理语句、多语句、`INTO OUTFILE`、`SETTINGS` 及危险表函数（`file*()`/`url*()`/`remote*()`/`cluster*()`/`s3*()`/`hdfs*()`/`azureBlobStorage`/`gcs`/`oss`/`cosn`/`deltaLake`/`iceberg`/`hudi`/`mysql`/`postgresql`/`mongodb`/`redis`/`sqlite`/`jdbc`/`odbc`/`executable*()`/`dictionary`/`input`，返回 `CLICKHOUSE_READONLY_VIOLATION`），审计记 `denied`（SC-01、SC-02、SC-03、SC-09）。

### Task 3：基于 `runSql` 的库内发现、列类型解包与启用表/语义绑定对齐（TDD）

- **目标文件**：`webui/server/model.ts`、`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/enabled-tables.ts`、`webui/server/semantic-query-bind.ts`、`webui/server/admin/live-discovery.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`webui/src/lib/setupAssistant.ts`。
- 在 `live-tables.ts` 扩展 `LiveTableWireProtocol` 并在 `admin/live-discovery.ts` `readLiveTablesWarm` 放行 `clickhouse`/`duckdb`；统一经 `runSql`（`ktx sql -c <connId> --json`）为 `clickhouse` 与 `duckdb` 增加元数据窄分支（不新增 WebUI 驱动依赖，不污染 MySQL/PG 模板）：ClickHouse `sqlStringLiteral` 补齐反斜杠转义防 SQLi，查 `system.databases`／`system.tables`（`is_temporary = 0`）／`system.columns`（显式投影 `is_nullable` 与 `column_key` 对齐 `parseColumns`，排除系统库）；DuckDB 查 `information_schema`（排除系统库，子进程退出即释锁）；两引擎视图均列入表清单且默认不自动启用。
- 在 `schema-structure.ts` `mapColumnType` 补齐 ClickHouse 外层 `LowCardinality(...)`／`Nullable(...)` 迭代解包（先解包再剥离类型参数）与 ClickHouse／DuckDB 基础类型映射（确保数值与时间列零误降级）。
- 按 Task 1 锁定的 DuckDB 物理表名分支严格收口：若走分支 B（裸表名），同步更新 5 处现行 `sqlite` 特判（`schema-structure.ts`、`enabled-tables.ts` 两处、`admin/live-discovery.ts`、`project.ts` `defaultPresenceCheck`）；核验 `acl.ts` `isInEnabledTableRange` 与 `semantic-query-bind.ts` L1/L2 校验无死锁、无误报（SC-04、SC-05、SC-06）。

### Task 4：WebUI 正交能力标志重构与表单／卡片适配单测

- **目标文件**：`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx` 及对应组件单测。
- `DATABASE_TYPES` 注册 `clickhouse`（默认端口 `8123`，`enforcedReadOnly: true`）与 `duckdb`（`isFileBased: true`，`enforcedReadOnly: true`）。
- 将 4 个前端组件内分散的 `driver === "sqlite"` 硬编码拆分为正交能力标志 `isFileBased` 与 `enforcedReadOnly`（修复 `ConnectionOverview.tsx` 编辑按钮仅认 `sqlite` 的 `!conn.database` 判断）；技术标识与错误码添加 `translate="no"` 与 `notranslate`；补齐单测覆盖 E1–E8（SC-01、SC-03、SC-11）。

### Task 5：冻结样本夹具、双冒烟脚本、UAT 取证与支持矩阵晋级 `verified`

- **目标文件**：`deploy/compose/docker-compose.analytical-demo.yml`（新增）、`scripts/smoke/p0-clickhouse-demo-smoke.mjs`（新增）、`scripts/smoke/p0-duckdb-demo-smoke.mjs`（新增）、`package.json`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`。
- 按 Spec D5 冻结建表 DDL 构建同构只读样本（含 ClickHouse `Nullable`/`LowCardinality`/`Decimal64` 列；`orders` 6 行非均匀小数：`East` `100.50/150.25/49.25` 小计 `300.00`、`West` `120.75/79.25` 小计 `200.00`、`North` `100.00`，全量总额 `600.00`，含 `note = NULL` 与确定性 `created_at`；`people` 3 行；DuckDB 样本记初始 SHA-256，ClickHouse 设显式非空密码，严禁自插自查）。
- 在隔离 Docker 栈跑通 `smoke:p0:clickhouse-demo` 与 `smoke:p0:duckdb-demo`（含纯 `SELECT` 危险表函数与 `INTO OUTFILE` 拦截），执行前台 Chrome UAT（`ANA-R0`–`ANA-07`）并落盘跑次报告 → 更新支持矩阵（移入 §3 晋级 `verified`）、用户手册与 `version-matrix.md` §4 → 执行 `ANA-08` 核验矩阵指针后整体判 PASS（SC-07–SC-12）。

## 浏览器验证

- 路由：/connections
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：未执行

## 验收

- Spec `SC-01`–`SC-12` 全部有自动化单测、隔离 Docker 冻结样本冒烟（`smoke:p0:clickhouse-demo`、`smoke:p0:duckdb-demo`）与真实前台 Chrome 1920×1080（浏览器与 API 耗时分列）证据，记入 `UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次。
- `npm run typecheck`、`npm run lint:terminology`、`npm run lint:design-system`、`npm run lint:spec-docs`、`npm run lint:uat-verdict`、`npm run lint:e2e-ledger` 全绿。

## 完成定义

Spec `v1.0` 终稿已确权（S2）→ 开发授权（S3）→ Task 1–5 实施与单测全绿 → 隔离 Docker 双冒烟与 `ANA-R0`–`ANA-07`（含真实前台浏览器与分列计时）全必做通过并落盘跑次报告 → 更新 `database-support-matrix.md` 晋级 `verified` 与 `version-matrix.md` §4 指针 → `ANA-08` 核验矩阵指针后整体宣告 `UAT-SUITE-ANALYTICAL-CONNECTORS` PASS → 委托人验收与功能合同收口（S5）。

## 风险

| 风险 | 缓解 |
|---|---|
| KTX `0.16.0` 的 `duckdb` 原生二进制绑定在容器 `linux/amd64` 或 `arm64` 下缺失或加载失败 | Task 1 优先在隔离容器验证 `ktx connection test` 与 `ktx sql --json` 加载 `duckdb` 原生模块，必要时在 `Dockerfile` 补齐运行库并走构建检查 |
| KTX `0.16.0` 的 `clickhouse`／`duckdb` 在 `ktx.yaml` 字段名或 DuckDB 物理表名与假设存在细微偏差 | Task 1 实测先行锁定精确键名与物理表名分支（分支 A vs B），避免盲写返工 |
| DuckDB 文件被并发元数据子进程与 KTX 执行进程同时打开引发文件锁冲突 | 元数据查询统一走 `runSql`（`ktx sql`）短生命周期子进程且退出即释锁，执行层固定 `READ_ONLY` 模式，复用单实例单副本边界 |
| ClickHouse 在 HTTPS 或方言差异下 `testConnection`／`ingest` 异常 | 首期限定单节点 HTTP/HTTPS 标准端口与显式密码鉴权，Task 1 实测确认并把任何方言兼容收口到 Lucy 构建层，写入支持矩阵 §4 |
