# REQ-0293 视图与物化视图作为一等可接入源 Spec（第一梯队五类连接）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0293 视图与物化视图作为一等可接入源 Spec（第一梯队五类连接） |
| 文档类型 / 版本 | Spec / v1.4 |
| 日期 / 目标版本 | 2026-12-21 / 待排期（不改既有 `v0.44.0`／`v0.45.0` 范围，待委托人裁定） |
| 功能编号 / 优先级 | **REQ-0293** / **P1**（能力补齐；不入既有核心分母） |
| 阶段 | S4 |
| 状态 | S4｜v1.4 代码已合入 `main`（`f014b944`＋`dfc0c8c4`）；单测（321/321）与独立 CR PASS；**2026-12-21 T0 PostgreSQL 活库 B 级跑次 PASS**（SC-01/02/04/05 与 SC-03 确认缺失分支，见 [T0 PostgreSQL 活库验证报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md)）；**同日 SC-03 `unknown` 分支补充跑次**：`permission_denied` 三子路径与 `truncated` 三子路径 B 级 PASS，HTTP 端到端确认 `unknown` 不写 `missing` 事件；**v1.4 timeout 补测**经委托人授权做最小探针超时识别修复后，在隔离 PG `pg_namespace` 排他锁 + `query_timeout_ms:1000` 下由真实探针命中 `unknown(timeout)`（1409ms，B 级 PASS），MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW CREATE TABLE`（`SQL contains read/write operation: Show`）恒 `probe_error`（Finding F-1，登记 backlog REQ-0298，未改代码）（见 [SC-03 unknown 故障注入报告](../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)）；**SC-09（Doris／SelectDB 外部 Catalog）与其余第一梯队驱动活库证据仍 `BLOCKED`**；SC-06/07 MCP 取数、T9 前台浏览器验证仍未执行；待补验后推进 S5；≠ 可上线 |
| 撰写日期 | 2026-12-21 |
| 撰写人 | KSXC |
| 委托人 | xingchen |
| 架构对齐 | 治理面 §2 · AUTH-02 · AUTH-06 |
| 基于材料 | [REQ-0293 需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md)；2026-12-21 只读代码调研（`live-tables.ts`／`live-catalog.ts`／`schema-structure.ts`／`schema-structure-batch.ts`／`enabled-tables.ts`／`semantic-layer.ts`／`semantic-manifest-guard.ts`／`proxy/detail-grain.ts`／`proxy/mcp-proxy.ts`／`proxy/detail-sync-guidance.ts`／`live-table-discovery.ts`／`project.ts`／`sqlite-metadata.ts`）；[第 1 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) · [第 3 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r3.md) · [第 4 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r4.md) · [第 5 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r5.md) · [第 6 轮评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r6.md) · [第 7 轮设计评审](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r7.md) · [CR 与验证报告](../reviews/2026-12-21-req0293-view-and-materialized-view-onboarding-cr-and-verify.md)；[T0 PostgreSQL 活库验证报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md)；[SC-03 unknown 故障注入补充跑次](../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)；[数据库支持矩阵](../governance/database-support-matrix.md)；[项目概览 §5 语义层现状](../governance/project-overview.md) |
| 适用范围 | 数据源对象类型发现、存在性探测、库内表清单、结构读取、`enabled_tables` 启用、类型元数据 sidecar、聚合与明细取数一致性、持续感知三态、连接概览表清单的可见结果 |
| 输出位置 | `docs/specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md` |
| 台账号 | 无（新建常青需求池条目 `REQ-0293`） |

## 交互合同

- 路由：/connections
- 基准页：/connections/enabled-tables
- 一件事：治理方在连接概览的库内表清单中识别视图与物化视图，并按既有「维护启用表范围」入口完成启用或看到可执行的失败原因。
- 状态：首访：库内表数可展开，视图与物化视图行带类型标识；空：Schema 下无对象时显示「库内表清单为空」且不报错；加载：读取中显示加载态且不把失败渲染为空；错误：读取失败在面板内给出原因与重试入口；0 条：搜索无命中时提示改关键词且已选态保留；成功：对象行类型、列数与启用入口一致，启用后回到连接概览可见；部分：对象类型无法判定时显示「类型未识别」并给出证据来源，不伪装成基表。
- 主动作：页头唯一 primary 仍为既有「维护启用表范围」；本条不做 新页面、新导航、新二级入口。
- 决定信息：用户凭对象名、对象类型、类型证据来源、列数、失败原因与重试入口决定是否启用或先补 Manifest。
- 术语：已登记（连接、Schema、库内表清单、启用表范围、视图、物化视图）。
- 台账：无新台账
- 状态维度：加载中、读取失败、空清单与成功互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜库内表数展开入口｜库内表数可展开，视图与物化视图行显示类型标识
- E2｜/connections｜空｜库内表清单面板｜无对象时显示「库内表清单为空」，不显示错误
- E3｜/connections｜加载｜库内表清单面板｜读取中显示加载态，不把加载渲染成空清单
- E4｜/connections｜错误｜库内表清单面板｜读取失败显示原因与重试入口，不伪装为空
- E5｜/connections｜0 条｜表清单搜索区｜搜索无命中提示改关键词，已选对象保留
- E6｜/connections｜成功｜库内表清单行｜对象类型、列数与启用入口一致，启用后回到概览可见
- E7｜/connections｜部分｜库内表清单行｜类型无法判定时显示「类型未识别」与证据来源，不伪装基表
- E8｜/connections｜主动作｜页头动作区｜「维护启用表范围」为该组唯一 primary；本条不做第二 primary
- E9｜/connections｜决定信息｜库内表清单与启用区｜可见对象名、对象类型、证据来源、列数、失败原因与重试入口

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 闭口层级

- 层级：功能合同
- 本条承诺：在只读边界内，把「视图／物化视图」提升为发现、结构、启用、类型元数据与取数共用的显式对象类型，并保证「未知不折叠、缺失有证据」：第一梯队五类连接（MySQL、PostgreSQL、SQL Server、SQLite、Doris／SelectDB 外部 Catalog）在各自已证实的能力范围内可被正确发现、读取结构与启用；无法判定时输出 `UNKNOWN` 与证据来源，不得谎报 `BASE TABLE`；持续感知、结构读取与连接存在性检查按「存在／不存在／未知」三态处理，不得用告警掩盖真实删除。
- 本条出口：SC-01–SC-12（设计期；自动化、隔离 Docker 与前台浏览器验证在 S3 后按 Plan 执行）。
- 不在本条出口：第二梯队「可选类型改造」（ClickHouse、DuckDB、Oracle、Amazon Athena、Hive 直连、Doris／StarRocks 原生异步 MV 的类型改造；其必要不退化回归仍在出口内）；任何写库／DDL／`REFRESH MATERIALIZED VIEW`；物化视图强制刷新与新鲜度保证；跨源联邦查询；行权限／字段围栏／发布权威合同的语义变更；`webui/src/**` 除 SC-12 四文件最小 UI 白名单（`types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`）以外的任何改动（含 `EditConnectionDialog.tsx` 与导航 IA）；客户现场冒烟。
- 上线关系：本条收口不表示可上线。

## 1. 事实与证据等级

> 证据等级：**A＝源码已证实**（给出文件与行号）；**B＝隔离环境已实测**（须附跑次）；**C＝未核实**（禁止写成现值）。截至 v1.4：自动化单测与本地 SQLite 集成已通过；**2026-12-21 T0 PostgreSQL 补跑已取得 B 级证据**（隔离 Docker 活库：`VIEW`／已填充 `MATERIALIZED VIEW`／`WITH NO DATA` 物化视图的发现、结构读取、启用主路径、类型 sidecar 与确认缺失探测，见 [T0 PostgreSQL 活库验证报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md)）；**同日 SC-03 `unknown` 分支补充跑次取得 B 级证据**：`permission_denied`（无 SELECT／无 schema USAGE／PG 错误文本）与 `truncated`（maxObjects／budgetMs／默认 50 对象 10s 预算）实测 PASS，`unknown` 不写 `missing` 事件经 HTTP 端到端复验；v1.4 timeout 补测在隔离 PG `pg_namespace` 排他锁 + `query_timeout_ms:1000` 下取得 `unknown(timeout)` B 级证据（1409ms；修复：新增 `KTX_QUERY_DEADLINE_RE` 识别 KTX 0.16.0 规范文案 `query exceeded Ns`）；MySQL／外部 Catalog 探针经 `ktx sql` 发 `SHOW CREATE TABLE` 被只读守卫拒绝（`SQL contains read/write operation: Show`）→ 恒 `probe_error`，登记 Finding F-1 与 backlog REQ-0298；其余依赖隔离 Docker 活库的 B 级证据（SC-09 外部 Catalog、SQL Server／SQLite 驱动、MySQL 三态）仍为 `BLOCKED`（见 [SC-03 unknown 故障注入报告](../reviews/2026-12-21-req0293-sc03-unknown-fault-injection.md)）。

### 1.1 已发生的手工接入（A）

- `ktx.yaml` 已把 MySQL 视图 `dataforai.kx_vw_balance_sheet_detail`、`kx_vw_cash_flow_statement_detail`、`kx_vw_income_statement_detail` 与 `dataforai.superstore_orders_huadong` 写入 `enabled_tables`。
- `docs/governance/project-overview.md` §5 语义层现状表把它们登记为「视图／manifest 为主」。
- [CIO Demo 华东区域 VIEW 红线豁免记录](../../inbox/cio-demo-huadong-red-line-exception-2026-06-22.md) 明确：该接入是「VIEW-as-pseudo-table」手工变通，「不是给客户的通用产品能力」。
- 结论：**视图在运行时可以查**（A 级：KTX 执行 `SELECT` 不区分对象类型）；缺的是「发现—结构—启用—类型元数据—诊断」的通用对象模型。端到端问数是否已在隔离环境复跑，属 C 级。

### 1.2 代码现状（A 级，`main` @ `290a6324`）

| 环节 | 源码事实（含证据） | 可证明的结论 | 不得外推 |
|---|---|---|---|
| 库内目录计数 | `live-catalog.ts:24-80`：MySQL `table_type='BASE TABLE'`；PostgreSQL `relkind IN ('r','p')`；SQL Server `TABLE_TYPE IN ('BASE TABLE','VIEW')`；ClickHouse `system.tables` 全量计数；DuckDB `('BASE TABLE','VIEW')`；Oracle `all_tables` | 各驱动**当前过滤分支** | 不能据此断言「所有入口必失败」或「端到端可用」 |
| 库内表清单 | `live-tables.ts:86-145` 按驱动取 SQL；`parseTableRows`（`:401`）与 `parseMysqlNameRows`（`:425`）只产出 `BASE TABLE`／`VIEW`；外部 Catalog `parseShowTableNames`（`:389`）只读首列，`:625-630` 固定 `BASE TABLE` | 物化视图无枚举；外部 Catalog 类型丢失 | 不能证明目标 SelectDB 版本支持 `SHOW FULL TABLES` |
| 结构读取 | `schema-structure.ts:498-513`（PostgreSQL `relkind IN ('r','p')`＋`pg_constraint` 主键）、`:845-850`（MySQL 表名）、`:409/416`（SQL Server 含 `VIEW`）、`:467`（ClickHouse）、`:478/485`（DuckDB）；`schema-structure-batch.ts:82`（`BatchRejectionReason` 已有 `ambiguous/unreadable/permission/timeout/too_wide`）、`:129-142`（`tablesSql`／`allTablesSql`） | 过滤分支与既有拒绝原因 | 「失败原因统一为 missing」不成立；端到端未跑 |
| 启用 | `enabled-tables.ts:381-425`：名字规则为 SQLite／DuckDB 裸名，其余 2–3 段（`webui/src/lib/enabled-table-identity.ts:28-31`）；未扫描且此前未启用 → `TABLE_NOT_SCANNED` 硬拒；此前已启用但未扫描 → `ENABLED_TABLE_NOT_SCANNED` 告警 | Manifest 先于启用 | 不能靠「允许告警」替代写入 Manifest |
| 语义层 | `semantic-layer.ts:49` `TABLE_KEYS` 无 `tableType`；`schema-manifest-append.ts:159-163` 用 `TABLE_KEYS` 拒绝未知键；`semantic-manifest-guard.ts:12-45` 只校验 overlay 专属键 | 改 Manifest 会触碰未知键门禁 | KTX 编译对未知键的行为未核实 |
| 明细取数 | `detail-grain.ts:245-274`：有列但无有效 grain → `row_identity_unproven`；无列 → `no_grain`；`mcp-proxy.ts:3388-3406` 分别生成提示，`detail-sync-guidance.ts:9` 的类型集合不含这两个码 | 既有拒绝码合同与提示接线 | 只改 guidance 不足以让专属提示到达公开响应 |
| 持续感知 | `live-table-discovery.ts:452-482` `diffTableLists` 只有 added／missing／columnCountChanged；`:497-510` `computeReconciliation` 只比较名称集合；`:813-830` 另有独立 `missing` 事件写入；事件文件 version 1（`:415`） | 存在独立的删除事件路径 | 只改两个函数不能保证不误发删除事件 |
| 存在性检查 | `webui/server/project.ts:301-304` `PresenceResult` 与 `:2379-2410` `defaultPresenceCheck` 复用 `readLiveTables`；`EditConnectionDialog.tsx:226/239` 展示 `missingEnabledTables` | 列表读取失败 → `not_completed`；名字缺失 → `missing` | 触发频率与全部 UI 路径未核实 |
| 前端类型 | `webui/src/lib/types.ts:328` `tableType: "BASE TABLE" | "VIEW"`；`ConnectionOverview.tsx:520` 读取持续发现状态 | 前后端各声明一份联合 | 不迁移前端类型会导致运行时契约失配（编译是否立即失败未核实） |

### 1.3 未核实清单（C 级，出门前必须补）

1. KTX `ingest`／编译对 Manifest 未知键、旧 Manifest 缺字段、视图扫描的真实行为（本机 `node_modules/@kaelio/ktx` 不可读）。
2. 目标 SelectDB／Doris 2.0.14 对 `SHOW FULL TABLES FROM catalog.db`、`SHOW CREATE TABLE`、`DESC` 的支持、返回列、权限与耗时。
3. PostgreSQL 物化视图（`relkind='m'`）在目标版本只读账号下的列读取、空值与类型映射。
4. 各部署实际加载的 SQLite 运行库版本（本地依赖头文件为 3.53.2，不等于部署版本）。
5. Doris／StarRocks 原生异步物化视图的可直接 `SELECT` 版本边界。
6. `webui/src/lib/types.ts` 迁移后前端构建是否立即失败，以及 `ConnectionOverview.tsx:520` 的消费者是否依赖旧联合。
7. **错误码可达性**：第一梯队原生 MySQL／PostgreSQL／SQL Server 探测走 `ktx sql` CLI（`ktx.ts:298-308` 只回传 `exitCode`＋`stderr` 文本），数字型 vendor 错误码（1146／1044／1142）是否稳定出现在 stderr 文本未核实；外部 Catalog 通道走 `mysql2`（`catalog-show.ts:3`）可取 `err.errno`，但 Doris／SelectDB 对 1044／1142 的映射未验证。
8. **MySQL 权限隐藏对象的真实错误码**：账号仅被授予同 schema 其它对象、对目标对象无权限时，`SHOW CREATE TABLE` 返回 1146 还是 1142 未实证；该经验前提决定「对照成功」能否推出 `missing`，必须在 T0 用隔离夹具取 B 级证据。

## 2. 梯队与范围

| 梯队 | 连接类型 | 本期承诺 | 出口 |
|---|---|---|---|
| **第一梯队** | MySQL、PostgreSQL、SQL Server、SQLite、Doris／SelectDB 外部 Catalog（`catalog.database`） | 视图与物化视图（按引擎对象模型）的发现、结构、启用主路径、类型证据、聚合与明细一致性 | SC-01–SC-11 |
| **第二梯队·必要不退化** | ClickHouse、DuckDB、Oracle、Amazon Athena、Hive 直连、Doris／StarRocks 原生异步 MV | 既有行为不因第一梯队改动回归 | SC-10 |
| **第二梯队·可选类型改造** | 同上 | 只做排期登记；**不在本期出口** | 另立 Spec |

> MySQL 与 SQLite 没有物化视图对象；「物化视图」在第一梯队只对 PostgreSQL（`relkind='m'`）、SQL Server（索引视图归 `VIEW`）与外部 Catalog（Hive MV 以表／视图出现，类型可能不可判定）有意义。该事实必须写进支持矩阵，不得用「已支持」笼统带过。

## 3. 关键设计（v1.0 终稿）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 类型模型（含 UNKNOWN）** | 新增 `ObjectType = "BASE TABLE" \| "VIEW" \| "MATERIALIZED VIEW" \| "UNKNOWN"`，`tableType` 联合同步扩展；新增 `objectTypeEvidence = { source: "catalog" \| "ddl" \| "runtime_probe" \| "unknown"; confidence: "high" \| "low"; observedAt: string; detail?: string }`。**禁止把 `UNKNOWN` 折叠为 `BASE TABLE`**；`detail` 仅机器可读（如 `sqlite:virtual`） | 前端改动严格限定于 SC-12 四文件最小 UI 白名单（`types.ts`／`prepareSchemaStructure.ts`／`SchemaDiscoveryCells.tsx`／`ConnectionOverview.tsx`）；其余页面、组件（含 `EditConnectionDialog.tsx`）与导航 IA 归后续 UI 增量。必须逐消费者列出 `tableType !== "VIEW"` 的穷举分支改造，并补 `continuous-discovery.test.ts:488`、`live-tables.test.ts:147` 的迁移与前端构建门禁 |
| **D2 发现层按驱动扩白名单** | ① MySQL：`table_type IN ('BASE TABLE','VIEW')`（无 MV）；② PostgreSQL：`relkind IN ('r','p','v','m')`，映射 `r/p→BASE TABLE`、`v→VIEW`、`m→MATERIALIZED VIEW`；③ SQL Server：保持 `TABLE_TYPE IN ('BASE TABLE','VIEW')`，索引视图归 `VIEW`；④ SQLite：`sqlite_master type IN ('table','view')`，SQLite ≥3.37 优先 `pragma_table_list` 区分 `table`／`view`／`virtual`／`shadow`，不可判 → `UNKNOWN`＋`detail`；⑤ 外部 Catalog：**条件性**，见 D4 | 四层（`live-catalog.ts`、`live-tables.ts`、`schema-structure.ts`、`schema-structure-batch.ts`）必须由同一 `objectTypeWhitelist` 派生；沿用 `assertSchemaIdent` 与字面量白名单，不引入参数占位符 |
| **D3 存在性三态** | 新增有界只读探测 `probeObjectExistence(connection, schema, table)`，见 §3.1 逐驱动表；返回 `exists`／`missing`／`unknown`，`unknown` 带 `reason ∈ {permission_denied, timeout, truncated, unsupported_protocol, probe_error}`。**只有 `missing` 是充分证据**。结构读取与持续感知必须区分 `exists+type_unsupported`、`missing`、`unknown` 三态，**不得把 `unknown` 映射为 `type_unsupported`** | 批量预算：单次调用最多 50 个对象、并发 1、整批总时限 10s、单语句 8s；外部 Catalog 每个刷新周期只允许一次 schema 级 `SHOW TABLES` 列表复用，禁止逐对象 `SHOW`；超预算即 `unknown(truncated)` |
| **D4 外部 Catalog 条件性承诺** | `SHOW FULL TABLES FROM catalog.db` 作为**验证门禁**：S3 T0 在目标版本用只读账号做有界探测并留证；支持则返回真实类型；不支持则回退 `SHOW TABLES` 且 `objectType=UNKNOWN`＋`source=unknown`；**禁止用 `DESC` 或列形状推断类型**。逐对象 DDL 探测仅作最后手段，受 D3 预算约束 | 未取得 B 级证据前，支持矩阵只能写 `gated`；不得写「已支持」 |
| **D5 类型元数据 sidecar（不写 Manifest）** | 类型元数据落 `.ktx-ui/object-types.json`：`{ version: 1, entries: { [connectionId]: { [schema]: { generation, observedAt, tables: { [table]: { objectType, evidence } } } } } }`。写路径：在 Lucy 单实例单进程边界内使用独立的 per-root 异步写锁（`withSidecarWriteLock`，避免复用 `withKtxYamlWriteLock` 触发无关的 `sharedConnectionCapabilitySnapshotRegistry.invalidate("*")` 副作用），并限定 sidecar 写仅限单写者进程；临时文件 0600 → `rename` 原子替换；发现刷新以探测启动时间戳（`startedAt`）作为单调 `generation` 传入，generation 更早的迟到写入直接丢弃；读路径：损坏／JSON 解析失败 → 返回 `UNKNOWN` 并写 admin 告警，不抛到主路径；`observedAt` 超过 24h 或 generation 与预期不一致即判过期，读取返回 `UNKNOWN` 并在下一次成功刷新时重建该 connection×schema 条目 | **不写 Schema Manifest**，不触碰 `TABLE_KEYS`；`.ktx-ui/` 已在 `.gitignore:85` 忽略；必须补多连接并发、损坏、过期、迟到写入测试；sidecar 缺失视为 `UNKNOWN`，不得默认基表 |
| **D6 启用主路径** | 唯一可执行主路径：发现 → 结构读取（`previewSchemaStructure`）→ **受控写入 Manifest**（`POST /api/catalog/assets/upload` 受控上传，或 `POST /api/schema-manifests/:conn/:schema/tables` 且必须显式 `dryRun:false`）→ `POST /api/catalog/reload` → 写 `enabled_tables` → 发布 → 纯 MCP 问数。`TABLE_NOT_SCANNED` 是设计行为，**不取消**；SC-04 必须分别验证「新增对象硬拒」「既有对象告警」「写入 Manifest 后成功」。若某驱动只能人工编写 Manifest，则明确称「手工主路径」并给出权限、步骤与验收。**幂等／覆盖语义**：append 端点为 create-only（`schema-manifest-append.ts:2`），重复追加返回 `TABLE_ALREADY_EXISTS`（`:55`）；视图列结构变化需重写时，必须改用 PUT 全量 Manifest 端点，不得假设 append 可覆盖 | 按驱动名字规则：SQLite／DuckDB 裸名，其余 2–3 段；不得用告警替代 Manifest；KTX `ingest` 扫描行为属 C 级，**不得作为主路径依赖** |
| **D7 明细取数** | 沿用既有拒绝码：有列但无有效 grain → `row_identity_unproven`；无列 → `no_grain`。类型证据传递链：sidecar → `detail-grain.ts` 判定 → `mcp-proxy.ts:3388-3406` 生成 hint → 公开信封 `detail_true_rows_unavailable`（`mcp-proxy.ts:9391`）。仅当 `objectType` **已知**为 `VIEW`／`MATERIALIZED VIEW` 时追加视图专属 next step；`UNKNOWN` 使用通用文案。物化视图披露 `freshness: unknown` | 不改行权限与字段围栏；不把类型未知当成视图；不改公开原因合同；必须分别断言两个拒绝码 × 已知视图／`UNKNOWN` |
| **D8 误报消除（三态 + 事件兼容）** | `ReconciliationState` 保持既有四个数组（`discoveredInLibrary`／`missingInManifest`／`missingInEnabled`／`notInLibrary`）**不变**，新增可选 `objectStates: Record<string, { state: "exists" \| "missing" \| "unknown"; reason?: string }>`；事件文件保持 `version: 1`，新增可选 `objectStates`；**`missing` 事件、`diffTableLists` 的 `missing` 与 `notInLibrary` 只在存在性探测确认不存在时产生**（`diffTableLists` 与 `computeReconciliation` 保持同步纯函数契约，由异步协调层 `reconcileConnection` 先执行 `probeObjectExistence` 后传入已确认状态或后过滤）；`unknown` 不进入这些数组、不写事件，改由 `objectStates` 与 `unknownObjects` 呈现，前端不得把 `unknown` 显示为删除。`unknownObjects: Array<{ table: string; reason: string }>` 由 `live-table-discovery.ts` 生产、经 API 透出；列表行中 `UNKNOWN` 对象由 `SchemaDiscoveryCells.tsx` 渲染为「类型未识别」并通过 `title`／`data-evidence-source` 呈现证据来源。**连接存在性检查**：`PresenceResult`（`project.ts:301-304`）维持既有 `ok`／`missing`／`not_completed` 契约；`defaultPresenceCheck`（`project.ts:2379-2410`）内部经 `readConnections` 解析连接驱动，改为经 `probeObjectExistence` 确认不存在才置 `missing`，名单缺失不再充分，权限／超时／截断降级为 `not_completed` 并附 reason，不新增第四态；`EditConnectionDialog.tsx` 已区分 `not_completed` 与 `missing`，保持现状不改 | 必须盘点 API、前端与持久事件消费者；旧字段兼容；`typeChanged` 移出本期；补混合对象状态、异步探测、旧数据读取回归 |
| **D9 SQLite 虚拟表／shadow** | `sqlite_master.type='table'` 的虚拟表默认 `UNKNOWN`＋`detail="sqlite:virtual"`；`pragma_table_list` 可判时给 `virtual`／`shadow` 的 `detail`；低版本无法判定 → `UNKNOWN`，不得回退基表 | 计数与列表必须同源同过滤；补虚拟表、shadow 表、普通视图三类样本 |
| **D10 第二梯队拆分** | 「必要不退化回归」必须做（SC-10），逐驱动列出现有测试或最小可执行断言；「可选类型改造」只登记、不在本期出口；ClickHouse `MaterializedView` 类型修正归可选改造 | 第二梯队改动须独立评审与证据；环境不可达记 BLOCKED，不得以未执行充当不退化 |
| **D11 `UNKNOWN` 可观测性** | 按连接／原因统计 `UNKNOWN` 占比；窗口 3 次连续刷新；某 Schema 超过 20% 对象为 `UNKNOWN` 且原因非 `permission_denied` 时，写 admin 诊断并把该能力在支持矩阵降级为 `gated`；责任人＝连接 Owner；复核时间＝下一次发布窗口 | 不得用运行时 `UNKNOWN` 替代六级支持状态；必须有用户可理解说明（能力不支持 vs 探测故障） |

### 3.1 逐驱动存在性探测

| 驱动 | 探测 SQL／通道 | 可判 `missing` 条件 | 预算 |
|---|---|---|---|
| MySQL | `SHOW CREATE TABLE schema.table`（只读） | 错误码 1146 才判 `missing`；1044／1142 判 `unknown(permission_denied)`；1049 判 `unknown(unsupported_protocol)`；其余 `unknown(probe_error)`。**零行 `information_schema` 不得作为 `missing` 证据**。`SHOW CREATE TABLE` 返回 1146 时**必须再做一次对照探测**：对同 schema 下一个已知存在的对象（优先连接已启用的表）执行同一探测；若对照也 1146 → `unknown(permission_denied)`。**判 `missing` 的充分条件收窄为**：`SHOW GRANTS` 证明账号具备全局或该 schema 级权限（匹配 `ON *.*`、`ON schema.*` 及反引号等价形式），且 `information_schema.tables` 无该对象，且对照探测成功；若仅有对象级授权（`SHOW GRANTS` 出现 `ON schema.table` 但无全局／schema 级），或存在未展开的 MySQL 8.0 角色授权且无显式全局／schema 级授权，则无法区分「权限隐藏」与「不存在」，判 `unknown(permission_denied)`；**无可用对照对象时不得判 `missing`，一律 `unknown(probe_error)` 并记录原因**。若 `ktx sql` 只回传文本，则按文本回退，且多模式命中优先级沿用 `schema-structure-batch.ts:102-106` 的 `timeout → permission → missing`（权限优先于缺失），避免 `denied`＋`doesn't exist` 复合消息误判 | 单语句 8s，整批 10s |
| PostgreSQL | `pg_class`＋`pg_namespace` 命中行，并查 `has_schema_privilege(n.oid,'USAGE')` 与 `has_table_privilege(c.oid,'SELECT')`；权限判定失败时回退到 `insufficient_privilege` 文本匹配 | `pg_class` 命中且 schema `USAGE` 与 table `SELECT` 均为真 → `exists`；`pg_class` 命中但 `SELECT` 为假 → `unknown(permission_denied)`（对象存在但不可读，不归 `missing`）；无命中且 `n.oid` 存在且 schema `USAGE` 为真 → `missing`；`n.oid IS NULL` 或 schema `USAGE` 为假 → `unknown(permission_denied)`；其余 → `unknown(probe_error)` | 同上 |
| SQL Server | `OBJECT_ID(QUOTENAME(schema)+'.'+QUOTENAME(table))` 结合 Schema 级 `HAS_PERMS_BY_NAME(QUOTENAME(schema),'SCHEMA','VIEW DEFINITION')`（注：对象不存在时对象级 `HAS_PERMS_BY_NAME` 恒返回 `NULL`，不可用于判 `missing`）；权限判定失败时回退到 `permission was denied`／`denied` 文本匹配 | `OBJECT_ID` 非 `NULL` → `exists`（若后续读取触发权限错误 → `unknown(permission_denied)`）；`OBJECT_ID` 为 `NULL` 且 Schema 级 `VIEW DEFINITION` 权限为 `1` → `missing`；Schema 级权限为 `0` 或 `NULL` → `unknown(permission_denied)`；其余 `unknown(probe_error)` | 同上 |
| SQLite | `sqlite_master WHERE name=?`（只读打开） | 文件可读且 0 行 → `missing`（单租户文件，无跨账号可见性） | 单语句 3s |
| 外部 Catalog | 复用本刷新周期 schema 级 `SHOW TABLES` 结果集做成员判定；不在结果集时再用 `SHOW CREATE TABLE` 错误码复核 | 结果集非截断且不在其中，且 `SHOW CREATE TABLE` 为 1146 → `missing`；1044／1142 → `unknown(permission_denied)`；结果集截断 → `unknown(truncated)` | 整批 10s，超限 `unknown(truncated)` |
| Oracle／Athena／Hive 直连 | 不在第一梯队；仅第二梯队不退化回归 | 不适用 | 不适用 |

## 核心流程（伪代码）

```text
# 1) 发现：按驱动返回对象类型与证据
function listObjects(connection, schema):
  protocol = resolveWireProtocol(connection)
  sql, parser = tableListSqlFor(protocol, connection, schema)
  rows = runSql(connection, sql, { maxRows: TABLE_LIST_MAX_ROWS })
  entries = parser(rows)                 # objectType, evidence, columnCount
  for e in entries:
    if e.objectType not in {BASE TABLE, VIEW, MATERIALIZED VIEW}: e.objectType = UNKNOWN
  return entries

# 2) 存在性三态（只有 missing 是删除证据）
function probeExistence(connection, schema, table):
  try:
    hit = boundedNameProbe(connection, schema, table)   # 只读、限时、限行；见 §3.1
    return hit ? "exists" : "missing"
  catch PermissionError: return unknown("permission_denied")
  catch TimeoutError:    return unknown("timeout")
  catch Truncated:       return unknown("truncated")
  catch Unsupported:     return unknown("unsupported_protocol")
  catch Other:           return unknown("probe_error")

# 3) 结构：同源白名单 + 三态（不得把 unknown 当 type_unsupported）
function readStructure(connection, schema, tables):
  allowed = objectTypeWhitelist(connection)
  resolved = resolvePhysicalNames(schema, tables, allowed)
  for t in tables:
    if t in resolved: continue
    state = probeExistence(connection, schema, t)
    if state == "missing":            reject(t, reason = "missing")
    else if state == "exists":        reject(t, reason = "type_unsupported")
    else:                             reject(t, reason = "unknown", detail = state.reason)
  return readColumns(resolved)

# 4) 启用：Manifest 先于启用（不取消硬拒）
function enableTables(enabledTables, scannedManifest):
  for name in enabledTables:
    assert isLegalObjectName(name, driver)          # SQLite/DuckDB 裸名；其余 2–3 段
    if name not in scannedManifest: throw TABLE_NOT_SCANNED
  return patchKtxYaml(enabledTables)

# 5) 类型元数据：sidecar，读改写+原子替换，不写 Manifest
function recordObjectTypes(connection, schema, entries, generation):
  withWriteLock(".ktx-ui/object-types.json"):
    current = readSidecar() ?? { version: 1, entries: {} }   # 损坏 -> UNKNOWN + 告警
    conn = current.entries[connectionId] ??= {}
    if conn[schema]?.generation > generation: return   # 迟到写入丢弃
    conn[schema] = { generation, observedAt: now(), tables: indexByTable(entries) }
    writeTemp0600ThenRename(current)

# 6) 取数：聚合直接可用；明细按既有拒绝码
function query(source, mode):
  objectType = readObjectTypes(source).objectType ?? "UNKNOWN"
  if mode == "aggregate": return compileAndRun(source)
  grain = manifestGrain(source) or overlayGrain(source)
  if not grain:
    return objectType in {VIEW, MATERIALIZED VIEW}
      ? deny("row_identity_unproven", nextStep = "视图/物化视图需在 overlay 声明 grain")
      : deny("row_identity_unproven", nextStep = genericDetailGrainHint)
  return compileAndRun(source, orderBy = grain)

# 7) 一致性：三态 + 兼容事件
function reconcile(schema):
  discovered = listObjects(schema)
  for t in manifestTables - discovered.names:
    state = probeExistence(connection, schema, t)
    objectStates.push({ table: t, state: state.state, reason: state.reason })
    if (state == "missing") emitEvent("missing", t)   # unknown 不写事件
  return { ...legacyArrays, objectStates }
```

## 4. 验收标准（SC-01–SC-12）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** 发现口径 | 第一梯队五类连接分别返回视图／物化视图；无法判定时返回 `UNKNOWN` 且带 `objectTypeEvidence.source`；**任何路径不得把 `UNKNOWN` 折叠为 `BASE TABLE`**；库内目录计数与表清单在同一刷新窗口、同一过滤条件、非截断时行数一致 | 单元＋隔离 Docker 集成测试 |
| **SC-02** 结构可读 | 视图列可读；`exists` 且类型未放开 → `type_unsupported`；`missing` → `missing`；`unknown` → `unknown`（不得映射为 `type_unsupported`）；批量读取不整体失败 | 单元＋API 集成测试＋故障注入 |
| **SC-03** 存在性三态 | `missing` 只在探测确认不存在时出现（MySQL 需同时满足 schema 级权限、`information_schema` 无对象、对照探测成功）；权限／超时／截断／协议不支持／无对照对象／仅对象级授权一律 `unknown`，且不触发删除告警；必须覆盖「对象存在但对探测账号不可见且查询成功零行」与「无对照对象」两类夹具 | 单元＋故障注入 |
| **SC-04** 启用主路径 | 新增对象未入 Manifest → `TABLE_NOT_SCANNED` 硬拒；经 `POST /api/catalog/assets/upload` 或 `POST /api/schema-manifests/:conn/:schema/tables`（`dryRun:false`）写入后启用成功；重复追加 → `TABLE_ALREADY_EXISTS` 且列结构变化走 PUT 全量 Manifest；此前已启用但未扫描 → `ENABLED_TABLE_NOT_SCANNED` 告警；按驱动名字规则（SQLite／DuckDB 裸名，其余 2–3 段） | 配置写路径集成测试＋幂等回归 |
| **SC-05** 类型元数据 sidecar | 类型写入 `.ktx-ui/object-types.json`，**不写 Schema Manifest**；读改写锁＋临时 0600＋`rename`；损坏／过期读取为 `UNKNOWN` 并告警；迟到写入按 generation 丢弃；`.gitignore` 边界保持 | 单元＋同连接多 schema／跨连接并发／损坏／过期（24h／generation）／迟到写入测试 |
| **SC-06** 聚合可查 | 视图与物化视图的聚合查询与同名列基表同规则成交；行权限与字段围栏不变 | 纯 MCP＋隔离 Docker |
| **SC-07** 明细可解释 | 有列无有效 grain → `row_identity_unproven`；无列 → `no_grain`；类型证据经 `detail-grain.ts` → `mcp-proxy.ts` hint → 公开 `detail_true_rows_unavailable` 全链可追；仅已知视图／物化视图给视图专属 next step；物化视图披露 `freshness: unknown` | 单元＋纯 MCP |
| **SC-08** 误报消除 | `ReconciliationState` 旧四数组保持兼容，新增 `objectStates` 与 `unknownObjects`；`missing` 事件只在确认不存在时写入，`unknown` 不写事件；`PresenceResult` 的 `missing` 只由确认不存在产生，其余降级 `not_completed`＋reason；事件文件仍为 `version: 1`（新增可选字段）；旧数据可读 | 单元＋持续感知集成＋事件回溯 |
| **SC-09** 外部 Catalog 条件性 | 目标版本 `SHOW FULL TABLES` 验证门禁：支持时返回真实类型；不支持时回退 `SHOW TABLES` 且 `UNKNOWN`；**不得用 `DESC` 推断类型**；schema 级列表单次复用；有界探测超预算 → `unknown(truncated)` | 隔离 Docker（Doris／SelectDB 外部 Catalog）＋B 级跑次 |
| **SC-10** 第二梯队不退化 | 逐驱动列出现有测试或最小可执行断言；ClickHouse／DuckDB 既有视图行为不回退；Oracle／Athena／Hive 直连按原状态；不可达记 BLOCKED；「可选类型改造」仅登记 | 定向回归 |
| **SC-11** 文档一致 | `database-support-matrix.md` 新增对象类型维度（能力状态与运行时对象类型**正交**，含 `UNKNOWN` 回退与 `gated` 口径、责任人、复核时间）；`project-overview.md` §5 标注类型；未核实项按 C 级登记 | 文档评审＋`lint:spec-docs` |
| **SC-12** 前端范围与构建 | 允许的前端文件仅限 `webui/src/lib/types.ts`、`webui/src/lib/prepareSchemaStructure.ts`、`webui/src/components/connections/SchemaDiscoveryCells.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`（对象类型标识、`UNKNOWN`「类型未识别」文案与证据来源提示、持续感知待确认计数；类型筛选控件归 T10 后续 UI 增量）；导航 IA 与其它页面不得改动；前端类型检查与构建通过；`git diff --name-only` 范围检查与 `tsc`／构建门禁并列 | 提交前检查＋前端构建＋评审 |

## 5. SC → 任务 → 证据追踪

| SC | Plan Task | 驱动／对象 | 夹具 | 入口 | 证据 | 失败态 |
|---|---|---|---|---|---|---|
| SC-01 | T1、T2 | 五类连接 × 各自支持的对象类型（MySQL／SQLite 无 MV） | 各驱动冻结样本（隔离 Docker） | 发现 API | 单测＋API 集成报告 | `unknown` 未披露 |
| SC-02 | T3 | 五类连接 | 同 SC-01 | 结构读取 API | 单测＋故障注入报告 | `unknown` 被映射为 `type_unsupported` |
| SC-03 | T3 | 五类连接 | 权限／超时／截断注入 | 存在性探测 | 故障注入报告 | `missing` 无证据 |
| SC-04 | T4 | 五类连接 | 空 Manifest→写入→启用 | 配置写路径 | 集成测试 | 告警替代 Manifest |
| SC-05 | T4 | 五类连接 | sidecar 并发／损坏／过期 | 读取侧 | 单测＋写路径报告 | 写进 Manifest 或丢更新 |
| SC-06 | T5 | 五类连接 | 纯 MCP 会话 | `lucy_query` | MCP 跑次 | 权限回归 |
| SC-07 | T5 | PostgreSQL MV、MySQL 视图 | 明细请求 | `lucy_query` | 拒绝码与提示证据 | 错误码混用或提示未到公开信封 |
| SC-08 | T6 | 五类连接 | 删除／不可见／截断 | 持续感知 | 集成＋事件回溯 | 误发 `missing` 事件 |
| SC-09 | T2、T7 | 外部 Catalog | 目标版本只读账号 | `SHOW FULL TABLES` | B 级跑次 | 谎报类型或逐对象扫描 |
| SC-10 | T8 | 第二梯队 | 既有夹具 | 回归 | 定向回归报告 | 既有行为回退或套话 |
| SC-11 | T7 | 文档 | — | — | 评审记录 | 文档漂移 |
| SC-12 | T8、T9 | 前端类型与构建 | — | `tsc`／构建 | 构建记录 | 前端搭车或构建失败 |

## 6. 风险与门禁

- **四层口径分裂**：目录计数、表清单、结构读取、批量结构若不同源，会出现「清单有、读不到」；必须先抽统一白名单再改 SQL。
- **`UNKNOWN` 泛滥**：无法判定时返回 `UNKNOWN` 是正确行为，但需按 D11 监控占比；长期高位应降级支持矩阵，而不是折叠成基表。
- **sidecar 丢更新**：单文件多连接并发必须读改写锁＋generation 比较；否则会覆盖其他条目。
- **物化视图新鲜度**：只读查询不保证实时；必须披露 `freshness: unknown`，不得让用户误以为强一致。
- **权限回归**：任何「放开类型」都不得绕过 `proxy/acl.ts`、行策略与字段围栏。
- **第二梯队搭车**：ClickHouse／Oracle／Athena／Hive 直连改动须单独评审与证据，不得借本批次收口。
- **UI 范围漂移**：前端改动严格限定于 SC-12 四文件最小 UI 白名单（`types.ts`、`prepareSchemaStructure.ts`、`SchemaDiscoveryCells.tsx`、`ConnectionOverview.tsx`）；`EditConnectionDialog.tsx`、其他页面／组件与导航 IA 属后续 UI 增量。
- **现场夹具不可达**：外部 Catalog 现场不可达时，隔离样本须单独标注，不冒充客户现场 PASS。
- **未核实项**：§1.3 任一未清项都会把对应 SC 降为 BLOCKED，不得以静态推断写 PASS。

## 7. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；子面方向不一致时写复合判定并逐面给依据。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | `P1·问数面`：MySQL／PostgreSQL 视图只能靠人工预置，缺失时无法问数；`P1·报告面`：Live Report 固定 URL 消费路径不受本次变更影响 | `P1·问数面`：受支持视图可被发现与启用，聚合问数直接可用，明细按 grain 规则给出视图专属引导且物化视图披露 `freshness: unknown`；`P1·报告面`：行为不变 | `P1·问数面 ↑／P1·报告面 ＝` | SC-01、SC-06、SC-07；`P1·报告面` 未触碰 Live Report 路径（`webui/src/pages/reports/` 零改动） | — |
| P2 治理方 | `P2·语义口径面`：视图与表无类型区分，持续感知误报「表被删除」；`P2·权限授权面`：角色／ACL／行策略配置路径不受本次变更影响 | `P2·语义口径面`：库内表清单可见对象类型与「类型未识别」证据来源，存在性三态消除误报；`P2·权限授权面`：行为不变 | `P2·语义口径面 ↑／P2·权限授权面 ＝` | SC-01、SC-05、SC-08、SC-12；`P2·权限授权面` 未改 `access.yaml`、`proxy/acl.ts` 与行策略路径 | — |
| P3 运维方 | `P3·运行观察面`：结构读取失败只报「没有读到字段」，需猜是视图还是权限问题；`P3·交付运维面`：部署／升级／出包流程不受本次变更影响 | `P3·运行观察面`：失败原因区分 `missing`／`type_unsupported`／`unknown`，日志与诊断可区分探测故障；`P3·交付运维面`：部署与升级流程不变（新增 `.ktx-ui/object-types.json` 为本地可重建 sidecar，损坏／缺失自动回退 `UNKNOWN`） | `P3·运行观察面 ↑／P3·交付运维面 ＝` | SC-02、SC-03、SC-05、SC-09；`P3·交付运维面` 未改 `deploy/`、升级脚本与出包 SOP | — |
| P4 管理层 | 管理层直接消费的概览、审计摘要与业务指标口径路径未触碰 | 行为不变（仅在仓库内部治理文档 `database-support-matrix.md` 补充对象类型能力边界，不改管理层消费面） | `＝` | SC-11；未触碰概览／审计摘要／报表路径（仅改治理文档 `docs/governance/database-support-matrix.md`） | — |

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「连接」「Schema」「库内表清单」「启用表范围」「Schema Manifest」「overlay」「物化视图」等既有术语；`objectType`／`objectTypeEvidence` 为内部机器字段，展示时须加翻译防御）。

## 9. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-21 | 首稿起草（S1）：基于 `main` @ `290a6324` 只读代码调研，冻结第一梯队五类连接的视图／物化视图对象模型、发现与结构白名单、误报消除、语义类型记录、取数与文案边界，以及第二梯队排期规则；未获终稿确权与开发授权。 |
| v0.2-draft | 2026-12-21 | 吸收第 1 轮评审 F01–F10：存在性三态、Manifest 主路径、类型 sidecar、`UNKNOWN`、外部 Catalog 条件性、明细拒绝码、UI 范围守卫、证据等级、第二梯队拆分。 |
| v0.3-draft | 2026-12-21 | 吸收第 2 轮评审 N1–N11：① 删除交互合同豁免，补交互合同／元素清单／交互评审与真实浏览器验证；② 结构伪代码区分 `unknown` 与 `type_unsupported`；③ 补逐驱动存在性探测表与预算；④ 补 Manifest→启用的可执行主路径；⑤ 补 sidecar 读改写锁／原子替换／generation／损坏恢复；⑥ 补明细类型证据全链；⑦ 补持续发现事件兼容与 `missing`/`unknown` 规则；⑧ 明确前端仅允许 `types.ts` 纯类型迁移并加构建门禁；⑨ 补 `UNKNOWN` 可观测性、支持矩阵正交口径与第二梯队可证伪断言；⑩ 修复需求正文 Markdown。 |
| v0.4-draft | 2026-12-21 | 吸收第 3 轮评审 B1–B5：① 存在性探测改为错误码／权限判定，零行不再作为 `missing` 证据；② `diff.missing`／`notInLibrary` 只由确认 `missing` 产生，`unknown` 走 `objectStates`；③ 交互合同所需最小前端实现纳入范围（`types.ts`／`prepareSchemaStructure.ts`／`SchemaDiscoveryCells.tsx`／`ConnectionOverview.tsx`）；④ 主路径改用真实端点 `POST /api/catalog/assets/upload` 与 `POST /api/schema-manifests/:conn/:schema/tables`（`dryRun:false`）；⑤ sidecar 统一 `entries[connectionId][schema]` 并补 24h／generation 过期判据；⑥ 补不可见对象、多 schema 并发、迟到写与过期测试。 |
| v0.5-draft | 2026-12-21 | 吸收 Kimi Code CLI 第 4 轮评审 R-01–R-06：① 补错误码可达性 C 级第 7 项与文本回退；② 定义 `unknownObjects` 与 `PresenceResult` 三态接入；③ sidecar 同进程锁／跨进程文件锁与 capability invalidate 副作用；④ 冻结 append create-only 幂等语义与 PUT 全量重写；⑤ Q1–Q6 转正时点；⑥ 校准两处行号。 |
| v0.6-draft | 2026-12-21 | 吸收 Kimi Code CLI 第 5 轮评审 N1–N5：① MySQL 1146 加「对照探测」二步判定，避免权限不足误判 `missing`；② `defaultPresenceCheck` 接线到 `probeObjectExistence`，T0 BLOCKED 映射补 SC-04；③ 文本回退优先级冻结为 timeout→permission→missing；④ 校准 `PresenceResult` 与 `enabled-table-identity.ts` 路径；⑤ 统一 v0.6 版本标签与修订记录时序。 |
| v0.7-draft | 2026-12-21 | 吸收 Kimi Code CLI 第 6 轮评审 F-01–F-02：① 冻结「无可用对照对象不得判 `missing`」；② MySQL 判 `missing` 收窄为「schema 级权限＋`information_schema` 无对象＋对照成功」，仅对象级授权或无对照对象判 `unknown`；③ T0 增列「权限隐藏对象真实错误码」取证项。 |
| v0.8-draft | 2026-12-21 | 吸收第 7 轮独立设计评审 G-01–G-07：① 统一全文前端范围为 SC-12 四文件最小 UI 白名单（`EditConnectionDialog.tsx` 保持现状）；② 修正 SQL Server 存在性探测改用 Schema 级 `VIEW DEFINITION` 权限（修复对象级 `HAS_PERMS_BY_NAME` 恒为 `NULL` 的不可能分支）；③ 补齐 PostgreSQL 无 `SELECT` 权限与 `n.oid IS NULL` 分支；④ MySQL `SHOW GRANTS` 补充 `ON *.*`、反引号及 MySQL 8.0 角色授权保守回退；⑤ 明确 `defaultPresenceCheck` 驱动传参／解析与 `diffTableLists` 纯函数边界；⑥ 完成 Q1–Q6 设计态评审并校正修订记录时序与评审链接。 |
| v1.0 | 2026-12-21 | 委托人确认定稿（S2 终稿确权）并明示授权启动开发（S3）、CR 与 Docker 验证。 |
| v1.2 | 2026-12-21 | 追加 T0 补跑证据：PostgreSQL 活库 B 级跑次 PASS（SC-01/02/04/05 与 SC-03 确认缺失分支，见 [T0 PostgreSQL 活库验证报告](../reviews/2026-12-21-req0293-t0-pg-live-verification.md)）；SC-09 与其余驱动仍 `BLOCKED`；未改任何契约条款。 |
| v1.3 | 2026-12-21 | 追加 SC-03 `unknown` 分支首轮故障注入补测证据（`permission_denied` 三子路径、`truncated` 三子路径与 HTTP 端到端 PASS；`timeout` 当时仅证不折叠为 `missing`）；未改契约条款。 |
| v1.4 | 2026-12-21 | 追加 timeout 分支补测（经授权的最小探针超时识别修复 `KTX_QUERY_DEADLINE_RE`；PG 驱动 `unknown(timeout)` B 级 PASS，1409ms）与 Finding F-1（MySQL／外部 Catalog `SHOW CREATE TABLE` 经 `ktx sql` 被只读守卫拒绝，登记 backlog REQ-0298，未改代码）；SC-09 与其余驱动仍 `BLOCKED`；未改契约条款。 |
| v1.1 | 2026-12-21 | 吸收 `f014b944` 合入后 Spec 套件审阅整改：① 阶段由 `S3` 推进至 `S4`（回链 `cr-and-verify.md`，标注 T0 Docker 活库 `BLOCKED` 与 T9 浏览器未执行）；② 补齐 §7 受影响画像 6 列模板与子面复合判定；③ 对齐 D5 独立写锁与 `startedAt` generation、D8 `objectStates` 字典形态、SC-12 收敛类型筛选至 T10；④ 清理 S1 草案残留措辞。 |
