# 企业 Agent 数据消费采集底座 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 企业 Agent 数据消费采集底座 Spec（含问询成本） |
| 文档类型 / 版本 | 产品功能合同 / v1.0 |
| 日期 / 目标版本 | 2026-12-16 / v0.43.0（仅采集与轻加工底座） |
| 稳定 ID / 优先级 | REQ-0257 / P1 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜v1.0 终稿确权且采集、内部 typed model port、轻加工读口与保留清理已实现；SC-01–SC-13 本地单测与独立隔离 Docker lean QCF-v043（14/14 PASS，exit 0）已全部通过并归档 |
| 授权边界 | 2026-12-16 委托人确认 S2 终稿确权并授予运行开发与 S5 推进授权；已完成候选镜像构建、独立隔离 Docker lean Compose 验收与报告归档。既有 REQ-0218／0219／0220 的版本、SC 和授权不变；本条以自身 SC-01–SC-13 独立收口 S5 |
| 来源 | 委托人希望长期统计问答工具次数、耗时及模型用量以优化支出；本期裁定只交付可控的 Lucy 边界事实及可选内部 model usage port，不做看板 |
| 实施主体 | Lucy；复用审计写入、尝试观察、响应准备及现有分类／问询归属，不修改 KTX 上游源码 |
| 需求正文 | [REQ-0257](../backlog/entries/REQ-0257-question-efficiency-and-model-usage-cost.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-question-cost-capture-foundation-plan.md) |
| 方向映射 | [企业Agent数据消费报告底座设计说明](../design/2026-12-12-enterprise-agent-data-consumption-report-foundation.md)；未来报告问题映射，规范字段／采集／验收只以本Spec为准 |
| 测试台 | [UAT-SUITE-QUESTION-COST-CAPTURE-FOUNDATION](../qa/uat/suites/question-cost-capture-foundation/suite.md)，QCF-v043 PASS（[2026-12-16-qcf-v043-s5.md](../qa/uat/suites/question-cost-capture-foundation/runs/2026-12-16-qcf-v043-s5.md)） |
| 容量提醒 | 独立功能 Spec 计入 v0.43.0 切片第六条；按 DEVELOPMENT 仅软提醒，不为满足五条容量改塞旧 SC、不据此阻断本草案 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在不改变合法问数行为的前提下，持久化可解释、可去重的Lucy边界工作量、事件时消费者与企业数据／知识资产引用及版本来源，以及可选内部单次模型调用最终用量元数据；供受信内部调用者进行同来源、同集合的轻加工，为未来数据消费报告留底。
- 本条出口：本 Spec SC-01–SC-13 与 QCF-v043 必做用例；原SC-01–10及四项阻断修订完整保留，新增SC-11–13，模型port内部正反夹具不因无生产来源跳过。
- 不在本条出口：WebUI、看板、排行、告警、价格或费用换算、预算／限流／扣费、复杂 OLAP、分位数、完整问答完成分母、宿主最终答复起止／正文、宿主适配器、模型网关、新 HTTP 路由或 MCP 工具、客户部署发布取证。
- 上线关系：本条收口不表示可上线

## 1. 现状与范围

`access_log` 已有 operation／trace／attempt／问询关联、duration_ms 与 response_bytes；现问询 `queriesPerQuestion` 只计查数级调用，不能冒充所有工具数。reported／inferred 的现有 businessCallCount 口径不同；本条不重命名或修改旧字段。新字段与内部轻加工有独立计量版本。

现 `encodeAuditExecutionArgs` 已产生掩码后 canonical JSON 的 originalBytes，响应提交门已有 PreparedResponseSummary.bytes。现 trace 的settle只解除等待，最终duration仍可能在稍后recordAudit／finish时读取单调钟，不能复制其finished.durationMs冒充精确handler收尾。本条只为新cost在既有end返回／close／安全兜底观察点增加首次收尾锁，复用同源单调起点；旧trace／duration语义不改，不重新序列化大载荷或改变发送时序。

本期必做两部分：① Lucy 可直接控制的调用／尝试、字节、时间与可信归属；②统一、可选的内部 model usage 写 port／表与轻加工类型。当前没有可得的生产模型 usage 来源时，表可以为空、能力为 unknown；必须交付 typed 内部集成正反夹具，不要求打通宿主、KTX 或其他真实生产 producer。测试注入不得宣称生产适配已具备。

v0.2在上述可控层补有界企业数据消费维度：消费者／可得用途、资产及真实观察动作、当次版本来源与覆盖。外部State of AI报告仅借鉴“长期同口径看采用与消耗”的方法，不照搬其数字、模型／Agent行为分类或产品能力；Lucy不因此变成模型router。本期仍无看板、报告渲染、价格／收费、外部适配器或复杂长期汇总。

与既有合同的边界：[REQ-0218](lucy-20261209-inquiry-question-capture-spec.md) 仍不采宿主生成过程及最终答复，只引用其身份／会话校验和事件时问询归属；[REQ-0219](lucy-20261209-lucy-io-full-record-spec.md) 仍是审计 schema、尝试与清理 owner；[REQ-0220](lucy-20261209-audit-inquiry-trace-upgrade-spec.md) 仍管理其原展示和读水位，不接本条看板。本条不得修改三者 SC 或以其 UAT 代填新出口。

## 2. 计量单位与事实合同

### 2.1 共同规则

- 字节单位一律 UTF-8 bytes；不是 Unicode 字符数、模型 tokens、压缩后网络流量或计费量。仅同 boundary／schema 的数可求和；不从日志预览、截断包装、base64 字符长度或响应行数反推。
- 只持久化白名单计量元数据及安全内部标识，不新增入参、提示词、思考链、结果行／单元格或最终答案正文；原审计输入输出规则继续由 REQ-0219 管理。不得用任意 metadata／rawUsage JSON 绕过白名单。
- 新数字是有限、非负安全整数或 null。零只有实际观察到零才有效；未知、未采集、重建占位不得补零。缺失原因闭集为 `legacy_or_not_captured/not_observed/not_applicable/reconstructed/partial/unsupported/invalid/association_unverified`。
- 主体／实例／项目／问询归属取事件发生时经验证的运行上下文。项目当前不可得则 projectKey=null、reason=not_observed，不能从目录、Token label 或 body 自报推断；配置后改不回写历史。

### 2.2 调用事实 `cost_capture_json`

审计库 `access_log` additive 新增 `cost_capture_json TEXT NULL`，新记录为 schema_version=1 JSON，最大 **8,192 UTF-8 bytes**。JSON 合法性及大小由 schema／writer 校验，null 兼容旧记录；不修改旧 duration_ms／response_bytes／业务计数。复用现有审计行的写入／幂等事务，不新建同步安全账本写门禁，不额外等待采集完成才响应。

