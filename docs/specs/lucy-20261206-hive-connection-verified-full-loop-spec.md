# Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Hive 数据连接管理面接入与 Docker 实机 `verified` 认证 Spec |
| 文档类型 / 版本 | 产品功能合同（数据连接闭环与 `verified` 认证）／**v1.5** |
| 日期 / 目标版本 | 2026-12-06／冻结，暂不推进（常青池目标版本 `—`；原挂 `v0.45.0`，2026-12-27 委托人指示冻结） |
| 功能编号 / 优先级 | **REQ-0197**／**P1（冻结，暂不推进；原 `v0.45.0`，2026-12-27 委托人指示冻结）**，承接 `REQ-0190` W4-4 与 L25-10 执行波 |
| 阶段 | S3 |
| 状态 | S3｜v1.5；冻结，暂不推进。2026-12-27 委托人指示冻结本 Spec，正式 UAT、矩阵晋级与收口暂停。2026-12-07 代码已提前合入 `lucy-v0.40`（`dd28cea5`），已合入代码保留。测试台 `NOT RUN`；支持矩阵 `planned`；功能合同未收口。重启须委托人重新明示 |
| 需求来源 | 委托人 2026-12-05 将 Hive 升级纳入 0.40 核心连接闸（波次 4）并要求由 `planned` 晋级 `verified`；2026-12-06 授权起草并批准「将 Hive 作为 Lucy 原生支持对象」的四项架构裁决 |
| 实施主体 | `webui/server/hive/*`（含内置受管 Node.js HS2 Thrift/TCLIService Worker、`partition-profile.ts` 真实采集解析器、`source-closure.ts` `partition_keys` 承载、`partition-gate.ts` 三项定向修补、`proxy-hook.ts` 生产期上下文装配）、`webui/server/admin/routes/hive.ts`、`webui/server/project.ts`、`webui/server/index.ts`、`webui/server/semantic-assets.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy-capability.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/src/lib/connectionId.ts`、`webui/src/components/CreateConnectionDrawer.tsx`、`webui/src/components/connections/HiveConnectionDrawer.tsx`、`webui/src/components/connections/HiveCardProbe.tsx`、`webui/src/pages/connections/ConnectionOverview.tsx`、`deploy/compose/`、`scripts/smoke/`、`webui/docs/00-product-terminology-standard.md`、`docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md`、`docs/user-guide/data-sources.html`；不修改 `@kaelio/ktx` 源码；不污染 `ktx.yaml`；不向基础镜像引入 JRE；不改 WebUI 主导航 IA |
| 交叉审阅 | [2026-12-06-req0197-hive-connection-cross-review.md](../reviews/2026-12-06-req0197-hive-connection-cross-review.md) |
| 实施计划 | [Plan](../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) |
| 测试台 | [UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.5 | 2026-12-27 委托人指示冻结本 Spec，暂不推进。阶段维持 `S3`；常青池目标版本置 `—`，自 `v0.45.0` 拉取清单解绑。已合入代码保留；测试台仍 `NOT RUN`；支持矩阵仍 `planned`；功能合同未收口。本条不是 `S5.defer` 归档。重启须委托人重新明示。 |
| v1.4 | 2026-12-08 委托人授权将 `REQ-0197` 目标版本由 `v0.40.0` 移至 `v0.45.0` 上线，不再要求 `0.40` 上线及阻断 `0.40` 连接闸（`REQ-0190`）；已合入 `lucy-v0.40`（`dd28cea5`）的代码保留，HS2 实机、前台浏览器、慢查询取消与正式 UAT 随 `v0.45.0` 列车推进。 |
| v1.3 | 2026-12-07 委托人裁定 HIVE-05⑤按 MCP 参数拒绝和零执行验收，保留窗口分区门禁负控；⑦按 D-E 方案①验证 MCP 原始 SQL 拒绝，Hive AST 只读和多语句拒绝保留单测。D-A 正式候选拓扑留 Phase 3，明确分进程发布条件。 |
| v1.2 | 2026-12-07 接手复核后文字对齐已实现事实（不改承诺范围）：① 交互合同与实施主体对齐现行实现——新建／编辑共用 `HiveConnectionDrawer`，删除走 `requestConfirm`（`tone: "danger"`）确认对话框，不再写 `EditConnectionDialog`／`DeleteConnectionDrawer`；② E1 连通状态改为连接卡片上点击「连通测试」后展示，页面加载不探测 HS2；③ E2 进行中关闭按钮、遮罩点击与 Esc 一律不关闭抽屉；④ SC-02 补认证／传输不匹配的分类口径（探测期限 8 秒，分类码 `HIVE_PROBE_AUTH_FAILED`／`HIVE_PROBE_NETWORK_FAILED`／`HIVE_PROBE_TIMEOUT`）；⑤ D3 ⑤ 撤权屏障按运行拓扑分述，单体拓扑不得声称跨进程；⑥ 头部状态改为现值。降级表／慢扫描夹具、MCP 层断连取消子断言与 `unknown` 两路径的 Spec 文字待排练取证后另行修订。 |
| v1.1 | 2026-12-06 开发授权生效（S3）：实施部分落地——批次 1 隔离模块受管 Node.js HS2 Worker 三件套 + 32 单测全绿；0.5 天真机协议核验已完成（`hive-driver@1.0.1` Node 路线 GO，不触发 Python 兜底；binary+PLAIN 默认、HTTP 空密码 401、`DESCRIBE FORMATTED` 段落样本与 9 条失败模式已落 `inbox/2026-12-06-p2-hs2-thrift-probe.md`）；已知缺口：one-shot 子进程设计下 `canceled` 观测未闭环，留待共享层接线批次；其余 Task 未实施。 |
| v1.0 | 2026-12-06 **终稿确权（S2）**：委托人明示确认推进至 `S2`（定稿 `v1.0`），同步配对 Plan、UAT 套件与三台账镜像；未获开发授权前禁改运行代码。 |
| v0.2-draft | 2026-12-06 按 [交叉审阅报告](../reviews/2026-12-06-req0197-hive-connection-cross-review.md)（F-01–F-09）与委托人「原生支持 Hive」四项裁决修订：① 拍定真实 HS2 执行器为内置受管 Node.js HS2 Thrift/TCLIService 独立子进程（零 JRE，保留可插拔 `HiveJdbcWorker` 契约，含受控 Python HS2 worker 兜底条件）并补齐 `mcp-proxy.ts` 生产期 `registerHiveProxyExecutionContext()` 装配（D1/D5）；② 确立「写隔离、读统一」共享层改造契约，打通 `project.ts`/`enabled-tables`/`semantic-assets.ts`/`source-closure.ts`/`acl.ts`/`row-policy-capability.ts`/`connection_list`/`lucy_catalog` 全链路（D3）；③ 对齐 `config.ts` 严格 Schema、`none`/`nosasl`/`ldap` 认证范围与独立 `<projectRoot>/.lucy/hive-secrets/`（`0700/0600`）凭据托管及删除闭环（D2）；④ 纳入 `partition-gate.ts` 三项定向修补（行策略不充当分区边界、`>=`+`<=` 双边闭区间、按表作用域绑定）与精确稳定拒绝码（D5/SC-07）；⑤ 固化 Thrift 元数据 RPC ＋ `DESCRIBE FORMATTED` 状态机解析协议（D4）；⑥ 补齐 Docker HS2 无下划线网络名与 standalone 本地聚合执行引擎约束（D6）；⑦ 强化支持矩阵晋级 `verified` 的诚实对外认证范围边界（D8/SC-12）；⑧ 补齐 4 画像 8 子面逐项可观察依据、完成交互评审 Q1–Q6 与 5 项 Hive 术语主表登记前置。 |
| v0.1-draft | 2026-12-06 初稿落盘。承接 `REQ-0190`（W4-4）与既有已收口 Hive 编译侧／执行侧 Wave A，定义 `/connections` 管理面 Hive 新建／编辑／连通探测／分区画像展示与采集、隔离 Docker HiveServer2 冻结样本夹具（二级分区表＋非分区表）、可复跑 `smoke:p0:hive-demo` 与由 `planned` 晋级 `verified` 的完整验收合同（SC-01–SC-12）。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在不回开编译侧（V01／V02／V06）与问数执行波 Wave A（HQ-01–HQ-18）已收口出口、不修改 `@kaelio/ktx` 且不向基础镜像引入 JRE 的前提下，将 Hive 打造为 Lucy 一级原生支持对象——通过「写隔离、读统一」架构，治理方可在 WebUI `/connections`（或管理 API）原生新建、编辑、删除、探测 Hive（HiveServer2）直连配置（持久化至 `webui/config/hive-connections.yaml`，`ktx.yaml` 零污染；`ldap` 密码仅落盘独立 `<projectRoot>/.lucy/hive-secrets/`，编译进程零 HS2 凭据），通过内置受管 Node.js HS2 Thrift/TCLIService Worker 完成真实 HS2 连通测试、数据库／表／列与有序分区画像采集（`partitioned`／`unpartitioned`／`unknown` 三态）并生成／发布带 `partition_keys` 的合规语义资产与维护启用表范围；授权 Agent 经统一 MCP Proxy（`connection_list`、`lucy_catalog`、`lucy_explain_query`、`lucy_read_source`、`lucy_query`）可在真实隔离 Docker HiveServer2 上受分区谓词门禁（HQ-D1–HQ-D8 及三项定向修补）、ACL、Row Policy 合取与类型保真保护完成只读问数；并产出可复跑实机证据使 Hive 在 `database-support-matrix.md` 从 §3.1 移入 §3 正式表并由 `planned` 晋级 `verified`（对外口径诚实标注认证范围边界）。
- 本条出口：SC-01–SC-12，覆盖服务端／前端单测、隔离 Docker HiveServer2 冻结样本夹具自动化冒烟（`npm run smoke:p0:hive-demo`）、真实前台 Chrome（1920×1080，浏览器与 API 耗时分列）与纯 MCP 分区门禁／ACL／行策略／类型保真实机验收（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`）。
- 不在本条出口：回开或改写编译侧 V01／V02／V06 或执行侧 HQ-01–HQ-18 既有出口；经 Doris／SelectDB／Trino 冒充 Hive 直连；客户专网 Kerberos／Knox 生产集群组合认证、可选 Java JDBC 后端挂载与离线 amd64 出包（归 `HIV25` 独立发布取证）；DML／DDL、`ADD JAR`、`SET`、`USE`、Agent 自定义 JDBC URL／JAR 或跨连接联邦；修改 `@kaelio/ktx` 源码；向 0.40 主镜像引入 JRE。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像 8 子面逐项判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：Hive 仅在本地 vitest 合成夹具验证，`proxy-hook.ts` 生产上下文恒为 `null`（必返 `hive_execution_context_unavailable`），`lucy_catalog` 无法发现 Hive 表及分区键，真实 HS2 不可问数；**报告面**：未触碰 Live Report 固定 URL 渲染路径 | **问数面**：经统一 MCP `lucy_catalog` 可发现 Hive 表、`partitionStatus` 与有序 `partitionKeys`，`lucy_explain_query` 零执行预检分区门禁，`lucy_query` 在真实 HS2 上稳定完成有界分区问数且 `DECIMAL`/`BIGINT` 字符串零丢精度；**报告面**：未触碰 Live Report 固定 URL 渲染路径 | P1·问数面 ↑／P1·报告面 ＝ | `SC-05`、`SC-06`、`SC-07`、`SC-08` | — |
| P2 治理方 | **语义口径面**：`/connections` 无法查看、新建、编辑、删除 Hive 连接，也无真实 HS2 元数据与分区画像采集/发布能力，只能手改 `hive-connections.yaml`；**权限授权面**：`/api/connections/:connId/enabled-tables`、`acl.ts` 与 `row-policy-capability.ts` 硬绑定 `ktx.yaml`，导致 Hive 无法在治理台维护启用表、Role ACL 与行策略 | **语义口径面**：在 `/connections` 同一入口原生新建／编辑／删除 Hive 连接、执行真实 HS2 探测与分区画像采集并在卡片／表清单直观查看三态与有序分区键、发布带 `partition_keys` 的语义资产；**权限授权面**：经「写隔离、读统一」原生支持 Hive 启用表维护、Role ACL 与行策略合取生效，无需学习第二套入口 | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`–`SC-04`、`SC-08`、`SC-11` | — |
| P3 运维方 | **交付运维面**：Hive 停留在 `planned`，无隔离 Docker HS2 真实聚合夹具与可复跑实机冒烟，镜像内无可用 HS2 执行器；**运行观察面**：复用既有 `access_log` 账本字段与运维观测面，未变更表结构或查询入口 | **交付运维面**：内置零 JRE 的受管 Node.js HS2 Thrift Worker（不引入 JVM 体积与跨架构负担），具备标准化隔离 Docker HS2 冻结样本夹具与可复跑 `smoke:p0:hive-demo`，支持矩阵晋级 `verified`；**运行观察面**：复用既有 `access_log` 账本模型与审计入口（仅确保 Hive 实机记录按既有字段准确区分编译/门禁拒绝/HS2 执行），观测路径不变 | P3·交付运维面 ↑／P3·运行观察面 ＝ | `SC-01`、`SC-09`、`SC-10`、`SC-12` | — |
| P4 管理层 | **口径质量面**：Hive 停留在 `planned` 且仅有合成单测证据，无法纳入 0.40 连接闸原生支持承诺；**业务结果面**：未触碰对外业务看板与经营结果统计路径 | **口径质量面**：Hive 达成隔离 Docker HS2 实机 `verified` 认证且具备可复跑强制分区门禁证据，兑现 0.40 连接闸承诺；**业务结果面**：未触碰对外业务看板与客户现场专网交付结果（后者诚实归 `HIV25`） | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-10`、`SC-12` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。既有 KTX 连接（MySQL／PostgreSQL／Doris／StarRocks／SQLite）及已收口的 Hive 编译侧与 Wave A 执行链零退化；Hive 独立写入 `hive-connections.yaml`，`ktx.yaml` 零污染；镜像不引入 JRE，不影响主进程启动与运行稳定性。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。经「读统一」改造后，`lucy_catalog` 主动披露每张 Hive 表的 `partitionStatus` 与有序 `partitionKeys`，`lucy_explain_query` 无需触发 HS2 执行即可预检分区门禁；门禁拒绝按场景返回精确稳定码（`hive_partition_predicate_required`、`hive_partition_predicate_skip_level`、`hive_partition_status_unknown`）与修复提示，均纳入 `HIVE-04`/`HIVE-05` 必做 UAT。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-07`/`SC-08` 验缺分区谓词、仅 LIMIT、仅行策略（含行策略命中分区键列）、跳级约束、窗口 `PARTITION BY`、`unknown` 状态、越权与写语句拒绝（`jdbcInvokeCount === 0`）；`SC-06`/`SC-08` 验有界等值、有界前缀、双边闭区间（`>=` 且 `<=`）、非分区表与行策略合取在真实 HS2 上成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker Compose 内置轻量 standalone HiveServer2 容器与确定性只读样本夹具，零外部集群凭据依赖。 |

## 1. 关键设计裁决（D1–D8）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 真实受管 Hive HS2 Worker（原生零 JRE）** | 将 Hive 真实执行器拍定为**内置受管 Node.js HS2 Thrift/TCLIService 独立子进程**（实现既有 `webui/server/hive/jdbc-worker.ts` 的 `HiveJdbcWorker` 契约，支持 `testConnection`、`execute`、`cancel`、`close` 与元数据采集）：① 直接基于标准 HS2 Thrift TCLIService 协议（TCP / HTTP transport，与 Hive JDBC 底层同协议）直连 HiveServer2，**0.40 禁止向 `Dockerfile` 引入 JRE/JVM**，保持 arm64/amd64 跨架构一致与极低镜像体积增量；② 以受管独立子进程运行，凭据仅在 Worker 内解析使用、超时可强杀、取消可观测；③ Thrift `TColumn` 中 `DECIMAL` 按 `TStringColumn` 保留字符串，`BIGINT`（`TI64Column`）直接经 `BigInt`/64 位字符串转换，严禁经 JS `number` 丢精度；④ 保留 `HiveJdbcWorker` 可插拔抽象，未来 `HIV25` 客户专网若遇复杂 Kerberos/Knox 需挂载 Java JDBC 时可无痛扩展；⑤ **唯一可控备选兜底**：实施期 Task 1 首位执行 0.5 天真实 Docker Hive 4.x 协议验证，仅当 Node Thrift 库存在不可绕过的协议硬缺陷时，方切换为「复用镜像已有 `python3` + 独立锁定 venv 的受管 Python HS2 Worker（如 `impyla`，离线 wheel 预装，仍零 JRE）」，且须在 Plan 实施记录中落盘说明。 | 禁止用 `createSyntheticHiveJdbcWorker` 冒充真实 HS2 执行器；禁止向 0.40 主镜像引入 JRE；`DECIMAL`/`BIGINT` 经 JS `number` 丢精度即停止交付。 |
| **D2 配置隔离、既有 Schema 对齐与独立凭据托管** | ① **严格对齐既有 `webui/server/hive/config.ts` Schema**：持久化至 `<projectRoot>/webui/config/hive-connections.yaml`（`ktx.yaml` 零写入），字段严格沿用 `host`、`port`（默认 `10000`）、`default_database`、`allowed_databases`、`enabled_tables`、`transport`（`tcp`｜`http`）、`http_path`、`auth: { kind: "none" \| "nosasl" \| "ldap" \| "kerberos" \| "custom", ... }`、`tls`；**禁止**透传任意自定义 JDBC URL、JAR、会话初始化语句或写模式入参；新建连接 ID 规则统一对齐前端 `connectionId.ts`（`^[a-z][a-z0-9_-]{1,63}$`，2–64 字符）。② **0.40 认证范围与独立凭据托管**：WebUI 开放 `none`、`nosasl`（区分独立协议，不带凭据）与 `ldap`（账号＋密码）；`kerberos`/`custom` 在配置模型中保留兼容，UI 标注为「企业专网认证（`HIV25` 阶段开放）」。`ldap` 密码由服务端一次性原子落盘至独立目录 `<projectRoot>/.lucy/hive-secrets/<connId>-password`（目录 `0700`、文件 `0600`，与 `.ktx/secrets/` 物理隔离），YAML 中仅落 `password_ref: secret://hive/<connId>/password`，审计 diff 与备份不含明文，编译进程（`compile-bridge.ts`）零访问权限。③ **扩展 `/api/admin/hive/*` 管理端点**：在既有 `GET/POST /api/admin/hive/connections` 与 `DELETE /api/admin/hive/connections/:id` 基础上补齐 `POST /api/admin/hive/connections/probe`（新建/编辑前临时探测，不污染配置）、`POST /api/admin/hive/connections/:id/test`（已保存连接连通测试）、`POST /api/admin/hive/connections/:id/sync-metadata`（元数据与分区画像采集）及 `POST /api/admin/hive/connections` 的 `dryRun: true` 预览 diff 与编辑探测失败原子回滚；删除连接时同步清理对应 `.lucy/hive-secrets/<connId>-password` 并记配置审计。 | 任何把 Hive 写入 `ktx.yaml`、在 YAML 或审计 diff 出现明文密码、向编译进程暴露 HS2 凭据、或允许自定义 JDBC URL／JAR 的实现一律拒绝。 |
| **D3 「写隔离、读统一」全链路原生接入与跨进程代次同步（对齐 `REQ-0171`）** | 为使 Hive 成为 Lucy 一级原生支持对象而非旁路插件，实施**写隔离、读统一**：① **物理写入隔离**：Hive 配置与启用表只经 `mutateHiveConnections()` 写 `webui/config/hive-connections.yaml`，KTX 配置只写 `ktx.yaml`，跨源 ID 冲突 fail-closed（HTTP `409`）。② **统一读视图穿透共享层**：将 `mergeUnifiedConnections()` 接入统一连接读入口，穿透以下全部既有链路：`webui/server/project.ts`（`/api/project`、`/api/connections`）、`webui/server/semantic-assets.ts`（`readConnectionsWithSchemas`）、`webui/server/proxy/acl.ts`（`PolicySnapshot`、`effectivePermissions`、`lucyCatalog`）、`webui/server/proxy/row-policy-capability.ts`（不再硬假设连接必在 `ktx.yaml`）、`webui/server/proxy/mcp-proxy.ts`（`connection_list`）；③ **管理面操作按 `origin` 分流**：`PUT /api/connections/:connId/enabled-tables` 检测连接来源为 `hive` 时按 `database.table` 校验并原子写回 `hive-connections.yaml`；前端 `DATABASE_TYPES` 新增 `hive`（默认端口 `10000`），连接概览按 `origin === "hive"` 原生展示；新建与编辑共用 `HiveConnectionDrawer`，删除经 `requestConfirm`，管理请求分流至 `/api/admin/hive/*`；④ **语义资产承载分区键**：`webui/server/hive/source-closure.ts` 的 `HiveManifestEntry` 正式新增 `partition_keys` 字段，`lucy_catalog` 经 `hiveDiscoveryFromProfiles()` 对授权可见 Hive 表输出 `partitionStatus` 与有序 `partitionKeys`；⑤ **跨控制面/数据面代次同步与撤权屏障（对齐 `REQ-0171`）**：在 `0.40` 控制面（`:5174`）与独立数据面（`:7879`）三进程隔离下，控制面每一次变更 `hive-connections.yaml`（新建、编辑、删除、收窄 `enabled_tables`）或同步更新 Hive 分区画像（含表状态变为 `unknown`），不仅失效进程内缓存，还必须同步递增统一策略/目录代次并经 `REQ-0171` 控制面→数据面 UDS 代次同步通道刷新 `:7879` 快照，使 `authorization-barrier` 对已被删除、取消启用或降为 `unknown` 的在途 Hive 请求即时生效拦截。**拓扑口径**：该跨进程屏障由 `hive/publication.ts` 经 `runGuardedDependencyChange` 承载，需 `LUCY_SPLIT_READONLY_TEST=1`，同时启用 `LUCY_SPLIT_RUNTIME=1` 或 `LUCY_WEBUI_TEST_PROFILE=1`，并启用 `LUCY_SPLIT_WAL_READONLY_TEST=1` 和 `LUCY_SPLIT_WAL_WRITE_TEST=1` 以注入 WAL 写运行态。默认单体只有进程内生效证据。正式候选拓扑及相应取证范围留待 Phase 3 裁定。 | 若建成 Hive 连接后在 `/connections` 列表不可见、`/enabled-tables` 报 404、`lucy_catalog` 不可见、ACL/Row Policy 拒绝识别 Hive 连接，或控制面删表/降级 `unknown` 后独立数据面仍放行旧快照，均视为断链阻塞缺陷。 |
| **D4 真实 HS2 元数据与三态分区画像采集协议** | 在 `webui/server/hive/partition-profile.ts`（及同模块采集器）打通真实 HS2 元数据采集：① 经受管 HS2 Worker 调用 Thrift 元数据 RPC（`GetSchemas` / `GetTables` / `GetColumns`）获取库、表、列、类型与注释，并对每张表执行受控只读 `DESCRIBE FORMATTED <db>.<table>` 经确定性状态机解析有序分区键 `partitionKeys: [{ name, position, type }]`（兼容 Hive 3.x/4.x `# Partition Information` + `# col_name` 段标题、空行终止与注释行过滤，正确区分普通表、External Table、分桶表与 View）；② 严格执行三态：解析到非空有序分区键 → `partitioned`；明确确认无分区段 → `unpartitioned`；单表查询超时、权限不足、协议异常或格式不可判定 → 严格标记 `unknown`（单表隔离，不拖垮整库采集，**绝不降级为 `unpartitioned`**）；③ 写入已发布语义资产 Manifest（`partition_keys`）供 `source-closure.ts`、`lucy_catalog` 与 `partition-gate.ts` 消费；未登记分区键的分区表不得发布为可问数；④ 实机 UAT（`HIVE-03`）通过受控故障表／元数据不可判定表（而非改内存 mock 放行）验证 `unknown` 标记与拒问闭环。 | 采集失败或不完整被静默降级为 `unpartitioned`、或未登记分区键的分区表被放行问数，均构成停止交付缺陷。 |
| **D5 真实 HS2 分区谓词门禁、三项定向修补与生产期代理装配（承 HQ-D1–HQ-D11）** | ① **生产期代理上下文装配**：`webui/server/proxy/mcp-proxy.ts` 启动期正式调用 `registerHiveProxyExecutionContext()`，串联 `source-closure.ts`（读取已发布资产与 `partition_keys`）→ `row-policy.ts`（剥离客户端覆盖并校验/注入可信行策略）→ `compile-bridge.ts`（`dialect=hive`，零凭据）→ `ast-check.ts`（严格只读与行策略聚合前证明）→ `partition-gate.ts` → 受管 HS2 Worker，消除生产期 `registeredContext === null` 断链。② **`partition-gate.ts` 三项必做修补**：a) **隔离 Agent 谓词与 Row Policy 谓词**：在门禁层独立核验 Agent 原始请求提供的分区边界，**严禁 Row Policy 注入列（即使该列恰好是 `p1` 或 `p2`）充当分区边界或将缺 `p1` 扭曲为跳级**（严格兑现 HQ-D4/HQ-D7）；b) **双边闭区间支持**：补齐 `p >= const1 AND p <= const2`（及等价 `<=`/`>=` 交换顺序）闭区间规范化（HQ-D5 §2.1）；c) **按物理表作用域绑定聚合前谓词**：保留表/别名限定符并按物理表作用域校验，消除多表 JOIN / CTE / 子查询中 `columnLeafName` 全局混池串扰。③ **精确稳定拒绝码（均 `jdbcInvokeCount === 0`）**：缺从 `p1` 起有界谓词 / 仅 `LIMIT` / 仅行策略 → `hive_partition_predicate_required`；跳级约束（仅 `p2` 无 `p1`）→ `hive_partition_predicate_skip_level`；`unknown` 状态表 → `hive_partition_status_unknown`；MCP 内联窗口度量 → `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`，门禁层窗口负控单测验证 `hive_partition_sql_unparseable`；原始 `sql`／`query` → MCP `raw_query_forbidden`，Hive AST 另以单测验证只读和多语句拒绝码；`lucy_explain_query` 仅返编译＋AST＋分区门禁诊断，业务执行次数＝0。 | 门禁失败后仍触发 HS2 执行、行策略被误当成合法分区边界放行、或 `unknown` 被当非分区表放行，均构成停止交付缺陷。 |
| **D6 隔离 Docker HiveServer2 冻结样本夹具与跨架构稳定性** | 新增隔离 Docker Compose 夹具（`deploy/compose/docker-compose.hive-demo.yml`，内置真实 standalone `apache/hive:4.x` 容器与初始化 beeline 种数脚本；种数与 Lucy 只读查询分离）与可复跑脚本 `npm run smoke:p0:hive-demo`：① **容器稳定性硬约束**：Compose 网络名**严禁含下划线 `_`**（固定如 `lucy-hive-demo`，规避 Hive `URISyntaxException` 踩坑）；显式配置 standalone 本地聚合执行引擎与本地 warehouse 路径，确保 `SELECT COUNT(*), SUM(amount)` 真实执行而非仅 metadata-only；配置明确 `healthcheck` 与合理 `start_period`，明确 arm64/amd64 平台镜像策略与低开销复跑能力；② **冻结样本真值**（启动前一次性建表灌数，运行期严禁自插自查）：二级分区表 `orders_part`（有序分区键 `p1 = dt STRING, p2 = region STRING`；业务列 `order_id BIGINT`、`amount DECIMAL(18,2)`、`customer_id STRING`；固定 6 行：`dt='2026-12-01', region='East'` 2 行 `amount = 100.50, 200.25`（小计 `300.75`），`dt='2026-12-01', region='West'` 2 行 `amount = 100.00, 100.00`（小计 `200.00`），`dt='2026-12-02', region='East'` 1 行 `amount = 150.00`，`dt='2026-12-02', region='North'` 1 行 `amount = 50.00`；`dt='2026-12-01'` 合计 `row_count = 4`、`total_amount = "500.75"`；`dt='2026-12-01' AND region='East'` 合计 `row_count = 2`、`total_amount = "300.75"`；含大整数 `order_id = 9007199254740993` 验 `BIGINT` 保真）；非分区表 `people_dim`（3 行：`East`/`West`/`North` 各 1 行）。 | 禁止用合成 mock 替代真实 HS2 容器；禁止用 Doris／SelectDB 外部 Catalog 冒充 Hive 直连；禁止脚本自插自查；禁止网络名含下划线导致容器启动失败。 |
| **D7 统一准入、ACL 与行策略合取** | Hive 连接经与 KTX 连接同一道 Lucy MCP Proxy 准入（身份、启用表范围、表级 ACL、Row Policy、预算、审计账本）后分流至 Hive 执行链；行策略（如 `region = 'East'`）与 Agent 分区边界合取生效：仅配行策略但 Agent 未提供 `dt` 边界仍返 `hive_partition_predicate_required` 且 `JDBC=0`；Agent 提供 `dt='2026-12-01'` ＋行策略 `region='East'` 在真实 HS2 上严格返回交集真值（`row_count = 2`、`total_amount = "300.75"`，零 `West`/`North` 行）。 | 不得绕过统一 MCP 准入，也不得因行策略命中分区键列而豁免 Agent 分区边界。 |
| **D8 支持矩阵原生晋级 `verified` 与诚实对外口径** | ① 实施 UI 文案前，先将 `lucy-20261030-hive-query-execution-spec.md` 定义的 5 项 Hive 术语同步登记至 `webui/docs/00-product-terminology-standard.md` 主表，并将 `hive` 正式加入 `DATABASE_TYPES` 真源。② 冒烟 `smoke:p0:hive-demo` 通过且 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`（`HIVE-R0`–`HIVE-07`，含真实前台 Chrome 1920×1080 与分列计时）跑次报告落盘后，将 `docs/governance/database-support-matrix.md` 中 Hive 从 §3.1 移入 §3 正式矩阵并由 `planned` **晋级 `verified`**（登记 `smoke:p0:hive-demo`、UAT 跑次指针），且**对外口径列与 `docs/user-guide/data-sources.html` 必须同步明示支持范围边界**：「支持（HiveServer2 原生只读直连，含 `NONE`/`NOSASL`/基础认证与强制分区门禁；客户专网 Kerberos/Knox 生产组合认证归 `HIV25` 现场取证）」；`docs/governance/version-matrix.md` §4 仅更新命令指针，不另造第二状态真源。随后执行 `HIVE-08` 核验矩阵指针后整体判 PASS。 | 未有真实 HS2 Docker 实机 evidence 前不得晋级 `verified`；不得省略对外认证范围边界造成售前过度承诺；不得回写修改既有 `lucy-20261030-hive-query-execution-spec.md` 已收口证据。 |

## 2. 核心流程（伪代码）

```text
// 1. 管理面新建／编辑／删除 Hive 连接（webui/server/admin/routes/hive.ts）
function probeHiveConnection(input):
  assertValidConnectionId2to64(input.id)
  assertNoCustomJdbcUrlOrJarOrWriteMode(input)
  normalized = normalizeToStrictHiveConfigSchema(input) // host, port(10000), default_database, allowed_databases, transport, http_path, auth(none|nosasl|ldap), tls
  // 临时凭据仅在内存中透传给受管 Node HS2 Thrift Worker 子进程做一次 OpenSession + SELECT 1，绝不写 YAML/审计
  return managedHs2Worker.probe(normalized, ephemeralPasswordIfLdap)

