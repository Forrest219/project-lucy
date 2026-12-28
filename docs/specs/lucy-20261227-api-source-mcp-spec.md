# 上游只读 API 直连与 MCP 问数

| 元数据 | 内容 |
|---|---|
| 文档类型 | 产品功能 Spec |
| 版本 / 日期 | v1.0 / 2026-12-27 |
| 需求台 | [REQ-0207](../backlog/entries/REQ-0207-domestic-dashboard-api-data-assessment.md) · P1 |
| 目标版本 | v0.47.0 |
| 排期 | 2026-12-28 委托人批准移出 0.45 核心，解除本项发版阻断。0.46 专项验证与修复，0.47 [核心候选](../roadmap/README.md#req0207)。保留 UAT FAIL 与既有授权 |
| 专项测试 | [分轮计划与准入条件](../qa/uat/suites/api-source-mcp/special-test-plan.md) · [P7 夹具与真实 Agent 复验](../qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p7.md) · [P8 关联完整性与三轮对照](../qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p8.md) |
| 阶段 | S4.2 |
| 状态 | S4.2｜v1.0 终稿已确权，开发授权已获得，UAT 返工 |
| 授权边界 | v1.0 已通过独立终审。2026-12-27 委托人授权多 Agent 开发及验收至 S5，不含导航变更和发布 |
| 独立终审 | [S2 终审](../reviews/2026-12-27-req0207-api-source-mcp-s2-review.md) · Kimi CLI 三轮对抗评审与逐项处置 |
| 实施与验收 | [Plan](../plans/lucy-20261227-api-source-mcp-plan.md) · [UAT](../qa/uat/suites/api-source-mcp/suite.md) · [用例](../qa/uat/suites/api-source-mcp/cases.md) · [集成跑次](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-integration.md) · [C8–C9 分段与恢复](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments.md) · [C6–C7 返工](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework.md) · [接入说明](../runbooks/api-source-mcp.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、5、6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 设计章节 | [页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [浮层](../../webui/docs/design-system/15-components-overlay.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [配置页](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | MCP §6.2 · MCP §6.3 · MCP §6.5 · MCP ADR-04 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · AUTH-10 · AUTH-11 · AUTH-12 · 治理面 §2 · 治理面 §4 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 |

交互合同适用

## 产品取舍

任务：让原 MCP 用户在授权区域内直接核对上游经营指标及其截止日，保留既有数据库问数路径。

取舍：依据 2026-12-28 委托人裁定，推迟整项交付，保留 A 固定操作与 B 单资产受限语义查询。继续复用角色和审计，不扩展到写入、跨源关联或历史同步。

可验证结果：同一身份可查华东日序列、辨认暂估并读到上游更新，越区请求不发往上游。关闭直连后旧数据库仍按原权查询。按 SC-01–16、E1–E18 及关联 MIP 复核。

## 闭口层级

- 层级：功能合同
- 本条承诺：管理员将上游只读操作发布为有权限边界的 API 数据源后，已获授权的用户通过原 MCP 地址和凭据按需取得可核对的结果，全程无需同步业务数据、中间表和定时调度。
- 本条出口：SC-01–16 全部满足，覆盖固定参数调用与受限语义问数、纯 MCP 合法成交和越权拒绝、WebUI 真实前台、恢复、不留上游结果数据及受影响 MIP 场景。功能夹具为隔离 Docker `lean` 小批量自建、复用专用卷，起步 2C／4Gi。专项沿用[原档位](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。
- 不在本条出口：特定客户生产接口认证、第三方 MCP 聚合、主动推送／Webhook、写操作、通用脚本、任意 SQL、跨源 Join、批量下载、历史快照、定时任务与版本发布取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

按[四画像及子面规则](../governance/user-personas.md)给出目标判定，实测以测试台为准。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 只有接口时需换系统或等同步 | 原客户端查状态或日趋势，遇不支持粒度可按提示改问 | 问数面 ↑／报告面 ＝，整体 ＝ | SC-04、06、07、11。Live Report 固定 URL 与账户未触及 | — |
| P2 治理方 | 分散维护接口转换、口径与权限 | 发布前核对参数和粒度，按角色明确范围 | 语义口径面 ↑／权限授权面 ↑ | 口径 SC-01、07、08。授权 SC-02–05、13 | — |
| P3 运维方 | 需接入外部同步链并定位上游异常 | 按资产隔离故障，能区分拒绝、超时及发送中止 | 交付运维面 ↑／运行观察面 ↑ | 无同步依赖与可回退见 SC-12、16。审计与隔离见 SC-09、10、15 | — |
| P4 管理层 | 难辨局部汇总、暂估和缺数 | 答复保留口径、覆盖范围及截止时间 | 口径质量面 ↑／业务结果面 ↑ | 口径 SC-07、08。业务答案 SC-11 | — |

## 1. 产品路径与现状

华东经理问「12 月 1 日到 3 日每天的净销售额是多少，哪天还在暂估？」上游已经提供按区域和日期的权威日序列。管理员配置一次，Agent 从可见目录选取该资产，Lucy 代入授权区域、校验日期并在线读取。12 月 3 日如未出数，答复保留这个缺口。上游更新后重问即可看到新数。

| 交付步骤 | 用户拿到的能力 | 范围边界 |
|---|---|---|
| A 固定操作 | 手工配置或从 OpenAPI 选择操作，按声明参数直接查询，例如查订单状态 | 所有发布资产具备 A 能力。一个操作对应一个受控对象，工具数不随 URL 数量增长 |
| B 语义问数 | 在同一资产发布字段、指标、粒度和筛选能力，通过现有语义工具查日趋势 | 限可完整映射到一次有界上游查询的形状。保留 A，B 单独授权。两步均属核心验收范围 |

**主干核对**（Lucy `7dcf0af45`，Moz `218e8ab`）。[连接创建](../../webui/server/index.ts#L2732)限制数据库驱动。[工具目录](../../webui/server/mcp/tool-registry.ts#L86)已有发现、定义及语义查询。[分类门禁](../../webui/server/proxy/acl.ts#L319)拒绝未登记工具。[Hive 分流](../../webui/server/proxy/mcp-proxy.ts#L14121)可参考鉴权后选择执行器的做法。[发送屏障](../../webui/server/proxy/authorization-barrier.ts#L368)已有请求级保护，新增对象仍需纳入收窄判定。上述实现尚无通用 HTTP 查询能力。

Moz `dw/ingest.py:595–648,857–899` 可借鉴分页和超时配置，试跑仅给样例，正式写 ODS 和水位。[发布合同](../../webui/server/modules/data-modeling/schemas/publish.v1.schema.json#L38)依赖存储与视图。Lucy 直接执行，无 Moz、Airflow、dbt 或 KTX 改造依赖。跨系统加工或保留历史可选择原流程，不因直连失败自动发起同步。

[API Staging](api-staging-admission-spec.md)只约束外部同步入库。[REQ-0198](lucy-20261206-governed-semantic-data-api-spec.md)供下游通过 HTTP 消费 Lucy 数据。本期不把直连对象隐式暴露给该协议。数据库连接、表白名单、物理新鲜度和 Moz 开关语义不变。

## 2. 从上游操作到可发布资产

### 2.1 声明与导入

以 `(connection_id, source)` 标识一个操作。服务端另分配不可复用的 `asset_id`，绑定 `kind=api` 和不可变修订。连接标识全局判重，操作名在连接内判重，比较沿用现有标识规范。不得用前缀猜类型。重建同名操作不继承授权。一个连接可有多个操作，逐个发布、授权和停用。

| 层 | 必填及约束 | 示例 |
|---|---|---|
| 连接 | 经批准的 HTTPS 目标引用、固定基路径、服务端凭据引用及版本、出站策略版本 | `sales_live`，引用由部署方预置，Agent 不可覆盖 |
| 操作 | 固定 GET 或只读 POST、路径、参数、响应状态判定、分页终点、只读依据、负责人 | `daily_net`，GET `/sales/daily`，按日和区域唯一 |
| 参数 | path 单段、query 或 JSON body 固定键。声明必填、类型、枚举、范围、时区和来源，限用户、策略、常量、内部分页四类 | `from_date` 和 `to_date` 为闭区间，上海业务日，最多 31 天。`region` 由策略派生 |
| 结果 | 只允许静态 JSON 指针定位对象或单一行数组。逐字段标注类型、单位、空值、粒度、业务名、可见级别和用途，另标注业务错误、截止日、暂估与完整性字段 | `/data/rows` → `day`、`net_amount`（精确十进制元）、`estimated`。内部校验 `region`，不默认外发 |
| 语义 | 维度组合、上游已算指标、筛选算子、排序和最大范围。每种形状对应唯一请求 | 按日、日期区间与单区域。月汇总需另有权威操作 |

1. 支持本地 OpenAPI 3.0／3.1 JSON 或安全 YAML 与手工表单，归一为同一声明。仅读取操作、参数及 JSON 结构的支持子集。上传上限 1 MiB，解析深度 32，最多 100 个操作。拒绝重复键、循环、外部引用、可执行标签、别名展开和含凭据材料的文件。只解同文档有限局部引用，不读取网络或本地路径。
2. 导入、编辑、离线校验零出站。丢弃示例、原始描述、默认鉴权、回调和服务器地址。仅展示清洗后的候选文本，禁止自动进入模型指令。逐操作列出缺项，无法解释的组合类型、脚本、文件上传与写操作保持禁用。用户选定且修正后才保存声明。原始文件不落盘。
3. GET 同样要求只读确认。POST 只承接固定查询操作与只读身份，记录提供方的接口版本、只读依据和复核人。未确认前禁止试查。禁止自由 URL、动态 Header、任意请求体、脚本及从返回体提取下一跳地址。凭据首期支持服务端 Bearer 或固定 Header 的 API Key 引用。

### 2.2 管理入口与发布

在 `/api/admin/api-sources` 下提供站点会话入口，沿用登录、写入来源校验、所有者门禁、配置审计、单写者和拆分进程路由。所有者绑定批准目标、发布、停用及授予角色。Ops 仅按已有职责看获授的脱敏健康信息。本期不新增控制面 MCP 写工具。站点身份、配置权和服务凭据均不能替代问数授权。

| 操作 | 管理接口 | 可观察结果 |
|---|---|---|
| 解析与编辑 | `POST /import`、`POST /drafts`、`PUT /:asset_id/draft`、`GET /:asset_id` | 规范化差异、阻断项、对象版本及脱敏配置。首次创建无活跃版本，编辑不影响旧查询 |
| 核验 | `POST /:asset_id/validate` | 必填 `mode`，缺失、重复或未知值拒绝且零出站。`offline` 只在本地验证参数、授权可表达性及结构。`trial` 使用正式服务身份与隔离测试分区，走相同网络、预算和结果校验。业务真值由获授 Agent 在发布后复核 |
| 提交与恢复 | `POST /:asset_id/preview`、`POST /:asset_id/commit`、`GET /operations/:id` | 预览发布、停用或回退影响与受影响主体。提交只认预览绑定的主体、动作、对象、基版、候选摘要及策略代次。结果按操作号查询 |
| 授权 | 现有角色预览、提交与状态查询 | 在已保存角色上选择已发布操作、模式、业务范围与输出字段。授权变更走原权限事实源，区分保存、生效与页面刷新 |

首版发布后默认无人可读。授权绑定 `asset_id + contract_digest + grant_epoch`。目标、凭据主体、操作、参数、证明、字段或语义变化须重新核验，递增授权代次并使旧授权失配。共享连接变化覆盖其下全部操作。仅文案变化不得改变执行含义。密钥轮换切代并终止旧请求，不因回滚恢复已撤销凭据。删除前先停用，删除后保留墓碑。

提交以幂等键与载荷摘要防重，异载同键或版本冲突返回 409 并要求刷新，校验失败不产生新活跃版本。持久意图和收窄保护先于切换，运行进程确认同一代次后才显示生效。保存成功但 ACK 未到时按操作号恢复，不盲重发。旧版撤销、策略收窄或目标失信时立即隔离受影响操作并中止在途发送。恢复重读最新权威，禁止以展示快照放行。展示刷新失败独立重试。回退生成新提交并校验现行策略和凭据。

**联机核验门槛**。只有 Owner 能发起固定试查。隔离由上游在读取和汇总前强制执行，使用正式操作的同一目标、凭据引用、主体、密钥代次、请求模板与出站规则。不可替用 QA 凭据。按以下顺序校验。

1. 操作声明必含 `trial`，与批准目标、接口版本一起纳入 `contract_digest`。它指定固定合成业务参数、用于选择测试分区的策略参数及保留值、每页证明的静态 JSON 指针与预期字面值。禁止覆盖常量、认证、网络目标、分页或其他策略约束。例中服务端在试查时把策略键 `region` 绑定为保留测试域 `TEST`，单据号只能用合成样本。运行时同一槽位仅由完整业务分支填入业务域，角色不得授予测试域。试查不借 Owner 的业务权，客户端无法设置上述覆盖。
2. 试查前须匹配部署方独立核准的隔离依据，绑定目标、操作、接口版本、主体、专用测试域及证明规则。依据须确认上游强制分区、禁止缺省转生产，并由执行侧从实际分区生成证据，不能只声明请求回显。缺依据、分区与业务域重叠、覆盖位不可表达或绑定不符时零出站。离线校验不产生联机证明。
3. 每页严格校验唯一的证明值及行域。例中 `/meta/executed_partition` 必须是字符串 `"synthetic-v1"`，与请求键和值不同。按类型和值精确匹配，指针缺失、仅回显、与行域矛盾、命中业务分区、凭据失效均失败，丢弃结果并阻断激活。站点只看到结构、声明指针、耗时及类别。不得把一次响应当作上游隔离能力的独立证明。
4. 试查证明只存绑定摘要、成功状态、完成时间与失效时间。证明绑定发起者、对象、目标、合同、凭据和策略代次，预览再绑定证明与动作。激活和回退提交前须重查当前引用及全部代次，距成功试查严格小于 5 分钟，等待保护确认期间过期则不切换，须重做试查和预览。已提交只补确认。试查不覆盖业务真值，发布后由受限 Agent 实测。不能证明隔离的候选只可存草稿。停用和撤权不依赖试查、上游或现行凭据可用。

**运行确认与故障恢复**。控制面按操作号持久记录意图、目标代次及受影响范围，写锁内只做版本比较和短事务。向每个活跃发送进程安装保护时绑定操作号、写入代次、保护摘要与进程 epoch，按 [ACK 语义](../../webui/server/runtime/access-guard-ack.ts#L13) 区分安装确认、安全关闭及未知。保护确认不等于新版本生效。跨进程等待在锁外，重入提交前复核意图与所有绑定。目标不明、超时、旧 ACK 或缺任何发送端确认时禁止报告已撤销／已激活，保留隔离与待处理状态。所有 API 出站及客户端最终发送都经同一可线性化准入点校验当前权威和收窄意图，断联或代次不明禁止发送。启动先恢复未结意图和保护再开放该域。未提交意图可按原号重新校验后继续或明确终止，已提交只补 ACK、审计与展示。旧操作不得释放新代次保护。

## 3. MCP 协议与授权

### 3.1 工具与发现

新能力只投影到默认 `canonical` 会话。沿用 [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) 注册表、[双 Profile 校验](lucy-20261212-mcp-contract-profile-validation-spec.md)和 [REQ-0200](lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) 的鉴权顺序。显式 `legacy` 和冻结 R1 保持原集合及旧数据路径。用户切换到默认会话即可查询已授权接口，无需转到 WebUI、换 Token 或安装插件。不能借旧别名、批量定义、模板、解释、明细、导出、知识或旁路协议绕过对象校验。

| MCP 入口 | 能力和参数 | 行为 |
|---|---|---|
| `data_catalog_list` | 已授权 API 操作与数据库资产合并，支持既有空参发现 | 按完整授权过滤后再计数、排序和分页。给出连接、语义名、`kind`、可用模式和查询工具。禁止发出探测或泄露未授权库存 |
| `data_schema_get` | `connection_id`、`source` 精确选择 | 给出可用参数、类型、约束、必选范围、字段、单位、粒度、支持的查询形状及脱敏示例。全名歧义可用精确标识消除。批量只在逐项同等授权后返回，任一未获授权则整批不披露 |
| `data_api_run`（新增） | `cap.data.api.run`，DataPlane，query 预算。必填 `connection_id`、`source`、`parameters`，可选 `fields`、`scope_id` 和共用问询上下文控制键 | 按单一操作声明严格验证参数对象。省略字段取该授权分支的可见默认列。无动态工具、无 URL 入参、无旧别名。仅持有 A 完整授权的会话列出 |
| `data_query_run` | 沿用现有参数，API 目标另支持 `scope_id`，精确绑定单一操作。只接受配置的字段引用、结构化 AND 条件和声明的原生排序 | B 模式按授权将完整查询编译到同一执行器。只允许已发布的维度集合和指标组合。禁止丢掉筛选、本地重新聚合或按页累加比例。超出能力时给出有权使用的精确改问方式 |

**兼容实现约束**。[旧会话工具投影](../../webui/server/mcp/tool-profile.ts#L132)当前按注册表可见性过滤，[默认调度分支](../../webui/server/mcp/tool-profile.ts#L410)可取首个旧授权名，[语义查询](../../webui/server/mcp/tool-profile.ts#L307)还会转成内部旧名。因此需要在归一化前保留服务端解析的原始入口、会话协议与规范能力，按注册表显式约束列举、调用与恢复建议。A 在注册表声明独立授权和处理器，禁止以现有 `lucy_query` 权限代授。B 只允许授权的标准入口携带受信调用上下文进入 API 分支。旧名直调仍保留原数据库行为。若无法证明调用来源，拒绝访问 API 对象。新助手的提示仅引用当前身份可见的工具。

**注册与调度顺序**（SC-04、07、14）。在 [tool-registry](../../webui/server/mcp/tool-registry.ts#L52) 将 A 登记为 `canonicalName=data_api_run`，`minLegacyGrant=["data_api_run"]` 只作同名内部授权键，`legacyAliases=[]`，独立 handler，加入 DataPlane 分类与 knownTools。禁止从默认模板、通配表或 `allow.tools` 单独得到执行权。B 与发现、定义沿用原规范名，API 专用授权不反向授予数据库能力。

1. 在读取原始请求时保留可信的会话 profile、原工具名和未经别名改写的控制键。重复键或多义目标不能覆盖，等待通道判定后再报入参错误。客户端无权提供内部路由标记。在 [translateIncomingToolCall](../../webui/server/proxy/mcp-proxy.ts#L9099) 和通用参数捕获前，仅作无副作用分类。日志输入先按 §3.3 隔离，保留原问询与预算关联。
2. 先对可见工具做通道检查，且不借访问对象泄露用户未知信息。目录不带参时在过滤后合并，按类型、连接与操作唯一键排序，代次变化使翻页游标失效。定义／B 以原始 `connection_id + source` 解析活跃对象，拒绝调用方的旧键或重复目标。API 目标进入独立 handler，保留蛇形控制键和业务键，绝不先经旧别名翻译、SQL 规范化、选表、Hive 或 KTX。旧工具直调 API、无权、已停用或未解析目标均不得探测上游。纯数据库请求保留原推断与兼容路径，未知对象不回退到同名数据库。
3. [工具枚举](../../webui/server/proxy/acl.ts#L4757)与[通道检查](../../webui/server/proxy/acl.ts#L6973)都从同一已编译的 API 分支派生可见集合，先剔除无权模式，再与独立数据库集合取并集。只持 B 也能发现、读定义并查询，不因无物理表而被拒，不衍生明细、旧名、模板或数据库授权。旧会话完全排除 API 派生集合。A、B 接入相同问询预算、口径绑定与撤权检查，不在直连分支新增问询原文副本。
4. [契约校验器](lucy-20261212-mcp-contract-profile-validation-spec.md)的冻结 R1 固定 legacy 六项。现行矩阵在原 8–12 格内复用代表格，独立冻结 A／B／混合及无权的完整预期、禁止集合、参数与反馈，不从实测反推期望。

**新增工具准入四问**。① 服务已由所有者授权的业务查询 Agent，治理和运维身份不自动获数。② 状态／单据查找有独立必填业务参数、对象授权和失败恢复，不能伪装为任意维度指标查询或认证报表模板。所有固定操作共用一个规范工具，分析用法复用原工具。③ 仅小写蛇形控制键，业务键只按声明精确映射，未知键、重复键、保留键冲突、混合别名、空字段集及类型不符拒绝。无写入、无控制面探针。④ 每次读取依赖身份、参数与动态上游结果，静态 Resource 无法承担执行。新名按注册表和当前契约校验器增量评审，禁止扩大任一历史 Profile 的默认可见面。

例中授权范围为华东，调用者无须知道服务地址。两次调用各自仅在获授的模式下成立。以下是 `tools/call` 参数，日期边界与字段按定义页公布。

```json
{
  "name": "data_api_run",
  "arguments": {
    "connection_id": "sales_live",
    "source": "daily_net",
    "parameters": {"from_date": "2026-12-01", "to_date": "2026-12-03"},
    "fields": ["day", "net_amount", "estimated"]
  }
}
```

```json
{
  "name": "data_query_run",
  "arguments": {
    "connection_id": "sales_live",
    "source": "daily_net",
    "dimensions": [{"field": "daily_net.day"}],
    "measures": ["daily_net.net_amount"],
    "filters": [
      {"field": "daily_net.day", "op": ">=", "value": "2026-12-01"},
      {"field": "daily_net.day", "op": "<=", "value": "2026-12-03"}
    ]
  }
}
```

### 3.2 权限裁决

1. 先核验会话、身份有效性、工具通道与问询准入，再处理业务参数。未获通道的畸形调用仍只给统一拒绝。发现、定义、调用、重试、内部分页和结果发送共用版本化授权，未获权与不存在对外不可区分。
2. 在现有授权角色引入独立对象集合 `allow.api_sources[]`，单项绑定资产、合同摘要、模式、允许的参数域、有效行域、可返回字段以及可作筛选／排序的字段。授予向导把发现、定义及所选执行工具作为明确可预览的一组权利。新能力只有显式授权才生效。历史全表、通配工具、数据库同名对象、模板和复制角色均不得隐式继承。缺新字段等价空集。权限更新须穿透角色反序列化、预览、投影、保存、热加载和缓存失效。旧编辑器省略已存在授权时拒绝覆盖并提示刷新。
3. 使用现行角色、Agent 约束和有效行域规则。逐分支求工具、对象、操作、模式、参数、行域和字段的交集。必须由一个完整分支覆盖该请求，禁止从不同授权拆取维度。多分支存在多种合法解释时，要求从可见业务选项中明确单一区域或字段集。不得自行选更宽分支或同时发多次。A 和 B 不相互代授。
4. 上游须能在取数、汇总和分页前落实最终权限。只接受可证明等价的范围参数或受限服务身份，声明适用区域／租户、约束证据、接口版本与校验键。上游无范围能力、需要表达未支持的谓词或只返回全国汇总，拒绝向区域角色授权。行标识、订单号等输入自身不证明归属。服务端覆盖策略专用参数，用户明传保留键即拒绝，允许的业务筛选只能缩小范围。不得把已做全量聚合的结果再裁成分区。
5. 返回逐行核对可验证的范围与粒度键。汇总需同时具备经核验的上游汇总前隔离保证及实际结果的范围证明，仅回显参数不充分。内部证明字段不可被用户当作输出、排序或筛选侧信道。未知范围、混入其他区域、缺证明、越界时间或粒度重复均整次拒绝。先验证再白名单投影，新增未映射字段默认舍弃。任何未经批准的上游文本不得进入工具描述、指引、错误或结构之外。

**范围选择**（SC-05、07）。定义返回按当前身份过滤的 `scope_options`，每项含业务显示名和不可授予权限的短期 `scope_id`。A、B 均允许顶层 `scope_id`，仅作为分支选择器，不进入上游参数。选项最长有效 5 分钟，绑定主体、认证凭据标识及代次、会话、资产、模式和完整授权分支摘要。无持久会话时以同一已验证主体、凭据标识与代次、协议配置重验，禁止信任客户端提供的会话标识。每次重算当前授权，选项本身不作 Bearer。失效后可重新读取定义。用可见业务标签、范围、可选列与参数域区分候选。只剩一个等价分支时允许省略，多个不同分支时返回 `scope_required` 及可见选项，用户原 MCP 会话即可重试。过期、伪造、越域、跨模式复用及明传 `parameters.region` 均拒绝且零出站。服务端将选中分支的区域强制写入请求，未选字段按该分支默认集合计算。若分支能覆盖多个区域，则授权编译时拆成单域选项，禁止默认全域。B 只在明确 API 目标下接受此控制键。

**收窄判定**（SC-10）。[YamlRole](../../webui/server/admin/access-config.ts#L226) 的 `allow.api_sources[]` 单项绑定 `asset_id, contract_digest, grant_epoch, mode, scopes, parameter_domains, fields, filter_fields, sort_fields`。每项只授一种模式 A 或 B，无隐式空通配。下述规则在同步、异步编译、延迟加载、请求与保护生成端共用。

1. 按主体和模式将有效权限展开成单域分支。对规范化的完整分支求摘要 `d`，纳入上述各项中该分支实际生效的约束、具体单域、主体限制、最终行域、默认投影和凭据主体。集合排序去重，保留有序列的次序。相同语义才合并，不引入并列分支、全局写入序号或角色排列。`grant_epoch` 是资产合同换代号，单支角色编辑不推进该号。仅改华东的列不改变华西分支摘要。旧授权全部删除再授时，旧请求已被持久收窄屏障终止，不得靠同值授权复活。
2. API 的 `AuthorizationRef` 固定为 `(subjectId, tool, sourceKey, rowGrantRef)`。工具为实际规范入口，`sourceKey` 使用独立 API 类型域下对 `[kind, asset_id, mode, d]` 的结构化编码，与数据库键隔离，`rowGrantRef=d`。按四元组逐项判等去重，禁止拼接可歧义文本。每支分别生成所授执行、目录、定义引用。摘要碰撞或无法枚举时封闭受影响 API 域，禁止退回 `all`。
3. [比较器](../../webui/server/proxy/authorization-barrier.ts#L652)对 API 独立计算旧集合减新集合，每一条消失的旧引用都进入保护，字段变化按撤旧加新处理。不可共用数据库的 `afterByToolSource` 单槽、`finalRowsBySource` 或仅比较行摘要。角色解绑、角色内容、主体约束、拒绝策略、凭据及资产变更逐项覆盖涉及主体，两条 [roleYamlOnlyWidens](../../webui/server/proxy/authorization-barrier.ts#L573) 快径均不得跳过。资产或策略代次整体失效须覆盖所有旧引用。
4. A、B 查询准入只登记当前所选完整分支的对应执行引用，贯穿每次出站及最终发送。目录、定义、范围选择提示和含可见建议的错误登记决定披露内容的全部分支引用。按 [guardMatches 与 admissionAgainstGuard](../../webui/server/runtime/authorization-write-liveness.ts#L497) 同一四元组精确匹配，新旧任一检查不能确认则中止或按当前授权重新构造发现结果，不得发送旧集合。仅撤华东时取消该支等待、在途、缓存及选项，华西独立请求按不变引用复核通过后可继续。涉及多支的发现结果必须重新过滤排序再分页。主体或 Token 整体撤销仍优先于分支比较。候选主体集合只用来定位受影响请求，分支变化不得直接生成主体级或整工具撤权。

### 3.3 在线执行、故障与数据最小化

**目标与凭据**。部署方单独批准目标、端口、基路径、证书信任、允许地址范围和凭据引用的绑定。默认拒绝出站。允许显式批准的业务内网服务，拒绝本机回环、链路本地、云元数据、管理端点及非批准目的地。每次建连核对规范化主机与全部解析地址，绑定核准地址并验证 TLS 主机名。复用连接也校验代次和对端。禁止重定向、代理环境自动继承、凭据随 URL 传递、任意 Cookie、任意 Header 或路径逃逸。凭据仅在出站前按服务端引用取用，绝不转发 Lucy Token。引用失效、目标变化及密钥轮换触发停用或重新核验。

**资源预算**。一次查询继承现有问询、撤权、取消和剩余时限，以下限制取更严者。单次总墙钟 8 秒，单次尝试 3 秒，最多 3 页、4 次发送（含一次 GET 短暂故障重试），最多 500 行、累计解压后 1 MiB、完整 MCP 结果对象紧凑 JSON 的 UTF-8 编码 256 KiB（含三份核对块，不计传输帧）。全实例直连最多 8 个在途，每连接 2 个，每主体每连接 1 个，连接令牌桶每秒 5 次、突发 5 次，分页与重试逐次扣额度。无空位快速拒绝，不持数据库执行槽或配置写锁等待上游。请求结束、拒绝、超时、断连均回收资源。

仅 GET 在未向客户端写入、剩余时间足够且遇 502／503／504 时允许一次短退避，POST、429、权限及业务失败不自动重试。分页只接受声明的有界页号或不透明游标，要求稳定次序、一致快照标记或经验证的单页完整性。游标不跨请求持久化。页间范围或版本漂移、重复游标、页缺失、超限和失败均丢弃整批，告知缩小条件。不得将服务截断当用户指定的 Top N。用户要求 `limit` 仅在上游支持同义稳定排序与限制时下推，否则拒绝。

**完整性判定**。传输层必须证明所有请求页齐全，缺页直接失败。业务层另判覆盖，按原生日期集合与明确缺口核对。例中 V1 成功响应包含 1 日与 2 日两行，`data_as_of="2026-12-02"`、`complete=false`、`missing_dates=["2026-12-03"]`。第 2 日为 0.00 元且暂估。V2 三日齐全，`complete=true` 且 3 日仍暂估。即使只选金额，范围、截止、缺口和暂估等必要说明也不可随列投影丢失。不能安全披露说明时拒绝该形状。

**结果核对与兼容**。A、B 成功均返回 `answer_verifiability`。数据库沿用[原合同](lucy-20261107-answer-verifiability-spec.md)的 `schema_version="1"`。该版[来源结构](../../webui/server/proxy/answer-verifiability.ts#L47)要求物理表，[截止披露](../../webui/server/proxy/answer-verifiability.ts#L110)只接受 `not_checked`。直连采用独立判别值 `schema_version="api-1"`，不得伪造表名、SQL、物理探测或修改原解析器的 v1 判定。目录与定义先声明响应版本。仅对标准会话已授权的 API 分支启用新格式，已有 v1 调用保持原样。

**api-1 结构**。以下为 V1 固定操作 A 的核对块样例。控制对象的键全部必填且封闭，`units` 为动态字段映射，`upstream` 与 `cutoff` 同级。样例中的修订、绑定引用和抓取时刻由运行时生成。

```json
{
  "schema_version": "api-1",
  "sources": [{"kind":"api","connection_id":"sales_live","source":"daily_net","revision":"r1","display":"sales_live.daily_net"}],
  "caliber": {
    "fields":["day","net_amount","estimated"],
    "grain":"day",
    "units":{"net_amount":"元"},
    "scope":"华东",
    "filters":[{"field":"day","op":">="},{"field":"day","op":"<="}],
    "binding_ref":"b1"
  },
  "cutoff":{"status":"not_checked","note":"Lucy 未独立核验业务水位"},
  "upstream":{
    "fetched_at":"2026-12-03T09:00:00+08:00",
    "data_as_of":"2026-12-02",
    "timezone":"Asia/Shanghai",
    "estimated":true,
    "estimated_dates":["2026-12-02"],
    "complete":false,
    "missing_dates":["2026-12-03"]
  }
}
```

- `schema_version`、`kind` 及 `cutoff` 固定为示例字面量。`sources` 恰有一项，各字段为非空字符串，禁止 URL、物理表、凭据或内部策略键。口径中的 `fields` 为实际输出列名有序非空字符串数组，`grain` 为非空粒度名，`units` 仅映射有单位的输出列到单位字符串，无则空对象。`scope` 为可见范围名，`filters` 为按声明顺序排列的可见字段和算子字符串对象数组，无则空数组，不含值。A、B 映射到同一口径。示例 B 只投影 `day` 与 `net_amount` 两列，`fields` 与之对应，暂估仍由 `upstream` 披露。非字段查找参数不列入筛选。`binding_ref` 为本次问询不含业务值的绑定标识。有绑定时为非空字符串，无绑定时显式 null。
- `fetched_at` 为含偏移的 RFC 3339 完成时刻，`timezone` 为声明的 IANA 时区名。日序列的 `data_as_of` 是上游声明的业务日期，所有业务日期均用 `YYYY-MM-DD`。两个日期数组升序去重、与请求范围及事实逐日核对，空为 `[]`。`estimated` 和 `complete` 分别是「暂估日非空」和「缺口为空且覆盖已证实」的布尔值。日序列水位、覆盖或暂估无法说明时拒绝。V2 的日期为 `2026-12-03`，暂估为 true、暂估日仅 3 日、完整为 true、缺口为空。
- 非日序列的 `data_as_of` 为上游声明的带偏移时刻，未知填 null。两个日期数组固定为 `[]`，`estimated` 与 `complete` 各为布尔值或未知时的 null。未知不得作已确认。单据夹具的 `grain="order"`，`units={}`，`filters=[]`，`data_as_of=null`、`estimated=null`、`complete=true`，包括确认无可见记录。任何成功结果均须证明传输完整。
- 成功结果一次构造，分别写入 `result.content[0].text` 解析所得 JSON 对象的顶层键 `answer_verifiability`、`result.structuredContent.answer_verifiability` 和 `result._meta.lucy.answer_verifiability`，保留追踪号及现有元数据。缺任一必要投影或三份不一致则整次失败。错误不携带行或成功块。宿主指引要求复述来源、范围、暂估和缺口。金额从解析到输出保持十进制精度，按精确十进制字符串及单位返回，缺行、空集、空值、业务零分开。无法区分错误和空结果的操作不得发布。

| 条件 | 对外分类（reason） | 同入口下一步 |
|---|---|---|
| 无权、对象不可见或已失效 | 沿用通道拒绝／`source_unavailable` | 重新列可见资产，原合法数据库仍可查询。无越权对象提示 |
| 形状、范围和参数不支持 | `unsupported_query_shape`／`invalid_arguments` | 只给可见字段、允许范围与修正版参数。可在同一会话重新提交 |
| 上游限流、无槽、超时 | `source_busy`／`source_timeout` | 显示受限等待时间或缩短查询区间，不隐式排队。原问询预算耗尽走原有续查路径 |
| 页面不完整、结构变化、业务错误 | `incomplete_result`／`source_contract_changed`／`source_error` | 不返回部分业务行。提示缩小窗口或凭追踪号联系治理方，修复后重新发现 |
| 发送前撤权或审计无法受理 | 继承撤权中止／`audit_unavailable` | 中止输出，恢复后按当前权限发起新请求。不得复用上次结果 |

**独立关闭**。设置显式部署开关，升级默认关闭。关闭或无资产时不产生新工具、额外出站、调度或数据库查询依赖。关闭时先停止接纳、撤销该域运行代次、中止在途并确认，再隐藏入口。保留配置对账能力，旧授权需重新核验后才能恢复。无需重启数据库路径。服务端以域和对象代次为准，旧进程或展示缓存不得恢复访问。

**持久化边界**。免落库指不复制上游业务结果，不建立同步表、定时任务、跨请求结果缓存或可重放的结果记录。问询原话与用户输入沿用 [REQ-0218 D12](lucy-20261209-inquiry-question-capture-spec.md) 和 [REQ-0219 §2.1 的 O5 裁决](lucy-20261209-lucy-io-full-record-spec.md)。按原隐私开关、凭据清洗、授权、截断和保留期处理。用户把旧答案带回下一轮也属于新输入。发布前和定义中提示该边界，不宣称系统零留痕。任何业务值不得由响应反填输入日志。

- 原话仅进入既定获准位置，业务入参只按原合同进入有权限的输入记录，严禁另复制到摘要、错误、追踪、指标标签或自由文本。实际出站参数按声明的业务输入记录，认证材料、目标 URL、游标和上游生成的值永不作为业务输入。仅允许受控凭据引用，不支持用户提交凭据。
- 在[参数捕获](../../webui/server/proxy/mcp-proxy.ts#L9093)前分开控制键与业务对象，先分离原话再做摘要。保持[问询登记](../../webui/server/proxy/audit.ts#L3514)的原身份与去重路径。各次出站分开记脱敏主体、尝试号、修订、决策、类别、行数、字节与耗时，每个入口只对应一份调用流水。结果审计按白名单逐字段重建，只记结构、来源标识和截止状态，不存截止值、参数回显、异常原文、行、单元格或派生文本。
- 凭据值、上游响应体及游标不得进入日志、追踪、重放、异常栈、响应缓存、明细快照、临时文件或导出。原始头和调试转储默认禁用。业务行仅留本次有界内存，响应后释放。上游及客户端的留存各自管理。

## 核心流程（伪代码）

```text
commit(actor, preview, key):
  require current owner and valid write session, reject stale or mixed runtime writers
  under the existing single writer:
    replay only same actor, key, action and digest, after current access check
    require preview unexpired, current base and policy
    for activation or rollback only: verify target, credential generation, mapping and trial proof
    persist intent and audit reference, install durable affected-scope fence
  require fence ACK outside lock, else stay blocked and pending
  under the same writer after rechecking intent, actor, base and applicable proofs:
    confirm covered calls fenced, commit revision and invalidate affected grants
  request matching runtime activation and read back accepted revision
  if confirmation missing: keep fence, return pending(operation_id), recover from durable intent
  finalize audit, permit only matching new grants, refresh display separately
  on crash: reconstruct fence before serving, reconcile committed revision, never regrant

run(session, request):
  bind trusted raw name, profile and input provenance before capture and translation
  authenticate and bind channel, operation, question budget and admission stamp
  deny invisible channel before inspecting business arguments
  if discovery: filter each candidate by complete grants before count and page
                return safe definitions under send barrier, no upstream I/O
  resolve exact visible asset, require one complete current branch or return safe scope options
  compile typed A parameters or lossless B mapping with forced scope
  reject unsupported shape, unprovable scope or stale contract before dispatch
  require audit intent and remaining question budget
  try:
    acquire bounded API capacity or fail fast
    for each bounded page or eligible retry:
      check current fence, policy, disconnect, deadline, byte and attempt limits
      pin approved peer, resolve bound credential, issue constrained request
      reject redirects, business errors, invalid schema, scope or page drift
      verify keys, project visible fields into bounded volatile result
    require terminal page and valid coverage, compute freshness and answer evidence
    recheck current permission, active version and audit readiness under send barrier
    send one result, record actual local write outcome without claiming client receipt
  on error: discard rows, emit safe reason if writable, never fall back to wider data
  finally: cancel outstanding I/O, release held permits, drop buffers, settle audit by attempt id
```

收窄屏障同时覆盖请求准入至出站前、在途取消、最后一次写入。已写入网络的字节无法追回。审计意图写失败禁止出站，结果审计不可持久受理禁止发送。写出后终态补记失败只重放脱敏审计事件，无法确认时保留未知，不重放业务请求。无访问权的站点用户禁止凭操作号读取他人回执。

### 数据库问数专项的判定边界（2026-12-28）

按 [D21 补充](lucy-20261123-mcp-inquiry-performance-baseline-spec.md#d21-evidence)核对完整会话。环比变化率与本期占上期比例分开验证，区域利润率允许仅返回指标，但须核对月份、分子分母相同有效行、零分母保护和全部区域。退货须明确肯定状态，按区域与负责人联合归属，拒绝仅靠非空关联、未删除或同名映射推断。保留既有业务真值、精度与数值容差。此专项不能代替真实上游 A/B、WebUI 或正式发布验收。

**分步取证**。在同一会话、同一固定夹具版本内，允许先完整查明有效退货状态与订单唯一性或区域和负责人一一对应关系，再汇总。由确定性脚本核对前置回执、声明关联、行数及独立 SQL 的每组结果。混合状态、重名、重复记录、缺行、跨会话、无版本绑定或事后补查均不能据此证明等价。脚本只核对题目要求的指标，补充数字须另列覆盖范围。历史夹具复算仅供诊断。

**D21 三项结果**。按[共享分项验收](lucy-20261123-mcp-inquiry-performance-baseline-spec.md#d21-dimensions)独立报告问答正确性、Agent 任务执行与结果交付、连接关闭与资源释放审计。收尾缺证仅在影响必需结果时才影响任务交付。保留逐轮证据和综合判定，历史诊断不得替代发布取证。

## 验收标准

编号逐项对应[用例](../qa/uat/suites/api-source-mcp/cases.md)中同尾号 `UAT-API-xx`。任何缺失的必做臂均阻断功能收口。

| 编号 | 可证伪的通过条件 |
|---|---|
| SC-01 | 手工与本地 OpenAPI 同义声明生成一致合同，拒绝不支持项且导入、编辑、发现零出站 |
| SC-02 | 凭据隔离、只读凭证、出站目标、试查与 POST 证明同时约束管理和问数路径，合法内网可用 |
| SC-03 | 预览与提交绑定同一主体和版本，并发、重放、失联、重启及回退不误发权 |
| SC-04 | 纯 MCP 可见即能按授权发现和执行。无权不能凭参数差异探知库存，默认工具不随端点数量增长 |
| SC-05 | 两种模式各自满足完整授权分支。列、行、参数、对象均不拼权，旧全表授权不扩权 |
| SC-06 | 真实 GET 和经证明只读的 POST 返回正确结果。原问复查可见更新，现有地址及凭据可复用 |
| SC-07 | 有限语义查询与同条件 A 的日序列、金额和单位一致，不支持的查询无出站，修正后成交 |
| SC-08 | 零、空、未知、未更新、暂估、金额精度及业务错误可区分，范围泄露和结构漂移不返回受损结果 |
| SC-09 | 请求、字节、行数、页数、重试及时间上限可实测，不能以局部结果冒充全部 |
| SC-10 | 翻页、撤权、停用、轮换与最终发送竞态有屏障，恢复不复活旧权 |
| SC-11 | 真实 Agent 与纯 MCP 都能从受控拒绝恢复并给出有来源的正确答复，暂估和截止日如实表达 |
| SC-12 | 关闭 Moz 和调度后仍成交。上游业务结果不落盘或跨请求复用，审计失败与断连有真实终态 |
| SC-13 | 前台浏览器 E1–E18 与管理 API 同权同结果，计时分列，无新增导航 |
| SC-14 | 默认、显式旧协议、冻结 R1、数据库、既有授权编辑与兼容回退均可用，协议无旁路 |
| SC-15 | 2C／4Gi 上游慢、并发饱和、取消和恢复可核对，数据库与管理面不被拖垮，关联专项实测 |
| SC-16 | 升级和关闭功能不依赖新资产或重授权旧数据库。拆分进程、恢复和降级保持权限保守及既有主路径 |

## 交互合同

- 路由：/connections、/admin/roles/:roleId
- 基准页：/connections/enabled-tables
- 一件事：所有者在已有连接页将一个只读操作发布为 API 数据源，再从已保存的角色详情明确授予问数范围。
- 状态：首访：先看已配置连接或当前授权，给出下一步；空：没有资产时说明创建与发布入口；加载：保留原列表与编辑上下文，局部反馈；错误：显示冲突、权限、核验失败原因及可行动作；0 条：筛选无结果可清空条件；成功：按真实运行回执展示当前生效版本与可用范围；部分：明确列出未导入项或运行待确认，禁止误报完成
- 主动作：页头保留原有 primary，新建连接中选择类型，抽屉按当前步骤仅一个 primary，角色沿用原预览与保存流程。不做新增导航、二级菜单或页内分页 Tab。
- 决定信息：目标别名、操作、版本、只读依据、业务粒度、字段、实际范围、授权影响和生效回执，不回显密钥或事实行。
- 术语：沿用已登记的连接、授权角色。本条新增 API 数据源、只读操作、数据截止时间。
- 台账：无新台账
- 状态维度：草稿、运行生效与授权独立展示，同一状态维度不得互相否定。

## 元素清单

- E1｜/connections｜首访｜新建连接抽屉｜选择 API 数据源后可选手工或文件导入，保留数据库原入口
- E2｜/connections｜空｜列表｜说明尚无连接，提供新建入口
- E3｜/connections｜加载｜解析与核验区｜展示进度并阻止重复提交，其他连接可用
- E4｜/connections｜错误｜操作详情｜列出被拒原因和修正入口，无密钥、原始响应或危险链接
- E5｜/connections｜0 条｜操作筛选｜保留条件和清空操作
- E6｜/connections｜成功｜生效回执｜显示操作版本、已生效与待授权，提供前往角色配置的次级链接
- E7｜/connections｜部分｜导入或发布回执｜列出未导入项及原因，运行待确认可查进度
- E8｜/connections｜主动作｜抽屉｜编辑时保存草稿，预览确认后才提交，停用需确认
- E9｜/connections｜决定信息｜预览区｜可核对目标别名、参数来源、只读依据、粒度、受影响角色和缺失证据，长清单显示总数和展开全部入口
- E10｜/admin/roles/:roleId｜首访｜现有权限编辑区｜列出已生效权限及可授操作，默认不勾选新增资产
- E11｜/admin/roles/:roleId｜空｜操作选择区｜无已发布操作时提示先完成发布，原数据库授权仍可保存
- E12｜/admin/roles/:roleId｜加载｜授权预览｜保留已选范围，等待计算时不允许提交过期预览
- E13｜/admin/roles/:roleId｜错误｜范围校验区｜指出不支持的范围或权限不足，提供缩小、刷新或取消
- E14｜/admin/roles/:roleId｜0 条｜筛选区｜筛选无命中可清空，已有选择不丢失
- E15｜/admin/roles/:roleId｜成功｜生效回执｜运行确认后显示可调用模式与授权范围，刷新一致
- E16｜/admin/roles/:roleId｜部分｜授权回执｜区分配置已保存、运行待确认、展示待刷新，按操作号恢复
- E17｜/admin/roles/:roleId｜主动作｜原保存动作组｜复用现有主动作，显示权限增减，禁止复制时隐式带入新权
- E18｜/admin/roles/:roleId｜决定信息｜授权预览｜展示版本、模式、有效区域、允许字段、请求约束和受影响主体，折叠项可展开，禁选项就地说明原因

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms:

- API 数据源，指通过已批准的上游接口按需读取的资产。禁止显示为数据库表。
- 只读操作，指经确认只执行查询的固定业务操作。禁止仅以请求方法代替证明。
- 数据截止时间，指上游实际覆盖的业务时间。另列本次请求时间。

上述三项已在全局术语表 §3 及模块表 §4.1 登记。名称、标识、协议名、枚举及对象值落实 `translate="no"` 和 `notranslate`。

## Design System Compliance

### Referenced Specs

[页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [按钮](../../webui/docs/design-system/10-components-button.md) · [浮层](../../webui/docs/design-system/15-components-overlay.md) · [状态](../../webui/docs/design-system/16-patterns-states.md)

### What This Change Follows

连接页以启用表工作区为基准，文件上传、预检与分步确认按浮层规范 §1 使用右侧抽屉。角色详情以现有权限编辑区和[配置页模式 §5](../../webui/docs/design-system/20-patterns-page-layout.md)为准，筛选按[输入框规范](../../webui/docs/design-system/14-components-filter-input.md)。复用 PageHeader、AsyncRegion、DataGrid、Button、ConfirmDialog 与现有抽屉。危险动作分组，错误定位到字段，键盘可关闭并返回触发点。保持原路由、默认页签和数据库主路径。

### Exceptions (If Any)

无。

### Follow-up Needed

开发时补三项主术语、禁用词和翻译防御的自动化断言。开发后按 E1–E18 实测，保留真实前台和 API 分列计时。

## 定稿决定与修订

| 议题 | v1.0 合同决定 | 变更条件 |
|---|---|---|
| 核心深度 | 0.47 候选同时覆盖 A 和 B，B 限单操作原生查询形状 | 如需仅交付 A，须显式调整范围单、需求与必测项 |
| 工具与授权 | 单一 `data_api_run`，显式对象授权。首版由所有者配置和发权 | 变更工具或引入委托需补跨通道差集与权限验收 |
| 连接与资源 | 只读 HTTPS、服务凭据引用、有界分页，执行 §3.3 上限 | 扩大协议、凭据方式、允许范围或预算需另评影响与证据 |

2026-12-27 v1.0 完成三轮对抗评审并闭合阻断项，冻结上述合同。评审与范围见[S2 终审](../reviews/2026-12-27-req0207-api-source-mcp-s2-review.md)。

2026-12-27 v0.3 按第二轮审阅明确分支引用与撤权、试查隔离、api-1 字段和正负对照。

2026-12-27 v0.2 按首轮审阅补齐入口身份、留痕、双分支选择、收窄、试查、容量与交互。六问为设计复核，未执行前台验收。

2026-12-27 起草 v0.1。以产品架构[共同框架](../roadmap/lucy-20261212-product-architecture-framework.md)为复核入口，确权基线见独立终审。