| 字段 | 类型／取值 | 观察点及解释 |
|---|---|---|
| `schema_version/source` | `1/lucy_boundary` | 固定，不与 model usage 合成一个来源 |
| `observedAt/bootId` | UTC RFC3339 毫秒串／当前 boot 安全引用 | 本进程捕获时刻与代次；不是跨主机可相减的耗时 |
| `context` | `{instanceKey,projectKey,projectMissingReason,principalKey,inquiryKey,association}` | 由 VerifiedContext 生成；project／inquiry 可 null；association=`confirmed/candidate/unassigned`，不提升旧推断可信度。会话原值／凭据不复制到本 JSON |
| `invocationKind` | `tools_call/content_read/protocol/other/unknown` | tools_call 只认实际 rpcMethod=tools/call 或已验 ingress_kind=tools_call；resources/read、prompts/get 为 content_read，不能用 event_type=tool_call 判 tools/call；旧证据不足为 unknown |
| `usageClass/classificationVersion` | `default_usage/eval_probe/protocol/unknown`／既有分类版本 | 复用 usage-classification 的 TS／SQL 规则；probe 仍需显式 eval_mark 与 probe 形态双条件，不另造工具名单或按名称猜 |
| `queryGrade` | `boolean|null` | 复用既有访问等级规则，缺证 null；这是查数子集标志，不是全部工具次数 |
| `requestEnvelopeBytes` | `integer|null`＋对应 missing reason | 复用准入已接受的 admitted.body.byteLength；包含该请求信封，不冒称剥离 question 后的执行参数或网络线速字节。未进入此观察点为 null |
| `executionArgsBytes` | `integer|null`＋对应 missing reason | 复用同次 encodeAuditExecutionArgs.originalBytes：执行参数剥离 question/followUp 后，经既有规范化／凭据掩码／canonical JSON、日志截断前的 UTF-8 长度；**不是掩码前 wire 参数大小**。不另算一次完整 JSON |
| `responsePreparedBytes/preparedBoundary` | `integer|null`／`handler_buffer|null`＋missing reason | 复用 ResponseGate 已生成的 PreparedResponseSummary.bytes。只证明该 handler 准备缓冲件；不证明后续改发错误、传输完成、客户端收到或模型已消费；无该观察点的 direct write／异常流为 null |
| `handlerElapsedMs/endBoundary` | `integer|null`／`handler_response_end_return/connection_close/safety_settle/null`＋missing reason | **新cost专用**同源originMono与首次firstEndMono／boundary锁，elapsed由该固定差取整；正常end返回、connection close、安全兜底first-wins，后来的观察／auditMeta／recordAudit等待不能延长或改边界。handler_response_end_return是trace hook中被ResponseGate包装的res.end返回；不含其后异步prepare／fsync／finish。不得直接复制旧finished.durationMs，旧trace／duration不变；无可信起点／终点为null |
| `attemptCount/attempts/omittedAttemptCount` | `integer|null`／最多16项数组／非负整数 | 全部实际外发尝试计数与最多16项摘要；无法穷尽时 count=null，不能用截断数组长度冒充总数。已知无外发为0与[]；省略摘要会标partial且保留真实总数（若已知） |
| `missingReasons` | 固定字段路径→§2.1缺失原因的对象，≤1024 UTF-8 bytes | 所有nullable计量字段为null时必须逐项列原因；仅允许本表字段路径，不接受自由文本；已知值不列missing。context项目原因仍由projectMissingReason表示 |
| `completeness` | `{state:complete/partial,missingFields:string[]}` | missingFields最多24个白名单字段路径；known零不列missing。元数据超限时丢可选attempt摘要并记omitted，不截坏JSON、不丢基础字段；基础仍不可编码则本列null并沿既有诊断报告采集失败 |
| `consumption` | §2.5固定白名单对象 | v0.2新增但cost schema_version仍1；以captureRuleVersion区分采集规则。与全部原字段共享8192B，不另存资源正文；旧无此块按legacy_or_not_captured处理 |

operationId、traceId、入口 attemptId、retryOf 继续引用所属 access_log 原列，不在本 JSON 复制第二份权威值。`attempts[]` 每项仅 `{attemptId,parentAttemptId,retryOf,targetKind,inputBytes,responsePreparedBytes,elapsedMs,missingReasons}`，标识最长128 ASCII字节，targetKind=`ktx/hive/local/other/unknown`；字节与时间只在实际传输／准备观察点取得，缺观察点即null，不对全部参数二次序列化；不存URL、SQL或异常原文。摘要按发生顺序保留前16项，余数另记；计量只引用 REQ-0219 既有尝试上下文，不为本条新增上游执行尝试。

首次收尾锁是待实现的有界两个标量及枚举：在与旧trace一致的请求单调起点保存originMono；每个真实end-return／close／safety观察点同步执行“若firstEndMono未设则立即锁nowMono及对应boundary”。后续触发无操作，序列化／recordAudit只消费锁定值；不在recordAudit才取now补终点，不等待新的异步事件。故意延迟end之后的observation／auditMeta／recordAudit，新handlerElapsedMs仍不变；旧字段保持现有语义。

### 2.3 次数、重试与并发

- 一个成功持久化的不同 operation 是一个入口事实；`tools_call` 的次数只从该轴计数。content_read／protocol／other／unknown 和 probe 单列；不能把协议、探针或 legacy 未知默默计成零，也不改既有默认用量定义。
- 同 operation 的审计投影重放不新增记录／计数；真实宿主重试产生不同 operation，实际开销保留，retryOf 不可得为null。内部恢复重试是外发 attempt，不能当新增入口；模型真实重试使用不同 modelCallKey。
- 外层调用与子 attempt 有包含关系。轻加工返回 `ingress` 和 `attempts` 两组数，不相加成“总工具调用／总字节／总耗时”。已含在父调用中的内部尝试不得再加一次。
- 并发累计 handlerElapsedMs 可大于观测跨度；min(start)／max(end) 只是同 clock／boundary 的观测范围，不等于用户等待。用户提交至宿主最终答案时间本期始终不可得，不造 completedAnswerCount 或平均每成功问答成本分母。

### 2.4 示例（新增列，不是新 API）

下例保留v0.1核心计量形态；v0.2新行还须包含§2.5的consumption块（缺能力也返回固定null骨架），示例省略该块不构成生产写入豁免。

```json
{"schema_version":1,"source":"lucy_boundary","observedAt":"2026-12-12T09:00:00.000Z","bootId":"boot-1","context":{"instanceKey":"instance-a","projectKey":null,"projectMissingReason":"not_observed","principalKey":"principal-a","inquiryKey":"lucy_rec_example","association":"confirmed"},"invocationKind":"tools_call","usageClass":"default_usage","classificationVersion":"existing-version","queryGrade":true,"requestEnvelopeBytes":190,"executionArgsBytes":60,"responsePreparedBytes":1024,"preparedBoundary":"handler_buffer","handlerElapsedMs":30,"endBoundary":"handler_response_end_return","attemptCount":1,"attempts":[{"attemptId":"attempt-1","parentAttemptId":null,"retryOf":null,"targetKind":"ktx","inputBytes":null,"responsePreparedBytes":null,"elapsedMs":20,"missingReasons":{"inputBytes":"not_observed","responsePreparedBytes":"not_observed"}}],"omittedAttemptCount":0,"missingReasons":{},"completeness":{"state":"partial","missingFields":["context.projectKey","attempts.inputBytes","attempts.responsePreparedBytes"]}}
```

