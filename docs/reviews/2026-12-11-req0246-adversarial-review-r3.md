全部证据收集完毕。以下为第 3 轮（终局）对抗性评审报告。全程只读，未修改任何文件。

---

# REQ-0246 第 3 轮对抗性评审报告（红队 · 只读 · 终局）

## 一、裁决：**PASS WITH FINDINGS**

R2 的 2 个 P0 已**真实闭合**（非措辞粉饰）：R2-1 的第五入口在代码侧核实存在独立发布窗口且可插入门禁（`schema-manifest-append.ts:204-219`，`table` 物理名可缺省的攻击前提在 `:160` 与 REQ-0196 D1 回退规则中确认属实）；R2-2 的暴露求交数据源在代码侧核实可行（`applyDiscoveryTrim` 的四个列节点形状与 Spec 信封锚点逐一对应，`field-exposure.ts:1098-1163`）。R2 的 5 个 P1 全部在合同层闭合且逐条过了源码可行性验证（`withRecovery` 合并、`scopeKeyFor` 回退、D-24 引用、ack 越权隔离均落实）。本轮**新增 0 个 P0**；发现 1 个 P1（D2 归因缺与 D1 的交叉核对）与若干 P2 级合同精度问题，均为条文级修正，不动架构。完成第六节最小集合＋开工前置实查后，可进入 S2 终稿确权（S3 仍需开发授权）。

---

## 二、R2 闭合核对表（R2-1–R2-17）

