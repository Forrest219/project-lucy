# 自动 Join Graph 推断与辅助标注 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.0 |
| 日期 / 目标版本 | 2026-12-27 / v0.46.0 AI-W2（2026-12-28 自 v0.45.0 推迟） |
| 功能编号 / 优先级 | [REQ-0116](../backlog/entries/REQ-0116-auto-join-graph-inference.md) / P1 |
| 阶段 | S4.2 |
| 状态 | S4.2｜v1.0 本地镜像保留主表行，[最新执行语义复测](../qa/uat/suites/auto-join-inference/runs/2026-12-27-s5-retest.md)在首次发布后真实 Agent 验收仍未通过，[实现复核](../reviews/2026-12-27-req0116-implementation-review.md)，验收结论见测试台。2026-12-28 委托人批准目标版本自 `v0.45.0` 推迟至 `v0.46.0` |
| 授权边界 | 2026-12-27 委托人明确要求按 Spec 拆分多 Agent 分批推进至 S5 并提交，范围限本合同实现、验证与本地提交 |
| S2 终审 | [独立终审 READY](../reviews/2026-12-27-req0116-s2-independent-review.md) |
| 架构对齐 | 治理面 §2 · 治理面 §3 · AUTH-02 |
| 配对计划 | [Plan](../plans/lucy-20261126-auto-join-graph-inference-plan.md) |
| 测试台 | [UAT-SUITE-AUTO-JOIN-INFERENCE](../qa/uat/suites/auto-join-inference/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方从现有「关联」页签查看同连接表间的候选等值关联、来源、置信度、基数与重复汇总风险，可忽略或采纳，沿现有发布流程激活。
- 本条出口：SC-01–SC-10，最低充分夹具档 `lean`，复用专属隔离卷、小批量自建数据，水位见 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。
- 不在本条出口：联邦 Join、ER 图重构、自动采纳、替代发布、通用 SQL 解析器、基于样本自动修正汇总、KTX 上游改造。
- 上线关系：功能验收与发版按各自门禁执行。

## 1. 源码基线与需求

在 `main@7dcf0af45`，`webui/src/pages/semantic/join-utils.ts:17–39` 从 `*_id` 拼出复数表名，同名列、默认多对一。表编辑器 `TableEditor.tsx:1270–1298` 已能保存候选和确认关系。`webui/server/semantic-layer.ts:889–911,984–1043` 将 `patch.joins` 写到共享 Schema Manifest，受发布协调锁、恢复日志和配置审计保护。补齐多路依据和安全采纳，保留原有人工维护入口。关联草稿保存、已激活关系分别呈现。

## 2. 决策与约束

### D1 数据边界

复用 WebUI 管理鉴权、已有源读写门禁与可信操作者。匿名请求在 required 模式下拒绝，不对数据面 MCP 或普通用户增加管理能力。仅处理路由连接内、已启用、物理身份能唯一解析的源。物理表名、语义名、Schema 和连接共同消歧，跨连接、同名歧义、缺表缺列、类型冲突、自关联和复合键部分命中均不推荐。列只取已激活暴露集与库存交集。台账状态不明时关闭推荐及其采纳，展示重试路径，保留手工配置。既有候选须接受相同可见性过滤。不得用旧的字段名推断回填被过滤的列。

### D2 依据、归一与排序

1. 外键。只消费显式提供的单列结构化外键，包括 Manifest 表记录上的 `foreignKeys[{fromColumn,toTable,toColumn,toDb?,toCatalog?,constraintName?}]`。支持同等形状的 `foreign_keys`。缺失或格式不明跳过，不修改 Manifest 导入白名单，不假定连接器已输出外键。主干的 Manifest 追加白名单未包含此键，`KtxSchemaForeignKey` 扫描快照类型仅用于说明可识别的结构，不证明 Manifest 导入支持。AJ-01 必须封存实际支持的生成或导入路径和读取证据，缺少该路径记 BLOCKED。
2. 成功审计。仅消费最近 7 日且最近 2,000 条记录范围内，可确认同一连接的成功 `lucy_query`。只提取简单、完整可判定的 `FROM ... JOIN ... ON a.k = b.k`，同边至少两次独立成功才标为高频。只读、有大小预算。拒绝多语句、截断、复合条件、注释、子查询、未绑定别名和无法判定作用域的 SQL。审计不可用时提示依据不全，仍可显示其他来源。响应、日志与二次存储均不输出 SQL、样例值、策略、调用人或凭据。
3. 命名。仅在同类型列与目标单列主键匹配时，将 `customer_id` 与 `customer.id` 或 `customers.customer_id` 等作为低置信度线索。无单列主键不得凭命名断言唯一。
4. 按连接、源及目标身份和两端列归一，识别换向等式、标识符引号和空白差异。先过滤已配置、已忽略边，再合并多源证据。外键优先于高频审计，后者优先于字段名；同分按稳定键排序，每表最多 20 条。已有合法 sidecar 候选保留，重复项只出现一次，历史拒绝仍有效。

### D3 基数及防扇出

使用 [REQ-0199 §2 D6](lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md) 的只读可选适配器。只消费与当前连接、Schema、表及字段版本一致的 `exposedColumns`、`nullRate`、`approxDistinct`、`isUniqueCandidate`，不得从源库主动抽样。单列主键和有效外键优先。样本仅支持「可能唯一」，不能覆盖物理证据。无画像仍可使用已验证的物理依据。两端唯一推荐一对一，仅目标唯一推荐多对一，仅源唯一推荐一对多。无法推断时明确显示待核对，禁直接采纳，提供手工配置路径。目标非唯一、唯一性未证实或仅样本支持时，在行内提示重复汇总风险。一笔 100 元订单关联三条明细可能累加为 300 元，需核对汇总粒度。警示不改变查询编译逻辑。

### D4 读写、并发和恢复

- `GET /api/sources/:conn/:schema/:table/join-suggestions` 返回受限候选、依据、基数、风险、稳定边 ID 及版本。无建议返回空数组。仅在打开页签时按需请求，列表读取不写文件。
- 同路径下 `POST .../keep`、`.../ignore` 或 `.../accept` 只接收候选 ID 与版本，不能由客户端指定 SQL、关联表达式或操作者。服务端在协调锁内重读依据、校验版本和边、拒绝隐藏或过期项。过期返回 409 与刷新指引，不重放旧列表，不覆盖并发修改。
- 保留候选和忽略按连接、Schema、表和列对持久化到独立 `.ktx-ui/ignored-joins.json`。读时合并旧拒绝和新拒绝，写时在同一发布锁内合并增量并审计。既有 `PUT /api/joins/candidates` 使用相同协调锁，全量更新不能清除独立记录。保留的边重新按当前可见列和基数校验，不能锁定陈旧关系。保留 `.ktx-ui/join-candidates.json` 的既有候选、拒绝与其他表数据。`semantic-layer.ts:992` 的 `writeSourcePatch` 已持有 `withPublishCoordinator`，采纳仅由这一个入口持锁，路由不得嵌套申请锁。新增受信任的锁内重建回调，在临界区内按 ID 和版本复核并重建补丁，再由源写管线追加单条待发布声明，保留已有关系及同文件其他表。写路径复用可信身份与配置变更审计，失败返回可恢复错误，不自动重试写入。
- 成功保存刷新表详情和推荐，提示前往既有发布工作台。发布前验证冲突和未暴露引用，激活确认后再验证连通性。验证或激活失败保留上次有效执行状态，不声称已生效。拒绝重复采纳，串行化同文件写入。手工编辑、原有候选和未采纳的纯 MCP 行为保持兼容。

#### D4.1 保存与激活的实现约束

候选 B 的真实 MCP 联验暴露了提前生效问题，详见[失败记录](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-b.md)。KTX 能即时读取投影，写入正式 `joins` 后仅提示待发布无法隔离问数。以下约束落实 SC-04–06 的时序。

1. 已采纳待发布的边保存在原表的 `x_lucy_pending_joins`。表详情单列 `pendingJoins`，已发布模型、导出和问数只取正式 `joins`。保留、忽略、采纳都须记录可信操作者。工作台即使因其他发布看到了相同文件摘要，仍保留待发布提醒。
2. 发布工作台先校验双端字段、引用和版本，提交时必须绑定确认过的待发布摘要。手动重建锁内复核后先停止接收新查询并等待在途查询结束，再将待发布边转换成正式关联。使用恢复日志和镜像回读核对，只按转换后的内容记录索引消费证据。
3. 转换或索引明确失败时，先恢复并核对两端草稿，再恢复查询。无法确认恢复结果时保持阻断并保留证据。索引已成功但激活未确认时不可猜测成功或盲目覆盖。确认激活后再核验真实双表结果。

## 核心流程（伪代码）

```text
suggest(scope):
    requireWebuiAdmin()
    inventory = readUnambiguousEnabledTables(scope.connection)
    visible = intersect(inventory, activatedExposedColumns, currentProfileIfPresent)
    signals = explicitFK + trustedAuditEquiJoins + compatibleIdNames + storedCandidates
    edges = normalizeAndMerge(signals, visible) - formal - rejected
    return stableTop20(edges.map(inferCardinalityAndRisk)), revision(scope, edges)

decide(scope, id, revision, action):
    requireWebuiAdmin()
    underSinglePublishCoordinator(action):  # accept via writeSourcePatch, ignore via independent audited write
        current = suggest(scope)
        reject409Unless(current.revision == revision and current.contains(id))
        if action == keep: persistAuditedCandidate(current.edge)
        if action == ignore: persistAuditedRejection(id)
        if action == accept: appendThroughSourceWritePipeline(current.admissible(id))
    return savedPendingPublicationOrIgnored
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 推荐关联、重复汇总风险。复用「关联」「字段画像」「Schema Manifest」。表名、列名、专业标识均用 `translate="no"` 和 `notranslate`。

## 交互合同

- 路由：/catalog/:conn/:schema/:table
- 基准页：/catalog
- 一件事：治理人员核对关联来源和汇总风险，采纳可信关系或忽略误报。
- 状态：首访：进入既有「关联」页签按需加载；空：无依据说明；加载：不阻塞原有配置；错误：说明失败并可重试；0 条：已处理完说明；成功：显示已保存待发布；部分：部分依据不可用或冲突时明确原因和下一步。
- 主动作：推荐行唯一 primary 主动作「采纳」，次动作「保留为候选」和「忽略」。不能判定基数时禁用采纳。不做新增菜单、页签或全局弹窗，不自动发布。
- 决定信息：目标表、两端列、证据及可信度、方向、推荐基数、重复汇总风险，指明样本局限。
- 术语：已登记。推荐关联、重复汇总风险、字段画像、关联。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定。候选和已配置、草稿与已激活、写入成功与冲突各自互斥。部分信号缺失可与其他建议共存。

## 元素清单

- E1｜/catalog/:conn/:schema/:table｜空｜表编辑器关联区｜无推荐时展示依据说明，保留已配置区和人工入口
- E2｜/catalog/:conn/:schema/:table｜加载｜表编辑器关联区｜独立加载占位，用户可继续查看已配置关系
- E3｜/catalog/:conn/:schema/:table｜错误｜表编辑器关联区｜加载失败可重试，错误中无 SQL、样本和凭据
- E4｜/catalog/:conn/:schema/:table｜成功｜表编辑器关联区｜采纳后推荐消失，已配置区显示保存结果和发布提示，忽略后刷新仍不再推荐
- E5｜/catalog/:conn/:schema/:table｜部分｜表编辑器关联区｜冲突可刷新，信号缺失标明降级，手工维护不受阻
- E6｜/catalog/:conn/:schema/:table｜主动作｜表编辑器关联区｜每行一个采纳按钮与一个次级忽略按钮，未保留项还可点击保留。手工配置打开现有导入面板，写入中禁重复操作
- E7｜/catalog/:conn/:schema/:table｜决定信息｜表编辑器关联区｜两端字段、依据、置信度、基数与重复汇总风险清晰可见，未知基数不可直接采纳
- E8｜/catalog/:conn/:schema/:table｜首访｜表编辑器关联区｜打开关联页按需读取
- E9｜/catalog/:conn/:schema/:table｜0 条｜表编辑器关联区｜候选处理完毕显示无待处理推荐

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 漏配关系需额外消歧 | 已发布关系提高多表连通性，未采纳时行为不变 | 问数面 ↑，报告面 ＝ | SC-06 | — |
| P2 治理方 | 仅有命名猜测或人工维护 | 依据、方向和风险可核查 | 语义面 ↑，授权面 ＝ | SC-01、02、04、08 | — |
| P3 运维方 | 手工复盘配置 | 同一审计与恢复链，未加常驻服务 | 观察面 ＝，交付面 ＝ | SC-05、09 | — |
| P4 管理层 | 多表汇总可能重复 | 治理方可见汇总风险 | 业务面 ↑，口径质量面 ＝ | SC-08 | — |

## 第一性原理检查（主路径可用性优先）

空候选、审计降级和失败均保留人工路径。未采纳不改变纯 MCP 语义；激活后真实多表问数与单表对照都要通过。禁止使用未采纳边放宽歧义门禁。

## 验收（SC）

| ID | 必做断言 |
|---|---|
| SC-01 | 显式外键能给出高置信度和正确方向。无外键时同型主键命名仅作低置信度推荐 |
| SC-02 | 同连接可证的两次成功等值关联归并为一条审计依据。失败、歧义、跨连接和不完整语句无效 |
| SC-03 | 同名、异型、复合键及未暴露列不误推。已配置和已拒绝关系按归一键去重。忽略后重载持久 |
| SC-04 | 真实前台采纳，写到 Schema Manifest，已有声明完整，待发布提示与已激活区别清楚 |
| SC-05 | 写入与忽略均有操作者审计。并发过期返回 409，原文件与其他表不丢失，损坏状态不覆盖 |
| SC-06 | 未采纳和未发布阶段纯 MCP 行为不变，发布激活后连通多表查询命中正确结果，单表仍可查 |
| SC-07 | 无候选返回空列表，超时、部分依据不可用、加载失败不阻塞人工维护，E1–E9 前台与 API 分列计时 |
| SC-08 | 一对一、多对一、一对多、未知均有覆盖。明细导致汇总重复时明确风险，未知不可直接采纳 |
| SC-09 | required 模式匿名拒绝、SQL／样本无泄漏、伪造与过期提交无效。最多 20 条且按可信度稳定排序 |
| SC-10 | 与 REQ-0199 D6 联验，已裁剪列不从任何来源复活，画像过期或缺失不得推定唯一，原候选兼容 |

## 修订记录

- 2026-12-28 委托人批准目标版本自 v0.45.0 推迟至 v0.46.0；合同设计、阶段 S4.2 与 UAT 结论不变。

- 2026-12-27 S4.1 交付复核，补记原有保留候选和手工配置路径。管理端只读字段暴露代次时复用了共享加载器，按实际差异关联[问询性能验证](../qa/uat/suites/mcp-inquiry-performance/suite.md)。

- 2026-12-27 v1.0 独立终审通过，冻结单一持锁点、独立拒绝存储、外键和画像实证门槛。

- 2026-12-27 v0.2-draft，按 0.45 范围和真实写路径修订，补齐基数、风险、可见性与并发职责。
- 2026-11-26 v0.1-draft，提出外键、审计、命名三路关联推荐和人工采纳。