### 2.5 企业数据消费元数据（v0.2新增，仍共享8KiB）

`consumption={consumer,attribution,assetRefs,resourceCoverage,captureCohort,outcomeRefs}`，全部是本条内部元数据，不能自动进入旧HTTP／CSV。自由文本、用户问句、用途分类器、资源正文、SQL／过滤值不进入此块；标识不合法／超长时保留缺失／partial，不截断成另一个身份。固定字符串除单独约定外≤128 UTF-8字节，缺失原因沿§2.1；版本及来源未知为null，不读当前目录补历史。

| 子块／字段 | 固定合同 |
|---|---|
| `consumer` | `{instanceKey,agentKey,principalKey,agentGeneration,actor,client}`。instance来自受信实例，agentKey来自鉴权Agent userId，principalKey只引用已验主体；agentGeneration仅当准入上下文已可得现生命周期标识时记录，否则null。消费者主键是实例命名空间内的Agent／已验principal，不等于人数或凭据数量；不把当前未生产填充的credential_principal_id宣称为跨Token轮换／跨Agent实人身份。早拒未鉴别Agent时agent／principal为null＋missing，不能用UA猜 |
| `consumer.actor` | `{id,kind,source,missingReason}`；kind=`person/automation/null`，仅复用已治理凭据／身份元数据；source=`governed_identity/not_observed`。这是声明来源，不是根据行为推断的实际人类操作者 |
| `consumer.client` | `{name,version,source,missingReason}`；source=`client_declared/header_observed/not_observed`，复用原clientInfo／request-client-meta当时值及来源。已观察UA或客户端自报不等于经验证应用身份，也不据此分类Agent任务 |
| `attribution` | `{applicationKey,purposeKey,source,mappingVersionRef,missingReason}`；key可null，source=`trusted_runtime/governed_mapping/not_observed`。只引用当时已存在的受信上下文／受治理映射；缺失null，不新建配置／UI／映射库、从问句／Token label／目录猜用途或要求用户补填；mappingVersion只在真实映射提供时记录 |
| `assetRefs` | 最多16项§2.5.1的有界typed refs，单项≤1536 UTF-8字节；不从旧args／SQL反推实际采用。只有生产者已持有的安全标识与版本能填，不为补字段新增解析、目录扫描、权限编译或网络请求 |
| `resourceCoverage` | `{state,knownDistinctCount,retainedCount,omittedCount,missingReason}`；state=`complete/partial/not_observed/not_applicable`。计量单位是下述canonical reference observation，不是“Agent真正采用的资产数”；knownDistinctCount仅既有producer已能证明完整去重候选数时填，否则null。retainedCount等于实际refs长度；omittedCount仅总数已知时=knownDistinctCount−retainedCount，否则null。不把[]／unknown当没有消费；不为补distinct数创建无界set |
| `captureCohort` | `{captureRuleVersion,attributionRuleVersion,runtimeRefs,executionRefs,completeness}`。captureRuleVersion固定`qcf-consumption-v2`；attributionRuleVersion引用当次可得规则，否则null。runtimeRefs固定`lucyVersion/buildRef/ktxVersion`；executionRefs固定`decisionStage/policyVersion/permissionSnapshotRef/sourceMapVersion/effectiveConfigRef`。各版本ref形态见§2.5.2，不能把bootId、cohortRef或身份hash当构建／资源内容版本 |
| `outcomeRefs` | `{audit:"parent_access_log",derivationVersion,delivery:"ior_read_model"}`；只标权威来源及可得派生版本，不复制另一套结果状态机。轻加工按同次读snapshot引用旧outcome／authorization／execution／primary／delivery等各轴，缺证仍unknown；工具ok／空结果／prepared不证明任务成功、答案正确或业务价值。response_row_count是返回行数，不是数据库扫描量；bytes不是模型tokens |

#### 2.5.1 资产引用与生产者边界

每项固定 `{kind,namespace,resourceKey,action,stage,versionRef,versionSource,extraction,confidence,provenance,missingReason}`：

- kind=`connection/source/table/metric/wiki/skill/route/template`；namespace固定`{instanceKey,projectKey,connectionId,catalog,schema}`，不适用值为null。单个命名空间标识≤128B，resourceKey≤512B；连接／catalog／schema／项目隔离不能丢，裸同名表／指标不得跨命名空间合并。标识超过边界整项不保留且partial，不截key；无可信完整namespace时不把ref提升高置信。
- action=`discover/read/reference/injected/query_attempted/denied/requested_ref`，stage=`resolved/dispatch/response/requested`；它们表示实际观察点，不能互换成“数据已被业务使用”。目录可见／discover只证明返回了发现元数据；Wiki注入／响应引用只证明准备件包含该知识引用；query_attempted只证明实际派发时引用，不证明数据库物理读取全部成功；denied仅已证明的拒绝目标。只有声明参数可见而未真实解析／执行时，最多requested_ref/requested，不得称read／query_attempted。
- versionRef为≤128B安全版本引用或null；versionSource=`producer_version/execution_snapshot/unknown`。身份tuple的hash仅用于去重，不是内容版本；资源本次没有真实版本就null＋not_observed，禁止到当前registry／磁盘／published目录重查冒充当次版本。
- extraction复用既有固定extractionMethod或`resolved_producer/declared_reference/unknown`；confidence=`high/medium/low/unknown`；provenance=`access_log_source/runtime_resolver/skill_registry/wiki_result/metric_catalog/route_registry/template_registry/declared_reference`。既有source_map_reverse或medium关联不得升级为当次高置信真实执行证据；无法证明穷尽时coverage=partial。
- connection／source／table复用**事件时已解析**source refs和已有提取置信，不将access_log_sources行数当消费次数；该旧表无唯一键且重放可能重插，必须在本次operation内按canonical tuple去重。Skill复用实际解析的URI／version／fileVersion与discover/read动作；Wiki复用实际返回／注入的key+version配对，不靠平行数组顺序猜丢失关联。
- metric／route／template只在**已解析的实际producer点**同步冻结typed ID／可得版本／stage：metric实际read解析结果，route／template实际gate选中的ID／version及真实派发点。未暴露解析结果的路径只能requested_ref或not_observed，不能为采集加一遍语义解析、从SQL／args字符串匹配猜认证指标，或事后回查registry。失败／拒绝仍按可证明的实际阶段记录，不强迫版本可得才能问数。
- requested_ref也只允许既有工具schema明确的、已验证格式的安全标识字段；自由搜索query、问句、SQL、URL及任意参数文本不得作为resourceKey。namespace／标识无法按该producer证明时宁可不保留该ref并记缺失，不为资源覆盖额外探查。

canonical reference observation为 `(kind,namespace完整tuple,resourceKey,action,stage,versionRef)`；同一operation此tuple只保留一次。多个producer副本重合时先去重，已无法在既有有界信息证明全量distinct数则knownDistinctCount=null。bounded collector最多持16个候选，不物化大目录清单；使用确定性保留优先级：confidence高→中→低→unknown；同置信时实际read／injected／query_attempted／denied／reference优先于discover，再优先于requested_ref；同级按canonical tuple的BINARY升序保留。

