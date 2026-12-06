# REQ-0115（ClickHouse / DuckDB 分析型连接器开放与 `verified` 认证）独立对抗审阅与优化记录

**修订后可交终稿确权**（R1 基于 `v0.2-draft` 初评：**退回修订**，闭合 F-01–F-12 升 `v0.3-draft`；R2 独立对抗审阅基于 `v0.3-draft`：**退回修订**，闭合 AR-01、AR-03–AR-10 升 `v0.4-draft`，AR-02 历史提交拆分留作 `git push` 前工程卫生动作）。

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0115（ClickHouse / DuckDB 分析型连接器开放与 `verified` 认证）独立对抗审阅与优化记录 |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-06 |
| 委托人 | zhangxingchen |
| 目标套件 | [Spec v0.4-draft](../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) · [Plan v0.4-draft](../plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md) · [UAT-SUITE-ANALYTICAL-CONNECTORS](../qa/uat/suites/analytical-connectors-full-loop/suite.md) |
| 标杆与依据 | [REQ-0191 SQLite Spec v0.3](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) · [REQ-0191 交叉评审](2026-12-05-req0191-sqlite-connection-cross-review.md) · [`database-support-matrix.md`](../governance/database-support-matrix.md) · 现行 `webui/server/**` 与 `webui/src/**` 源码 |
| 适用范围 | 核验 `REQ-0115` 套件技术假设、安全边界、源码契约与门禁一致性，并将 R1（F-01–F-12）与 R2（AR-01、AR-03–AR-10）已核实发现回写为 `v0.4-draft`（保持 `S1`）。本报告不构成终稿确权（S2）、开发授权（S3）、UAT PASS 或可上线结论 |
| 输出位置 | `docs/reviews/2026-12-06-req0115-analytical-connectors-cross-review.md` |

---

## 1. 发现总表（F-01–F-12）

