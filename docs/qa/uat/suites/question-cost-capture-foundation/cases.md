# REQ-0257 — QCF-v043 用例

关联：[suite](suite.md) · [fixtures](fixtures.md) · [Spec SC-01–13](../../../../specs/lucy-20261212-question-cost-capture-foundation-spec.md)。v1.0；原01–10及四处修正保留，追加11–13。2026-12-16 跑次结果 **BLOCKED**，详见 [runs/2026-12-16-cursor-qcf-v043.md](runs/2026-12-16-cursor-qcf-v043.md)；本地单测不是本套件跑次。`QCF-R0`为前置门，不另增产品SC。

## QCF-R0 — 精确输入与隔离就绪

核对prepare manifest的源码基线、候选、授权引用、compose文件、显式项目名、独立端口／卷和owner。生成fixture／oracle／候选镜像后冻结resolved manifest；runner仅引用resolved，不要求输入包含未来执行结果。`profile=v043`、`resultSlot=QCF-v043`、caseSet＝R0＋01–13；缺必做、重复ID、未知case或摘要不符均拒绝执行。

用运行时只读核对确认 MCP 地址、进程／实例标识、权限与隔离目标。保存 baseline／candidate 同形比较指纹、内部 writer 就绪证明、故障点清单及其撤销方法；当前未交付的脚本或内部钩子不能凭文档名通过。缺项记 BLOCKED；不得启动共享 demo 覆盖它。

## QCF-01 — 三种字节观察边界与无值采集（SC-01）

1. 内存构造 ASCII／中文／emoji／换行与需掩码凭据的合成请求，另有 question／followUp 与截断阈值两侧参数。请求包、执行参数与响应缓冲件各自按冻结边界生成独立 metadata oracle。
2. 逐路比对：`requestEnvelopeBytes` 等于已接受 admitted.body 的 byteLength；拒绝／未接受的完整上传不能冒充该值。`executionArgsBytes` 等于既有编码器的掩码后 canonical、截断前 originalBytes；不与原始参数 wire bytes 比较，不新增第二次序列化计量。
3. `responsePreparedBytes` 仅等于实际观察的 ResponseGate summary.bytes，`preparedBoundary=handler_buffer`；构造 gate 改发／连接关闭，仍不得称最终 socket 或 delivered bytes；未到观察点必须 null＋not_observed。
4. 独立 UTF-8 primitive 金样应为9B（fixtures 说明），不可用字符数代替。检查新增成本 JSON、导出证据与日志扫描结果：无合成敏感值／原文／结果值，schema_version 正确、JSON ≤8192B；超界不得截半份可解析事实后报完整。

## QCF-02 — 全路径、未知与事务（SC-02）

1. 从既有真实 MCP 入口各触发成功、授权拒绝、预算停止、可达 early return、direct write、准备失败、上游／stream failure；每类核对三种 bytes 的观察点、nullReason 与 endBoundary。已知空集合／空包的真实0与未观察的 null 必须可区分。
2. 既有 legacy 行保持新增字段 NULL，不按 duration／response_bytes 等旧字段猜填；ledger 重建的 duration=0 归 missing／reconstructed，不能算有效0。重启后读取事实仍相同。
3. 在隔离进程注入原审计事务中断，核对成本字段与其父审计记录原子提交／回滚，不留独立半份新事实；失败语义沿用原审计合同。另注入仅成本元数据非法／不可得，按 Spec 记录缺失，不新增业务准入 gate。
4. 每个故障臂后撤销故障，以同一合法身份完成普通纯 MCP 调用；不能只验拒绝／回滚而漏验恢复成交。

## QCF-03 — 重试、重放与 attempt 上限（SC-03）

构造一入口 operation 含两次真正上游尝试（第二次 parent／retryOf 指向第一次）、同 ingress 投影重复重放、以及新入口的真正客户端重试。独立动作账本预先列明 operation、attempt 身份与执行次数。真正执行的尝试计入对应层；同 operation 重放不新增父调用／成本事实。不能仅用 rpc ID 或相同参数把真实重试吞掉。

分别构造0／1／16／17个可观测 attempt，核对完整 attemptCount、最多16项明细、omittedAttemptCount 与 partial；未观测与真实0区分。父调用与子 attempt 的 bytes／duration 不跨层加总，截断后的明细不能冒充完整 attempt 总成本；重放17项场景仍幂等。嵌套父子标识与可选 usage producer 不另添同一份成本。