#### 2.5.2 当次版本快照与8KiB裁剪

`runtimeRefs`及`executionRefs`的版本字段统一 `{ref,source,missingReason}`，ref可null，source=`process_runtime/build_metadata/execution_decision/executed_resolver/not_observed`；completeness=`complete/partial/not_observed`。decisionStage=`admission/pre_dispatch/revalidation/local_read/unknown`。只在当时已有本进程运行元数据、真实决定或resolver局部快照可得时同步拷贝；不新增ensurePolicyRuntime／compile／await／远程读取。`auditMeta`事后重查不能标event-time authority。外层准入v1、内部复验v2、事后auditMeta v3的场景，冻结**最后实际控制该次执行／拒绝的决定与stage**；不可证明完整或多代混杂时partial／unknown，不能拿第一次allow或最后一次查询配置填空。决定后的采集observer只读，不改变原授权／改写／执行逻辑。

nullable叶字段在其固定子块记missingReason；顶层missingFields仅用固定聚合路径`consumption.consumer/attribution/assetRefs/resourceCoverage/captureCohort`标记对应缺口，不展开每条ref产生无界路径。资源版本不另复制到captureCohort，权威引用在assetRefs；Skill的versionRef优先复用当时fileVersion，未提供时才用producer version，二者都没有为null，不补算当前文件hash。

executionRefs本期只承诺可比较的事件时版本／摘要引用，不承诺能按ref还原角色、权限或配置正文；当次快照正文未由原owner持久化时不假称已存在。不得用事后另一代permission_snapshots替换同次ref，也不为本期报告新增角色正文存储／查询合同。

共享8192B的确定性裁剪顺序：①固定核心计量、consumer／attribution／captureCohort／outcomeRefs和coverage／null骨架保留，先完成白名单与长度校验；②按上述优先级挑≤16 refs并去重；③序列化**有界元数据**后仍超8192B，先从attempt摘要尾部向前裁，每次更新omittedAttemptCount与partial；④仍超限则从asset保留序列最低优先级／同级canonical逆序逐项裁，更新retainedCount、可得omittedCount、missing及partial；⑤不截断标识、不删已知attemptCount／已知coverage计数冒充零、不扩大预算。固定骨架仍无法安全编码则按原成本编码失败规则cost列null、局部健康诊断，不能拖失败原审计或查询。unknown／未配置能力用固定null，不填长说明。只编码这些有界元数据，不重编码业务payload。

原SC-03的17-attempt独立金样继续验证16摘要+omitted；新增SC-12专门验证共享预算竞争时摘要可按本节减少，但真实count／partial必须保留。任何一条operation关联3个资产仍只是一条调用；引用数与调用数分开，不把同一调用的bytes／耗时复制或分摊为每张表“真实消耗”。

## 3. 可选内部 model usage port 与存储

### 3.1 权限与接口

拟建内部 TypeScript 接口（**当前不存在，待实现**）：`writeModelUsageFinal(ctx: VerifiedCostContext, input: ModelUsageFinal): ModelUsageWriteResult`。不注册 HTTP／MCP 路由、不接宿主事件、不代理模型流量。ctx 只由现有鉴权／准入或注册的内部任务 owner 工厂生成并传入，带不可由普通 object 冒充的私有品牌及 producer capability；仅 TypeScript 类型断言不构成校验。writer 运行时验证注册 producer、可信 scope、当前内部调用能力与关联约束；输入体不含可决定授权的 userId、project、角色或权限字段。

`VerifiedCostContext` 含已验instanceKey、projectKey（可null）、principalKey、安全scopeKey、producerKey、operationId（可null）、声明inquiryKey／association，以及可信工厂在**实际模型调用开始时**固定的 `captureAnchorMs/modelCallKey`。完整key格式为 `qcfm1:<captureAnchorMs>:<opaqueRef>`，总长≤128 ASCII字节；anchor为UTC毫秒非负安全整数的规范十进制，opaqueRef为工厂分配的安全不透明引用。完整key、anchor与该不可变受信ctx一起签发／绑定；writer验证完整key与ctx一致，producer不得用本次接收now重新生成anchor、任意指定新anchor或修改key续命。同一实际调用重投／revision复用原ctx和key，真实模型重试由工厂签发新key。私有品牌与运行时能力检查、不可变ctx绑定均须交付，不能靠body或TypeScript断言完成。

问询校验复用主体／凭据／会话／窗口规则，不以findConversationTurnByKey存在即信任。writer在**同一短写事务**重验ctx所声明的真实可见inquiry／operation父：只有声明confirmed且inquiry当前存活、未过期、身份／会话合法时保留confirmed/inquiry_key，允许其access父尚异步未落库；仅operation存在、candidate或无可证明存活inquiry时都规范化为 `association=unassigned,inquiry_key=null`。operation_id仅作受信安全引用，不当已归属父，不反查猜pending、不建虚假父、不轮询；后台任务可无问询。原模型／工具结果不受观测关联失败影响。

输入只接受单次实际模型调用的**最终完整快照**：`modelCallKey`须逐字等于工厂ctx的完整qcfm1键，`revision`（非负安全整数）、`snapshotKind=final`、provider／model／usageSchemaKey（注册白名单、各≤128字符）、observedAt／finishedAt、单调elapsedMs（可null）、下列tokens。模型耗时只用同producer本地单调钟，不与Lucy handler相减；retention anchor只来自ctx，不接受输入体覆盖。

tokens白名单：`inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens/reasoningTokens/totalTokens`，各为非负安全整数或null，缺失原因逐项必填；observability=`producer_observed/upstream_reported/unknown`，不能标成账单已核验。usageSchemaKey固定各字段包含关系；total只用来源明确提供的总量，不能盲加cache／reasoning。metadata不含原始usage、任意附加键、提示词／正文、价格／金额、凭据或提供方原始请求头。delta、流式中间增量、会话累计、跨模型调用累计及估算tokens本期拒绝 `invalid_snapshot_kind`；不自动转换成final，不给未知模型猜tokenizer。

### 3.2 SQLite最小增量与幂等

仅在既有 `audit.sqlite` 的迁移连接增表 `model_usage_facts`；复用 getAuditDatabase，不另建路径／连接事实源，不写 security.sqlite。

| 列 | 类型／约束 |
|---|---|
| `producer_key,scope_key,model_call_key` | TEXT NOT NULL，复合PRIMARY KEY；均来自注册producer／ctx或安全调用键，不接受身份覆盖 |
| `revision,schema_version` | INTEGER NOT NULL，revision≥0；schema_version=1 |
| `content_sha256` | TEXT NOT NULL，规范化白名单payload哈希；同revision比较用，不含秘密原文 |
| `instance_key,principal_key` | TEXT NOT NULL；事件时可信上下文 |
| `project_key,operation_id,inquiry_key` | TEXT NULL；operation仅安全引用；inquiry只有同事务证明的confirmed存活父可非null，无此证据必须null。不设要求access父先出现的外键；首次有效规范化context冻结 |
| `association` | TEXT NOT NULL，confirmed/unassigned；原candidate规范为unassigned，不在本表宣称可信归属 |
| `provider,model,usage_schema_key,observability` | TEXT NOT NULL，注册值／固定枚举 |
| `observed_at,finished_at,retention_anchor` | INTEGER毫秒 NOT NULL；retention_anchor逐字对应完整key中captureAnchorMs及ctx，不取本次接收now、不被revision续命。业务时间合法且finished_at／captureAnchorMs≤writer当前UTC+5分钟，超出invalid_time；读窗口只用finished_at |
| `elapsed_ms` | INTEGER NULL，非负安全整数 |
| 六个 `*_tokens` 列 | INTEGER NULL，非负安全整数；分别存储，不存重叠求和字段 |
| `missing_reasons_json` | TEXT NOT NULL，固定路径→缺失原因，合法JSON且≤1024 UTF-8 bytes |

