# REQ-0246：多引擎对象名校验与 StarRocks 方言兼容加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 Spec |
| 文档类型 / 版本 | 产品功能合同（多引擎兼容与发布校验加固）／**v1.1（终稿）** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心止血） |
| 功能编号 / 优先级 | **REQ-0246**／**P1** |
| 阶段 | S5 |
| 状态 | S5｜功能合同收口（scoped）：2026-12-14 自动化测试 21 文件／303 通过（含本轮新增 YAML 载荷单测）；委托人明示不要求 AMD 部署、以测试通过收口 S5；StarRocks-only 真实 UAT（外部 `lucy_ro` `10.69.65.62:8090`）`MEV-R0`／`MEV-03`／`MEV-05` PASS、`MEV-04` 受控载荷手工，[跑次](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-32-09-574Z-req0246-multi-engine/report.md)；SQL Server-only 跑次 [2026-12-14T03-25-22](../qa/uat/suites/req0246-multi-engine/runs/2026-12-14T03-25-22-856Z-req0246-multi-engine/report.md) PASS WITH GAP；2026-12-14 本机 KTX 0.16.0 使用 [8 连接夹具](../../scripts/uat/req0246-multi-engine/connections.fixture.yaml) 执行 connection list，含 known_schemas 的 sqlserver 连接加载通过，此证据只覆盖键名容忍性，真实报错样本与运行验证仍待补齐；历史 2026-12-12 BLOCKED 保留；两项硬前置为发布前事项；[S5 收口记录](../reviews/2026-12-12-req0246-s5-closure-record.md) · [StarRocks S5 收口记录](../reviews/2026-12-14-req0246-starrocks-s5-closure-record.md)；≠ 可上线 |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P2-1 SQL Server 缺 `dbo` 30 次；P2-2 StarRocks 中文列名与括号语法报错 37 + 26 次） |
| 关联合同 | [SQL Server 表身份对齐](lucy-20261030-sqlserver-table-identity-spec.md) · [SQL Server 通用连接认证](lucy-20261206-sqlserver-connection-full-loop-spec.md) · [StarRocks R1 支持计划](starrocks-r1-support-plan.md) · [语义源字段暴露](lucy-20261107-semantic-source-field-exposure-spec.md) |
| 需求正文 | [REQ-0246](../backlog/entries/REQ-0246-multi-engine-object-validation-and-starrocks-dialect.md) |
| 配套 Plan | [lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 对抗性评审 | [R1（2026-12-11，只读）](../reviews/2026-12-11-req0246-adversarial-review-r1.md) · [R2（2026-12-11，只读）](../reviews/2026-12-11-req0246-adversarial-review-r2.md) · [R3（2026-12-11，只读·终局）](../reviews/2026-12-11-req0246-adversarial-review-r3.md) · [S2 终稿确权](../reviews/2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](../reviews/2026-12-12-req0246-s3-development-authorization.md) · [S5 收口](../reviews/2026-12-12-req0246-s5-closure-record.md) · [S5 缺口（历史）](../reviews/2026-12-12-req0246-s5-gap-record.md) |

## 终稿确权

- 确权记录：[2026-12-12-req0246-s2-final-confirmation.md](../reviews/2026-12-12-req0246-s2-final-confirmation.md)。
- 确权范围：本 Spec v1.1 全文与配对 Plan v1.0；v1.1 仅登记 StarRocks 真实 UAT 证据与适配／测试修复，合同条文不变；不包含任何运行代码、KTX 源码或存量语义 YAML 的自动改写。
- 证据等级：三轮 Codex CLI 只读对抗性评审（R1 BLOCK 3 P0／9 P1／8 P2；R2 BLOCK 2 P0／5 P1／10 P2；R3 PASS WITH FINDINGS 0 P0／1 P1／12 P2）＋静态源码可行性核对；不含运行时 Docker／UAT 证据。
- **S3 生效条件（两项硬前置，未完成不得开发授权）**：① 样本补采回填 D2/D4 词表（StarRocks `Unexpected input '('` 3–5 条、SQL Server 中文 lcid 208 原文、KTX MCP 错误信封样本）；② KTX `known_schemas` 连接级未知键容错实查（不可容忍时回退 `config/known-schemas.yaml`）。若采样推翻现有词表，按变更流程修订本 Spec D2/D4 后再进入开发。
- 开发授权（S3）仍需委托人单独发放；本确权不构成开发授权，也不构成上线放行。
- 开发授权：2026-12-12 委托人明示授权 S3（多 Agent 开发、Docker 构建镜像、完成测试、推进 S5）；授权记录 [2026-12-12-req0246-s3-development-authorization](../reviews/2026-12-12-req0246-s3-development-authorization.md)。两项硬前置作为 S5 收口证据，不阻塞开发启动。

## 评审后修订摘要（v0.1 → v0.4）

v0.3 不改变两个刚性功能的范围，只把两轮红队评审暴露的合同漏洞补成可执行、可验收的条文：

### v0.1 → v0.2（R1）

- **F-01（P0）** 补齐 D1 与 `QUERY_BIND_DIALECT_HINT` 的组合输出合同。
- **F-02（P0）** 写死 `knownSchemas` 权威来源与禁止来源，禁止 `conn.schemas`／`enabled_tables` 自污染。
- **F-03（P0）** 方括号转义三段名移出本条出口；SC-01 只验收点分三段名。
- **F-04–F-12（P1）** 删除单段名、缺省 `table:` 阻断、重试收敛、下推守卫顺序、trim 后注入、结构化码优先、引擎词表隔离、审计落点、显式回归清单。
- **F-13–F-20（P2）** 反引号扫描语义、`starrocks-mysql`、门禁时点/幂等、系统 schema 常量、hint 脱敏、歧义 warning、additive 表述、四段/临时表边界。

### v0.2 → v0.3（R2）

- **R2-1（P0）** 补齐第五发布入口 `writeSchemaManifestAppend`（新建表追加）；D1/SC-08 由四入口改为五入口，消除 F-05 与入口清单的自相矛盾。
- **R2-2（P0）** `nonAsciiColumns` 必须派生自字段暴露裁剪后的列集；SC-03 增加“被裁剪中文列不得出现在 hint”的反例，避免绕过 REQ-030-012 元数据最小化。
- **R2-3（P1）** 开工前置新增 KTX 对连接级 `known_schemas` 未知键的实查；不可容忍时回退到 Lucy 侧 `config/known-schemas.yaml`。
- **R2-4（P1）** D1 拒绝由发布窗口门禁无条件执行，任何 `acknowledgeQueryBindRisk` 都不得越权放行。
- **R2-5（P1）** 写死重试收敛的作用域/键/无 turnId 回退/单实例假设，使其可实现且不串租户。
- **R2-6（P1）** 结构化错误码通道升级为开工前置实查；无结构化码时按采样受控词表或显式不归因，SC-02 措辞消歧。
- **R2-7（P1）** 写死方言命中的 `recovery.action`（D2=handoff、D4=fix_input）与 `withRecovery` 合并规则，保留 traceId 与 `_meta.lucy.recovery.hint` 镜像。
- **R2-8–R2-17（P2）** 统一引擎解析、`failureDimension` 一致性、warning 投放通道、反引号载体补全、信封锚点、内置 schema 常量、探针预算/缓存、回滚开关、`mssql` 认定、指令口径。

### v0.3 → v0.4（R3）

- **R3-1（P1）** D2 归因增加与 D1 同源的 `knownSchemas`／段数交叉核对：三段名、或首段∈`knownSchemas` 的两段名一律不命中 `sqlserver_missing_schema`；结构化 208 仅在“无文本形态反证”时归因；SC-02 增加两个反例并消歧“无论文本语言”。
- **R3-2–R3-12（P2）** 五入口窗口改述为“各入口发布互斥临界区”；`resolveConnectionEngine` 的 mssql 归一表述与 L1 签名；错误指纹定义与按键串行化；warning 项形状；StarRocks 回滚开关；SC-10 代码镜像行；标识符字符集；错误信封路径；单次发布聚合预算；guidance 文案与过滤词取齐。

## 交互合同豁免

- 原因：本条为语义发布前置校验、MCP 源元数据方言提示及上游引擎错误结构化分类，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不新增 MCP 工具。
- 不改变：既有工具签名、成功数据键与形状不变；`lucy_read_source` 仅在 StarRocks 源新增 `dialect` 与 `dialectHint`，`lucy_query` 失败响应仅在既有 `data.recovery` 上新增 `hint`（镜像 `_meta.lucy.recovery.hint`）并新增 `data.retryable`／`_meta.lucy.retryable`；MySQL／PostgreSQL／ClickHouse／Doris 等其他连接不出现 StarRocks 专属提示。

## 闭口层级

- 层级：功能合同
- 本条承诺：① SQL Server 连接在五个语义写入入口发布前强制拦截缺 schema 段的两段物理表名（`db.table`），返回稳定错误码与三段名建议（`db.dbo.table`），并补充运行时 `Invalid object name` 诊断归因；② StarRocks 连接在 `lucy_read_source` 透出方言与非 ASCII 列名反引号提示（仅限暴露列），在发布校验拦截未闭合反引号，并在 `lucy_query` 运行时将 StarRocks 标识符报错与 `Unexpected input '('` 归类为结构化自愈指引，且带可实现的收敛与租户隔离。
- 本条出口：SC-01–SC-10（单元＋集成自动化＋隔离 Docker 实测）。
- 不在本条出口：修改 KTX 源码或重写 KTX 内部生成的任意 SQL AST；自动改写客户磁盘上存量的 SQL Server 语义 YAML；新增独立 StarRocks 驱动；方括号转义标识符；单段/四段/链接服务器/临时表对象名；新增审计列或 `ReasonCode`。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`SQLSERVER_SCHEMA_SEGMENT_MISSING`** | 语义发布前校验错误码：SQL Server 连接下的语义 source 物理 `table` 为两段点分名（`<db>.<table>`），且首段不在权威 `knownSchemas` 中，判定缺失 `<schema>` 段 |
| **`SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`** | 两段名无法确认首段是否为 schema（`sys.schemas` 枚举失败且无显式白名单）时的拒绝发布错误码；不得静默放行 |
| **`SQLSERVER_PHYSICAL_TABLE_REQUIRED`** | SQL Server 连接的 Manifest 追加/写入缺少显式 `table:` 时的拒绝发布错误码；禁止系统静默生成 `${schema}.${table}` |
| **`SQLSERVER_OBJECT_NAME_INVALID`** | 单段、四段及以上、链接服务器、临时表、方括号转义、空段、`..`、斜杠或控制字符等不在本条支持范围的对象名错误码 |
| **`SQLSERVER_AMBIGUOUS_TWO_PART`** | 两段名首段命中 `knownSchemas` 时放行发布但返回的非阻断 warning，提示“若本意为 database.schema.table 请改三段名” |
| **`STARROCKS_IDENTIFIER_QUOTE_UNCLOSED`** | StarRocks 发布前静态校验错误码：表达式存在未闭合反引号 |
| **`starrocks_dialect_hint`** | `lucy_read_source` 面向 StarRocks 连接返回的结构化方言提示块；列名清单仅含暴露列 |
| **`upstream_dialect_error`** | 审计细分标签；固定写入 `decision_reason`／`reason_param`，`reason_code` 仍为 `upstream_error`，`error_category` 仍为 `upstream_failed` |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 面对 StarRocks 中文列名表时 Agent 提前获得方言提示，首次查询成功率提升；遇到方言报错时立刻获得可执行的改写建议而非反复撞 `budget_stop` | 不适用 |
| P2 治理方 | `＝` | 发布 SQL Server 语义文件时若遗漏 `dbo` 段，发布前即收到精确报错和修正示例，避免上线后才在生产暴露 `Invalid object name` | 不适用（前置纠错优于线上报错） |
| P3 运维方 | `↑` | 审计日志中 SQL Server 缺段与 StarRocks 方言报错从泛化 `upstream_error` 中剥离，可直接定位需治理的语义文件或表清单 | 不适用 |
| P4 管理层 | `↑` | 消除生产工单中可归因的多引擎语法/命名报错；不可归因样本由 D2 显式声明，不夸大覆盖率 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **前置校验优先于运行时兜底**：SQL Server 缺 `dbo` 的根因是语义资产物理名配置不完整，必须在发布入口拦住新脏配置；对存量已发布的脏配置不静默猜测替换（避免跨 schema 误查同名表），只做精准诊断提示。
2. **诚实声明引擎差异**：`webui/server/project.ts:451-453` 将 `starrocks`／`starrocks-mysql` 识别为 `starrocks`，`:474` 因 KTX 驱动复用把 wire protocol 映射为 `mysql`；在元数据层诚实披露 `dialect: "starrocks"` 与引用约束，比让 LLM 误以为是标准 MySQL 更符合第一性原理。
3. **零副作用隔离**：全部校验与方言提示严格按连接引擎门控，对其他数据库零行为变更。
4. **白名单不得自证**：用来判断“首段是不是 schema”的白名单，不能来自被判断对象自身；否则脏配置会给自己洗白。
5. **最小化优先**：方言提示只能列出字段暴露策略允许的列；不得把 ACL 裁剪掉的中文列名回吐给 Agent。

## 1. 现状问题（生产工单实测）

1. **SQL Server 两段名缺 `dbo`（P2-1，30 次）**：工单出现 `Invalid object name 'BIDM.dm_app_test_voucher_sum'`、`BIODS.uss_instance_info`。SQL Server 跨库访问或未设默认 schema 时要求三段名 `db.schema.table`（默认 schema 为 `dbo`）；当前发布校验未拦截两段名，导致错误语义配置流入运行态。
2. **StarRocks 中文列名与语法报错（P2-2，37 + 26 = 63 次）**：
   - 中文列名未加反引号或反引号位置错误引发 37 次语法报错；
   - `Unexpected input '('` 报错 26 次（多见于 LLM 生成 MySQL 风格子查询/函数或表达式拼装与 StarRocks 语法冲突）。
   - 当前 `webui/server/project.ts` 将 `starrocks` 映射为 `mysql`，导致工具元数据与错误提示均未告知 Agent 当前引擎为 StarRocks 及其语法约束。

## 2. 关键设计裁决（D1–D4）

### D1 SQL Server 发布前对象名段数校验

**统一引擎解析（R2-8）**

- 新增单一纯函数 `resolveConnectionEngine(conn)`（建议 `webui/server/semantic-table-name.ts`）：显式 `engine`／`dialect`／`database_engine` 优先；否则按 `driver` 子串归一（`sqlserver`／`mssql` → `sqlserver`，`starrocks`／`starrocks-mysql` → `starrocks`，`doris`／`apache-doris` → `doris`）。除 `driver: mssql` 归一为 `sqlserver` 外，其余语义与 `connectionEngine` 一致；`detectL1QueryBindWarnings` 入参改为 `conn`（或解析后的 engine），不得只传 `driver`。
- D1、`detectL1QueryBindWarnings`、D3、D4 必须共用该函数；不得各自用 driver 子串另立判定。`isSqlServerDriver` 仅保留给 REQ-0196 展示对齐，不参与本条门禁。

**对象名形态矩阵**

语义正式发布校验链针对 `sqlserver`／`mssql` 连接的 source（含独立 overlay 与 Manifest 条目）检查物理 `table` 字段：

| 形态 | 示例 | 行为 |
|---|---|---|
| 两段名，首段 ∈ `knownSchemas` | `dbo.orders` | 放行，并返回非阻断 warning `SQLSERVER_AMBIGUOUS_TWO_PART` |
| 两段名，首段 ∉ `knownSchemas` | `BIDM.dm_app_test_voucher_sum` | 拒绝发布，`SQLSERVER_SCHEMA_SEGMENT_MISSING`，建议 `BIDM.dbo.dm_app_test_voucher_sum`（仅建议，不自动改写） |
| 两段名，枚举不可用且无显式白名单 | `BIDM.dm_app_test_voucher_sum` | 拒绝发布，`SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`（fail-closed） |
| 三段点分名 | `BIDM.dbo.dm_app_test_voucher_sum` | 放行 |
| 单段名 | `orders` | 拒绝，`SQLSERVER_OBJECT_NAME_INVALID`（本条不支持单段名） |
| 四段及以上／链接服务器 | `srv.BIDM.dbo.t` | 拒绝，`SQLSERVER_OBJECT_NAME_INVALID` |
| 临时表 | `#temp`、`##temp` | 拒绝，`SQLSERVER_OBJECT_NAME_INVALID` |
| 方括号转义 | `[BIDM].[dbo].[t]` | 拒绝，`SQLSERVER_OBJECT_NAME_INVALID`（不在本条出口） |
| 空段／`..`／斜杠／控制字符 | — | 拒绝，`SQLSERVER_OBJECT_NAME_INVALID` |

**`knownSchemas` 权威来源（F-02）**

- 主来源：对连接默认库执行只读 `sys.schemas` 枚举（参考 `webui/server/live-tables.ts:113` 的按名探测先例，新增全量枚举探针）。
- 次来源：`ktx.yaml` 连接配置可选 `known_schemas: string[]` 显式白名单；若开工前置实查确认 KTX 不容忍该未知键，则回退到 Lucy 侧 `config/known-schemas.yaml`（按 connection id），并同步迁移。
- 内置兜底：`dbo`、`sys`、`information_schema`、`guest`，统一从单一常量源导出；不得直接引用 `live-tables.ts:104`（该常量不含 `dbo`，仅作为系统 schema 子集）。
- **禁止来源**：`conn.schemas`、`enabled_tables` 首段、Manifest schema 目录名、语义资产内容或任何用户可控 YAML。
- 探针预算与缓存：单次查询超时 2s、总预算 10s（对齐 `defaultPresenceCheck`，`webui/server/project.ts:2365-2412`）；按 `connectionId + 配置摘要` 进程内缓存 60s；超时/无权限时两段名 fail-closed，三段名不受影响。

**缺省 `table:` 回退（F-05）**

- SQL Server 连接的 Manifest 追加/写入缺少显式 `table:` 时，发布/写入返回 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`，并给出“请显式填写三段物理名或确认默认库/schema”的定向 nextSteps。
- 禁止继续静默生成 `table: ${schema}.${table}`；只读展示可保留逻辑名，写路径必须阻断。

**五个发布/写入入口（R2-1）**

校验必须在各入口的发布互斥临界区内执行（`writeSourcePatch`／`writeSourceYamlImport`／`writeSchemaManifestAppend` 的 `withPublishCoordinator`；`semantic-assets` 的 publish-workbench lock；batch staging 预检＋经 assets 发布），且必须先于 `openPromotingContentRelease`／`createRecoveryJournal`（preview/build 阶段）；被拒绝的发布不得留下 `promoting` 残留或 recovery journal：

1. `writeSourcePatch`（单表保存，`webui/server/semantic-layer.ts:961-976`）。
2. `writeSourceYamlImport`（源表导入，`webui/server/semantic-layer.ts:1371-1385`）。
3. `planSchemaManifestAppend` 预览 + `writeSchemaManifestAppend` 写入（新建表追加，`webui/server/schema-manifest-append.ts:130,204-260`，窗口在 `:214` 附近）。
4. `semantic-batch-service` 的 staging/publish。
5. `semantic-assets` 的上传/发布（`validateSemanticAssets`／`publishSemanticAssets`）。

- **不可越权（R2-4）**：D1 拒绝由窗口门禁**无条件**执行；`acknowledgeQueryBindRisk` 只作用于 query-bind warning 族，不得放行 `SQLSERVER_SCHEMA_SEGMENT_MISSING`／`SQLSERVER_PHYSICAL_TABLE_REQUIRED`／`SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`。`SQLSERVER_SCHEMA_SEGMENT_MISSING` 不得加入 `QUERY_BIND_WARNING_CODES`。
- **幂等**：对已落盘的未改动脏文件重复发布仍拒绝，禁止“重发即洗白”。
- **回滚开关（R2-15）**：`LUCY_SQLSERVER_TABLE_IDENTITY_GATE` 默认开启；仅用于紧急回滚，关闭时审计记录 `gate_disabled` 并在发版说明登记。StarRocks 静态门禁与运行时提示对称使用 `LUCY_STARROCKS_DIALECT_GATE`（默认开启，关闭审计 `starrocks_gate_disabled`）；提示类字段本身不设逐条开关。

**与 REQ-0126 的组合输出（F-01）**

- 改写 `webui/server/semantic-query-bind.ts:222-228` 的 SQL Server 分支：两段名首段 ∈ `knownSchemas` → 不产生“期望两段”warning；两段名首段 ∉ `knownSchemas` → 不产生该 warning（拒绝由 D1 窗口门禁执行，见 R2-4）；三段名 → 不产生反向 warning。
- Doris 分支（`engine === "doris"`）保持独立，不因本条改变。
- warning 投放通道（R2-10）：各入口响应新增 `data.warnings: Array<{ code, message }>`；append 路由既有 `{ code, file, hint }` 项与本项并存（混合形状，不重命名既有键）；配置审计 `newSummary.warningCodes: string[]` 记录同一批 warning code。`SQLSERVER_AMBIGUOUS_TWO_PART` 必须在这两处可检索。

### D2 SQL Server 运行时 `Invalid object name` 诊断归因

- **结构化码优先（R2-6）**：新增 `extractUpstreamSqlServerErrorNumber(payload)`，依次检查 envelope `error.data.errorNumber`／`number`／`sqlState`、`result.structuredContent.*`、`result.content[].text` 的 JSON（JSON-RPC `result` 无 `error` 键，不得按 `result.error.*` 探测）。开工前置必须实查 KTX MCP 错误信封是否透出驱动级错误号；结论回填后方可发放 S3 开发授权（本 Spec 已 S2 终稿确权）。
- **与 D1 的交叉核对（R3-1）**：命中 208 或文本兜底前，若能从错误文本提取对象名，则按 D1 同源 `knownSchemas` 缓存核对——三段名、或首段∈`knownSchemas` 的两段名，一律**不**打 `sqlserver_missing_schema`（退回泛化 `upstream_error`）；结构化 208 仅在“无文本形态反证”时归因。
- 文本兜底：仅当无结构化码时启用；解析引号内对象名并确认**恰好两段**，且排除含方括号的段形态；三段名报错（如 `Invalid object name 'db.schema.t'`）不得命中 `sqlserver_missing_schema`。
- 本地化：若结构化码为 208，则无论文本**语言**均归因（语言维度；形态维度仍受 R3-1 交叉核对约束）；若既无结构化码、文本又不命中采样得到的受控中文 208 形态，则退回泛化 `upstream_error`，不猜测。P4 判据仅对“可归因样本”成立。
- **recovery 形状（R2-7）**：命中后保持 `ok: false`，不静默重试改表；`data.recovery` 为 `{ owner: "governance", action: "handoff", phase: "executing", executionStatus: "failed", traceId, hint }`；`data.retryable = false`；镜像 `_meta.lucy.recovery.hint` 与 `_meta.lucy.retryable`。
- `withRecovery` 合并规则：若方言处理器先写入 `data.recovery`，`withRecovery` 必须保留既有 recovery 并仅补缺省字段，不得整体覆盖；若未写入，则先构建完整 recovery 再附加 hint。`traceId` 必须保留。
- 审计：`decision_reason`／`reason_param` 固定为 `upstream_dialect_error:sqlserver_missing_schema`；`reason_code=upstream_error`；`error_category=upstream_failed`；`failureDimension` 固定为“用法与语义”（R2-9，方言标签优先于 `isFilterPushdownText` 文本复测）。
- 不泄露凭据、堆栈、原始 SQL；hint 为服务端固定模板，不回显上游原文。

### D3 StarRocks 方言元数据透出与中文列名提示

- 引擎识别：`resolveConnectionEngine(conn) === "starrocks"`，覆盖 `driver: starrocks`、`driver: starrocks-mysql` 与显式 `engine: starrocks`。
- **列源（R2-2）**：`nonAsciiColumns` 必须派生自字段暴露裁剪**之后**的列集（`trimDiscoveryPayload` 返回的 `columns`），不得使用裁剪前的上游元数据。被暴露策略排除的列名（如敏感中文列「身份证号」）不得出现在任何形态的 hint 中。
- **信封锚点（R2-12）**：`dialect`／`dialectHint` 与 `columns` 写在同节点——根节点 `columns`、`result.columns`、`result.structuredContent.columns` 或 `result.content[].text` JSON blob 之一；同一响应只写一份。
- additive 字段：

```json
{
  "dialect": "starrocks",
  "dialectHint": {
    "engine": "starrocks",
    "quoteChar": "`",
    "nonAsciiColumns": ["中文列名", "含 空格列"],
    "guidance": "StarRocks 源含中文/特殊列名，引用时须使用反引号包裹；避免 MySQL 专有嵌套括号语法。"
  }
}
```

- **边界（R2-10）**：`nonAsciiColumns` 最多 50 项、序列化后 ≤ 4 KiB；`guidance` ≤ 512 字节；超限按稳定顺序截断并保留计数（`truncated: true`，可选）。`guidance` 文案与过滤词取齐：仅声称“非 ASCII/空白/特殊符号列名”，不声称覆盖 ASCII 保留字或含点列名。
- 注入点必须在 trim 之后；trimmed 载荷仍含 hint；fail-closed `FIELD_EXPOSURE_UNAVAILABLE` 形态在 `result.detail.dialectHint` 保留固定提示（不含列名清单），并新增该 additive `detail` 键。
- 纯 MySQL 连接不得出现任何 `dialect`／`dialectHint` 键；与 REQ-030-012 的字段暴露合同衔接，SC-03 必须覆盖该反例。

### D4 StarRocks 静态反引号校验与运行时错误自愈

**静态校验**

- 覆盖 StarRocks 源的全部表达式载体（R2-11）：Manifest `columns[].expr`、overlay `columns[].expr`、`measures[].expr`、`segments[].expr`、`joins[].on`、`joins[].expr`。
- 复用 `webui/server/hive/doris-partition-profile.ts:58-100` 的 `maskDdl` 扫描语义：正确处理单引号字符串、`''` 双写、反斜杠转义、反引号 ` `` ` 转义与括号深度；不得用简单奇偶计数。
- 未闭合反引号 → 拒绝发布 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED`，报错包含 `sourceName`＋字段名＋脱敏后的表达式片段。
- 合法转义反引号放行。

**运行时归因**

- 仅对 `resolveConnectionEngine(conn) === "starrocks"` 生效；Doris 词表独立维护。
- `Unexpected input '('` → `upstream_dialect_error:starrocks_unexpected_paren`，`retryable: true`，hint 提示“检查括号/函数写法，改用简单单层聚合或 StarRocks 标准函数”。
- 标识符词法错 → `upstream_dialect_error:starrocks_identifier_quote`，`retryable: true`，hint 提示“中文列名请用反引号包裹”。
- 执行顺序：D4 分类先于/独立于过滤下推守卫（`webui/server/proxy/question-experience.ts:1546-1552`、`mcp-proxy.ts:5963-6010`）；命中方言错误时不得替换为“过滤条件下推”hint；`classifyFailure` 必须优先识别 `upstream_dialect_error:*` 并返回“用法与语义”。
- **重试收敛（R2-5）**：按问询作用域计数，键为 `identityId + turnScope + connectionId + sourceName + 方言 subtype 指纹`（指纹＝`sqlserver_missing_schema`／`starrocks_unexpected_paren`／`starrocks_identifier_quote` 之一；同 subtype 同 turn 合并计数）：
  - 有 `turnId` → `turn:<turnId>`；无 `turnId` → `scope:<credential/session>`（与 `QuestionBudget.scopeKeyFor` 同语义，`webui/server/proxy/question-experience.ts:559-563`）；
  - 每键最多注入 2 次完整 hint；第 3 次返回 `retryable: false` 与固定治理方提示；
  - 进程内 LRU（≤1024 键）、TTL 30 分钟；单实例假设与 QuestionBudget D-24 一致；跨身份隔离；同键计数按 `QuestionBudget` D-24 口径串行化（并发下不得出现第 3 次仍返回完整 hint 的越界）；
  - 命中后 `data.recovery` 形状为 `{ owner: "asker", action: "fix_input", phase: "executing", executionStatus: "failed", traceId, hint }`；`data.retryable` 与 `_meta.lucy.retryable` 同步；`_meta.lucy.recovery.hint` 镜像。
- 不在代理层用正则改写用户 SQL；若确认是 KTX 编译器缺陷，归档样本并转 KTX 上游 Issue，代理层只做提示止血。

## 3. 核心流程（伪代码）

```text
// 统一引擎解析
function resolveConnectionEngine(conn):
  explicit = lower(conn.engine ?? conn.dialect ?? conn.database_engine)
  if explicit: return normalize(explicit)   // mssql→sqlserver; starrocks-mysql→starrocks
  driver = lower(conn.driver ?? "")
  if driver in ["starrocks", "starrocks-mysql"]: return "starrocks"
  if driver in ["sqlserver", "mssql"]: return "sqlserver"
  if driver.includes("doris"): return "doris"
  ...

// D1 — knownSchemas 权威源（禁止自污染）
function resolveKnownSchemas(conn):
  live = probeSysSchemas(conn.defaultDatabase, { perQueryMs: 2000, totalMs: 10000, cacheTtlMs: 60000 })
  explicit = readExplicitKnownSchemas(conn)   // ktx.yaml known_schemas 或 config/known-schemas.yaml
  builtin = ["dbo", "sys", "information_schema", "guest"]
  if live.unavailable && explicit.empty: return { unavailable: true, schemas: builtin }
  return { unavailable: false, schemas: union(live.schemas, explicit, builtin) }

// D1 — SQL Server 发布前对象名校验
function validateSqlServerTableIdentity(conn, tableRef, knownSchemas):
  if resolveConnectionEngine(conn) != "sqlserver": return ok()
  if !isDottedIdentifier(tableRef): return reject("SQLSERVER_OBJECT_NAME_INVALID")
  segments = tableRef.split(".")
  if segments.length == 1 or segments.length >= 4:
    return reject("SQLSERVER_OBJECT_NAME_INVALID")
  if segments.length == 3: return ok()
  if knownSchemas.unavailable:
    return reject("SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE")
  if knownSchemas.schemas.has(lower(segments[0])):
    return ok(warning="SQLSERVER_AMBIGUOUS_TWO_PART")
  return reject(
    code="SQLSERVER_SCHEMA_SEGMENT_MISSING",
    hint=`请显式填写三段名，例如 ${segments[0]}.dbo.${segments[1]}`
  )

// D1 — 五入口共用；拒绝不可被 ack 越过
function gateOnPublish(conn, candidate):
  physical = candidate.table
  if resolveConnectionEngine(conn) == "sqlserver" && !physical:
    return reject("SQLSERVER_PHYSICAL_TABLE_REQUIRED")
  return validateSqlServerTableIdentity(conn, physical, resolveKnownSchemas(conn))

// D3 — StarRocks lucy_read_source 方言提示（trim 之后、仅暴露列）
function enrichReadSourceMeta(conn, trimmedPayload):
  if resolveConnectionEngine(conn) != "starrocks": return trimmedPayload
  columns = columnsAtSameNodeAsPayload(trimmedPayload)   // 已裁剪
  nonAscii = columns.filter(c => /[^\x00-\x7F]|\s/.test(c.name)).slice(0, 50)
  node = payloadNode(trimmedPayload)
  node.dialect = "starrocks"
  node.dialectHint = {
    engine: "starrocks",
    quoteChar: "`",
    nonAsciiColumns: nonAscii.map(c => c.name),
    guidance: nonAscii.length > 0
      ? "StarRocks 源含中文/特殊列名，引用时须使用反引号包裹；避免 MySQL 专有嵌套括号语法。"
      : "当前源为 StarRocks 方言，请使用 StarRocks 标准聚合与函数语法。"
  }
  return trimmedPayload