## QCF-04 — 并发与本地单调时钟（SC-04）

以同一进程的受控单调时钟夹具构造重叠区间：A=[1000,1100]、B=[1020,1060]，局部 duration 为100／40ms；同层 sum=140ms，不得标为用户 wall=140ms。嵌套 B 另属 attempt 层时不能与父 A 叠加成调用层140ms。

对真实进程分别触发 `endBoundary=handler_response_end_return/connection_close/safety_settle` 三种收尾（未观察为null），核对新cost专用同源originMono与首次firstEndMono／boundary锁；第一项是trace hook中gate.end立即返回，不含异步 gate.prepare／fsync／socket finish 时段。end先到后close／safety、close先到后end／safety、safety先到后三种序列均first-wins，后续不换终点／边界。

故意延迟end后的observation／auditMeta／recordAudit，独立锁定的handlerElapsedMs仍不变；不能直接复制稍后finished.durationMs。只读核对旧trace／duration语义不因新cost改写。缺可信起点／终点为null＋原因；调整墙钟而保持单调钟有序，耗时不负、不跨实例拼时钟。受控时钟用于确定性算式，真实进程证据用于证明接线；两者不能互相冒充完整用户等待。

## QCF-05 — 可信身份与问询关联（SC-05）

建立两个 verified 实例／项目／principal、同一 principal 的两个会话和并发问询，另备项目未知、无 inquiry、candidate 归属。按预先冻结的身份／问询动作账本比对保存的关联快照；客户端自报或伪造 context 不获得 verified 身份。未知项目保留 null＋missing，不替换成默认项目。

confirmed／candidate／unassigned 与 source／cohort 分开验证；candidate 不进入可信问询分母。`invocationKind` 逐项覆盖 tools_call／content_read／protocol／other／unknown：tools_call 只认已验 ingress_kind=tools_call 或实际 rpcMethod，event_type=tool_call不能独立证明；resources/read与prompts/get单列content_read。`usageClass` 复用 default_usage／eval_probe／protocol／unknown，probe 必须同时有 eval_mark 与形态，不另造探针名单；legacy 缺 ingressKind 进unknown，不猜成tools_call。

queryGrade沿既有访问等级逐项核对；查数子集计数与全部tools_call计数分别输出，不能以queryGrade数量代填全部工具数。

含无原文纯 MCP、预算继续／自动续档；预算 round/window、session、工具调用、登记问询都不能被轻加工重命名为用户已完成问答数。不得用后续更新的关联覆盖当时快照来凑归属正确。

## QCF-06 — 可选 model final snapshot（SC-06）

通过typed内部fixture使用已许可producer、verified scope及可信工厂在实际调用开始时签发的 `qcfm1:<captureAnchorMs>:<opaqueRef>` 完整key／ctx；body不能指定anchor或用接收now续命。验证完整key≤128 ASCII、anchor规范安全整数、key／anchor／ctx逐字绑定；畸形key返回invalid_model_call_key，anchor或ctx不符返回anchor_context_mismatch，均invalid且不写。

同一key依次revision0首次、revision2更新、同revision2同hash重放、同revision2不同hash冲突、revision1 stale、revision3原子替换。断言当前最终快照唯一、不按revision累加，拒绝／冲突不污染旧值；负revision另归invalid，不能冒充stale。并发相同／不同快照亦遵守同规则，真实模型重试由工厂签发新key。

逐项覆盖 `inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens/reasoningTokens/totalTokens` 的null、合法真实0、缺失原因、非法负值／非安全整数，usageSchemaKey 缺失／未知／包含关系不一致；total不由重叠子类盲加。拒绝 delta、session cumulative、未许可字段、伪造／跨 principal／跨项目 context、未许可 producer；更高revision也不得换主体／项目／operation／问询／provider／model。只存受控 token 元数据，无价／原文／结果内容。

覆盖model行4096 UTF-8B边界、missing原因JSON1024B边界、标识长度上限与批量32／33条，超限invalid且不截断身份；finished_at或captureAnchorMs超过writer当前UTC＋5分钟为invalid_time，非法revision拒绝。并发CAS、写忙／不可用按安全内部结果返回，无无限重试／持久重试队列，也不改原工具结果；重投同键不双计。