整行可变文本合计上限 **4,096 UTF-8 bytes**；CHECK／writer共同校验，未知键拒绝，不截断模型名改变身份。索引只加 `(scope_key,finished_at)` 与 `(inquiry_key,association,finished_at)`；没有按usage负载建事实副本或OLAP快照。producer必须按一次实际模型请求分配稳定modelCallKey；真实模型重试用新键，与宿主任务启动计数无关。

单个短写事务的判定顺序固定：先验证工厂ctx／完整key／anchor绑定；`captureAnchorMs≤writerNow−365天` 一律返回 **expired**、不写，即使PK已被清理也不得复活。再读取PK与真实可见父；已有confirmed行的inquiry父已删／已到期一律 **expired_parent**、不更新／重生；首次无旧行才按上节规则规范化关联。首次有效context规范化结果冻结，后续重投／高revision仍使用该结果；unassigned不能因access或inquiry后来出现自动升级confirmed，原ctx声明的身份／scope／key也不能变更。

通过上述检查后：无旧行→insert；同revision同hash→replayed；同revision不同hash→conflict；低revision→stale；高revision且不可变ctx／模型身份相等→原子替换最终快照，**不是加上旧值**。高revision换模型／provider／scope／key／anchor拒绝conflict；后续hash使用已冻结的规范化context，不因后来父出现改变同revision重放结果。canonical hash包括白名单input及不可变ctx／规范化关联，不含本次接收时刻。CAS与父存活重检在同事务完成；仅承诺保留窗内幂等，不承诺永久去重、revision历史、永久tombstone或持久重试队列。

返回固定内部结果 `inserted/updated/replayed/stale/conflict/invalid/expired/expired_parent/unavailable`＋安全原因码，无用户原文。expired原因固定retention_expired，expired_parent固定parent_not_live；畸形key／与ctx anchor不符为invalid，原因invalid_model_call_key／anchor_context_mismatch，不改旧行。失败不改变原模型／工具结果、原权限或现有审计失败语义。每次最多一条、批量最多32条，超出invalid；写忙／不可用不无限重试。当前没有真实producer时不写假0-token事实，模型覆盖unknown，不能从空表推断没有消耗。

## 4. 内部轻加工合同（待实现，无外部接口）

拟建 `readCostCaptureSummary(ctx: VerifiedCostReadContext, query)`，ctx由原审计读权限校验构建、限定scope与可见主体；不因新增表扩大发权。query仅 `{source,since,until,inquiryKey?,association?,invocationKind?,usageClass?,maxAccessId?,groupBy?,consumerKey?,assetKind?,assetNamespace?,assetKey?,versionRef?}`；绝对UTC半开窗、最大365天，source必填为 `lucy_boundary` 或注册model producer，不支持“所有来源”混合值。groupBy闭集`inquiry/consumer/asset/asset_action/asset_version`，默认inquiry；新增consumer／asset过滤只接受已验scope内的固定精确标识／namespace，不接自由维度或SQL表达式。新分桶／资产过滤仅用于lucy_boundary，model source仍按原producer／inquiry语义，混用返回内部invalid／invalid_group_source，不能为分桶强做跨来源join。**不接受自由cohort输入、cursor或分页参数。** 只读短snapshot，audit上界maxAccessId在该snapshot捕获；model行取snapshot内当前最高已接收revision，返回asOf／boundary／schema／source与`cohortRef`。cohortRef由服务端对规范化query、已验scope、source／schema／计量boundary及本次snapshot引用／实际审计上界的canonical描述计算SHA-256；仅作同次结果集合的核对引用，不是访问凭证或可复用读token。model修订后新的读取可变化，不假称跨请求冻结。

筛选时钟固定：`lucy_boundary`仅按所属 **access_log.ts** 落入 `[since,until)`；旧行／账本重建也按同列入窗，但其cost缺失计missing／reconstructed，不把duration占位0当有效值。model仅按 **model_usage_facts.finished_at** 入窗；cost.observedAt、model observed_at及retention_anchor都不是读窗口时钟。修订finished_at会影响下一次新snapshot的model入窗，不保证跨请求／跨页集合固定；当前单次snapshot内始终一致。

返回仅 count／sum／min／max 及每字段 validCount／missingCount、候选／未归属数、legacy／reconstructed／omitted摘要、`state=ok/partial/no_data/unavailable`。可按**可信confirmed的既有inquiry**分组；candidate与unassigned另桶，不进入“每问询”分母。不读问句、不造真实问答结束数；queryGrade计数与全部tools_call计数分别输出，不计算平均每完整问答、p95或费用。需要均值的未来读面可用同cohort的sum／validCount另立口径，本期不返回该产品指标。

新分桶先由canonical operation／access_log_id确定调用集合，每个调用只出现一次；角色、来源和assetRefs各自展开，不做roles×sources×metrics直连。consumerKey由`instanceKey/agentKey/agentGeneration/principalKey`规范tuple得出，缺可信值保留unknown桶，不从当前名册补旧数据。consumer桶可读原调用成本count／sum／min／max及valid／missing；asset桶按`kind/namespace/resourceKey`，asset_action再加`action/stage`，asset_version再加`versionRef/versionSource`。这些桶只返回引用关系数、distinctObservedOperationCount及版本／覆盖valid／missing，**调用成本聚合为null＋not_applicable**；不复制／分摊每调用bytes／耗时到每资源。不同资产的distinct调用数本就可重叠，不能相加当全体调用数；一次调用关联3资产的原调用成本仅1份。目录发现、引用、注入、尝试、拒绝分别保留，不输出排行／趋势、采用率或业务成功率。

missing不参加sum／min／max；validCount=0时这些值为null，真实观察到0且validCount>0才可返回0。表为空／无producer观测时model state=no_data、capability=unknown、tokens合计null，而非“消耗0”；missingCount只针对已知事实字段，不虚构未观察模型调用数量。不同producer／usageSchemaKey／tokens包含关系分别输出，不能合并cache/reasoning或把模型用量加到Lucy字节。父入口／子attempt分别输出；模型跨问询无可靠归属仍只保留未归属桶。