function upsertHiveConnection(input, { dryRun }):
  assertValidConnectionId2to64(input.id)
  assertNoCustomJdbcUrlOrJarOrWriteMode(input)
  assertSupportedUiAuthKind(input.auth.kind) // 0.40 UI: none | nosasl | ldap
  passwordRef = input.auth.kind == "ldap" ? `secret://hive/${input.id}/password` : undefined
  candidate = buildHiveConnection(input, passwordRef) // 通过 parseHiveConnectionsYaml 校验零明文
  if dryRun:
    return { dryRun: true, diff: diffHiveConnectionsYaml(current, candidate) }
  // 先探测（或编辑时持锁备份原 YAML/凭据后探测失败原子回滚）
  probe = managedHs2Worker.probe(candidate, input.password ?? readHiveSecret(input.id))
  if probe.status != "ok":
    throw ConnectionTestFailedError(probe.category, probe.reason)
  if input.auth.kind == "ldap" && input.password:
    writeHiveSecretAtomic(projectRoot, `.lucy/hive-secrets/${input.id}-password`, input.password, mode=0600)
  mutateHiveConnections(projectRoot, upsert(candidate), auditHooks) // 仅写 hive-connections.yaml，零碰 ktx.yaml
  return { written: true, connection: candidate, origin: "hive" }

