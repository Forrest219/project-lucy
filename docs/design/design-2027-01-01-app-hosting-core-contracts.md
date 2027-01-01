# 个人报告托管与实名分享核心技术合同

| 元数据 | 内容 |
|---|---|
| 类型与日期 | 设计附件 v0.6 · 2027-01-01 · 主干基线 7a042b5cb，架构裁定 ADJ-036 |
| 状态 | A1 部分随 [A1 v0.9](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) 通过 S2 独立终审并冻结公共契约；B1-a 部分随 [B1-a v0.6](../specs/lucy-20261231-named-sharing-spec.md) 保持 S1 |
| 授权边界 | 静态范围补证，原失败保留。本文只作两份 S1 的候选接口，未授权实施。见[静态准入复审](../reviews/2027-01-01-req0373-static-s2-gate.md)及[四项补证复审](../reviews/2027-01-01-req0373-static-s2-recheck.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [产品决策](design-2026-12-30-agent-app-hosting-decisions.md) · [Demo](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-019 · ADJ-023 · ADJ-024 · ADJ-027 · ADJ-031 · ADJ-032 · ADJ-034 · ADJ-035 · ADJ-036 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) |

## 产品取舍

- 任务：[区域销售晨会](../stories/LUS-005-agent-app-hosting.md#demo)。A 通过专属 Agent 保存固定报告，B 经批准后从同一书签独立阅读。
- 取舍：A1 拥有创作、快照、作者、可信外层、失效与清理。B1-a 引用 A1 事实并增加实名接收和逐人授权。A1 不读接收人表。A3、B1-b、B2 和 C1 不构成依赖。
- 可验证结果：作者能复访，同一链接批前拒绝、批后可用、撤回后停止，未受影响的人和原问数仍可用。此文约束接口和状态，实证与终审另行记录。

| 章节 | 合同归属与验收追溯 |
|---|---|
| §1 身份与首写 | A1-01～04、10，B1-01～02、05、08 |
| §2 查询与固定数据 | A1-02、05、11，L01～03、06 |
| §3 模板与提交 | A1-06～09、12、15、18，L02～06 |
| §4 书签与会话 | A1-08～14、20，B1-02、07～10、14 |
| §5 实名接收 | 仅 B1-03～08、11，L07～09 |
| §6 失效与恢复 | A1-13～19，B1-09～14，L05、06、09、10 |

<a id="lite"></a>
## M1 与 M2 的静态报告约束

[综合清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)沿用 Lite 编号。以下是两份合同共用的静态路径，适用于 §1～6。静态 A1 可以独立交付。实名分享在此之上逐人授权。[A3 交互增强](../backlog/entries/REQ-0399-interactive-snapshot-reports.md) 单独待评。保留[既有可行性记录](../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)。

| 接点 | 候选规则及失败出口 |
|---|---|
| 创作入口 | 干净 Kimi CLI 只接 Lucy MCP，发现并读取受权指导。缺权限或入口即止于原问数。显式附带提示只用于可行性试验 |
| 数据范围 | 演示夹具为 demo-mysql 的 superstore_orders，East、未删除行。2026-12-01～12-30 对比 11-01～11-30。分别取两期总计与本期按 category 分组，三组结果须来自同一可证来源版本和授权范围。回执、覆盖、批次或必需块缺失拒绝。固定示例期间不推定真实已完成业务日 |
| 指标 | sales、profit 十进制定点求和，按 order_id 各组独立去重。只在末步四舍五入至两位，保留负值。不得相加分类订单数推算总数。七列依赖含上述三列、category、region、order_date、is_deleted，读者只收到批准的汇总及期间。没有退货率与客户端计算 |
| 四个槽位 | period 标明来源、范围和两期日期，示例另加标记。current、previous 和 categories 分别是本期三指标、上期三指标、本期分类表。各用一个仅带 data-slot 的空 div，不能重名或换位。固定标题与内容构成同一块，按语义匹配，不按出现次序配数。本期或上期标题与槽位调换时拒绝，不能只核名称集合 |
| 结构 | UTF-8 模板最多 16 KiB、100 个元素，计 main 与 style。单根 main、XML 兼容、显式闭合。仅 main/header/section/div/h1/h2/p/span/table/thead/tbody/tr/th/td/style。通用文字仅销售概览、本期、上期、商品分类。只允许 class 及指定 data-slot。未知节点、属性、业务常量、脚本、事件、外部资源与隐藏载荷整份拒绝 |
| 样式 | 一个 style，单类选择器。颜色和底色限六位十六进制，padding、margin、gap、border-radius 限单个 0～99 整数 px，font-size 限 12～36 整数 px，line-height 限 16～60 整数 px，字重 400～700 整百。display 仅 grid 或 block，双列仅 1fr 1fr，对齐限左中右。另须核对文字可读、对比度、遮挡与尺寸。数值合法不代表版面合格 |
| 装配 | 服务端以可信结果转义填槽，固定模板规则、结构摘要、来源、显示值和身份代次。保持原站全局响应头。内容只用空权限 sandbox 的 srcdoc，默认禁止资源、连接、表单及导航，仅允许核准内联样式。无脚本、外链、消息通道、登录信息或查询回执。外层持有可信身份与期间、状态、计时和止损。加载事件本身不证明内容正确 |
| 失效 | 初始遮挡，装配就绪且核权成功才显示。连续 10 秒未就绪即卸载，外层仍可操作。无内容区脚本心跳。明确失权立即停发并销毁，在线前台从 T0 起 ≤30 秒停显。核验失联即遮挡并提示，距最后成功核验 ≤60 秒销毁，已知更早截止从早。恢复前重验，保留在途输出、清理与重启约束 |
| 分发 | 同一已确认快照，A 明示申请、独立 O 逐人核准，B 独立登录。现场只展示一名获批人，另验 D。以实例、报告和 person_ref 计席，同人第二账号不能复用原批准，授权只给指定 viewer_uid 与代次。保留决定时 O 及申请人与收件人的人员映射、资格版本。C 名单外、E 单策略缺范围、仅管理或仅问数均不可读。无可信名册关闭分享 |

**必填协议**　仅在服务端公告支持且调用者合格时开放。缺失配置或未知版本拒绝。bindings 恰为 current、previous、categories 三个必需查询回执，前两者维度为空，第三者仅 category。三者的名称列、来源版本、地域与期界均重验。period 是服务端由三者共同验证过的范围产生的展示槽，不另发查询，也不接收额外的客户端展示期界。report_scope 只提交待验证的查询范围。拒绝错期、换源、任一缺失或重复。gov_app_publish 和本人确认只按已冻结的草稿与摘要提交，内容摘要及预演指纹还须覆盖配置版本、三份回执的结果摘要、结构与槽位语义、期间和最终显示内容。无跨配置重放。普通问数不生成回执，不能用实验文件补签。示例日历仅用于隔离实验。正式必需模块的 known、batchId 与业务日须由获准来源清单和读取版本共同证明，不得将示例截止日、采集时间或订单最大日期冒充完整日。

当前仅为设计候选，仍需补齐协议协商正反样本、规范化与受控拒绝、分类跨组去重的生产回执证明和空权限文档就绪证据。不得依赖脚本默认值隐式降级或升级。只以合成模型做权限联验时必须标注，在产品中仍须真实独立认证。

<a id="identity"></a>
## 1. 身份、绑定和首写

### 人、账号与 Agent

以实例内独立核验的人员记录 `person_ref` 对照真实人员。由治理方通过经确认的组织人员名册核实，记录名册稳定人员号的内部映射、核验人、时间、版本与状态。人员号必须在组织内唯一且不回收，跨账号指向同一人。无可靠名册时不开放 B1-a。关联及更正须有依据，涉及审批的关联不得由当事人自行证明，使用独立名册责任人确认的记录。变更先失效旧关系再核验。前端只展示必要的身份区分信息。禁止姓名、相同邮箱、Token 标签或 actor 声明自动合并。

| 记录与唯一性 | 写入权威 | 失效范围 |
|---|---|---|
| author_uid、viewer_uid、管理员 account_uid 各自不可复用，分别映射 person_ref 和身份代次 | Owner 核验，管理员资格仍由现行管理账号服务决定。A1 只有本地作者时不要求建立 B1-a 人员名册 | 本地口令重置只废该身份激活码和会话，人员归属改变或身份停用废旧代次，不能借同名新号恢复 |
| binding_id → 实例、author_uid、agent_id、object_generation、role_id、绑定代次 | 治理提交时核验专属 Agent、角色和门户互斥。每个作者与 Agent 实例各至多一条有效绑定 | 停用作者、解绑、Agent 停用或实例重建、失去完整创作角色时封存关联报告并废止全部分享，恢复后另建 |
| MCP 凭据 → Agent 实例、凭据签发代次、绑定批次 | 既有凭据权威。每次写或回执生成核对当前资格 | 单个 Token 吊销或轮换使该凭据、未消费计划、未成稿取数回执失效。已确认内容按本人、绑定和来源现权继续判断。未确认候选若关联回执失效则封存重建 |

仅关闭客户端无失权效果。普通作者注销只撤本次会话，在读页按 §6 停显。不得把作者账号、管理账号和 MCP Token 相互兑换。若追加其他客户端，独立验证可按不同测试作者分别绑定，或在同一有效专属绑定下独立签发凭据，禁止用解绑换客户端后声称原报告仍可复访。

### 有效写权转换

同一名 Agent 的前后有效写集合分别取既有控制面写集合与有效托管写资格的并集，只用于首写判定。首写候选基于拟生效的配置、专属绑定及角色能力评估，不依赖是否已有新凭据。执行仍要求单条角色分支同时满足具体工具、绑定、对象、表列行权限。托管工具不进入普通全选或 Ops 通配。普通保存和 WAL 密封快照均按同一函数在提交锁内重算，差异时整批拒绝。禁用后重授按实际前后集合判断。

| 权限变化 | 决定及凭据处理 | 原对象 |
|---|---|---|
| 只读或已完全失权 → 托管写 | Owner 先确认影响并持久吊销全部历史凭据，再独立确认授予，最后另次签发。任一步失败保持已撤销状态 | 不迁入旧报告，纯问数另用原只读身份 |
| 已有 Ops 写 → 新增托管写 | 首写不重复触发。仍查专属资格、绑定和影响。已有宽权、共享、自动化、委托或门户绑定冲突则拒绝，另建最小身份 | 不把旧凭据视为已绑定，首次绑定仍须清旧并另行签发 |
| 已有托管写 → 增加其他写 | 另走对应 Owner 与新增授权流程，不能破坏专属约束，冲突拒绝，不拼角色 | 不扩大快照或收件人范围 |
| 收窄或撤销 | 先核实当前报告、待批对象和回执影响。按 §6 阻断，失败时保持拒绝 | 无关分支仍可用，重授不复活 |
| 仅转角色、同名重建、门户互斥或一人多绑定 | 拒绝隐式迁移，解绑后重新核实。新实例必须使用新代次 | 原报告按旧绑定终止，不移交 |

<a id="data"></a>
## 2. 自然语言、查询回执与快照

### 入口与意图

| 原话意图 | 主面 /mcp 的期望轨迹 | 失败或降级 |
|---|---|---|
| 查询销售额 | 原有问数流程，无 personal_report、无创作写入 | 原有问数权限和错误语义保持 |
| 只做 HTML，未要求托管 | 可读获准 Skill、查询并提供本地成果 | 不留托管副本，不预设分发意图 |
| 制作并托管 | initialize 提示 → tools/list → 取得获准正文（skill_search 后 skill_get 或直接 skill_get）并核对目录和字段，两者先后不限 → data_query_run 仅生成候选 → 本人允许 → 回原对话同参继续（一次组合读取） → 两工具分别预演和提交 → 本人确认 | 意图、范围或来源不明确先澄清。缺工具、Skill、回执或可核验模板时停在对应步骤，保留授权内分析 |
| 托管并分享 | 同上，明确“仅本人，尚未分享”。A 登录后显式选人申请 | 无 B1-a 或未获批时无同事读权，禁止 Agent 代选、代批 |

初始化摘要只向完整创作分支可见，实际目录、Skill 读取和每次调用均重验。工具注册显式定义 AppHosting 类，两个工具对应独立操作命名空间 `op.app.apply` 和 `op.app.publish`，标明写属性、权限引用和计费范围。正常问数、规程与降级指令仍零写。仅明确托管请求和有效权限同时成立时进入创作分支。降级指令无法证明创作能力时不自动写，提示重连。度量与表存在歧义时不猜测。Kimi CLI 必须留初始化可见性、Skill 版本、操作号与失败阶段，无须手工安装或指定 Skill。

### 准入与保留

1. 扩展 `data_query_run` 的可选用途枚举 `personal_report`。未传保持原行为，未知值拒绝。原查询权限与预算优先。只为合格绑定的显式用途生成回执，不允许从普通响应、审计或客户端业务行补签。
2. 仅在当前工具目录声明支持且绑定合格时启用下述组合。单次受控查询须在来源端一次读取完成，禁止用普通问数响应、审计记录或三次独立查询拼装。独立普通问数沿用原合同。托管取数在取消、过期、失权或组合失败时丢弃未提交的结果，不交付业务数据。提交后交付和重放仍须通过现权屏障。组合失败不保存可用回执，附 capture_status=denied、原因及修复建议。
3. 成功响应附 capture_status=ready、capture_id、receipts。后者恰有 current、previous、categories 三个键，每值含 query_receipt_id、result_digest、expires_at。三份引用均不同，只是查找键。举例见 §3 的 R1、R2、R3。回执最长 24 小时，确认后由独立快照承接。
4. 一次事务同时登记组、三个内部 receipt 与三份结果引用。保存主体和来源代次、期界及同版依据。任一失败不返回 ready，不允许部分可见，未提交结果只在内存并直接丢弃，已提交后撤回另入清理。提交和确认按三份引用反查唯一一组，重核绑定、凭据、完整单角色、实例、连接、批次、顺序、授权范围、期界及摘要。三份合格但分属不同组也拒绝。

**取数前由本人决定是否允许留存。** 仅制作 HTML 保留本地成果，普通查询照旧。明确托管且参数齐备时，首次请求只发起临时意图，返回 capture_status=intent_required、intent_id、operation_id、expires_at 及固定入口 /apps。Agent 告知关联号与下一步。本人以独立作者身份打开该入口，输入关联号，核对发起者、来源、本人用途、区域、指标、双期、留存与取消方式，再选择“允许本次取数”或取消。默认不勾选。返回原对话说“继续”，原 Agent 携原号和相同规范参数重送。无须转交口令、会话或重新粘贴数据。丢失原任务则重办。批准仅限一次取数与回执留存，成稿后仍须另行预览并“确认托管”。两步都不授权分享。

- 首次候选只在有界内存保存不可变描述，未同意时不取业务数、不落业务参数、结果或持久任务。按实例及绑定限流和去重，容量不足拒绝。重启即失效。关联号不可复用，不进 URL、日志或审计正文，无法凭号授权。仅原作者当前绑定可查，其他统一不可用。
- inspect 由服务端核定并展示完整范围，给出 scope_digest、expected_version 与决定用的新 operation_id。decision 提交上述三项、intent_id 和 approve 或 cancel。两种 POST 均限当前作者会话、同源及 CSRF 校验。批准按预期版本锁内核验，首次绑定作者会话代次，记录决定和最小审计。决定重放须同主体、同号同参并核现权。同意对象还绑定实例、作者、Agent 实例、绑定和凭据代次、角色策略、来源、语义计划与配置摘要。范围改变须重办。时间从候选起算 900 秒，重试不延长。
- 原 Agent 继续时附首次 operation_id 和 intent_id。短事务独占 approved → reading，事务外只读一次，未提交结果仅驻内存。末次事务重核原意图、使用者、会话、所有代次、时限和完整性，一次写入 consumed、组、三引用、结果引用及审计。读中重试仅报处理中。领取后失败或恢复时未完成领取作废，不能同意图重读。事务回滚不恢复该同意。响应遗失仅按原号原参和现权重放仍有效的已消费组，900 秒限制领取及提交，已提交组沿用回执期限。失权或过期不补签。
- 批准后可回 /apps 再查原号，获取新的取消操作号，与批准操作号分离。取消与消费同锁排序。取消核对不可复用意图、原作者绑定及原摘要，内部领取导致的版本前进不得挡住同一意图的取消。取消先到则终止待同意、已批准或读取中状态，迟到结果丢弃。消费先到须提示“已取数”，封禁该组后续使用，转止损与清理，告知已留存及处理结果，不回报未取数。已成稿按报告停止流程。不得靠 purpose、Agent 转述、事后确认或登录本身补正。

### 静态组合如何取得

- 工具发现按现有 Lucy MCP 的 initialize、tools/list 与受权 Skill。授权分支同时公告查询用途、report_profile 与 apply 的 template_profile 枚举。查询与模板两处都能使用 static_html_v1 才继续。客户端不认识、权限缺失、正文不可读或版本不同均停止托管，说明本地交付方式，不隐式重试其他协议。调用当刻重核，不依赖发现缓存。只要求制作时不得申请回执。Skill 指导约束宿主意图，不能充当服务端身份或写授权。
- 在原查询参数基础上，仅 purpose=personal_report 接受且必需 report_profile=static_html_v1 和 report_scope。后者恰含 region、current、previous。region 为单个获准地域码，两个期间分别为来源日历下有序的起止日期二元组，闭区间、不重叠、上期在前。缺少期间或无法证明可比时先澄清。服务端核定语义对象、字段和计划，只允许下面三组聚合，不接收自报版本、批次、覆盖或任意数据块。普通问数未传三项时原行为不变。
- 来源在同一读取版本按已核验行粒度一次生成具名三块和完成证明。总计与分类独立去重。分页若无法证明同版、唯一稳定顺序、所有分片连续且最后一页完整，则不签发。结果已截断或截断状态不明同样拒绝。旧协议只给单一引用，停止托管。
- 按 capture_id 单独持久化三份引用映射及各块期界，与下文单块 v1 Schema 分层，单块不增加未声明字段。客户端按块名把三份引用填入 bindings，不能指定或改变其所属组。服务端绑定组号及映射到预演摘要。回执过期、切换绑定、来源变更、组内缺失均须重新获准取数，不能补签。

### 数据口径

生产候选以单个获准区域的两段明确且可比期间为限。按来源日历和业务截止取数，固定期界与未删除口径，不自动滚动。East 示例限定见[上表](#lite)。来源端须证明每行是唯一订单行，关联不放大。逐期、逐分类以同一组口径独立对账，保存聚合与筛选列的全血缘，收件者仅可见批准汇总。

仅在覆盖可证且确无匹配时显示零行。空分类结果保留列及覆盖依据，不把未覆盖视为零。任一回执不完整、来源版本不同、日期未知或错期均拒绝整份。

限来源责任人已发布且可复核的不可变批次。以实例、连接、对象、区域、来源时区、读取版本和批次绑定两期逐日清单。每日期望恰一条，记录完成或核准非营业、业务截止、签发主体与更正版本。逐日记录和业务行同版，按同一受控读取得到三块。回执组持久绑定清单摘要、来源版本及各块映射，签发、确认与复访复核该版仍可信。更正使旧证明失效时冻结关联对象，禁止用新批次覆盖原报告。缺日、重复、跨版、未完成或责任人未知拒签。仅提供最后更新时间、种子文件或查询事务不足以证明业务已完成。未找到合格来源时只演示带标识的样例。

来源清单须逐日覆盖两期，按来源时区标明完成或核准非营业日、读取版本、完成批次及业务截止。展示起止日与业务截止分别保留。演示行序批号、最大订单日期和采集时钟均不能代替完整性依据。总计无维度，分类仅 category，按稳定分类键排序，类别或金额、订单键为空且无已核定规则则整组拒绝。零行须保留列、原范围和独立完成依据。七列是示例最小依赖，若计划实际读取额外行键或关联列，须纳入作者与接收策略的血缘核验。

### 线格式 v1

以下 JSON Schema 同时定义内部 receipt 与可呈现 envelope，按消息类型选对应分支。生产者须拒绝未声明字段、重复键和不匹配的行长或类型。数组按原序保存。摘要由服务端对规范化 JSON（RFC 8785，UTF-8）计算 SHA-256，输出小写十六进制。结果摘要覆盖类型、值、顺序、覆盖与批次。内容摘要覆盖去除 contentDigest 的信封、规范化标题、静态配置、模板结构与槽位语义、空资源数组、三份结果摘要、期间及最终显示内容。候选创建时固定快照号和时间，预演到提交不重生成。摘要一致仍须核验当前权威。

```json
{
  "$schema":"https://json-schema.org/draft/2020-12/schema",
  "oneOf":[{"$ref":"#/$defs/receipt"},{"$ref":"#/$defs/envelope"}],
  "$defs":{
    "id":{"type":"string","minLength":1,"maxLength":128},
    "hash":{"type":"string","pattern":"^[0-9a-f]{64}$"},
    "time":{"type":"string","format":"date-time","pattern":"Z$"},
    "ids":{"type":"array","items":{"$ref":"#/$defs/id"},"minItems":1,"uniqueItems":true},
    "coverage":{"type":"array","uniqueItems":true,"items":{"type":"array","items":{"type":"string"}}},
    "receipt":{
      "type":"object","additionalProperties":false,
      "required":["query_receipt_id","instance","author_uid","binding_id","binding_epoch","agent_id","object_generation","credential_epoch","role_id","connection","read_version","batch_id","source_columns","row_scope_ref","policy_epoch","grain","dimensions","coverage","business_as_of","result_digest","issued_at","expires_at"],
      "properties":{
        "query_receipt_id":{"$ref":"#/$defs/id"},"instance":{"$ref":"#/$defs/id"},"author_uid":{"$ref":"#/$defs/id"},
        "binding_id":{"$ref":"#/$defs/id"},"binding_epoch":{"type":"integer","minimum":1},
        "agent_id":{"$ref":"#/$defs/id"},"object_generation":{"$ref":"#/$defs/id"},
        "credential_epoch":{"$ref":"#/$defs/id"},"role_id":{"$ref":"#/$defs/id"},"connection":{"$ref":"#/$defs/id"},
        "read_version":{"$ref":"#/$defs/id"},"batch_id":{"$ref":"#/$defs/id"},
        "source_columns":{"$ref":"#/$defs/ids"},"row_scope_ref":{"$ref":"#/$defs/id"},
        "policy_epoch":{"type":"integer","minimum":1},"grain":{"$ref":"#/$defs/ids"},
        "dimensions":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/id"}},
        "coverage":{"$ref":"#/$defs/coverage"},"business_as_of":{"type":["string","null"],"format":"date"},
        "result_digest":{"$ref":"#/$defs/hash"},"issued_at":{"$ref":"#/$defs/time"},"expires_at":{"$ref":"#/$defs/time"}
      }
    },
    "column":{
      "type":"object","additionalProperties":false,"required":["name","dataType","label"],
      "properties":{"name":{"$ref":"#/$defs/id"},"dataType":{"enum":["string","boolean","decimal","integer","date","timestamp"]},"label":{"type":"string"}}
    },
    "module":{
      "type":"object","additionalProperties":false,
      "required":["datasetKey","batchId","columns","rows","rowCount","businessAsOf","asOfStatus","completeness","missingNote","coverageTuples"],
      "properties":{
        "datasetKey":{"$ref":"#/$defs/id"},"batchId":{"anyOf":[{"$ref":"#/$defs/id"},{"type":"null"}]},
        "columns":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/column"}},
        "rows":{"type":"array","maxItems":5000,"items":{"type":"array","items":{"type":["string","boolean","null"]}}},
        "rowCount":{"type":"integer","minimum":0,"maximum":5000},
        "businessAsOf":{"type":["string","null"],"format":"date"},"asOfStatus":{"enum":["known","unknown"]},
        "completeness":{"enum":["complete","partial_missing"]},"missingNote":{"type":["string","null"]},
        "coverageTuples":{"$ref":"#/$defs/coverage"}
      }
    },
    "envelope":{
      "type":"object","additionalProperties":false,
      "required":["contractVersion","snapshotId","contentDigest","mode","capturedAt","analysisAuthoredAt","modules"],
      "properties":{
        "contractVersion":{"const":"v1"},"snapshotId":{"$ref":"#/$defs/id"},"contentDigest":{"$ref":"#/$defs/hash"},
        "mode":{"const":"fixed_snapshot"},"capturedAt":{"$ref":"#/$defs/time"},"analysisAuthoredAt":{"$ref":"#/$defs/time"},
        "modules":{"type":"array","minItems":1,"maxItems":10,"items":{"$ref":"#/$defs/module"}}
      }
    }
  }
}
```

补充语义校验：每个 datasetKey 和模块内列名唯一，rowCount 等于行数，行按 columns 顺序，整数和十进制以十进制字符串传输，日期 YYYY-MM-DD，时间戳 UTC。coverageTuples 的顺序与受控绑定 dimensions 相同，长度与维度数相同。无筛选维度时全量已覆盖为 `[[]]`。必需块须 complete、known、有 batchId 和业务日。静态版拒绝 unknown、partial_missing、空批号和空回执。row_scope_ref 必须能解析到同代不可变范围描述，包含地域、业务日、来源关系和授权依据。固化快照时独立保留完整描述、列血缘与派生规则，不能依赖已过期回执反查。

静态版在通用 v1 结构校验后再收紧。只接收以下三个 required=true 的块，额外模块拒绝。每块均保留独立 batchId、businessAsOf 和同版证明。

| dataset_key | dimensions | columns（顺序固定） | 语义 |
|---|---|---|---|
| current | [] | sales, profit, orders | 本期总计 |
| previous | [] | sales, profit, orders | 上期总计 |
| categories | [category] | category, sales, profit, orders | 本期逐分类 |

orders 为去重订单数。period 是平台生成的期间说明，不能作第四个块。举例见[A1 夹具](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/fixtures.md#demo)。

<a id="authoring"></a>
## 3. 普通 HTML 与发布

### 模板判定

1. 仅接收[静态子集](#lite)。先验预算、编码和单根结构，拒绝重复属性、解析歧义、非白名单节点、资源和样式。保留作者在允许范围内的配色与布局。
2. 解析到受限结构，逐块核对标题、槽位与可见性。平台按批准列和固定期界生成指标与表格。仅从核准结构重新生成待展示内容，拒绝直接透传原文。对同义输入的规范化、序列化复核及极限版式须另行举证。
3. 预览、确认、复访、分享均核对静态配置及同一内容摘要。无图表库、地图、动作语句或脚本运行入口。超范围时保留本地文件，拒绝发布，禁止静默删改后代为确认。

静态子集先按原始 UTF-8 计长度及解析树计数。拒绝解析歧义、重复声明和未支持结构。四块中每个标题和槽必须是同一父节点下仅有的两个元素子节点，标题在前。period 配 h1 销售概览，另三槽依次对应 h2 本期、上期、商品分类。合法容器之间可以调换位置，按键绑定。移除结构缩进与 CSS 分隔符周围空白，保留样式顺序及文字语义，显式闭合，重新解析后结构须稳定。规范化前后与输出分别计算摘要。字号范围只作初筛。依[颜色规范](../../webui/docs/design-system/01-foundations-color.md)核对最终前景和有效底色，正文对比度至少 4.5∶1。标题、数字和表格均须核对遮挡、溢出及可辨性。

### 两工具消息与重试

所有未标可选字段必填，未列字段拒绝。ID 为实例内不透明非空字符串。请求体按包含 MCP 外层及转义后的 UTF-8 字节计。模板另按解码后字节计。服务端从当前身份推导归属。

| 操作 | 业务输入 | 正式结果 |
|---|---|---|
| gov_app_apply | title、template_html、analysis_authored_at、template_profile=static_html_v1、assets=[]、bindings 数组（dataset_key、required 布尔、query_receipt_id、columns 名称数组、dimensions 有序数组） | draft_id、content_digest、expires_at、state=draft |
| gov_app_publish | action=request_personal_confirmation、draft_id、content_digest | slug、personal_url、expires_at、state=pending。返回同一站内书签，提示本人确认 |
| 本人 confirm | slug、expected_version、content_digest、operation_id | state=active、snapshot_id、version、effective_at 与原书签 |

两工具缺省 dry_run=true。预演返回 operation_id、classification、blockers、supported_actions，通过才含 plan_id、confirm_digest、expires_at。正式提交重送原业务输入并附 dry_run=false、plan_id、confirm_digest、idempotency_key，响应含 operation_id。计划 15 分钟且不超过候选或最早回执期限。规范化请求指纹排除幂等键和 dry_run，绑定动作、参数、依赖和版本。拒绝码沿用 A1 §3，附 reason、next_step、operation_id，无原文。原键重查先验证现权，参数不同返回冲突。已消费计划和过期计划不可新提交，操作回执至少留 24 小时，回执过期不能再用原计划创建。

正式调用时，前一步只传不可变引用，后一步须独立预演。下面用符号代替服务端 ID 和摘要，不能拿示例值直接提交。标题“销售概览”为通用词表示例。

```json
{
  "apply_preview":{
  "title": "销售概览",
  "template_profile": "static_html_v1",
  "template_html": "<main><style>.report{display:block}</style><header><h1>销售概览</h1><div data-slot=\"period\"></div></header><section class=\"report\"><h2>本期</h2><div data-slot=\"current\"></div></section><section class=\"report\"><h2>上期</h2><div data-slot=\"previous\"></div></section><section class=\"report\"><h2>商品分类</h2><div data-slot=\"categories\"></div></section></main>",
  "analysis_authored_at": "2026-12-31T00:59:00Z",
  "assets": [],
  "bindings": [
    {
      "dataset_key": "current",
      "required": true,
      "query_receipt_id": "R1",
      "columns": [
        "sales",
        "profit",
        "orders"
      ],
      "dimensions": []
    },
    {
      "dataset_key": "previous",
      "required": true,
      "query_receipt_id": "R2",
      "columns": [
        "sales",
        "profit",
        "orders"
      ],
      "dimensions": []
    },
    {
      "dataset_key": "categories",
      "required": true,
      "query_receipt_id": "R3",
      "columns": [
        "category",
        "sales",
        "profit",
        "orders"
      ],
      "dimensions": [
        "category"
      ]
    }
  ]
},
  "apply_commit_extra":{"dry_run":false,"plan_id":"P1","confirm_digest":"H1","idempotency_key":"K1"},
  "publish_preview":{"action":"request_personal_confirmation","draft_id":"D1","content_digest":"C1"},
  "publish_commit_extra":{"dry_run":false,"plan_id":"P2","confirm_digest":"H2","idempotency_key":"K2"},
  "confirm":{"slug":"S1","expected_version":2,"content_digest":"C1","operation_id":"K3"}
}
```

两个 preview 分别表示业务参数，正式请求在原业务参数上合并同名前缀的 commit_extra 字段。D1、C1 来自 apply 提交结果，S1 和预期版本来自 publish 提交及本人页面当前状态。apply 与 publish 不能复用计划。资源列表必须为空。

| 状态 | 允许动作 | 禁止及终态 |
|---|---|---|
| draft | 原绑定提交一次 publish，放弃可等待到期清理 | 无书签、预览、分享。过期或失权封存 |
| pending | 本人隔离预览、确认、停止或删除 | 预览不激活，无分享。自草稿首次落盘起累计最长 24 小时且不超过最早回执期限 |
| active | 本人复访、停止、删除。B1-a 可另行申请 | 无覆盖更新，无二次激活 |
| stopped | 有效本人仅查最小删除状态与删除 | 不可恢复、查看或分享 |
| deleted、expired 或失权封存 | 仅受权的最小操作状态及后台清理 | 禁止复活。新建须新对象、新链接、新批准 |

确认、停止、删除按报告版本串行。若停止先成功，迟到确认不得激活。若确认先成功，旧版本停止返回冲突并展示最新影响，允许本人重新止损。上游强制失效不依赖用户刷新版本。

<a id="sessions"></a>
## 4. 同一书签、不同会话

### 路由和请求

本节仅定义精确组合，路径里的变量不是授权依据。`/apps` 与 `/apps/:slug` 在管理框架之外进入可信外层。首次仅呈现无对象信息的身份选择或登录页。双会话必须显式选择，切换先清除画面和未完成请求。未获准时禁止自动试另一个身份。返回地址必须是同站、规范化的原路径，不携带凭据。原管理与 MCP 路由保持原认证规则。

| 浏览器动作 | 精确方法与路径（省略 /api） | 唯一身份 |
|---|---|---|
| 激活、登录、注销及状态 | POST `{author,reader}/auth/{activate,login,logout}`，GET 相应 auth/status。仅展开这八个组合 | 各自一次性凭据或对应会话，不继承管理身份 |
| 查验或决定本次取数 | POST viewer/intents/inspect、viewer/intents/decision | author 本人，按 §2 核验 |
| 个人列表、预览、读取及续期 | GET viewer/apps、viewer/apps/:slug/bundle、viewer/apps/:slug/lease | author，pending 仅本人预览 |
| 确认、停止、删除 | POST viewer/apps/:slug/actions | author 本人，动作、操作号和预期版本，确认另验内容摘要 |
| 申请、撤回 | GET author/apps/:slug/shares、POST author/apps/:slug/shares/actions | author 本人，B1-a 开启时可用 |
| 收件列表、读取及续期 | GET reader/apps、reader/apps/:slug/bundle、reader/apps/:slug/lease | reader 本人且获批，列表仅当前有效项 |
| 账号预配与治理审批 | POST admin/roles/:roleId/app-hosting/actions，GET admin/roles/:roleId/shares，POST admin/roles/:roleId/shares/actions | 当前 Owner 按角色与对象复验，有治理权不含正文读权 |

独立会话名与服务端命名空间分离。Cookie 仅 HTTPS、HttpOnly、SameSite=Lax，绑定实例、身份类型、UID 和会话代次。登录及激活轮换会话标识，激活码独立渠道发送，15 分钟单次原子消费，限流并统一错误。空闲 8 小时、绝对 12 小时。仅用户实际操作可刷新空闲时刻，心跳不能延长。变更要求同站来源和对应会话 CSRF 校验，激活与登录绑定一次性预登录挑战。仅精确方法走独立身份分派，不泛化公开路径。返回 private, no-store，不经共享缓存，禁止服务工作线程离线复用。

受保护端点未登录或会话失效 401，明确拒绝或未知对象统一 404，来源校验失败 403。合法用户空列表返回 200 空集合。冲突 409、体积 413、限流 429、权威不可判 503。不以失败响应泄露标题、正文、名单或可探测的对象差异。仅 B1-a 关闭或故障时，A1 单独可用。A1 关闭、open、缺可信 HTTPS 或作者权威不可用时停止依赖其资格的分享，保留既有问数和独立清理。

### 隔离边界

外层保留身份、操作、可信日期和停显提示，先核验版本和许可。按[静态子集](#lite)将转义填槽后的文档装入空权限 sandbox 的 srcdoc。无同源权限，禁止内容侧脚本、外联、表单、嵌套、导航与持久化。外层独立维持授权与卸载，不接受内容侧自报成功。

全局安全头保持原有约束。装配证明应覆盖受控结构、同摘要、槽值和目标策略下的实际可读性。仅 load 不足以放行。若无法在空权限下给出可靠就绪判据，保持遮挡并停止准入。

外层初始即隐藏。先验目标内容摘要、静态配置和本次装配编号，装入后再次核对同一编号、摘要、当前授权代次及有效期。过期、装配更换、失焦恢复或明确失权的旧结果不能再揭示。截止从本次装配开始，不因返回 load、重试或换请求续时。未就绪时仍可从外层关闭。

可信生成端从核验后的固定结构和最终槽值构建不可见、不可交互的测量副本，仅由平台创建白名单节点、文本及固定样式。禁止在可信页注入作者 HTML 或 CSS。按实际内容区、遮挡范围、字体和缩放逐段检查所有文字含尾注、日期的配色及行框。禁止裁剪、越界、遮挡、文字重叠及未解释的缺字。可按固定规则换行后重验。平台测量与隔离输出须来自同一规范描述，绑定摘要、静态配置、装配号和环境。失败、超预算或无法证明等价就卸载，测量副本随即清除。不得借产品页读取空权限子页 DOM。测试驱动只作独立对照。

实际失焦、隐藏、离开、断联、布局环境改变时先遮挡、废弃旧装配号，清除旧正文。恢复首帧仍遮挡，重新聚焦且可见后重核当前资格，重新装配并在揭示前复核。须区分页内焦点和真正离开，单靠 visibilitychange 或外层 blur 都可能漏报。静态候选由可信页承接指针与顺序焦点，只读隔离区不接收鼠标和 Tab。点击内容仍可读，离开后必须遮挡。若影响选字、键盘阅读或辅助技术，须先给出等价的可访问路径并复评。恢复首帧、休眠、往返缓存与极限数据仍须扩验。

<a id="acceptance"></a>
## 5. B1-a 的接收资格、审批与撤回

### 三个独立判断

1. **身份**。viewer_uid 代表当前已核验的有效账号，未激活、停用或同名替换均不可读。
2. **整份接收资格**。Owner 在现有角色详情中维护独立策略。它只允许接收固定成果，不写入查询工具权限，不赋予管理能力。
3. **实名授权**。必须有独立 Owner 对同一份报告、同一收件人及期限的明确决定。身份与接收资格齐全仍须等待批准。原链接本身不产生读权。

| 服务端记录 | 必备字段与约束 |
|---|---|
| 接收策略 | instance、policy_id、version、status、publisher_binding、viewer_uid、viewer_epoch、connection、sources、scope、valid_from、valid_until、max_grant_ttl。sources 按稳定来源标识列出准入列与派生输入，不可通配 |
| 报告分享配置 | report_id、share_epoch、max_recipients、policy_set_version、allowed_viewers。人数上限为 Owner 显式值与实例预算较小者。未配置或零即拒绝新增 |
| 申请 | request_id、申请人、目标 UID、申请截止、期望授权截止、冻结依据、candidate_digest、version、state、operation_id |
| 授权 | grant_id、request_id、report_id、viewer_uid、viewer_epoch、recipient_epoch、share_epoch、policy_id 及版本、审批人及资格版本、approved_at、expires_at、state、终止原因 |

冻结依据由 A1 在服务端重取：实例、报告号、active 状态及版本、作者绑定与代次、快照号、内容与静态配置摘要、不可变来源描述及授权水位。另绑定双方人员关系版本、接收策略、名单上限与收件代次。A1 只提供当前判定和失效事件，不提供客户端可持有的读权。审批摘要为上述冻结依据、受众、申请动作和期限的规范化摘要。审批页面显示脱敏报告号、业务范围、来源分类、覆盖日期与范围、依赖版本、具体收件人、截止与影响，不提供正文或原始业务明细。

### 范围包含关系

本版限定一个连接、可枚举的完整地域集合及闭合业务日期区间。每一来源、表列、行范围、关联输入、聚合或派生输入以及交付给终端的隐藏内容，必须在同一有效策略下被覆盖。以授权约束和查询血缘的保守上界为准，不能从结果恰好没有某地记录推断该地被排除。策略行范围按稳定地域码集合包含、日期区间包含和准入列集合包含核对。其他动态谓词或缺失依据无法证明时拒绝。不得用多角色拼接、页面筛选、作者保证、空集或默认值补齐。A1 自用可以继续时不牵连本人。

| 实例 | 判定 |
|---|---|
| B、D 均有华东全部来源与列，策略覆盖两期 | 可分别申请，逐人批准。未批准者不可读 |
| C 不在名单，E 仅杭州，或仅准当期但报告含比较期 | 分别拒绝，仅展示分类汇总也不缩小审核范围 |
| O 只有治理权，A 有查询权 | O 只能查审批依据。A 的查询资格不能传给 B |
| 一人分属两个角色，各自只覆盖部分列 | 无完整分支，拒绝 |

### 接口与并发

服务端仅接受单目标。新增申请和扩权治理动作先预演取得预览摘要与版本，提交附 action、operation_id、expected_version、preview_digest。预演通过同一 POST 加 dry_run=true，不创建申请或授权。只读状态接口按操作号查询已获准查看的当前结果。撤回和取消可直接提交，不要求 preview_digest，不依赖完整业务载荷或审批服务可用，核实止损资格及目标代次即可执行，禁止误撤新授权。

| 动作 | 额外输入 | 成功结果与失败处理 |
|---|---|---|
| request | viewer_uid、requested_until | pending、request_id、candidate_digest、version、expires_at。重复待批或已有授权返回 409 |
| approve / reject | request_id、candidate_digest，拒绝附原因类别 | approved 与唯一 grant_id 或 rejected。无资格拒绝，审批依据变化使候选失效，截止后 expired |
| cancel | request_id 及待批版本 | cancelled。已批准时提示改用撤回，不伪报取消成功 |
| revoke / revoke_all | 指定收件人及当前收件代次，或整份分享代次 | 返回影响数、有效代次与生效时间，连同目标待批项一并失效 |
| 预配、停用、重置、修改策略 | 核验引用、目标 UID 和对应身份或策略版本，缩减人数须列保留集合 | 返回影响摘要与新版本，激活秘密不经报告或日志返回 |

请求示例按一个收件人 B 展示。作者经本人分支预演并提交 request，Owner 经管理分支重新读取候选及预演后提交 approve。两次预演摘要不可互换。撤回针对报告与收件代次，不接受客户端自报人员关系、覆盖范围或审批资格。

```json
{
  "request":{"action":"request","viewer_uid":"B","requested_until":"2027-01-03T02:00:00Z","expected_version":3,"preview_digest":"X1","operation_id":"O1","dry_run":false},
  "approve":{"action":"approve","request_id":"Q1","candidate_digest":"Y1","expected_version":1,"preview_digest":"X2","operation_id":"O2","dry_run":false},
  "revoke":{"action":"revoke","viewer_uid":"B","recipient_epoch":1,"expected_version":1,"operation_id":"O3","dry_run":false}
}
```

request 的预期版本指报告，approve、reject、cancel 指申请，revoke 指当前收件授权版本，revoke_all 指整份分享版本。预演不写业务对象，提交动作须显式 dry_run=false。成功统一返回 operation_id、state、version 及动作特有字段。失败返回 code、reason、next_step、operation_id。可见对象的范围缺口为 share_scope_unproven，人数上限为 share_limit，过期候选为 share_expired，竞争冲突为 share_conflict，均须重新预览或更换合格对象。权威不明为 share_authority_unavailable。对无权主体一律采用 §4 的统一外观。

同键同参只返回当前可见操作状态，同键异参 409。申请有效至创建后 24 小时、策略截止、请求截止中的最早时刻。批准后的期限取请求截止、批准时刻加 max_grant_ttl 及策略截止的最小值。服务端按 UTC 判断，到达截止即失效。未生效、不可证明或已结束的区间拒绝。

O 必须当前有效、独立于 A 和收件人，三方人员映射必须可区分。一个独立 Owner 足够。缺合格 Owner 时保留 A1。待批时原审批人失权不得批准，其他合格 Owner 必须重新预览。已生效授权记录审批当时的资格事实，单纯审批岗位交接不自动移交治理权限或追溯作废历史合法决定。若人员证明有误、同人冲突或据以审批的权威事实被撤销，则立即冻结受影响授权，重新核实后另批。

| 竞争或变更 | 在同一报告写锁内的结果 |
|---|---|
| 同人重复核准或两人争最后名额 | 每申请至多一条授权，按实例、报告和 person_ref 互斥，待批或有效二选一，跨账号共用同一席位约束。先排除已到期项再计数，先提交者成功，另一方冲突，不覆盖 |
| 取消与批准交错 | 先取消则旧批准失败。先批准则取消冲突，允许即时撤回。撤回先推进代次，旧批准不得复活 |
| 撤 B 与批 D | recipient_epoch 按报告与查看人独立维护，B 的变化不使 D 失效。全部撤回或停用分享推进 share_epoch，废止全份待批与授权 |
| 审批时来源、人员、策略、内容或上限变化 | 先检查权威再原子提交。旧候选不得沿用。已批准者逐人重验，缩小范围立即撤销不再覆盖者，不能确定保留集合则冻结相应分享 |
| 停用、到期或恢复资格 | active → revoked / expired，终态不可逆。重新申请使用新代次，不借旧审批或重放返回正文 |

<a id="recovery"></a>
## 6. 持久化、失效与恢复

### 写入与可见性

沿用 A1 控制库和按报告独立保存的文件。授权配置走现有治理提交与 WAL，托管库不取代当前权限。权威记录变更与本地文件不假设共用数据库事务。

| 记录 | 最低约束 |
|---|---|
| report、snapshot、lineage | report_id、slug 分别唯一且不复用，每报告一份不可变快照，来源标识与权限代次可反查回执、草稿、待确认件和正式件。状态变更必须匹配原 version |
| plan、receipt、operation | 计划号单次消费，查询回执按主体、绑定和到期时间索引。操作按实例、主体及代次、动作、目标和键唯一，创建时目标用绑定及候选号 |
| policy、request、grant | 仅 B1-a 增加。授权关联唯一申请，按实例、报告及 person_ref 在待批和有效两态合并互斥，实际读权限于获批 UID 及其代次，读路径实时校验当前身份、策略、代次、到期与 A1 资格 |
| denial、cleanup、event | 拒绝水位单调推进，清理按撤销事件和对象去重，记录原始生效时刻、截止、尝试、失败类别与复核回执。审计与业务提交同事务 |

取数已消费后，成稿创建先写不可见暂存，校验长度和摘要后原子改名，再锁内核实当前权威、消费计划、写元数据、回执及审计，事务提交后才交付。中断前未引用文件由回收任务处理。提交成功但响应中断，按原号读取，禁止生成第二份。引用文件缺失、校验失败时封存单份，其他对象继续。

独立名册责任人核定不可回收人员号、关联版本、证据及更正生效时刻。涉及 A、B 或 O 的历史归属更正，先冻结受影响申请与授权，废弃旧映射，重验后另批，不迁移给新账号。O 仅岗位交接时禁止旧 O 新决定，保留历史合法批准，待批交现任复核。无法区分时冻结受影响范围。

指定来源或绑定的治理写服务、单人授权库分别负责其变更的 T0。先持久登记拒绝并关闭受影响输出，再提交权威变更。每个发放进程均须确认切断，协调者持久汇总后方可回报完成。无法确认则保持拒绝，返回待核实，按原操作号续办。外部失效无法同步观察时关闭对应能力。运维须在整卷恢复域外保管实例、最新提交序号、代次、撤销事件与清理待办。部署入口在启动及切换前核验最低读写版本与连续性，无法证明则在进程外阻止旧版挂载及对外服务。仅有本库连续序号不足以恢复。

B1-a 在托管控制库用一条人员占席记录串联申请与授权。实例、报告、person_ref 在待批和有效状态合并唯一。待批防同人重复，不占有效人数。批准事务在报告锁内重验名册、上限及版本，将同一占席从待批转为有效，关联唯一授权。拒绝、取消、撤销或到期按版本释放，旧号不迁移给新账号。并发冲突重读原操作，不靠跨表分别唯一推断互斥。

恢复在打开任何列表和正文前核验实例代次、库格式、独立于备份的当前权威头及连续撤销序号。旧程序不能识别新格式或无法读取当前头时禁止开放托管，保留旧问数。范围不明则全托管冻结。无连续性依据时按恢复矩阵废弃旧载荷并以现权另建。独立头的存放、更新责任与整卷回退识别仍需验证，模型中给定的序号不能替代。

### 失效先于成功回执

- 拟按实例授权水位 → 报告 → 收件人顺序协调变更。治理写入在对外可见前先关闭受影响的发放入口，持久化拒绝意图和新代次，拦截新读与在途后续块，再发布权威变更并完成本地失效。按原操作号落事件、待办和确认。任一步不确定保持受影响范围拒绝，不能回退到旧许可。外部变更若不能同步观察，不能仅靠轮询证明即时失效，该接点须退回设计。
- T0 是权威撤销生效时刻。审批、列表、预览、载荷、租约与操作重放共用屏障。发送首字节和每个后续块前，在屏障内核验仍有效且代次未变，再交给传输层。撤权关闭继续提交的通道并取消未发送缓冲，确认前等待在途处理完成。已不可撤回的传输字节、用户截图与复制内容无法追回。区分最后一次服务端输出、客户端到达、页面停显和撤权确认时刻。
- 本人停止或来源失权，A1 即时阻断，按血缘发出带 event_id、scope、object_id、epoch、effective_at、reason 的持久事件。B1-a 同步受 A1 屏障约束，异步消费仅用于终止记录与清理。重复事件幂等，乱序不降低代次，缺序冻结受影响分支并补齐。单人撤回只清该人的访问缓存和在读许可，保留原快照、A 和 D。全部撤分享不删除 A1。
- 每分钟补查遗漏和到期。来源失权、停止、删除、过期从原生效时刻计 10 分钟，清除受影响在线回执、暂存、草稿、快照、派生缓存并复核。缺访问、重启或重授均不重置截止。重试须保留原截止，到时未完成记失败并告警，继续清理。共享平台资源单独管理，不能误删未失权报告的依赖。

### 可信外层时钟

| 事件 | 决策与判据 |
|---|---|
| 首次加载 | 先隐藏，完整核验后才向新实例交付。租约包含 checkedAt、对象及会话版本、授权代次、摘要和最早已知截止。返回的是相同内容才可续期 |
| 正常前台 | 从最近成功检查起 20 秒发起复核，5 秒超时。明确失权立即销毁，正常在线前台从 T0 至停显逐次 ≤30 秒。已知失权不能改列网络失败 |
| 不可达、超时或无有效回执 | 检测到即警示，无法确认现权先遮挡，距上次成功核权最多 60 秒销毁。取已知授权、会话到期和该截止中的最早者。失败不续期。权威明确不可用的 503 立即停止敏感展示 |
| 时间与乱序 | 用请求发出时的单调时钟作保守起点，服务端时间差换算剩余有效期。已知截止优先。只接收当前实例最新未超时序号，旧代次、旧摘要或迟到结果无效。时钟连续性不可证明即隐藏并重验 |
| 后退、切页、休眠、恢复 | 离开先隐藏并废弃通道，恢复首帧不可见旧数字，重取有效许可后重装。注销、切换身份和到期不等待下一次轮询 |
| 装配未就绪 | 初始遮挡，错误立即卸载，连续 10 秒仍未就绪即卸载。外层不可操作即失败，不要求内层脚本心跳 |

### 恢复矩阵

备份外连续性依据候选为由运维单独保管、脱离托管业务备份回滚域的实例标识、权威提交序列、撤销代次与待清理记录。正常提交关联同一操作号，先持久化止损意图再确认完成。恢复须能读到原实例最新连续记录并与当前治理、绑定和来源逐项核对。仅有同一卷的历史副本不构成独立依据。M0 核定保管位置、写入顺序、可用性及容量。没有可靠依据时走下表保守路径，不能以历史审计推断授权。

| 中断点 | 重启或回退结果 |
|---|---|
| 文件已就位、事务未提交 | 从未可见，按未引用对象清理。提交后未确认按原操作号查结果 |
| 拒绝已写、状态未同步或清理中断 | 先拒绝，按原 T0 续办。未决范围不得开放 |
| 审计写失败或磁盘满 | 拒绝新增和敏感交付，撤销优先使用预留通道。无法持久化止损则冻结对应交付并告警，不返回虚假成功，恢复后先补齐撤销及审计 |
| 旧备份且权威连续 | 冻结、重放、核验来源和当前许可、核对文件及清理回执。废除旧会话和未消费计划，逐份恢复仍有效作者对象。分享仅在完整证明仍有效时重新开放 |
| 水位中断、全库回退或旧版本不认字段 | 隔离受影响数据，无法证明则废弃旧载荷与授权，按当前权限另建、另批。禁止旧版写回覆盖或直接供读 |

必要审计涵盖预配与身份变化、首写、生成、预演、提交、确认、读取和拒绝、审批、失效、清理、恢复。保存时间、动作、匿名化主体与对象、版本、操作号、结果与原因类别。最小化保留操作回执，禁止正文、凭据、行值、原始名单和 SQL。撤销依据未完成连续性核对前不得随业务清理删除。

### 资源与降级

以下为 S1 候选上限，需按 M0 证据复核。单实例 2C/4Gi、lean 小夹具、复用隔离命名卷。模板 ≤16 KiB 且 ≤100 元素，完整请求不超过实际代理上限（默认 1 MiB）。单份解压信封 ≤5 MiB，每模块 ≤5000 行，1～10 模块。构建并发 2、正文读取并发 4 由两项共用。按上限仅 6 份信封就有 30 MiB 原始数据，需另计序列化、渲染与临时副本，不据此承诺内存达标。最多 200 份未清理对象，在线受控文件及临时结果合计 ≤2 GiB，磁盘剩余低于 512 MiB 停止新增。

B1-a 候选预算为单实例 200 个有效查看账号、单报告 20 名有效收件人、每报告 20 个待批申请，全实例待批 200，按各限制先到者拒绝。预演不占名额，正式提交事务内重算。Demo 夹具 Owner 上限另设 2 人。超限返回可重试原因，不加队列无限等待，不降低原查询预算。普通读取槽耗尽不挤占核权、撤销和清理，若保留能力无法维持则暂停新增与敏感交付。

[验收](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md)记录纯 MCP 同身份、同题、同夹具及缓存条件的前中后各至少 10 次对照。非预期错误必须为零。性能变化、调用放大与资源峰值分列，阈值待实际基线复核。共享缓存、调度、执行引擎、授权热路径或跨请求放大改动，按适用范围升级专项 MIP。

## 尚待验证

S1 待补证项见[范围复核](../reviews/2027-01-01-req0373-static-scope-review.md)。[第一轮评审](../reviews/2027-01-01-req0373-demo-m0-round1-review.md)与 Lite 实验保留原判定。图表联动、脚本装配与 J18 动作签认转入 A3，未获验收。两份 Spec 仍需分别完成交互六问和独立终审。