| ID | R2 级别 | 裁定 | 证据与说明 |
|---|---|---|---|
| R2-1 | P0 | **CLOSED** | 五入口清单写死（spec:133-141），`writeSchemaManifestAppend` 入列并锚定窗口（“:214 附近”与实测 `:216` `withPublishCoordinator`／`:219` `openPromotingContentRelease` 吻合）；plan+write 双点（spec:139）；`SQLSERVER_PHYSICAL_TABLE_REQUIRED` 覆盖缺省 `table:`（spec:63、128-131）；SC-07/SC-08 补 append 用例与五入口一致性（spec:304-305）；Plan Task 2 同步（plan:44-53）。攻击前提复核成立：路由仅强制逻辑名 `table`（`index.ts:1772-1776`），YAML 内 `node.table` 可缺省（`schema-manifest-append.ts:160` 仅在有值时校验），运行时物理名回退逻辑名（REQ-0196 D1，`lucy-20261030-sqlserver-table-identity-spec.md:47`）。门禁插入点在各入口均存在：patch/import 窗口（`semantic-layer.ts:961-976`、`:1371-1385`）、append 窗口（`:216`）、assets 发布锁内 re-run gate 区（`semantic-assets.ts:3650`、`:3923`、journal 在 `:4144`）、batch staging 预检＋经 assets 发布（`semantic-batch-service.ts:507`、`:676-700`）。`conn` 对象经 `readConnections`（`project.ts:596-598`）可达且与写锁无冲突（`ktx-yaml-write-lock.ts:9-20` 为写互斥，读路径不取锁）。 |
| R2-2 | P0 | **CLOSED** | 列源钉死为裁剪后列集（spec:166）；SC-03 反例覆盖成功/trimmed/fail-closed 三形态（spec:300）；开工前置 #7 与 REQ-030-012 交叉登记（plan:28）。数据源可行性核实：`trimDiscoveryPayload` 返回裁剪后 payload（`field-exposure-discovery.ts:57-104`），其内部 `applyDiscoveryTrim` 处理的四个节点形状（根 `columns`／`result.columns`／`result.structuredContent.columns`／`content[].text` JSON blob）与 Spec 信封锚点（spec:167）逐字对应（`field-exposure.ts:1098-1163`）；fullInventory／未启用暴露时全列即暴露列，无泄密面。微瑕：spec:166 括号写“trimDiscoveryPayload 返回的 columns”，实际返回 payload、列集需从 payload 解析——可实现，仅措辞（并入 R3 消歧）。 |
| R2-3 | P1 | **CLOSED** | 开工前置 #5 KTX 键名实查＋回退 `config/known-schemas.yaml`（plan:26；spec:123）；SC-06 增加“含该键的 ktx.yaml 被 KTX 正常加载”断言（spec:303）。仿 REQ-0196 先例的“未实查不得写盘”门禁已建立。 |
| R2-4 | P1 | **CLOSED** | “D1 拒绝由窗口门禁无条件执行、ack 不得越权、不进 `QUERY_BIND_WARNING_CODES`”写死（spec:143）；SC-01 含 ack 反例（spec:298）；Plan Task 2（plan:50）。代码复核：ack 仅短路 `QUERY_BIND_ACK_REQUIRED` warning 族（`semantic-assets.ts:3511`），`collectQueryBindRisks` 只收集 `QUERY_BIND_WARNING_CODES`（`semantic-query-bind.ts:10-17`、`:359-376`）——新错误码不入该数组即天然不可被 ack 洗白，合同与机制自洽。 |
| R2-5 | P1 | **CLOSED** | 作用域/键/回退/单实例写死（spec:201-205）：键含 identity、有 turnId→`turn:`、无→`scope:<credential/session>` 与 `QuestionBudget.scopeKeyFor` 同语义（`question-experience.ts:563-566`，Spec 引用 `:559-563` 行号微漂但语义准确）；D-24 引用有效（`lucy-20261020-v2p5-audit-increment-spec.md:957-965`）。键输入在响应路径全部可得：`requestMeta.lucyTurnId`／`lucySessionId`（`mcp-proxy.ts:6177-6178` 在响应函数内）、`identity.tokenHashPrefix`（budgetScope 同式，`mcp-proxy.ts:7478-7479`）。SC-04 三用例齐（spec:301）。残留（新 P2，不阻断）：指纹归一化未定义（R3-4）、计数器并发未串行化（R3-5）。 |
| R2-6 | P1 | **CLOSED** | 结构化码通道升级为开工前置实查＋冻结信封样本（spec:155、312；plan:24），且“采样结论回填后才允许 S2 终稿确权”把实查门放在确权之前——顺序正确；SC-02 措辞消歧为“无结构化码且不命中受控中文形态时退回泛化 upstream_error”（spec:299），与 D2 一致。 |
| R2-7 | P1 | **CLOSED** | `recovery.action` 写死（D2=handoff、D4=fix_input，spec:158、205）；`withRecovery` 合并规则写死（spec:159）；`_meta.lucy.recovery.hint` 镜像＋`data.retryable` 双写有同构先例（`mcp-proxy.ts:1679-1686`、`:10696-10700`）；SC-02/SC-04 断言 action+traceId+hint 共存（spec:299、301）。破坏面复核：现网**无任何** `data.recovery` 预写者（全仓仅 `detail-recovery.ts:101-102` 一处写入），合并规则是新增分支，不会破坏既有流。 |
| R2-8 | P2 | **CLOSED** | `resolveConnectionEngine` 单一函数、四方共用写死（spec:99-102）。残留：措辞失准与 L1 签名（新 P2 R3-3）。 |
| R2-9 | P2 | **CLOSED** | `failureDimension` 固定“用法与语义”、方言标签优先于文本复测（spec:160、200；SC-04 spec:301）。`classifyFailure` 现状核实：文本复测分支存在（`question-experience.ts:1600-1602`），按合同在函数头部加方言前缀分支即可，可实现。 |
| R2-10 | P2 | **CLOSED** | `data.warnings`＋`newSummary.warningCodes` 双通道写死（spec:151、182 数值上限）。可行性：`newSummary` 为审计自由字段（先例 `branding.ts:443-447`）；append 路由已有 `data.warnings`（`index.ts:1797`、`:1820`），其余入口 additive 新增。残留：append 既有项形状 `{code,file,hint}` 与新增 `{code,message}` 混形（新 P2 R3-6）。 |
| R2-11 | P2 | **CLOSED** | 六载体补全（spec:190、302）。全部实存核实：overlay `measures[].expr`/`segments[].expr`/`joins[].on`/`joins[].expr`（`semantic-query-bind.ts:121-148`）、overlay `columns[].expr`（`:73-77`）、Manifest `columns[].expr`（`:211-220` 既有 warning 迭代）。 |
| R2-12 | P2 | **CLOSED** | 信封锚点写死且与 `applyDiscoveryTrim` 实际节点逐一对应（spec:167 vs `field-exposure.ts:1098-1163`）；fail-closed `result.detail` 为 additive 新键（spec:183），现网 fail-closed 体无 `detail`（`mcp-proxy.ts:5937-5946`），可加。 |
| R2-13 | P2 | **CLOSED** | 内置常量独立导出并显式声明“不得直接引用 live-tables.ts:104（不含 dbo）”（spec:124），被引常量核实确实无 `dbo`（`live-tables.ts:104`）。 |
| R2-14 | P2 | **CLOSED** | 探针预算/缓存写死：2s/10s＋60s 缓存（spec:126），预算模式有 `defaultPresenceCheck` 先例（`project.ts:2365-2412`），超时有 L2 探针超时机制可复用（`semantic-query-bind.ts:43-53`）。残留：单次发布聚合预算未声明（新 P2 R3-11）。 |
| R2-15 | P2 | **CLOSED** | `LUCY_SQLSERVER_TABLE_IDENTITY_GATE` 默认开、关闭审计 `gate_disabled`（spec:145）。残留：StarRocks 门禁无对称开关（新 P2 R3-7）。 |
| R2-16 | P2 | **CLOSED** | `mssql`→`sqlserver` 归一入 `resolveConnectionEngine`（spec:101、214 伪代码 `:217`）；`isSqlServerDriver` 明确移出门禁、保留给 REQ-0196（spec:102）。核实：`ConnectionInfo` 层已有 `mssql` 认定先例（`project.ts:563` 附近 `isSqlServer = driver==="sqlserver"||driver==="mssql"`）。 |
| R2-17 | P2 | **PARTIAL** | SC-10 已含“`data-qa-instructions.md` 重试口径与 D4 收敛一致”（spec:307）。但重试口径是**双载体**：md:85 与 `mcp-proxy.ts:3416-3424`（`staticCoreRuleLines` 内联镜像，注释自称“同口径代码镜像”，实际注入于 `:3467`、`:3738` 两处指令装配）——SC-10 的 diff 清单未点名代码镜像行，改一漏一即两通道分叉。一行修复（见 R3-8）。 |

