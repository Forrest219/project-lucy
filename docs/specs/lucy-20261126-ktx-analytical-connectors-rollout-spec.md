# 渐进开放 KTX 已内置分析型连接器（ClickHouse / DuckDB）与 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 渐进开放 KTX 已内置分析型连接器（ClickHouse / DuckDB）与 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v1.2** |
| 日期 / 目标版本 | 2026-12-06／产品线 `0.40.0`（`lucy-v0.40`） |
| 功能编号 / 优先级 | **REQ-0115**／**P0（0.40 核心·波次 4·连接闸）**，承接总册 `REQ-0190`（W4-2） |
| 阶段 | S5 |
| 状态 | S5｜**v1.2；功能合同收口（2026-12-07）**：批次 1–5 全部实施并合入 `lucy-v0.40`（合并提交 `61126d37`）；`UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次 [`2026-12-07-antigravity-ana-r1`](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md) **严格 PASS**（`ANA-R0`–`ANA-08` 全绿、零未闭合 Finding、前台 Chromium 1920×1080＋分列计时、`gitDirty=false`、DuckDB 样本 SHA-256 跑后不变）；ClickHouse 与 DuckDB（仅限受控本地文件场景）已在 [`database-support-matrix.md`](../governance/database-support-matrix.md) §3 晋级 `verified`；收口记录见 [`docs/reviews/2026-12-07-req0115-s5-closure-record.md`](../reviews/2026-12-07-req0115-s5-closure-record.md)；**≠ `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线** |
| 需求来源 | 委托人 2026-12-05 明确将 ClickHouse／DuckDB 升格纳入 0.40 核心连接闸（波次 4），要求由未开放直达 `verified` 状态；结合 [`docs/governance/database-support-matrix.md`](../governance/database-support-matrix.md) §3.1 盘点事实：KTX `0.16.0` `dist/connectors/` 已内置 `clickhouse` 与 `duckdb` 驱动，但 Lucy `DATABASE_TYPES`、服务端校验、库内发现／读表结构与实机证据尚未闭环 |
| 实施主体 | `webui/src/lib/connectionId.ts`、`webui/server/model.ts`、`webui/server/sqlite-path-guard.ts`（泛化为本地文件数据库沙箱守卫）、`webui/server/project.ts`、`webui/server/index.ts`、`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/enabled-tables.ts`、`webui/server/semantic-query-bind.ts`、`webui/server/admin/live-discovery.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy-capability.ts`、`webui/server/proxy/sqlite-readonly-guard.ts`（或共享分析型只读语句守卫）、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`webui/src/lib/setupAssistant.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`deploy/compose/`、`scripts/smoke/`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`；不修改 `@kaelio/ktx` 上游源码；不改 WebUI 主导航 IA |
| 实施计划 | [Plan](../plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md) |
| 测试台 | [UAT-SUITE-ANALYTICAL-CONNECTORS](../qa/uat/suites/analytical-connectors-full-loop/suite.md) |
| 评审记录 | [2026-12-06 独立对抗审阅](../reviews/2026-12-06-req0115-analytical-connectors-cross-review.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.2 | 2026-12-07 **S5 功能合同收口**：全部实施合入主干（`61126d37`）；`UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次 `2026-12-07-antigravity-ana-r1` 严格 PASS（`ANA-R0`–`ANA-08` 全绿、零未闭合 Finding、前台浏览器分列计时、DuckDB 样本 SHA-256 跑后不变），ClickHouse／DuckDB 双引擎晋级 `verified`。**仅限本条收口：≠ `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线。** |
| v1.1 | 2026-12-06 开发授权生效（S3）：实施部分落地——批次 1 隔离模块 `proxy/analytical-readonly-guard.ts`（双引擎词法剥离、`__STR__` 占位、Replacement Scan/表函数/`INTO OUTFILE`/`SETTINGS` 拦截）+ 140 单测全绿；Task 1 KTX 实查完成（ClickHouse `ssl: true` 键、DuckDB `path` 键与**分支 B 裸表名**实测、锁共存通过、`readonly` 为 KTX 惰性死键），详见 `inbox/2026-12-06-p1-ktx-connector-probe.md`；其余 Task 未实施。 |
| v1.0 | 2026-12-06 **终稿确权（S2）**：委托人明示确认推进至 `S2`（定稿 `v1.0`），同步配对 Plan、UAT 套件与三台账镜像；未获开发授权前禁改运行代码。 |
| v0.4-draft | 2026-12-06 依 R2 独立对抗审阅（AR-01、AR-03–AR-10）二次加固修订：① **D3 闭合词法逃逸与 Replacement Scan 旁路**：词法剥离器补齐 ClickHouse `\'` 反斜杠转义与 `$tag$...$tag$`、DuckDB `E'...'`/`$$...$$` 与嵌套块注释 `/* ... /* ... */ ... */`，字面量替换为占位符 `__STR__` 并显式拦截 `FROM`/`JOIN __STR__`；扩充 ClickHouse（`cluster*`/`fileCluster`/`urlCluster`/`hdfsCluster`/`azureBlobStorage`/`gcs`/`oss`/`cosn`/`deltaLake`/`iceberg`/`hudi`/`mongodb`/`redis`/`sqlite`/`executablePool`/`dictionary`/`SETTINGS`）与 DuckDB（`sniff_csv`/`read_xlsx`/`st_read`/`csv_scan`/`json_scan`/`ndjson_scan`/`parquet_*`/`*_attach`/`duckdb_secrets`/`getenv`/`query_table`）黑名单；放行 ClickHouse 标量 CTE（`WITH expr AS alias SELECT`）与 `EXPLAIN PLAN/SYNTAX/AST SELECT`；移除已被 `ABSOLUTE_DENY_TOOLS` 拦截的 `sql_execution` 死表述，并要求 `acl.ts` `connectionId` 解析同步查 `"database"` 键；② **D1/D3 修正编辑路由动词与只读透传**：修正连接编辑路由为 `POST /api/connections/:connId/endpoint`，要求透传 `body.readonly` 并在 `updateConnectionEndpoint` 拒收 ClickHouse `readonly: false`（`400 CLICKHOUSE_READONLY_REQUIRED`）与强制回写 `readonly: true`；③ **D1/D4 补齐 `model.ts` `wireProtocol` 联合类型与 warm 路径**：纳入 `webui/server/model.ts`，扩展 `wireProtocol` 与 `readLiveTablesWarm` 覆盖 `clickhouse`/`duckdb`；④ **D4 修正 ClickHouse `system.columns` 可空/主键投影、SQLi 转义与 `defaultPresenceCheck` 函数名**：`per-table` SQL 字面量转义补齐反斜杠 `\\`，`system.columns` 显式投影 `is_nullable`/`column_key`，迭代解包外层 `LowCardinality`/`Nullable` 后再去类型参数，修正 `defaultPresenceCheck`（含 DuckDB 传 `driver: "duckdb"`）并在 Task 1 增加 DuckDB 跨进程文件锁共存实测；⑤ **D5/D6 补齐非均匀小数真值与发布包条款界定**：`orders` 金额改为非均匀小数（`East` `100.50/150.25/49.25`、`West` `120.75/79.25`、`North` `100.00`，总额仍为 `600.00`／`East` `300.00`）并冻结 `note`（含 `NULL`）与 `created_at` 时间戳；界定 `database-support-matrix.md` §6 Step 4 `release bundle` 条款归出包阶段。阶段严格保持 `S1`。 |
| v0.3-draft | 2026-12-06 依独立对抗审阅（F-01–F-12）定向优化修订：① **D3 钉死错误码并闭合纯 `SELECT` 穿透旁路**：配置层显式 `readonly: false` 唯一返回 `400 CLICKHOUSE_READONLY_REQUIRED`／`400 DUCKDB_READONLY_REQUIRED`；运行时守卫补齐 DuckDB 本地文件/外联读取函数（`read_csv*`/`read_parquet`/`read_json*`/`read_ndjson`/`read_text`/`read_blob`/`glob`/`*_scan`、表优先 `FROM '<path>'`、`PIVOT`/`UNPIVOT`/`SUMMARIZE`）与 ClickHouse 危险表函数（`file()`/`url()`/`remote*()`/`s3()`/`hdfs()`/`mysql()`/`postgresql()`/`jdbc()`/`odbc()`/`executable()`）及 `INTO OUTFILE` 拦截；② **D4 锁定元数据执行通道与列类型解包**：明确双引擎库内发现与读表结构统一复用 `runSql`（`ktx sql -c <connId> --json`）零新增 WebUI 原生依赖，补充 ClickHouse `Nullable(...)`／`LowCardinality(...)` 递归解包与分析型基础类型映射，并写明 DuckDB 物理表名分支 A（`main.<table>`）与分支 B（裸表名）各自的 5 文件联动清单；③ **补齐遗漏必改点**：纳入 `webui/server/proxy/row-policy-capability.ts` 白名单、`webui/server/index.ts` 连接路由与 `semantic-query-bind.ts` 兼容检查，修正伪代码 `username`/`password: file:...` 字段名，前端将 `isFileBased` 与 `enforcedReadOnly` 拆成正交能力标志；④ **D2/D5 边界与 Q1–Q6 收口**：明确 `LUCY_DUCKDB_ALLOWED_DIRS` 独立生效、补齐 `LUCY_AUDIT_DB`/空字节/URI/悬空符号链接禁令、落字面冻结建表 DDL，并完成交互评审 Q1–Q6 真实评估结论。阶段严格保持 `S1`。 |
| v0.2-draft | 2026-12-06 按 0.40 核心方向 v0.3 连接闸／波次 4 升档修订：目标版本由 `0.35.0` 升标 `0.40.0`（`lucy-v0.40`），纳入 0.40 核心分母并承接 `REQ-0190`（W4-2）；出口目标升档为双引擎实机 **`verified`**；对标 `REQ-0191`（SQLite）补齐 D1–D6 关键设计裁决、SC-01–SC-12、元素清单 E1–E8、交互合同与测试台套件 `UAT-SUITE-ANALYTICAL-CONNECTORS`。 |
| v0.1-draft | 2026-11-26 初稿落盘及交互合同补齐。完成 KTX `0.16.0` 内置连接器与 Lucy `DATABASE_TYPES` 差距盘点。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方可在 WebUI（`/connections` 与接入向导）或无头 `ktx.yaml` 中安全创建并编辑 `clickhouse`（HTTP/HTTPS 端口，默认 `8123`）与 `duckdb`（本地只读文件路径，受控路径白名单＋强制 `readonly: true`）两类分析型数据连接，完成连通测试、库内 Schema／表清单发现、持续感知、自动读取表结构生成合规 Schema Manifest、维护启用表范围，并让授权 Agent 在 ACL、Row Policy（含服务端 `row-policy-capability` `proven` 判定）与引擎级只读语句守卫保护下通过 MCP `lucy_query` 稳定查询数据；同时在隔离 Docker 环境中基于冻结样本真值产出可复跑实机证据，使 ClickHouse 与 DuckDB 在 `database-support-matrix.md` 正式晋级 `verified`。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker 冻结样本夹具自动化冒烟（`npm run smoke:p0:clickhouse-demo` 与 `npm run smoke:p0:duckdb-demo`）、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 问数／越权／只读绕过拦截验收（`UAT-SUITE-ANALYTICAL-CONNECTORS`）。
- 不在本条出口：BigQuery、Snowflake、MongoDB、Oracle、Amazon Athena 连接器开放；ClickHouse 分布式集群高可用路由、免密匿名连接与写操作；DuckDB 远端对象存储（S3/GCS/HTTPFS）动态凭据注入、本地文件扫描函数或扩展加载；修改 `@kaelio/ktx` 上游源码；改变既有 MySQL／PostgreSQL／SQLite／`lucy-ops` 契约；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：无法通过 Lucy 查询 ClickHouse 行为分析库或 DuckDB 本地分析库；**报告面**：未触碰 | **问数面**：经治理方一键接入并授权后，可通过同一 MCP 入口稳定查询 ClickHouse 与 DuckDB 数据，并受相同 ACL、Row Policy 与只读守卫保护；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-08`、`SC-09`、`SC-10` | — |
| P2 治理方 | **语义口径面**：WebUI `DATABASE_TYPES` 无 ClickHouse／DuckDB 入口，无法做连通探测、库内发现或自动读取表结构；**权限授权面**：按既有 Role/ACL 模型配置 | **语义口径面**：可在 `/connections` 直接新建／编辑 ClickHouse 与 DuckDB 连接、查看库内表清单、开启持续感知、点击「从数据库读取表结构」自动生成 Schema Manifest；**权限授权面**：强制只读且受 DuckDB 路径沙箱保护，无缝复用既有启用表范围与 Role/ACL/Row Policy 规则 | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-07`、`SC-11` | — |
| P3 运维方 | **交付运维面**：无 ClickHouse／DuckDB 隔离夹具、冒烟脚本与已知协议限制说明；**运行观察面**：复用既有审计 | **交付运维面**：具备标准化隔离 Docker Compose 夹具、可复跑 `smoke:p0:clickhouse-demo`／`smoke:p0:duckdb-demo` 实机证据，以及清晰的 `database-support-matrix.md` `verified` 登记；**运行观察面**：配置变更、发现与只读拦截审计完整留痕 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-02`、`SC-10`、`SC-12` | — |
| P4 管理层 | 仅 MySQL／PG／SQLite 有实机支撑，分析型连接器未开放 | ClickHouse 与 DuckDB 达成真实可复跑 `verified` 认证，对外口径与实机证据严格一致 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。原有 `DATABASE_TYPES` 及 MySQL／PostgreSQL／Doris／StarRocks／SQLite／`lucy-ops` 主路径行为零退化。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。DuckDB 路径沙箱与双引擎只读守卫拒绝时均返回稳定精确错误码与修复指引，治理方仍保留手动上传 Schema Manifest 作为逃生入口。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-09` 验 DuckDB 路径穿越、真实符号链接与悬空符号链接、URI/空字节、`LUCY_AUDIT_DB`、非法扩展名、显式 `readonly: false`、越权、纯 `SELECT` 危险表函数与写绕过拦截；`SC-01`/`SC-05`/`SC-08` 验合法创建、读结构、启用与冻结真值 MCP 问数成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker Compose 内置轻量 ClickHouse 容器（显式配置只读/测试凭据）与确定性只读 DuckDB 样本文件，可全真脱网执行，零外部凭据依赖。 |

## 1. 关键设计裁决（D1–D6）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 类型注册、配置模型、连接编辑与能力白名单** | ① **前端类型注册与正交能力标志**：在 `webui/src/lib/connectionId.ts`（`DATABASE_TYPES`）注册 `clickhouse`（默认端口 `8123`，`driver: "clickhouse"`，`engine: "clickhouse"`，`wireProtocol: "clickhouse"`，`enforcedReadOnly: true`）与 `duckdb`（`driver: "duckdb"`，`engine: "duckdb"`，`wireProtocol: "duckdb"`，`isFileBased: true`，`enforcedReadOnly: true`）。前端 `CreateConnectionDrawer.tsx`、`Step1ConnectDb.tsx`、`EditConnectionDialog.tsx`、`ConnectionOverview.tsx` 将既有 `driver === "sqlite"` 硬编码拆为 `isFileBased`（`sqlite`/`duckdb`）与 `enforcedReadOnly`（`sqlite`/`duckdb`/`clickhouse`）两个正交维度，确保 DuckDB 编辑入口不被 `!conn.host` 误禁用、ClickHouse 保持网络表单但锁定只读；② **服务端模型与路由对齐**：在 `webui/server/model.ts`（`ConnectionInfo.wireProtocol`、`LiveSchemasResponse.wireProtocol`）、`webui/server/live-tables.ts`（`LiveTableWireProtocol`）与 `webui/server/project.ts` 扩展 `wireProtocol` 联合类型纳入 `"clickhouse"` 与 `"duckdb"`；同步更新 `project.ts` 与 `webui/server/index.ts` 两处 `VALID_CREATE_DRIVERS` 及 `POST /api/connections`、`POST /api/connections/probe`（`skipsHost` 含 `duckdb`）。ClickHouse 首期沿用标准网络端点＋显式密码鉴权（`ktx.yaml` 写入 `host`、`port`、`database`、`username`、`password: file:<projectRoot>/.ktx/secrets/<connId>-password`、`readonly: true`；若 Task 1 实测确认 KTX `0.16.0` ClickHouse 需要 `protocol`/`tls` 或其他键名，或 DuckDB 读取 `path` vs `database`，按 Task 1 实测精确锁定映射，不猜测不改 KTX 源码）；③ **连接编辑（`POST /api/connections/:connId/endpoint`）**：ClickHouse 复用 `updateConnectionEndpoint` 网络端点编辑链路（含 `assertEndpointEditGate`），但 `index.ts` 须向 `updateConnectionEndpoint` 透传 `body.readonly`，`UpdateConnectionEndpointInput` 增加可选 `readonly?: boolean`，`connectionEndpointMutatorFactory` 对 `clickhouse` 若显式传入 `readonly: false` 硬拒返回 **`400 CLICKHOUSE_READONLY_REQUIRED`** 且落盘强制写入 `readonly: true`；DuckDB 必须被 `updateConnectionEndpoint` 明确拒收，改走由 `updateSqliteConnectionPath` 泛化的本地文件连接路径编辑链路（`POST /api/connections/:connId/endpoint` 仅接受 `{ path, dryRun }`，不调用 `assertEndpointEditGate`，包含 dryRun diff、临时绝对路径探测、失败自动回滚、配置审计、`defaultPresenceCheck(..., "duckdb")` 与 `executionRuntimePending: true`）；④ **Row Policy 能力白名单**：在 `webui/server/proxy/row-policy-capability.ts` 的 `CATALOG_CAPABLE_DRIVERS` 显式加入 `"clickhouse"` 与 `"duckdb"`，确保服务端能力解析为 `proven`。 | 非法连接参数或探测失败不得污染 `ktx.yaml` 与 `.ktx/secrets/`；编辑失败必须完整回滚；`lucy-ops` 既有保护合同零改动。 |
| **D2 DuckDB 路径沙箱与相对路径探测** | 泛化 `webui/server/sqlite-path-guard.ts`（共享本地文件 DB 沙箱内核，按驱动参数化扩展名、环境变量与错误码）：① 相对路径统一相对**真实 `projectRoot`**（而非 `probeConnection` 临时目录）解析并经 `realpath` 校验，**必须**位于受控白名单目录内：仅读取 `LUCY_DUCKDB_ALLOWED_DIRS`（不隐式继承 `LUCY_SQLITE_ALLOWED_DIRS`），未配置时默认 `<projectRoot>/db` 与 `<projectRoot>/data`；② 在实路径空间显式拒绝 `.ktx/`、`.ktx-ui/`、`webui/`、`/etc`、`/proc` 与 `LUCY_AUDIT_DB`（默认 `<projectRoot>/.ktx-ui/audit.sqlite`）；拒绝空路径、空字节 `\0`、URI 协议（`file:`/`http:`/`https:`/`s3:` 等）、`..` 穿越、真实符号链接逃逸与悬空符号链接（dangling symlink）；③ 扩展名仅允许 `.duckdb`、`.db`（大小写不敏感；若 `.db` 实际为非 DuckDB 文件，由探测阶段报错返回，不做静默兜底）；④ 真实 `ktx.yaml` 保留合法相对路径，仅 `probeConnection` 临时探测 yaml 写入过沙箱的规范绝对路径；已保存连接复测不改写相对路径。 | 违规路径（含真实/悬空符号链接、URI、空字节、`LUCY_AUDIT_DB`）一律返回 HTTP `400 DUCKDB_PATH_FORBIDDEN`，零文件与 `ktx.yaml` 副作用。 |
| **D3 强制只读唯一裁决与运行时防穿透语句守卫** | ① **配置层强制只读（唯一精确错误码）**：服务端 `createConnection`、`probeConnection`、连接编辑（`POST /api/connections/:connId/endpoint`）对 `driver === "clickhouse"` 与 `driver === "duckdb"` 强制落盘 `readonly: true`；若请求显式传入 `readonly: false`，硬拒返回 HTTP **`400 CLICKHOUSE_READONLY_REQUIRED`**（ClickHouse）或 HTTP **`400 DUCKDB_READONLY_REQUIRED`**（DuckDB），不写 `ktx.yaml`；前端新建抽屉、接入向导与编辑弹窗对两引擎统一展示固定态「预期只读」，不提供取消只读勾选；② **运行时防穿透只读语句守卫**：在 `webui/server/proxy/acl.ts`（覆盖 `lucy_query`、`lucy_explain_query` 等进入 `guardRawSql` 的 raw SQL 拦截边界；`sql_execution` 已由 `ABSOLUTE_DENY_TOOLS` 全局硬拒，不作为本守卫职责；`acl.ts` 提取 `connectionId` 时须同步检查 `"database"` 键，与 `extractConnectionRefs` 对齐）对双引擎执行**引擎感知的词法剥离**与顶层分号 `;` 切句（拒多语句）：词法器须处理 ClickHouse `\'` 反斜杠转义与 `$tag$...$tag$` 美元引号、DuckDB `E'...'` 转义字面量、`$$...$$` 与嵌套块注释 `/* outer /* inner */ still */`；解包引号标识符以防 `"read_text"(...)` 绕过；字符串字面量替换为占位符 `__STR__`（不得替换为空格，以免隐藏 DuckDB Replacement Scan），仅放行单条 `SELECT`／合法 `WITH ... SELECT`（兼容 ClickHouse 标量 CTE `WITH expr AS alias SELECT ...`）／只读 `EXPLAIN [PLAN/SYNTAX/AST/PIPELINE/ESTIMATE] SELECT`：<ul><li>**DuckDB**（拒绝码 `DUCKDB_READONLY_VIOLATION`）：拦截首关键字写/管理语句（`INSERT`/`UPDATE`/`DELETE`/`CREATE`/`ALTER`/`DROP`/`ATTACH`/`DETACH`/`COPY`/`EXPORT`/`IMPORT`/`INSTALL`/`LOAD`/`PRAGMA`/`SET`/`CALL`/`PIVOT`/`UNPIVOT`/`SUMMARIZE`/`VACUUM`/`CHECKPOINT`），拦截省略 `SELECT` 的表优先 `FROM` 与任意 `SELECT ... FROM __STR__`／`JOIN __STR__`（闭合 DuckDB Replacement Scan 如 `SELECT * FROM '/etc/passwd'`），并显式拦截任意位置的本地文件/外联/元信息表函数（`read_csv`/`read_csv_auto`/`read_parquet`/`read_json`/`read_json_auto`/`read_ndjson`/`read_text`/`read_blob`/`read_xlsx`/`sniff_csv`/`st_read`/`glob`/`csv_scan`/`json_scan`/`ndjson_scan`/`parquet_scan`/`parquet_metadata`/`parquet_schema`/`parquet_file_metadata`/`sqlite_scan`/`sqlite_attach`/`postgres_scan`/`postgres_attach`/`mysql_scan`/`mysql_attach`/`iceberg_scan`/`delta_scan`/`httpfs`/`duckdb_secrets`/`getenv`/`query_table`）；</li><li>**ClickHouse**（拒绝码 `CLICKHOUSE_READONLY_VIOLATION`）：拦截首关键字写/管理语句（`INSERT`/`ALTER`/`DROP`/`CREATE`/`TRUNCATE`/`RENAME`/`OPTIMIZE`/`SYSTEM`/`KILL`/`GRANT`/`REVOKE`/`SET`/`EXCHANGE`/`BACKUP`/`RESTORE`/`ATTACH`/`DETACH`/`MOVE`/`FETCH`/`WATCH`），并显式拦截任意位置的 `INTO OUTFILE` 写文件子句、`SETTINGS` 覆盖子句及危险表函数（`file(`/`fileCluster(`/`url(`/`urlCluster(`/`remote(`/`remoteSecure(`/`cluster(`/`clusterAllReplicas(`/`s3(`/`s3Cluster(`/`hdfs(`/`hdfsCluster(`/`azureBlobStorage(`/`gcs(`/`oss(`/`cosn(`/`deltaLake(`/`iceberg(`/`hudi(`/`mysql(`/`postgresql(`/`mongodb(`/`redis(`/`sqlite(`/`jdbc(`/`odbc(`/`executable(`/`executablePool(`/`dictionary(`/`input(`）；</li></ul>③ **KTX 兼容与锁共存验证**：在不改 `@kaelio/ktx` 源码前提下，Task 1 在隔离容器实测 `dist/connectors/clickhouse` 与 `dist/connectors/duckdb` 原生依赖（`amd64`/`arm64`）、`READ_ONLY` 打开标志、常驻 KTX MCP 进程与并发 `ktx sql` 元数据子进程同时读取同一 `.duckdb` 文件的跨进程锁共存性，以及 30s/120s 超时边界；若存在类似 StarRocks 的方言兼容问题，统一在 Lucy 构建期兼容层解决并记录至支持矩阵 §4。 | 任一写语句、词法转义绕过、Replacement Scan、文件探测/SSRF 表函数、`INTO OUTFILE`/`SETTINGS` 或多语句必须零上游执行、审计记 `access_log.outcome = denied`，且 DuckDB 样本文件 SHA-256 不变。 |
| **D4 库内发现（`live-catalog`／`live-tables`）、执行通道锁定、列类型解包与 DuckDB 表名双分支冻结** | ① **唯一执行通道（零新 WebUI 驱动依赖）**：鉴于 `webui/package.json` 不含 ClickHouse／DuckDB 原生客户端，双引擎的 `live-catalog.ts`、`live-tables.ts`、`schema-structure.ts` **统一复用现行 `runSql`（`ktx sql -c <connId> --json`）**，直接复用容器内 `@kaelio/ktx@0.16.0` 已内置驱动，不向 `webui/package.json` 引入新原生二进制依赖，且 DuckDB 天然以子进程短生命周期打开并退出释锁。同时为 `clickhouse` 与 `duckdb` 在 `live-catalog.ts`、`live-tables.ts`、`schema-structure.ts`、`admin/live-discovery.ts`（含 `readLiveTablesWarm` 放行 `clickhouse`/`duckdb`）、`liveCatalogEligibility.ts`、`setupAssistant.ts` 新增窄分支，绝不路由进 MySQL／PG SQL 模板，也不改变 Spec 190 对 mysql／postgres 家族既有契约；② **系统库、视图、可空/主键投影与 SQLi 防护**：`schema-structure.ts` 的 `sqlStringLiteral` 须对 ClickHouse 同步转义反斜杠 `\` → `\\`（再转义 `'` → `''`），杜绝表名含反斜杠时的 `per-table` SQL 注入；ClickHouse 查 `system.databases`（排除 `system`、`INFORMATION_SCHEMA`、`information_schema`）、`system.tables`（`is_temporary = 0`，表与视图列入清单但**视图默认不自动启用**）、`system.columns`（因无 `is_nullable` 列，须显式投影 `if(startsWith(type, 'Nullable(') OR startsWith(type, 'LowCardinality(Nullable('), 'YES', 'NO') AS is_nullable` 与 `if(is_in_primary_key = 1, 'PRI', '') AS column_key` 对齐 `parseColumns`）；DuckDB 查 `information_schema.schemata`（排除 `pg_catalog`、`information_schema`、`temp`）、`information_schema.tables`（表与视图列入清单但**视图默认不自动启用**）、`information_schema.columns`；③ **列类型映射与包装类型迭代解包**：在 `schema-structure.ts` 的 `mapColumnType` 中先按迭代循环剥离外层 `LowCardinality(...)` 与 `Nullable(...)` 包装，再剥离内层类型参数（如 `Decimal64(2)`、`DateTime64(3, 'UTC')`），避免被旧正则剥成 `nullable`/`lowcardinality` 而误降级为 `string`，并扩充 ClickHouse（`int8`–`int256`/`uint8`–`uint256`/`float32`/`float64`/`decimal32`–`decimal256`/`date32`/`datetime64`）与 DuckDB（`hugeint`/`uhugeint`/`utinyint`/`usmallint`/`uinteger`/`ubigint`/`timestamp_s`/`timestamp_ms`/`timestamp_ns`/`timestamptz`）基础类型词表；④ **物理表名契约与防死锁分支**：ClickHouse 固定两段物理表名 `database.table`。DuckDB 由 Task 1 容器实测 KTX `0.16.0` `ingest`/`query` 行为后从以下二选一唯一冻结，**严禁混合写入**：<ul><li>**分支 A（两段名 `main.<table>`）**：Manifest `table:` 与 `enabled_tables` 均写 `schema.table`（如 `main.orders`），复用既有 `ENABLED_TABLE_NAME_RE` 与 `acl.ts` `isInEnabledTableRange`；</li><li>**分支 B（裸表名 `<table>`，同 SQLite 方案 A）**：Manifest `table:` 与 `enabled_tables` 均只写裸表名（如 `orders`），并强制同步放行 5 处现行 `sqlite` 特判——`schema-structure.ts`（`buildMinimalSchemaManifest`）、`enabled-tables.ts`（`validateEnabledTables` 与 `removeSchemaFromConnectionNode`）、`admin/live-discovery.ts`（`table-diff` 对账）、`project.ts`（`defaultPresenceCheck`，且泛化后的本地文件路径编辑须显式传入第 4 参 `driver: "duckdb"`），同步核验 `semantic-query-bind.ts` L1/L2 校验无误报，保证与 `acl.ts` `isInEnabledTableRange` 严格等值零死锁。</li></ul> | 空库／无用户表时明确返回 0 表提示而非报错；严禁 Manifest `table:` 与 `enabled_tables` 出现「一个带 `main.`、一个裸名」的不一致状态。 |
| **D5 冻结样本真值（含建表 DDL）与隔离 Docker 实机证据** | 按 `database-support-matrix.md` §2／§6，新增隔离 Docker Compose 夹具（`deploy/compose/docker-compose.analytical-demo.yml`，ClickHouse 容器配置显式非空密码供连通探测）与两条可复跑冒烟命令 `npm run smoke:p0:clickhouse-demo`、`npm run smoke:p0:duckdb-demo`：**两引擎采用同构冻结样本真值**（启动前一次性确定性生成，运行期严禁自插自查；DuckDB 样本 `data/duckdb-demo-fixture.duckdb` 记初始 SHA-256）：<br>• **ClickHouse 冻结 DDL（库 `analytics_demo`）**：`orders(order_id Int64, region LowCardinality(String), amount Decimal64(2), note Nullable(String), created_at DateTime) ENGINE = MergeTree ORDER BY order_id`；`people(person_id Int64, region LowCardinality(String), owner_name String) ENGINE = MergeTree ORDER BY person_id`。<br>• **DuckDB 冻结 DDL（Schema `main`）**：`orders(order_id BIGINT, region VARCHAR, amount DECIMAL(18,2), note VARCHAR, created_at TIMESTAMP)`；`people(person_id BIGINT, region VARCHAR, owner_name VARCHAR)`。<br>• **冻结数据真值（非均匀小数＋显式 `NULL` 与时间戳）**：① `orders` 共 6 行——`East` 3 行（`amount = 100.50, 150.25, 49.25`，小计 `300.00`；其中至少 1 行 `note = NULL`、其余为非空字符串；`created_at` 冻结为 `2026-01-01 00:00:00` 等确定性时间戳）、`West` 2 行（`amount = 120.75, 79.25`，小计 `200.00`）、`North` 1 行（`amount = 100.00`，小计 `100.00`）；全量严格期望 `row_count = 6`、`total_amount = 600.00`；`region = 'East'` 时严格期望 `row_count = 3`、`total_amount = 300.00`；② `people` 共 3 行（`East`/`West`/`North` 各 1 行）。全链路覆盖新建 → 连通测试 → 库内发现 → 自动读取表结构（含包装/分析型列类型、可空性与主键零误降级）→ 启用表 → ACL／Row Policy（`region = 'East'`）→ 冻结真值 MCP 问数 → 越权与纯 `SELECT` 危险函数/词法绕过/Replacement Scan 拦截。 | 禁止脚本边插数据边自比对；禁止用单测或 mock 替代隔离 Docker 实机证据。 |
| **D6 支持矩阵、对外手册口径收口与防循环依赖** | 冒烟双绿且 `UAT-SUITE-ANALYTICAL-CONNECTORS` 的 `ANA-R0`–`ANA-07`（含真实前台 Chrome 1920×1080 与分列计时）跑次报告落盘后，按 `docs/governance/database-support-matrix.md` §5/§6 将 ClickHouse 与 DuckDB 从 §3.1 移入 §3 正式矩阵并正式**晋级 `verified`**（登记可复跑命令、evidence 路径与日期，并确认与 §5 冲突表无冲突），同步更新 `docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针，状态单一真源维持指向支持矩阵），随后执行 `ANA-08` 核验矩阵指针再整体宣告套件 PASS。注：`database-support-matrix.md` §6 Step 4 的 `release bundle` `databases.verified` 核对随发版出包（release bundle 制作）同步执行，按本条闭口层级不在本机 Docker 功能合同出口内。 | 未有实机 evidence 落盘前不得将矩阵改为 `verified`；不得在 `version-matrix.md` 造第二状态真源。 |

## 2. 核心流程（伪代码）

```text
// 1. 新建、探测与编辑（webui/server/index.ts + webui/server/project.ts）
function createProbeOrEditAnalyticalConnection(input):
  if input.driver == "clickhouse" and input.readonly === false:
    throw ReadonlyRequiredError(400, "CLICKHOUSE_READONLY_REQUIRED")
  if input.driver == "duckdb" and input.readonly === false:
    throw ReadonlyRequiredError(400, "DUCKDB_READONLY_REQUIRED")
  if input.driver == "duckdb":
    { persistedPath, probeAbsolutePath } = resolveSafeLocalDbPath(projectRoot, input.database, {
      allowedExts: [".duckdb", ".db"],
      allowedDirsEnv: "LUCY_DUCKDB_ALLOWED_DIRS",   // 独立生效，不回退 LUCY_SQLITE_ALLOWED_DIRS
      forbiddenPaths: [".ktx", ".ktx-ui", "webui", "/etc", "/proc", LUCY_AUDIT_DB],
      rejectDanglingSymlink: true,
      errorCode: "DUCKDB_PATH_FORBIDDEN"
    })
    // POST /api/connections/:connId/endpoint 编辑走本地文件路径链路（不走 assertEndpointEditGate）
    // probeConnection 临时 yaml 用 probeAbsolutePath；真实 ktx.yaml 用 persistedPath + readonly: true
    // ktx.yaml 键名（path vs database）按 Task 1 容器实测锁定
  else if input.driver == "clickhouse":
    assertValidHostPortAndPassword(input.host, input.port ?? 8123, input.username, input.password)
    // POST /api/connections/:connId/endpoint 透传 body.readonly，拒收 false 且落盘强制 readonly: true
    // 写入 ktx.yaml: driver: clickhouse, host, port, database, username,
    //   password: file:<projectRoot>/.ktx/secrets/<connId>-password, readonly: true
    //   （若有 protocol/tls 键按 Task 1 容器实测锁定）
  writeKtxYamlAtomic(...)
  triggerExecutionRuntimeReload()

// 2. 库内发现与自动读取表结构（统一复用 runSql / ktx sql，零新 WebUI 驱动依赖）
function readAnalyticalStructure(conn, schema, requestedTables):
  if conn.driver == "clickhouse":
    // sqlStringLiteral 须先转义 \ -> \\ 再转义 ' -> '' 防 SQLi
    // system.columns 显式投影 is_nullable ('YES'/'NO') 与 column_key ('PRI'/'')
    rows = runSql(projectRoot, conn.id, CLICKHOUSE_COLUMNS_SQL(schema, requestedTables))
    // mapColumnType 先迭代解包外层 LowCardinality(...) / Nullable(...) 再剥离类型参数
    return buildMinimalSchemaManifest(schema, rows, { tableRefStyle: "schema.table" })
  if conn.driver == "duckdb":
    rows = runSql(projectRoot, conn.id, DUCKDB_COLUMNS_SQL(schema, requestedTables))
    // 子进程 ktx sql 读毕即退出释放文件锁；tableRefStyle 取 Task 1 锁定值（分支 A 或分支 B）
    return buildMinimalSchemaManifest(schema, rows, { tableRefStyle: lockedDuckdbTableRefStyle })

// 3. 运行时防穿透只读语句守卫（webui/server/proxy/acl.ts + analytical-readonly-guard.ts）
function assertAnalyticalReadOnlySql(driver, rawSql):
  // 词法剥离：支持 ClickHouse \' 与 $tag$...$tag$，DuckDB E'...'、$$...$$ 与嵌套 /* ... /* ... */ ... */
  // 字面量替换为占位符 __STR__（不替换为空格）；解包引号标识符防 "read_text"(...) 绕过
  stripped = stripDialectCommentsAndLiteralsToPlaceholder(driver, rawSql, "__STR__")
  stmts = splitTopLevelSemicolons(stripped).filter(nonEmpty)
  if stmts.length != 1: throw ReadonlyViolationError(driver)
  stmt = stmts[0]
  if driver == "duckdb":
    if not isSingleSelectOrCteSelectOrExplainSelect(driver, stmt): throw ReadonlyViolationError("DUCKDB_READONLY_VIOLATION")
    if containsDuckdbReplacementScanOrForbiddenStmtOrFn(stmt): throw ReadonlyViolationError("DUCKDB_READONLY_VIOLATION")
  if driver == "clickhouse":
    if not isSingleSelectOrCteSelectOrExplainSelect(driver, stmt): throw ReadonlyViolationError("CLICKHOUSE_READONLY_VIOLATION")
    if containsClickhouseForbiddenStmtOrOutfileOrSettingsOrFn(stmt): throw ReadonlyViolationError("CLICKHOUSE_READONLY_VIOLATION")
```

## 3. 合同与验收（SC）

| ID | 必做验收 |
|---|---|
| SC-01 | `DATABASE_TYPES`、`webui/server/project.ts` 与 `webui/server/index.ts` 正确支持 `clickhouse`（默认端口 `8123`）与 `duckdb`（文件路径）；服务端强制写入 `readonly: true`，显式传 `readonly: false` 分别返回 **`400 CLICKHOUSE_READONLY_REQUIRED`** 与 **`400 DUCKDB_READONLY_REQUIRED`**（零 `ktx.yaml` 落盘）；DuckDB 真实 `ktx.yaml` 保留合法相对路径且临时探测使用过沙箱绝对路径 |
| SC-02 | DuckDB 路径沙箱（仅读 `LUCY_DUCKDB_ALLOWED_DIRS`，默认 `db`/`data`）拒绝 `..` 路径穿越、真实符号链接逃逸（如 `ln -s /etc/hosts data/escape.duckdb`）、悬空符号链接、空字节 `\0`、URI 协议（`file:`/`s3:`/`http:`）、非法扩展名（如 `.yaml`/`.sh`）、敏感目录（`.ktx/`、`.ktx-ui/`、`webui/`、`/etc`、`/proc`、`LUCY_AUDIT_DB`）及白名单外路径，返回 `400 DUCKDB_PATH_FORBIDDEN`，零文件与 `ktx.yaml` 副作用 |
| SC-03 | 支持在 `/connections` 经 `POST /api/connections/:connId/endpoint` 编辑 ClickHouse 网络端点（经 `updateConnectionEndpoint`，透传 `body.readonly`，显式 `readonly: false` 返回 `400 CLICKHOUSE_READONLY_REQUIRED` 且强制落盘 `readonly: true`）与 DuckDB 文件路径（`updateConnectionEndpoint` 拒收 DuckDB，改走本地文件路径编辑仅接受 `{ path, dryRun }`、不走 `assertEndpointEditGate`、调 `defaultPresenceCheck(..., "duckdb")`），包含 dryRun diff、连通测试、失败自动回滚、配置审计与 `executionRuntimePending` 回执 |
| SC-04 | `model.ts` 与 `live-tables.ts` 扩展 `wireProtocol` 联合类型纳入 `clickhouse`/`duckdb`，`live-schemas`、`live-tables`、持续感知（`discovery` 含 `readLiveTablesWarm`）、`table-diff` 与 `table-structure-diff` 通过 `runSql`（`ktx sql`）窄分支对 ClickHouse 与 DuckDB 均可用，准确返回用户 Schema 与表／视图清单（排除系统库与 ClickHouse 临时表；视图列入清单但不默认启用；不触发 MySQL／PG SQL 模板） |
| SC-05 | `schema-structure`（`list-names`、`per-table`、`schema-wide`）与前端「从数据库读取表结构」对 ClickHouse 与 DuckDB 开放，通过 `runSql` 读取列结构（`per-table` 字面量转义补齐反斜杠防 SQLi；ClickHouse `system.columns` 正确投影 `is_nullable`/`column_key`），`mapColumnType` 迭代解包 ClickHouse `Nullable(...)`／`LowCardinality(...)` 并映射分析型数值/时间列（`orders.amount`/`created_at`/`note` 及主键 `order_id` 零误降级），生成与 Task 1 锁定契约一致的 Schema Manifest |
| SC-06 | 在启用表范围（`/connections/enabled-tables`）可正常勾选／保存 ClickHouse 与 DuckDB 表，与 `acl.ts` `isInEnabledTableRange` 严格对齐无死锁（若 DuckDB 走分支 B 裸表名则 5 处联动文件含 `project.ts` `defaultPresenceCheck` 同步生效），`semantic-query-bind.ts` L1/L2 校验无误报，连接概览页三计数与热重载确认一致 |
| SC-07 | 隔离 Docker 环境中验证 `@kaelio/ktx@0.16.0` 加载 `clickhouse` 与 `duckdb` 驱动零原生依赖报错、常驻 KTX MCP 进程与并发 `ktx sql` 元数据读在同一 `.duckdb` 文件上跨进程锁共存、超时受控、字段映射与 Task 1 核验一致；若存在方言兼容补丁须在 Lucy 构建层闭环且不改 KTX 源码 |
| SC-08 | 隔离 Docker 环境中，对基于 D5 冻结真值样本（`orders` 6 行非均匀小数总金额 `600.00`、含 `note = NULL` 与确定性 `created_at`、`people` 3 行）新建并启用的 ClickHouse 与 DuckDB 连接，授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，双引擎返回均严格等于 `row_count = 6`、`total_amount = 600.00`、`note` 可空保真与明细 6 行／3 行 |
| SC-09 | `row-policy-capability.ts` 将 ClickHouse 与 DuckDB 判定为 `proven`；对双引擎均配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；② 受限 Agent 查 `orders` 严格返回 `row_count = 3`、`total_amount = 300.00`；③ DuckDB 拦截 `INSERT`/`DROP`/`ATTACH`/`COPY`/`INSTALL`/`LOAD`/多语句、Replacement Scan（`SELECT * FROM '/etc/passwd'`、`FROM '/etc/passwd'`）、嵌套注释/美元引号绕过与危险表函数（`read_text`/`read_csv`/`glob`/`sniff_csv`/`duckdb_secrets`/`getenv` 等），返回 `DUCKDB_READONLY_VIOLATION` 且样本文件 SHA-256 不变；④ ClickHouse 拦截 `INSERT`/`ALTER`/`DROP`/`SYSTEM`/`KILL`/多语句、`\'` 反斜杠转义与 `$tag$` 绕过、`INTO OUTFILE`/`SETTINGS` 及危险表函数（`url()`/`file()`/`cluster()`/`gcs()`/`dictionary()` 等），返回 `CLICKHOUSE_READONLY_VIOLATION`；合法 ClickHouse 标量 CTE（`WITH ... AS ... SELECT`）与只读 `EXPLAIN SELECT` 不被误杀 |
| SC-10 | 新增可复跑冒烟脚本 `npm run smoke:p0:clickhouse-demo` 与 `npm run smoke:p0:duckdb-demo`（均基于 D5 冻结只读样本夹具，严禁自插自查），完整覆盖全链路并全绿退出 0 |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 ClickHouse 与 DuckDB 新建、编辑、库内表清单查看、自动读取表结构与启用表闭环；前端采用正交 `isFileBased`/`enforcedReadOnly` 能力标志；所有技术标识（`ClickHouse`、`DuckDB`、`clickhouse`、`duckdb`、错误码、路径、表名）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` |
| SC-12 | 冒烟双绿且 `UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（ClickHouse 与 DuckDB 移入 §3 正式矩阵并晋级 `verified`，与 §5 冲突表核对无冲突；§6 Step 4 `release bundle` 同步归出包阶段）、`docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针） |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页创建或编辑 ClickHouse／DuckDB 连接、查看库内表清单并一键读取表结构生成 Schema Manifest，使其进入可启用、可授权、可问数状态。
- 状态：首访：连接概览页展示 ClickHouse／DuckDB 连接卡片（含类型徽标、端点或路径、固定「预期只读」与 Schema 行）；空：不适用：沿用既有连接列表空态；加载：连通测试、拉取库内目录与读取表结构期间沿用按钮禁用与进行中文案；错误：连通失败（超时／认证失败／文件不存在）、显式只读拒绝（`CLICKHOUSE_READONLY_REQUIRED`／`DUCKDB_READONLY_REQUIRED`）或 DuckDB 路径沙箱拒绝（`DUCKDB_PATH_FORBIDDEN`）时在浮层面板内就地展示可读原因与修复指引，不静默吞错也不只用 Toast；0 条：库内无用户表时在库内表清单与读取表结构抽屉中明确提示「库内未发现用户表」；成功：保存后卡片展示「预期只读」、可展开库内表清单并可通过「从数据库读取表结构」写入 Manifest；部分：批量读取表结构时若单表异常按既有 `rejections` 逐表说明原因。
- 主动作：新建连接抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」为各自弹窗内唯一 primary，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：新建表单切换类型自动填充 ClickHouse 默认端口 `8123`（网络端点＋固定只读提示）或切换为 DuckDB 文件路径输入（受控目录／扩展名＋固定只读提示）；连接卡片展示固定「预期只读」、支持状态与库内／已发现／已启用三计数。
- 术语：复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」「预期只读」等已登记术语；`ClickHouse`、`DuckDB`、`clickhouse`、`duckdb` 及错误码、路径、表名均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与 Manifest 状态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜ClickHouse／DuckDB 连接卡片头与键值区｜展示引擎徽标（`ClickHouse`／`DuckDB`，`translate="no"`）、端点或文件路径、固定「预期只读」与连通健康状态
- E2｜/connections｜加载｜连通探测与读取表结构进行态｜连通测试、拉取库内目录与读取表结构期间禁用主动作按钮并展示进行中文案
- E3｜/connections｜错误｜新建／编辑校验与连通失败提示｜DuckDB 路径越界／符号链接逃逸展示 `DUCKDB_PATH_FORBIDDEN` 指引；显式只读拒绝展示精确拒绝码；ClickHouse 连通超时／认证失败分类提示，均在浮层内可见
- E4｜/connections｜0 条｜空库读取表结构提示｜当目标库／Schema 无用户表时明确提示「库内未发现用户表」，不生成损坏 YAML
- E5｜/connections｜成功｜Schema 行「库内表数」、表清单与读取表结构结果｜展示物理表数、可展开库内表清单与持续感知，保存 Manifest 后刷新本地目录并可直达「维护启用表范围」
- E6｜/connections｜部分｜批量读取表结构部分异常提示｜单表异常时按既有 `rejections` 逐表说明原因，其余合法表正常产出
- E7｜/connections｜主动作｜新建／编辑／读取表结构唯一 primary 入口｜新建抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」各自作为唯一 primary
- E8｜/connections｜决定信息｜类型切换与连接卡决定信息｜类型切换自动带出默认端口 `8123` 或文件路径输入与白名单提示；卡片展示固定「预期只读」、三计数与 Manifest 预览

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
- None（复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」「预期只读」等已登记术语；技术标识 `ClickHouse`、`DuckDB`、`clickhouse`、`duckdb`、`DUCKDB_PATH_FORBIDDEN`、`CLICKHOUSE_READONLY_REQUIRED`、`DUCKDB_READONLY_REQUIRED`、`DUCKDB_READONLY_VIOLATION`、`CLICKHOUSE_READONLY_VIOLATION` 及文件路径／表名／列名 DOM 节点须加 `translate="no"` 与 `className="notranslate"`）。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

完全复用 `/connections` 既有连接卡片、`CreateConnectionDrawer`、`EditConnectionDialog`、`PrepareSchemaStructureDrawer` 与 `StatusPill` 原语；不新增一级／二级主导航或页内 Tab；落地前须通过 `npm run lint:design-system` 与 `npm run lint:terminology`。

### Exceptions (If Any)

无。

### Follow-up Needed

本稿已 `S5`（功能合同收口，2026-12-07）：实施已合入主干，`UAT-SUITE-ANALYTICAL-CONNECTORS` 跑次严格 PASS 并回填支持矩阵（ClickHouse／DuckDB 晋级 `verified`），收口记录见 [`docs/reviews/2026-12-07-req0115-s5-closure-record.md`](../reviews/2026-12-07-req0115-s5-closure-record.md)；仅限本条，≠ `REQ-0190` 闭口；≠ 0.40 核心完成；≠ 可上线。