每个输入安全不代表聚合安全。任意count／sum／min／max或valid／missing结果超出JavaScript安全整数域，或SQLite整数SUM发生overflow，**整个本次结果**返回 `state=unavailable,reason=numeric_overflow,coverageComplete=false`；所有数值结果（包括分组计数、sum／min／max、valid／missing及摘要数）均为null，不返回已经算好的部分组。禁止转REAL／浮点近似、截断、环绕、归零或只将溢出字段置null而声称其余完整。实现须在安全整数读取模式／精确整数检查下识别，不能先转JS Number丢精度后验证；SQL整数异常映射同一numeric_overflow，不扩大扫描预算。独立金样必须含同组两个MAX_SAFE_INTEGER（JS边界）和1025个MAX_SAFE_INTEGER（SQLite64位SUM溢出）两臂。

读取只用SQL JSON白名单提取和索引下推、有界批次，不在Node拉全窗JSON；原inquiry分组仍按`inquiryKey/association/invocationKind/usageClass/usageSchemaKey/provider/model`顺序，新分桶按上段固定consumer／asset tuple后接原分类轴，以SQLite BINARY排序（null先于非null），同snapshot次序确定。无论哪个groupBy，**全部复合组共同最多100组**，不是每consumer／asset各100。SQL最多读前101组探限；超过只返前100，`state=partial,reason=group_limit,coverageComplete=false`，计数仅描述返回组，不当query完整合计。coverageComplete只指分组返回完整，不证明底层消费／模型来源覆盖。无通用分页／cursor／继续键、不承诺101组可取全；可见可信inquiry／consumer／完整资产精确过滤或缩窗是新请求新cohortRef，不能无限自动拆窗取全。预算仍2秒、超时unavailable，整数overflow规则不变；不新增定时汇总、长期事务、全窗缓存或GET写副作用。

## 5. 迁移、保留与主路径

- schema additive：nullable列＋可选usage表／索引在既有审计schema迁移owner串行接入；不全量回填、不重写旧行、不改变现有权限／预算。旧行以及进程崩溃后仅由账本重建的行保持cost_capture_json=null；重建 duration_ms=0 仅占位，不能当新有效0耗时。缺schema时采集局部unavailable，不让查询新增拒绝。
- cost JSON与access_log同寿命，由REQ-0219父调用／问询整组清理自然删除。新model表在本条登记到保留矩阵并接实际audit-retention删除分支：confirmed事实随父问询最后活动365天整组删除，且所有model事实在固定captureAnchor满365天时均到期；unassigned只按此固定anchor，不跟随后来出现的operation／inquiry升级或重设时钟。operation只是安全引用，不承诺仅operation事实随调用清理。清理与writer共用审计owner短写事务，删除问询时先删除其confirmed model子事实后删除父；每批≤1000、断点可续，事务内重检归属及到期。即使无FK也不能留已删父的confirmed孤儿。
- 迟到／重投规则与清理共同生效：旧完整qcfm1键的anchor过期返回expired，PK清理后仍不能按本次接收now续命；已有confirmed行父已删返回expired_parent。PK已删且anchor仍有效、但父不可证明存活的重投，最多成为unassigned/null inquiry，不复活已归属事实；首次有效规范化结果随后冻结，不自动升级。本条不保证保留窗外永久去重，也不为此增永久tombstone、网络查询或重试队列。
- 原审计写入／去重语义不变。新增计量编码异常必须降为null／missing并继续原审计流程，不能让计量扩展使本来可写的审计整行失败；既有审计自身故障仍按原合同报告。不得放宽已有提交门／权限门以掩盖失败。
- 本条cost是可缺失telemetry，不是security ledger义务事件，不具崩溃重建保证；即使准备响应已有security证据，也不承诺对应cost已持久化。缺失只按read availability／completeness和既有采集健康诊断披露，不从账本大小、duration占位或结果值反推补数。
- consumption／资产／版本元数据随cost明细同寿命，仅在原明细保留窗内可复算；迁移前／采集规则生效前／缺失字段或请求覆盖已到期历史时，返回`historyCoverage=partial/unknown`及`pre_capture_or_legacy/outside_retention/coverage_not_proven`原因，不声称连续覆盖或企业消费为0。最早一条日志／版本号不证明从那时完整；已观测记录0只描述观测集合。多年趋势／跨保留期报告需要后续明确无正文汇总保留或导出合同，本期不加复杂rollup、永久事实或延长明细保留。
- 采集只保留既有长度／单调读数和有界摘要；不新增网络、await、重复大payload编码／buffer，不等待可选model usage；缺生产producer也须纯MCP正常问数。额外JSON≤8192B、attempt摘要≤16、model行≤4096B，批量≤32。
- Docker lean同形300调用采集关闭基线与候选对照：新增同步采集工作的每调用均值差≤`max(1ms,基线同步采集均值×5%)`，方法固定为同一专用计量钩子单调计时的sum/count，保留所有样本；不把网络／模型等待计入该差，不主张p95或用户端到端。测程不得为通过预算重序列化全量或关闭必需字段。场景含最大元数据、重试与采集失败，并行纯MCP合法调用全部成交。

## 6. 核心流程（伪代码）

```text
on existing authenticated ingress:
  ctx = verified runtime context + event-time inquiry association or unassigned
  retain admitted byteLength and original monotonic origin when actually available
  invocationKind = actual admitted rpc method; usageClass = existing classifier
on existing execution args encoding / response prepare / attempt boundary:
  copy only existing originalBytes / summary.bytes / monotonic values
  never reserialize full payload; never store response values in cost metadata
on actual final decision / resolved asset / dispatch / returned knowledge reference:
  synchronously freeze available consumer, typed asset/action/version and runtime/decision refs
  do not requery current registry/auditMeta or infer adoption from request text
on actual handler end-return / close / safety settle:
  if cost.firstEndMono unset: synchronously lock nowMono + endBoundary (first-wins)
on existing audit finalization:
  use locked cost end-origin, never finished.durationMs or a late recordAudit now
  build bounded cost_capture_json (unknown -> null/reason; >16 attempt summaries -> partial)
  include fixed consumption skeleton, <=16 prioritized refs, shared 8192B
  byte budget -> drop attempt tails, then lowest-priority refs, update omissions/partial
  if cost encoding invalid: cost = null; report local missing; continue original audit
  existing operation-id idempotent write includes cost in same row transaction
  replay -> original row, no additive counters; ledger-only recovery -> null/reconstructed

writeModelUsageFinal(verifiedCtx, finalSnapshot):
  verify internal producer capability / immutable scope / full qcfm1 key-anchor-ctx binding
  reject delta/cumulative/unknown keys/oversize/invalid time or token values
  in short audit-db write transaction:
    anchor <= now-365d -> expired, even if PK no longer exists
    existing confirmed with non-live inquiry parent -> expired_parent
    first insert: live visible confirmed inquiry -> bind; otherwise unassigned/null inquiry
    existing row: retain first normalized association, never auto-upgrade
    compare existing PK revision + canonical hash + immutable identity
    insert | replay | stale | conflict | replace-with-higher-final-revision
  on failure: return safe internal result; never reject the original tool/model result

readCostCaptureSummary(verifiedReadCtx, sameSourceAndCohort):
  authorize original audit scope; use short read snapshot and fixed UTC half-open bounds
  time column = lucy access_log.ts | model finished_at, never observedAt or retention anchor
  filter by source/schema/association/invocation kind; capture access upper id
  SQL count/sum/min/max with valid/missing; separate parent/attempt and all unknown buckets
  groupBy fixed enum; dedupe operation first; asset buckets do not copy/allocate call cost
  unsafe integer or SQLite SUM overflow -> whole result unavailable/numeric_overflow, all numeric null
  no known model fact -> unknown capability + null usage; no invented completed answers
  order fixed group-key tuple; take at most 101 to detect >100
  >100 -> first 100 only, partial/group_limit/coverageComplete=false; no cursor or continue key
  derive cohortRef from normalized query/source/schema/boundary/snapshot, not caller cohort
  budget limit -> unavailable explicitly; no unbounded JSON scan or automatic full-set loop
```