---

## 三、新增发现表

### P0

**无。** 说明：针对重点攻击面逐一验证——五入口共用门禁在结构上可行（各入口均有互斥临界区与 `conn` 可达性）；`nonAsciiColumns` 求交有真实数据源（裁剪后 payload）；收敛键输入（turnId／credential/session／identity）在响应路径全部可得；`withRecovery` 合并无既有破坏面；warning 通道为 additive 且 append 路由已有同名字段先例。未发现“按清单实现可通过全部 SC 却放开工单场景再生”或“泄密”级漏洞。

### P1

| ID | 攻击场景 | v0.3 为什么仍挡不住 | 必须补的合同/测试 | 建议修复 |
|---|---|---|---|---|
| **R3-1** | **场景 A**：合法两段名（首段∈`knownSchemas`，发布时按 D1 放行＋`SQLSERVER_AMBIGUOUS_TWO_PART` warning）的表随后被删除/更名/权限不可见 → 运行时 208 或文本 `Invalid object name 'dbo.orders'` → D2 命中 `sqlserver_missing_schema`，审计被记为“缺 schema 段”并 handoff 治理方去“补 schema 段”——真实原因是表不存在，治理方按 hint 排查走错方向，且与 D1 自己“该两段名是合法解释”的判定自相矛盾。**场景 B**：三段名写错表名（`BI.dbo.orderss`）报 208 且信封带结构化错误号 → 按 spec:157“结构化码为 208 则无论文本语言均归因”的字面读法命中 missing_schema，与 spec:156“三段名报错不得命中”及 SC-02 三段名反例（spec:299）冲突——SC-02 在“三段名＋208”用例上不可稳定证伪。 | D2 的两个命中条件（`code==208`、文本恰好两段）均未引用 D1 的 `knownSchemas` 判定；伪代码（spec:273-277）中 208 分支先于任何文本形态检查，且场景 B 的两处条文（:156 vs :157）语义边界未划清。 | ① D2 增加交叉核对条款：命中前若能从文本提取对象名，则按 D1 同源 `knownSchemas` 缓存核对——三段名、或首段∈`knownSchemas` 的两段名，一律**不**打 `sqlserver_missing_schema`（退回泛化 `upstream_error`）；结构化 208 仅在“无文本形态反证”时归因。② SC-02 增加两个反例：三段名＋208 → 不命中；合法两段名（首段为 schema）＋208 → 不命中。③ 一句话消歧 spec:157：“无论文本语言”限定为语言维度，形态维度仍受本条交叉核对约束。 | 在 `classifyUpstreamDialectError` 的 208 分支前插入 knownSchemas/段数校验（缓存复用 D1 探针，无新增查询成本）。 |

### P2

