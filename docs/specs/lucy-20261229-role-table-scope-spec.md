# 授权角色的三种表范围与全局只读自动授权 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.1 草案，2026-12-29 |
| 稳定 ID | REQ-0361 |
| 台账号 | 无 |
| 目标版本 | — |
| 阶段 | S1 |
| 状态 | S1｜方案起草与审阅。优先级待评估，未排期，未终稿确权，未获开发授权。 |
| 授权边界 | 2026-12-29 委托人要求推进至 S1 并出具合同与实施计划。仅限文档与验收设计。 |
| 基于材料 | [需求正文及问题依据](../backlog/entries/REQ-0361-role-table-scope.md#来源与背景) · [现场对照](../design/design-2026-12-29-role-table-scope.md#evidence) · [角色分授](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) §3.2 |
| 配对 Plan | [开发计划](../plans/lucy-20261229-role-table-scope-plan.md) · [验收套件](../qa/uat/suites/role-table-scope/suite.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §3 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3–9 · [治理面合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2、§4、§5 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · AUTH-10 · AUTH-11 · AUTH-12 · 治理面 §2 · 治理面 §4 · 治理面 §5 |
| 设计章节 | [输入](../../webui/docs/design-system/14-components-filter-input.md) · [覆盖层](../../webui/docs/design-system/15-components-overlay.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：所有者可一次授予跨当前和未来业务连接的只读表范围，新增就绪表自动可查、撤出的表及时失效，其他身份仍按原规则取得数据。
- 本条出口：SC-01 至 SC-14 全部取得可复查证据，覆盖真实浏览器、服务端、纯 MCP、升级双向差集、撤权与受影响场景的问询性能复验。
- 不在本条出口：现场人员发权、修复缺失语义、重置内置角色、上线部署、全产品发布取证。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：所有者给 CEO 和 CFO 各自的外部 Agent 一次发权。两人用原客户端和独立有效 Token 持续问数，不登录治理后台。

取舍：在现有角色详情页选择整个角色的表范围。保留业务库只读、治理与问数分离、已有客户端和原有授权。暂不支持例外清单、按 Schema 跟随或同一角色混用模式。[按连接混用的提案](lucy-20261201-role-per-connection-scope-mix-spec.md)继续暂缓。无新站点身份、MCP 工具、导航或自动启表能力。

可验证结果：新增业务连接 B、在旧连接 A 启表，两个高管持原 Token 各能查 A、B 的新来源。其他身份只按自己原有规则变化，越权请求不取数。撤权后同一会话不能继续取已撤数据。

## 1. 用户选择与边界

现场固定清单角色已有 9 个绑定，覆盖 243 张业务表和 12 张平台用量表。对照预览显示另有 17 张已就绪业务表，另 1 张已启用但缺来源。改写该角色会同时扩大和缩小范围。现场样本仅作问题依据，不作为新功能验收结果。

| 单选项 | 授予意图 | A 新启用一张未选表 | 新接入 B 并启表 |
|---|---|---|---|
| 指定数据表（新建默认） | 保留明确表与行策略 | 不加入 | 不加入 |
| 跟随指定连接的启用表 | 明确连接 ID 集合，含 A | 自动加入 | 未指定 B，不加入 |
| 跟随全部业务连接的启用表 | 随实例业务连接集合变化 | 自动加入 | 自动加入 |

表格假设来源均就绪，比较单一角色。第二种即使选中当时全部连接，未来仍只跟随原集合。全局模式包含按业务连接接入的测试、评估和敏感业务库，不能用名称推断环境。确需排除任何业务库时选第二种。第三种按服务端连接注册信息识别业务类型，排除内部连接、平台用量及其兼容 ID，未能分类时不纳入并报告原因。禁止用新排除规则改写存量显式用量授权。

### 1.1 三个时点

1. **意图已保存**。持久化角色及授权版本。空目录也可由所有者确认未来范围，此时贡献零条数据能力，其他角色不受影响。
2. **目录已提交**。注册空连接即进入全局跟随集合，仍无可查询表。一个来源须同时满足连接有效、表已启用、规范映射唯一、发布成功且执行端可用。先启用后发布、先发布后启用均以最后一个条件满足为准。草稿、探测成功和管理页展示均不发权。
3. **运行时已生效**。运行时确认同一版本后，下一个请求即可从目录发现、读取定义并按已授权工具查询。无需改角色、逐 Agent 同步、重登、重签或重启。未就绪对象显示原因和恢复入口，修复发布后自动补入。展示刷新另计。

## 2. 配置、发权及接口

### 2.1 唯一写入表达

前两种沿用既有模型。第三种使用版本 2 内的新枚举，以下为拟议写入样例，现网不支持。服务器保留跟随意图，不将当前表名或连接 ID 展开后落盘。

```yaml
executive_readonly:
  permission_model_version: 2
  description: 高管全局只读
  allow:
    source_scope: all_business_catalog
    tools: [data_session_begin, data_session_continue, data_catalog_list, data_schema_get, data_query_run, data_query_explain]
```

- 新枚举限独立自定义 ID，禁止内置及其别名，禁止并传 `connections`、`tableSelectors`、旧表字段、角色行策略、`allow.ops` 或控制面委托。工具按注册表归一，首期仅允许上例六项及其等价只读别名，须支持开题、目录、定义和查询主路径。拒绝空集、工具通配、未知能力及混写，不自动补入未来工具。
- 旧 `catalog_bound` 仍要求明确连接，原内置目录通配保留原解析。自定义 ID 配裸通配继续拒绝。旧固定配置、缺版本的旧格式与前缀选择器只走原兼容分支。未知新值拒绝写入，禁止降格为缺省范围。
- 所有者使用新角色与专用 Agent。已绑定的旧角色或有行策略、控制面能力的角色切入全局时只允许另存新角色，须重新显式绑定。复制为新角色默认空的指定表草稿，不沿用全局选择。全局角色改窄或删除时先列出影响，遵守既有解绑和删除约束。
- 表范围只产生完整的工具、规范来源、行授予元组。默认全行。工具与来源先匹配同一分支，行域按同源授予取并、再与个人行限制相交。窄角色不能抵消全行授予。个人限制解析失败仅拒绝受影响来源，禁止回退全行。字段暴露、对象 ACL、知识权限、审计、预算和永久拒绝保持原判定。

### 2.2 谁可以操作

沿用[授权治理合同](lucy-20261203-ops-config-assistant-access-governance-spec.md)的所有者门禁。以原值和目标值分别判定，命中任一即执行更严格门禁。新枚举是结构性高危授权，零表、连接清单暂不可用、多个角色组合均不得绕过。原有等价宽范围判定保留。

| 操作 | 约束 |
|---|---|
| 新建、复制保留全局、修改、删除、导入恢复、绑定解绑、停用、相关 Token 生命周期 | 仅所有者经既有管理入口按对象权限执行。恢复工具须有对应所有者批准和兼容校验。预览不代替提交时鉴权。Ops 与受委托 MCP 不能代发，原普通范围操作沿用旧合同 |
| 绑定高管 Agent | 展示所有授权合成后的工具、行域、平台用量与委托。新模式与控制面、平台用量并存的绑定或后续反向增授均拒绝，提示另建专用 Agent。不自动拆除已有授权。其他既有合法组合仍可工作 |
| 接入连接、启用表、发布来源 | 保留原操作者与作用域校验。提供将自动进入的范围和有权查看的影响摘要。已获批的跟随规则自动计算，不增加第二轮逐角色批准。目录操作者不能改跟随意图或工具 |
| 查询 | 站点档不发权。仅持有效凭据的 Agent 通过原工具访问授权数据。没有新增连接、语义发布、概念绑定、发权或任意 SQL 能力 |

若其他问数角色提供额外只读工具，必须按每个分支独立判断，不得把它们扩到全局来源。对今后任何角色变更、委托或凭据操作，同样校验受影响绑定。合法收窄、撤权和恢复入口不得因当前目录无表而被阻断。

### 2.3 接口和并发

复用 [角色 API](../../webui/server/admin/roles.ts)、[Agent API](../../webui/server/admin/agents.ts) 与 [Token API](../../webui/server/admin/tokens.ts)，不增加导航或 MCP 协议原语。以下返回字段为本草案的增量，原字段及旧响应语义保留。

| 入口 | 输入与输出 | 失败和恢复 |
|---|---|---|
| 角色详情、`POST /api/admin/roles/_preview`、绑定预览 | 在授权范围内增加 `scopeSummary`，含模式、是否跟随未来连接、已覆盖连接和来源计数、未就绪计数、当前与待生效版本、运行状态。差集按新增、移除、行限制变化、受影响 Agent 分页并绑定同一快照 | 区分未选择、真实零表、读取失败、部分就绪。失败不返回伪零值。无权读取对象明细时不泄露其名称或计数 |
| 创建、复制、更新和绑定的试算与提交 | 沿用 `dryRun`、`baseObjectVersion`、`previewToken`、`operationId`。全局写入要求明确确认未来扩权。服务端把操作者、动作、目标、规范载荷、相关目录与绑定版本、确认内容绑定到证明 | 结构冲突 400，非所有者 403，预览过期或载荷漂移 409，保留草稿并刷新差集。不得持旧证明换目标或提交。相同操作重放只返回原回执 |
| 目录发布与执行 | 复用连接、启用表及来源发布的提交和运行时回执。记录目录版本、策略版本、运行时确认及展示版本。持久成功而运行未确认时明确标记待生效 | 查原操作状态、重试激活，禁止重提已提交变更。执行端遵守原有可重试错误和脱敏信封。旧客户端未携带新增证明不得覆盖新模式 |

## 3. 核心流程（伪代码）

### 3.1 版本与发布顺序

授权存储持有意图，连接、启用清单、已发布来源映射提供目录事实。以下 V 是现有版本或依赖指纹的逻辑组合，包含策略版本、连接分类与对象代次、启用清单、语义映射和发布版本。以有序提交记录和一致快照判新旧，不比较摘要大小。对已删除后复用 ID 的连接按新对象重新判定，全局模式须待新映射就绪，禁止复用旧缓存。旧指定连接继续依原合同处理。

```text
compile(role, V):
    if role.scope != all_business_catalog:
        return originalCompiler(role, V)   # 包括原内置通配与旧固定清单
    require validShape(role) and approvedReadTools(role)
    pending = unresolvedEligibleEntries(V)   # 不含已禁用及排除的对象
    ready = businessConnections(V) JOIN enabledTables(V)
            JOIN uniquelyPublishedSources(V) ON canonicalIdentityAndGeneration
    return completeTuples(role.tools, ready, rows=all), pending

prepare(change):
    require authorized(change.actor, before, after)
    checkPreviewWhenRequired(change)
    capture committed base and proposed dependencies
    compute affected sources and grants outside the short commit lock
    stage revocation fence for removals and uncertain replacements
    compareAndCommit(base, change, dependencies, operationId, durableReceipt)
    # 若提交结果未知，查回执，不得擅自解封

reconcile(event OR restart OR detectedVersionDrift):
    V = readConsistentCommittedSnapshot()
    if alreadyAcknowledged(V):
        repairMissingDisplayOrAudit(V)
        return originalReceipt
    candidate = updateSharedIndexes(V, affectedDependencies)
    if dependencyChanged(V): discardCandidateAndRetryLatest()
    else:
        installPendingSnapshotWithVersionCheck(candidate, V)
        waitForRequiredRuntimeAcks(V)
        if current(V) and acknowledged(V):
            exposeNewGrants(V), closeResolvedFences(V), recordDeltaOnce(V)
            refreshDisplaySeparately(V)
        else: keepFencesAndRetryFromCommittedHead()

onRead(identity, request):
    checkCurrentCredentialAndBinding(identity)
    require noRevocationFence(request) and compatibleActiveSnapshot(request)
    enforceCompleteGrantAndFinalRows(request)
    recheckAuthorizationBeforeExecutionAndBeforeReleaseOrContinuation()
```

### 3.2 触发、拒绝与恢复

| 输入变化 | 新模式的处理 | 不可越过的边界 |
|---|---|---|
| 首次创建空连接，或带启用表创建、恢复业务连接 | 纳入连接集合。已就绪表本次进入，其他等最后一个依赖发布 | 空连接不暴露原始库表。内部连接、平台用量的两种 ID 均不进入 |
| 启用、批量启用、语义补齐或重新发布 | 按相同规则增量计算。相同来源同版本只生效一次 | 只看提交结果，不看草稿和事件载荷。缺失、歧义、未发布来源不进入 |
| 停用、删除、撤回、业务转内部、来源重新指向、解绑或撤销凭据 | 收窄在提交边界前建立拒绝屏障，覆盖旧会话、缓存、游标、重试及尚未释放的响应。替换先撤旧后授新 | 已交付内容不追溯。未获全部必要确认前不开放新增部分。仍有其他合法分支时按剩余完整元组重算 |
| 部分运行时掉线、乱序、事件丢失、重启 | 以持久版本为准，提交后通知，重启和周期性对账补偿。未同步节点不得服务受影响范围 | 检测到不确定收窄时阻断受影响范围，无法确定边界时扩大到受影响策略。可证明无关的身份和来源继续可用 |

沿用[治理面合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)的提交、失效和重放机制。事务确认未提交时才解除该次临时屏障，冲突时重读最新状态。目录读取失败不能当成空目录发布。运行时有差异时先拒绝再查证，定期对账仅补偿进度，不承担撤权安全。复用共享目录索引和按依赖失效，禁止按角色乘来源乘 Agent 全量重写或每次问询扫描目录。

**生效观察窗口（草案建议）**　记录最后一项依赖就绪的提交时刻、运行时确认和第一笔成功请求。健康 lean 栈从最后一项依赖提交到新权限可用建议不超过 60 秒，丢通知时每 30 秒内至少完成一次版本核对。故障期须明确待生效，不得误报成功。恢复后从依赖恢复时重新计时，原超时另记。该窗口只用于验收新增授权的收敛，撤权不享有宽限期。若既有合同规定更短时限，从严执行。

审计关联初次授权者、目录变更者、操作 ID、前后版本、触发原因、角色及影响范围、增删数量、未就绪原因、运行确认与恢复结果。每个有效变化只记一次成功事实，失败和重试另记。敏感详情仅有权人员可查，不记录凭据、原始问数结果或完整授权清单。

## 4. 如何证明现有权限不受影响

### 4.1 比较对象与通过条件

以变更前可运行版本为 A，候选为 B。离线克隆同一份脱敏夹具和授权存储，记录镜像摘要、配置与目录指纹、时间窗口、工具注册表版本。两栈相同角色、绑定、既有测试凭据和业务数据，固定过期边界。比较全集，不按使用频率抽样。禁止用候选自己的预览结果作为唯一真值。

| 层 | 精确比较项 |
|---|---|
| 持久意图 | 原角色 ID、模型版本、原始范围类型、选择器、模板引用、工具、Ops 与委托、Agent 绑定、个人约束、凭据状态和到期时刻。升级不得回写原授权。记录只读前后指纹 |
| 生效结果 | 对每个原角色和每个原 Agent 枚举工具、连接、Schema、语义来源、物理表、行谓词和字段可读范围。另比对象 ACL、控制面动作及作用域、平台用量、旧别名行为和拒绝原因类别 |
| 真实行为 | 对每个身份验证目录、字段、允许与拒绝、聚合行域和可用的续取路径。用独立夹具真值比对结果多重集、非授权行缺失和未执行证据。核对权限预览与真实 MCP 一致 |

规范化只允许无序集合排序、已证等价的标识映射和剔除请求 ID、时间等噪声。不能忽略限定名、策略、拒绝、空值、重复结果或将失败当空集。按原始身份清点后再比较，禁止只做内连接。

```text
for cut in [升级前, 升级后, 新角色创建后, 每次目录变化确认后, 重启后, 回退后]:
    require baselineInputs(cut) == candidateInputs(cut) on original subjects
    require all expected identities, actions, sources and negative probes present
    for subject in originalRoles UNION originalAgents:
        before = normalized(A, subject, cut)
        after  = normalized(B, subject, cut)
        require after - before == {} and before - after == {}
        for version in [A, B]:
            require runtimeProbes(version, subject, cut) == fixtureExpectations(subject, cut)
```

**静态对照**固定同一目录，升级前后及新增独立高管角色后原身份均零差异。**动态对照**两栈同序重放变更，与旧版在同一时点的结果比较。固定表不误扩，指定连接仍跟随，历史内置通配仍跨连接跟随。新增身份另按第 1 节真值检验。相同数量换了表、行限制被放宽或原允许变拒绝都失败。前置缺失记阻塞，有数据但漏采或差集非空不得通过。旧版已有异常单列复核，不静默纳入预期。

### 4.2 升级、兼容和回退

- 不迁移旧角色，不更名，不重置种子。原 `lucy_admin` 与 `system_catalog_explorer` 分别按其既有定义解析，旧目录通配和被定制的固定清单分开建例。沿用[双 ID 冲突规则](lucy-20261212-system-contracts-decodenaming-spec.md)。既有持有人不需重新绑定。
- 先升级能读、写、编译和恢复新值的节点，再放开新值写入。有不兼容节点时拒绝新增模式写入，不影响旧配置。旧管理端可以继续处理普通角色，对新模式只读；仅改描述、复制或全量替换也不得无意丢失范围。
- 关闭新授予时继续解析已生效角色，不改变已授范围。若须降至不能读新值的旧版，所有者先确认受影响身份、冻结新授予、归档新定义，撤销新绑定及相关凭据并核实失效，再移除新增定义。存在残留引用或运行未确认时停止降级。按当前原角色版本核对，不用旧整卷覆盖期间的合法变更。恢复新版后不自动复活已撤授权。

## 5. WebUI 与人员影响

现有「角色权限 → 可访问的表」内使用互斥单选组。第一种显示选表树，第二种显示明确连接，第三种显示当前和未来范围、未就绪及排除项。所有者需确认“当前和未来全部业务连接的可查询启用表都会自动授权，包含以后启用的敏感业务表。平台用量不包含在内。”确认仅覆盖本次预览。非所有者可知禁用理由，不能越权预览。切换仅变草稿，取消保留显式选择与行策略。

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId、/admin/agents、/admin/agents/:userId
- 基准页：/admin/agents
- 一件事：选择并核对 Agent 当前与未来的可查表范围
- 状态：首访：说明当前规则；空：提示缺少选择；加载：局部等待并保留草稿；错误：面板内给出原因与重试；0 条：解释零匹配或未就绪；成功：显示提交与生效结果；部分：列明未就绪原因
- 主动作：每组最多一个 primary，当前步骤预览或确认，不做自动切换、勾选或提交
- 决定信息：范围、未来变化、工具、行限制、影响人数、回执与排除项，截断可展开，有权限限制时提示原因
- 术语：授权角色、所有者和启用表已登记，本条新增三种选择说明
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，持久提交、运行生效和可见刷新分别展示

## 元素清单

- E1｜/admin/roles/new｜首访｜范围设置｜默认指定数据表，解释跟随差异
- E2｜/admin/roles/new｜空｜范围设置｜选表或切换跟随，空草稿不保存
- E3｜/admin/roles/new｜加载｜范围设置｜候选加载中可编辑描述
- E4｜/admin/roles/new｜错误｜范围设置｜保留选择并重试候选
- E5｜/admin/roles/new｜0 条｜范围设置｜空目录提示尚无授权表与未来风险
- E6｜/admin/roles/new｜成功｜范围设置｜确认后展示保存回执与生效状态
- E7｜/admin/roles/new｜部分｜范围设置｜未就绪表独立列出
- E8｜/admin/roles/new｜主动作｜范围设置｜预览新角色后确认未来范围
- E9｜/admin/roles/new｜决定信息｜范围设置｜当前连接、未来连接、工具和全行提示
- E10｜/admin/roles/:roleId｜首访｜详情与复制｜按原值回显，复制时提示重新选择
- E11｜/admin/roles/:roleId｜空｜详情与复制｜未设置数据范围时展示原工具用途
- E12｜/admin/roles/:roleId｜加载｜详情与复制｜读取版本和引用数
- E13｜/admin/roles/:roleId｜错误｜详情与复制｜冲突保留草稿，刷新差异再确认
- E14｜/admin/roles/:roleId｜0 条｜详情与复制｜无生效表时解释触发条件
- E15｜/admin/roles/:roleId｜成功｜详情与复制｜展示生效版本和最近变化
- E16｜/admin/roles/:roleId｜部分｜详情与复制｜已生效与待处理来源分列
- E17｜/admin/roles/:roleId｜主动作｜详情与复制｜预览变更或另存新角色
- E18｜/admin/roles/:roleId｜决定信息｜详情与复制｜展示新增移除、行策略及影响人数
- E19｜/admin/agents｜首访｜新建与绑定｜新建 Agent 时从列表进入授权选择
- E20｜/admin/agents｜空｜新建与绑定｜无角色时指引有权者新建
- E21｜/admin/agents｜加载｜新建与绑定｜候选读取中禁止提交
- E22｜/admin/agents｜错误｜新建与绑定｜读取失败可重试且不清空草稿
- E23｜/admin/agents｜0 条｜新建与绑定｜筛选无匹配可清空条件
- E24｜/admin/agents｜成功｜新建与绑定｜绑定结果可回看
- E25｜/admin/agents｜部分｜新建与绑定｜不展示越权对象名称
- E26｜/admin/agents｜主动作｜新建与绑定｜逐个确认高危绑定，批量全选跳过
- E27｜/admin/agents｜决定信息｜新建与绑定｜范围摘要和独立凭据提示
- E28｜/admin/agents/:userId｜首访｜授权摘要｜查看绑定与实际权限
- E29｜/admin/agents/:userId｜空｜授权摘要｜无绑定显示配置入口
- E30｜/admin/agents/:userId｜加载｜授权摘要｜有效范围计算中保持旧状态标签
- E31｜/admin/agents/:userId｜错误｜授权摘要｜提示冲突和恢复路径
- E32｜/admin/agents/:userId｜0 条｜授权摘要｜零表区分空目录与无有效授权
- E33｜/admin/agents/:userId｜成功｜授权摘要｜展示生效范围与独立撤销入口
- E34｜/admin/agents/:userId｜部分｜授权摘要｜展示个人限制与未就绪原因
- E35｜/admin/agents/:userId｜主动作｜授权摘要｜确认授权变更并回看结果
- E36｜/admin/agents/:userId｜决定信息｜授权摘要｜合并后的读写能力、限制与未来变化

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: “指定数据表”“跟随指定连接的启用表”“跟随全部业务连接的启用表”为表范围选项。“高管全局只读”为示例描述。沿用所有者、授权角色、平台用量和启用表，按[术语标准](../../webui/docs/00-product-terminology-standard.md) §4.17 核对。连接、表名、字段、Agent 和协议标识使用 `translate="no"` 与 `notranslate`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/14-components-filter-input.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

使用 PageHeader、AsyncRegion、Button、ConfirmDialog 和原有详情布局。键盘可选范围并取消，读屏能识别禁用原因和状态变化，退出对话框后焦点回到触发控件。

### Exceptions (If Any)

无。沿用原导航、二级菜单和页内 Tab。

### Follow-up Needed

实现前完成六问与术语核对。实现后前台浏览器逐项验证，导航至可用、点击至反馈和 API 耗时分列。

## 受影响画像

| [画像](../governance/user-personas.md) | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 按现有范围问数 | 原 Token 和行限制不变 | ＝ | SC-07、09、10 | — |
| P2 治理方 | 逐连接维护 | 一次声明未来范围，可核对变化 | ↑ | SC-01、02、11 | — |
| P3 运维方 | 管理连接与普通授权 | 保留原操作，不获得高危发权 | ＝ | SC-06、10 | — |
| P4 管理层 | 新接入时等待补授 | 可直接查询新就绪表 | ↑ | SC-02、03、05 | — |

## 6. 验收标准

最低充分夹具为 `lean`，隔离项目复用已检查的基础卷，小批自建业务表与测试身份。按[用例](../qa/uat/suites/role-table-scope/cases.md)记录正反结果。权限热路径按核心链路风险关联[受影响 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。不得以现场抽样替代新模式验收。

| 编号 | 必须同时满足的结果 |
|---|---|
| SC-01 | 新建默认指定表。指定连接选满仍不跨新连接。复制、切换、取消、失败重试均无隐式扩权或数据丢失 |
| SC-02 | 核心样例。给定两位高管独立凭据，在 A 新启表、先建空 B 再启表、带表新建 C，原凭据各自均可发现、读定义并计数，固定和指定角色符合对照 |
| SC-03 | 调换启用与发布顺序，缺失、歧义及修复前后分别断言。零表可安全等待，健康表始终可查 |
| SC-04 | 平台用量新旧名、内部、未分类、未启用来源均不自动加入。同名表不串连接。合法的原显式用量授权仍可用 |
| SC-05 | 停用、删除、撤回、重分类、解绑和单独吊销立即阻断已撤数据。旧会话、缓存、游标和在途结果受控，独立身份与其他合法分支仍有效 |
| SC-06 | 所有者能从预览到发权。空目录和多角色下，非所有者、过期证明、非法载荷与反向加权均不能越权。拒绝无成功写入，普通操作可达 |
| SC-07 | 验证行域并集、个人交集、工具来源配对、字段及对象权限，查询身份不能管理语义、添加连接、修改启用表或发权 |
| SC-08 | 验证并发保存、版本漂移、事件漏发和乱序、部分确认、重启与重放。未确认不得提前放行，最新正确版本可恢复且无重复扩权 |
| SC-09 | 静态升级前后及高管独立授权后，存量全量清点、双向差集和真值查询全部符合第 4 节 |
| SC-10 | 旧版与候选逐事件同序重放。固定、指定、已选满、内置及定制角色、旧直接授权逐步零差异 |
| SC-11 | 角色、绑定、审计可分别追溯初始意图与自动变化，准确显示未就绪和运行状态，未泄露凭据或越权对象 |
| SC-12 | 混合版本和旧客户端不能破坏新字段。回退中不兼容引用阻断降级，清理后可回退且原角色不变，已撤凭据不复活 |
| SC-13 | 真实前台完成元素清单、键盘与重试流程，记录浏览器及 API 分列计时。纯 MCP 无需登录后台，原客户端仍能完成原任务 |
| SC-14 | 对照稳定目录、变更期间、失效后首次与热命中查询，受影响 MIP 满足原门禁，无逐人回写、全目录请求放大或无关路径退化 |

## 变更记录

2026-12-29 · v0.1 · 按委托人要求从设计草案进入 S1。首次定义范围、变更时序、两轮存量验证与独立验收编号。