// 2. 真实 HS2 元数据与三态分区画像采集（webui/server/hive/partition-profile.ts）
function syncHiveMetadataAndPartitionProfile(connId, database):
  tables = managedHs2Worker.listTablesAndColumnsViaThrift(connId, database)
  for table in tables:
    try:
      describeRows = managedHs2Worker.describeFormatted(connId, database, table.name)
      profile = parseDescribeFormattedPartitionStateMachine(describeRows)
      // 有序非空分区键 -> partitioned；明确无分区段 -> unpartitioned；格式异常 -> unknown
    catch err:
      profile = unknownPartitionProfile() // 单表隔离，绝不降级 unpartitioned
    writeHiveManifestWithPartitionKeys(projectRoot, connId, database, table, profile)
  return summary // { partitionedCount, unpartitionedCount, unknownCount, tables }

// 3. 生产期 MCP 代理装配与运行时问数（webui/server/proxy/mcp-proxy.ts + webui/server/hive/*）
// 启动期：registerHiveProxyExecutionContext({ compiledSqlForCall, jdbcWorker: managedNodeHs2ThriftWorker })
// 运行期：
// 统一准入（读统一视图：KTX + Hive）-> 来源闭包（含 partition_keys）-> unknown 拒绝
// -> Agent 原始分区谓词边界初检（防行策略代偿 HQ-D4/D7）
// -> Row Policy 剥离覆盖与注入 -> Hive 编译桥（dialect=hive，零凭据）
// -> 严格 AST／行策略聚合前证明 -> 分区谓词门禁（含 >= & <= 闭区间、按表作用域校验）
// -> (explain 直接返回诊断，JDBC=0) -> 准入账本 -> 受管 Node HS2 Thrift Worker(真实 HS2)
// -> DECIMAL/BIGINT 字符串保真 -> 审计
```

## 3. 合同与验收（SC）

| ID | 必做验收 |
|---|---|
| SC-01 | WebUI `/connections` 新建／编辑 Hive 连接（默认端口 `10000`，固定只读，ID 2–64 字符，支持 `none`/`nosasl`/`ldap`）落盘至 `webui/config/hive-connections.yaml` 且零污染 `ktx.yaml`；`ldap` 密码仅落盘 `<projectRoot>/.lucy/hive-secrets/<connId>-password`（`0700/0600`），YAML 与审计 diff 零明文；拒绝自定义 JDBC URL／JAR 或写模式入参；编译进程环境变量与载荷零 HS2 凭据；基础镜像无 JRE 依赖 |
| SC-02 | HS2 连通探测（`probe`/`test`，期限 8 秒）对不可达端口（`HIVE_PROBE_NETWORK_FAILED`）、认证失败（`HIVE_PROBE_AUTH_FAILED`）、非法参数（`HIVE_CONNECTION_INVALID`）按原因分类提示；探测到期返回 `HIVE_PROBE_TIMEOUT` 并提示核对认证方式与传输（NONE／NOSASL／LDAP）；若不匹配先触发明确认证或 socket 错误，按观察到的失败分类；编辑提供 `dryRun` diff 预览且探测失败时原子回滚 `hive-connections.yaml` 并留配置审计；支持删除 Hive 连接并同步清理对应 `.lucy/hive-secrets/` 凭据文件 |
| SC-03 | 经受管 Node.js HS2 Thrift Worker 对真实 Docker HS2 触发元数据与分区画像采集（Thrift RPC ＋ `DESCRIBE FORMATTED` 状态机），准确识别二级分区表 `orders_part`（`partitionStatus = partitioned`，有序分区键 `[dt, region]`）与非分区表 `people_dim`（`partitionStatus = unpartitioned`）；受控故障／元数据不可判定表严格标为 `unknown`（单表隔离，绝不降级为 `unpartitioned`） |
| SC-04 | 经「写隔离、读统一」在 `/connections` 卡片与表清单原生展示 Hive 连接、分区状态三态与有序分区键；支持基于带 `partition_keys` 的 Manifest 发布语义资产并通过统一 `/api/connections/:connId/enabled-tables` 维护启用表（仅写回 `hive-connections.yaml`） |
| SC-05 | 授权 Agent 调用 `connection_list` 与 `lucy_catalog` 可原生发现 Hive 连接、表、`partitionStatus` 与有序 `partitionKeys`，并能通过 `lucy_explain_query` 获取编译＋AST＋分区门禁诊断（`jdbcInvokeCount === 0`） |
| SC-06 | 在隔离 Docker 真实 HS2 上，全量授权 Agent 经纯 MCP `lucy_query` 执行：① 有界等值（`dt='2026-12-01' AND region='East'`）返回 `row_count = 2`、`total_amount = "300.75"`；② 有界前缀（仅 `dt='2026-12-01'`）返回 `row_count = 4`、`total_amount = "500.75"`；③ 双边闭区间（`dt >= '2026-12-01' AND dt <= '2026-12-02'`）合法放行并返回 6 行、`total_amount = "700.75"`；④ 非分区表 `people_dim` 无需分区谓词返回 3 行；⑤ 大整数 `order_id = "9007199254740993"` 与 `DECIMAL(18,2)` 字符串保真零精度丢失 |
| SC-07 | 真实 HS2 链路分区门禁（含 `partition-gate.ts` 三项定向修补）与只读负控全拦截（存在计数时须为 **`jdbcInvokeCount === 0`**，逐请求核对 `access_log` 的原因与未执行状态）：① 缺分区谓词 → `hive_partition_predicate_required`；② 仅 `LIMIT 10` → `hive_partition_predicate_required`；③ 仅行策略无 Agent 分区谓词（含行策略命中分区键列 `region='East'` 或单测覆盖命中 `p1`）→ `hive_partition_predicate_required`；④ 跳级约束（仅 `region='East'` 无 `dt`）→ `hive_partition_predicate_skip_level`；⑤ 内联窗口 `PARTITION BY dt` 度量 → `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`，另用门禁单测验证窗口语句失败关闭；⑥ 未启用的异常表由 ACL 拒绝，已启用后降级为 `unknown` 的表 → `hive_partition_status_unknown`；⑦ DML／DDL／`ADD JAR`／`SET`／`USE`／分号多语句经原始 `sql`／`query` 提交 → MCP `raw_query_forbidden`，Hive AST 只读与多语句拒绝另由单测验证 |
| SC-08 | 配置表级 ACL 与 Row Policy（`region = 'East'`）后：① 越权 Agent 拒绝且 `jdbcInvokeCount === 0`、`access_log.outcome = denied`；② 受限 Agent 查询 `orders_part` 带 `dt='2026-12-01'` 时，行策略与分区边界合取生效，严格返回 `row_count = 2`、`total_amount = "300.75"` 且零 `West`/`North` 行 |
| SC-09 | 审计账本沿用既有模型严格区分「编译成功」「门禁拒绝（零 HS2 attempt）」与「HS2 真实执行成功」；既有 KTX 连接（MySQL／PG／SQLite）及已收口 Wave A 回归零退化 |
| SC-10 | 新增隔离 Docker Compose 夹具 `deploy/compose/docker-compose.hive-demo.yml`（无下划线网络名 `lucy-hive-demo`、standalone 本地聚合执行引擎、healthcheck）与可复跑冒烟脚本 `npm run smoke:p0:hive-demo`（冻结样本，严禁自插自查、严禁 Doris 冒充），全链路实机跑通并退出 0 |
| SC-11 | 真实前台浏览器（Chrome 1920×1080，浏览器与 API 耗时分列）在 `/connections` 完成 Hive 新建、编辑回滚、删除（含凭据清理验证）、连通测试、分区画像同步查看与启用表闭环；5 项 Hive 术语已先期登记至 `00-product-terminology-standard.md` 主表；所有技术标识（`Hive`、`HiveServer2`、`HS2`、`JDBC`、`Thrift`、`partitioned`、`unpartitioned`、`unknown`、分区键列名、拒绝码）具备 `translate="no"` 与 `notranslate`，通过 `lint:terminology`、`lint:design-system`、`typecheck` |
| SC-12 | 冒烟通过且 `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` 跑次报告落盘后，更新 `docs/governance/database-support-matrix.md`（Hive 从 §3.1 移入 §3 正式矩阵并由 `planned` 晋级 `verified`，对外口径诚实写明认证范围边界）、`docs/user-guide/data-sources.html`（同步边界说明）与 `docs/governance/version-matrix.md` §4（仅更新命令指针） |

## 交互合同

- 路由：/connections
- 基准页：新模式：webui/docs/design-system/15-components-overlay.md
- 一件事：治理方在连接概览页原生创建、编辑或删除 Hive（HiveServer2）连接、同步元数据与分区画像并确认启用表，使 Hive 表在分区门禁保护下进入可授权、可问数状态。
- 状态：首访：连接概览页原生展示 Hive 连接卡片（含引擎徽标 `Hive`、HS2 端点、传输协议与认证模式、固定「预期只读」及分区画像摘要，并提供按需「连通测试」入口，页面加载不探测 HS2）；空：不适用：沿用既有连接列表空态；加载：HS2 连通测试与元数据／分区画像同步期间禁用提交按钮与抽屉关闭（关闭按钮、遮罩点击、Esc 均不生效）并展示进行中文案；错误：HS2 连通失败（端口不可达／认证失败／非法参数）或分区画像采集失败（`unknown`）时在浮层或卡片内就地展示可读原因与修复指引，不静默吞错且失败后恢复可操作；0 条：目标 Hive 库无用户表时明确提示「库内未发现用户表」；成功：保存后卡片展示「预期只读」、表清单标注 `partitioned`（含顺序分区键）或 `unpartitioned`；部分：部分表分区画像采集失败标记 `unknown` 并说明原因，不影响其余已确认表。
- 主动作：`HiveConnectionDrawer` 内的「确认创建」「保存变更」「同步分区画像」「保存启用表范围」为抽屉内各自的主动作，删除经 `requestConfirm`（`tone: "danger"`）确认对话框完成，进行中禁用；不做第二同组 primary，也不做主导航 IA 变更。
- 决定信息：新建表单选择 `Hive` 自动带出默认端口 `10000`、传输方式（默认 `tcp`）、认证方式（`none`/`nosasl`/`ldap`，明确标注企业专网 Kerberos 认证属 `HIV25` 阶段）与固定只读提示；连接卡片与表清单清晰展示分区状态三态与有序分区键（如 `dt, region`），让治理方一眼识别分区门禁前置。
- 术语：复用已登记术语「连接」「连接 ID」「连通测试」「支持状态」「Schema Manifest」「启用表范围」；本条新增并在 Task 2 UI 实施前补录至 `webui/docs/00-product-terminology-standard.md` 主表的术语包括 `Hive Table Partition`、`Partition Key`、`Partition Bound`、`Partition Predicate Gate`、`Hive JDBC Worker` 及 `DATABASE_TYPES` 中的 `Hive`；技术标识与错误码均加 `translate="no"` 与 `notranslate`。
- 台账：无新台账
- 状态维度：连通状态、只读状态与分区画像三态分列呈现，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜Hive 连接卡片头与键值区｜展示引擎徽标 `Hive`（`translate="no"`）、HS2 主机／端口、传输协议与认证方式、固定「预期只读」、分区画像摘要，以及点击「连通测试」后由 `StatusPill` 展示的连通结果（不在页面加载时探测）
- E2｜/connections｜加载｜HS2 连通探测与分区画像同步进行态｜连通测试与元数据采集期间禁用主动作与抽屉关闭（关闭按钮、遮罩点击、Esc）并展示进行中文案
- E3｜/connections｜错误｜HS2 连通失败与参数校验提示｜端口不可达／认证失败／非法参数分类在浮层或面板内提示，不静默吞错且失败后可继续操作
- E4｜/connections｜0 条｜空 Hive 库提示｜当目标库无用户表时明确提示「库内未发现用户表」
- E5｜/connections｜成功｜表清单与分区画像展示｜清晰标注每张表的 `partitioned`（含顺序分区键 `dt, region`）或 `unpartitioned`，并可直达「维护启用表范围」
- E6｜/connections｜部分｜单表分区状态 `unknown` 提示｜采集异常表清晰标注 `unknown` 并说明拒绝问数原因，不误标为非分区表
- E7｜/connections｜主动作｜新建／编辑／删除／同步唯一主动作入口｜`HiveConnectionDrawer` 的「确认创建」「保存变更」「同步分区画像」「保存启用表范围」与删除确认对话框的确认按钮
- E8｜/connections｜决定信息｜表单与分区画像决定信息｜自动填充默认端口 `10000`、固定「预期只读」、传输／认证范围说明、分区键顺序与三态计数预览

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
- **Hive Table Partition**（Hive 表分区，须在 Task 2 UI 实施前同步补录至 `webui/docs/00-product-terminology-standard.md` 主表，下同）：物理表按分区键切分存储与剪枝的单位，区别于窗口函数 `PARTITION BY`。
- **Partition Key**（分区键）：元数据采集登记的有序分区列名及层级顺序。
- **Partition Bound**（分区边界）：聚合前针对物理分区表可证明的有界分区谓词集合。
- **Partition Predicate Gate**（分区谓词门禁）：编译后、HS2 执行前的强制检查门禁。
- **Hive JDBC Worker**（Hive 执行器 / Hive HS2 Worker）：受管只读执行子进程抽象（0.40 默认实现为 Node.js HS2 Thrift/TCLIService Worker，持有凭据隔离边界）。
- `DATABASE_TYPES` 新增数据库类型：`Hive`（UI 标签 `Hive（HiveServer2）`，driver `hive`）。

Protected DOM（用户可见 DOM 须加 `translate="no"` 与 `className="notranslate"`）：`Hive`、`HiveServer2`、`HS2`、`JDBC`、`Thrift`、`JRE`、`partitioned`、`unpartitioned`、`unknown`、`hive_partition_predicate_required`、`hive_partition_predicate_skip_level`、`hive_partition_status_unknown`、`dialect=hive`、`NONE`、`NOSASL`、`LDAP` 及分区键列名、库表名。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

完全复用 `/connections` 既有连接卡片、`SideDrawer`／`HiveConnectionDrawer`、`requestConfirm` 与 `StatusPill` 原语；改动涉及浮层遵循 Radix Dialog 与标准类名族（不使用 `pl-drawer-backdrop`）；不新增一级／二级主导航或页内 Tab；落地前须通过 `npm run lint:design-system` 与 `npm run lint:terminology`。

### Exceptions (If Any)

无。

### Follow-up Needed

本稿现处 `S2｜v1.0`（终稿已确权，已完成独立交叉审阅与委托人四项裁决回写），待委托人开发授权（S3）后进入实施；开发与隔离 Docker HS2 冒烟、真实前台浏览器跑次（`UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP`）全绿并回填支持矩阵（`planned` → `verified`）后方可收口（S5）。