| ID | 发现 | 证据 |
|---|---|---|
| R3-2 | “校验必须在各入口的 `withPublishCoordinator` 窗口内”（spec:135）对 entry 4/5 不成立：`publishSemanticAssets` 用 publish-workbench lock（`semantic-assets.ts:3650`、`:2343-2373`），全文件无 `withPublishCoordinator`；batch staging 无窗口（`semantic-batch-service.ts:507`），其发布物理上经 entry 5 锁窗口。功能要求（先于 open/journal、无残留）本身可满足，纯表述问题，但会误导实现者找错锁。 | spec:135 vs `semantic-assets.ts:3650` |
| R3-3 | “语义与 `connectionEngine` 一致”（spec:101）失准：`connectionEngine` 对 `driver: mssql` 走原始 driver 回退返回 `"mssql"`（`project.ts:451-464`），而 v0.3 归一为 `sqlserver`。照抄实现会让 mssql 连接漏过门禁（恰是 R2-16 的攻击面借“一致”还魂）。另：`detectL1QueryBindWarnings` 输入仅有 `driver`（`semantic-query-bind.ts:186-190`），四方共用需改签名传 conn（`semantic-checks.ts:443-446` 已持有 conn，改动小但应写明）。 | spec:101 vs `project.ts:451-464` |
| R3-4 | “归一化错误指纹”（spec:201）未定义归一化规则：同 subtype 不同文本是否共享计数未定义，SC-04 的“第 3 次”仅对完全相同文本可测。建议写死 fingerprint＝方言 subtype 标签（`starrocks_unexpected_paren`／`starrocks_identifier_quote`），并声明同 subtype 同 turn 计数合并。 | spec:201、289-291 |
| R3-5 | 收敛计数器未声明按键串行化：D-24 先例是“加载→判定→落库”按键串行化（v2p5 spec:965），本条仅 LRU/TTL/单实例——并发同键可出现第 3 次仍拿 hint 的 off-by-one。hint 抑制非硬预算，可接受，但应声明“并发下 best-effort”或按键串行化，避免与 D-24 口径被读成完全一致。 | spec:204 vs v2p5 spec:965 |
| R3-6 | append 路由既有 `data.warnings` 项形状为 `{code,file,hint}`（`index.ts:1797`/`:1820`，来自 `detectExistingStandaloneShadow`，`schema-manifest-append.ts:113-118`），与新增 `{code,message}` 同数组混形；SC-01/SC-08 断言 `SQLSERVER_AMBIGUOUS_TWO_PART` 时应声明混合形状或统一字段名。 | `index.ts:1797` vs spec:151 |
| R3-7 | 回滚开关不对称：SQL Server 门禁有 `LUCY_SQLSERVER_TABLE_IDENTITY_GATE`（spec:145），StarRocks 静态反引号门禁与运行时 hint 无开关。静态门禁误伤合法表达式时唯一逃生是改表达式；建议补 `LUCY_STARROCKS_DIALECT_GATE` 或显式声明“提示类不设开关、静态门禁沿用 fail-closed”。 | spec:145、186-193 |
| R3-8 | SC-10 diff 清单未覆盖重试口径的代码镜像行（`mcp-proxy.ts:3416-3424`，装配于 `:3467`、`:3738`）；md 与代码镜像是双载体，单改 md 即两通道分叉。 | spec:307 vs `mcp-proxy.ts:3416-3424`、`data-qa-instructions.md:85` |
| R3-9 | `isDottedIdentifier` 字符集未定义。全仓标识符解析为 ASCII 严格（`enabled-table-identity.ts:28-30`）；若门禁放行 Unicode 段名，会“过 D1 即被 enabled-tables 拒绝”。建议对齐 `ENABLED_TABLE_NAME_RE` 字符集并写入矩阵。 | spec:118、232 vs `enabled-table-identity.ts:28-30` |
| R3-10 | `extractUpstreamSqlServerErrorNumber` 信封路径含“`result.error.data.errorNumber`”（spec:155）——JSON-RPC `result` 无 `error` 键，应为 envelope `error.data`／`result.structuredContent`；按错误路径探测会在前置实查中得出假阴性。 | spec:155 |
| R3-11 | 探针预算为单次枚举 2s/10s＋60s 缓存（spec:126），未声明单次发布聚合预算：多 SQL Server 连接的批量发布冷缓存时，锁内探针时长按连接数线性叠加。建议声明 per-publish 总预算或批量连接数上限口径。 | spec:126 vs `semantic-assets.ts:3650`（发布锁全局串行） |
| R3-12 | D3 guidance 文案“含中文/特殊列名”（spec:177、265）与过滤器 `/[^\x00-\x7F]|\s/`（spec:257）不一致：ASCII 保留字/含点列名需反引号但不入列。文案与过滤词取齐（或声明清单仅覆盖非 ASCII/空白）即可。 | spec:177 vs :257 |

---

## 四、Spec 内部矛盾或不可测试表述（单列）

