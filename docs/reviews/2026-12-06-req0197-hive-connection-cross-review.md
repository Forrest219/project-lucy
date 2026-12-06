# REQ-0197（Hive 数据连接管理面接入与 Docker 实机 `verified` 认证）交叉审阅报告

**修订后可交终稿确权**（`v0.1-draft` 原稿存在 3 项阻塞、4 项高危与 2 项中危缺口，已按委托人 2026-12-06 批准的四项原生支持裁决全部回写修订为 `v0.2-draft`；本轮未改运行代码，待委托人终稿确权与开发授权）。

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0197（Hive）Spec 套件独立交叉审阅与优化报告 |
| 文档类型 | Review |
| 版本 / 日期 | v1.0 / 2026-12-06 |
| 审阅对象 | [需求正文](../backlog/entries/REQ-0197-hive-connection-verified-full-loop.md) · [Spec](../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) · [Plan](../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) · [UAT 套件](../qa/uat/suites/hive-connection-verified-full-loop/suite.md) |
| 上游基线 | [Hive 问数执行侧 Spec v0.4](../specs/lucy-20261030-hive-query-execution-spec.md) · [Hive 直连编译侧 Spec](../specs/lucy-20261025-v0p25-hive-direct-connection-spec.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · [用户画像模型](../governance/user-personas.md) · [0.40 核心方向](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) |
| 角色边界 | 源码核验＋对抗审阅＋Spec/Plan/UAT 优化修订（`v0.1-draft` → `v0.2-draft`，阶段保持 `S1`）；**零运行代码改动、不升 S2、不终稿确权、不开发授权** |

---

## 1. 发现总表（F-01–F-09）

| ID | 严重度 | 位置 | 源码事实与问题 | 优化处置（委托人 2026-12-06 裁决） | 是否已回写 v0.2-draft |
|---|---|---|---|---|---|
| **F-01** | **阻塞** | Spec D1/D2/D3；Plan Task 1 & 风险表；`webui/server/hive/jdbc-worker.ts`；`Dockerfile`；`webui/server/hive/proxy-hook.ts` | `jdbc-worker.ts:1-200` 仅有接口、`unconfiguredHiveJdbcWorker()` 与内存正则模拟 `createSyntheticHiveJdbcWorker()`，无真实 HS2 客户端；`Dockerfile:56-100` 为 `node:22-bookworm-slim`（无 JRE、无 Hive JDBC JAR、无 Thrift 驱动）；`proxy-hook.ts:32-41` 的 `registerHiveProxyExecutionContext()` 在生产代码零调用，运行期必返 `hive_execution_context_unavailable`。v0.1-draft 将最核心的真实执行器架构悬空至编码期。 | 拍定 **内置受管 Node.js HS2 Thrift/TCLIService 独立子进程**（实现既有 `HiveJdbcWorker` 契约，零 JRE 膨胀，arm64/amd64 一致，`DECIMAL`/`BIGINT` 经 Thrift `TStringColumn`/`TI64Column` 字符串保真；保留可插拔接口供未来 `HIV25` 按需挂载 Java JDBC；Task 1 首位 0.5 天真机协议验证，若遇硬缺陷退回容器已有 `python3` + 独立锁定 venv 的受管 Python HS2 worker，仍零 JRE）；补齐 `mcp-proxy.ts` 生产期上下文装配。 | 是 |
| **F-02** | **阻塞** | Spec D1/D5/受影响画像；Plan Task 1–3；`webui/server/index.ts`；`project.ts`；`semantic-assets.ts`；`source-closure.ts`；`acl.ts`；`row-policy-capability.ts`；`mcp-proxy.ts` | 「不写 `ktx.yaml`」与「复用既有管理面/启用表/语义发布/ACL/行策略/`lucy_catalog`」全链断链：`GET /api/connections`（`index.ts:2475`）、`readConnections()`（`project.ts:552`）、`PUT /api/connections/:connId/enabled-tables`（`index.ts:2836`）、`semantic-assets.ts:1180`、`acl.ts:704,1510,3214`、`row-policy-capability.ts:214,340`、`connectionList`（`mcp-proxy.ts:2481`）全部只读 `ktx.yaml`；`source-closure.ts:153-158` 的 `HiveManifestEntry` 缺 `partition_keys` 字段；`hiveDiscoveryFromProfiles`（`mcp-bridge.ts:56`）生产代码零调用。 | 确立**「写隔离、读统一」**原生架构：`hive-connections.yaml` 与 `ktx.yaml` 物理隔离写入；`mergeUnifiedConnections()` 接入共享读层穿透 `project.ts`、`semantic-assets.ts`、`acl.ts`、`row-policy-capability.ts`、`connection_list` 与 `lucy_catalog`；`enabled-tables` 与前端 CRUD 按 `origin: "hive"` 分流；`HiveManifestEntry` 新增 `partition_keys` 字段并由 `lucy_catalog` 输出 `partitionStatus` 与有序 `partitionKeys`。 | 是 |
| **F-03** | **阻塞** | Spec D1、§2 伪代码；`webui/server/hive/config.ts`；`webui/server/admin/routes/hive.ts` | Spec D1/§2 使用了与 `config.ts:45-103,440-544` 冲突的扁平字段（`database`、`authMode`、`passwordRef/secret`）及未定义的 `persistHiveCredentialRef(id, password)`，违背 `config.ts:157-174`（`INLINE_SECRET_KEYS` 拒收明文密码与 `none`/`nosasl` 区分协议）；`admin/routes/hive.ts:9-11` 仅有 3 个基础 CRUD 端点，缺探测/dryRun/编辑回滚/元数据同步接口；先落盘再探活易产生并发脏窗口。 | 全面对齐 `config.ts` 严格 Schema（`default_database`、`allowed_databases`、`enabled_tables`、`transport: tcp\|http`、`http_path`、`auth.kind` 区分 `none`/`nosasl`/`ldap`）；0.40 WebUI 开放 `none`/`nosasl`/`ldap`（`kerberos`/`custom` 保留配置兼容、UI 标 `HIV25` 开放）；`ldap` 密码由服务端原子落盘至独立 `<projectRoot>/.lucy/hive-secrets/<connId>-password`（`0700/0600`，独立于 `.ktx/secrets/`），YAML 仅存 `password_ref: secret://hive/<connId>/password`；补齐 `admin/routes/hive.ts` 的 probe/test/sync-metadata/dryRun 与先测后写／编辑原子回滚契约。 | 是 |
| **F-04** | **高** | Spec D3/SC-07/SC-08；Plan Task 3；`webui/server/hive/partition-gate.ts`；`webui/server/hive/row-policy.ts` | `partition-gate.ts` 存在 3 处真实缺陷：① `row-policy.ts:15-24` 编译前将行策略注入 `filters[]`，`partition-gate.ts:134-175` 仅审编译后 SQL 无法区分 Agent 谓词与行策略谓词——当行策略为 `region='East'`（`p2`）且 Agent 无 `dt` 时返 `hive_partition_predicate_skip_level` 而非 `hive_partition_predicate_required`；若行策略命中 `p1` 更会直接绕过 HQ-D4/HQ-D7；② `conjunctBoundsPartitionKey`（L49-76）只认 `=`/`==`/`IN`/`BETWEEN`，漏掉 HQ-D5 §2.1 要求的 `p >= c1 AND p <= c2` 双边闭区间；③ `columnLeafName`（L33-37）与 `collectWhereConjuncts`（L78-92）剥离表前缀并全局混池，多表 JOIN/子查询易串扰。 | 在 Spec D5 与 Plan Task 3 显式纳入 `partition-gate.ts` 三项定向修补：① 独立核验 Agent 原始请求谓词满足分区前缀且行策略不得充当分区边界，同时验证编译 AST 合取；② 补齐 `>=` + `<=` 闭区间规范化；③ 按物理表别名/作用域绑定聚合前谓词。精确对齐 SC-07 与 UAT HIVE-05 各子场景稳定码。 | 是 |
| **F-05** | **高** | Spec D2/§2/SC-03；UAT HIVE-03；`webui/server/hive/partition-profile.ts` | `partition-profile.ts:1-121` 仅含内存校验器 `buildHivePartitionProfile`，无真实 HS2 元数据采集或 `DESCRIBE FORMATTED` 解析实现；Hive 3.x/4.x 的 `# Partition Information` 分段与空行、View/External/分桶表存在显著差异；HIVE-03「模拟采集异常表标 `unknown`」缺少可复现且不造假的触发方式。 | 在 Spec D4 固化「Thrift 元数据 RPC（`GetSchemas`/`GetTables`/`GetColumns`）＋ `DESCRIBE FORMATTED` 状态机」双层采集契约，定义单表异常隔离与 fail-closed 到 `unknown` 的硬边界，并规定受控故障表/不可读元数据表的 `unknown` 可复现验证路径。 | 是 |
| **F-06** | **高** | Spec D6/SC-12；UAT HIVE-08；`docs/governance/database-support-matrix.md`；`lucy-20261030-hive-query-execution-spec.md` | `database-support-matrix.md:83` 写「缺客户组合证据时不得晋级」，`HQ-D12` 写「局部参考环境成功不得写成客户 `verified`」；v0.1-draft 仅在括号弱化提及「不含 Kerberos」，未强制要求在矩阵「对外口径」列与 `data-sources.html` 显式写入认证范围边界，存在售前过度承诺风险。 | 参照 `database-support-matrix.md:69`（SQLite 行）诚实写法，在 Spec D8 / SC-12 / HIVE-08 强制要求 Hive 移入 §3 晋级 `verified` 时，对外口径与 `data-sources.html` 同步明示「支持（HiveServer2 原生只读直连，含 `NONE`/`NOSASL`/基础认证与强制分区门禁；客户专网 Kerberos/Knox 组合归 `HIV25` 现场取证）」。 | 是 |
| **F-07** | **高** | Spec §受影响画像、§交互评审 Q1–Q6、§Terminology Compliance；`EditConnectionDialog.tsx`；`00-product-terminology-standard.md` | ① `P4 管理层` 复合判定缺逐子面依据、`P2·权限授权面` 与 `P3·运行观察面` 判定与正文矛盾，触发 `user-personas.md` §6.3 退回；② 交互评审 Q1–Q6 全为「未评」；③ `EditConnectionDialog.tsx:88` 硬编码调 `/api/connections/:id/endpoint`，未定义 Hive 字段与分流；④ `00-product-terminology-standard.md` 尚未收录 5 个 Hive 执行侧术语（L361 仅录 `Hive Compile Bridge`），Spec L142 称 `New terms: None` 与事实不符。 | 重写 `§受影响画像` 补齐 4 画像 8 子面逐项可观察依据（确认零 JRE 保护 `P3·交付运维面 ↑`）；完成交互评审 Q1–Q6 有据结论；明确 `EditConnectionDialog` / `DeleteConnectionDrawer` 按 `origin: "hive"` 分流与 Radix 浮层规范；在 `Terminology Compliance` 与 Plan Task 2 显式要求 UI 落地前将 5 个 Hive 术语同步登记至 `00-product-terminology-standard.md`。 | 是 |
| **F-08** | **中** | Spec D4；Plan Task 4 & 风险表；`deploy/compose/docker-compose.uat-hive-local.yml` | 仓库已有 `docker-compose.uat-hive-local.yml:8-10` 踩坑记录：Compose 网络名**严禁含下划线 `_`**（否则 Hive 抛 `URISyntaxException`），且该文件标注 `Metadata-only: no HDFS, no data files`；v0.1-draft 未写明 standalone `apache/hive:4.x` 执行真实 `COUNT(*)/SUM(amount)` 聚合所需的本地执行引擎配置、无下划线网络名与 arm64/amd64 镜像验证要求。 | 在 Spec D6、Plan Task 4 与 UAT `HIVE-R0` 显式写死无下划线网络名（`lucy-hive-demo`）、standalone 本地聚合引擎配置（确保真实执行 `SUM`/`COUNT`）、healthcheck / start_period 及 arm64/amd64 可用性约束。 | 是 |
| **F-09** | **中** | Spec SC-01/SC-07；UAT HIVE-02/HIVE-05；`config.ts:133`；`connectionId.ts:2` | `config.ts:133` 允许 1 字符连接 ID（`{0,63}`），与前端 `connectionId.ts:2`（`{1,63}`，2–64 字符）不一致；`admin/routes/hive.ts:228` 已有删除路由但 Spec/UAT 未覆盖删除连接与凭据清理闭环；SC-07/HIVE-05 未逐项区分精确稳定拒绝码。 | 统一新建连接 ID 规则为 2–64 字符（对齐 `connectionId.ts`）；在 Spec D2/SC-02/SC-11、Plan Task 2 与 UAT HIVE-02 补齐 Hive 连接删除与凭据清理验证；SC-07 与 HIVE-05 逐子场景写死精确稳定码。 | 是 |

---

## 2. A1–A10 逐项源码核验记录

### A1. 真实 Hive JDBC Worker 运行时形态与镜像依赖
- **核验文件**：`webui/server/hive/jdbc-worker.ts:1-200`、`Dockerfile:56-100`、`package.json`、`webui/package.json`、`webui/server/hive/proxy-hook.ts:18-128`。
- **源码事实**：
  - `jdbc-worker.ts` 仅包含类型契约（L11-56）、`unconfiguredHiveJdbcWorker()`（L58-72）与内存正则模拟 `createSyntheticHiveJdbcWorker()`（L84-200），无任何真实 HS2 协议栈。
  - `Dockerfile` 运行镜像为 `node:22-bookworm-slim`（L56），仅通过 `apt-install` 安装 `bash ca-certificates curl git tini python3 make g++`（L99），无 JRE、无 Hive JDBC JAR；两个 `package.json` 均无 `hive`/`thrift`/`jdbc` 依赖。
  - `proxy-hook.ts` 的 `registerHiveProxyExecutionContext()`（L35）在非测试代码中零调用，运行期 `registeredContext` 恒为 `null`（L32, L73-91）。
- **结论与处置**：采纳「内置受管 Node.js HS2 Thrift/TCLIService 独立子进程（零 JRE）＋可插拔接口保留＋`mcp-proxy.ts` 生产期上下文装配」（F-01，已写入 Spec D1/D5、Plan Task 1/3）。

### A2. 现有 `admin/routes/hive.ts` 与 `/connections` 管理面复用度
- **核验文件**：`webui/server/admin/routes/hive.ts:1-310`、`webui/server/index.ts:2475-2530,4349`、`webui/src/pages/connections/ConnectionOverview.tsx:89-109`、`webui/src/components/CreateConnectionDrawer.tsx:47-138`、`webui/src/components/connections/EditConnectionDialog.tsx:65-160`、`webui/src/lib/connectionId.ts:39-132`。
- **源码事实**：
  - `admin/routes/hive.ts` 已由 `index.ts:4349` 挂载，仅提供 3 个端点：`GET /api/admin/hive/connections`（L103，已调用 `mergeUnifiedConnections`）、`POST /api/admin/hive/connections`（L134，直接整体 upsert，不支持 `dryRun` 与探测回滚）、`DELETE /api/admin/hive/connections/:id`（L229）。
  - 缺少：新建前探测（probe）、已保存连接连通测试（test）、元数据与分区画像同步（sync-metadata）、编辑 `dryRun` diff 预览。
  - 前端 `DATABASE_TYPES`（`connectionId.ts:60-132`）共 8 项，无 `hive`；`ConnectionOverview.tsx:89-109` 的 `engineLabel`/`engineKey` 无 `hive`；`EditConnectionDialog.tsx:88` 硬编码调 `/api/connections/:id/endpoint`。
- **结论与处置**：保留并扩展 `/api/admin/hive/*` 端点族，同时将 `mergeUnifiedConnections` 接入 `/api/connections` 与 `/api/project`，前端抽屉/弹窗按 `origin: "hive"` 分流（F-02/F-03/F-07，已写入 Spec D2/D3、Plan Task 1/2）。

### A3. `hive-connections.yaml` 路径与凭据引用契约
- **核验文件**：`webui/server/hive/config.ts:32,45-103,133-251,440-545,637-859`、`webui/server/hive/compile-bridge.ts:111-143,227-250`、`webui/server/project.ts:382-389`。
- **源码事实**：
  - 路径确认为 `<projectRoot>/webui/config/hive-connections.yaml`（`HIVE_CONNECTIONS_REL_PATH = "webui/config/hive-connections.yaml"`，`config.ts:32,640`）。
  - 严格 Schema 为 `host`、`port`、`default_database`、`allowed_databases`、`enabled_tables`、`transport`（`tcp`/`http`）、`http_path`、`auth: { kind: "none" | "nosasl" | "ldap" | "kerberos" | "custom", ... }`、`tls`（`config.ts:45-103,440-544`）。
  - `INLINE_SECRET_KEYS`（L157-174）与 `EMBEDDED_CREDENTIALS_URL_RE`（L150）在解析层拒绝一切明文凭据；`compile-bridge.ts:111-143`（`FORBIDDEN_PAYLOAD_KEYS`）与 `ENV_ALLOWLIST`（L227-239）在编译子进程层双重隔离凭据。
  - KTX 连接凭据现有惯例为 `.ktx/secrets/<connId>-password`（`project.ts:388`）。
- **结论与处置**：修正 Spec 字段名以严格匹配 `config.ts`，并规定 Hive `ldap` 密码独立落盘 `<projectRoot>/.lucy/hive-secrets/<connId>-password`（`0700/0600`，与 `.ktx/secrets/` 隔离），YAML 只写 `password_ref: secret://hive/<connId>/password`（F-03，已写入 Spec D2、§2 伪代码）。

### A4. 真实 HS2 元数据与分区画像采集 SQL/协议细节
- **核验文件**：`webui/server/hive/partition-profile.ts:1-121`。
- **源码事实**：`partition-profile.ts` 仅有 `buildHivePartitionProfile(raw)` 与三个构造器（`partitionedProfile`/`unpartitionedProfile`/`unknownPartitionProfile`），无任何 HS2 采集/解析代码。
- **结论与处置**：在 Spec D4 明确「Thrift 元数据 RPC + `DESCRIBE FORMATTED` 状态机」采集协议、Hive 3.x/4.x 分区段标题与空行终止解析、单表异常隔离严格落 `unknown` 及受控可复现 `unknown` 测试方法（F-05，已写入 Spec D4、Plan Task 1、UAT HIVE-03）。

### A5. 语义资产发布与启用表范围衔接
- **核验文件**：`webui/server/project.ts:552-554`、`webui/server/index.ts:2818-2885`、`webui/server/semantic-assets.ts:1180-1183`、`webui/server/hive/source-closure.ts:153-158`、`webui/server/proxy/acl.ts:704,1510,3214-3280`、`webui/server/proxy/row-policy-capability.ts:214,340`、`webui/server/proxy/mcp-proxy.ts:2481-2501`、`webui/server/hive/mcp-bridge.ts:56-73`。
- **源码事实**：上述 7 个共享核心点全部只读 `ktx.yaml`，`HiveManifestEntry` 不含 `partition_keys`，`hiveDiscoveryFromProfiles` 生产代码零调用。
- **结论与处置**：落地「写隔离、读统一」契约，显式列出全部共享读视图与写入分流改造清单，补齐 `HiveManifestEntry.partition_keys` 与 `lucy_catalog` 分区画像输出（F-02，已写入 Spec D3、Plan Task 1/3）。

### A6. 分区谓词门禁与 Row Policy 合取验证细节
- **核验文件**：`webui/server/hive/partition-gate.ts:33-176`、`webui/server/hive/row-policy.ts:15-24,131-188`。
- **源码事实**：
  - `row-policy.ts` 在编译前将行策略注入 `filters[]`，导致编译后 SQL 混入行策略条件；`partition-gate.ts` 仅审查编译后 SQL，导致：① 行策略为 `region='East'`（`p2`）且 Agent 未传 `dt` 时返 `hive_partition_predicate_skip_level` 而非 `hive_partition_predicate_required`；② 若行策略恰好命中 `p1` 则会误放行，违反 HQ-D4/HQ-D7。
  - `conjunctBoundsPartitionKey`（L49-76）缺少 `p >= c1 AND p <= c2` 双边闭区间支持。
  - `columnLeafName`（L33-37）剥离表前缀且 `collectWhereConjuncts`（L78-92）全局混池，多表 JOIN/子查询易串扰。
- **结论与处置**：将 3 项修补纳入 Spec D5、Plan Task 3 与 SC-07/SC-08，精确区分各子场景拒绝码（F-04，已回写）。

### A7. Docker HiveServer2 夹具跨架构与冷启稳定性
- **核验文件**：`deploy/compose/docker-compose.uat-hive-local.yml:1-32`、`deploy/compose/docker-compose.doris-hive-uat.yml:1-71`。
- **源码事实**：仓库已有 Hive 4.0.0 夹具 `docker-compose.uat-hive-local.yml`，明示网络名不可含下划线 `_`（否则 `URISyntaxException`）且该夹具为 `Metadata-only: no HDFS, no data files`。
- **结论与处置**：在 Spec D6、Plan Task 4、UAT HIVE-R0 锁定无下划线网络名 `lucy-hive-demo`、standalone 本地聚合执行引擎配置、healthcheck/start_period 与 arm64/amd64 验证要求（F-08，已回写）。

### A8. 矩阵晋级边界诚实性
- **核验文件**：`docs/governance/database-support-matrix.md:69,83,173-195`、`docs/specs/lucy-20261030-hive-query-execution-spec.md:87`、`docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md:179-186`。
- **源码事实**：支持矩阵 §3.1 原写「缺客户组合证据时不得晋级」，`HQ-D12` 禁止将参考环境成功冒充客户 `verified`；0.40 方向要求 5 类连接按隔离 Docker 实机晋级 `verified`。
- **结论与处置**：在 Spec D8 / SC-12 / HIVE-08 强制要求 Hive 晋级 `verified` 时参照 SQLite 行在「对外口径」列与 `data-sources.html` 显式写明「仅限 HS2 原生基础直连，不含客户专网 Kerberos/Knox 生产组合（归 `HIV25`）」（F-06，已回写）。

### A9. 交互合同、元素清单、术语与交互评审 Q1–Q6
- **核验文件**：`webui/docs/00-product-terminology-standard.md:361,393`、`webui/docs/design-system/15-components-overlay.md:15-73`、Spec `v0.2-draft` §交互合同／§元素清单／§交互评审／§Terminology Compliance。
- **源码事实**：v0.1-draft 交互评审 Q1–Q6 全为「未评」；5 个 Hive 术语尚未登记至 `00-product-terminology-standard.md` 主表；`EditConnectionDialog` 硬编码 KTX endpoint 且缺删除流程。
- **Q1–Q6 逐项评定依据（已回写 Spec `v0.2-draft` 全「通过」）**：
  - **Q1（通过）**：从 `/connections` 页头「新建连接」选 `Hive` 自动带出端口 `10000`、认证方式与固定只读提示，保存后卡片直达测活、编辑、删除、同步分区画像与「维护启用表范围」，无需先读 Spec。
  - **Q2（通过）**：沿用既有 `PageHeader`，不新增页头按钮或第二同组 primary；新建/编辑/删除/同步各浮层内仅保留单一 primary/danger 主动作，且不改主导航 IA。
  - **Q3（通过）**：空态写明「不适用：沿用既有连接列表空态」；错误态在浮层/面板内分类提示；0 条态明确提示「库内未发现用户表」；部分失败态独立标注 `unknown` 不拖垮其余表。
  - **Q4（通过）**：表单明确默认端口 `10000`、固定只读、`none`/`nosasl`/`ldap` 认证与 `HIV25` 专网说明；卡片与表清单显式呈现三态计数与完整有序分区键列表，符合 `15-components-overlay.md` §3.7 不静默截断。
  - **Q5（通过）**：复用 `/connections` 既有卡片与 `CreateConnectionDrawer`/`EditConnectionDialog`/`DeleteConnectionDrawer`/`StatusPill` 原语；浮层规范指向已存在的 `webui/docs/design-system/15-components-overlay.md`。
  - **Q6（通过）**：复用术语均已登记；5 项 Hive 术语（`Hive Table Partition`、`Partition Key`、`Partition Bound`、`Partition Predicate Gate`、`Hive JDBC Worker`）与 `Hive` 类型已在 Spec `Terminology Compliance` 显式列出，并锁定为 Task 2 UI 实施前先补录至主术语表的硬前置。
- **结论与处置**：已回写 Spec `v0.2-draft` 与 Plan Task 2（F-07/F-09）。

### A10. 三件套闭环与门禁自洽
- **核验文件**：Spec SC-01–SC-12、Plan Task 1–4、UAT `HIVE-R0`–`HIVE-08`、`docs/backlog/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`。
- **核验结论**：`v0.2-draft` 已实现 D1–D8 ↔ SC-01–SC-12 ↔ Plan Task 1–4 ↔ UAT `HIVE-R0`–`HIVE-08` 1-to-1 对齐，零回开 L25-10 已收口出口；连接 ID 正则、删除流程与精确拒绝码均已拉齐；所有版本镜像同步为 `v0.2-draft`（阶段保持 `S1`）。

---

## 3. 强制治理审查记录（对照 `docs/governance/user-personas.md` §6.2）

| # | 审查项 | 结论 | 核对依据 | 意见 |
|---|---|---|---|---|
| 1 | 受影响画像判定（4 画像） | **修订后通过** | Spec `v0.2-draft` §受影响画像；`user-personas.md` §2/§4.1/§6.1 | `v0.1-draft` 原因 P4 漏子面依据、P2/P3 文案与判定矛盾而退回；`v0.2-draft` 已逐画像逐子面补齐可观察依据，并因零 JRE 选型确保 `P3·交付运维面 ↑`、无未补偿 `↓`。 |
| 2 | 第一性原理（主路径可用性优先） | **修订后通过** | Spec `v0.2-draft` §第一性原理、D3/D5 | 通过「写隔离、读统一」确保 `lucy_catalog` 真正披露分区状态与有序分区键、`lucy_explain_query` 零执行预检，拒绝码精确且有可达逃生路径。 |
| 3 | 交互合同与评审 Q1–Q6 | **修订后通过** | Spec `v0.2-draft` §交互评审、§Terminology Compliance；`15-components-overlay.md` | Q1–Q6 已收口为有依据的真实评估；5 个 Hive 术语明确在 UI 实施前登记至主术语标准表。 |
| 4 | 导航 IA 与 KTX 边界 | **通过** | Spec `v0.2-draft` 实施主体、D1/D2/D3 | 不改主导航 IA，不改 `@kaelio/ktx`，不污染 `ktx.yaml`，不经 Doris/SelectDB 冒充。 |

---

## 4. 权威声明

权威文本为 `v0.2-draft`（`S1`）；未改运行代码；SC 未执行；未终稿确权；未开发授权。
