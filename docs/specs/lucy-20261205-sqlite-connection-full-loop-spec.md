# SQLite 通用数据连接全链路闭环与 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | SQLite 通用数据连接全链路闭环与 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v0.3** |
| 日期 / 目标版本 | 2026-12-05／产品线 `0.40.0`（`lucy-v0.40`） |
| 功能编号 / 优先级 | **REQ-0191**／**P0（0.40 核心·波次 4·连接闸）**，承接总册 `REQ-0190`（W4-1） |
| 阶段 | S4 |
| 状态 | S4｜实现已落地（Task 1–5 合入工作树，单测全绿）；冻结样本 `sha256:3a0a7101dd66c06e7b386d0484c84930f7de8ee654d5ba17c05264ab7069cc27`。开发授权＝委托人 2026-12-05 明示授权。测试台 **FAIL**（[2026-12-06-cursor-sqlite-r1](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r1/report.md)：前台／MCP R0–07 有证；`smoke:p0:sqlite-demo` exit 1＝冒烟 string dimensions）。≠ 功能合同收口；≠ UAT PASS；≠ 可上线；**不升 S5** |
| 需求来源 | 委托人 2026-12-05 明确将 SQLite 升格为 0.40 核心明确支持连接并要求达到完整通用 `verified` 状态；结合代码探查关闭 SQLite 当前 6 处能力与安全缺口 |
| 实施主体 | `webui/server/sqlite-path-guard.ts`（新增）、`webui/server/project.ts`、`webui/server/enabled-tables.ts`、`webui/server/live-catalog.ts`、`webui/server/live-tables.ts`、`webui/server/schema-structure.ts`、`webui/server/admin/live-discovery.ts`、`webui/server/proxy/`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/onboarding/Step1ConnectDb.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`webui/src/lib/setupAssistant.ts`、`webui/src/lib/liveCatalogEligibility.ts`、`scripts/smoke/`、`docs/governance/database-support-matrix.md`；不修改 `@kaelio/ktx` 源码；不改 WebUI 主导航 IA |
| 实施计划 | [Plan](../plans/lucy-20261205-sqlite-connection-full-loop-plan.md) |
| 测试台 | [UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP](../qa/uat/suites/sqlite-connection-full-loop/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.2-draft | 2026-12-05 吸收交叉评审 [`2026-12-05-req0191-sqlite-connection-cross-review.md`](../reviews/2026-12-05-req0191-sqlite-connection-cross-review.md) 全部 13 项意见并按委托人批准的方案 A 收口 F-04：① F-01 明确真实 `ktx.yaml` 保留合法相对路径，仅 `probeConnection` 临时探测 yaml 写入已过沙箱的绝对路径；② F-02 服务端与前端统一强制 `readonly: true`（显式 `readonly: false` 返回 `400 SQLITE_READONLY_REQUIRED`），D6 补齐注释／字面量剥离、分号切句、`WITH ... INSERT` 尾句判定、赋值 `PRAGMA` 与 `load_extension` 拦截规则；③ F-03 冻结独立样本库表结构、行数、筛选谓词、写死聚合／明细预期与文件 SHA-256 校验；④ F-04 按方案 A 唯一冻结 SQLite 裸表名契约（Manifest `table:` 与 `enabled_tables` 统一写裸表名，配套 `enabled-tables.ts` 校验与 `removeSchema` 适配，避免与 `acl.ts` `isInEnabledTableRange` 死锁）；⑤ 收窄 D4 对 Spec 190 覆盖范围（F-05）、补齐真实符号链接越界用例（F-06）、登记 `suite-faces.json` 与 `e2e-ledger.md`（F-07）、解除矩阵与 `SQLITE-08` 循环依赖（F-08）、明确 SQLite 编辑请求体 `{ path, dryRun }`（F-09）、统一 `SCHEMA_NOT_FOUND` 与视图语义（F-10）、`version-matrix.md` 防双真源（F-11）、钉死 `lucy-ops` 错误码（F-12）、补填交互评审 Q1–Q6（F-13）。 |
| v0.3 | 2026-12-05 按委托人明示开发授权落地 Task 1–5：新增 `sqlite-path-guard.ts`／`sqlite-metadata.ts`／`proxy/sqlite-readonly-guard.ts`；`createConnection`／`probeConnection`／`updateSqliteConnectionPath` 接入沙箱与强制只读；`live-catalog`／`live-tables` SQLite 直读分支；`schema-structure` 与 `enabled-tables` 方案 A 裸表名契约；WebUI 只读／发现／路径编辑适配；D6 只读守卫接入 ACL 拒绝码 `SQLITE_READONLY_VIOLATION`。新增冻结样本夹具与 `smoke:p0:sqlite-demo`（隔离 Docker 全链路 PASS）。阶段 S1→S4；测试台仍 `NOT RUN`。 |
| v0.1-draft | 2026-12-05 初稿落盘。基于 0.40 核心方向 v0.3 连接闸／波次 4，定义 SQLite 通用数据连接路径沙箱、只读默认、路径编辑、库内发现、自动读取表结构（兼容 KTX 0.16.0 裸表名契约）、ACL／行策略与 Docker 实机 `verified` 验收合同（SC-01–SC-12）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方可在 WebUI（`/connections` 与接入向导）或无头 `ktx.yaml` 中安全创建并编辑通用 SQLite 数据连接（受控路径白名单、强制只读 `readonly: true`），完成连通测试（含合法相对路径探测）、库内 Schema 与表清单发现、持续感知、自动读取表结构生成合规 Schema Manifest（统一采用 KTX `0.16.0` 裸表名契约）、维护启用表范围，并让授权 Agent 在 ACL 与 Row Policy 保护下通过 MCP `lucy_query` 稳定查询 SQLite 数据；同时在隔离 Docker 环境中基于冻结样本真值产出可复跑实机 `verified` 证据。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker 冻结样本夹具自动化冒烟、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 问数／越权／只读拦截验收（`UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`）。
- 不在本条出口：ClickHouse／DuckDB／SQL Server／Hive 连接器开发（分属波次 4 其它子项）；SQLite 写库／DML 或 `ATTACH DATABASE` 跨文件联邦查询；修改 `@kaelio/ktx` 上游源码；改变 Spec 190 的 mysql／postgres 协议与既有状态；改变内部运维问数连接 `lucy-ops` 的受保护契约（Spec 149）；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：通用 SQLite 连接缺乏自动建表结构与独立实机验证，容易因 `main.table` vs 裸表名不匹配导致查数或 ACL 编译失败；**报告面**：未触碰 | **问数面**：经治理方一键接入并授权后，可通过同一 MCP 入口稳定查询 SQLite 数据，并受相同 ACL、Row Policy 与只读守卫保护；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-08`、`SC-09`、`SC-10` | — |
| P2 治理方 | **语义口径面**：SQLite 无法查看库内表数、无法自动读取表结构（隐藏按钮、后端抛 `SCHEMA_UNSUPPORTED`），只能手写上传 YAML；无法在界面修改路径；**权限授权面**：新建硬编码 `readonly: false`，且 `validateEnabledTables` 拒绝裸表名造成启用表死锁 | **语义口径面**：在 `/connections` 可像 MySQL／PG 一样查看库内表数与表清单、开启持续感知、点击「从数据库读取表结构」自动生成裸表名 Manifest、在界面修改文件路径；**权限授权面**：强制 `readonly: true`、受路径沙箱保护且可正常维护 SQLite 启用表范围 | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-07`、`SC-11` | — |
| P3 运维方 | **交付运维面**：SQLite `verified` 仅以内部审计库与 `lucy-ops` 佐证，缺少独立用户连接 Docker 冒烟与路径安全边界；**运行观察面**：复用既有审计 | **交付运维面**：具备路径沙箱防穿越门禁、独立 Docker 冻结样本夹具与可复跑 `smoke:p0:sqlite-demo` 实机证据，`database-support-matrix.md` 口径与证据完全一致；**运行观察面**：配置变更、发现与只读拦截审计完整留痕 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-02`、`SC-10`、`SC-12` | — |
| P4 管理层 | 对外宣称 SQLite `verified`，但通用场景存在断链与安全缺口 | SQLite 通用连接具备完整治理闭环与可复跑实机证据，支撑 0.40 连接闸承诺 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。MySQL／PostgreSQL／Doris／StarRocks 主路径以及内置受保护连接 `lucy-ops`（Spec 149）既有行为零退化；已存在的合法 SQLite 连接可继续查询。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。新增 SQLite 路径沙箱与只读校验仅作用于 SQLite 入口，拒绝时返回明确受控目录／只读提示与稳定错误码；存量合法配置（含 `lucy-ops`）不受误伤，且治理方仍保留手动上传 Manifest 作为逃生入口。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-09` 验路径穿越、真实符号链接逃逸、非法扩展名、显式 `readonly: false`、越权与写语句／绕过语句拦截；`SC-01`/`SC-05`/`SC-08` 验合法相对路径探测创建、读结构、启用与冻结真值 MCP 问数成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。SQLite 为本地文件数据库，Docker 夹具内置确定性只读样本库（零外部网络／凭据依赖），可全真脱网执行。 |

## 1. 关键设计裁决（D1–D7）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 路径沙箱、扩展名白名单与相对路径探测** | 通用 SQLite 连接的文件路径（`path`／`database`）在 `probeConnection`、`createConnection`、`updateSqliteConnectionPath` 时必须通过沙箱校验：① 相对路径统一相对**真实 `projectRoot`** 解析，经 `realpath` 解析后**必须**位于受控白名单目录内（默认 `<projectRoot>/db`、`<projectRoot>/data` 或环境变量 `LUCY_SQLITE_ALLOWED_DIRS` 显式声明目录；**显式禁止** `.ktx/`、`.ktx-ui/`、`webui/`、`/etc`、`/proc` 及任何 `..` 穿越与符号链接逃逸）；② 扩展名仅允许 `.sqlite`、`.sqlite3`、`.db`（大小写不敏感）；③ 禁止指向 Lucy 自身审计热库（`LUCY_AUDIT_DB`／`.ktx-ui/audit.sqlite`）；④ **落盘与临时探测分工（F-01）**：真实 `ktx.yaml` 保留用户提交的合法相对路径（如 `data/app.sqlite`），仅 `probeConnection` 在 `os.tmpdir()` 生成的临时探测 `ktx.yaml` 中写入已通过沙箱校验的**规范绝对路径**，避免临时目录解析相对路径落空。 | 违规路径（含真实符号链接指向白名单外）返回 HTTP `400` `SQLITE_PATH_FORBIDDEN`，不写 `ktx.yaml`、不执行 `ktx` 探测。内部受保护连接 `lucy-ops` 由启动器引导建立，不走用户创建表单，不受此误伤。 |
| **D2 强制只读唯一裁决（F-02）** | 本期不开放任何 SQLite 写操作，服务端与前端统一执行唯一只读裁决：① 服务端 `createConnection`、`probeConnection`、`updateSqliteConnectionPath` 对 `driver === "sqlite"` 强制落盘 `readonly: true`；若请求显式传入 `readonly: false`，硬拒返回 HTTP `400` `SQLITE_READONLY_REQUIRED`，不写 `ktx.yaml`；② 前端 `CreateConnectionDrawer.tsx`、`Step1ConnectDb.tsx` 与 `EditConnectionDialog.tsx` 移除 `readonly: isSqlite ? false : ...` 硬编码，不对 SQLite 提供取消只读勾选，统一展示固定态「预期只读」。 | 不允许任何界面或 API 路径把通用 SQLite 连接写入 `readonly: false`。 |
| **D3 SQLite 路径编辑闭环（F-09）** | 扩展连接编辑能力（专用 SQLite 路径编辑分支与 `EditConnectionDialog`）：允许对**非 `lucy-ops`** 的 SQLite 连接修改 `path`（文件路径）。**请求体契约**：仅接受 `{ path, dryRun }`（不接受 `host`/`port`/`username`，**不得调用**面向网络端点的 `assertEndpointEditGate`）。复用 D1 沙箱校验、临时绝对路径连通测试、存在性检查（`defaultPresenceCheck`）、失败自动回滚、配置审计（`connection_endpoint_update`）与执行层热重载通知（`executionRuntimePending: true`）。 | `lucy-ops` 编辑仍硬拒返回 `400` `CONNECTION_ENDPOINT_FORBIDDEN`（删除返回 `OPS_EVIDENCE_CONNECTION_PROTECTED`）；新路径探测失败必须完整回滚 `ktx.yaml`。 |
| **D4 库内发现（Schema 与表清单，F-05／F-10）** | `live-catalog.ts` 与 `live-tables.ts` 仅针对 `driver === "sqlite"` 新增**文件直读 `sqlite_master` 分支**（受控覆盖范围：不改动 Spec 190 的 mysql／postgres 协议实现、不开放 SQL Server／Oracle、不改写 Spec 190 状态与历史跑次；严禁把 SQLite 路由进 `tableListSql` 的 MySQL／PG 模板）：① `listLiveSchemas` 对 SQLite 查询 `sqlite_master` 返回单一逻辑 Schema `main` 及可见 `table`＋`view` 总数（排除 `sqlite_%` 内部表）；② `readLiveTables` 支持 `"sqlite"`，返回表与视图清单（视图出现在 live 列表但**不默认启用**），打通「查看库内表清单」、持续感知（`discovery`）、`table-diff` 与 `table-structure-diff`；前端 `liveCatalogEligibility.ts` 同步放行 `sqlite`。 | SQLite 不支持多 Schema 伪造；非 `main` Schema 统一返回 `SCHEMA_NOT_FOUND`（`live-tables` 沿用 Spec 190 `status: "error", reason: "SCHEMA_NOT_FOUND"`；`schema-structure` 返回 HTTP `400 SCHEMA_NOT_FOUND`）。 |
| **D5 自动读取表结构与唯一裸表名契约（F-04 方案 A）** | `schema-structure.ts`（`canRead`／`readSchemaColumns`／`buildMinimalSchemaManifest`）、`enabled-tables.ts` 与前端 `setupAssistant.ts`（`canReadDatabaseStructure`）正式放行 `sqlite`：① 通过 `better-sqlite3`（`readonly: true, fileMustExist: true` 短生命周期打开并立即关闭）查询 `sqlite_master` 与 `PRAGMA table_info("<tableName>")`，支持 `list-names`、`per-table`、`schema-wide` 三档读取（含 `table` 与 `view`）；② **唯一物理表名与启用表口径（方案 A，彻底消除歧义）**：Manifest 落点为 `semantic-layer/<connId>/_schema/main.yaml`；Manifest 的 `tables.<sourceName>.table` 与 `ktx.yaml` 的 `enabled_tables` **统一只写裸表名**（如 `orders`），**禁止**在 SQLite Manifest `table:` 或 `ktx.yaml` `enabled_tables` 中写入 `main.<裸表名>`（与 KTX `0.16.0` SQLite 目录、`lucy-ops` 现状及 `acl.ts` `isInEnabledTableRange` 严格一致；ACL 内部仍以 `(connectionId, schema="main", sourceName, physicalTable)` 四元组隔离，万表多连接下零碰撞）；③ **配套改造**：`webui/server/enabled-tables.ts` 中 `validateEnabledTables` 针对 `driver === "sqlite"` 放行合法单段安全标识符（拒绝 `.`、`/`、`\`、`..`、控制字符）并仍严格校验 `scanned.has(table)`；`removeSchemaFromConnectionNode` 在 `driver === "sqlite"` 且移除 `main` 时同步清空该连接的裸名 `enabled_tables`。 | 禁止写出 `table: main.orders` 或 `enabled_tables: [main.orders]` 导致 KTX `0.16.0` 或 `acl.ts` `isInEnabledTableRange` 零命中死锁；禁止因类型名大小写/参数（如 `INTEGER`、`VARCHAR(64)`、`DATETIME`）误判主键或可空性。 |
| **D6 运行时只读守卫与切句判定规则（F-02）** | MCP Proxy 对 SQLite 连接执行查询前强制只读语句解析与守卫：① **预处理**：先剥离单行注释（`--...\n`）、块注释（`/* ... */`）及单／双引号字符串字面量，再按顶层分号 `;` 切句（忽略末尾空分号）；若存在 **>1 条语句**直接拒绝；② **语句分类**：仅放行单条顶层 `SELECT`、无副作用 `EXPLAIN QUERY PLAN SELECT ...`，以及尾句为 `SELECT` 的 `WITH [RECURSIVE] ... SELECT`；**显式拒绝** `INSERT`、`UPDATE`、`DELETE`、`REPLACE`、`CREATE`、`ALTER`、`DROP`、`ATTACH`、`DETACH`、`VACUUM`、`REINDEX`、`BEGIN`、`COMMIT`、`ROLLBACK`、`SAVEPOINT`、`RELEASE`、任意 `WITH ... INSERT/UPDATE/DELETE`、任意赋值或带参写入型 `PRAGMA`（如 `PRAGMA k = v`、`PRAGMA k(v)`）以及 `load_extension(...)` 函数调用。 | 拦截时返回稳定拒绝码 `SQLITE_READONLY_VIOLATION`、零上游执行、审计 `access_log.outcome = denied`。 |
| **D7 `verified` 冻结样本真值与证据口径（F-03／F-11）** | 按 `database-support-matrix.md` §2／§6，提供独立 Docker 只读样本库 `data/sqlite-demo-fixture.sqlite`（启动前一次性确定性生成、运行期绝不自插自查，并在 `SQLITE-R0` 记录初始 SHA-256）与可复跑脚本 `npm run smoke:p0:sqlite-demo`：**冻结表结构与真值**——① `orders`（6 行；列：`order_id INTEGER PRIMARY KEY`、`customer_id INTEGER NOT NULL`、`region TEXT NOT NULL`、`amount INTEGER NOT NULL`、`order_date TEXT NOT NULL`；数据：`East` 3 行金额 `100, 100, 100` 合计 `300`，`West` 2 行金额 `100, 100` 合计 `200`，`North` 1 行金额 `100` 合计 `100`；全量 `row_count = 6`、`total_amount = 600`）；② `people`（3 行；列：`region TEXT PRIMARY KEY`、`manager TEXT NOT NULL`；`East`/`West`/`North` 各 1 行）。全链路覆盖创建 → 读结构 → 启用 → ACL／行策略（`region = 'East'`）→ MCP 问数 → 越权与写绕过拦截；`version-matrix.md` §4 仅更新 SQLite 证据命令指针，状态单一真源维持指向 `database-support-matrix.md`。 | 禁止冒烟脚本边插数据边自比对；禁止用 `lucy-ops` 或本地 vitest mock 替代独立通用 SQLite Docker 实机证据；禁止在 `version-matrix.md` 造第二状态真源。 |

## 2. 核心流程（伪代码）

```text
// 1. SQLite 路径沙箱校验与探测绝对路径展开（webui/server/sqlite-path-guard.ts）
function resolveSafeSqlitePath(projectRoot, rawPath, env):
  trimmed = requireNonEmptyString(rawPath)
  if containsNullByte(trimmed) or isHttpOrUri(trimmed):
    throw SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN")
  ext = lower(path.extname(trimmed))
  if ext not in [".sqlite", ".sqlite3", ".db"]:
    throw SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: invalid extension")

  absPath = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(projectRoot, trimmed)
  realPath = realpathIfExistsOrRealParent(absPath)
  if isInsideForbiddenDirs(realPath, [projectRoot/.ktx, projectRoot/.ktx-ui, projectRoot/webui, auditDbPath]):
    throw SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: protected path")
  allowedRoots = resolveAllowedSqliteRoots(projectRoot, env.LUCY_SQLITE_ALLOWED_DIRS) // default: [projectRoot/db, projectRoot/data]
  if not allowedRoots.some(root => isPathInside(realPath, root)):
    throw SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: outside allowed roots")
  return { persistedPath: trimmed, probeAbsolutePath: realPath }

// probeConnection（os.tmpdir 临时目录）使用 probeAbsolutePath；
// createConnection / updateSqliteConnectionPath 写入真实 ktx.yaml 使用 persistedPath（保留合法相对路径）并强制 readonly: true。
// 若入参显式 readonly === false -> throw 400 SQLITE_READONLY_REQUIRED。

// 2. SQLite 自动读取表结构与裸表名 Manifest 生成（webui/server/schema-structure.ts）
function readSqliteSchemaColumns(projectRoot, connId, schema, requestedTables):
  if schema != "main":
    throw SchemaNotFoundError("SCHEMA_NOT_FOUND")
  conn = assertConnection(projectRoot, connId, driver="sqlite")
  { probeAbsolutePath } = resolveSafeSqlitePath(projectRoot, conn.database, process.env)
  // 只读打开（better-sqlite3 readonly: true, fileMustExist: true），读毕立即 close()
  tables = query("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
  if mode == "list-names":
    return { status: "ok", columns: [], tables }
  targetTables = requestedTables ?? tables
  columns = []
  for table in targetTables:
    if table not in tables:
      rejections.push({ table, reason: "missing" }); continue
    pragmaRows = query(`PRAGMA table_info(${quoteSqliteIdent(table)})`)
    for row in pragmaRows:
      columns.push({ table, column: row.name, dataType: row.type || "text", nullable: row.notnull == 0, primaryKey: row.pk > 0, comment: "" })
  return { status: "ok", columns, tables: matchedTables, rejections }

function buildMinimalSchemaManifest(schema, columns, ensureTables, alloc, options):
  // options.driver == "sqlite" -> table: `${physicalTable}`（裸表名，与 enabled_tables 及 KTX 0.16.0 一致）
  // other drivers -> `${schema}.${physicalTable}`
  tableRef = options.driver == "sqlite" ? physicalTable : `${schema}.${physicalTable}`
  ...

// 3. SQLite 路径编辑与回滚（webui/server/project.ts，仅 { path, dryRun }，不调用 assertEndpointEditGate）
function updateSqliteConnectionPath(root, connId, { path: nextPath, dryRun }):
  if connId == "lucy-ops": throw ConnectionEndpointForbiddenError("CONNECTION_ENDPOINT_FORBIDDEN")
  { persistedPath, probeAbsolutePath } = resolveSafeSqlitePath(root, nextPath, process.env)
  preview = writeKtxYaml(root, conn => { conn.set("path", persistedPath); conn.set("readonly", true) }, { dryRun: true })
  if dryRun: return preview
  if probeSqliteWithTempAbsPath(probeAbsolutePath).status != "ok":
    throw ConnectionTestFailedError
  writeKtxYaml(root, ..., { dryRun: false })
  if testConnection(root, connId).status != "ok":
    rollbackKtxYaml(preview.oldText)
    throw ConnectionTestFailedError
  presence = defaultPresenceCheck(root, connId, enabledTables) // 复用 SQLite live-tables
  recordConfigChange("connection_endpoint_update", connId, ...)
  return { written: true, connection, presence, executionRuntimePending: true }

// 4. SQLite 只读语句守卫（webui/server/proxy/）
function assertSqliteReadOnlySql(rawSql):
  stripped = stripCommentsAndQuotedLiterals(rawSql)
  stmts = splitTopLevelSemicolons(stripped).filter(nonEmpty)
  if stmts.length != 1: throw SqliteReadonlyViolation("SQLITE_READONLY_VIOLATION")
  if containsLoadExtension(stmts[0]) or isWritePragma(stmts[0]):
    throw SqliteReadonlyViolation("SQLITE_READONLY_VIOLATION")
  if not isPureSelectOrCteSelect(stmts[0]): // 拒绝 WITH ... INSERT/UPDATE/DELETE 与一切 DDL/DML/ATTACH/DETACH/VACUUM/REINDEX/事务写
    throw SqliteReadonlyViolation("SQLITE_READONLY_VIOLATION")
```

## 3. 合同与验收（SC）

| ID | 必做验收 |
|---|---|
| SC-01 | 服务端 `createConnection`、`probeConnection` 对受控目录内合法相对路径（如 `data/app.sqlite`）与绝对路径 `.sqlite`/`.sqlite3`/`.db` 校验通过：真实 `ktx.yaml` 保留相对路径并强制写入 `driver: sqlite`、`readonly: true`、`schemas: [main]`，临时探测 yaml 使用过沙箱绝对路径；显式传 `readonly: false` 返回 `400 SQLITE_READONLY_REQUIRED`；前端新建抽屉与接入向导移除 `readonly: false` 硬编码且不提供取消只读勾选 |
| SC-02 | 路径沙箱拒绝 `..` 路径穿越、**真实符号链接逃逸**（如 `ln -s /etc/hosts data/escape.sqlite`）、非法扩展名（如 `.yaml`/`.sh`）、敏感目录（`.ktx/secrets`、`.ktx-ui/audit.sqlite`、`/etc`）及白名单外路径，返回 HTTP `400` `SQLITE_PATH_FORBIDDEN`，零文件与 `ktx.yaml` 副作用 |
| SC-03 | 支持在 `/connections` 编辑非 `lucy-ops` SQLite 连接的文件路径：接口仅接受 `{ path, dryRun }` 且不走 `assertEndpointEditGate`，包含 dryRun 预览 diff、连通测试、失败自动回滚、配置审计与 `executionRuntimePending` 回执；`lucy-ops` 编辑返回 `400 CONNECTION_ENDPOINT_FORBIDDEN` |
| SC-04 | `GET /api/connections/:connId/live-schemas` 与 `GET /api/connections/:connId/live-tables?schema=main` 仅针对 `driver === "sqlite"` 增走 `sqlite_master` 文件直读分支（不改动 Spec 190 mysql／postgres 协议），准确返回 `main` 及用户表／视图清单（排除 `sqlite_%` 系统表，视图不默认启用）；非 `main` 返回 `SCHEMA_NOT_FOUND`（`live-tables` 沿用 Spec 190 `reason: "SCHEMA_NOT_FOUND"`，`schema-structure` 返回 HTTP `400 SCHEMA_NOT_FOUND`）；持续感知（`discovery`）、`table-diff` 与 `table-structure-diff` 对 SQLite 可用 |
| SC-05 | `schema-structure`（`list-names`、`per-table`、`schema-wide`）与前端「从数据库读取表结构」按钮对 SQLite 开放，只读读取列类型、`nullable`、`pk` 并生成合法 Schema Manifest（`semantic-layer/<connId>/_schema/main.yaml`），其中物理表名 `table:` **只写裸表名**（禁止 `main.<裸表名>`） |
| SC-06 | 在启用表范围（`/connections/enabled-tables`）可正常勾选／保存 SQLite **裸表名**（`enabled-tables.ts` `validateEnabledTables` 针对 SQLite 放行合法单段名并严校 `scanned.has(table)`，`removeSchemaFromConnectionNode` 移除 `main` 时同步清空裸名），`planEnabledTablesMigration` 幂等不改写，连接概览页「库内表数 / 已发现表数 / 已启用表数」三计数与刷新本地目录、热重载执行层状态一致 |
| SC-07 | `lucy-ops` 运维问数连接既有保护合同全量回归无退化：删除返回 `OPS_EVIDENCE_CONNECTION_PROTECTED`，编辑返回 `CONNECTION_ENDPOINT_FORBIDDEN`，且断言 `lucy-ops` 路径仍指向审计库、既有视图与授权语义零退化 |
| SC-08 | 隔离 Docker 环境中，对基于冻结只读样本 `data/sqlite-demo-fixture.sqlite`（`orders` 6 行总金额 `600`、`people` 3 行）新建并启用的独立 SQLite 连接，授权 Agent 经 Lucy MCP Proxy 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，返回与写死真值完全一致的聚合（`row_count = 6`、`total_amount = 600`）与明细结果 |
| SC-09 | 对冻结样本配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 返回拒绝码且零上游执行、`access_log.outcome = denied`；② 受限 Agent 查 `orders` 严格返回 `row_count = 3`、`total_amount = 300` 且零 `West`/`North` 行；③ 执行 `INSERT`、`DROP`、`ATTACH`、`PRAGMA journal_mode=WAL`、`WITH t AS (SELECT 1) INSERT ...`、分号多语句与 `load_extension(...)` 均返回 `SQLITE_READONLY_VIOLATION`、`access_log.outcome = denied`，样本库文件前后 SHA-256 完全一致 |
| SC-10 | 新增可复跑冒烟脚本 `npm run smoke:p0:sqlite-demo`（使用冻结只读样本夹具，严禁自插自查），完整覆盖创建 → 读结构 → 启用 → 授权／行策略 → 冻结真值 MCP 问数 → 越权与写绕过拦截并全绿退出 0 |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 SQLite 新建、路径编辑、查看库内表清单、点击「从数据库读取表结构」生成 Manifest 与启用表闭环；所有技术标识（`SQLite`、文件路径、`main`、表名）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` |
| SC-12 | 在冒烟通过与 UAT 跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（SQLite 证据升级为含独立通用连接 `smoke:p0:sqlite-demo` 与 UAT 跑次指针）与 `docs/user-guide/data-sources.html`；`docs/governance/version-matrix.md` §4 仅更新 SQLite 证据命令指针、状态单一真源维持指向支持矩阵 |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页创建或编辑 SQLite 文件连接、查看库内表并一键读取表结构生成 Schema Manifest，使 SQLite 表进入可启用、可授权、可问数状态。
- 状态：首访：连接概览页展示 SQLite 连接卡片（含路径、固定「预期只读」状态与 `main` Schema 行）；空：不适用：沿用既有连接列表空态；加载：连通测试、拉取库内目录与读取表结构期间沿用按钮禁用与进行中文案；错误：路径沙箱拒绝、显式只读违规、文件不存在或只读打开失败时在表单/抽屉内明确显示原因与受控目录提示，不静默吞错；0 条：SQLite 库内无用户表时在库内表清单与读取表结构抽屉中明确提示「库内未发现用户表」；成功：保存后卡片展示「预期只读」、可展开库内表清单并可通过「从数据库读取表结构」写入 Manifest；部分：读取表结构时若部分表异常按既有 `rejections` 逐表说明原因。
- 主动作：新建连接抽屉「确认创建」、编辑弹窗「保存变更」、读取表结构抽屉「保存 Manifest」为各自弹窗内唯一 primary，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：SQLite 连接卡片明确展示文件路径、固定「预期只读」状态、库内表数、已发现表数、已启用表数与持续感知状态；路径拒绝时展示允许目录与扩展名要求。
- 术语：复用「连接」「连接 ID」「连通测试」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」等已登记术语；新增错误码与路径、引擎标识 `SQLite`、`main` 均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与 Manifest 状态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜SQLite 连接卡片头与键值区｜展示引擎徽标 `SQLite`、文件路径（`translate="no"`）、固定「预期只读」及连通健康状态
- E2｜/connections｜加载｜连通探测与读取表结构进行态｜连通测试、拉取库内目录与读取表结构期间禁用主动作按钮并展示进行中文案
- E3｜/connections｜错误｜新建／编辑 SQLite 路径校验失败提示｜当路径越界、符号链接逃逸、含 `..` 或扩展名不合法时就地展示 `SQLITE_PATH_FORBIDDEN` 可读原因与修复指引
- E4｜/connections｜0 条｜SQLite 空库读取表结构提示｜当 SQLite 文件中无用户表时在抽屉内明确提示未发现用户表，不生成损坏 YAML
- E5｜/connections｜成功｜Schema 行「库内表数」、表清单与读取表结构结果｜SQLite `main` 行展示物理表数、可展开库内表清单与持续感知，保存 Manifest 后刷新本地目录并可直达「维护启用表范围」
- E6｜/connections｜部分｜批量读取表结构部分异常提示｜单表无法读取时按既有 `rejections` 逐表说明原因，其余合法表正常产出
- E7｜/connections｜主动作｜新建／编辑／读取表结构唯一 primary 入口｜新建连接抽屉「确认创建」、非 `lucy-ops` 编辑弹窗「保存变更」、`main` 行「从数据库读取表结构／保存 Manifest」各自作为唯一 primary（`lucy-ops` 编辑与删除保持禁用）
- E8｜/connections｜决定信息｜连接卡与预览决定信息｜展示文件路径、受控目录与扩展名提示、固定「预期只读」状态、库内／已发现／已启用三计数与裸表名 Manifest 预览 YAML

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
- None（全部复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」「持续感知」「从数据库读取表结构」等已登记术语；技术标识 `SQLite`、`main`、`sqlite_master`、`PRAGMA table_info`、`SQLITE_PATH_FORBIDDEN`、`SQLITE_READONLY_REQUIRED`、`SQLITE_READONLY_VIOLATION`、`SCHEMA_NOT_FOUND` 及文件路径／表名／列名 DOM 节点须加 `translate="no"` 与 `className="notranslate"`）。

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

本稿现处 `S4｜v0.3`（Task 1–5 实现与单测已落地）。测试台 2026-12-06 r1＝**FAIL**（前台／MCP R0–07 有证；`smoke:p0:sqlite-demo` exit 1＝冒烟 string dimensions）。待 fixer 修冒烟维度形状并重跑 SQLITE-08 全绿后方可主张套件 PASS／收口（S5）。