在同一短写事务重验真实可见父：声明confirmed且inquiry存活／未过期、身份／会话合法时可保留confirmed，即使access_log尚未异步落盘；只有operation、candidate或无可证明存活inquiry时必须unassigned／inquiry=null，安全operation引用不算已归属父。首次规范化结果冻结，后续父出现也不自动升级，更高revision／重投不换主体／scope／key或关联，hash使用冻结规范化ctx。

推进受控UTC使anchor恰到365天及超过365天，即使PK已清理，原key重投亦expired／retention_expired且不写；保留窗内已有confirmed行的inquiry父被删／已过期，重投或高revision为expired_parent／parent_not_live，不更新／重生。原模型／工具仍正常成交；只承诺保留窗内幂等，不要求永久tombstone或队列。

本臂typed fixture为必做，不依赖生产模型adapter或新HTTP／MCP入口。另以完全无producer的纯MCP路径成交，model值与空表coverage保留unknown，不填0、不为获得model_usage阻断问数，也不把内部合成样本说成生产模型观测。

## QCF-07 — 最低轻加工与可复算性（SC-07）

以固定元数据金样手算每一 source／cohort／可信 inquiry 的集合。单指标四条中有效值10／20／30与一条missing，应得到 count4、valid3、missing1、sum60、min10、max30；全missing组的 sum／min／max 按 Spec 保持未知，不给伪0。真实有效0另组验证。

分别交换 source、legacy／新 schema cohort、confirmed／candidate／unassigned、invocationKind／usageClass、operation／attempt 层、usageSchemaKey；断言不跨组混算或累计父子，不因 join 多 source／attempt 而复制调用。cost_capture_json NULL或重建duration0保留missing／reconstructed，不能进入有效0。重放与 model 高 revision 替换后重算仍与动作账本一致；缺源显示 coverage／missing，model空表coverage为unknown。输出只含本版允许的 count／sum／min／max＋valid／missing，无费用、价格、p95、完整等待、完成问答分母或推断 token。

冻结UTC半开窗与access上界：Lucy仅按access_log.ts筛窗，legacy／重建也入窗但cost为missing；model仅按finished_at，不用observedAt／observed_at或retention_anchor。金样同时构造观察时间入窗而事件列出窗、以及反向组合，独立期望只看指定事件列。读期间并发追加／model修订不破坏同次snapshot；revision更改finished_at只在下一次新snapshot改变窗口集合，新asOf／cohortRef可核对。

source必填且拒绝混合所有来源；缺权限／跨scope、自由cohort／cursor／分页参数均拒绝。独立按规范化query、verified scope、source／schema／boundary及snapshotRef／实际access上界核对派生cohortRef；它只是本次核对引用，不是可复用快照或续取token。

分别构造0／100／101组，含NULL与排序近似键；独立按 `(inquiryKey,association,invocationKind,usageClass,usageSchemaKey,provider,model)` 的SQLite BINARY、NULL先规则列出前100组。SQL取101只用于探界；101组时仅返确定性前100，state=partial、reason=group_limit、coverageComplete=false，count／sum仅描述返回组而非query全合计，无继续键／通用分页，不承诺101组取全。显式按可见可信inquiryKey单组查或缩窗是新请求／新cohortRef，不能无限自动拆窗伪装同一全量结果。coverageComplete=true也不表示底层采集无missing。

另以超过2秒的受控查询验证unavailable，不把半份汇总或no_data当0；不通过全窗JSON拉取、定时物化、长期事务或GET写副作用完成轻加工。

独立metadata金样在同一source／schema／组分别准备2条与1025条、每条待加值为MAX_SAFE_INTEGER=9007199254740991：前者数学sum超JS安全整数，后者还触发SQLite SUM整数溢出。任何聚合越界均整次state=unavailable、reason=numeric_overflow、coverageComplete=false，全部数值结果null，不返回已算部分组；不转REAL、不截断、不只抹溢出字段。expected仅保存安全单值／乘数、精确数学sum的十进制字符串与unavailable断言，不把unsafe数写JSON number。

## QCF-08 — 迁移、持久化与保留期（SC-08）

准备旧 schema 的只读参照及可写独立副本，迁移后验证 nullable additive、旧行NULL、原字段与既有接口兼容；重复迁移、保留卷重启仍一致。不得清库或把旧原文拿来回填成本。