| ID | 严重度 | 位置 | 源码事实与问题 | 优化处置 | 是否已回写 `v0.3-draft` |
|---|---|---|---|---|---|
| F-01 | 阻塞 | Spec D3 / SC-09 / `ANA-07`；`webui/server/proxy/acl.ts` L5674–5694、`sqlite-readonly-guard.ts` L136–161 | **纯 `SELECT` 存在本地文件读取 / SSRF / 写文件穿透缺口。** `v0.2-draft` D3 仅拦写语句首关键字，放行单条 `SELECT`/`WITH`。DuckDB 在 `READ_ONLY` 下仍可通过内置 `read_text`/`read_csv`/`read_parquet`/`read_json`/`glob`/`*_scan` 或表优先 `FROM '/etc/passwd'` 绕过 D2 路径沙箱读取宿主文件；ClickHouse 可在纯 `SELECT` 中调用 `file()`/`url()`/`remote()`/`s3()`/`hdfs()`/`executable()` 或 `SELECT ... INTO OUTFILE` 触发 SSRF 与写文件 | D3、伪代码 §2、`SC-09`、`ANA-07` 与 Plan Task 2 补齐双引擎危险表函数、`FROM '<path>'`、`PIVOT`/`UNPIVOT`/`SUMMARIZE` 与 `INTO OUTFILE` 拦截清单及必测对抗用例 | 是 |
| F-02 | 阻塞 | Spec D4 / Plan Task 3；`webui/package.json` L53–76、`webui/server/ktx.ts` L242–288、`live-catalog.ts` L312–343、`live-tables.ts` L731–773、`schema-structure.ts` L1010–1039 | **元数据发现与读表结构的真实执行通道未锁定。** `webui/package.json` 仅有 `better-sqlite3` 与 `mysql2`，不含 ClickHouse 或 DuckDB 原生驱动。`v0.2-draft` 只写 DuckDB「只读短连接打开并立即关闭」，未决定是引入新原生包（增加双架构构建负担）还是复用 `runSql`（`ktx sql -c <connId> --json`） | D4、伪代码 §2、`SC-04`/`SC-05` 与 Plan Task 3 明确锁定双引擎统一复用 `runSql`（`ktx sql`）走容器内 KTX `0.16.0` 内置驱动，零新增 WebUI 原生依赖，且 DuckDB 子进程退出即释锁；新增窄分支不污染 MySQL/PG SQL 模板 | 是 |
| F-03 | 阻塞 | Spec 实施主体 / D1–D6 / SC-09 / Plan Task 2；`webui/server/proxy/row-policy-capability.ts` L79–92 | **漏改 `row-policy-capability.ts`，Row Policy 能力将被判为 `unknown`。** `CATALOG_CAPABLE_DRIVERS` 仅列 12 个驱动/别名，不含 `clickhouse` 与 `duckdb`，导致 `resolveSchemaManifestCatalogCapability` 返回 `adapter_unknown:driver_not_supported:<driver>` | Spec 实施主体、D1、`SC-09`、`ANA-07` 与 Plan Task 2 显式纳入 `row-policy-capability.ts` 白名单扩充与 `proven` 验收断言 | 是 |
| F-04 | 阻塞 | Spec D1 / 伪代码 §2 / Plan Task 2；`webui/server/project.ts` L535–538、L1789、L1928–1938、L2324、L2753；`webui/server/index.ts` L2481、L2516、L2640、L2661–2663、L3093 | **`ktx.yaml` 字段名、密码/TLS 契约与路由层源码存在多处冲突与漏列。** ① 伪代码写 `user`/`passwordFile`，现行 `project.ts` 写 `username`/`password: file:...`；② `index.ts` 独立维护一份 `VALID_CREATE_DRIVERS`、`skipsHost` 与 `body.path` 路由分发，且 `POST /api/connections/probe` 强制非 `sqlite`/`athena` 必须非空密码，而 `v0.2-draft` Plan 误写 `webui/server/routes/` 且未列 `index.ts`；③ `updateConnectionEndpoint` 仅拒 `sqlite`/`athena`，`updateSqliteConnectionPath` 仅放行 `sqlite` | 修正伪代码键名为 `username`/`password: file:...`；Spec 实施主体与 Plan Task 2 显式列入 `webui/server/index.ts` 及 `project.ts` 两编辑函数改造；Task 1 锁定 KTX `0.16.0` 字段映射（含 `protocol`/`tls` 与 DuckDB `path` vs `database`）；夹具 ClickHouse 配置显式非空密码 | 是 |
| F-05 | 高 | Spec D3 / SC-01 / `ANA-01`；`webui/server/sqlite-path-guard.ts` L27–35 | **配置层强制只读拒绝码未钉死。** `v0.2-draft` D3 写「`READONLY_REQUIRED`（或引擎特定子码 `CLICKHOUSE_READONLY_REQUIRED`／`DUCKDB_READONLY_REQUIRED`）」，`SC-01` 与 `ANA-01` 仅写 `400` | 对标 `SQLITE_READONLY_REQUIRED` 取消「或」字歧义，唯一钉死 `400 CLICKHOUSE_READONLY_REQUIRED` 与 `400 DUCKDB_READONLY_REQUIRED`，同步回填 `SC-01`、`ANA-01` 与 Terminology Compliance | 是 |
| F-06 | 高 | Spec D4 / SC-06 / Plan Task 3；`webui/server/proxy/acl.ts` L1578–1585、`enabled-tables.ts` L310–321 & L391–401、`schema-structure.ts` L218、`admin/live-discovery.ts` L292–323、`project.ts` L2196–2241（`defaultPresenceCheck`） | **DuckDB 物理表名若实测为裸表名，未给出与 `acl.ts` 防死锁的 5 文件联动清单。** `isInEnabledTableRange` 做严格等值比对，现行 5 处代码只特判了 `sqlite` | D4 与 Plan Task 3 拆出明确冻结双分支（分支 A `main.<table>` vs 分支 B 裸表名），分支 B 强制同步联动上述 5 处文件（`project.ts` 实为 `defaultPresenceCheck`）并核验 `semantic-query-bind.ts` L1/L2 无误报 | 是 |
| F-07 | 高 | Spec D4 / SC-05 / `ANA-05`；`webui/server/schema-structure.ts` L45–89 & L185–191 | **`mapColumnType` 会把 ClickHouse 包装类型与分析型数值/时间列误降级为 `string`。** 现行 `replace(/\([^)]*\)/g, "")` 会把 `Nullable(Int64)` 剥为 `nullable`、`LowCardinality(String)` 剥为 `lowcardinality`，且词表缺少 `Int64`/`UInt64`/`Float64`/`Decimal64`/`DateTime64`/`Date32`/`HUGEINT`/`UBIGINT`/`TIMESTAMP_S` | D4、`SC-05`、`ANA-05` 与 Plan Task 3 补齐 `Nullable(...)`/`LowCardinality(...)` 递归解包与双引擎分析型基础类型词表扩充 | 是 |
| F-08 | 高 | Spec D1 / SC-11 / Plan Task 4；`CreateConnectionDrawer.tsx` L55、`Step1ConnectDb.tsx` L82、`EditConnectionDialog.tsx` L65、`ConnectionOverview.tsx` L97 & L1278–1283 | **前端 4 组件硬编码 `driver === "sqlite"`，未区分「文件型」与「强制只读」。** 例如 `ConnectionOverview.tsx` 仅 `sqlite` 判 `!conn.database`，会导致 DuckDB 编辑入口因 `!conn.host` 被永久禁用；ClickHouse 属网络型但须锁定只读 | D1、`SC-11`、`ANA-03` 与 Plan Task 4 拆出 `isFileBased`（`sqlite`/`duckdb`）与 `enforcedReadOnly`（`sqlite`/`duckdb`/`clickhouse`）两个正交能力标志 | 是 |
| F-09 | 中 | Spec D2 / SC-02 / `ANA-01`；`webui/server/sqlite-path-guard.ts` L66–137 | **DuckDB 路径沙箱边界与环境变量回退语义含糊。** 未说明 `LUCY_DUCKDB_ALLOWED_DIRS` 与 `LUCY_SQLITE_ALLOWED_DIRS` 是否互相回退，漏列 `LUCY_AUDIT_DB`、空字节 `\0`、URI 协议与悬空符号链接禁令 | D2、`SC-02` 与 `ANA-01` 明确 `LUCY_DUCKDB_ALLOWED_DIRS` 独立生效（默认 `db`/`data`），补齐 `LUCY_AUDIT_DB`、空字节、URI 协议与悬空符号链接拒绝规则 | 是 |
| F-10 | 中 | Spec D4 / SC-04 / `ANA-04` | **视图与系统表口径未写透。** 未明文约定视图「列入表清单、默认不自动启用」，ClickHouse 未明文排除临时表（`is_temporary = 0`） | D4、`SC-04`、`ANA-04` 与 Plan Task 3 明确两引擎视图默认不自动启用、ClickHouse 排除临时表与系统库 | 是 |
| F-11 | 中 | Spec D5 / `suite.md` | **冻结样本未给字面 DDL 与精确列名/类型。** 仅有行数与金额真值，无法在建表时顺带打假 ClickHouse `Nullable`/`LowCardinality`/`Decimal64` 列类型映射 | D5、`suite.md` 与 Plan Task 5 补齐 ClickHouse（`analytics_demo`）与 DuckDB（`main`）精确建表 DDL | 是 |
| F-12 | 低 | Spec 交互评审 Q1–Q6；`15-components-overlay.md`、`10-components-button.md`、`00-product-terminology-standard.md` | **交互评审 Q1–Q6 全为「未评」，不能直接送终稿确权（S2）。** | 逐项对照设计系统与术语标准完成 Q1–Q6 真实评审并收口为「通过（附条款依据）」 | 是 |

