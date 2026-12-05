# REQ-0191（SQLite 通用数据连接全链路闭环）v0.1-draft 独立交叉评审

**退回修订**

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 SQLite 通用数据连接全链路闭环独立交叉评审 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | REQ-0191 需求正文、Spec／Plan／UAT v0.1-draft，REQ-0190，0.40 核心方向 v0.3 §4.5，`database-support-matrix.md`，Spec 149，Spec 190，以及现行 `project.ts`／`schema-structure.ts`／`live-catalog.ts`／`live-tables.ts`／连接新建与概览前端 |
| 适用范围 | 草案能否送终稿确权。本报告不终稿确权，不构成开发授权，不主张 UAT PASS 或可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0191-sqlite-connection-cross-review.md |

评审角色：独立交叉评审（非实现者、非终稿确权人）。本轮只新增本报告，未改运行代码，未改 Spec／Plan／UAT／索引的阶段或状态。

作者自述 `lint:inventory-stage`、`lint:status-vocab`、`lint:status-funnel` 与 `lint:spec-docs` 对本套件零违规。本轮未重跑这些命令。另行对照 `scripts/lint/uat-verdict-gate.mjs` 与 `scripts/uat/check-e2e-ledger.mjs` 的登记规则，见 F-07。

## 1. 已核对的代码事实

这些事实与需求正文的六处缺口一致，不构成退回理由：

- 新建抽屉对 SQLite 强制 `readonly: false`，且界面不展示只读勾选（`CreateConnectionDrawer.tsx` 提交体与 `isSqlite` 分支）。接入向导用 `readonly: !isSqlite`（`Step1ConnectDb.tsx`）。服务端仅在字段省略时把 `readonly !== false` 写成 true（`project.ts` `createConnection`／`probeConnection`）。
- `updateConnectionEndpoint` 在 `lucy-ops` 之后对 `driver === "sqlite"` 抛出不支持修改服务器地址（`project.ts`）。概览页因此禁用 SQLite 的「编辑连接」（`ConnectionOverview.tsx`）。
- `canRead`／`canReadDatabaseStructure` 只放行 MySQL／Postgres 家族；SQLite 走到 `SCHEMA_UNSUPPORTED`。`buildMinimalSchemaManifest` 固定写 `` `${schema}.${physicalTable}` ``。`lucy-ops` 的 `_schema/main.yaml` 注释写明 KTX 0.16.0 目录返回裸表名。
- `resolveWireProtocol` 对 SQLite 返回 `unknown`。`supportsTableList` 只接受 `mysql`／`postgres`（`live-tables.ts`，注释指向 Spec 190）。
- 现有创建单测把合法样例写成相对路径 `data/app.sqlite`（`project.create-connection.test.ts`）。概览单测 SC-9 断言 SQLite 行没有「从数据库读取表结构」按钮（`connection-overview.test.tsx`）。
- 新建前的「测试连接」走 `POST /api/connections/probe`。`probeConnection` 在 `os.tmpdir()` 下的临时项目根写 `ktx.yaml`，再对该临时根执行 `testConnection`。已保存连接的复测走真实项目根上的 `POST /api/connections/:connId/test`，不经过 `probeConnection`。

## 2. 缺陷与缺口