在隔离副本按工厂模型调用开始时固定的captureAnchorMs回填364／365／366天，执行实际保留期清理入口。cost随原父调用／问询整组删除；所有model（含confirmed）retention_anchor逐字对应key／ctx anchor，满365天到期，confirmed还随父问询整组清理。operation只作安全引用，不能另立“仅operation随调用清理”口径；不取首次接收now／producer业务时间／revision更新时间续命。保护期内事实不误删。

构造超过1000行以验证每批≤1000、断点中断／续跑与事务回滚；同时迟到写入／更新归属，验证同owner事务重检、不删本轮新记录、无已删父的已归属孤儿。读出独立预期保留／删除ID清单及计数，核对security.sqlite无本条写入／删除；不保留值内容。同时在 Docker Compose 保留卷实况下验证升级后可兼容回退读旧主表、异常时运维可继续完成既有重启与备份恢复（对应 P3·交付运维面 `↓` 补偿）。

**同候选交叉核对（引用 `G-043-CSCP-C` 三入口淘汰门）**：在 0.43 统一候选执行 [REQ-0133](../../../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) 辅助 trace 容量淘汰三入口（维护 Worker、Proxy lazy purge、统一 retention）时，交叉核对未到期的 `model_usage_facts` 与含 `cost_capture_json` 的 365 天父记录**零误删**，并保留对应维护日志与前后集合差证据（不改变 `G-043-CSCP-C` 原范围，也不构成新增产品 SC）。

冻结ctx→清理父／model→迟到写入的两种oracle必须分开：anchor已满365天，即使PK已删仍expired、不重生；anchor尚未过期但PK已删且无可证明存活父，最多允许新unassigned／inquiry=null，绝不恢复confirmed，不把它冒充永久去重。anchor尚有效、已有confirmed行仍在而父已删／过期为expired_parent。若先写入unassigned后父出现，同rev可replayed、高rev仍unassigned，首次关联不升级；这些安全内部结果均不阻断原模型／工具。

## QCF-09 — 主路径、边界与局部开销（SC-09）

固定同机、同容器资源、同形 lean 请求和权限，分别采集两类不可互代的证据：
1. **采集器局部同步开销**：baseline／candidate 各 300 次，按 Spec 采样边界独立记录新增同步耗时，均值门为 `≤max(1ms, 基线5%)`。保留每次 metadata 样本、样本数及算式；不得换成 p95、网络 RTT 或用户最终答案时间。基线不可比／局部边界不可观测记 BLOCKED，不自定放宽门槛。
2. **真实 MCP 局部对照（对齐 `DEVELOPMENT.md`「MIP 分级验收」）**：在同环境、同身份、同数据集上对基线与候选执行成对真实纯 MCP 请求，逐项记录**请求耗时、成功／错误数、调用次数及可比基线标识**，确认未引入额外失败、重试放大或明显回退；开工及合入前按实际 diff 复核是否触及共享机制，若触发则按治理升级专项 MIP，不以本局部对照替代完整版本 MIP。

验证collector≤8192B／attempt明细≤16、assetRefs≤16／每项≤1536B、model行≤4096B／批≤32；采集与上下文补齐无新增网络调用／await或完整payload复制。源码差异与真实进程回归分别留证；300调用场景覆盖最大consumption元数据／共享预算裁剪、重试与采集失败。缺项目／问询／producer／app／purpose／资源版本、成本序列化异常／上限触发、model表忙／不可用时，合法纯MCP的成功、原权限与结果在内存中与基线一致，不新增预算／attestation／宿主门。不能以故障时吞原审计失败来证明fail-open。

## QCF-10 — 继承权限与泄露负控（SC-10）

同身份核对既有允许／拒绝路径；低权限客户端尝试伪造 producer、verified scope、principal／项目／inquiry 及模型 token，不得写入／读出他人事实。合法内部 writer 正常路径同时成交。核对对外 HTTP 路由、tools/list、运行导航／WebUI、既有usage KPI及REQ-0218／0219／0220版本／SC差集为空，未新增模型用量接收入口或宿主 adapter；新成本字段不自动出现在旧HTTP DTO／CSV／public工具。

将合成 canary 仅在内存送入原文、凭据、参数值、结果数据及未许可字段；新增持久化成本事实、诊断／导出证据不得命中 canary。保存扫描范围、扫描器版本、命中计数和元数据摘要，不保存 canary正文或业务响应；既有审计原有受控记录不被误称为本条已清理。