## 7. 验收

| ID | 必须可观察／可打假的结果 |
|---|---|
| SC-01 | 独立多字节金样验证三类UTF-8字节各自边界；executionArgs取同次掩码后canonical截断前originalBytes，prepared只用handler_buffer；日志截断／改发／未送达不改称实际送达。计量列／model表／读结果检索不到提示词、结果单元格、凭据与原文哨兵；不二次序列化大payload |
| SC-02 | 正常、ACL拒绝、预算终止、早退、直接写出、准备失败／流中断各有事实或明确null与原因；旧行／账本重建保留null，duration0占位不计valid。无model来源时模型usage为unknown而非0，纯MCP仍成交 |
| SC-03 | 同operation投影重放不增加计数；一次真实外层重试与一次内部恢复重试分别计入口／attempt；父子sum不相加。17项摘要保留前16＋omitted=1且partial，总数能证明时仍17、无法证明为null；不以数组长度伪造完整次数 |
| SC-04 | 两个重叠调用的本地耗时和sum可独立核对，累计可大于观测跨度；wall clock跳变不污染单调耗时。新cost在handler_response_end_return/connection_close/safety_settle首次同步锁end+boundary，三臂及后续触发first-wins；end之后延迟observation／auditMeta／recordAudit不拉长新handlerElapsedMs，不能复制旧finished.durationMs，旧trace／duration不改；不冒称异步prepare／fsync／socketfinish／用户端到端 |
| SC-05 | tools/call、resources/read、prompts/get、协议、评测probe、legacy未知逐桶核对；probe双条件，queryGrade与全部tools_call分开。可信主体／实例／项目／问询事件快照不被body或后改配置覆盖；项目未知／candidate／unassigned不伪造confirmed，跨主体引用不挂接且合法原查询不受阻 |
| SC-06 | typed内部model port正反集成夹具必做：无注册producer／伪造ctx拒绝；final插入、同rev同hash重放、同rev冲突、低rev stale、高rev原子替换、并发竞争、不可变scope／model变更；delta／session累计／负数／超限／未知键拒绝。工厂qcfm1完整key／anchor与ctx绑定、畸形key／篡改anchor拒绝；存活可见inquiry且ctx确认时允许access尚未落库，只有op／candidate／无可证父均unassigned/null且以后不升级。无真实生产producer不造记录、不要求宿主适配 |
| SC-07 | 同source/schema与派生cohortRef轻加工对独立expected；Lucy仅access_log.ts、model仅finished_at入窗，observedAt／anchor对照负控，旧／重建行入窗但缺值，model修订只影响下次snapshot。零／null／legacy／reconstructed／候选／未归属分列，高revision替换不累加；两个MAX_SAFE与1025个MAX_SAFE两臂均整结果unavailable/numeric_overflow、所有数值null，不转REAL或给半份。拒自由cohort／cursor；100／101组稳定排序，101组partial/group_limit/coverageComplete=false无继续键，不冒充完整；可信inquiry单查／缩窗新cohortRef不自动取全；2秒超时unavailable，禁止父子／token重叠双加、完成问答／p95／价格 |
| SC-08 | 旧库additive迁移不回填，cost随父清理；model confirmed随问询整组清理且所有事实固定qcfm1 captureAnchor365天到期，unassigned不跟op／后续inquiry改变保留。364／365／366天、清理后同旧key重投／高rev／PK消失仍expired；已有confirmed父删→expired_parent，无可证父最多unassigned/null。父先存活但access未落正控、清理先于首次写负控、首次规范化后父才出现不升级；每批≤1000、并发／中断／回滚无confirmed孤儿／误删，无永久tombstone／security写删 |
| SC-09 | Docker lean同形300调用按§5局部同步均值门、各元数据容量界限通过；无新增await／网络／全payload复制；采集编码失败、model表忙／不可用、无producer时原权限／预算／结果与并行纯MCP合法成交不变，既有审计自身故障不被吞没 |
| SC-10 | 内部读写均验证受信ctx／原审计权限和scope，跨主体／项目与未知producer负控；新字段只供本条内部读口，不自动进入旧HTTP DTO／CSV或public工具。工具清单、HTTP路由、导航、WebUI、既有usage KPI及0218/19/20版本／SC不因本条改变；只metadata fixture不冒充生产适配或UAT PASS |
| SC-11 | consumer以实例＋已验Agent／principal识别，缺Agent／生命周期／actor／client来源各有null／missing；actor仅治理声明、clientInfo／UA分别标声明／观测，不推成人数或跨Token轮换实人身份。可信runtime／既有governed mapping才可填app／purpose及可得映射版本；缺映射为null，伪造body／Token label／问句／后改配置不能覆盖事件快照，无新配置UI或行为classifier；身份缺失时原合法纯MCP仍成交 |
| SC-12 | 八类asset按完整namespace／稳定key／action／stage／version来源核对；同名跨连接／schema不合并，metric／route／template只在实际解析producer点取ID／可得版本，未解析仅requested_ref／missing，identity hash不当content version。目录discover／Wiki注入／拒绝／实际query_attempted不互换成已读取或采用；source_map_reverse不升置信，Skill／Wiki版本取事件值不后查。覆盖已知完整、partial、not_observed、not_applicable及knownDistinct/retained/omitted null语义；16／17 refs及共享8192B竞争严格按attempt尾→低优先ref裁剪，更新partial／遗漏、不截key。1operation×3assets与重复source行／角色连接，仍仅1调用成本，不分摊每表bytes／耗时，不增网络／编译／业务payload复制 |
| SC-13 | captureRule／分类／归因版本、真实runtime/build/KTX与最终实际decision／resolver版本各带来源／缺失；outer allow v1→内部复验v2→auditMeta v3负控只可取实际控制的v2及stage，不拿v1/v3或boot/cohort/身份hash冒充。资源版本未知不阻断；结果引用原多轴而非任务成功，返回行数不标扫描量、bytes不标tokens。固定groupBy inquiry/consumer/asset/asset_action/asset_version及精确过滤对独立expected，asset只关系数／distinct调用／valid缺失，成本null+not_applicable，全部复合组共100上限／101 partial、2秒／overflow旧规则保留，无排行／趋势UI。365天内／legacy／采集前／到期历史正反区分historyCoverage partial/unknown，不声称企业全历史或零消费；多年趋势仅后续留存依赖 |

