# A1 个人静态 HTML 报告托管 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.9 |
| 日期 / 基线 | 2027-01-01 · 主干基线 7a042b5cb，架构裁定 ADJ-036（历史编号 REQ-0374） |
| 稳定 ID | [REQ-0393](../backlog/entries/REQ-0393-html-snapshot-hosting-mvp.md)（母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)）· [实施计划](../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) |
| 阶段 | S5 |
| 状态 | S5｜v0.9 UAT PASS WITH FINDINGS 已收口（2027-01-01 隔离 Docker `lean` 2C/4Gi + 前台 Chrome 159 + Kimi CLI 2.11.1 实测通过，M1 功能合同已收口，见[UAT 跑次](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/runs/2027-01-01-m1-docker-uat.md)与[S5 收口记录](../reviews/2027-01-01-req0393-s5-closure-record.md)） |
| 收口范围 | M1 单进程默认 Docker 拓扑下的个人纯静态 HTML 快照托管功能合同（SC-01～SC-20、E1～E27、`mip local`）；B1-a（`REQ-0394`）维持 S1，split/WAL 与发布档 `UAT-MIP` 归 Release Gate |
| 授权边界 | 委托人于 2027-01-01 确认 D1～D4 并授权完成 M1 开发、验证与提 PR；不改导航 IA，不访问客户实例，不合并/发布。S2 终审见[M1 独立终审](../reviews/2027-01-01-req0393-m1-s2-independent-review.md) |
| 目标版本 | —（最早候选窗口 v0.51，不入当前列车核心分母） |
| 台账号 | 无 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [应用托管路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [产品与架构决策](../design/design-2026-12-30-agent-app-hosting-decisions.md) · [核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-005 · ADJ-019 · ADJ-020 · ADJ-021 · ADJ-022 · ADJ-023 · ADJ-024 · ADJ-025 · ADJ-026 · ADJ-027 · ADJ-028 · ADJ-029 · ADJ-030 · ADJ-031 · ADJ-032 · ADJ-034 · ADJ-035 · ADJ-036 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态模式](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [合规模板](../../webui/docs/design-system/30-pr-compliance-template.md) |
| 夹具档／复用 | lean（复用隔离命名卷，企业级最低 2C/4Gi 资源基线；负载前、中、后纯 MCP 对照） |

## 产品取舍

- 任务：[LUS-005 US-21、R22～23](../stories/LUS-005-agent-app-hosting.md#personal)。分析师让自己的 Agent 把一区双期指标与分类表保存为个人报告，次日关闭 Agent 仍能从书签复访，按日期与覆盖范围决定能否引用。
- 取舍：[ADJ-034、035](../governance/arch-decisions.md) 替代 ADJ-032 的首期范围。沿用原文件名和套件标识，v0.1 的 SC、元素及多人审批用例不继承通过结论。以下为待证设计，主干未提供完整查询回执、作者会话或浏览器实测。
- 可验证结果：本人可确认并复访，转发不扩权，撤权后停显。不能确认来源、本人或隔离能力时，保留本机成果与合法问数。见[用例](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/cases.md)。

## 闭口层级

- 层级：功能合同
- 本条承诺：新建 P04-2 分离模板和固定快照，个人独立登录确认、查看、终止与删除，含必要的授权、审计、清理、恢复及资源保护。
- 本条出口：M1 独立验收覆盖 SC-01～20、E1～E27 和[综合清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite) L01～06、L10。关闭分享仍可完整验收。
- 不在本条出口：原件迁移 A2、[A3 交互增强](../backlog/entries/REQ-0395-interactive-snapshot-reports.md)、实名名单及分发审批 B1、分区 B2、改版与回退 C1、反馈交接 C2、刷新及在线取数 D/E、资产运营 F。无原件内嵌快照、匿名查看、自动免审或后台写回。REQ-0304 SC-23 与 Live Report Phase 0B 保持原合同。
- 上线关系：本条收口不表示可上线。

## 合同适用范围

[核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md)是本 Spec 的规范性附件。A1 承担 §1～4、§6 的个人路径，§5 和接收人专属字段由 B1-a 承担。作者无需等待 B1-a 登录或名册。附件的技术选型、容量和示例均待 M0 与独立终审，不能用此文代替可行性证据。

<a id="lite"></a>
## M1 普通 HTML 本人托管（原 Lite 范围）

分析师希望在销售晨会上打开同一份固定报告，对照两期销售额、利润和订单量，再查看本期各商品分类。先用[固定示例](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/fixtures.md#lite)验证该任务。A1 只到本人确认、复访与止损。同事可读须另过 B1-a 的实名、整份授权与分发审批。

[核心合同](../design/design-2027-01-01-app-hosting-core-contracts.md#lite)限定唯一版式协议。Agent 负责无数据单页 HTML 与有限 CSS。平台校验标题与槽位，按可信结果转义填入期间、两期各三项指标及本期分类表。外层负责身份、范围、日期、状态、操作和停显。仅支持这个模板子集，拒绝任意网页上传、脚本、事件、图表库、地图及外部资源。

Kimi CLI 为首个必验客户端。干净会话只接 Lucy MCP，以用户原话触发获准 Skill，无手工安装、点名或附加提示。仅制作 HTML 时保留本地成果且托管零写入。明确托管先由本人允许本次取数，拿到回执后进入双预演。Claude Code 兼容性后评。

演练允许用独立对账的示例结果离线填槽，不得将其当作 §2 的受控回执、可信业务水位或已激活报告。正式路径沿用 §1～5 的身份、权限、血缘、双预演、本人确认、审计、失效、清理和恢复要求。内容版本及确认摘要必须绑定所用模板规则、规范化结构、期间及数据，禁止校验后调换或自动切换到脚本模式。遇到不支持的交互要明确告知作者，保留本地成果及普通问数。

## 1. 谁可以创建、谁可以看

### 1.1 本人证明

草案选择 Owner 预配普通作者与专属创作 Agent。复用本地口令校验和登录保护，单独保存不可复用的 `author_uid`、账号状态、会话代次和绑定批次。由 Owner 在已有角色详情页授权区核实本人、预配账号、指定专属 Agent 和角色。本人通过独立可信渠道取得一次性激活凭据（15 分钟、单次、绑定账号），在个人页设定登录口令。不通过 Agent、报告链接或日志传递凭据。重置需 Owner 再核实，旧会话立即失效。无自助注册或管理员权限。

| 入口 | 当前必须满足 | 不授予的能力 |
|---|---|---|
| 创建 | 服务器持久绑定 author_uid、binding_id、agent_id、object_generation、role_id；账号与 Agent 实例各自仅一个有效绑定，专属凭据属于该批，单一完整授权分支 | 不能传作者、收件人或接管已有报告 |
| 浏览器 | 单独的作者会话匹配本人、批次、当前会话版本及报告归属，绑定、Agent、角色、来源、行列和模板批准仍有效 | URL、同角色、管理会话、MCP 凭据、显示名、actor 标签均不能充当本人登录 |
| 治理 | Owner 仅预配、停用、重置、解绑和紧急停发，校验影响清单与当前版本 | 不可读取快照、代替作者确认、转移所有权 |

[REQ-0311 §3](lucy-20261224-req0311-user-self-service-portal-spec.md) 的门户绑定仍属 S2 设计。禁止复用门户高权受限绑定、共享或自动化身份、宽包与代理委托。绑定前检查双向唯一性和旧凭据持久吊销；不自动接管、转换或解绑。若后续共用身份组件，仍须按原合同排除冲突。A1 无需 0311、0304 或 0362 先上线。作者授权区只维护创作身份绑定，数据权限唯一来源仍是 Lucy Role、表级授权、行策略、字段暴露和 Agent 约束。对既有门户身份的兼容与普通身份开通成本须在 S2 前复核。浏览器不向 MCP 借用登录态。关闭客户端不撤权，凭据撤销立即阻止相应 MCP 操作并使未提交计划失效，已确认报告按本人及绑定的当前权威数据权限裁决。解绑、停用、实例重建或来源失权均终止受影响交付，重新绑定不继承旧对象。

### 1.2 权限与首写

默认 `LUCY_APP_HOSTING_ENABLED=false`。要求非 open、受信任的 HTTPS 对外地址 `LUCY_PUBLIC_WEBUI_URL`、可验证的本地作者身份和健康的授权服务。配置缺失不注册新工具与页面。开关关闭时新入口 404、目录与指令维持原样，仍履行既有清理义务。

`access.yaml` 建议新增可选块，示例仅表示一条完整角色。另需有效的表、字段与行策略。角色保存不得丢弃其他授权。

```yaml
allow:
  connections: [sales_dw]
  tableSelectors:
    - {connection: sales_dw, schema: mart, names: [region_daily_sales, region_daily_returns], row_access: all}
  tools: [data_catalog_list, data_schema_get, data_query_run, skill_search, skill_get]
  app_hosting:
    tools: [gov_app_apply, gov_app_publish]
    publisher_agents: [east_personal_author]
```

- 显式非空、拒绝通配和未知字段。A1 不接受 `audience`、`distribution_limit`、跨人编辑和任意角色拼接。注册表新增 AppHosting 类，与 DataPlane、Meta、ControlPlane 的目录、执行和普通全选区分开。前缀不发权，声明 auth_policy_refs，复用 AUTH-02/06。直接调用未授权返回 `app_not_granted`。
- 本草案将两项持久写纳入首次写集合评估，不因此获得任何 Ops 能力。默认另建最小专属 Agent，原问数身份不动。普通写和 WAL 同样按完整有效写集合判定无到有与完全失权重授。旧凭据先持久吊销，Owner 单独确认授予，再独立签发绑定凭据。禁止首授与发新钥同一提交。已具有效同级写权不重复触发首授，但单独复核新增范围和绑定资格。中断时留原安全状态，重新读取生效代次再继续。 首次绑定和权限变更分别按[附件 §1](../design/design-2027-01-01-app-hosting-core-contracts.md#identity)判定，WAL 与普通提交不得分叉。
- 内置 `skills/html-app-hosting/` 同角色授予 Skill 通道和对象 `roles_allowed`。仅获准会话在 initialize 获短摘要，可通过 skill_get 读命名模板、静态规则和快照说明。不得要求普通只读用户安装 Skill。缺通道或对象权限提示修复，不扩大授权。 普通问数和规程指导仍零写。创作意图分流、降级和回执 Schema 见[附件 §2](../design/design-2027-01-01-app-hosting-core-contracts.md#data)。

## 2. 从查询到固定快照

### 2.1 只为本次创作保留结果

`data_query_run` 可选 `purpose=personal_report`，仅向具有创作资格的绑定开放。仅为该用途生成受控回执、模板 16 KiB 与 100 个元素的预算和独立本地作者登录均为本草案建议，未单独确权。沿用现有查询策略及预算，本人允许后服务端按附件 §2 的 report_profile 与 report_scope 单次取数。查询成功、结果完整且可证明当前行列范围才原子签发 capture_id 及 receipts 三项具名引用。普通查询不留托管副本。结果截断、跨源拼接、未知暴露、取数失败时不签发，本次托管取数失败不交付业务结果，独立普通问数沿用原合同。客户端不能上传业务行，审计或测试回执不能充当结果。

回执索引绑定实例、作者、Agent 实例与绑定批次、当前完整角色、查询批次、表列与行策略摘要、覆盖组合、业务水位、结果摘要及到期时间。原始载荷仅存受控目录，默认 24 小时后失效并清理，来源失权提前清理。重放不得重新查库。创建时固化独立不可变快照，回执自然到期不影响已核准且仍有权的报告。确认时重核来源和绑定，候选期限不得超过最早回执期限。

**取数前由本人决定是否允许留存。** 仅制作 HTML 保留本地成果，普通查询照旧。明确托管且参数齐备时，首次请求只发起临时意图，返回 capture_status=intent_required、intent_id、operation_id、expires_at 及固定入口 /apps。Agent 告知关联号与下一步。本人以独立作者身份打开该入口，输入关联号，核对发起者、来源、本人用途、区域、指标、双期、留存与取消方式，再选择“允许本次取数”或取消。默认不勾选。返回原对话说“继续”，原 Agent 携原号和相同规范参数重送。无须转交口令、会话或重新粘贴数据。丢失原任务则重办。批准仅限一次取数与回执留存，成稿后仍须另行预览并“确认托管”。两步都不授权分享。

按[附件 §2](../design/design-2027-01-01-app-hosting-core-contracts.md#data)自候选起限 15 分钟。未批准不读业务、不落任务或结果。取消先于签发时，即使 Agent 刚领取导致内部版本前进也须停止，同一意图迟到提交不得留存。已签发则告知已取数，封禁与清理。原号丢响应须按现权重放，不补读。

### 2.2 输入与内容判定

[静态合同](#lite)约束以下所有提交。

1. 新建无业务数据的单文件 UTF-8 模板。仅接收 static_html_v1 和空资源数组。按附件 §3 解析并重新构造，无法证明语义和显示一致时拒绝整份。
2. bindings 恰为 current、previous、categories。每项含唯一 dataset_key、有效 query_receipt_id、required=true、columns 和 dimensions。两期总计不分组，本期分类仅按 category 分组。period 从同一来源版本及获准期界推导。
3. `LucySnapshotEnvelope v1` 固定包含 contractVersion、snapshotId、contentDigest、mode=fixed_snapshot、capturedAt、analysisAuthoredAt、modules。每块含 datasetKey、batchId、columns（name/dataType/label）、rows、rowCount、businessAsOf、asOfStatus、completeness、missingNote、coverageTuples。时间戳为 UTC，业务日按来源日历。大整数与高精度小数传字符串。原始 SQL、身份与回执不进入内容页。
4. 须有同版逐日完成清单和可追溯的来源责任方，见附件 §2。单独的时间列不够。三个模块均须 complete、known，且覆盖与同版依据齐备。无行须有独立覆盖证明，保留列定义并标明零行。缺项、混批或未知日期拒绝，不以查询时间、缓存或补零替代。

## 3. 创作协议与本人确认

| 操作 | 请求 | 成功结果 |
|---|---|---|
| gov_app_apply | title、template_html、assets、bindings、analysis_authored_at。必传 template_profile=static_html_v1、空 assets 和三份必需查询绑定，period 由平台推导，详见[静态条款](../design/design-2027-01-01-app-hosting-core-contracts.md#lite) | 预检 classification、阻断清单、版式判定；正式提交仅保存不可变草稿 draft_id、摘要及期限 |
| gov_app_publish | action 固定为 request_personal_confirmation、draft_id、content_digest | 仅生成本人待确认的 slug、期限及个人 URL。禁止改版、回退、收件人和自动分发 |
| 浏览器确认 | 已核实的本人会话、slug、expected_version、content_digest、操作号 | 隔离预览通过且本人确认后激活同一链接，返回 active、snapshot_id 与生效时间 |

两工具均默认 dry_run=true，仅预演通过才返回 plan_id、confirm_digest、expires_at，无生效对象。正式提交须原参、dry_run=false、有效计划、确认摘要和 idempotency_key。计划有效 15 分钟，绑定规范化参数、内容与依赖、操作者、授权代次和目标版本。草稿及待确认自首次持久化起最多 24 小时。重放先按当前权限查操作回执，作用域为实例、主体、绑定、动作和键；同键同参仅按现权返回当前可见的操作结果，同键异参冲突，过期计划不可新提交。操作回执保留至少 24 小时，已消费计划不可重复激活。拒绝输出 code、reason、next_step、operation_id，不回显输入。

| 错误族 | 对外行为与恢复 |
|---|---|
| app_not_granted / app_binding_required / app_credential_conversion_required | 停止写入，联系 Owner 单独核验绑定或首写，原问数仍可用 |
| app_template_unverified / app_external_dependency_rejected | 指明资源或未支持动作，保留本地文件，可改用获准模板 |
| app_provenance_unverified / app_module_incomplete | 提示重新获准取数或补齐必需模块 |
| app_plan_expired / app_conflict / app_capacity | 重新预演、查询原操作或缩小范围，禁止自动截断 |
| app_authority_unavailable | 拒绝敏感输出，保留重试与脱敏操作号 |

## 4. 个人查看与停止交付

### 4.1 页面和 API

[会话与路由矩阵](../design/design-2027-01-01-app-hosting-core-contracts.md#sessions)区分作者 viewer、实名收件人 reader 与管理接口。

作者本地会话独立持久校验，HttpOnly、Secure、SameSite=Lax，空闲 8 小时、绝对 12 小时到期，心跳不延长登录。会话绑定 author_uid、绑定和会话代次。仅下列精确方法与路径使用作者认证，保持其他路由的管理认证。变更请求校验来源、CSRF 和幂等操作号。只在站内固定路径回跳。受控响应 private, no-store。

| 路径（相对 /api） | 合同 |
|---|---|
| POST author/auth/activate、login、logout，GET author/auth/status | 独立激活、登录、注销和本人状态，限流、统一失败提示。注销撤销会话并停显 |
| POST viewer/intents/inspect、viewer/intents/decision | 仅本人查验或决定本次取数，按意图及摘要核对 |
| GET viewer/apps | 仅本人待确认、生效和可删除的已停止摘要，列表按当前可见资格过滤。未核准的正文不得出现在摘要中 |
| GET viewer/apps/:slug/bundle | 本人待确认可隔离预览，生效可读；返回可信元数据、授权代次、状态版本、内容摘要、经核验的模板结构、静态配置版本和信封 |
| GET viewer/apps/:slug/lease | 返回 ok、checkedAt、最早截止、会话版本、授权代次、状态版本、内容摘要。只为同一份可读内容续期，状态变化先隐藏再重取 |
| POST viewer/apps/:slug/actions | confirm、stop、delete。按本人及状态版本原子执行。停止后仅允许本人查最小删除状态及删除，禁止恢复或替换 |
| POST admin/roles/:roleId/app-hosting/actions | Owner 对指定账号和专属 Agent 预配、重置、停用、解绑、紧急停发。预演影响后按当前版本确认，不能读取报告 |

匿名返回 401 并引导登录。已登录无权与对象不存在统一 404，不披露标题；失效会话或明确拒绝立即卸载。版本冲突 409，超限 413/429，权威暂不可用 503。管理身份与 MCP Bearer 不能直接进入作者接口。只读列表、预览、确认、心跳、载荷和重放均经过当前授权与必要审计屏障。

浏览器停止或删除时即使业务数据已失权也不能以旧权限读取正文。仅在本人绑定仍有效时允许对该本人最小记录做止损；失去本人资格后由系统自动封存、清理，Owner 仅能通过治理入口止损。请求超时按原操作号查结果，不能以新键重复创建。

### 4.2 内容隔离和计时

可信外层呈现本人、标题、状态、各模块业务日、固定范围、快照生成与结论撰写时间。重验身份、摘要与当前代次后按[静态合同](#lite)装配。内层仅用空权限 iframe（sandbox=""、srcdoc），不放宽全局策略，不传入身份、凭据或回执。

先遮挡再核验。外层须能判定本次装配就绪，仅 load 事件不足以证明内容正确可读。无内容脚本心跳。装配错误立即卸载，连续 10 秒无法确认就绪即卸载，保留外层止损。判据无法实证则停在 S1。

可信生成端从核验后的固定结构和最终槽值构建不可见、不可交互的测量副本，仅由平台创建白名单节点、文本及固定样式。禁止在可信页注入作者 HTML 或 CSS。按实际内容区、遮挡范围、字体和缩放逐段检查所有文字含尾注、日期的配色及行框。禁止裁剪、越界、遮挡、文字重叠及未解释的缺字。可按固定规则换行后重验。平台测量与隔离输出须来自同一规范描述，绑定摘要、静态配置、装配号和环境。失败、超预算或无法证明等价就卸载，测量副本随即清除。不得借产品页读取空权限子页 DOM。测试驱动只作独立对照。

实际失焦、隐藏、离开、断联、布局环境改变时先遮挡、废弃旧装配号，清除旧正文。恢复首帧仍遮挡，重新聚焦且可见后重核当前资格，重新装配并在揭示前复核。须区分页内焦点和真正离开，单靠 visibilitychange 或外层 blur 都可能漏报。静态候选由可信页承接指针与顺序焦点，只读隔离区不接收鼠标和 Tab。点击内容仍可读，离开后必须遮挡。若影响选字、键盘阅读或辅助技术，须先给出等价的可访问路径并复评。恢复首帧、休眠、往返缓存与极限数据仍须扩验。

| 起点 | 截止与条件 |
|---|---|
| 授权收窄、停用、停止或删除生效 | 立即禁止新增输出。确认撤权前持久失效并处理在途交付，首字节与后续块均复核，已发送字节无法追回 |
| 在线且前台正常 | 从撤权生效至停显最长 30 秒。草案按 20 秒发起复核、5 秒超时留余量，30 秒是外部上限。明确失权响应即销毁 |
| 断网或未获有效回执 | 一经检测即遮挡且置顶不可关闭警示，独立截止计时从上次成功核权起最多 60 秒。失败重试不续期，超时销毁。断网与在线样本分列 |
| 失焦、切页、后退、休眠及唤醒 | 离开时先隐藏，恢复先核权再重装。时钟跳变、代次不同或前后台时间不可证明时不复用旧画面 |
| 来源许可收回 | 全血缘立即停发，自撤权生效起 10 分钟内清理在线载荷及派生缓存，独立于是否有人访问 |

### 4.3 Demo 创作结果与 B1-a 交接（SC-02、05～12、13～17）

以下为 M1 独立验收与后续交接条件。

- [销售晨会](../stories/LUS-005-agent-app-hosting.md#demo)按上述单端入口由甲先登录允许本次取数，回原会话完成取数与双预演，甲核对后本人确认，关闭 Agent 次日复访。不得补查或刷新。
- 同一固定页面展示两期销售额、利润、去重订单量及本期各分类三项指标。逐值对独立基准，期间与口径可见。分类订单数不可相加推算总计。
- A1 单独启用和 B1-a 未批准时，§4.1 仅本人可读。本人确认只产生 active。供 [B1-a](lucy-20261231-named-sharing-spec.md) 受控引用的最小依据为实例、内部报告号、slug、作者绑定代次、状态版本、snapshot_id、内容与依赖摘要、全模块血缘及当前授权水位。依赖摘要涵盖配置版本、模板结构、槽位语义和空资源清单。服务端重取，不返回回执、管理凭据或可转交读权。回执自然到期与来源失权分开判断。
- B1-a 在同一书签按所选身份进入独立查看接口，不扩展个人工具、作者接口或 A1 默认列表。停止、删除、解绑及来源收窄在发出成功确认前阻断所有受影响交付，持久记录失效版本和生效时间。B1-a 消费事件做撤销与清理，读取不等待异步事件。缺当前权威即拒绝。另建报告须另发链接、另批名单。撤回某位查看人不终止本人托管。

指定来源或绑定的治理写服务、单人授权库分别负责其变更的 T0。先持久登记拒绝并关闭受影响输出，再提交权威变更。每个发放进程均须确认切断，协调者持久汇总后方可回报完成。无法确认则保持拒绝，返回待核实，按原操作号续办。外部失效无法同步观察时关闭对应能力。运维须在整卷恢复域外保管实例、最新提交序号、代次、撤销事件与清理待办。部署入口在启动及切换前核验最低读写版本与连续性，无法证明则在进程外阻止旧版挂载及对外服务。仅有本库连续序号不足以恢复。

## 5. 持久化、恢复和资源

[附件 §6](../design/design-2027-01-01-app-hosting-core-contracts.md#recovery)定义共享发送屏障、故障恢复与最低持久化约束。已知截止早于离线 60 秒时按更早者销毁。

单实例零新增容器。治理面的授权与绑定写入复用现有提交、WAL 与发布屏障。托管控制库 `.ktx-ui/app-hosting.sqlite` 持有 report（slug 唯一、作者批次、状态、version、摘要）、receipt（主体、批次、到期）、snapshot（每报告一份）、lineage（按来源及有效代次反查）、operation（唯一作用域键）、cleanup（事件与对象唯一）、event（脱敏操作记录）。正文按报告隔离保存在受控目录，不跨主体复用业务文件。日志仅含不透明关联号、状态、长度、摘要和时间，不含模板、行值、SQL、个人凭据或明文身份。

- 先暂存并校验文件，原子改名后在同一控制库事务发布元数据、消费计划、写操作回执与审计。提交前锁内重验权威版本，发布失败不返回成功。中断按操作号恢复，未引用文件回收，已引用文件缺失时停止交付。审计不可用不得放行，撤权止损继续执行。
- draft → pending → active，确认前不得对外生效。pending 或 active 可到 stopped，二者均可直接删除。届期未确认、来源撤回或绑定失效即封存拒读并入队。停止不可恢复，保留最小删除记录。删除立即失效并清除业务文件，只保留必要审计及撤销标记。同一操作重试不产生第二份报告。
- 持久订阅授权变更并按连续水位每分钟补查，涵盖回执、草稿、待确认、停止和正式对象。任务带原始生效时刻、重试次数、截止时间及回执。重启续办，超时告警并判失败。无读请求、关闭托管和重授都不撤销清理义务。停止、删除和过期也按 10 分钟预算处理在线副本。离线备份单列受控保留，禁止直接挂载供查看。
- 恢复先冻结个人交付，与备份外的当前权威绑定、来源代次和撤销记录核对，重放缺失事件，校验文件及清理回执后逐份开放。无法证明历史连续（含全库回退）则废弃旧载荷，按当前权限另建。重授不复活。单份故障不冻结无关问数。恢复证据来源和失联策略列入 S2 复核。
- 候选预算待实证。模板上限 16 KiB、100 个元素，且整个 JSON 请求 ≤实例代理上限（默认 1 MiB），超限拒绝，不抬高全局上限。快照解压后总计 ≤5 MiB、每模块 ≤5000 行。单实例最多 200 份未清理对象，含草稿。受控临时结果及文件合计 2 GiB，剩余空间低于 512 MiB 停止新增。构建 2、读取 4 个并发槽，独立限流，满时返回重试提示，保留撤权与清理资源。不得同步阻塞问数，复访只读取本地快照。

### 5.1 M1 确权收口补充（ADJ-036 · D1～D3）

- **D2 隔离、滚动与可访问复制**：静态报告正文承载于空权限 `sandbox=""` `srcdoc` `iframe`，并固定设置 `pointer-events: none`、`tabIndex: -1` 与 `aria-hidden="true"`，由外层可聚焦滚动容器承担长内容滚动与键盘导航；外层可信壳提供「复制核准汇总」按钮及面向屏幕阅读器的 `sr-only` 结构化核准指标摘要，并叠加 `window.blur` / `visibilitychange` / `pagehide` / `document.hasFocus()` 同步遮挡与失焦卸载。
- **D3a 内部许可演示发布集与通用校验器**：服务端提供通用的来源版本与逐日完成清单校验器，首期内置由内部演示数据责任方声明的 `demo-mysql.superstore_orders`（`East`、未删除行、`2026-12-01..12-30` 对比 `2026-11-01..11-30`、`Asia/Shanghai`、60 天显式状态清单）授权发布集；缺日、重复日、版本漂移或未声明来源默认拒绝签发回执。
- **D3b 保守恢复合同**：默认单进程拓扑下正常可证重启保留已确认个人报告供次日复访；一旦恢复准入检测到恢复事件、实例/版本不连续或缺少连续性依据，立即 fail-closed 冻结并废弃旧快照与会话、保留审计与清理回执，引导作者按现权重新托管。
- **M2 最小预留契约**：A1 持久化与内部只读契约固定保留 `instance_id`、`report_id`、`slug`、`version`、`author_uid`、`binding_id`、`snapshot_id`、`content_digest`、`lineage_json`、`revocation_epoch`、`operation_id`、`cleanup_deadline`；`/api/viewer/apps*` 仅认 author 会话。

## 核心流程（伪代码）

```text
on capture(query, principal):
  if ordinaryQuery: return policyRuntime.query(query, principal)
  require explicitPersonalPurpose and eligible(principal) and negotiatedStaticProfile and validScope
  if noIntent: return boundedMemoryCandidateOnly(ttl=900s)
  if consumed: return guardedReplayOfCurrentGroupOrDeny()
  require claimApprovedIntentOnceOrStop()
  result = controlledGroupedReadOnce(query, report_scope, principal)
  unless completeSameVersionAndCalendar(result) and currentSingleGrant(principal, result.lineage): return discardAndDeny()
  group = recheckIntentExpiryAndGrantsThenCommitOnce(result, expiry=24h)
  unless group.committed: return discardAndDeny()
  return guardedDeliveryIfStillCurrentOrDeny(group)

on applyOrPublish(input, principal):
  require enabled and currentBinding and fullGrant and credentialConverted
  validateExactSchemaAndBudget(input)
  if replay: return auditedCurrentRelease(originalReceiptOrConflict)
  candidate = apply ? checkTemplateAndResolveOneCompleteCapture() : loadOwnedImmutableDraft()
  verifyLineageCoverageAndDigest(candidate)
  if dry_run != false: return previewBoundPlan(candidate, ttl=15m)
  atomically under write lock:
    checkReplayAgainOrReturnOriginal()
    plan = consumeMatchingUnexpiredPlan(input, principal, candidate.digest)
    recheckCurrentBindingPolicyAndObjectVersion(plan)
    persistOnceWithAudit(plan, apply ? draft : pending)
  return auditedCurrentRelease(operationReceipt)

on authorAction(action):
  require currentAuthorSession and ownership and expectedVersionOrExactReplay
  if confirm: recheckWholeCandidateAndActivateOnce(pending)
  if stop or delete: durablyDenyBeforeAckAndEnqueueCleanup()
  never change owner or replace snapshot

on readOrLease():
  require sameAuthorAndBinding and readableState and currentSourceRights
  prepareDurableAuditOrDeny()
  releaseThroughCurrentEpochBarrier(eachChunkOrLease)

on shell():
  hideUntilFreshBundle()
  startIndependentDeadline(min(lastVerified + 60s, knownExpiry))
  on currentVerifiedLease: verifySameInstanceEpochAndDigestThenRearmDeadline()
  on offlineOrTimeout: warnWithoutRenewal()
  on deniedOrExpiredOrHung: invalidateInflightAndDestroy() # ignore late replies
  on returnOrReconnect: hideThenVerifyBeforeRemount()

on policyEventOrReconcile():
  denyAffectedImmediatelyAndPersistOutstandingWork()
  retryUntilVerifiedPurgeWithReceipt(originalDeadline)
  never clear debt on regrant
```

## 6. 成功标准

本版编号与 [UAT 用例](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/cases.md) 一一对应。失败、未验证及批准例外分列。

| 编号 | 场景 | 可证伪结果 | 故事 |
|---|---|---|---|
| SC-01 | 默认关闭 | 无托管工具或指令，个人页及 API 404，原问数结果、登录及响应头不变 | R1 |
| SC-02 | 受限发现与创作 | 甲可按自然语言获得创作指导。通配和拼权均拒绝，缺 Skill 权限有修复提示，原问数不受影响 | R1 |
| SC-03 | 首写与重授 | 按前后有效写集合转换，旧凭据持久失效后另行确认签发；已有有效同级不重复换钥；只读 Agent 连续可用 | R1 |
| SC-04 | 本人绑定 | 仅本人有效批次成立，冲突时拒绝且不迁移旧数据，普通成员无需管理员资格 | R22 |
| SC-05 | 查询回执 | 本人先准取数，取消优先于迟到签发，仅同版完整批次可构建；普通问数不留托管副本，重取后可新建 | R1、R20 |
| SC-06 | 模板与来源 | 合规四槽与标题匹配才接收，错位、脚本、依赖和旧件拒绝，说明本地退路 | R9、R16、R19、R22 |
| SC-07 | 预演与重放 | 预演不激活；一次提交只产生一份对象，合法重放找回原结果，冲突拒绝，撤权后不释放原回执 | R1 |
| SC-08 | 本人确认 | 预览不等于生效，只有本人确认后激活一次，越界或过期不落生效对象 | R22 |
| SC-09 | 跨日复访 | 不启动 Agent、不重新查库即可复访同一固定内容，登录后回到原链接 | R22 |
| SC-10 | 身份隔离 | 无权人看不到标题或数据，已登录无权和不存在一致；匿名仅见登录，甲仍可读 | R22 |
| SC-11 | 数据可引用性 | 双期与分类逐值一致，跨分类订单独立去重，合法零行单列，缺批或日期未知拒绝 | R4、R20、R22 |
| SC-12 | 隔离与停显 | 内容无脚本、同源权限或外联。连续 10 秒未就绪即卸载，外层和其他合法任务可操作 | R16、R21、R22 |
| SC-13 | 在线撤权 | 撤权生效后阻止受影响的新交付及后续输出，在读前台 30 秒内停显；未受影响的另一主体仍可用 | R11、R23 |
| SC-14 | 失联和唤醒 | 检测后立即遮挡并警示，距最后成功核权最多 60 秒销毁，已知更早截止从早，恢复先隐藏再核验，迟到结果不续期，合法用户可重新打开 | R11、R21 |
| SC-15 | 终止和删除 | 旧链接不可读且不可复活，重复动作幂等，清理有回执，重新创建得到新链接 | R23 |
| SC-16 | 无人访问清理 | 从来源撤权起 10 分钟内清理受影响的在线副本及缓存。重授不抵销，超时单列失败，合法其他对象保留 | R23 |
| SC-17 | 故障与旧备份 | 无半成品、无重复激活，历史失权不复活。无法核实则冻结，合法对象经重验恢复或重新生成 | R7、R23 |
| SC-18 | 配额与纯问数 | 边界内成功，超限可解释且不截断，解除压力可重试。纯问数零非预期错误，耗时与调用次数可比 | R5、R16 |
| SC-19 | 审计与可追溯性 | 按操作号追溯且不含正文、业务行、SQL、个人凭据；必要审计失败停止敏感交付并可恢复 | R6 |
| SC-20 | 桌面体验 | 每项有状态证据，登录回跳、页面、API 与后台耗时分列，导航与纯 MCP 保持原状 | R5、R22 |

## 受影响画像

| 画像 | 之前 → 之后及子面 | 最差 | 补偿与验收 |
|---|---|---|---|
| P1 问数方 | 问数面＝，原身份直接问数。报告面从本地文件到独立复访，增加绑定及确认 ↓ | ↓ | 无托管资格仍可本地使用，合法作者无需管理权。SC-01～04、09～10、18 |
| P2 治理方 | 授权面新增作者核实和首写复核 ↓，语义口径面＝ | ↓ | 独立创作身份、影响清单、紧急止损。SC-03～04、13、19 |
| P3 运维方 | 交付运维面新增存储和恢复 ↓，运行观察面增加可追溯性 ↑ | ↓ | 默认关闭、配额、单项恢复、可查清理债务。SC-01、16～19 |
| P4 管理层 | 口径质量面＝，业务结果面＝，尚未交付同事查看能力 | ＝ | 不将本人复访记为团队采用。SC-10～11 |

§4.4 产品级复核（设计预判）　P3 交付运维面触发。扩展可关闭，原问数不依赖作者账号或新存储，单份失败可隔离，故设计上不切断主路径。若托管故障阻断问数或合法使用需转为管理员，则退回。P1 问数面若实测下降须重新复核。没有新增独立画像，未作运行通过判断。

## 导航 IA

现有一级分组、二级菜单及分页 Tab 均不变。个人页通过 Agent 返回的固定链接或个人列表直接进入，预配在现有角色详情折叠区。任何导航调整另行确认。

## 验收范围与追加依据

最低配置 2C/4Gi，lean，复用隔离卷并小批量自建。SC-01～12 从真实客户端及本人书签验创作、拒绝和恢复。SC-13～19 的直接承诺涉及发送、持久确认、清理与旧备份。静态截图不能证明时序，需在发送块间撤权、提交后回执前中断并同键重试、恢复撤权前副本，核对拒绝持续及无关对象可读。仅到受影响进程边界。SC-20 核对前台与 API。M1 关闭 B1-a 可独立验收。普通问数复用本组 mip local 计时。若改共享权限、调度等热路径，局部对照不足以排除跨请求影响，升级对应 mip linked。缺证仅阻断涉及的合同承诺。整版升级、系统级故障及全面性能取证归发布。

## 交互合同

- 路由：/apps、/apps/:slug、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：普通作者核对并复访自己的固定报告，Owner 仅负责预配与止损。
- 状态：首访：登录或核实授权对象；空：注明没有报告或绑定；加载：显示骨架并禁用提交；错误：说明原因和可恢复动作；0 条：区分无匹配与合法空数据；成功：可确认或查看；部分：提示弱网或未就绪
- 主动作：每个作用域最多一个 primary，按状态为激活或登录、允许本次取数、确认托管或保存，不做分享、改版、更新或在线编辑。
- 决定信息：本人、授权范围、固定快照、业务截至日、撰写日、覆盖、终止影响
- 术语：本条新增个人报告、固定快照、业务截至日
- 台账：无新台账
- 状态维度：托管状态、完整性、授权与网络分列，同一状态维度不得互相否定

## 元素清单

- E1｜/apps｜首访｜个人列表｜独立激活或登录，成功后回站内原入口
- E2｜/apps｜空｜个人列表｜无报告时也可查验取数请求，或向 Agent 发起创作
- E3｜/apps｜加载｜个人列表｜显示骨架
- E4｜/apps｜错误｜个人列表｜加载失败可重试，取数请求失效提示回原对话重办
- E5｜/apps｜0 条｜个人列表｜筛选无匹配保留条件
- E6｜/apps｜成功｜个人列表｜仅列本人，已停止只保留删除入口
- E7｜/apps｜部分｜个人列表｜显示待确认期限及核验状态
- E8｜/apps｜主动作｜个人列表｜查验取数为次级，弹层仅允许本次取数为主，取消为次级。行内打开为次级，删除须二次确认
- E9｜/apps｜决定信息｜个人列表｜标题、状态、日期及本人范围。取数决定另列发起者、来源、区域、指标、双期、留存期限与停止后果
- E10｜/apps/:slug｜首访｜可信页｜登录并回到原链接
- E11｜/apps/:slug｜空｜可信页｜无可读内容时统一不可用
- E12｜/apps/:slug｜加载｜可信页｜核权前不挂载内容
- E13｜/apps/:slug｜错误｜可信页｜拒绝或到期停显，允许重验
- E14｜/apps/:slug｜0 条｜可信页｜已证完整范围零行，缺覆盖不展示
- E15｜/apps/:slug｜成功｜可信页｜核对固定双期和分类，停止和删除均二次确认
- E16｜/apps/:slug｜部分｜可信页｜显示遮挡、断网提示及重连
- E17｜/apps/:slug｜主动作｜可信页｜待确认时仅确认托管为 primary，阅读无 primary
- E18｜/apps/:slug｜决定信息｜可信页｜本人、固定标识、各块日期、结论时间及终止不可恢复
- E19｜/admin/roles/:roleId｜首访｜作者授权区｜仅 Owner 展开，预配账号与专属 Agent
- E20｜/admin/roles/:roleId｜空｜作者授权区｜未绑定给出预配说明
- E21｜/admin/roles/:roleId｜加载｜作者授权区｜加载影响清单时禁止提交
- E22｜/admin/roles/:roleId｜错误｜作者授权区｜冲突提示原因并保留非敏感输入
- E23｜/admin/roles/:roleId｜0 条｜作者授权区｜无合格 Agent 列明原因
- E24｜/admin/roles/:roleId｜成功｜作者授权区｜保存后显示代次，支持重置、停用、解绑与紧急停发
- E25｜/admin/roles/:roleId｜部分｜作者授权区｜权限或首写未齐列明缺口
- E26｜/admin/roles/:roleId｜主动作｜作者授权区｜保存为唯一 primary，止损二次确认
- E27｜/admin/roles/:roleId｜决定信息｜作者授权区｜影响账号、绑定、旧凭据与报告数量，不显示业务行

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 页面与操作约束

- **Q1 入口**　个人报告页头标明当前作者，主区可凭关联号查验请求，允许后明确提示回原对话继续，可再查该号用独立操作取消，取消后给出留存结果。也可选择报告或按引导创作。书签页先登录，待确认时核对范围与日期后确认，生效后只读。角色详情从作者授权区开始预配。不改导航。
- **Q3 空与拒绝**　列表无报告时给出创作入口说明，筛选无结果可清空，加载失败在原面板重试。书签无权或不存在统一显示“当前不可查看”，提供重新登录。完整范围零行在对应块说明。缺块拒绝成稿。授权区无绑定、无合格 Agent、版本冲突分别给出预配、核对资格和重新加载。
- **Q4 决定依据**　确认前显示本人、固定范围、两期起止、来源业务截至日、快照与撰写时间。停止和删除列明旧书签失效、不可复活、无法追回已保存副本。角色保存前展示影响账号与凭据。
- **Q2 操作**　每页 PageHeader 按[按钮 §3.8](../../webui/docs/design-system/10-components-button.md)最多三个可见操作，至多一个 primary 和两个次级或图标操作，溢出收进更多。角色详情不增加页头动作。行内打开、复制、并列维护和只读不设 primary。每个操作组最多一个推荐动作。停止、删除或撤回使用独立 danger 二次确认，取消后焦点返回触发处。
- **Q3～4 展示**　空、错误、零条的原因和下一步在对应面板内。合法用户长字段可展开，隐藏字段说明权限原因，关键范围、期限或影响不可核对时禁提交。断联即先遮挡，倒计时只表示距销毁的剩余时间。
- **Q5 控件**　复用 /admin/agents 的 PageHeader、DataGridShell、RowMoreMenu、ModalDialog 与现有角色详情布局。按[列表](../../webui/docs/design-system/11-components-data-grid.md)、[弹层](../../webui/docs/design-system/15-components-overlay.md)、[状态](../../webui/docs/design-system/16-patterns-states.md)处理。静态报告仅提供内容，页头、身份与止损均在外层。
- **Q6 术语**　界面将 Owner 显示为“所有者”。专业术语与对象名节点同时使用 translate="no" 和 notranslate 类，含平台填槽生成的专业名称。由平台在模板验收后装配，禁止作者自带额外属性。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

个人列表用 PageHeader、DataGrid、RowMoreMenu。可信页用 AsyncRegion 分开标注业务与核权状态。停止、删除和解绑经 ConfirmDialog 展示影响与不可逆性。

### Exceptions (If Any)

无平台组件例外。内容隔离区与外层状态栏分离，外层遵循设计系统。

### Follow-up Needed

现有三条路由六问通过独立文档评审，新增的取数决定纳入本次复评，见[M1 独立终审](../reviews/2027-01-01-req0393-m1-s2-independent-review.md)（含 D2 锁定 iframe + 外层复制与无障碍复评），随 S3 实施执行 `lint:design-system` 与 E1～E27 前台 Chrome 实测。

## Terminology Compliance

This feature follows [Lucy terminology](../../webui/docs/00-product-terminology-standard.md).

New terms: 复制核准汇总（外层一键复制服务端核准指标、期界与来源标识）、允许本次取数（限本次读取和暂存）、关联号（查找取数请求）、待确认（本人尚未确认托管）、停止托管（旧链接不再可读）、个人报告（仅本人）、固定快照（不会随复访更新）、业务截至日（数据覆盖的业务日期）。不得标为实时看板或共享报告。工具名、对象名、字段、区域码、slug 及技术标识节点加 `translate="no"`。