// D2 & D4 — 上游方言错误归因（结构化码优先，不篡改 SQL）
function classifyUpstreamDialectError(conn, payload):
  engine = resolveConnectionEngine(conn)
  code = extractUpstreamSqlServerErrorNumber(payload)
  if engine == "sqlserver" && code == 208:
    return { tag: "upstream_dialect_error:sqlserver_missing_schema", retryable: false, action: "handoff" }
  if engine == "sqlserver" && matchesExactlyTwoPartObjectName(payload):
    return { tag: "upstream_dialect_error:sqlserver_missing_schema", retryable: false, action: "handoff" }
  if engine == "starrocks":
    if /Unexpected input '\('/i.test(errorText(payload)):
      return { tag: "upstream_dialect_error:starrocks_unexpected_paren", retryable: true, action: "fix_input" }
    if /mismatched input|extraneous input/i.test(errorText(payload)):
      return { tag: "upstream_dialect_error:starrocks_identifier_quote", retryable: true, action: "fix_input" }
  return null

// D4 — 每问询收敛（turn 级；无 turnId 回退 credential/session）
function dialectHintFor(identity, turnId, credentialScope, connId, sourceName, fingerprint):
  scope = turnId ? `turn:${turnId}` : `scope:${credentialScope}`
  key = `${identity.userId}|${scope}|${connId}|${sourceName}|${fingerprint}`
  count = dialectState.bump(key)   // LRU 1024, TTL 30min, 单实例
  if count >= 3: return { retryable: false, hint: "已多次命中同类方言错误，请联系治理方检查语义资产。" }
  return { retryable: true, hint: <fixed template by subtype> }