---

## 2. A1–A10 逐项源码核验记录

### A1. KTX 驱动与参数映射一致性
- **源码证据**：
  - `webui/src/lib/connectionId.ts` L39–132：`DATABASE_TYPES` 现含 8 项（`mysql`/`postgres`/`starrocks`/`doris`/`sqlserver`/`oracle`/`sqlite`/`athena`），尚无 `clickhouse`/`duckdb`。
  - `webui/server/project.ts` L534–538（`readProject`）与 L1928–1938（`connectionCreateMutatorFactory`）：当前仅 `driver === "sqlite"` 做 `input.database ↔ ktx.yaml path` 映射；网络型写 `username` 与 `password: file:...`，非 `user`/`passwordFile`。
  - `webui/server/index.ts` L2481、L2513–2537、L2637–2664：独立维护一份 `VALID_CREATE_DRIVERS` 与 `skipsHost`，且 `POST /api/connections/probe` 对非 `sqlite`/`athena` 强制非空密码（L2661–2663）。
- **KTX 内部包状态**：本机工作区未安装 `node_modules/@kaelio/ktx`（`webui/node_modules/@kaelio/ktx` 亦不存在），**`@kaelio/ktx@0.16.0` `dist/connectors/clickhouse` 与 `dist/connectors/duckdb` 构造字段、TLS 键名、原生依赖与 `readonly` 标志标注为「未核实，待 Task 1 隔离容器实测锁定」**。
- **结论**：已通过 F-04 修正伪代码与必改文件清单，并在 Plan Task 1 锁定实测前置项。

