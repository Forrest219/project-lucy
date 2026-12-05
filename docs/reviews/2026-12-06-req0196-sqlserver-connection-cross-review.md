# REQ-0196（SQL Server 通用数据连接全链路闭环）v0.1-draft 独立对抗审阅报告

**修订后可交终稿确权**（针对 `v0.1-draft` 实测检出 4 项阻塞、6 项高、3 项中、1 项低共 14 项发现；本轮已完成阶段 B 将全部 14 项发现回写至 `v0.2-draft`，并把容器内 `@kaelio/ktx@0.16.0` SQL Server TLS 键名实查锁入开工前置，仍保持 `S1` 待委托人终稿确权与开发授权）。

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0196 SQL Server 通用数据连接全链路闭环独立对抗审阅报告 |
| 文档类型 | Review |
| 版本 / 日期 | v1.0 / 2026-12-06 |
| 审阅对象 | [需求正文](../backlog/entries/REQ-0196-sqlserver-connection-full-loop.md) · [Spec](../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) · [Plan](../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) · [UAT 套件](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) |
| 标杆与基线 | [既有 SQL Server 表身份 Spec v1.0](../specs/lucy-20261030-sqlserver-table-identity-spec.md) · [REQ-0191 SQLite Spec v0.3](../specs/lucy-20261205-sqlite-connection-full-loop-spec.md) · [database-support-matrix.md](../governance/database-support-matrix.md) |
| 角色边界 | 独立架构审阅＋文档优化修订（`v0.1-draft` → `v0.2-draft`）。不改运行代码、不升 S2、不终稿确权、不开发授权、不 `git commit` |
| 输出位置 | `docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md` |

---

## 1. 发现总表（F-01–F-14）