SC分母固定十三项；原SC-01–10四修与原夹具保留，SC-11–13为v0.2增量，QA总前置QCF-R0不是新增产品SC。测试真值使用预写metadata／独立客户端动作和同边界编码／单调时钟，不由被测轻加工倒算。测试包／脚本均为未来交付，当前NOT RUN；不得以文档lint、单测或内部金样冒充正式UAT。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据／补偿 |
|---|---|---|---|---|
| P1 问数方 | 问数工具可用，成本边界不完整；报告面不涉及 | 问数流程不新增必填、宿主适配或结束上报；报告面未触碰 | P1·问数面＝／P1·报告面＝ | SC-02／09同时验证缺能力与合法纯MCP成交；采集故障局部missing |
| P2 治理方 | 现有口径／授权配置 | 无页面、配置或角色变更，语义口径面／权限授权面原路径未触碰 | ＝ | SC-05／10维持原权限和配置不回写 |
| P3 运维方 | 运行计量缺边界；升级未含本schema | 运行观察有可复算元数据；交付运维多nullable迁移／清理覆盖 | P3·运行观察面↑／P3·交付运维面↓ | 补偿：无回填additive迁移、分批可续清理与局部降级；SC-08／09（对应QCF-08／09）验证；**不违反“主路径可用性优先”**——见下方交付运维面实况与恢复说明 |
| P4 管理层 | 易把工具次数／Token凭据当完整问答成本；消费者／资产／版本证据不统一 | 可为未来报告保留消费关系及覆盖，但本期无看板；业务结果面未触碰 | P4·口径质量面↑／P4·业务结果面＝ | SC-07／10–13不产生完整问答／费用／资产采用／全历史假主张 |

> **P3·交付运维面 `↓` 补偿实况与主路径判定（对齐 `user-personas.md` §4.2／§4.4）**：
> - **可达部署实况**：本机与常规单实例 **Docker Compose** 升级／重启／回退实况（保留既有 named volume 与既有 `audit.sqlite`）。
> - **运维继续完成原任务的路径**：① 升级时由审计 owner 执行幂等 `nullable additive` 迁移（不回填历史行、不改既有表主键或只读契约），运维按原流程启动即可继续服务并保留既有访问日志；② 若需回退至旧版或遇到新增成本表/清理异常，既有 `access_log` 主表与原保留逻辑保持兼容可读，新增采集/模型表异常仅局部降级为 `missing`/`unavailable`，不影响既有重启、备份恢复与审计留痕；③ 保留期清理按 `≤1000` 行分批可续、支持断点续跑且不触碰 `security.sqlite`，避免长锁阻塞正常运维。对应步骤挂接 **SC-08／SC-09** 与 **QCF-08／QCF-09** 验收。
> - **主路径可用性优先判定**：**不违反**。新增的是可幂等回退的内部可观测 schema 与分批清理覆盖，不增加必填部署配置、不阻断原服务启动/升级/恢复主路径，也不影响纯 MCP 问数成交。

## 第一性原理、环境与边界

主路径可用性优先：采集、optional usage与轻加工失效只能降低观测完整性，不新增查询拒绝、自动重放、预算扣减或无限恢复。受信ctx／白名单约束和同身份合法MCP成交须同时验，不能只测拒绝。KTX只作为既有调用目标，本期不修改其源码、强行接入内部模型usage或新增构建补丁。

默认本机Docker lean，小量隔离合成调用足够；复用named volume、先check身份／schema，禁止默认scale／target-10k造数。未来Compose显式项目名、`docker compose -f deploy/compose/<file>.yml -p <project>`，一次性任务run --rm，结束down保留卷；本轮只文档不启动。非WebUI采集／内部接口不要求浏览器，不主张用户端到端或客户部署支持。

## 交互合同豁免

- 原因：本条仅新增内部采集字段、SQLite元数据和内部轻加工，不改变用户可见 WebUI 表面，不新增HTTP／MCP工具或导航。
- 不改变：所有页面、按钮、筛选、下载文件与客户端提问步骤；模型能力缺失不增加用户操作。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- `cost_capture_json`、VerifiedCostContext、model_usage_facts、requestEnvelopeBytes、executionArgsBytes、responsePreparedBytes、handlerElapsedMs、modelCallKey／revision 均为纯内部技术字段；本期不新增UI文案／产品概念。这里“成本”指可观察工作量，不代表货币金额。
- consumption、consumer、attribution、typed assetRefs、resourceCoverage、captureCohort、outcomeRefs及固定groupBy是内部计量字段，不是新增产品导航／用户任务分类；`source`计量来源与kind=source的数据资产分开，resource identity hash与content version严格分开。
- 模型计量tokens与访问凭据Token严格分开；UTF-8 bytes不得显示成tokens，prepared不得显示为delivered；未来若增加用户可见面须先登记术语及相应交互合同。

## Design System Compliance

### Referenced Specs

- [新建／改版页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)；本期无页面，作为范围边界引用。

### What This Change Follows

纯后端／内部接口，复用原审计路径；不创建控件或用户流程。

### Exceptions (If Any)

无设计系统例外；WebUI布局与前台浏览器验证不适用。

### Follow-up Needed

未来看板／统计产品另获范围授权并补交互、术语与前台验收；不作为本期采集前置。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-12 | 按委托人0.43仅采集／埋点／轻加工裁定独立起草；冻结Lucy边界、可选内部model最终snapshot、verified context、additive schema、清理与SC-01–10；S1、仅文档、未实现／NOT RUN，不改变既有三主合同。 |
| v0.1-draft 澄清 | 2026-12-12 | 轻加工最多100组，超限仅partial/group_limit/coverageComplete=false；固定排序，无通用分页／继续键，cohortRef服务端派生；澄清SC-07，不增SC或运行授权。 |
| v0.1-draft 阻断修订 | 2026-12-12 | 新cost首次settle锁定同源end，不复制旧trace duration；读窗口固定access_log.ts／model finished_at，聚合整数overflow整结果unavailable；qcfm1固定anchor、过期拒写与存活inquiry同事务验证，不可证关联unassigned／不升级；同步SC-04／06–08，阶段授权／NOT RUN不变。 |
| v0.2-draft | 2026-12-12 | 按未来企业Agent数据消费报告底层目标补可信consumer／可得用途、有界typed资产及动作版本、事件时runtime／最后实际决定引用、coverage与固定轻加工分桶；共享原8KiB／100组／365天边界，不分摊资产成本、不采正文或引入router／金额／看板。原SC01–10四修保留，新增SC11–13；S1、无终稿确权／运行授权、未实现／NOT RUN。 |
| v1.0 | 2026-12-16 | S2 终稿确权后按开发授权实现采集底座；本地单测覆盖 SC-01–SC-13。QCF-v043 仍 NOT RUN，不把单测写成 UAT PASS 或 S5。 |
| v1.0-s5 | 2026-12-16 | 补齐 revalidation stage 观测与隔离事务回滚故障注入、消除 QCF-09 250ms 观测污染；独立隔离 Docker lean 执行 QCF-v043 全部 14 用例 PASS（exit 0），归档 S5 报告并同步三台至 S5。 |