### A2. DuckDB 物理表名与 `enabled_tables` 契约防死锁
- **源码证据**：
  - `webui/server/proxy/acl.ts` L1578–1585：`isInEnabledTableRange` 执行 `enabled.has(normalizeRef(entry.physicalTable))` 严格等值匹配。
  - `webui/server/enabled-tables.ts` L310–321（`removeSchemaFromConnectionNode`）与 L391–401（`validateEnabledTables`）：仅对 `sqlite` 放行裸表名，其余一律校验 `ENABLED_TABLE_NAME_RE`（`webui/src/lib/enabled-table-identity.ts` L31，两段或三段名）。
  - `webui/server/schema-structure.ts` L218、`webui/server/admin/live-discovery.ts` L292–323、`webui/server/project.ts` L2201–2241：3 处同样仅特判 `sqlite`。
  - `webui/server/semantic-query-bind.ts` L152–172、L219–236、L296–305：L1 仅对 `sqlserver`/`doris` 做段数告警，L2 用 `physical.schema` 调 `readLiveTables` 并按裸名 `physical.tableName` 核对。
- **结论**：已通过 F-06 在 D4 写入分支 A（`main.<table>`）与分支 B（裸表名 + 5 文件强制联动）冻结方案，消除死锁风险。

### A3. DuckDB 路径沙箱与相对路径探测
- **源码证据**：`webui/server/sqlite-path-guard.ts` L17–159 已完整实现实路径空间比对、悬空符号链接拒绝（L66–72）、空字节与 URI 协议拦截（L111–116）、`LUCY_AUDIT_DB` 与敏感目录禁止（L129–146）、`persistedPath` 与 `probeAbsolutePath` 分离返回（L158）。
- **结论**：已通过 F-09 明确 `LUCY_DUCKDB_ALLOWED_DIRS` 独立生效（不隐式继承 `LUCY_SQLITE_ALLOWED_DIRS`）并补齐全部安全禁令。

### A4. 配置层强制只读与错误码钉死 + 前端硬编码排查
- **源码证据**：
  - `webui/server/sqlite-path-guard.ts` L27–35 已钉死 `400 SQLITE_READONLY_REQUIRED`。
  - `webui/src/components/CreateConnectionDrawer.tsx` L55、`Step1ConnectDb.tsx` L82、`EditConnectionDialog.tsx` L65、`ConnectionOverview.tsx` L97 & L1278–1283 均存在 `driver === "sqlite"` 硬编码。
