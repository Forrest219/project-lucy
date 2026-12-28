# 治理统计查询来源解析与快照绑定 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品功能合同／v1.0 |
| 日期 | 2026-12-19（v1.0 S2 终稿确权；v0.4-draft 2026-12-18；v0.3-draft 2026-12-18；v0.2-draft 2026-12-18；初稿 2026-12-12） |
| 稳定 ID / 台账号 | REQ-0230／无 |
| 优先级 | P1（沿用需求池；建议优先核实，是否升 P0 待委托人裁定；不入既有核心分母） |
| 目标版本 | v0.45.0（本次套件设计计划；影响版本仍待运行复核，不自动挂入 v0.42.0） |
| 阶段 | S4.1 |
| 状态 | S4.1｜开发授权已获得（2026-12-24 委托人 xingchen 授权多 agent 开工）；运行代码与单测已交付，自 CR 见 [2026-12-24 实现 CR](../reviews/2026-12-24-req0230-implementation-cr.md)；UAT 进行中／NOT RUN；Docker 验证按委托人指示暂缓；≠ 可上线 |
| 交付安排 | 2026-12-28 [委托人批准](../backlog/README.md#offline-20261228)保留 v0.45.0 已合入修复，专项 UAT 独立跟进，不阻断 20261228-r1 出包。Docker 验证仍暂缓 |
| 授权边界 | 2026-12-24 委托人授权 S3 运行代码开发：严格按 Spec／Plan 推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证。不改 KTX 上游源码，不新增 WebUI 页面／导航。OQ-01 维持 P1；OQ-02 影响版本保持未知 |
| 架构对齐 | MCP §6.3 · 治理面 §2 · AUTH-06 · AR-04 · ADJ-004 · ADJ-005 |
| 需求正文 | [REQ-0230](../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) |
| 配套 | [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [UAT](../qa/uat/suites/ops-governance-query-snapshot/suite.md) · [起草核查记录](../reviews/2026-12-12-req0230-draft-evidence-review.md) · [首轮评审记录](../reviews/2026-12-18-req0230-spec-suite-review.md) · [S2 对抗性评审记录](../reviews/2026-12-18-req0230-s2-adversarial-review.md) · [2026-12-24 实现 CR](../reviews/2026-12-24-req0230-implementation-cr.md) |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；2026-12-18 委托人授权修订至 v0.4-draft；2026-12-19 委托人正式确权推进至 S2（v1.0）并更新套件登记状态；仅文档、不实现、不构建镜像、不执行 UAT；待独立 S3 开发授权 |

## 闭口层级

- 层级：功能合同
- 本条承诺：合法的单一治理投影源数据查询（按 `ADJ-004` 覆盖当前会话 profile 的规范名 `data_query_run` 与兼容别名 `lucy_query`），无论显式给出来源还是使用现有受支持的限定字段引用，都只读取本次绑定的一代治理快照；无法安全绑定时明确失败并给出按当前会话 profile 动态派生的可执行下一步，不静默返回底表统计。
- 本条出口：SC-01–SC-13；独立夹具真值、真实 Docker 中的纯 MCP 直连、局部故障与并发验证，以及本路径性能对照。
- 不在本条出口：整库旅程、完整 Agent 答题路径、跨模块或系统级故障演练、发布证据等级；O1／O2／O9 和全量 `ops-askable` 由发布取证另行登记。
- 上线关系：本条收口不表示可上线。

## 1. 问题与证据边界

| 证据层 | 已知事实 | 能证明的边界 |
|---|---|---|
| 2026-12-09 隔离 lab 历史观察 | 9 个 Agent 的实例，不带 `sourceName` 的 `ops_agents.agent_count` 曾返回 0、18、27、36；带来源返回 9；Agent 曾引用 27／36 个 Agent 与 24／32 个可用 Token（真值 9／8） | 见 [REQ-0223 附录二观察 7](../backlog/entries/REQ-0223-data-qa-regression-gate.md#附录二中文检索与-ops-套件首轮发现2026-12-09同样是观察不是已确权缺陷入池--开发授权) 与需求正文；不是本稿执行的新跑次，也不是客户实例结论 |
| 当前分支只读核查 | `mcp-proxy.ts:8570-8694` 的治理预处理只从 `sourceName`／`source_name`／`source`／`table` 取源，`isOpsEvidenceGovernanceSource(sourceName)` 才触发物化和 `snapshot_id` 注入；仅字段前缀无法进入此分支；且当前治理块位于主路径 `aclCheck`（`9440`）之前，`governanceBindId` 仅用 `${requestId}:${materializationId}` 存在并发碰撞风险 | 来源识别、执行序与绑定键漏口已由代码确认；统计数值仍须真实入口复测 |
| 存储机制 | 各代行带 `snapshot_id`；指针在进程内，TTL 为 60 秒；物化成功后才切指针，旧代行可留在 SQLite 中；且 `gcStaleMaterializations`（`governance-snapshot.ts:624-650`）仅扫描仍在 `pointerByQueryKey` 中的条目，同 `queryKey` 重建覆盖旧指针后的旧代行不会被该 GC 清理；没有过滤的读取可能聚合多代 | 多代叠加机制有代码依据；本条不重做 GC，但验证与合同不以 GC 清除旧代作为正确性前提 |
| 现有自动回归 | `O-nosource:*` 在任何显式源查询之前读取裸查询，再与带来源的产品结果比较；三源历史基线为 FAIL | 可复用事故形状；两个产品读数相等不足以证明正确，必须补独立真值 |

当前治理源名单以 `webui/server/ops-evidence/contract.ts` 的 `OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES` 为准，不把旧流水源或目录中的全部 ops 源一并宣称已证受影响。原事故三源为 `ops_agents`、`ops_question_kpi_agents`、`ops_table_adoption`；其余治理源纳入回归覆盖，不能倒写为已有逐源错数证据。

### 影响版本核查

| 对象 | 当前证据 | 待办 |
|---|---|---|
| 2026-12-09 lab 工作区镜像 | 历史运行观察已记录；当时称 v0.40.0 同源构建，未在本轮重新绑定完整镜像指纹 | 补镜像 ID、Git SHA、dirty、KTX 版本与配置摘要；缺项显式记录 |
| `v0.25.0`／`v0.30.0`／`v0.35.0`／`v0.40.0`／`v0.41.0`／`v0.41.1` | 静态包含引入提交 `b7a29f12`；其中 v0.40.0、v0.41.0、v0.41.1 已直接核对仍为显式来源条件 | 仅为静态暴露候选；逐版运行与镜像绑定未做，不宣称这些版本全部已实证错数 |
| 当前 `lucy-v0.42` | 同一漏口仍在当前代码 | 开工前取改前 Docker 基线 |
| 本机 `debug-main` 及客户实例 | 未与本次证据绑定实际镜像 digest／commit，未本轮运行验证 | 保持未知；若另有核查授权，再只读核验；不把客户环境作为本条 Docker 功能验收前置 |

## 2. 范围与部署实况

本合同覆盖 MCP 网关（Lucy Proxy）上有效连接为 `lucy-ops`、目标为治理投影源的数据查询调用；目标客户端是纯 MCP（含无 WebUI 管理账号、无宿主 attestation 的客户端）。按 `ADJ-004`（`v0.44.0` 起默认 `canonical` profile，同时双轨兼容已获授 `legacy_aliases`）：
- 本条拦截与治理绑定逻辑须同时覆盖规范查询工具 `data_query_run`（`ADJ-005`）与兼容别名 `lucy_query`（由统一工具规范名路由，不硬编码单一旧名）；
- 所有错误回执中的工具名（`next_step`／`recovery`／`feedback.next_tools`）必须按当前会话 MCP profile 同源动态派生（`canonical` 会话使用 `data_query_run` 与 `data_schema_get`；`legacy` 会话兼容 `lucy_query` 与 `lucy_read_source`），错误信封层标识遵守 `ADJ-004`（`originLayer: "mcp_gateway"`）。
- 角色授权和 `gov.*` 口径沿用既有合同。连接参数沿用当前支持的 `connectionId`／`connection_id`／`connection` 归一化，不另造第二套连接解析。

本条不新增 MCP 工具、WebUI 页面或导航，不改业务连接查询语义，不新增跨治理源 join，不改变 60 秒 TTL／新鲜度承诺，不重做快照算法或 GC，不修改 KTX 源码。REQ-0223 观察 9（连接名可见范围）与观察 10（Agent 二手陈述的快照滞后）不由本条顺带裁定。REQ-0235 的 ops-evidence readiness 修复仍由其自身合同负责；若运行前置失败，如实记阻塞，不静默放宽就绪门禁。

## 3. 行为合同

### D1 唯一来源解析

1. **连接别名归一与省略边界**：先全部核对三个连接别名 `connectionId`／`connection_id`／`connection`：
   - 多个别名存在且归一为同一非空连接时允许；
   - 任一别名空白、类型非法，或任意两个连接别名互相冲突（含一个 `lucy-ops`、一个其他连接，或两个不同非 `lucy-ops` 连接）时，均在入口连接归一化阶段按既有 **`invalid_arguments`** 拒绝，禁止 first-alias 进入任一连接；
   - 三个连接别名全部省略时，沿用既有缺连接参数校验／非 `lucy-ops` 路径处理，**禁止**仅凭字段前缀（如 `ops_agents.agent_count`）隐式推断 `connectionId = "lucy-ops"`。
   - 仅当归一化连接严格等于 `lucy-ops` 时进入本条治理来源解析；其余连接保持既有路径（含非 `lucy-ops` 禁用 `gov.*` 边界）。
2. **`gov.*` 预解析与严格作用域解析**：在 `lucy-ops` 路径上，先按现有 `parseAndStripGovFilters` 分类、校验 `gov.*` 控制项（含名单、类型与互斥），未知 `gov.*` 字段按既有错误拒绝、不得静默忽略；只从剥离控制项后的行筛选与查询字段采集来源引用。来源确定后再执行其治理／legacy 适用性检查，保留 legacy 源禁用 `gov.*` 的既有边界。治理绑定必须使用严格 `(connectionId, sourceName)` 解析（如 `resolveCanonicalSourceKey` 或等价严格作用域解析）并保留未解析引用；不得直接复用 `extractTables`／`addTableRefsFromText` 的 permissive 文本扫描，也不得使用 `resolveSourceEntry`／`lookupReverse` 的全局唯一回退。`collectCanonicalSourceKeys` 仅可作为 ACL 侧参考；不得新写任意 SQL 正则来猜来源。
3. **显式来源四别名核对**：`sourceName`／`source_name`／`source`／`table` 必须全部核对：省略允许；多个别名归一为同一规范源允许；空白或类型非法按 `invalid_arguments` 拒绝；多个显式来源别名互相冲突（指向不同源）按 `ops_governance_source_conflict` 拒绝，禁止只取第一个然后忽略其余。
4. **正式引用范围、字符串筛选严格语法与错误优先级**：
   - 正式来源位：`sourceName`／`source_name`／`source`／`table`；`measures` 字符串（`source.measure` 或显式源下的未限定 measure）；`measures[].expr` 仅当可证明为单一来源字段引用；`dimensions[].field`；平铺结构化 `filters` 的 `field`（`value`／`values` 是比较字面量，不扫来源；结构化对象算子继续沿用 `normalizeLucyFilterOp` 全算子集，含 `=`／`!=`／`>`／`>=`／`<`／`<=`／`in`／`contains`／`like`／`starts_with`／`ends_with`／`is_null`／`is_not_null`）；`filters` 字符串（见下方严格单谓词语法）；`segments` 字符串数组仅按现有 segment 名称语法处理（不扫表达式文本）；`order_by`／`orderBy` 对象的 `field`。
   - **字符串筛选严格单谓词语法（禁止直接以 `parseFilterStringField` 作为合取安全门禁）**：现行 `caliber-binding.ts` 的 `parseFilterStringField` 不校验右操作数且要求必含点号，无法阻断 `OR`/`AND`/SQL 片段且会误拒显式源下的未限定字段。本条要求在 Lucy 适配层使用**严格单谓词语法**解析 `filters` 字符串，仅接受三类形式且末尾不得残留任何 token：① 二元比较 `<field> <op> <single_literal>`（`<op>` 限于 `=`、`!=`、`<>`、`>`、`>=`、`<`、`<=`、`like`）；② 列表比较 `<field> (in|not in) (<literal>[, <literal>...])`（**仅允许纯字面量括号列表**，字符串字面量支持标准 SQL 单引号转义 `''`）；③ 一元空值判定 `<field> is null`／`<field> is not null`。**显式拒绝**逻辑连接词（`OR`/`AND`）、布尔分组括号（如 `(a = 1 OR b = 2)`）、子查询括号（`(SELECT ...)`）、注释（`--`/`/*`）或任意 SQL 片段；违者返回既有 `invalid_arguments` 并引导改为平铺结构化筛选对象（`contains`／`starts_with`／`ends_with` 等扩展算子通过结构化对象表达）。其中 `<field>` 为 `source.field` 时参与来源采集；仅当请求已给出合法显式来源且无冲突时，允许未限定 `<field>`（如 `status = 'active'`）按该显式源解析。
   - 非正式载体：`where`／`filter`、`joins`／`join`、`having`、`groupBy`／`group_by`、`sort`／`sorts` 不作为来源位。治理解析必须忽略这些载体，不得据其文本推断来源；若既有 `validateLucyToolArgs`、`FORBIDDEN_QUERY_SHAPE_KEYS` 或 row-policy 形状门禁拒绝，直接返回原错误码，不得改写成 `ops_governance_*`。
   - `measures[].expr` 若不能证明为单一来源字段引用，按 `invalid_arguments` 拒绝。不得扫描字面值、注释、展示标签或任意表达式文本推导来源。解析位置覆盖不表示该字段单独就能构成合法查询；仅排序请求仍遵守现有 query shape／明细 anchor 规则。
5. **唯一源解析、禁止 `inferSingleSourceQueryArgs` 兜底与跨源拒绝**：
   - 省略来源而所有正式引用可唯一解析到一个治理源时，自动补规范 `sourceName`，进入与显式来源完全相同的细粒度授权与快照路径。显式源与字段引用必须一致，冲突时按 `ops_governance_source_conflict` 拒绝。
   - 在 `lucy-ops` 连接上，**禁止**借助主路径 `inferSingleSourceQueryArgs` 对无显式源且无限定字段引用的请求进行单源兜底推断；凡来源无法证明或存在未解析引用，一律按 `ops_governance_source_unresolved` 拒绝，不得落入无绑定治理底表读取。
   - 多治理源、治理与其他源混用或涉及治理源的跨连接引用（union 后任一规范键的 `connectionId != "lucy-ops"`，或规范源数 `!= 1`）必须在上游执行前按 `ops_governance_multi_source_unsupported` 拒绝；不任选第一个、不拆成多次后相加。
   - 引用及显式源已完全解析且全部为既有非治理 ops 源（如 `ops_calls`、`ops_call_tables`）时，转回原查询裁决，保留其 legacy 禁 `gov.*` 及原多源规则，不借本条新增 legacy 单源门禁。
6. 引用解析失败不得当成空集合继续执行。新增错误只作用于本条 `lucy-ops` 路径，不据此提高业务连接全局门槛。

### D2 两段式鉴权前置与快照约束不可省略

1. **两段式物理鉴权前置（AUTH-06，杜绝未授权源探测与零物化）**：
   - **来源解析前（Pre-parse ACL 预检）**：在进入 `lucy-ops` 来源解析与任何 `ops_governance_*` 分类判定之前，必须先核验当前身份是否具备查询工具权限及 `lucy-ops` 连接下至少一个可读源的访问权。无 `lucy-ops` 权限的身份直接返回既有身份无关的 ACL 拒绝，**禁止进入来源解析或返回 `ops_governance_*`**，确保未授权身份查询已知治理源与未知源时返回完全相同的错误响应，无法借治理错误探测源存在性。
   - **来源解析后（Post-resolve 细粒度鉴权）**：对已通过连接预检的身份补齐规范 `sourceName` 并通过 `gov.*` 适用性校验后，**必须在调用 `rebuildGovernanceSnapshotAtomic` 与创建绑定之前**完成完整的 `authorizeAndRewrite`（含目标源级权限、`FORBIDDEN_QUERY_SHAPE_KEYS` 与行策略裁决）。未获授目标源权限或被形状门禁拒绝的请求直接返回原授权/形状错误，**不得触发 SQLite 快照物化、不得创建 `readerBindings` 记录**。规范化补源不是授权；拒绝提示只使用当前身份已验证可读的来源信息，不泄露其他源或内部物化 ID。
2. **等价绑定与顶层合取约束**：授权通过后，沿用预解析的 `gov.*` 控制项，以相同窗口、trust、focus、row filters 与版本键调用 `rebuildGovernanceSnapshotAtomic`，把本次返回的 materialization ID 作为唯一读绑定。省略／显式来源必须生成等价 query key。
3. **最终出站合取断言**：注入的 `${sourceName}.snapshot_id = boundId` 必须是查询的顶层合取约束，覆盖查询实际执行的全部分支；原业务筛选保留。不得因 `OR` 嵌套、已有 filters 或后续适配改写而变成可选条件。实现必须在**所有规范化与行策略改写（`canonicalizeLucyQueryArgs`、`normalizeLucyFiltersForUpstream`、`applyLucyQueryForcedFilters`）完成之后、转发上游 KTX 之前的最终出站参数上**断言该合取约束仍完整存在（且保持既有 `recheckQueryFieldExposureAfterAdaptation`）；断言失败按 D3 失败关闭，不得执行。
4. **内部 `snapshot_id` 拒绝与读源元数据冻结**：`semantic-layer/lucy-ops/ops_agents.yaml` 等治理源定义中 `snapshot_id` 仅作为内部 `grain` 主键。目录读源工具（`data_schema_get`／`lucy_read_source`）返回治理源结构时，**不得**将 `snapshot_id` 暴露为可查询维度或度量；若响应包含 `grain` 元数据，必须剥离 `snapshot_id` 或显式标注 `internal: true`／`filterable: false`，避免引导客户端引用。客户端在 `measures`、`dimensions`、`filters`（含结构化与字符串）、`segments`、`order_by`／`orderBy` 任一位引用 `snapshot_id`（限定或未限定，即使值恰好等于当前代）均按 `ops_governance_snapshot_filter_forbidden` 拒绝，返回删除该字段后重试的指引，不提供“指定历史代”能力。错误响应和结果不得回显客户端提供的 `snapshot_id` 或内部 materialization ID，不得静默返回 0 掩盖冲突。

### D3 失败、恢复与生命周期

- **失败关闭**：物化、绑定、注入、最终合取断言、执行前校验任一步失败，均不得回退为无快照查询、旧代汇总或伪造成功 0。快照链失败沿用 `OPS_EVIDENCE_GOVERNANCE_UNREADY`；既有 ACL 拒绝、参数形状错误和 row-policy 拒绝保留原错误码，不得映射为快照不可用。内部异常脱敏并写既有审计。
- **Per-Request 唯一绑定键与上游读完即释放语义**：`governanceBindId` 必须使用 per-request 唯一标识（如 `${traceId}:${randomUUID()}`），**禁止**仅使用 `${requestId}:${materializationId}`（防止并发会话复用相同 JSON-RPC `requestId` 时互相覆盖并提前释放仍在途请求的绑定）。`readerBindings` 保护的是**上游 SQLite 读取期间**所绑定代不被 GC 删行：上游 `executeUpstreamQuery` 返回即表示 SQLite 读取已完成，由 `try/finally` 确定性释放绑定（无需等待下游 HTTP 响应 flush）；同时注册 `res.on("close")` 在上游查询尚未完成前客户端提前断连时取消上游句柄并幂等释放，确保成功、注入失败、断言失败、取消、错误和断连任一路径均精确释放且注册不晚于 bind。
- **真实空结果**：成功且真实空集合可返回 0，但须来自成功绑定的快照，由独立空夹具证明，不得把所有 0 机械改成报错。
- **缓存与并发不变量**：缓存复用遵守既有 query key 和 TTL；新代发布不改变在途查询已绑定的行集。覆盖同进程并发（含相同 JSON-RPC `requestId` 并发与不同窗口／focus 并发），保证不误删活跃代、不串读。
- **禁止伪修复**：以清空底表、强制单代、缩 TTL、重启或 instructions 要求 Agent 永远手写 `sourceName` 作为唯一修复均不满足合同。

### D4 错误信封、反馈分类与纯 MCP 下一步

使用现有 MCP 工具错误信封（`isError=true`，层标识按 `ADJ-004` 为 `originLayer: "mcp_gateway"`），不更改 HTTP／JSON-RPC 传输约定。四个新原因码必须加入 `LUCY_FIXED_CODE_PREFIXES`（`audit-privacy.ts`）与审计原因允许列表；`publicFailureCode` 保留前缀；`inquiry-feedback.ts` 按下表冻结 `category` 与 `origin` 映射。恢复提示中的工具名必须按当前会话 MCP profile 同源动态派生，**冻结规范名与兼容别名映射**（依据 `MCP 能力体系总纲` §4.4、`ADJ-004`、`ADJ-005`）：
- 查询工具：`canonical` → `data_query_run`；`legacy` → `lucy_query`
- 读源工具：`canonical` → `data_schema_get`；`legacy` → `lucy_read_source`

| 原因码 | `feedback.category` / `origin` | 触发 | 可执行下一步（按会话 profile 派生工具名） |
|---|---|---|---|
| `ops_governance_source_unresolved` | `input` / `local` | 已通过 `lucy-ops` 连接预检，来源或字段无法证明（且不走 `inferSingleSourceQueryArgs` 兜底） | 用 `data_schema_get`（`legacy` 会话为 `lucy_read_source`）核对本身份可见的目标源，使用明确 `sourceName` 与其真实字段重试；解析器内部异常另按内部错误记录，不伪装成用户拼错 |
| `ops_governance_source_conflict` | `input` / `local` | 已通过 `lucy-ops` 连接预检，显式来源四别名互相冲突，或显式来源与字段引用冲突 | 保留一个目标源并统一字段前缀；给出以本身份已验证可读来源组成的最小请求示例 |
| `ops_governance_multi_source_unsupported` | `input` / `local` | 已通过 `lucy-ops` 连接预检，多治理源、治理与非治理混用或涉及治理源的跨连接引用 | 分别按单一来源查询并保留各自口径；不提供自动合计 |
| `ops_governance_snapshot_filter_forbidden` | `input` / `local` | 客户端在 `measures`／`dimensions`／`filters`／`segments`／`order_by` 任一位引用内部 `snapshot_id` | 删除该字段引用、保留业务字段后重试，由服务端绑定当前快照 |
| `invalid_arguments`（既有） | `input` / `local` | 连接别名冲突／空白／非法、字符串筛选违反严格单谓词语法（含 `OR`/`AND`/布尔分组括号/SQL 片段）、`measures[].expr` 不可证明为单源字段或非正式载体形状错误 | 修正冲突连接别名，改为平铺结构化筛选对象，或使用明确 `sourceName` 与单一来源字段引用后重试 |
| `OPS_EVIDENCE_GOVERNANCE_UNREADY`（既有） | `governance` / `local` | 快照准备／绑定／注入／最终合取断言失败 | 说明暂时无法取得治理快照；恢复前置后重试同一请求，不需更换身份或创建 WebUI 账号；不得建议无绑定绕过 |

最小成功请求（字段须由夹具及真实元数据确认；工具名按会话 profile 为 `data_query_run` 或 `lucy_query`）：

```json
{"connectionId":"lucy-ops","measures":["ops_agents.agent_count"]}
```

等价显式请求：

```json
{"connectionId":"lucy-ops","sourceName":"ops_agents","measures":["ops_agents.agent_count"]}
```

## 核心流程（伪代码）

> 以下为语义级伪代码，表述强制执行顺序与状态不变量；实际实现按现行函数签名传参（如 `rebuildGovernanceSnapshotAtomic(database, input)`、`recheckQueryFieldExposureAfterAdaptation(args, options)`）。

```text
on data_query_run | lucy_query (normalizedArgs, identity, sessionProfile, traceId):
  connResult = canonicalizeAllConnectionAliases(normalizedArgs)
  if connResult.conflictOrInvalid:
    return toolError(invalid_arguments, category="input", profileAwareFixHint(sessionProfile))
  if connResult.omitted or connResult.connection != "lucy-ops":
    return existingQueryPath(normalizedArgs, identity) # 省略连接走既有缺连接校验；非 lucy-ops 保留禁 gov 规则

  if existingGlobalShapeGateRejects(normalizedArgs):
    return existingShapeError(normalizedArgs) # 非正式载体/全局参数形状错误优先

  # 第一段物理鉴权（Pre-parse ACL 预检）：无 lucy-ops 连接/工具权限者直接按既有 ACL 拒绝，
  # 禁止进入来源解析或返回 ops_governance_* 探测未授源存在性
  preAcl = precheckOpsConnectionAccess(identity, toolName, "lucy-ops")
  if not preAcl.allowed:
    return existingAclDeny(preAcl)

  gov = parseAndStripGovFilters(normalizedArgs.filters, "lucy-ops", sourceNotYetResolved)
  if gov.error:
    return existingGovFilterError(gov)
  sourceArgs = withFilters(normalizedArgs, gov.rowFilters)

  explicit = inspectAllFourSourceAliases(sourceArgs, committedSourceMap)
  if explicit.invalid:
    return toolError(invalid_arguments, category="input", profileAwareFixHint(sessionProfile))
  if explicit.conflict:
    return toolError(ops_governance_source_conflict, category="input", roleScopedRetryExample(sessionProfile))

  # 结构化对象过滤保留 normalizeLucyFilterOp 全算子集；字符串过滤走严格单谓词语法
  filterCheck = parseStrictSinglePredicateStringFilters(sourceArgs.filters, explicit.sourceOrNull)
  if filterCheck.invalidOrCompoundLogic: # 拒 OR/AND/布尔分组括号/子查询/注释；允许 in (...) 纯字面量列表与 is [not] null
    return toolError(invalid_arguments, category="input", structuredFilterRetryExample(sessionProfile))

  refs = collectStrictSourceRefs(sourceArgs, filterCheck, committedSourceMap)
  # 仅来自正式语法位；严格 (connectionId="lucy-ops", sourceName) 解析，无全局回退，不扫字面值
  if explicitAndRefsFullyResolved(explicit, refs)
     and allSourcesAreLegacyOps(explicit, refs):
    return existingQueryPath(normalizedArgs, identity) # 保留 legacy 禁 gov 及原多源裁决
  if explicitVsRefsConflict(explicit, refs):
    return toolError(ops_governance_source_conflict, category="input", roleScopedRetryExample(sessionProfile))
  if refs.unresolved or not sourceCanBeProven(explicit, refs):
    return toolError(ops_governance_source_unresolved, category="input", roleScopedReadAndRetry(sessionProfile))
  if union(explicit, refs).some(key.connectionId != "lucy-ops"):
    return toolError(ops_governance_multi_source_unsupported, category="input", splitBySourceHint(sessionProfile))
  if union(explicit, refs).canonicalSourceCount != 1:
    return toolError(ops_governance_multi_source_unsupported, category="input", splitBySourceHint(sessionProfile))

  source = uniqueCanonicalSource(explicit, refs)
  if source not in governanceRegistry:
    return existingQueryPath(normalizedArgs, identity)

  validateGovApplicability(gov, "lucy-ops", source)
  args = withCanonicalSourceName(sourceArgs, source) # 禁用 inferSingleSourceQueryArgs 兜底

  # 第二段物理鉴权（Post-resolve 细粒度 ACL 与行策略/形状裁决）：必须在物化/绑定之前执行
  aclDecision = authorizeAndRewrite(identity, toolName, args)
  if not aclDecision.allowed:
    return existingAclOrShapeDeny(aclDecision)

  if clientSuppliedSnapshotIdAnywhere(args):
    return toolError(ops_governance_snapshot_filter_forbidden, category="input", removeSnapshotIdAndRetry(sessionProfile))

  bindId = `${traceId}:${randomUUID()}`
  boundRegistered = false
  try:
    bound = rebuildGovernanceSnapshotAtomic(database, rebuildInputFrom(gov, currentVersions))
    bindGovernanceMaterialization(bindId, bound.materializationId)
    boundRegistered = true
    registerCancelAndIdempotentReleaseOnPrematureClose(res, upstreamHandle, bindId)

    outbound = injectSnapshotIdFilter(args, bound.materializationId, source)
    outbound = applyLucyQueryForcedFilters(outbound, aclDecision.forcedFilters)
    outbound = canonicalizeAndNormalizeFiltersForUpstream(outbound)
    assertTopLevelSnapshotConjunct(outbound, source, bound.materializationId)
    recheckQueryFieldExposureAfterAdaptation(outbound, exposureOptionsFrom(aclDecision))
    return await executeUpstreamQuery(outbound, identity) # 返回即 SQLite 读取完毕
  catch snapshotOrAssertionError:
    return toolError(OPS_EVIDENCE_GOVERNANCE_UNREADY, category="governance", retryAfterRecoveryHint(sessionProfile))
  finally:
    if boundRegistered:
      releaseGovernanceMaterializationBind(bindId)
```

## 4. 验收标准

| 编号 | 可打假的判据 | 验证面 |
|---|---|---|
| SC-01 | 原事故三源分别以无快照冷夹具首次发省略来源请求，结果等于预先冻结的独立真值；不得先显式查询暖机。另验真实空集合的合法 0 | Docker 纯 MCP＋独立配置／审计种子 oracle |
| SC-02 | 至少三代旧行并存、不同代真值变化时，裸／显式请求各自只读所绑定代；同卷进程重启后仍正确；不以两个产品读数相等代替真值 | Docker＋持久行只读证据 |
| SC-03 | 四 source 别名、三个 connection 别名、已有 gov 窗口／trust／focus／行筛选及同 key 缓存语义，裸／显式逐值等价；显式源下未限定单谓词字符串筛选保留成交；同 key 在 TTL 内复用同一 materialization、跨窗口／focus 不误复用、TTL 后新代可读；全治理注册名单各有一个合法单源查询对照 | 解析单测＋Docker MCP |
| SC-04 | 正式引用形状可达（含结构化对象 `contains`/`is_null` 等全算子与字符串 `in ('a','b')` 纯字面量列表、`is [not] null` 正控）；字面值点号不被误判；连接别名冲突与省略连接走 `invalid_arguments`；来源别名冲突、字段冲突、多源、跨连接、未解析（含禁用 `inferSingleSourceQueryArgs` 兜底）均无上游执行；字符串 `OR`/`AND`/布尔分组括号/子查询/注释按 `invalid_arguments` 拒绝；非正式载体保持既有形状错误优先；每种可修复拒绝按当前会话 profile 动态派生工具名（`canonical` 为 `data_query_run`／`data_schema_get`，`legacy` 为 `lucy_query`／`lucy_read_source`）并在纯 MCP 重试成交，且 `feedback.category`/`origin` 与 D4 冻结表一致 | 单测负控＋真实 MCP 重试 |
| SC-05 | 目录读源工具（`data_schema_get`／`lucy_read_source`）不将 `snapshot_id` 暴露为可筛选维度／度量（`grain` 中须剥离或标注不可筛选）；客户端在 measures／dimensions／filters（含字符串）／segments／order_by 任一位引用内部 `snapshot_id` 均按 `ops_governance_snapshot_filter_forbidden` 拒绝，含当前 ID 与未限定字段；删除后同身份成功；结构化 OR／嵌套筛选按既有形状错误拒绝；最终出站参数在归一化与行策略改写后仍必有服务端快照合取约束，数据／错误不回显其他代或内部 ID | 单测适配负控＋Docker MCP |
| SC-06 | 真实进程局部故障使物化／绑定／注入／最终合取断言失败时为 `OPS_EVIDENCE_GOVERNANCE_UNREADY`（`category="governance"`），无成功 0 或底表回退；失败出口释放绑定；故障恢复后同一请求成功；既有错误不泄露 SQL／路径／凭据 | 局部故障注入＋MCP |
| SC-07 | 授权 ops 角色正常成交；无 `lucy-ops` 权限身份在来源解析前即被 Pre-parse ACL 拦截，查询已知治理源与未知源返回完全相同的 ACL 错误（不含源名与 `ops_governance_*` 分类）；未获授目标源权限者在物化前被拦截（验证 SQLite 无新物化行、无 `readerBindings` 副作用）；另一连接同名源不被误作 `lucy-ops` 治理源且无物化副作用；既有非治理 ops 源与业务连接合法查询的结果及授权判定与改前一致 | Docker 双身份与业务源对照 |
| SC-08 | 同实例两个不同窗口／focus 的并发请求及**复用相同 JSON-RPC `requestId` 的并发同代请求**均不串代、不提前释放仍在途绑定；在途绑定代在新代建立／GC 时不被误删；上游查询完成或上游未完成前客户端提前断连／取消后均确定性释放绑定，成功、注入／断言失败、取消、错误出口均释放 | 生命周期单测＋Docker 并发局部验证 |
| SC-09 | 同镜像配置指纹方法下取得改前／改后纯 MCP 的冷／暖／拒绝与合法恢复时延、错误率及全尝试分母；**可打假数值红线**：合法探针意外错误率必须为 **0%**，暖路径（复用缓存代）相对同条件显式对照的 P50／均值增量不得超过 **`max(+20%, +50ms)`**（若存在更严专项预算则按更严预算执行；超限须定位修复并复测）；冷启动首次物化单列成本并与显式首呼同条件对照；无实测不得记已验证 | 真实 MCP 计时＋本套件跑次 |

## 受影响画像

事实源：[user-personas.md](../governance/user-personas.md)。以下是实现合同后的预期判定，本轮文档不等于收益已实测。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面中 ops 身份的合法字段前缀写法可能静默错数；报告面未触碰 | 同一写法自动绑定，显式源未限定单谓词筛选不误拒；冲突请求有按当前 profile 动态派生的同入口重试；报告路径行为未变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01–07；未改 Live Report 路径 | — |
| P2 治理方 | 语义口径面需靠请求写法规避错数；权限授权配置路径独立 | 合法源引用有一致统计；不新增授权入口，未授权请求在物化前拦截 | P2·语义口径面 ↑／P2·权限授权面 ＝ | SC-03、04、07；不改变 access.yaml 配置模型 | — |
| P3 运维方 | 运行观察面会把多代合计视为配置现状；交付运维面未触碰 | 统计只来自绑定代，失败可定位重试，并发同 `requestId` 不误删绑定；交付操作不增加步骤 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-01、02、06、08；不改部署／升级入口 | — |
| P4 管理层 | 口径质量面可消费错误治理统计；业务结果面不在本条 | 统计正确性可追溯到夹具与绑定证据；不新增业务结果主张 | P4·口径质量面 ↑／P4·业务结果面 ＝ | SC-01、02；不改业务报告口径 | — |

冲突／无法解析请求从“可能给假数字”变为明确失败属于新增约束；本稿不给合法单源查询增加手写来源前置。SC-04／05／06 同时验约束触发与无宿主纯 MCP 恢复成交，若合法请求被误拦或下一步不可达，则须重判对应子面为 `↓` 并退回，不能用准确性收益盖过主路径退化。

## 5. 验证、夹具与发布跟进

- 最低充分档：**lean**，小批量专属夹具；复用已有 named volume 的可用底座，冷启动使用独立空快照数据副本，不清空共享卷。具体真值、窗口、代际步骤见 [fixtures.md](../qa/uat/suites/ops-governance-query-snapshot/fixtures.md)。不要求 scale／万表。
- Day-0 先做约 5–10 分钟事故形状、冷启动、三代、合法显式与纯 MCP 拒绝恢复，再补全名单、并发与性能。长周期压力属第二梯队。
- 本条无 WebUI 变更／浏览器选择器，不以浏览器为前置；若实施扩大到 WebUI，先修订范围并补前台浏览器＋分列计时。
- 本条仅修正治理单源绑定，沿用快照算法、缓存 key／TTL 与既有授权裁决；新增的 per-query bind／release 只复用既有 `readerBindings`，无跨请求放大。按 [MIP 分级验收](../governance/DEVELOPMENT.md#mip-分级验收)登记 `mip local`，保留同条件对照、适用预算与完整分母；SC-08 以局部 MCP 并发对照验证绑定不串代／不误删，OGQS-09 记录冷暖和拒绝恢复。若实现扩至共享缓存、调度或授权算法，升级专项。完整 Agent 性能、`O1`／`O2`／`O9` 各三次及全量 `ops-askable` 归版本发布。

## 交互合同豁免

- 原因：本条为纯 MCP 查询来源识别与服务端快照绑定修复，不改变用户可见 WebUI 表面。
- 不改变：页面、路由、导航、页头动作、表单、空态、加载态、WebUI 错误态和确认面；MCP 错误与重试合同见 D4、SC-04–06。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- “治理快照”“治理投影源”沿用既有 ops 合同；`snapshot_id`／materialization ID 是内部技术字段，不作为新增 UI 概念。
- D4 的四个 `ops_governance_*` 为本稿拟新增机器原因码；用户主文案使用“无法确定治理统计来源”“治理统计来源冲突”“请按单一来源分别查询”“请移除内部快照筛选后重试”。禁止把来源问题写成“Schema 不可判定”或把准备失败写成“暂无数据”。
- 无新增 DOM；未来若展示技术名词，按术语标准添加翻译防御。

## 6. 裁决闭环与发布级待办

| 编号 | 问题 | 裁决／状态 |
|---|---|---|
| OQ-01 | 优先级与历史版本回补 | **发布级治理待办（不阻塞 S2 合同定稿）**：本次设计计划已标记 `v0.45.0`；是否升 P0 及历史受影响版本的回补策略由委托人在排期阶段另行裁定 |
| OQ-02 | 实际受影响版本矩阵 | **开工前取证项（不阻塞 S2 合同定稿）**：已完成静态候选列表；开工前以可追溯镜像在 Docker 取改前基线对照，未知客户版本不推断 |
| OQ-03 | 来源解析复用器、字符串过滤与适配层落点 | **已冻结（v0.3-draft）**：禁止以 `parseFilterStringField` 作为合取安全校验器；在 Lucy 适配层实现严格单谓词解析与 `(connectionId, sourceName)` 严格来源解析；禁用 `lucy-ops` 上的 `inferSingleSourceQueryArgs` 兜底；鉴权物理前置且最终合取断言置于出站改写之后；不改 KTX 源码 |
| OQ-04 | 错误合同、工具名派生与客户端 `snapshot_id` 筛选 | **已冻结（v0.3-draft）**：连接别名冲突统一走 `invalid_arguments`；四个 `ops_governance_*` 原因码冻结 `category="input"`/`origin="local"`；客户端任意位置引用 `snapshot_id` 明确拒绝且不回显内部 ID；恢复提示按 `ADJ-004` 动态派生会话 profile 工具名 |

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-24 | 2026-12-19 终稿确权至 S2 后，2026-12-24 获 S3 开发授权并完成运行代码、单测与自 CR，阶段推进至 S4.1；UAT 保持 NOT RUN；Docker 验证按委托人指示暂缓 |
| v1.0 | 2026-12-19 | 委托人正式确权推进至 S2（终稿已确权），设计冻结；当时尚未进入后续开发阶段，UAT 保持 NOT RUN |
| v0.4-draft | 2026-12-18 | 按 2026-12-18 S2 复核与校正意见闭环修订：补齐来源解析前 Pre-parse ACL 预检阻断未授权源探测；明确结构化对象全算子集与字符串单谓词语法（含 `in (...)` 纯字面量括号列表与 `is [not] null`，拒布尔分组/子查询括号）；冻结规范读源工具名 `data_schema_get` 并补充 `ADJ-005` 架构对齐；精确表述上游 SQLite 读完／取消确认即释放绑定的生命周期；冻结读源元数据对 `snapshot_id` 的隐藏／不可筛契约；补齐 `SC-09` 暖路径 `max(+20%, +50ms)` 与 0% 意外错误率数值红线；标注语义级伪代码与真实函数签名对应；未改运行代码 |
| v0.3-draft | 2026-12-18 | 按 2026-12-18 S2 对抗性评审闭环修订：架构对齐更正为 `ADJ-004`（移除无关 `ADJ-001/002` 并补齐 `data_query_run`/`lucy_query` 双轨与动态工具名派生）；以严格单谓词解析替代 `parseFilterStringField` 合取假设并保留显式源未限定筛选；明确物理鉴权先于物化与 `traceId+randomUUID` 唯一绑定键；统一连接别名冲突为 `invalid_arguments`；冻结 D4 `feedback.category`/`origin` 与省略连接边界；禁用 `lucy-ops` `inferSingleSourceQueryArgs` 兜底并钉死最终合取断言落点；冻结 `OQ-03`/`OQ-04` 并补充 `OGQS-09` 红线与 `snapshot_id` 元数据边界；未改运行代码 |
| v0.2-draft | 2026-12-18 | 按首轮评审修订：来源提取收窄到严格字段位与严格 `(connectionId, sourceName)`；补连接别名冲突、非正式载体／错误优先级、内部 `snapshot_id` 全字段位拒绝、绑定释放、审计原因码登记、MIP local 理由与 SC-10–13 测试台映射；未改运行代码 |
| v0.1-draft | 2026-12-12 | 依据起草授权建立独立功能合同、Plan、UAT 设计与三台指针；区分历史实测、代码事实、静态版本候选及待跑验证；未改运行代码 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 随主合同进入 S2（终稿已确权、v1.0）、计划 `v0.45.0`；以下 SC-10–SC-13 将上述主合同（SC-01–SC-09）映射到四类核心用户（CIO／系统运维／数据部门 Ops／Explorer）的改前／改后独立真值与纯 MCP 恢复证据槽，不另扩业务连接、GC 重构或客户现场范围。

| 核心用户 | Before（当前不足） | After（合同预期行为） | 证据槽 |
|---|---|---|---|
| CIO | 静默错数导致治理数量不可信 | 独立配置／审计种子真值与支持边界可追溯 | SC-10 |
| 系统运维 | 冷启动／恢复靠清表或重启碰运气 | 失败关闭、绑定释放与原请求恢复可证 | SC-12 |
| 数据部门 Ops | 省略／显式写法统计口径分裂 | 合法写法与显式源逐值等价且对准独立 oracle | SC-10、SC-13 |
| Explorer | 冲突或内部字段无同入口恢复指引 | 纯 MCP 按当前 profile 回执重试成交，不泄露未授源 | SC-11、SC-13 |

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-10 | 改前与改后同请求、同身份、同夹具指纹，独立 oracle 包括冷空、非空及三代不同数；保留所有尝试，省略来源首呼不先暖机。 | 独立 oracle＋事故形状 |
| SC-11 | 每种来源冲突／未解析／禁止 `snapshot_id` 筛选按当前 profile 回执修正后原身份成交；临时快照失败恢复后原请求成交，未授来源不被提示泄露。 | 纯 MCP 下一步正反对照 |
| SC-12 | 受控失败和真实空结果的 MCP `isError`、原因码与审计分类不同；禁止通过清表、强制单代或重启才能达到真值。 | 故障与零值双臂 |
| SC-13 | 授权治理身份统计正确，未授权治理与业务源对照结论保持；记录冷暖耗时、错误率及人工介入，不用减少工具数替代正确性。 | 兼容／性能方法设计 |

SC-10–SC-13 的测试台承接见 [UAT suite「v0.45 增量映射」](../qa/uat/suites/ops-governance-query-snapshot/suite.md#v045-增量映射)；最低充分档为 **lean**，本轮仅文档修订，未启动 Compose、未造数、未执行测试台用例。