1. **spec:157“结构化码 208 无论文本语言均归因” vs spec:156/299“三段名报错不得命中”**——“语言”与“形态”两个维度未切开，R3-1B。
2. **spec:101“语义与 connectionEngine 一致” vs 同句“mssql→sqlserver 归一”**——`connectionEngine` 对 mssql 返回原始 `"mssql"`（`project.ts:451-464`），两句不可同真，R3-3。
3. **spec:135“各入口的 withPublishCoordinator 窗口” vs entry 4/5 实际锁机制**——`publishSemanticAssets` 无该协调器，R3-2。
4. **spec:151 `data.warnings` 项形状 `{code,message}` vs append 既有 `{code,file,hint}`**——同通道混形，R3-6。
5. **spec:201“归一化错误指纹”无定义**——SC-04 对“同 subtype 不同文本”分支不可证伪，R3-4。
6. **spec:166“trimDiscoveryPayload 返回的 columns”**——实际返回 payload，列集需自行解析（可实现，措辞修正）。
7. **spec:155 `result.error.data.errorNumber` 信封路径**——JSON-RPC 形状不存在该路径，R3-10。

---

## 五、最小对抗性测试矩阵增量（仅列 R1/R2 未覆盖或需改写）

| # | 用例 | 输入 | 期望 |
|---|---|---|---|
| T-R1 | 三段名＋结构化 208 | 信封含 errorNumber=208，文本 `Invalid object name 'BI.dbo.orderss'` | **不**命中 `sqlserver_missing_schema`；退回泛化 `upstream_error`（R3-1B） |
| T-R2 | 合法两段名＋运行时 208 | 首段∈`knownSchemas` 的两段名表被删后触发 208 | 不归因缺段；审计 `failureDimension` 与 handoff 不得误导为“补 schema 段”（R3-1A） |
| T-R3 | `driver: mssql` 门禁回归 | mssql 连接提交两段脏名 | D1 拦截（归一在门禁侧生效，R2-16 回归化） |
| T-R4 | 显式 engine 错配 | `engine: mysql`＋`driver: sqlserver` 提交两段名 | D1 与 query-bind 同一引擎判定、同一结论（R2-8 回归化） |
| T-R5 | 同 subtype 不同文本计数 | 同 turn 内两条不同的 `Unexpected input '('` 变体 | 按 R3-4 裁定后的指纹定义给出确定行为（合并计数或独立计数，断言其一） |
| T-R6 | 并发同键 | 3 个并发同键方言错误 | 无崩溃；hint 注入总数 ≤ 合同声明值＋并发容差（R3-5 口径断言） |
| T-R7 | 多连接批量冷缓存 | 批量发布含 ≥2 个 sqlserver 连接、探针悬挂 | 发布在声明聚合预算内完成或拒绝，锁释放（R3-11） |
| T-R8 | append dryRun＋探针悬挂 | `dryRun:true`，`sys.schemas` 悬挂 | 预览在 10s 预算内拒绝 `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`（把 R2 T-N 扩到预览点） |
| T-R9 | fail-closed 双分支 | `trimmed.reason` 分支与 catch 兜底分支 | 两分支响应均含 `result.detail.dialectHint` 固定提示、无列名 |
| T-R10 | Unicode 段名 | 两段名含中文段（如 `中文库.中文表`） | 按 R3-9 裁定后的字符集行为确定（预期 `SQLSERVER_OBJECT_NAME_INVALID`） |

---

## 六、进入 S2 前必须改完的最小集合

1. **R3-1（P1，唯一实质项）**：D2 增加 knownSchemas/段数交叉核对条款＋SC-02 两个反例（三段名＋208、合法两段名＋208）＋spec:157 一句话消歧。约三行合同改动。
2. **三处表述消歧**：R3-2（“withPublishCoordinator 窗口”→“各入口发布互斥临界区内、open/journal 之前”）；R3-3（删除“与 connectionEngine 一致”或改为“除 mssql 归一外一致，L1 输入改传 conn”）；R3-10（信封路径改为 envelope `error.data`／`result.structuredContent`）。
3. **R3-8 一行修复**：SC-10 diff 清单补 `mcp-proxy.ts` `staticCoreRuleLines` 镜像行。
4. **开工前置实查完成并回填（Spec 自设的 S2 硬门槛）**：样本补采（StarRocks 括号样本 3–5 条、SQL Server 中文 lcid 208 原文、KTX 错误信封样本——spec:312、plan:21-25）＋KTX `known_schemas` 键名容错实查（plan:26）。未回填不得确权，此为 v0.3 自身声明，本轮予以确认。

**结论**：R2 的 2 个 P0 与 5 个 P1 均已真实闭合（附源码级可行性证据），v0.3 无阻断性结构缺陷。完成上述 1–3 的条文级修正并落实第 4 项实查回填后，**可进入 S2 终稿确权（S3 开发仍需单独授权）**。本次评审全程只读，未修改任何文件。