## QCF-11 — 稳定Agent与可信消费归属（SC-11）

预写两个Agent、两种凭据、另一实例／项目的同名Agent，以及可信runtime／governed mapping与完全无app／purpose来源的元数据动作账本。稳定Agent按已验服务端身份归组，不把credential_principal_id当跨轮换实人key，不因同名、同一人或同一宿主自报名称合并Agent；Agent不是person，仅凭凭据轮换不能推断新增Agent或新增人，也不输出采用数。

consumer按 `{instanceKey,agentKey,principalKey,agentGeneration,actor,client}` 核对；agentKey只从鉴权Agent userId取得，agentGeneration只有准入已可得生命周期标识才填，否则null。早拒尚未识别Agent时agent／principal为null＋missing，不用UA猜。actor仅复用governed_identity／not_observed元数据，person／automation是有来源声明，不证明实际人类操作者；client来源client_declared／header_observed／not_observed不能提升为verified应用身份。

attribution的applicationKey／purposeKey／source／mappingVersionRef逐项核对；只有trusted_runtime／governed_mapping可给可信app／purpose，真实映射才有mappingVersionRef。缺源为null＋原因，不从问题原文、Token label、目录、工具名或模型推断目的，也不引入新配置入口／映射库／行为分类器。自报身份只能保留相应来源，不能提升为verified。

受控屏障下先冻结事件A，再对既有Agent／角色配置热更或改名后执行事件B，独立核对两个事件的可信身份、配置代次与映射快照；B不能重写A。无app／purpose、跨项目伪造、低权限与凭据轮换均同时验原合法纯MCP继续成交。

## QCF-12 — 资产动作、namespace与有界引用（SC-12）

对connection／source／table／metric／wiki／skill／route／template各有最小typed正例及缺证负例。按Spec完整namespace tuple核对实例／project／connection／catalog／schema；不同namespace的同名资源不合并，缺项保留null，不从显示名猜命名空间。

requested_ref只保留既有schema已验格式的安全ID；搜索query／问句／SQL／外部URL等合成canary不能成为resourceKey，不为补namespace探查目录／网络／磁盘。格式无法证明时missing／partial，原合法MCP仍成交，不能把任意自由输入包装成“资源标识”。

metric／route／template只在实际producer解析点绑定typed resourceKey／versionRef及版本来源；仅参数请求只能requested_ref／requested，既有source_map_reverse或medium提取不升级high，不伪称当次resolved或used。独立构造同一identity而真实内容revision变化、identity hash已知但content版本未知两臂，hash不能充当内容版本。旧资源或解析点未暴露版本时保留null与not_observed，不再解析SQL／args或事后回查当前registry补版本。

Skill版本优先取当时fileVersion，未提供才取producer version，都没有为null，不补算当前文件hash。Wiki key／version必须逐项配对；金样含重排／丢失version，不能靠平行数组顺序猜关联。stage只用resolved／dispatch／response／requested，versionSource只用producer_version／execution_snapshot／unknown；provenance逐项取Spec固定来源，不接自由文本或自报权威。

discover／read／reference／injected／query_attempted／denied／requested_ref逐动作与stage、provenance分桶：目录列出库存不等于全部资源被读取／注入／执行，拒绝目标不等于已消费，返回宿主不等于Agent采用。单次operation关联3个真实资源时，调用次数、三种bytes与handler时间仍只有1份，不把call×asset join结果当3次调用，不无依据分摊每资源成本。

构造0／1／16／17个distinct refs与重复tuple；distinct单位为kind／namespace／key／action／stage／version，retainedCount等于实际保留数组长，knownDistinctCount仅既有producer能证明完整去重数时有值，否则null；omittedCount仅已知总数减保留数，否则null。覆盖not_observed／not_applicable／真实完整空集合，不能全变成0。

同时压满attempt摘要与资产引用的8192B共享预算：保留required scalar、consumer／attribution／captureCohort／outcomeRefs及coverage／null骨架；先按confidence high→medium→low→unknown、同置信实际read／injected／query_attempted／denied／reference优于discover再优于requested_ref、同级canonical tuple BINARY升序选≤16refs。序列化有界元数据仍超限时，先裁attempt末项到首项，再按asset保留序列最低优先级／同级canonical逆序逐项裁；每次更新omitted与partial，不截key／版本、不删已知attemptCount或coverage计数、不改身份、不扩8192B。