- **结论**：已通过 F-05 唯一钉死 `400 CLICKHOUSE_READONLY_REQUIRED` 与 `400 DUCKDB_READONLY_REQUIRED`，并通过 F-08 将前端逻辑拆为 `isFileBased` 与 `enforcedReadOnly` 正交维度。

### A5. 运行时只读语句守卫防绕过
- **源码证据**：
  - `webui/server/proxy/sqlite-readonly-guard.ts` L28–205 实现注释/字面量剥离（并解包引号标识符以防 `"load_extension"(...)`）、顶层分号切句与 CTE 尾动词校验；但未涵盖 DuckDB 文件扫描表函数或 ClickHouse 危险表函数/`INTO OUTFILE`。
  - `webui/server/proxy/acl.ts` L701–711、L5674–5694 仅挂接 `sqliteRawQueryViolation`。
- **结论**：已通过 F-01 补齐双引擎纯 `SELECT` 穿透旁路拦截清单与必测用例。

### A6. 库内发现与自动读取表结构执行通道
- **源码证据**：
  - `webui/package.json` L53–76 无 ClickHouse/DuckDB 驱动依赖；`Dockerfile` L104 全局安装 `@kaelio/ktx@${KTX_VERSION}`；`webui/server/ktx.ts` L242–288 提供 `runSql`（`ktx sql -c <connId> --json`）。
  - `webui/server/schema-structure.ts` L45–89 & L185–191 的 `mapColumnType` 无法解包 `Nullable(...)`/`LowCardinality(...)` 且缺分析型基础类型。
  - `webui/src/lib/liveCatalogEligibility.ts` L7–34 与 `webui/src/lib/setupAssistant.ts` L472–480 需同步放行 `clickhouse`/`duckdb`。
- **结论**：已通过 F-02 锁定统一复用 `runSql` 零新依赖方案，并通过 F-07 补齐 `mapColumnType` 解包与分析型类型映射。

### A7. Row Policy 与语义绑定兼容性
- **源码证据**：
  - `webui/server/proxy/row-policy-capability.ts` L79–92：`CATALOG_CAPABLE_DRIVERS` 缺失 `clickhouse` 与 `duckdb`。
  - `webui/server/semantic-query-bind.ts` L262–357：依赖 `readLiveTables` 与 `readSchemaColumns` 正常返回，无引擎白名单硬阻塞。
- **结论**：已通过 F-03 补入 `row-policy-capability.ts` 必改点与 `proven` 验收断言。

### A8. 冻结样本与双冒烟防自证循环
- **核验结论**：`v0.2-draft` 的行数/聚合预言与 `ANA-08` 顺序已避开自插自查与循环依赖；已通过 F-11 补齐两引擎精确建表 DDL（ClickHouse 含 `LowCardinality`/`Nullable`/`Decimal64`/`DateTime`）。