```

## 4. 验收标准（SC-01–SC-10）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | SQL Server 对象名矩阵：两段脏名（`BIDM.dm_app_test_voucher_sum`）拒绝并返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING`＋三段名建议；两段已知 schema（`dbo.orders`）放行并在 `data.warnings` 与 `newSummary.warningCodes` 返回 `SQLSERVER_AMBIGUOUS_TWO_PART`；三段点分名（`BIDM.dbo.t`）放行；单段/四段/临时表/方括号名返回 `SQLSERVER_OBJECT_NAME_INVALID`；`acknowledgeQueryBindRisk:true` 不得放行脏名；修正为三段名后同一响应**不得**出现“期望两段”反向 warning。 | 单测＋集成测试 |
| **SC-02** | SQL Server 运行时归因：模拟 208／`Invalid object name 'BIODS.uss_instance_info'`，`lucy_query` 保持失败并给出固定 hint；`data.recovery` 同时含 `action="handoff"`、`traceId`、`hint`，`data.retryable=false`，`_meta.lucy.recovery.hint` 与 `_meta.lucy.retryable` 镜像；审计 `decision_reason=upstream_dialect_error:sqlserver_missing_schema`、`reason_code=upstream_error`、`error_category=upstream_failed`、`failureDimension=用法与语义`；三段名报错不得命中；**三段名＋208 不得命中**；**首段∈`knownSchemas` 的合法两段名＋208 不得命中**（退回泛化 `upstream_error`）；无结构化码且不命中受控中文形态时退回泛化 `upstream_error`。 | 单测 |
| **SC-03** | StarRocks 方言提示：`starrocks`／`starrocks-mysql` 源返回 `dialect` 与 `dialectHint.nonAsciiColumns`；**被字段暴露裁剪的中文列不得出现在任何形态的 hint 中**（成功、trimmed、fail-closed 三形态）；纯 MySQL 源无任何 dialect 键；`nonAsciiColumns` ≤50 项且 ≤4 KiB；fail-closed 在 `result.detail.dialectHint` 给固定提示且无列名清单。 | 单测＋集成测试 |
| **SC-04** | StarRocks 运行时分类：`Unexpected input '('` 与标识符词法错返回 `retryable:true`＋对应 hint；`data.recovery.action="fix_input"` 且保留 traceId；同错误指纹第 3 次返回 `retryable:false`＋治理方提示；跨问询计数重置、跨身份隔离、无 turnId 走声明的回退作用域；报错文本同时满足 `AS field`＋`STRUCT(` 时仍返回方言归因而非过滤下推 hint；审计 `failureDimension` 不为“过滤条件下推”。 | 单测＋集成测试 |
| **SC-05** | StarRocks 静态反引号：覆盖 Manifest `columns[].expr`、overlay `columns[].expr`、`measures[].expr`、`segments[].expr`、`joins[].on`、`joins[].expr`；合法 ` `` ` 转义放行；未闭合拒绝 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` 并指明 sourceName＋字段名。 | 单测 |
| **SC-06** | `knownSchemas` 自污染反例：`enabled_tables` 含 `BIDM.dm_x`、live `sys.schemas` 不含 `BIDM` 时，仍拒绝且断言 `knownSchemas` 不含 `bidm`；枚举失败且无显式白名单时返回 `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；`known_schemas`（或回退 `config/known-schemas.yaml`）显式白名单可放行；含该键的 ktx.yaml 被 KTX 正常加载；探针悬挂时在 10s 预算内拒绝且锁及时释放。 | 单测＋集成测试 |
| **SC-07** | SQL Server 缺省 `table:`：新建表追加（`POST /api/schema-manifests/:conn/:schema/tables`）未填 `table:` 时返回 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`（dryRun 与正式写入同拒），不得静默生成 `${schema}.${table}`；三段名追加放行并与启用表闭环。 | 单测＋集成测试 |
| **SC-08** | 五入口一致性：`writeSourcePatch`、`writeSourceYamlImport`、`writeSchemaManifestAppend`、`semantic-batch-service` staging/publish、`semantic-assets` 上传/发布对同一脏名全部拦截、同一错误码；被拒发布无 `promoting` 残留、无 journal；并发双发均拒绝；未改动脏文件重复发布仍拒绝；`LUCY_SQLSERVER_TABLE_IDENTITY_GATE=0` 时审计记录 `gate_disabled`；`LUCY_STARROCKS_DIALECT_GATE=0` 时审计记录 `starrocks_gate_disabled`；多连接冷缓存批量发布在声明的单次发布聚合预算内完成或拒绝。 | 集成测试 |
| **SC-09** | 审计与提示安全：hint 为固定模板；`reason_param` 过 `redactAuditText` 且 ≤128 字节；`nonAsciiColumns`/`guidance` 不超上限；无凭据、堆栈、原始 SQL 或未脱敏中文列名回显。 | 单测 |
| **SC-10** | 显式回归：`enabled-table-identity.test.ts`、`semantic-query-bind-guard.test.ts`、`mcp-proxy-audit-meta.test.ts`、`api.semantic-assets.publish.test.ts`、REQ-0196 `sqlserver-connection-full-loop` 套件全绿；`QUERY_BIND_DIALECT_HINT` 旧断言已按 D1 新语义改写并有 diff 清单；`data-qa-instructions.md` 重试口径与 D4 收敛一致，且 `mcp-proxy.ts` `staticCoreRuleLines` 内联镜像行同步更新（双载体 diff 清单）。 | 既有 vitest＋UAT |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（本条涉及语义校验规则、元数据透出与错误分类，隔离 Docker `lean` 栈＋模拟/实机 SQL Server 与 StarRocks 错误样本即可完成全链路验收）。
- 样本补采（S3 硬前置）：至少 3–5 条 StarRocks `Unexpected input '('` 原始入参与 KTX 编译 SQL；至少 1 条 SQL Server 中文 lcid 下的 208 报错原文；至少 1 份 KTX MCP 错误信封样本（用于验证结构化错误号可达性）。采样结论必须在 S3 开发授权前回填 D2/D4 词表；未回填不得开发，若采样推翻词表则按变更流程修订后再确权。

## 6. 边界与不做

- 不改 KTX 源码，不重写 KTX 内部生成的任意 SQL AST。
- 不自动改写客户磁盘上存量的 SQL Server 语义 YAML；存量治理另立工具或专项。
- 不新增独立 StarRocks 驱动；`project.ts` 的 wire protocol 映射保持不变。
- 不支持方括号转义、单段、四段及以上、链接服务器、临时表；这些统一返回 `SQLSERVER_OBJECT_NAME_INVALID`。
- 不新增审计列、`ReasonCode` 或 span 属性键；`upstream_dialect_error:*` 只落 `decision_reason`／`reason_param`。
- 不改 WebUI 导航 IA；不改变既有成功数据键与工具签名，仅新增 additive 字段。

## 7. 风险与缓解

| 风险 | 缓解 |
|---|---|
| `sys.schemas` 枚举在只读账号下无权限或超时 | 显式白名单；两段名 fail-closed；探针 2s/10s 预算与 60s 缓存；错误码可操作 |
| `known_schemas` 被 KTX 严格解析拒绝 | 开工前置实查；不可容忍时回退 `config/known-schemas.yaml` |
| SQL Server 报错本地化导致文本匹配失效 | 结构化 error number 208 优先；无结构化码时按采样受控词表或显式不归因；P4 判据不夸大 |
| `Unexpected input '('` 部分源于 KTX 内部 SQL 生成器 | 开工前抽样定性；代理层只提示止血；确认 KTX 缺陷则登记上游 Issue |
| 缺省 `table:` 阻断影响既有导入流程 | 错误信息给出明确 nextSteps；UAT 覆盖五入口 |
| 两段名歧义 warning 被客户端忽略 | `data.warnings`＋`newSummary.warningCodes` 双通道可检索；治理方可按 code 聚合 |
| 重试收敛误伤正常重试 | 仅对同一键计数；第 3 次降级；跨问询重置；跨身份隔离 |
| 审计回显列名造成日志注入 | 固定模板＋`redactAuditText`＋列数/字节上限；列名仅进结构化字段 |
| 发布锁内探针拖慢写入 | 60s 缓存＋2s/10s 预算；超时 fail-closed；回滚开关 |

## 8. 待委托人拍板的开放项

1. 确认 D1 拒绝不可被任何 ack 越过（唯一执行点＝窗口门禁）。
2. 确认重试收敛为 turn 级作用域（无 turnId 回退 credential/session），第 3 次降级。
3. 确认 `known_schemas` 的承载：KTX 容忍则用 ktx.yaml，不容忍则回退 `config/known-schemas.yaml`。
4. 确认结构化错误码不可达时的取舍：受控中文词表 vs 显式不归因（影响 P4 判据）。
5. 确认 D2=`handoff`、D4=`fix_input` 的 recovery.action 口径。
6. 确认 `nonAsciiColumns` 仅含暴露列，且上限 50 项/4 KiB。
7. 确认 `SQLSERVER_AMBIGUOUS_TWO_PART` 的响应通道为 `data.warnings`＋`newSummary.warningCodes`。
8. 确认回滚开关 `LUCY_SQLSERVER_TABLE_IDENTITY_GATE` 的命名与发版说明归属。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-11 初稿：承接生产工单 P2-1（SQL Server 缺 `dbo` 30 次）与 P2-2（StarRocks 中文列名与括号语法报错 63 次），定档 `v0.42.0`。 |
| v0.2-draft | 2026-12-11 第 1 轮对抗性评审后修订：修复 3 P0、9 P1、8 P2；验收扩展为 SC-01–SC-10。 |
| v0.3-draft | 2026-12-11 第 2 轮对抗性评审后修订：补齐第五发布入口（append）、`nonAsciiColumns` 与字段暴露求交、`known_schemas` KTX 键名实查、D1 不可 ack 越权、重试收敛作用域/键/回退、结构化错误码可达性、recovery.action 合并与 `_meta` 镜像；补 R2-8–R2-17 的 P2 条款。 |
| v0.4-draft | 2026-12-11 第 3 轮（终局）对抗性评审后修订：R3-1 的 D2 交叉核对与 SC-02 双反例；五入口窗口改述、mssql 归一表述与 L1 签名、指纹/串行化、warning 形状、StarRocks 回滚开关、SC-10 代码镜像、标识符字符集、错误信封路径、单次发布聚合预算、guidance 文案取齐。 |
| v1.0 | 2026-12-12 终稿定稿：冻结 R1–R3 全部裁决与 SC-01–SC-10；登记 S2 终稿确权记录与两项 S3 硬前置；不改变 v0.4 合同内容。 |
| v1.1 | 2026-12-14 StarRocks 真实 UAT 收口：外部 `lucy_ro` StarRocks（`10.69.65.62:8090`）跑 `MEV-R0`／`MEV-03`／`MEV-05` PASS，`MEV-04` 受控载荷手工；修复 `lucy_read_source` YAML 载荷的方言提示派发与 UAT `MEV-05` 文件名／断言；合同条文不变。 |
