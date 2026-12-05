# Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-06／产品线 `0.40.0`（`lucy-v0.40`） |
| 功能编号 / 优先级 | **REQ-0197**／**P0（0.40 核心·波次 4·连接闸）**，承接总册 `REQ-0190`（W4-4）及 L25-10 执行波 |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。草案；终稿未确权；未获开发授权；测试台 `NOT RUN`（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 已登记）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 需求来源 | 委托人 2026-12-05 将 Hive 升级纳入 0.40 核心连接闸（波次 4）并要求由 `planned` 晋级 `verified`；2026-12-06 授权起草本 Spec 套件 |
| 实施主体 | `webui/server/hive/*`、`webui/server/admin/routes/hive.ts`、`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/connections/EditConnectionDialog.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`deploy/compose/`、`scripts/smoke/`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`；不修改 `@kaelio/ktx` 源码；不污染 `ktx.yaml`；不改 WebUI 主导航 IA |
| 实施计划 | [Plan](../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) |
| 测试台 | [UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-06 初稿落盘。承接 `REQ-0190`（W4-4）与既有已收口 Hive 编译侧／执行侧 Wave A，定义 `/connections` 管理面 Hive 新建／编辑／连通探测／分区画像展示与采集、隔离 Docker HiveServer2 冻结样本夹具（二级分区表＋非分区表）、可复跑 `smoke:p0:hive-demo` 与由 `planned` 晋级 `verified` 的完整验收合同（SC-01–SC-12）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在不回开编译侧（V01／V02／V06）与问数执行波 Wave A（HQ-01–HQ-18）已收口出口的前提下，治理方可在 WebUI `/connections`（或管理 API）安全创建并编辑 Hive（HiveServer2）直连配置（持久化至 `webui/config/hive-connections.yaml`，不污染 `ktx.yaml`，编译进程零 HS2 凭据），完成真实 HS2 连通测试、数据库／表／列与有序分区画像采集（`partitioned`／`unpartitioned`／`unknown` 三态）并生成／发布合规语义资产；授权 Agent 经统一 MCP Proxy（`lucy_catalog`、`lucy_explain_query`、`lucy_read_source`、`lucy_query`）可在真实隔离 Docker HiveServer2 上受分区谓词门禁（HQ-D1–HQ-D8）、ACL、Row Policy 与类型保真保护完成只读问数；并产出可复跑实机证据使 Hive 在 `database-support-matrix.md` 由 `planned` 晋级 `verified`。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker HiveServer2 冻结样本夹具自动化冒烟（`npm run smoke:p0:hive-demo`）、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 分区门禁／ACL／行策略／类型保真实机验收（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`）。
- 不在本条出口：回开或改写编译侧 V01／V02／V06 或执行侧 HQ-01–HQ-18 既有出口；经 Doris／SelectDB／Trino 冒充 Hive 直连；客户专网 Kerberos／LDAP 生产集群现场组合认证与离线 amd64 出包（归 `HIV25` 独立发布取证）；DML／DDL、`ADD JAR`、`SET`、`USE`、Agent 自定义 JDBC URL／JAR 或跨连接联邦；修改 `@kaelio/ktx` 源码。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：Hive 问数仅在本地合成夹具验证过，缺少真实 HS2 上的分区画像披露、分区门禁与类型保真实机保障；**报告面**：未触碰 | **问数面**：经 `lucy_catalog` 可见真实分区键与分区状态，通过统一 MCP 入口在真实 HS2 上稳定完成有界分区问数，且 `decimal`/`bigint` 零精度丢失；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-06`、`SC-07`、`SC-08`、`SC-09` | — |
| P2 治理方 | **语义口径面**：`/connections` 无法新建／编辑 Hive 连接或查看分区画像采集状态，只能手改 `hive-connections.yaml`；**权限授权面**：复用既有 Role/ACL 与行策略 | **语义口径面**：在 `/connections` 可新建／编辑 Hive 连接、执行 HS2 连通测试、触发元数据与分区画像采集并在卡片／详情中直观查看 `partitioned`/`unpartitioned`/`unknown` 状态与分区键；**权限授权面**：复用既有启用表范围、Role/ACL 与行策略，并与分区门禁合取生效 | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-05`、`SC-11` | — |
| P3 运维方 | **交付运维面**：Hive 处于 `planned` 且无真实 Docker HS2 隔离夹具与可复跑冒烟；**运行观察面**：复用既有审计 | **交付运维面**：具备标准化隔离 Docker HiveServer2 夹具、可复跑 `smoke:p0:hive-demo` 实机证据，矩阵晋级 `verified`；**运行观察面**：编译成功、门禁拒绝与 JDBC 执行审计清晰分列 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-09`、`SC-10`、`SC-12` | — |
| P4 管理层 | Hive 停留在 `planned`，无法纳入 0.40 明确支持连接清单 | Hive 达成隔离 Docker HS2 实机 `verified` 认证，支撑 0.40 连接闸承诺 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。既有 KTX 连接（MySQL／PostgreSQL／Doris／StarRocks／SQLite）及已收口的 Hive 编译侧与 Wave A 执行链零退化；Hive 独立存于 `hive-connections.yaml`，不污染 `ktx.yaml`。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。`lucy_catalog` 主动披露分区键与分区状态，且 `lucy_explain_query` 无需触发 JDBC 即可预检分区门禁；门禁拒绝返回稳定码 `hive_partition_predicate_required`／`hive_partition_status_unknown` 及修复提示。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-07`/`SC-08` 验缺分区谓词、仅 LIMIT、仅行策略、跳级约束、窗口 `PARTITION BY`、`unknown` 状态、越权与写语句拒绝（JDBC 调用次数＝0）；`SC-06`/`SC-08` 验有界等值、有界前缀、非分区表与行策略合取在真实 HS2 上成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker Compose 内置轻量 HiveServer2 容器与确定性只读样本夹具，零外部集群凭据依赖。 |

## 1. 关键设计裁决（D1–D6）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 管理面 `/connections` 接入与配置隔离** | ① 在 `/connections`（`ConnectionOverview`、`CreateConnectionDrawer`、`EditConnectionDialog`）正式开放 `Hive（HiveServer2）` 类型（默认端口 `10000`，仅支持只读、受管参数：host、port、database、authMode、username、passwordRef/secret、tls 选项；**禁止**透传任意自定义 JDBC URL、JAR 或会话初始化语句）；② **配置与凭据严格隔离（沿用 HQ-D9）**：所有 Hive 连接持久化至 `webui/config/hive-connections.yaml`（由 `webui/server/admin/routes/hive.ts` 承接，不写入 `ktx.yaml`），凭据仅以引用落地、只提供给受管 Hive JDBC Worker，编译进程零 HS2 凭据；③ 连接编辑支持 dryRun 预览、HS2 连通测试、失败自动回滚与配置审计。 | 任何把 Hive 写入 `ktx.yaml`、向编译进程暴露 HS2 凭据、或允许自定义 JDBC URL／JAR 的实现一律拒绝。 |
| **D2 真实 HS2 元数据与分区画像采集** | 打通受管 Hive JDBC Worker 对真实 HiveServer2 的只读元数据采集（复用 `webui/server/hive/partition-profile.ts`）：采集 database（映射为 Schema）、table、column、类型、注释及**有序分区键列表** `partitionKeys: [{ name, position, type }]`；严格执行三态（`partitioned`／`unpartitioned`／`unknown`），写入已发布语义资产供 `lucy_catalog` 披露与分区门禁消费；前端连接卡片与表清单清晰展示每张表的分区状态与分区键（Protected DOM）。 | 采集失败或不完整必须标记 `unknown`（不得降级为 `unpartitioned` 放行问数）；未登记分区键的分区表不得发布为可问数。 |
| **D3 真实 HS2 分区谓词门禁与只读执行（承 HQ-D1–HQ-D11）** | 复用既有 `ast-check.ts`、`partition-gate.ts`、`row-policy.ts`、`jdbc-worker.ts` 与 `proxy-hook.ts` 在真实 HS2 链路闭环：① 分区表在聚合前必须具备从 `p1` 起的连续有界前缀谓词（等值／非空 `IN`／闭区间）；`LIMIT`、行策略、窗口 `PARTITION BY`、跳级约束（仅 `p2` 无 `p1`）均返回 `hive_partition_predicate_required` 且 **JDBC 调用次数＝0**；② `unknown` 状态返回 `hive_partition_status_unknown` 且 JDBC＝0；③ `lucy_explain_query` 仅返回编译＋AST＋分区门禁诊断，JDBC 业务执行次数＝0；④ 拒绝一切 DML／DDL／`ADD JAR`／`SET`／`USE`／分号多语句；⑤ `decimal`/`bigint` 严格保真为字符串，不得经 JS `number` 丢精度。 | 门禁失败后仍触发 JDBC、或 `decimal`/`bigint` 丢精度、或 `unknown` 被当非分区表放行，均构成停止交付缺陷。 |
| **D4 隔离 Docker HiveServer2 冻结样本夹具** | 新增隔离 Docker Compose 夹具（`deploy/compose/docker-compose.hive-demo.yml`，内置真实轻量 HiveServer2 容器与初始化种数脚本；种数与 Lucy 只读查询分离）与可复跑脚本 `npm run smoke:p0:hive-demo`：**冻结样本真值**（测试启动前一次性建表灌数，运行期严禁自插自查）：① 二级分区表 `orders_part`（分区键有序 `p1 = dt STRING, p2 = region STRING`；业务列 `order_id BIGINT`、`amount DECIMAL(18,2)`、`customer_id STRING`；固定 6 行：`dt='2026-12-01', region='East'` 2 行 `amount = 100.50, 200.25`（小计 `300.75`），`dt='2026-12-01', region='West'` 2 行 `amount = 100.00, 100.00`（小计 `200.00`），`dt='2026-12-02', region='East'` 1 行 `amount = 150.00`，`dt='2026-12-02', region='North'` 1 行 `amount = 50.00`；`dt='2026-12-01'` 合计 `row_count = 4`、`total_amount = "500.75"`；`dt='2026-12-01' AND region='East'` 合计 `row_count = 2`、`total_amount = "300.75"`；含大整数 `order_id = 9007199254740993` 验 `bigint` 保真）；② 非分区表 `people_dim`（3 行：`East`/`West`/`North` 各 1 行）。 | 禁止用合成 mock 替代真实 HS2 容器；禁止用 Doris／SelectDB 外部 Catalog 冒充 Hive 直连；禁止脚本自插自查。 |
| **D5 统一准入、ACL 与行策略合取** | Hive 连接经与 KTX 连接同一道 Lucy MCP Proxy 准入（身份、启用表范围、表级 ACL、Row Policy、预算、审计账本）后分流至 Hive 执行链；行策略（如 `region = 'East'`）与分区边界合取生效：仅配行策略但缺分区边界仍拒绝，二者兼备时在真实 HS2 上严格返回交集真值（如 `dt='2026-12-01'`＋行策略 `region='East'` → `row_count = 2`、`total_amount = "300.75"`）。 | 不得绕过统一 MCP 准入或因行策略成立而豁免分区门禁。 |
| **D6 支持矩阵由 `planned` 晋级 `verified`** | 冒烟 `smoke:p0:hive-demo` 通过且 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`（`HIVE-R0`–`HIVE-07`，含真实前台 Chrome 1920×1080 与分列计时）跑次报告落盘后，将 `docs/governance/database-support-matrix.md` 中 Hive 从 §3.1 移入 §3 正式矩阵并由 `planned` 正式**晋级 `verified`**（登记 `smoke:p0:hive-demo`、UAT 跑次指针与边界说明：不含客户专网 Kerberos 组合），同步 `docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针），随后执行 `HIVE-08` 核验矩阵指针后整体判 PASS。 | 未有真实 HS2 Docker 实机 evidence 前不得晋级 `verified`；不得回写修改既有 `lucy-20261030-hive-query-execution-spec.md` 已收口证据。 |

## 2. 核心流程（伪代码）

```text
// 1. 管理面创建／编辑 Hive 连接与元数据采集（webui/server/admin/routes/hive.ts）
function createOrUpdateHiveConnection(input):
  assertNoCustomJdbcUrlOrJar(input)
  assertReadOnlyMode(input)
  secretRef = persistHiveCredentialRef(input.id, input.password) // 仅 JDBC worker 可读
  writeHiveConnectionsYamlAtomic(input.id, { host, port: input.port ?? 10000, database, authMode, secretRef })
  testResult = jdbcWorker.testConnection(input.id)
  if testResult.status != "ok":
    rollbackHiveConnectionsYaml()
    throw ConnectionTestFailedError(testResult.reason)
  recordConfigChange("hive_connection_upsert", input.id, ...)
  return { written: true, connection, executionRuntimePending: true }

// 2. 真实 HS2 分区画像采集（webui/server/hive/partition-profile.ts）
function syncHiveMetadataAndPartitionProfile(connId, database):
  // 经受管 JDBC Worker 读取表、列与有序分区键（SHOW TABLES / DESCRIBE FORMATTED）
  // 有分区键 -> partitioned；明确无分区键 -> unpartitioned；异常 -> unknown
  // 写入语义资产与分区画像供 lucy_catalog 与 partitionPredicateGate 消费

// 3. MCP 运行时问数（复用既有 webui/server/hive/pipeline.ts）
// 统一准入 -> 来源闭包 -> unknown 拒绝 -> Hive 编译桥（零凭据）-> AST/行策略证明
// -> 分区谓词门禁（HQ-D3–D8）-> 准入账本 -> 受管 JDBC Worker(真实 HS2) -> 类型保真(decimal/bigint) -> 审计
```

## 3. 合同与验收（SC）

| ID | 必做验收 |
|---|---|
| SC-01 | WebUI `/connections` 新建／编辑 Hive 连接（默认端口 `10000`，固定只读）落盘至 `webui/config/hive-connections.yaml` 且零污染 `ktx.yaml`；拒绝自定义 JDBC URL／JAR 或写模式入参；编译进程环境变量与配置快照零 HS2 凭据 |
| SC-02 | HS2 连通测试对错误凭据、不可达端口、认证失败按原因分类提示；连接编辑探测失败时自动回滚 `hive-connections.yaml` 并留配置审计 |
| SC-03 | 针对真实 Docker HS2 触发元数据与分区画像采集，准确识别二级分区表 `orders_part`（`partitionStatus = partitioned`，有序分区键 `[dt, region]`）与非分区表 `people_dim`（`partitionStatus = unpartitioned`）；模拟元数据采集失败表记为 `unknown`（绝不降级为 `unpartitioned`） |
| SC-04 | `/connections` 卡片与表清单直观展示 Hive 分区状态与有序分区键；支持基于采集结果生成并发布语义资产与维护启用表范围 |
| SC-05 | 授权 Agent 调用 `lucy_catalog` 可清晰发现 Hive 连接、表、`partitionStatus` 与有序 `partitionKeys`，并能通过 `lucy_explain_query` 获取编译＋AST＋分区门禁诊断（JDBC 业务执行次数＝0） |
| SC-06 | 在隔离 Docker 真实 HS2 上，全量授权 Agent 经纯 MCP `lucy_query` 执行：① 有界等值（`dt='2026-12-01' AND region='East'`）返回 `row_count = 2`、`total_amount = "300.75"`；② 有界前缀（仅 `dt='2026-12-01'`）返回 `row_count = 4`、`total_amount = "500.75"`；③ 非分区表 `people_dim` 无需分区谓词返回 3 行；④ 大整数 `order_id = "9007199254740993"` 与 `DECIMAL(18,2)` 字符串保真零精度丢失 |
| SC-07 | 真实 HS2 链路分区门禁与只读负控全拦截（均 **JDBC 调用次数＝0**、`access_log` 明确记录门禁拒绝）：① 缺分区谓词；② 仅 `LIMIT 10`；③ 仅行策略无分区谓词；④ 跳级约束（仅 `region='East'` 无 `dt`）；⑤ 仅窗口 `PARTITION BY dt`；⑥ `unknown` 状态表（返回 `hive_partition_status_unknown`）；⑦ DML／DDL／`ADD JAR`／`SET`／`USE`／分号多语句 |
| SC-08 | 配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 拒绝且 JDBC＝0、`access_log.outcome = denied`；② 受限 Agent 查询 `orders_part` 带 `dt='2026-12-01'` 时，行策略与分区边界合取生效，严格返回 `row_count = 2`、`total_amount = "300.75"` 且零 `West`/`North` 行 |
| SC-09 | 审计账本严格区分「编译成功」「门禁拒绝（零 JDBC attempt）」与「JDBC 真实执行成功」；既有 KTX 连接（MySQL／PG／SQLite）回归零退化 |
| SC-10 | 新增隔离 Docker Compose 夹具 `deploy/compose/docker-compose.hive-demo.yml` 与可复跑冒烟脚本 `npm run smoke:p0:hive-demo`（冻结样本，严禁自插自查、严禁 Doris 冒充），全链路实机跑通并退出 0 |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 Hive 新建、编辑、连通测试、分区画像同步查看与启用表闭环；所有技术标识（`Hive`、`HiveServer2`、`HS2`、`JDBC`、`partitioned`、`unpartitioned`、`unknown`、分区键列名、拒绝码）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` |
| SC-12 | 冒烟通过且 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（Hive 从 §3.1 移入 §3 正式矩阵并由 `planned` 晋级 `verified`）、`docs/user-guide/data-sources.html` 与 `docs/governance/version-matrix.md` §4（仅更新命令指针） |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页创建或编辑 Hive（HiveServer2）连接、同步元数据与分区画像并确认启用表，使 Hive 表在分区门禁保护下进入可授权、可问数状态。
- 状态：首访：连接概览页展示 Hive 连接卡片（含引擎徽标 `Hive`、HS2 端点、固定「预期只读」及分区画像摘要）；空：不适用：沿用既有连接列表空态；加载：HS2 连通测试与元数据／分区画像同步期间沿用按钮禁用与进行中文案；错误：HS2 连通失败（超时／认证失败／拒绝连接）或分区画像采集失败（`unknown`）时就地展示可读原因与修复指引，不静默吞错；0 条：目标 Hive 库无用户表时明确提示「库内未发现用户表」；成功：保存后卡片展示「预期只读」、表清单标注 `partitioned`（含顺序分区键）或 `unpartitioned`；部分：部分表分区画像采集失败标记 `unknown` 并说明原因，不影响其余已确认表。
- 主动作：新建连接抽屉「确认创建」、编辑弹窗「保存变更」、元数据同步抽屉「保存／同步」为各自弹窗内唯一 primary，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：新建表单选择 Hive 自动带出默认端口 `10000` 与固定只读提示；连接卡片与表清单清晰展示分区状态三态与有序分区键（如 `dt, region`），让治理方一眼识别分区门禁前置。
- 术语：复用「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」及 `lucy-20261030-hive-query-execution-spec.md` 已登记术语（`Hive Table Partition`、`Partition Key`、`Partition Bound`、`Partition Predicate Gate`、`Hive JDBC Worker`、`HiveServer2`）；技术标识与错误码均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与分区画像三态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜Hive 连接卡片头与键值区｜展示引擎徽标 `Hive`（`translate="no"`）、HS2 主机／端口／库名、固定「预期只读」及连通健康状态
- E2｜/connections｜加载｜HS2 连通探测与分区画像同步进行态｜连通测试与元数据采集期间禁用主动作按钮并展示进行中文案
- E3｜/connections｜错误｜HS2 连通失败与参数校验提示｜端口不可达／认证失败／非法参数分类提示，不静默吞错
- E4｜/connections｜0 条｜空 Hive 库提示｜当目标库无用户表时明确提示未发现用户表
- E5｜/connections｜成功｜表清单与分区画像展示｜清晰标注每张表的 `partitioned`（含顺序分区键 `dt, region`）或 `unpartitioned`，并可直达「维护启用表范围」
- E6｜/connections｜部分｜单表分区状态 `unknown` 提示｜采集异常表清晰标注 `unknown` 并说明拒绝问数原因，不误标为非分区表
- E7｜/connections｜主动作｜新建／编辑／同步唯一 primary 入口｜新建抽屉「确认创建」、编辑弹窗「保存变更」、同步抽屉确认按钮各自作为唯一 primary
- E8｜/connections｜决定信息｜表单与分区画像决定信息｜自动填充默认端口 `10000`、固定「预期只读」、分区键顺序与三计数预览

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（全部复用既有术语及 `lucy-20261030-hive-query-execution-spec.md` 已登记术语：`Hive Table Partition`、`Partition Key`、`Partition Bound`、`Partition Predicate Gate`、`Hive JDBC Worker`、`HiveServer2`；技术标识 `Hive`、`HiveServer2`、`HS2`、`JDBC`、`JRE`、`partitioned`、`unpartitioned`、`unknown`、`hive_partition_predicate_required`、`hive_partition_status_unknown`、`dialect=hive` 及分区键列名 DOM 节点须加 `translate="no"` 与 `className="notranslate"`）。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

完全复用 `/connections` 既有连接卡片、`CreateConnectionDrawer`、`EditConnectionDialog` 与 `StatusPill` 原语；不新增一级／二级主导航或页内 Tab；落地前须通过 `npm run lint:design-system` 与 `npm run lint:terminology`。

### Exceptions (If Any)

无。

### Follow-up Needed

本稿现处 `S1｜v0.1-draft`，待交叉评审与委托人终稿确权及开发授权后进入实施；开发与隔离 Docker HS2 冒烟、真实前台浏览器跑次（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`）全绿并回填支持矩阵（`planned` → `verified`）后方可收口（S5）。
