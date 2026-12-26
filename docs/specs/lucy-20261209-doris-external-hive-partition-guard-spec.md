# Doris／SelectDB 外部 Catalog 上 Hive 分区表的分区元数据与分区谓词披露 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Doris／SelectDB 外部 Catalog 上 Hive 分区表的分区元数据与分区谓词披露 Spec |
| 文档类型 / 版本 | 产品功能合同（表结构读取＋MCP Proxy 查询披露）／**v0.4** |
| 日期 / 目标版本 | 2026-12-09／v0.41.0（原范围，D10 修复未排新版） |
| 功能编号 / 优先级 | **REQ-0222**／**P1（不入既有核心分母）** |
| 阶段 | S5 |
| 收口范围 | scoped：核心套件 PGD-R0／01／05／06／07；不含 FUP（PGD-F01–F10）、SC 余臂、二期 `require`；FUP 挂 v0.41.0 |
| 状态 | S5｜v0.4；功能合同已收口（2026-12-10，scoped：核心套件；一期仅 `off`／`warn`）。证据＝合入后跑次 [2026-12-10-v041-s5-core](../qa/uat/suites/doris-external-hive-partition-guard/runs/2026-12-10-v041-s5-core/report.md)（镜像 `uat-0221-0222-v041`／`gitSha=2cc268e8`）＋[收口记录](../reviews/2026-12-10-req0221-0222-s5-closure-record.md)。测试台核心 PASS WITH FINDINGS；FUP FAIL（挂 `v0.41.0`）。不入核心分母。≠ 可上线 |
| P1 修复补件 | D10／PGD-F06 终稿于 2026-12-25 经委托人明示确权。同日委托人明示「授权开发」，D10 补件开发授权已获得，补件阶段 S3。同日委托人要求按当前主干 UAT 要求修正验收口径：功能 `lean` 纯 MCP，性能 `mip linked` 且只跑受影响场景的 MIP PR 档。原 v0.4 核心仍为 S5／PASS WITH FINDINGS，FUP FAIL 不变。修后 D10-01–12 仍为 NOT RUN。候选基线 `c1a52f36`。[专项复验](../qa/uat/suites/doris-external-hive-partition-guard-fup/runs/2026-12-25-codex-pgd-f06.md) · [验收矩阵](../qa/uat/suites/doris-external-hive-partition-guard-fup/d10-acceptance.md) · [终审、确权与授权记录](../reviews/2026-12-25-req0222-d10-kimi-review.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-10 |
| 需求来源 | 委托人 2026-12-09 授权起草；[现场报告交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md) E7；承接 [2026-11-26 外部目录分区边界 Spike 证据评审](../reviews/2026-11-26-external-catalog-partition-bound-spike-evidence-review.md)；[评审记录](../reviews/2026-12-09-rowcap-partition-guard-suite-codex-review.md) |
| 实施主体 | 预期：`webui/server/catalog-show.ts`（白名单）、`webui/server/catalog-database.ts`、`webui/server/schema-structure-batch.ts`、`webui/server/hive/partition-profile.ts`（复用三态）、`webui/server/proxy/mcp-proxy.ts`（`tools/call` 处理器内注入前快照挂载点）、`webui/server/proxy/answer-verifiability.ts`、`docs/specs/lucy-20261107-answer-verifiability-spec.md`（增补可选字段）（待开发授权后复核） |
| 实施计划 | [Plan](../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md) |
| 需求正文 | [REQ-0222](../backlog/entries/REQ-0222-doris-external-catalog-hive-partition-guard.md) |
| 测试台 | [UAT-SUITE-DORIS-EXTERNAL-HIVE-PARTITION-GUARD](../qa/uat/suites/doris-external-hive-partition-guard/suite.md)（INDEX 核心 **PASS WITH FINDINGS**；[FUP](../qa/uat/suites/doris-external-hive-partition-guard-fup/suite.md) FAIL） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.4 | 2026-12-09 按 Codex 对抗评审第 3 轮修订（三轮评审结束，本版未再复审）：（1）D10 去掉「`off` 不投影」与「逐项相同」的冲突，并要求投影在缓存命中后按请求级从同代快照裁剪，模式切换与字段收权即时生效；（2）D7 挂点统一为处理器内注入前快照（规范化后的用户输入，有回退），多来源取最弱时 `unpartitioned` 来源不参与；（3）D1 把 Hive 形态证据收紧为「仅在 Doris 2.0.14 已测 Hive 表上实证」，Iceberg／Hudi／Paimon 为开发授权前待补样本，并改正伪代码顺序；（4）D4 补旧证据使用资格：已知失效降 `unknown`，预览失败状态只留在候选产物与既有逐表状态，不新增页面元素；（5）画像 P1 问数面按 `off`／`warn` 分别判定；（6）UAT 补夹具缺失影响与对照镜像。 |
| v0.3 | 2026-12-09 按 Codex 对抗评审第 2 轮修订：（1）新增 D10：分区键写入 Manifest 会随既有目录投影（`lucy_catalog`／`kx_catalog` 的 `partitionKeys`）外露，mysql 类型连接的目录投影须按 `off`／`warn` 与字段可见性裁剪，不得绕过字段权限；（2）D2 去掉 `SHOW PARTITIONS` 回退，catalog 类型证据取同一 DDL 的 Hive 风格段；（3）D4 采集只探测、不自动 `REFRESH CATALOG`，旧证据保留语义简化为不覆盖；（4）D5 新增探测使用独立预算，不侵占既有列读取；（5）D7 判定输入改为用户原始 `filters`（行策略与明细规划改写之前），多源取最弱、多级分区表一期一律 `unknown`；（6）D8 与既有失败边界对齐：`partitionScan` 失败只降级为 `unknown`，去掉持久审计承诺；（7）一期保留合成高分区基数的元数据读取臂（不需大数据），OQ-2 仅指二期大体量数据夹具；（8）零退化改为「新增拒绝为零」；（9）二期逃生降为待证提案。 |
| v0.2 | 2026-12-09 按 Codex 对抗评审第 1 轮修订：① 承接 11 月 Spike 结论重新分期：**一期**＝只读元数据采集（`SHOW CREATE TABLE`，须新增白名单）与 `off`／`warn` 披露；**二期**＝`require` 拒绝，须 H1／H2／H4 证据与委托人 Go 裁定，不在本条出口；② 元数据来源由 `SHOW PARTITIONS` 改为 `SHOW CREATE TABLE`（空结果无法区分空分区表与非分区表）；③ 披露改为 `answer_verifiability.partitionScan` 可选字段，三载体投影；④ 谓词判定改为请求级、保守、仅判定用户显式过滤，明确与 Hive 直连判定口径的差异；⑤ 采集与门禁启用分离，存量与新建默认均为 `off`；⑥ 补保存发布链、缓存刷新（`REFRESH CATALOG`）、批量预算与取消、字段可见性；⑦ 画像与第一性原理按分期重判；⑧ 量化改为二期前置证据，与静态门禁分列。 |
| v0.1 | 2026-12-09 初稿。承接现场 `hive-1`／`hive-jd`（mysql 类型连接通向 Doris 外部 Catalog）无分区判定的缺口。 |

2026-12-25：D10 补件终稿确权后，委托人明示「授权开发」。核心阶段仍为 S5，合同版本仍为 v0.4。同日委托人要求按当前主干 UAT 要求修正 D10 验收口径，不改写当时确权结论。

## 闭口层级

- 层级：功能合同
- 本条承诺：一期范围——对 mysql 类型连接且 Database 为 `catalog.database` 的 Doris／SelectDB 外部 Hive 表，在读取表结构时通过新增白名单的只读 `SHOW CREATE TABLE` 识别分区键并沿用三态，经现有保存发布链进入 Manifest；`lucy_query` 在连接级模式 `off`（缺省）或 `warn` 下，对分区表的请求在 `answer_verifiability.partitionScan` 中披露「是否带分区谓词」。`warn` 不拒绝任何请求。采集结果不等于门禁启用。
- 本条出口：SC-01–SC-10。
- 不在本条出口：`require`（拒绝）模式——属二期，须 H1／H2／H4 证据与委托人 Go 裁定后另行修订本 Spec；Hive 直连类型（REQ-0197）行为变更；逐查询扫描代价估算；修改 Doris 或 `@kaelio/ktx`；ACL、行策略、字段暴露变更；「Doris 外部 Catalog 组合已 `verified`」的支持边界登记（归 REQ-0217）；WebUI 界面或导航变更；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。一期无拒绝；二期 `require` 的画像重判在二期修订时补。

| 画像 | 变更前体验 | 变更后体验（一期） | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：不带分区谓词的查询无任何提示。**报告面**：未触碰 | **问数面**：`off` 与改前相同；`warn` 下查询照常成交并披露是否带分区谓词，不增加失败、不增加重试。**报告面**：未触碰 | P1·问数面 ＝（默认 `off`）；显式 `warn` 为 ↑（新增可见披露，不改成交）／P1·报告面 ＝ | `SC-05`、`SC-06`、`SC-08` | — |
| P2 治理方 | **语义口径面**：表结构读取不识别外部 Catalog 分区键。**权限授权面**：未触碰 | **语义口径面**：读取表结构时识别分区键，写入 Manifest 需经现有保存发布链，存量表须显式刷新；新增探测使用独立预算，不改变既有预览的完成时间、延后集合与部分成功表现（以 SC-04 前后对比验证）。**权限授权面**：不改 ACL、行策略、字段暴露，披露只回显调用身份可见且可过滤的字段 | P2·语义口径面 ↑／P2·权限授权面 ＝ | `SC-01`、`SC-02`、`SC-03`、`SC-06` | — |
| P3 运维方 | **交付运维面**：未触碰。**运行观察面**：无法看出哪些查询未带分区谓词 | **交付运维面**：连接级模式可配置，一期缺省 `off`；批量读取有总预算与取消。**运行观察面**：披露在响应正文，不承诺持久审计；批量读取的耗时与失败可观测 | P3·交付运维面 ＝／P3·运行观察面 ＝ | `SC-04`、`SC-06` | — |
| P4 管理层 | **口径质量面**：未触碰。**业务结果面**：未触碰 | **口径质量面**：未触碰。**业务结果面**：一期不改变任何结果，不主张共享引擎性能改善；改善须待二期证据 | P4·口径质量面 ＝／P4·业务结果面 ＝ | `SC-08` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。一期不新增任何拒绝；`off` 与改前逐项相同；`warn` 只追加披露。存量与新建连接默认均为 `off`。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 一期无拒绝，不适用。二期 `require` 的约束预先写入：逃生必须是同一问数令牌、同一模式下**不改变原查询语义**的纯 MCP 路径（待证提案：对分区键加覆盖全部分区的显式范围谓词；NULL／默认分区、非连续值、运行时新增分区与不可过滤键是否保持原语义，二期证明），不得以「管理员改回 `warn`」作为唯一逃生；该路径在二期 UAT 必做。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 一期：`SC-05` 验 `off` 零变化；`SC-06` 验 `warn` 披露与照常成交；`SC-07` 验判定不误导。二期另补。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。夹具为本机 Docker 的 Doris＋Hive 外部表，无外部宿主依赖。管理员配置入口未裁定前（OQ-5），模式切换臂记 BLOCKED 并注明原因。 |

---

## 1. 关键设计裁决（D1–D10）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 适用范围** | 仅适用于 mysql 类型连接，且 Database 字段为 `catalog.database`（`splitCatalogDatabase` 已支持），且该表的 `SHOW CREATE TABLE` 输出呈 Hive 外部表形态（含 `ROW FORMAT SERDE`／`STORED AS` 段）。该证据**只在 SelectDB／Doris 2.0.14 的已测 Hive 表上实证**；DDL 形态不能证明底层表格式，Iceberg、Hudi、Paimon 等经同一 HMS 暴露的表是否会同形输出未实证，开发授权前须补这些格式及至少一种不同 DDL 方言的真实样本，补齐前相关误判风险写入风险表；因一期只做 `warn` 披露、不改成交，误判不影响结果。名字形状不构成 catalog 类型证明；无该形态即 `unknown`。Hive 直连类型（REQ-0197）不受影响。 | catalog 类型无法证明时按 `unknown`，不当作无分区。 |
| **D2 分区元数据来源** | 通过**新增白名单条目**的只读 `SHOW CREATE TABLE <catalog>.<db>.<table>` 取得有序分区键（11 月 Spike 已证：分区表含 `PARTITIONED BY (...)` 段，非分区表无此段，可干净区分；`DESC` 与 `SHOW COLUMNS` 不足）。一期不设 `SHOW PARTITIONS` 回退。新增白名单属本条范围，须沿用既有标识符引用，不放开任何其他语句。 | 白名单扩展不得放行 `SHOW CREATE TABLE` 以外的新语句（SC-02 回归）；元数据采集不得写入或改变外部表。 |
| **D3 三态与存放** | 沿用 `HivePartitionStatus`（`partitioned`／`unpartitioned`／`unknown`）与 `buildHivePartitionProfile`；分区键写入 Manifest 的 `partition_keys`，为**有序对象数组**（`name`／`position`／`type`），与 Hive 直连同字段同语义。缺字段即 `unknown`。 | `unknown` 绝不当作 `unpartitioned`；空结果、解析失败、类型无法证明、元数据不一致、权限不足一律 `unknown`。 |
| **D4 保存发布与缓存** | `schema-structure` 只是预览。分区元数据随预览产出的候选 Manifest，经现有「校验、上传、重载、reindex」链进入查询读取的同一份 Manifest；**存量表**不会自动获得新证据，须管理员显式重新读取表结构并发布；某表重新探测失败时不覆盖 Manifest 已有的 `partition_keys`，失败状态只出现在候选产物与既有逐表预览状态中，不新增页面元素（若要在页面上可见，须撤回交互豁免并补前台浏览器计时）；已知旧键失效（新探测成功但分区键与 Manifest 不一致，或旧键与新 DDL 冲突）时判定降为 `unknown`，不再用旧键产生 `filtered`；Doris 外部 Catalog 的 `REFRESH CATALOG` 不由采集自动执行（改变共享缓存超出一期只读承诺），由已授权的管理入口执行，采集只探测并在 UAT 中分列「刷新前」「刷新后」；缺刷新导致看不到的库表按 `unknown` 处理。 | 保存、发布与查询所见视图以同一代次为准；重启后同一请求得到相同判定。 |
| **D5 批量预算** | 批量读取表结构时，每次调用设语句白名单、单语句超时、批次总预算、并发上限，并响应客户端取消（取消后不再继续枚举）；超出预算的表记 `unknown` 并不阻塞其余表的结构读取；新增 `SHOW CREATE TABLE` 探测使用**独立剩余预算**（或异步路径），不得侵占既有列读取的预算，使其 `deferred`、拒绝数与完成时间改变。 | 超时与失败不得使「读取表结构」整体失败；预算数值在 Plan 开工前冻结并写入。 |
| **D6 披露模式与默认** | 连接级配置 `partitionGuard`：一期仅 `off`（缺省）与 `warn`；`require` 属二期。存量与新建连接默认均为 `off`；新建连接是否改默认 `warn` 为 OQ-1，裁定前不改。采集结果不等于启用：采集只填充状态，披露需显式设为 `warn`。 | 存量连接升级后行为不得变化。 |
| **D7 谓词判定（请求级、保守）** | 挂载点：`lucy_query` 正常 `tools/call` 处理器内、行策略注入与明细规划改写**之前**的快照（`originalUserFilters`，是规范化之后的用户输入，带回退到原参数的分支；`lucyQueryUpstreamArgs` 入参已被改写，不能用作判定输入；11 月 Spike 的挂载点结论在此收窄），连同已授权、同代的来源引用集合构造只读披露上下文，不改转发参数，不依赖执行后得到的 SQL。只判定**用户显式 `filters`**：对分区键存在顶层合取的比较为 `filtered`，支持的比较形态以开发授权前对实际过滤语法的枚举为准（未枚举的形态、空 `IN`、结构化形态里没有的 `between` 一律 `unknown`）；明确不含任何分区键条件为 `unfiltered`；字符串形式过滤无法可靠解析、含 `or`／表达式／别名／列对列、或经 `segments`（`expr` 为任意 SQL，11 月 Spike 已证无法静态判定）引用，一律 `unknown`。多来源请求取最弱，但 `unpartitioned` 来源不参与（普通维表不得把确定的分区过滤压成 `unknown`；两来源同名分区键各自判定）（任一参与来源 `unknown` 则 `unknown`，否则任一 `unfiltered` 则 `unfiltered`，全部 `filtered` 才 `filtered`）；多级分区表一期一律 `unknown`（键序仍正确采集）。行策略注入的谓词不计入「用户显式带谓词」，但不得因此改变判定为 `filtered`。判定口径**刻意不同于** Hive 直连的 SQL 判定（后者读编译后 SQL、按作用域逐臂与左前缀判断）；该差异记录于此，不声称复用其实现。 | 判定只用于披露；任何无法判定的情形不得被判成 `unfiltered`。 |
| **D8 披露** | `warn` 下，在 `answer_verifiability` 块内新增可选字段 `partitionScan`：`status`（`filtered`／`unfiltered`／`unknown`）与分区键名列表。`off` 不加块；表为 `unpartitioned` 或连接不适用时不加块；表为 `partitioned` 或 `unknown` 时加块。块经既有三载体投影；本条不承诺持久审计。`partitionScan` 的计算为全函数，任何异常只降级为 `{status:"unknown"}`，不使成功请求失败，也不整体静默省略；出口范围同 REQ-0221（KTX 路径成功结果，Hive 直连不在本条出口，错误路径不产块）。分区键名只回显调用身份**可见且可过滤**的语义字段，否则只给 `status`。披露不含分区取值与过滤值。 | 须同步增补 answer-verifiability Spec §5 可选字段定义；`schema_version` 不变；错误响应不带块。 |
| **D10 目录投影** | 分区键写入 Manifest 后会被既有目录投影（`lucy_catalog`、`kx_catalog`，缓存与非缓存路径）读出。对 mysql 类型连接：改前该两项本不出现，`off` 时保持不出现；`warn` 时只投影调用身份可见且可过滤的键；Hive 直连类型保持现状不改。投影在缓存命中之后、按请求从同代快照做请求级裁剪，不把模式或字段资格写入缓存条目，使模式切换（`warn`↔`off`）与字段收权即时生效。 | 目录工具是公共出口，限权身份、有权身份、缓存与非缓存路径均须验证；Hive 直连现状是否存在同类外露属另行登记的发现，本条不改。 |
| **D9 不变量** | 不改 ACL、行策略、字段暴露、行数上限与 REQ-0119 背压；不改聚合与明细结果；Hive 直连行为零变化；不执行 `EXPLAIN`、不估算扫描代价。 | 上述任一变化视为破坏本条。 |

---

## 2. 核心流程（伪代码）

```text
// 读取表结构阶段（webui/server；catalog.database 且 Hive 外部 Catalog；受批量预算约束）
function readPartitionProfile(conn, catalog, db, table, budget):
  ddl = tryShowCreateTable(conn, `${catalog}.${db}.${table}`, timeout=budget.stmt)     // 新增白名单；先读 DDL
  if ddl.failed or budget.exhausted or budget.cancelled: return {status: "unknown", keys: []}
  if not hiveShapedDdl(ddl): return {status: "unknown", keys: []}               // 类型证据来自 DDL 本身
  keys = parsePartitionedBy(ddl)                       // 有序 {name, position, type}；无 PARTITIONED BY 段 → []
  if keys == null: return {status: "unknown", keys: []}            // 无法解析
  return buildHivePartitionProfile(keys)               // [] → unpartitioned；非空 → partitioned

// lucy_query 披露（webui/server/proxy/mcp-proxy.ts，tools/call 处理器内注入前快照；仅 warn；多来源取最弱，unpartitioned 来源不参与）
function partitionScanDisclosure(request, source, mode, identity):
  profile = source.partitionProfile
  if mode != "warn" or profile.status == "unpartitioned": return null              // off／非分区：不加块
  status = judge(request.filters, profile.keys)        // filtered / unfiltered / unknown（保守）
  if profile.status == "unknown": status = "unknown"
  names = profile.keys.filter(k => visibleAndFilterable(identity, source, k)).map(k => k.name)
  return { status, keys: names }                       // 放入 answer_verifiability.partitionScan；不拒绝任何请求
```

---

## 3. 验收标准（SC-01–SC-10）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 两级分区表分区键序正确、分区值含特殊字符不影响键解析。对 Hive 外部 Catalog 的单级分区表读取表结构：Manifest 候选含有序对象数组 `partition_keys=[{name:dt, position:0, type}]`，状态 `partitioned`；非分区表为 `unpartitioned`；空分区表仍为 `partitioned`（由 `PARTITIONED BY` 判定，不由分区行数判定）。 | 单测＋Docker 实测 |
| **SC-02** | 边界一律 `unknown` 且不阻塞读取表结构：非 Hive 形态的 DDL；权限不足；`SHOW CREATE TABLE` 失败或超时；输出无法解析；元数据不一致。白名单回归：放行集合恰为现有允许集加 `SHOW CREATE TABLE` 一条，其余语句仍被拒绝；既有 `DESC`／`SHOW COLUMNS` 等正向语句仍可用。 | 单测＋Docker 夹具 |
| **SC-03** | 保存发布链：预览结果经「校验、上传、重载、reindex」进入查询读取的同一 Manifest；存量表在显式刷新前不变；重新探测失败不覆盖旧证据且预览标出失败；采集不自动 `REFRESH CATALOG`，由管理入口刷新后新建库可被采集（刷新前后分列取证）；重启后同一请求判定相同。 | Docker 实测＋重启 |
| **SC-04** | 批量预算：总预算、并发上限与取消生效，客户端取消后不再继续枚举；超预算的表记 `unknown`，其余表照常读取；合成高分区基数夹具（仅注册大量分区，不需大体量数据）上元数据读取耗时有上限；新增探测不改变既有预览的完成时间、延后集合、拒绝数与部分成功表现（前后对比，取消后无新探测启动）。判据数值在 Plan 开工前冻结。 | Docker 夹具（含基建） |
| **SC-05** | `off`：行为与改前逐项相同，响应无 `partitionScan`；存量与新建连接默认均为 `off`；采集后未设 `warn` 时无任何披露。 | 单测＋改前镜像对照 |
| **SC-06** | 同一令牌暖缓存下 `warn→off`、收权字段后立即再取目录，输出随之变化；`warn`：分区表不带分区谓词的明细与聚合照常成交，`answer_verifiability.partitionScan.status=unfiltered`；带分区键过滤为 `filtered`；三载体一致；披露不含过滤值与分区取值；目录工具 `lucy_catalog` 与 `kx_catalog`（缓存与非缓存）在 `off` 时与改前逐项相同、`warn` 时只含可见且可过滤的键（D10）；分区键名只含调用身份可见且可过滤的字段（隐藏键、仅可见不可过滤键的臂只给 `status`）；`unpartitioned` 与 `off` 无块；`unknown` 有块且 `status=unknown`；同一令牌、同一模式下成交结果与数据库直查一致。 | 单测＋纯 MCP 实测 |
| **SC-07** | 判定保守且不误导：以用户原始 `filters` 为输入；`or`、字符串过滤无法解析、表达式、别名、列对列、`segments`、空 `IN`、多级分区表一律 `unknown`；多来源取最弱；开发授权前枚举的顶层合取比较形态为 `filtered`；成对验收「合法」与「不合法」写法；无法判定从不被判为 `unfiltered`；行策略注入谓词不被当作用户显式谓词。 | 单测＋纯 MCP 实测 |
| **SC-08** | 零退化：ACL、行策略、字段暴露、行数上限、REQ-0119 背压、Hive 直连类型行为、聚合与明细结果与改前一致；一期新增拒绝为零（基线已有拒绝逐项保持相同错误信封与调用次数）；对 `warn` 请求独立调用记录证明上游查询次数与改前相同。 | 单测＋安全回归＋Hive 直连回归 |
| **SC-09** | 文档同步：支持矩阵 §4.2 备注、`09-lucy-r1-mcp-tool-contract.md`、数据源用户手册、answer-verifiability Spec §5 口径一致；不把本条写成组合 `verified`；明确与 11 月 Spike 的承接与二期边界。 | 文档核对 |
| **SC-10** | 静态与文档门禁全绿：`npm run lint:spec-docs`、`npm run lint:terminology`、`npx tsc --noEmit`（无新增错误）。 | 本地 CLI 门禁 |

---

## 4. 二期（`require`）前置证据与开放问题

二期不在本条出口。启用 `require` 之前须同时满足：① 客户现网 H1（痛点占比）、H2（剪枝行为，含客户 Doris 与客户 HMS 组合的连通前置）、H4（软约束有效率）取证，见 11 月 Spike；② 大体量与高分区基数夹具上分列记录计划剪枝、实际扫描分区数与耗时（`EXPLAIN` 的计划分区数不得当作实际扫描计数）；③ 委托人 Go 裁定，并按第一性原理第 2 条补全「同令牌同模式逃生」与画像重判，再修订本 Spec。

| 编号 | 问题 | 建议 |
|---|---|---|
| OQ-1 | 新建连接默认是否由 `off` 改为 `warn` | 一期保持 `off`；二期证据到位后再议，且不影响存量 |
| OQ-2 | 大体量数据夹具（计划剪枝与实际扫描的取证）的基建授权 | 二期前置，非一期出口；一期的合成高分区基数元数据读取臂不属此项 |
| OQ-3 | 目标版本与列车容量 | 待委托人裁定 |
| OQ-4 | 11 月 Spike 的 H1／H2／H4 现场取证是否由本条承接 | 否；归 Spike 取证行动，本条只承接 H3 已成立的元数据采集 |
| OQ-5 | `partitionGuard` 的配置入口与授权（现有连接 API、配置文件，还是后续 WebUI）及更新生效与重启持久性 | 开发授权前细化；不得因此触发导航 IA 变更，WebUI 开关须另立条目并判定是否触发导航 IA 确认 |

## 5. 导航 IA

不涉及任何 WebUI 页面或导航变更，**不触发**导航 IA 独立确认。若后续在 WebUI 连接页暴露 `partitionGuard`，须另立条目，按实际导航结构（一级分组、二级菜单、页内分页 Tab 是否变动）判定是否触发独立确认；单纯在既有页内增加一个表单控件未必构成导航变更。

## 交互合同豁免

- 原因：一期不改变用户可见 WebUI 表面；表结构读取沿用既有预览与保存链，批量读取的新增语句与预算在后端完成，不改变页面加载、部分成功与错误表现。若开发中发现新增探测挂在现有同步路径上而改变了这些表现，须撤回本豁免并补真实前台浏览器与即时计时。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（`partitionGuard`、`partitionScan`、`partition_keys` 为配置与 MCP 响应契约字段名，不是 WebUI 用户可见产品术语；`partitioned`／`unpartitioned`／`unknown` 复用 Hive 直连既有三态）。披露块中面向用户的固定中文文案（如「未带分区谓词」「分区信息未知」）属用户可见文案，开发授权前须逐条对照术语标准并补入。

## 0.41 同代分区披露修正（实施中）

2026-12-11 OrbStack 发现：目录上传并同步索引新增分区元数据后，`warn` 查询在重启前仍省略披露，重启后恢复。查询出口必须按当前已验证的生效发布代读取分区证据，而不能依赖未随发布更新的旧权限来源快照。发布证据不可用或来源身份不一致时降级 `unknown`，保持查询可用；`off` 不产块。新增验收：无需重启，从无元数据更新为分区、改变键及恢复后，纯 MCP 立刻反映 `unfiltered`／`filtered`／`unknown`，并核验字段隐藏与权限拒绝。

## D10 目录权限修复补件（P1 开发授权已获得，2026-12-25）

适用一期 D10、SC-06 和 FUP PGD-F06。原 v0.4 核心合同、0.41 的 S5 和历史跑次均保留。[修前专项](../qa/uat/suites/doris-external-hive-partition-guard-fup/runs/2026-12-25-codex-pgd-f06.md)在合成上游复现目录元数据泄露。下列是修复后的要求，非现有能力声明。逐条验收见[矩阵](../qa/uat/suites/doris-external-hive-partition-guard-fup/d10-acceptance.md)。

### D10-A · 适用面与最小披露

1. 覆盖纯 MCP `lucy_catalog`、公开名 `data_catalog_list`、兼容入口 `kx_catalog`，包括热缓存、重建、显式禁用和并发合并请求。沿用当前工具授权、连接、表、行、列限制。调用人原本不可见的来源不得因分区处理出现。`connection_list` 不增加分区字段。Hive 直连仅在连接身份与引擎已证实时维持既有行为。其他无关引擎与合法字段不变。
2. 从已授权的目录结果做**每请求独立副本**。默认对全部来源先去掉 `partitionKeys`、`partition_keys`、`partitionStatus`、`partition_status`。读取 `connectionId` 或 `connection_id`，两者并存须规范化后一致。按连接、schema、逻辑名和物理映射唯一匹配当前已发布视图，禁止跨连接／同名表借用。缺 ID、冲突、查无连接、来源不明都不得恢复分区字段。对已证实的 Hive 直连（权威 origin 或 engine 为 hive 且无矛盾）和已证实不属本范围的其他引擎，按原引擎既有授权与输出合同从同一来源独立恢复，原本省略的项继续省略，禁止直接拷回原始 Manifest。其余引擎不适用 mysql 模式切换。引擎证据冲突或无法证明原投影已获授权时不恢复。mysql 驱动／协议包括 engine 为 doris、apache-doris 的外部目录（本次 driver=mysql、engine=doris、database=hive.lab），按连接能力判定，禁止根据表名或 SQL 猜测引擎。`off`（含缺省、非法）保持无四项，`warn` 只按下表重新构建。缓存、共享结果与其他等待者不得被改写。
3. 校验以**当前请求同一份有效授权及发布快照**为准。按已有规范化规则逐键同时证明来源授权、语义字段映射唯一、未受 overlay 隐藏或台账排除，并可用于此身份的用户过滤。真实过滤准入采用同一策略的只读判断，不执行探测 SQL，不用宽角色身份，不将可作维度推断成可过滤。未配置但权威确认为全暴露的来源仍须检查其余条件。不增加 ACL 语法或默认放宽。严格按以下字段级定义裁决。

#### 字段资格（终稿）

这里的“可过滤”指同一调用身份能在该来源的普通 `lucy_query` 中引用这个物理列作为用户过滤字段，不保证任意运算符、取值、口径或查询都能执行。不得更改查询执行、具体口径、行策略或上下文约束。校验在 D8 与 D10 共用，D8 使用该请求适用的更严限制。以下三项全部肯定才披露。

1. 来源已经对该身份可发现。按既有别名、凭据、有效角色和绝对拒绝规则解析 `lucy_query × 当前规范物理来源` 的有效能力，严格核实 schema、逻辑名和行授权有效性。只有 read_source、其他来源的 query、行策略内部引用或宽角色持有都不能替代。行授权允许受限查询时保留限制，不执行行探测。
2. 已生效 Manifest 唯一真实列，映射到同一可见语义字段，overlay 不排除，查询字段目录明确包含该列。仅度量、segment、未知／歧义、键列表不完整或重复、无法解析位置与类型均不能作正证。按实际查询规范化后，字段引用必须能从维度及结构化用户 filter 两个入口各解析一次，且各自恰好命中该列。
3. 两条引用分别通过同一代 `lucy_query` 字段暴露判定，状态必须明确全暴露或已裁剪且不排除。对当前生效的字段级限制取交集。缺失／跳过校验、空引用、授权代未知均不得记允许。当前普通查询的两种载体共享排除集，没有独立的逐列过滤授权位。故以“目录可见但该来源无查询能力”和“该来源可查但该列被排除”两个可表达负控分别实证。若目标版本存在独立限制，必须再测同列可取不可过滤，不能用前两项替代。详见[模型对照](../reviews/2026-12-25-req0222-d10-design-evidence.md)。

| `warn` 证据 | 可返回的分区元数据 |
|---|---|
| 同代 `partitioned`，全部键符合条件 | 状态与规范键数组，仅 `name/position/type`，按 Manifest 顺序，不含值 |
| 任一键隐藏、不可过滤、不可判定或别名冲突 | 只保留可独立证明的状态，整体省略键数组及位置、类型，避免多级分区残余位置泄露。本补件采用整组省略，多键全合格才恢复，D7 的多键状态算法不变 |
| 已证明 `unpartitioned` 或 `unknown` | 仅相应状态，无键数组。查询侧沿用 D8 非分区无块、未知有块 |
| 仅分区证据缺失、畸形、跨代、读取失败或预算用尽 | 省略无法证明的全部分区信息，合法目录仍可用。不得原样返回含键对象。连接类型未证实时不得猜测 Hive 直连 |
| 身份、表授权或目录整体安全性不可证 | 沿用既有拒绝或暂不可用路径，禁止输出失效目录。禁止用空成功伪装撤权 |

只处理结构化分区披露，同时验证别名、示例、错误与诊断未新增隐藏元数据旁路。禁止把键名、取值或凭据写入新增审计字段。目录和 D8 共用同一只读键资格判定，维度可读或校验未报错均不得视为可过滤证明。D8 既有状态算法和业务结果保持，资格不足仅省略键名。若需要修订现有查询执行或授权语义，须先另报范围，不引入 `require`、额外查询拒绝或 WebUI 变更。

### D10-B · 一致性与发送

- 在目录构建或命中前固定身份、有效权限代、来源映射、字段暴露和已生效发布代、连接模式及对应变更序号。拒用跨代组合和未提交草稿。任何等待者在拿到共享数据后独立判断。读取期间若变更，先丢弃旧副本。在原取消与时限内至多从新授权重新构建一次，仍有版本变化时丢弃本轮并受控失败，不能退回旧目录。仅局部分区证据缺失且基础授权稳定时按 D10-A 降级。
- 发送边界是响应提交层把首字节交给传输之前。投影至序列化、审计 prepare 等待期间的收权、字段隐藏、模式或来源变更都必须先于旧内容放行生效。最后一次有效性检查到交付之间无异步间隙，按主仓支持的单进程边界，由同一事件循环内的同步交付段保证顺序。仅比较首尾值无法识别 A→B→A。先交付后变更不追溯已交付内容，下一请求立即按新状态。
- prepare 之后失效即丢弃已准备响应，沿用撤权拒绝或可重试失败，禁止在原摘要下改写正文或二次发送。断连、取消和审计失败照旧终结，释放等待与引用。保留实际执行与交付结果的区别。守护不可用时不得释放有风险的字节。

本补件采用[Plan 的进程内写前登记和同步发送协议](../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md)。每次影响当前服务的变更在生效前同步登记，重启后重新完成现有权威恢复才能接流。最终放行必须在同一排序域内同步复核整个响应依赖，覆盖目录和携带 D8 的成功响应。交付点为原始传输接口接受响应，不能承诺已入传输的内容可追回。仅适用主仓支持的单实例、单副本。保留已有守卫，不增加跨进程锁、持久协调库或分布式部署承诺。共享提交路径改动尚未授权。

资源受[Plan 的容量表和水位规则](../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md)约束。独立副本指请求独占的逻辑输出，可用只读输入加顺序编码形成，禁止先构建不受限的全量深拷贝。目录、D8 一致性检查均不得为获取证明增加上游 SQL。

主仓 2C／4 GiB 为本机性能门禁档，另在 2C／2 GiB 做低配兼容对照，不提高原有产品资源要求。两档均须保持正常授权的 20 路主路径及原响应大小上限，见 Plan。容量不足、配额或水位不可证时不得绕开裁剪。仅分区局部缺证时保留安全的目录主体；无法分配安全输出时受控返回繁忙和重试指引。禁止回退到未裁剪的 warn。目标环境无法满足合法负载时阻断该候选，须重新设计，现有风险按 Plan 的 off 验证与升级方案处理，不声称其他环境已经适配。

#### D10 核心流程（伪代码）

以下接口表示所需语义，当前实现未提供完整的 `pin` 和发送保护。每次等待后、每个批次、编码与最终提交前检查同一截止点和取消信号，任何提前终止都归还本请求资源。基础身份或整体授权取证异常时拒绝，局部分区证明异常仅降级该来源。

```text
deadline = fixed_at_admission(original_remaining_time, projection_limit)
reserve_shared_capacity_before_catalog_or_busy(deadline)  # 贯穿请求，所有终态按实际释放归还
for attempt in [0, 1]:                                          # 07–10
    if cancelled_or_expired(deadline): return stop_without_old_payload()
    ctx = pin(request identity, grant, mapping, release, exposure, mode, write epochs)
    base = authorized_catalog_with_matching_provenance(ctx, existing_budget, cancel)       # 01–04
    if not authorized(base, ctx): return existing_denial
    out = independent_copy_stripping_four_fields_on_all_sources(base)
    if malformed_or_copy_failed(out): return existing_safe_failure
    for source in out.sources:                            # 02–06, 09
        if not unique_current_source(ctx, source): continue
        if proven_native_hive_or_unrelated_engine(ctx, source):
            restore_only_original_authorized_projection_if_proven(ctx, source); continue
        if not proven_mysql_warn(ctx, source): continue
        proof = same_generation_profile_or_absent(ctx, source)
        if not proven(proof): continue
        source.partitionStatus = proof.status
        if partitioned(proof) and all_keys_proven_visible_and_filterable(ctx, proof):
            source.partitionKeys = canonical_copy(proof.keys)
    # 局部异常清除当前来源四项；整体异常丢弃派生数据并受控失败，禁止返回原对象
    if cancelled_or_expired(deadline): return stop_without_old_payload()
    if stale(ctx) and attempt == 0 and live_within_same_budget(deadline):
        discard_first_attempt_and_release_its_resources()
        continue
    if stale(ctx): return controlled_retryable_failure_or_existing_denial()
    encoded = bounded_encode_or_safe_failure(out, deadline, remaining_bytes)
    if failed(encoded): return existing_size_timeout_or_cancel_path()
    if not valid_before_prepare(ctx, deadline): return discard_and_fail()
    prepare_once(encoded) or return existing_audit_failure
    return guarded_commit_or_discard(ctx, deadline)                       # 无摘要替换，原子校验至交付
```

### D10-C · 可用性与出口

P1 问数方合法可见且可过滤键仍可发现，受限用户可用其余字段继续查询（D10-01–06）。P2 治理方收权、恢复与回退即时生效（07–09）。P3 运维方按脱敏原因、耗时和失败计数排查（09–11）。P4 管理层只读真实结论，遵守核心和外延分列（12）。不新增导航、角色或数据源权限。本补件开发授权已获得。功能验收用 `lean` 纯 MCP。性能按主干分级登记 `mip linked`，只跑受影响场景的 MIP PR 档。接入服务前仍须完成受影响场景的 A 基线、写入口盘点和隔离验证，不把 nightly 或 release 全量列为开工前置。修后验收未跑前不得主张已修复。