### A9. 交互合同、元素清单与交互评审 Q1–Q6
- **核验结论**：对照 `webui/docs/00-product-terminology-standard.md`、`webui/docs/design-system/10-components-button.md` §3 第 8 条与 `15-components-overlay.md` §2–§4，已通过 F-12 将 Q1–Q6 由「未评」全部收口为「通过」，并补齐新增错误码的 `translate="no"` / `notranslate` 登记：
  - **Q1（通过）**：沿用 `/connections` 既有页头「新建连接」入口与卡片行内操作流，切换类型自动带出 ClickHouse 默认端口 `8123` 或 DuckDB 受控目录/扩展名提示，无需前置阅读 Spec。
  - **Q2（通过）**：不改动 `/connections` PageHeader 可见动作数（满足 `10-components-button.md` §3 第 8 条）；新建抽屉「确认创建」、编辑弹窗「保存变更」、读表结构抽屉「保存 Manifest」各自为弹窗内唯一 `primary`，无同组双 `primary`，不改主导航 IA。
  - **Q3（通过）**：空态已写「不适用：沿用既有连接列表空态」；0 条态提示「库内未发现用户表」；错误态按 `15-components-overlay.md` §3 第 5 条在浮层面板内就地展示 `DUCKDB_PATH_FORBIDDEN`／只读拒绝／连通失败原因与修复指引，不只用 Toast。
  - **Q4（通过）**：决定信息覆盖默认端口、受控目录/扩展名、固定「预期只读」、三计数与部分失败 `rejections` 逐表说明，满足 `15-components-overlay.md` §3 第 7 条不静默截断。
  - **Q5（通过）**：全部复用既有 Radix 浮层与 `CreateConnectionDrawer`/`EditConnectionDialog`/`PrepareSchemaStructureDrawer`/`StatusPill` 原语，基准页指向已存在的 `15-components-overlay.md`。
  - **Q6（通过）**：主术语全部复用 `00-product-terminology-standard.md` 已登记词表，新增引擎标识与错误码均已在 Terminology Compliance 登记 `translate="no"` 与 `notranslate` 防御。

### A10. 三件套与台账一致性
- **核验结论**：Spec `SC-01`–`SC-12`、Plan Task 1–5、UAT `ANA-R0`–`ANA-08` 形成 1-to-1 闭环；`backlog/README.md`、`e2e-ledger.md`、`uat/INDEX.md`、`docs/README.md`、`docs/plans/README.md`、`suite-faces.json`、`v0.40.0-scope.md` 与 `lucy-20261204-lucy-0-40-roadmap-progress-checklist.md`（经 `pm:gaps:sync`）均已对齐 `REQ-0115`（`S1`、`v0.4-draft`、`NOT RUN`），无触发 `pm:gaps` 的残留 `gated` 出口句式。

---

## 3. R2 独立对抗审阅发现与闭环（AR-01–AR-10，针对 `v0.3-draft`）