| ID | 严重度 | 位置 | 问题 | 建议处置 | 是否已写入仓库 |
|---|---|---|---|---|---|
| F-01 | 阻塞 | Spec D1、伪代码 `assertSafeSqlitePath`、SC-01；UAT SQLITE-02；`project.ts` `probeConnection` | **合法相对路径的连通测试按字面合同做不成。** 沙箱用调用方传入的 `projectRoot` 解析 `data/app.sqlite`。探测却把同一相对路径写进临时目录的 `ktx.yaml`。临时根下的 `data/` 不是用户的样本文件。合同也没写清：真实 `ktx.yaml` 应继续保存相对路径，还是改成绝对路径。改成绝对路径会破坏现有 `data/app.sqlite` 单测，并让项目目录搬迁后路径失效 | 采用 §2.1 的 F-01 替换句：判定与真实项目根对齐；落盘仍写相对路径；只有临时探测 yaml 写绝对路径 | 否 |
| F-02 | 阻塞 | Spec 非目标、D2、D6；UAT SQLITE-07 | **写入口没有唯一裁决，验收打不中旁路。** 非目标写「不开放 SQLite 写操作」。D2 仍允许「沿用默认开启勾选」，用户可以取消只读。服务端今天会接受显式 `readonly: false`。D6 只列语句名，没有定义切句、注释、字符串和 `WITH` 的规则，伪代码也没有这支。SQLITE-07 只对默认只读连接发送字面 `INSERT`／`DROP`／`ATTACH`／`PRAGMA`。取消只读，或用 `WITH ... INSERT`、`load_extension` 绕过前缀判断时，样本哈希断言仍可以保持绿色 | 采用 §2.1 的 F-02 替换句：用户 SQLite 连接强制 `readonly: true`；D6 作为第二层，并写明语句分类规则 | 否 |
| F-03 | 阻塞 | Spec SC-08、SC-09；UAT SQLITE-06、SQLITE-07；Plan Task 6 | **`verified` 证据可以自插自查。** 「与样本库独立预期完全一致」「仅返回授权子集」没有冻结表名、行数、过滤列、谓词、拒绝码，也没有一条事先写死的聚合和明细期望。冒烟脚本可以先插入再与自己的插入结果比较 | 在 Spec 与套件写明最小预言，见 §2.1 F-03。夹具文件可以后补，预言先冻结 | 否 |
| F-04 | 高 | Spec D5 | 同一句先要求 `enabled_tables` 维持 `main.<tableName>`，又允许「或与 `enabled-table-identity.ts` 完全对齐」。两条输出都算遵守 D5，ACL 身份可能变成裸表名 | 删掉「或与现有完全对齐」。身份只允许 `main.<bare>`；Manifest `table:` 只允许裸表名 | 否 |
| F-05 | 高 | Spec D4；Spec 190 §8.1；`live-tables.ts` `supportsTableList`／`tableListSql` | 已有 Spec 190 规定协议未知返回 `PROTOCOL_UNSUPPORTED`，表清单只覆盖 mysql／postgres 家族，并用对应 SQL 模板。D4 要求 SQLite 走 `sqlite_master`，但没写取代范围。只把布尔开关改成 true 时，会把 MySQL 模板打到 SQLite | 写明窄取代：仅为 SQLite 增加文件型分支；禁止复用 `tableListSql`；不放行 SQL Server／Oracle；不改 Spec 190 的阶段、状态和已有跑次 | 否 |
| F-06 | 高 | Spec SC-02；UAT SQLITE-01 | SC-02 要求拒绝符号链接逃逸、`.ktx/secrets`、`/etc` 和 `.sh`。套件只覆盖 `..`、`.yaml`、`audit.sqlite` 和白名单外路径。符号链接未接入路由时，单测可以另写，套件仍能全绿 | SQLITE-01 增加一条真实符号链接，指向白名单外文件，期望 `400` `SQLITE_PATH_FORBIDDEN` 且零落盘 | 否 |
| F-07 | 高 | UAT INDEX；`suite-faces.json`；`e2e-ledger.md` | 套件已进 INDEX，但 `suite-faces.json` 没有 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP`。`lint:uat-verdict` 会报 `missing-faces-declaration`。作者本轮未跑该门禁。补成 `strict` 之后，`lint:e2e-ledger` 还要求勾连表有主行 | 登记 `strict`，验收面 `webui`、`mcp`、`api`；在勾连表 §2 增加 REQ-0191 一行，最近 UAT 写 NOT RUN | 否 |
| F-08 | 高 | Plan 完成定义；UAT SQLITE-08；Spec SC-12 | 完成定义是 UAT 全必做 PASS 之后才更新支持矩阵。SQLITE-08 又要求矩阵里已经登记本套件实机证据。按这个顺序，SQLITE-08 在矩阵更新前不能通过，通过之后的更新又来得太晚 | 把矩阵证据指针改到冒烟与 UAT 报告落盘之后、宣布套件 PASS 之前。SQLITE-08 核对该指针，不把「整套已经 PASS」当作自己的前置 | 否 |
| F-09 | 高 | Spec D3；Plan Task 2；`updateConnectionEndpoint` | 现有编辑接口强制 `host`／`port`／`username`，并调用 `assertEndpointEditGate`。伪代码另起 `updateSqliteConnectionPath`，但没写 HTTP 请求体。实现若把 SQLite 塞进服务器地址编辑，合法改路径会在门禁处失败 | 写明 SQLite 专用请求体只有 `path` 与 `dryRun`；不得要求主机、端口、用户名；不得调用主机端口门禁 | 否 |
| F-10 | 中 | Spec D4 与伪代码 | D4 失败码是 `SCHEMA_NOT_FOUND`。伪代码对非 `main` 返回自由文本「SQLite 仅支持 main Schema」。视图是否进入表清单，D4 写了 table／view，SC-04 只写用户表 | 统一错误码；写明视图列入清单但不默认启用，启用身份仍是 `main.<name>` | 否 |
| F-11 | 中 | Spec SC-12；`version-matrix.md` §4 | 版本矩阵写明自己不另长一份状态清单，证据以支持矩阵为准。SC-12 同时要求改版本矩阵和用户手册，容易改出第二份状态 | 版本矩阵只把 SQLite 证据命令改为 `smoke:p0:sqlite-demo` 指针；状态句仍指向 `database-support-matrix.md` | 否 |
| F-12 | 中 | UAT SQLITE-03；Spec 149 | 删除保护的现行拒绝码是 `OPS_EVIDENCE_CONNECTION_PROTECTED`，编辑保护是 `CONNECTION_ENDPOINT_FORBIDDEN`。套件只写「接口拒写」，SQLite 分支可能把删除码改掉而仍然通过 | SQLITE-03 写死这两个拒绝码，并断言 `lucy-ops` 的 `path` 仍指向审计热库 | 否 |
| F-13 | 低 | Spec 交互评审 Q1–Q6 | 六问均为「未评」。S1 可以保持未评，但不能带着未评送终稿 | 终稿前按设计系统模板补六问判定。本项不单独构成退回 | 否 |

### 2.1 可逐字闭合的替换句

**F-01（替换 D1 失败边界，并在伪代码第 1 节末追加）**

> 沙箱的 `projectRoot` 永远是真实 Lucy 项目根，不是 `probeConnection` 的临时目录。扩展名、`realpath`、拒绝目录和白名单都针对这个真实项目根判定。写入真实 `ktx.yaml` 的 `path` 使用相对该项目根的路径（例如 `data/app.sqlite`），与现有创建单测一致。`probeConnection` 在临时 `ktx.yaml` 里写入已经通过沙箱的绝对路径，避免相对路径落到临时目录。已保存连接的 `testConnection(projectRoot, connId)` 不改写已有相对路径。`lucy-ops` 不进入用户创建、用户探测和用户改路径；其审计库路径继续只由 Spec 149 的启动器写入。

**F-02（替换 D2 与 D6）**

> **D2**：用户新建或编辑的 SQLite 连接，服务端固定写入 `readonly: true`。请求体显式传入 `readonly: false` 时返回 HTTP `400` `SQLITE_READONLY_REQUIRED`，不写 `ktx.yaml`。新建抽屉和接入向导不提供关闭只读的勾选，只展示「预期只读」。`lucy-ops` 继续由 Spec 149 维持 `readonly: true`。
>
> **D6**：在 KTX 只读打开之外，MCP Proxy 对 SQLite 连接再做语句分类。先去掉注释和字符串字面量，再按分号拆句。任一句的首关键字属于 `INSERT`、`UPDATE`、`DELETE`、`REPLACE`、`CREATE`、`ALTER`、`DROP`、`ATTACH`、`DETACH`、`VACUUM`、`REINDEX` 时拒绝。`WITH` 仅当最终语句是 `SELECT` 时放行。出现赋值形式的 `PRAGMA`，或 `load_extension` 时拒绝。`SELECT` 与只读 `PRAGMA table_info` 放行。拒绝码固定、零上游执行、审计 `denied`，且样本文件字节哈希不变。

**F-03（追加到 SC-08／SC-09 与套件 SQLITE-06／SQLITE-07）**

> 样本库至少含 `orders`、`people` 两张用户表。`orders` 含数值、字符、时间列和过滤列 `region`。冻结预言：`region = 'East'` 的订单行数，以及不带过滤的订单行数，两个整数写进 Spec，不从冒烟脚本的插入返回值回填。受限 Agent 的行策略为 `region = 'East'`，`lucy_query` 聚合结果等于前一个整数，明细行全部为 East。越权 Agent 的拒绝码与 `access_log.outcome = denied` 且上游无执行记录。写拦截用例执行后，样本文件 SHA-256 与用例开始前相同。

预言里的具体整数可以在修订稿中按已提交的夹具填上。未填整数之前，这两条 SC 不能视为可打假。

**F-04（替换 D5 物理表名契约的后半句）**

> Manifest `tables.<sourceName>.table` 只写裸表名。`enabled_tables` 只写 `main.<裸表名>`。不得把裸表名写入 `enabled_tables`，也不得把 `main.<裸表名>` 写入 Manifest 的 `table:`。

**F-05（追加到 D4）**

> 本条只为 `driver === "sqlite"` 增加文件型目录分支：`sqlite_master` 列用户表和视图，排除 `sqlite_%`。禁止调用 `tableListSql` 的 MySQL／Postgres 模板。Spec 190 对 mysql／postgres 家族的清单协议、错误码和已有验收保持有效；不因本条放行 SQL Server 或 Oracle，也不修改 Spec 190 的阶段、状态或历史跑次。

## 3. 决议与验收出口

| 编号 | 裁定 | 理由 |
|---|---|---|
| D1 | 需改 | 白名单方向正确，但没处理探测临时根和相对路径落盘（F-01） |
| D2 | 需改 | 「默认 true」与「可取消勾选」并存，和非目标冲突（F-02） |
| D3 | 需改 | 专用路径编辑的方向正确，请求体和门禁绕行未写死（F-09） |
| D4 | 需改 | 发现缺口属实，但要窄取代 Spec 190，并统一错误码与视图口径（F-05、F-10） |
| D5 | 需改 | 裸表名证据属实；`enabled_tables` 的「或」必须删掉（F-04） |
| D6 | 需改 | 只读第二层需要，当前语句清单不能单独成立（F-02） |
| D7 | 需改 | 独立 Docker、禁止用 `lucy-ops` 冒充，这两点确认；证据预言和矩阵更新顺序未闭合（F-03、F-08） |
| SC-01 | 需改 | 合法创建与 `readonly: true`、`schemas: [main]` 可保留；探测成功依赖 F-01 |
| SC-02 | 需改 | 拒绝码和零副作用可保留；套件要补符号链接（F-06） |
| SC-03 | 需改 | 回滚、审计和 `lucy-ops` 硬拒可保留；补请求体与两个保护拒绝码（F-09、F-12） |
| SC-04 | 需改 | 排除 `sqlite_%` 可保留；补独立分支与视图口径（F-05、F-10） |
| SC-05 | 确认 | 裸表名 Manifest、三档读取和按钮开放，能被 SQLITE-05 打假 |
| SC-06 | 确认 | `main.<table>` 启用与三计数，在删掉 D5 的「或」之后成立 |
| SC-07 | 需改 | 回归要求成立；套件需钉住 Spec 149 的删除码和审计库路径（F-12） |
| SC-08 | 需改 | 有 MCP 成交要求，没有冻结数字（F-03） |
| SC-09 | 需改 | 越权、行策略和写拦截方向正确；旁路和预言都没钉住（F-02、F-03） |
| SC-10 | 需改 | 命令名和全链路范围可保留；脚本不得自插自查（F-03） |
| SC-11 | 确认 | 前台 Chrome 1920×1080、分列计时、`translate="no"` 与既有「预期只读」术语，范围清楚 |
| SC-12 | 需改 | 要升级证据指针，不能另写一份状态；更新顺序让 SQLITE-08 自相矛盾（F-08、F-11） |

## 4. 分项判断

### 主路径

通过，条件是先改 F-01。MySQL／PostgreSQL／Doris／StarRocks 不进入 SQLite 沙箱。已保存连接的复测使用真实项目根。`lucy-ops` 的复测不走 `probeConnection`。草案承诺「存量合法 SQLite 仍可查询」和这条代码路径一致。新建时的「测试连接」是另一条路径，现行临时目录会让相对路径失败，所以第一性原理第 3 行在 F-01 修改前不能算已经覆盖「合法路径成交」。

### 画像

四行都写了变更前、变更后、分面判定和验收编号，没有漏画像。在 F-02 改为强制只读之后，P2 权限授权面维持 ↑ 成立：今天的勾选是隐藏的，提交值被硬编码为 false，并不是一条可用的写能力。P1 问数面 ↑ 依赖 SC-08 的冻结预言，改完 F-03 再成立。没有需要补偿的 ↓。

### 术语与导航

「预期只读」已在术语标准登记。合同声明不新增一级、二级导航或页内 Tab。`/connections/enabled-tables` 是现有路由。技术标识要求 `translate="no"` 与 `notranslate`。本项通过。交互六问未评，见 F-13。

### 登记

需求池、`docs/README.md`、`docs/plans/README.md`、UAT INDEX、`v0.40.0-scope.md` 和 REQ-0190 关联项能对上同一 ID，阶段同为 S1｜v0.1-draft，目标版本 `v0.40.0`，测试台 NOT RUN。没有第二套编号。缺套件验收面和勾连表主行，见 F-07。作者声明已通过的静态门禁不覆盖 `lint:uat-verdict`。

### 与总册的范围

通过。本条只承接 REQ-0190 的 W4-1／SQLite，出口声明不等于 0.40 核心完成，也不覆盖 ClickHouse、DuckDB、SQL Server、Hive、Athena 和客户 amd64 出包。支持矩阵今天已经把 SQLite 标成 `verified`，草案改的是证据指针而不是假装首次升格，这一点与核心方向 §4.5 的现状描述一致。

## 5. 边界

权威文本仍是 Spec／Plan／UAT 的 `S1｜v0.1-draft`。本轮未改运行代码，未改这些文档的阶段或状态。SC-01–SC-12 未执行。未终稿确权。未开发授权。UAT 仍是 NOT RUN。本结论不是可上线。