单namespace标识128B、resourceKey512B、versionRef128B、整ref1536B分别验边界／超界；超长整项不保留且partial，不截成另一个身份。固定骨架仍无法安全编码时cost=NULL、局部诊断且原审计／查询照常，不以此增业务gate。collector不得为distinct数或版本另建无界set、扫描目录、编译权限、增加网络／await或重新编码业务payload。独立预写优先级及保留／淘汰tuple金样，不能拿候选裁剪输出反作oracle。

## QCF-13 — 事件时版本、结果轴与报告覆盖（SC-13）

captureRuleVersion固定qcf-consumption-v2；runtimeRefs固定lucyVersion／buildRef／ktxVersion，executionRefs固定decisionStage／policyVersion／permissionSnapshotRef／sourceMapVersion／effectiveConfigRef。版本ref为 `{ref,source,missingReason}`，source仅process_runtime／build_metadata／execution_decision／executed_resolver／not_observed；completeness仅complete／partial／not_observed。以实际可信runtime／build／config及资产revision冻结参照；bootId、查询cohortRef、身份hash不能替代运行制品／资源内容版本。旧行或无法取得的版本为unknown／null，不记0、不从产品标签、当前配置反推历史。

新增版本refs只提供可比较引用，未存完整正文时不宣称可还原role／config；不为补还原能力复制配置正文或事后读取当前配置充当事件快照。

在角色／权限热更屏障两侧分别执行允许与拒绝，另构造外层admission v1、内部控制执行／拒绝的revalidation v2、事后auditMeta查到v3。必须冻结最后实际控制该次执行／拒绝的v2与真实stage，不能填第一次allow的v1或事后v3；不能证明完整或多代混杂则partial／unknown。decisionStage只用admission／pre_dispatch／revalidation／local_read／unknown，observer只读，不触发ensurePolicyRuntime／compile／await／远程补查或改变原授权。

outcomeRefs只指 `{audit:parent_access_log,derivationVersion,delivery:ior_read_model}`，以同次读snapshot复用旧outcome／authorization／execution／primary／delivery各轴，缺证unknown，不复制第二套结果状态机。成功／拒绝／错误／预算停止／空结果／未知分别验；prepared不推delivered、工具ok不推任务成功／答案正确／业务价值，response_row_count不当数据库扫描量，bytes不当tokens。

groupBy仅inquiry／consumer／asset／asset_action／asset_version，默认inquiry；新增consumer／asset过滤是已验scope内固定精确标识／完整namespace，仅用于lucy_boundary，model source混用为invalid／invalid_group_source。任意SQL／任意维度、跨来源join、自由cohort／分页拒绝。

调用集合先按canonical operation／access_log_id去重，角色／source／asset分别展开，不做roles×sources×metrics笛卡尔乘积。consumerKey仅规范tuple instanceKey／agentKey／agentGeneration／principalKey，缺可信值独立unknown桶；consumer桶可聚合原调用成本。asset按kind／namespace／resourceKey，asset_action加action／stage，asset_version加versionRef／versionSource；只返回引用关系数、distinctObservedOperationCount及版本／覆盖valid／missing，调用成本必须null＋not_applicable，不能复制／分摊到资产；不同资产的distinct调用数可重叠，不能相加当全体调用数。

各groupBy金样均按固定tuple与原分类轴BINARY／NULL先排序，全部复合组共同最多100，不是每consumer／asset各100。多角色×多source×3asset、重复source行与投影重放不能放大调用／bytes／时间；超组限、numeric_overflow、unknown与missing继续遵守QCF-07，不输出排行／趋势、采用率、业务成功率、复杂rollup或费用。

冻结事件时钟与365天保留边界，构造迁移／采集规则生效前、覆盖已到期历史、capture缺失、legacy／重建、无生产model来源与组返回不完整；historyCoverage为partial／unknown，原因按pre_capture_or_legacy／outside_retention／coverage_not_proven。最早日志或版本号不证明从那时连续采集；已观测集合0不等企业消费0。返回分组完整不证明底层／企业全覆盖；本期不延长明细寿命、不留永久汇总、做多年趋势或自动导出合同。对外无新看板／HTTP／MCP／宿主适配，所有证据只保存元数据，不保存原文／结果值。