| ID | 严重度 | 源码事实与问题 | 优化处置 | 是否已回写 `v0.4-draft` |
|---|---|---|---|---|
| AR-01 | 阻塞 | `sqlite-readonly-guard.ts` 仅处理 SQLite `''` 转义且把字面量替换为空格，可被 ClickHouse `\'`/`$tag$`、DuckDB `E'...'`/`$$...$$`/嵌套块注释及 Replacement Scan（`SELECT * FROM '/etc/passwd'`）绕过；`schema-structure.ts` `sqlStringLiteral` 未转义 `\` 存在 ClickHouse `per-table` SQLi | D3/D4、伪代码 §2、`SC-05`/`SC-09`、Plan Task 2/3、`ANA-07` 补齐方言词法剥离、字面量占位符 `__STR__` 与 `FROM`/`JOIN __STR__` 拦截，以及 `sqlStringLiteral` 反斜杠转义 | 是 |
| AR-02 | 阻塞 | 历史提交 `0e76538d` 混入了 7 个 `REQ-0196` 文件 | 属 git 提交卫生，无法通过文档修订自动改写历史提交；保留为 `git push` 前的独立拆分/整理动作 | 待 `git push` 前处理 |
| AR-03 | 阻塞 | `webui/server/index.ts` L2847 连接编辑路由实为 **`POST /api/connections/:connId/endpoint`**（非 `PATCH`），且未向 `updateConnectionEndpoint` 透传 `body.readonly`，编辑 ClickHouse 时可绕过只读强制 | Spec D1/D3、伪代码 §2、`SC-03`、Plan Task 2、`ANA-01`/`ANA-03` 统一修正为 `POST` 并要求透传与硬拒 `readonly: false`、强制落盘 `readonly: true` | 是 |
| AR-04 | 高 | ClickHouse `system.columns` 无 `is_nullable` 列（靠 `Nullable(...)` 编码）且主键列为 `is_in_primary_key`（`1`/`0`）；`mapColumnType` 须迭代解包外层 `LowCardinality`/`Nullable` 后再剥离类型参数 | Spec D4、伪代码 §2、`SC-05`、Plan Task 3、`ANA-05` 补齐 `system.columns` 投影表达式与迭代解包顺序 | 是 |
| AR-05 | 高 | `webui/server/model.ts`（`ConnectionInfo.wireProtocol`/`LiveSchemasResponse.wireProtocol`）与 `live-tables.ts`（`LiveTableWireProtocol`）不含 `clickhouse`/`duckdb`，`admin/live-discovery.ts` `readLiveTablesWarm` 仅放行 `mysql`/`postgres`，且 `model.ts` 漏列实施主体 | Spec 实施主体、D1/D4、`SC-04`、Plan Task 2/3、`ANA-04` 纳入 `model.ts` 并扩展 `wireProtocol` 与 `readLiveTablesWarm` | 是 |
| AR-06 | 高 | `withChainEndsWithSelect` 会误杀 ClickHouse 标量 CTE（`WITH expr AS alias SELECT`）与 `EXPLAIN PLAN/SYNTAX/AST SELECT`；两引擎危险表函数黑名单有缺口；`sql_execution` 已由 `ABSOLUTE_DENY_TOOLS` 拦截属死表述；`acl.ts` 提取 `connectionId` 漏查 `"database"` 键 | Spec D3、`SC-09`、Plan Task 2、`ANA-07` 补齐放行规则、扩充两引擎黑名单、移除 `sql_execution` 死表述并要求同步查 `"database"` 键 | 是 |
| AR-07 | 高 | 缺少常驻 KTX MCP 与并发 `ktx sql` 读同一 `.duckdb` 的跨进程锁共存实测；`project.ts` 真实函数名为 `defaultPresenceCheck`（非 `checkEnabledTablesPresence`）且泛化编辑须传第 4 参 `driver: "duckdb"` | Spec D1/D3/D4、`SC-03`/`SC-06`/`SC-07`、Plan Task 1–3、`ANA-R0` 与本记录 F-06 全部修正并补齐锁共存验证 | 是 |
| AR-08 | 中 | `docs/README.md` 与 `docs/plans/README.md` 的 `REQ-0115` 行缺少本评审记录回链 | 已补齐两处索引回链并同步本记录 A10 | 是 |
| AR-09 | 中 | `orders` 样本 `amount` 全为 `100.00`，无法检验 `Decimal64(2)` 精度与行过滤对齐，且 `note`/`created_at` 未冻结真值 | Spec D5、`SC-08`/`SC-09`、Plan Task 5、`suite.md` 改为非均匀小数（`East` `100.50/150.25/49.25`、`West` `120.75/79.25`、`North` `100.00`，总计仍 `600.00`／`East` `300.00`）并冻结 `note = NULL` 与确定性时间戳 | 是 |
| AR-10 | 中 | `database-support-matrix.md` §6 Step 4 含 `release bundle` `databases.verified` 条款，未与本条功能合同边界对齐 | Spec D6、`SC-12`、`ANA-08` 明确 §5 冲突核对随本条执行，§6 Step 4 `release bundle` 核对归出包阶段 | 是 |

---

## 4. 边界声明

- 权威文本为 `REQ-0115` `v0.4-draft`（阶段 `S1`）；本轮未修改任何运行代码（`webui/server/**`、`webui/src/**`、`scripts/**`、`deploy/**`、`package.json`），未修改 `database-support-matrix.md`、`version-matrix.md`、`data-sources.html` 的现行状态。
- `SC-01`–`SC-12` 未执行；测试台 `UAT-SUITE-ANALYTICAL-CONNECTORS` 仍为 `NOT RUN`；未终稿确权（S2）；未获开发授权（S3）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