| ID | 严重度 | 位置 | 源码事实与问题 | 优化处置 | 是否已回写 v0.2-draft |
|---|---|---|---|---|---|
| F-01 | 阻塞 | Spec D1 / SC-01 / SC-02；Plan Task 1；`project.ts`、`connection-errors.ts`、`CreateConnectionDrawer.tsx` | 全仓连接建连/探测/编辑逻辑中 `encrypt` / `trustServerCertificate` 零建模；`connection-errors.ts` L8–32 无 `tls` 错误分类且未入实施主体；本机无 `ktx` CLI，未核实 KTX `0.16.0` `dist/connectors/sqlserver/` 确切 YAML 键名。Docker SQL Server 2022 默认自签证书 TDS 加密会导致探测直接失败。 | D1 明确 `encrypt` / `trustServerCertificate` API 与表单模型及安全默认值；把容器内实查 KTX `0.16.0` SQL Server TLS 键名锁为 Plan 开工前置硬门禁（不改 KTX 源码）；把 `connection-errors.ts`（新增 `tls` 分类）纳入实施主体与 Task 1。 | 是 |
| F-02 | 阻塞 | Spec D2 / §2 伪代码 / SC-04；UAT `MSSQL-04`；`live-tables.ts`、`ktx.ts`、`live-catalog.ts` | 四重失真：① `runSql` 走 `ktx sql ... <sql>` 纯文本，不支持 `@schema` 绑定参数；② `LiveTableWireProtocol` 无 `"sqlserver"`，且现有解析器要求 ≥3/4 列，伪代码仅查 2 列会全量丢行；③ SQL Server 对不存在 Schema 查 `INFORMATION_SCHEMA.TABLES` 返回 0 行而不报错，`SCHEMA_NOT_FOUND` 永远不会触发；④ `live-catalog.ts` L44–51 `SQLSERVER_LIVE_SQL` 仅查 `sys.tables`（不含视图），与 D2 包含 `VIEW` 口径矛盾。 | 改用 `assertSchemaIdent` 校验后内联字面量；`LiveTableWireProtocol` 增 `"sqlserver"` 并输出 3 列（`TABLE_NAME, TABLE_TYPE, ''`）配专用解析；0 行时查 `sys.schemas` 判定 `SCHEMA_NOT_FOUND`；对齐 `live-catalog.ts` 与 `live-tables.ts` 的 `BASE TABLE` + `VIEW` 统计口径。 | 是 |
| F-03 | 阻塞 | Spec D1 / SC-03；Plan Task 1；`project.ts` L283–288/2330–2385、`index.ts` L3072–3160、`EditConnectionDialog.tsx` | SC-03 要求编辑 `host/port/database/username/password`，但现行 `UpdateConnectionEndpointInput`、路由与 `EditConnectionDialog` 均不支持改 `database`（且 `assertEndpointEditGate` 绑定原 `database`）；同时 `updateConnectionEndpoint` 未对 `sqlserver` 拒绝 `readonly: false` 也未强制回写 `readonly: true`。 | 收窄 SC-03 与现有网络端点编辑合同对齐（`host/port/username/password` + 可选 TLS 选项，不改 `database`），并明确端点编辑对 `sqlserver` 显式 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED` 且强制落盘 `readonly: true`。 | 是 |
| F-04 | 阻塞 | Spec D4 / §2 伪代码 / SC-09；UAT `MSSQL-07`；`proxy/acl.ts` L5672–5694、`proxy/sqlite-readonly-guard.ts` | ① 预处理漏掉 T-SQL 方括号转义 `]]`（如 `[a]]; DROP ...` 可逃逸）、双引号标识符 `"..."`、`N'...'` 字符串与独立成行批分隔符 `GO`；② 关键字漏掉 `USE`、`DECLARE`、`SET`、`DBCC`、`SHUTDOWN`、`RECONFIGURE`、`KILL`、`CHECKPOINT`、`OPENXML`、`WRITETEXT`/`UPDATETEXT`/`READTEXT`、`RECEIVE`/`SEND` 与 `WITH ... INSERT/UPDATE/DELETE/MERGE` 深度扫描规则；③ 未写明挂接在 `acl.ts`（`lucy_query` / `lucy_explain_query` / `sql_execution`）。 | 补齐完整 T-SQL 词法剥离（含嵌套块注释、`]]`、`""`、`N'...'`）、独立 `GO` 与顶层 `;` 拒多批/多句、CTE 深度扫描仅放行尾句 `SELECT`、补全禁词表与 `SELECT ... INTO` 判定，明确挂接在 `proxy/acl.ts` 并独立模块 `proxy/sqlserver-readonly-guard.ts`。 | 是 |
| F-05 | 高 | Spec D3 / SC-05 / SC-06；`lucy-20261030-sqlserver-table-identity-spec.md`、`semantic-query-bind.ts` L222–227、`api.save.test.ts` L290–318 | 既有已收口合同允许 SQL Server `enabled_tables` 保存两段或三段物理名并大小写不敏感归一化；`semantic-query-bind.ts` L222 对非两段仅发 `warning`（`QUERY_BIND_DIALECT_HINT`）而非拒绝。D3 误写为「触发 query-bind 拒绝」且笼统禁止三段，易误导实现打坏已收口合同。 | 明确区分：自动生成的 Manifest 固定输出两段 `schema.table`（零 `QUERY_BIND_DIALECT_HINT` 告警）；`enabled-tables.ts` / `enabled-table-identity.ts` 100% 保留对既有/手工三段物理名与大小写不敏感归一化的已收口合同。 | 是 |
| F-06 | 高 | Spec D3 / SC-05；`schema-structure.ts` L45–89 / L305–333 / L626–643 | ① `mapColumnType` 缺 `datetime2`/`smalldatetime`/`datetimeoffset`（误降级为 `string`）、`money`/`smallmoney`（误降级为 `string`）、`nvarchar`/`nchar`/`ntext`/`uniqueidentifier`/`xml`（误记 `downgraded`）；② 主键关联若未限定 `CONSTRAINT_SCHEMA = TABLE_SCHEMA` 与 `TABLE_NAME` 存在笛卡尔重复风险；③ `sys.extended_properties` 须独立二次查询 + `try/catch` 降级而非主 `LEFT JOIN`；④ 三档读法（`list-names`/`per-table`/`schema-wide`）SQL 与缺表 `rejections` 未细化。 | D3 补齐 SQL Server 类型映射增补清单、防笛卡尔重复的 `EXISTS` 主键子查询（6 列输出对齐 `parseColumns`）、独立 `sys.extended_properties` 二次查询降级、以及 `list-names`/`per-table`/`schema-wide` 明确行为。 | 是 |
| F-07 | 高 | Spec D2 / 闭口层级；Plan Task 2/4；`live-tables.test.ts`、`connection-overview.test.tsx`、`setup-assistant.test.tsx` | 未明确对 Spec 190 的窄取代范围；且现有 3 处单测把 `sqlserver` 当作不可发现/不可读结构的反例夹具（`live-tables.test.ts` L113、`connection-overview.test.tsx` L3056 I-2、`setup-assistant.test.tsx` L1330）。 | Spec 明确窄取代 Spec 190（仅新增 `sqlserver` 分支、不动 MySQL/PG 模板、不放行 `oracle`、不改 Spec 190 阶段/状态/历史跑次）；Plan 列出上述 3 处单测的迁移方案（反例改用 `oracle` 保持覆盖）。 | 是 |
| F-08 | 高 | Spec D5；Plan Task 5 / 风险表；UAT `MSSQL-R0` | 开发机为 Apple Silicon arm64，官方 `mssql/server:2022-latest` 仅 `linux/amd64` 且要求 ≥2GB 内存、`ACCEPT_EULA=Y`、强密码复杂度与 `start_period`；Plan 风险表误引已于 2025-09 EOL 的 Azure SQL Edge；未写清 `sqlcmd` 路径 `/opt/mssql-tools18/bin/sqlcmd -C` 与初始化幂等性、`lucy_ro` 最小权限边界。 | 锁定 `mcr.microsoft.com/mssql/server:2022-latest`（`platform: linux/amd64`），删除 EOL Azure SQL Edge 备选，写明 ≥2GB 内存、`ACCEPT_EULA=Y`、强密码策略、`/opt/mssql-tools18/bin/sqlcmd -C` 健康检查与幂等初始化脚本（`lucy_ro` 仅授 `db_datareader`，禁止写/DDL 角色）。 | 是 |
| F-09 | 高 | Spec D5 / SC-08；UAT 冻结样本真值 | 冻结样本仅冻结行数与总额，未冻结精确列定义与 SQL Server 原生类型，无法在实机同步打假 SC-05 类型映射。 | 参照 `REQ-0191` D7 冻结完整表 DDL：`dbo.orders`（`order_id INT PRIMARY KEY`、`customer_id INT NOT NULL`、`region NVARCHAR(32) NOT NULL`、`amount DECIMAL(10,2) NOT NULL`、`order_date DATETIME2 NOT NULL`）与 `dbo.people`（`region NVARCHAR(32) PRIMARY KEY`、`manager NVARCHAR(64) NOT NULL`）。 | 是 |
| F-10 | 高 | Spec D1；Plan Task 1；`project.ts`、`project.create-connection.test.ts` | 未交代存量 `ktx.yaml` 历史 `sqlserver` 连接含 `readonly: false` 时的加载兼容策略；按第一性原理不得中断既有配置读取。 | D1 明确：存量已落盘连接保持可读可查（运行期由 D4 T-SQL 守卫兜底），新建/探测/编辑入口拒收显式 `readonly: false` 并在下次端点编辑保存时自动收紧为 `readonly: true`；明确单测影响（`project.create-connection.test.ts` L578 省略 `readonly` 保持兼容）。 | 是 |
| F-11 | 中 | Spec SC-07；UAT `MSSQL-R0`–`MSSQL-08`；Plan | `SC-07` 要求验证 30s/120s 超时受控，但 UAT 套件无对应断言，且三件套缺少 `SC-01`–`SC-12` ↔ `Plan Task 1–5` ↔ `MSSQL-R0`–`MSSQL-08` 1-to-1 对照表。 | 在 UAT `MSSQL-06` 补齐查询/探测超时受控断言，并在 Spec 与 Plan 增补完整 1-to-1 追踪矩阵。 | 是 |
| F-12 | 中 | Spec 实施主体；Plan Task 1–4 | 漏列 `webui/server/connection-errors.ts`、`webui/server/index.ts`、`webui/server/proxy/sqlserver-readonly-guard.ts`、`webui/server/proxy/acl.ts`、`webui/src/lib/types.ts`。 | 补全 Spec 实施主体与 Plan Task 1–4 目标文件清单，实现 1-to-1 对齐。 | 是 |
| F-13 | 中 | Spec 交互合同 / 元素清单 E1–E8 | `EditConnectionDialog` 固定态「预期只读」展示位及可选 TLS 开关（`encrypt`/`trustServerCertificate`）的默认态、控件形态与提示文案未落进交互合同与元素清单。 | 补齐交互合同与元素清单 E1/E3/E7/E8，统一使用已登记术语并标注技术标识 `translate="no"` + `notranslate`。 | 是 |
| F-14 | 低 | Spec 交互评审 Q1–Q6 | 六问均为「未评」，不可带着「未评」送终稿确权。 | 对照 `00-product-terminology-standard.md` 与 `design-system/15-components-overlay.md` 逐项完成真实评审并给出依据（全部收口为「通过」）。 | 是 |

---

## 2. A1–A10 逐项源码核验记录

### A1. 与既有已收口合同 `lucy-20261030-sqlserver-table-identity-spec.md` 的兼容性
- **源码证据**：
  - `docs/specs/lucy-20261030-sqlserver-table-identity-spec.md` §2 D1–D5：物理名以 Manifest `table:` 原文为准；`enabled_tables` 允许两段或三段；仅 `driver: sqlserver` 大小写不敏感归一化。
  - `webui/src/lib/enabled-table-identity.ts` L34：`isSqlServerDriver` 返回 `driver === "sqlserver"`。
  - `webui/server/__tests__/api.save.test.ts` L290–318：测试 `driver: sqlserver` 保存三段物理名 `bidm.dbo.hs_sy_company_metric` 且 `warnings: []`；L334–371 测试逻辑名/大小写别名归一化。
  - `webui/server/semantic-query-bind.ts` L221–228：`engine === "sqlserver" && physical.segments !== 2` 仅产出 `severity: "warning"`（`QUERY_BIND_DIALECT_HINT`），并非硬拒绝。
- **结论**：构成 **F-05（高）**；已回写 `v0.2-draft` D3，明确自动生成 Manifest 输出两段 `schema.table`，同时 100% 保留既有三段物理名保存与大小写不敏感归一化合同。

### A2. `live-tables` 与 `schema-structure` 的真实 SQL 执行通道
- **源码证据**：
  - `webui/server/ktx.ts` L242–252：`runSql` 调用 `ktx sql -c <connId> --json --max-rows <n> <sql>`，传原始 SQL 字符串，无参数绑定；返回 `{ rows: unknown[][] }`。
  - `webui/server/live-catalog.ts` L44–51 (`SQLSERVER_LIVE_SQL`)、L392–396：SQL Server 经 `runSqlImpl` 执行 `sys.schemas JOIN sys.tables`（仅统计表，不含视图），按位置下标 `row[0]`/`row[1]` 解析（L203–216）。
  - `webui/server/live-tables.ts` L44 (`LiveTableWireProtocol = "mysql" | "postgres" | "unknown"`), L109–114 (`tableListSql` 经 `assertSchemaIdent` 后内联字面量), L192–207 (`classifyLiveTableFailure` 仅在 `!result.ok` 时触发), L332–375 (`parseTableRows` 要 ≥4 列，`parseMysqlNameRows` 要 ≥3 列)。
  - `webui/server/schema-structure.ts` L45–89 (`mapColumnType` 缺 `datetime2`/`smalldatetime`/`datetimeoffset`/`money`/`smallmoney`/`nvarchar`/`nchar`/`ntext`/`uniqueidentifier`/`xml`), L305–333, L626–643 (`parseColumns` 要求 6 列 `[table, column, dataType, isNullable, columnKey('PRI'), comment]`), L1132–1257。
- **结论**：构成 **F-02（阻塞）** 与 **F-06（高）**；已全部回写 `v0.2-draft` D2/D3 及 §2 伪代码。

### A3. Spec 190 覆盖边界
- **源码证据**：
  - `webui/server/live-tables.ts` L1–12、L104–107：标注 Spec 190 §6.1 仅覆盖 mysql/postgres 家族；`webui/server/admin/live-discovery.ts` L436–439 注释显式点名 `sqlserver / oracle` 走 `TABLE_LIST_UNSUPPORTED`。
  - 既有反向单测：`webui/server/__tests__/live-tables.test.ts` L113–119、`webui/src/__tests__/connection-overview.test.tsx` L3056–3078（`I-2`）、`webui/src/__tests__/setup-assistant.test.tsx` L1330–1369。
- **结论**：构成 **F-07（高）**；已参照 `REQ-0191` F-05 回写 `v0.2-draft` 窄取代条款，并在 Plan 明确将反向单测迁移至 `oracle`。

### A4. 主键与列注释查询准确性
- **源码证据**：
  - `webui/server/schema-structure.ts` L308–315（Postgres 使用 `EXISTS` 子查询求 `'PRI'`，防止笛卡尔重复行）与 L626–643（`parseColumns` 固定 6 列格式）。
- **结论**：归入 **F-06（高）**；已回写 `v0.2-draft` D3 与 §2 伪代码：主查询用 `EXISTS` 子查询严格按 `CONSTRAINT_SCHEMA = TABLE_SCHEMA AND TABLE_NAME` 关联 `PRIMARY KEY`，`sys.extended_properties` 拆为独立二次查询 + `try/catch` 降级为空字符串。

### A5. 强制只读与存量连接兼容
- **源码证据**：
  - `webui/server/project.ts` L1802–1805（目前仅 `sqlite` 拒绝 `readonly: false`）、L283–288 & L2330–2385（`updateConnectionEndpoint` 仅改 `host/port/username/password`，不改 `database` 也不校验/强制写回 `readonly`）；`webui/server/index.ts` L3072–3160。
  - `webui/server/__tests__/project.create-connection.test.ts` L578–597（`dw-sqlserver` 省略 `readonly`，默认 `true`，不受破坏）；`webui/server/__tests__/api.save.test.ts` L293–415（`ktx.yaml` 省略 `readonly`，走默认 `true`）。
- **结论**：构成 **F-03（阻塞）** 与 **F-10（高）**；已回写 `v0.2-draft` D1、SC-01、SC-03 与 Plan Task 1。

### A6. T-SQL 只读守卫完备性
- **源码证据**：
  - `webui/server/proxy/sqlite-readonly-guard.ts` L81–91（方括号 `[...]` 扫描未处理 T-SQL `]]` 转义）、L164–188（CTE 括号深度尾句判定范式）。
  - `webui/server/proxy/acl.ts` L701–709 (`sqliteRawQueryViolation`) 与 L5674–5694（`lucy_query` / `lucy_explain_query` / `sql_execution` 挂接点）。
- **结论**：构成 **F-04（阻塞）**；已回写 `v0.2-draft` D4、§2 伪代码、SC-09 与 UAT `MSSQL-07`。

### A7. TDS 加密与自签证书（`encrypt` / `trustServerCertificate`）
- **源码证据**：
  - `webui/server/project.ts` L524–541、L1740–1761、L1895–1945、L2597–2611：均无 `encrypt` / `trustServerCertificate` 字段。
  - `webui/server/connection-errors.ts` L8–32：无 `tls` 错误分类。
  - `@kaelio/ktx@0.16.0` `dist/connectors/sqlserver/`：**未核实**（当前宿主机无本地 `ktx` 二进制或解包目录，已在 Plan 开工前置锁为进入实现前的只读实查硬门禁，严禁修改 KTX 源码）。
- **结论**：构成 **F-01（阻塞）**；已回写 `v0.2-draft` D1、SC-01、SC-02、Plan 开工前置与 Task 1。

### A8. Docker Compose 跨架构（arm64 / amd64）可执行性
- **源码证据**：
  - `AGENTS.md`：开发环境为 Apple Silicon Mac（arm64）+ Docker Desktop；`deploy/compose/` 当前无 SQL Server compose 文件。
  - 微软官方 `mcr.microsoft.com/mssql/server:2022-latest` 仅提供 `linux/amd64` 镜像（内存硬下限 ≥2GB、`ACCEPT_EULA=Y`、强密码复杂度、`sqlcmd` 位于 `/opt/mssql-tools18/bin/sqlcmd -C`）；原 Plan 风险表提及的 Azure SQL Edge 已于 2025-09 EOL。
- **结论**：构成 **F-08（高）** 与 **F-09（高）**；已回写 `v0.2-draft` D5、Plan Task 5 / 风险表与 UAT `MSSQL-R0`。

### A9. 交互合同、元素清单与交互评审 Q1–Q6
- **源码证据**：
  - `webui/docs/00-product-terminology-standard.md` L65/L237（已登记「预期只读」）、L1004（`TLS` 等属 Protected terms 须加 `translate="no"` + `notranslate`）。
  - `webui/docs/design-system/15-components-overlay.md` §1–§4（Drawer/Dialog 选型、主按钮唯一性与进行态禁用、浮层内错误展示）。
  - `webui/src/components/CreateConnectionDrawer.tsx` L675–694（SQLite 固定态「预期只读」现成范式）；`EditConnectionDialog.tsx` 当前未展示固定态「预期只读」与 TLS 选项。
- **结论**：构成 **F-13（中）** 与 **F-14（低）**；已回写 `v0.2-draft` 交互合同、元素清单与 Q1–Q6 真实评审结论：
  - Q1 通过：入口全在 `/connections` 页头「新建连接」与连接卡片行内操作，自动带出端口 `1433` 与固定只读提示。
  - Q2 通过：不改 PageHeader 与主导航 IA；新建抽屉、编辑弹窗、读取表结构抽屉各自仅保留唯一 primary 且提交中禁用。
  - Q3 通过：空态沿用连接列表并注明不适用；认证/DNS/网络/TLS/只读错误均在浮层内就地分类展示；空 Schema 与不存在 Schema 分别提示。
  - Q4 通过：卡片展示三计数、固定「预期只读」与连通健康态；表单提供默认端口与 TLS 自签证书说明；批量部分异常通过 `rejections` 逐表展示原因。
  - Q5 通过：复用现有 Drawer/Dialog/`StatusPill` 原语，指向 `webui/docs/design-system/15-components-overlay.md`，无自造样式族。
  - Q6 通过：全部复用 `00-product-terminology-standard.md` 已登记术语，受保护技术词（`TLS`/`TDS`/`SQL Server` 等）与错误码均声明 `translate="no"` + `notranslate`。

### A10. 三件套（Spec / Plan / UAT）与冲突 C2 闭环
- **源码证据**：
  - `docs/governance/database-support-matrix.md` §3 L67、§5 C2 L139；`docs/governance/version-matrix.md` §4 L102–119；`docs/qa/uat/INDEX.md` L12、`suite-faces.json` L19–29、`docs/governance/e2e-ledger.md` L33、`docs/backlog/README.md` L27、`docs/releases/v0.40.0-scope.md` L35/L51。
  - `MSSQL-08` 与矩阵更新顺序无循环依赖，但原稿缺少 `SC-07` 的 UAT 断言、缺少三件套 1-to-1 追踪表，且实施主体/Plan 文件清单漏列 5 个文件。
- **结论**：构成 **F-11（中）** 与 **F-12（中）**；已回写 `v0.2-draft` Spec/Plan/UAT 及台账版本镜像。

---

## 3. 声明

权威文本为 `v0.2-draft`（`S1`）；未改运行代码；SC 未执行；未终稿确权；未开发授权。
