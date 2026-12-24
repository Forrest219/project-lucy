# 指标日常维护职责分授与受控状态变更 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 稳定 ID | REQ-0253 |
| 版本 | v0.2 |
| 日期 | 2026-12-25 |
| 阶段 | S2 |
| 状态 | S2｜终稿已确权（v0.2，2026-12-25 独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0253-s2-independent-review.md)）；设计冻结，未获本功能运行开发授权；未执行 UAT |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 |
| 目标版本 | v0.45.0（计划标签） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 委托人批准 0.45 第二批套件推进至 S2 定稿；本次不做实现、不做 UAT。计划标签不产生上线放行，不覆盖既有功能授权与证据 |
| 需求正文 | [REQ-0253](../backlog/entries/REQ-0253-delegated-metric-maintenance.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) |
| 总纲与上游定稿 | [产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限与授权总纲 v1.0](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：指标日常维护职责分授与受控状态变更在本条定义接口上成立，旧合法主路径仍可完成。
- 本条出口：SC-01–SC-08，含能证伪本条的不变量、正反对照与局部故障检查；本次仅设计。
- 不在本条出口：整候选发布取证、多副本高可用、第三方模型合规或任意客户环境上线证明。
- 上线关系：本条收口不表示可上线。

## Before／After 与用户场景

REQ-0241的0.42接口表允许Admin／Ops读，但CRUD及导入只限Admin。After：在0.45职责策略已启用且具明确grant时，王五按获授域／对象处理普通维护和导入；认证／弃用／删除等高影响动作分别授权，CIO继续拥有账户和高危发权资格。本条不把0.42基础实现改成未开发，也不以本次文档授权直接改其运行权限。

CIO-03对应授予与执行分离；OPS-01／02／04对应Excel字典导入、局部口径修改和最小维护工作；SYS-04不要求系统运维决定财务规则；EXP-03要求维护后查询依据可核对、旧合法问数不被新权限拖死。

## 依赖与生效边界

继承REQ-0240的数据契约／稳定ID／双状态机、REQ-0241导入与原子存储、REQ-0242可选轻量发现及同源ACL。依赖REQ-0251的已提交职责策略与REQ-0252稳定能力身份。该权限增量仅在明确启用的0.45策略代中生效；legacy沿原合同并标示未隔离，不通过Ops／Admin标签猜测新grant。既有导航不变，0.42已确认的入口不构成此次新增导航授权。

## 主体、对象 scope 与完整读取面

以下仅在 [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) 的 `enforced` 策略代启用；0.42／legacy 接口和既有授权继续按原合同。WebUI 主体是经过原认证与 CSRF 校验的不可变 `account_uid`（代码锚点：`webui/server/auth/admins-store.ts` 与 `webui/server/auth/account-state.ts:65,116-142`），从 REQ-0251 已提交 `duty_grants` 匹配不可拆的 `(capability_id, action, view, scope)`，严格遵循 REQ-0251 v0.2 的**单条 grant 原子匹配后再逻辑 OR** 公式（禁止跨 grant 拼出 `grantA.capability × grantB.scope` 或静默提升 `view`）；不替账号虚构 Agent，不把其范围拼到某个 Agent 的行权限中。实际能力及 action/view 对应由 REQ-0252 注册表（`webui/server/mcp/tool-registry.ts:766-774`）声明，未登记不放行。

规范指标对象是当前模型的 `<domain>.<name>`；`key` 在本条只指此完整 ID，不指显示名。对象范围编码为 `metrics/<domain>/<name>`；域范围必须显式声明 `metrics/<domain>/` 的路径段边界，不以字符串前缀、空 scope 或 `*` 表示全部。创建尚不存在的对象时仍以声明目标的规范键及域边界完整授权；重命名／跨域移动同时授权原键和目标键，不能因目标不存在跳过。现行路由锚点：`webui/server/metrics.ts`（含 `L286` `/api/metrics/binding-options`、`L293` `/api/metrics/health` 及列表／详情／写入／导入路由）。

绑定来源为 committed source map 的 `(connection_id, canonical_source_key)`，其中 `connection_id` 遵循 [REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3 冻结映射（平台遥测连接 `platform-telemetry`／`lucy-ops` 不得隐式暴露为业务指标绑定候选）。WebUI 使用站点职责中的独立来源元数据能力（注册表契约名 `source.metadata`，动作 `list/read`，视图 `metric_binding`）及显式 connection/source 对象范围，不使用账号到 Agent 的隐式映射。来源元数据权限只提供列、度量、维度等获授结构，不执行 SQL、不返回事实行，不自动产生 MCP／业务查询权限。指标写范围与来源元数据范围是两个必要条件：每个条件各有一条完整 grant 覆盖对应能力／动作／对象，禁止拆拼某一条件的 capability、连接和对象片段。

| 现有端点／读取面 | enforced 目标投影与授权 | 无权／缺证行为 |
|---|---|---|
| `GET /api/metrics` | `metric.read` 的 `list/dictionary` 范围先过滤指标，再在该可见集合上处理既有筛选／搜索；`domains`、`counts`、域错误均来自同一授权集合。counts保留原“筛选前汇总”含义，但只统计可见集合 | 无任何metric.read通道为403；有通道但无可见对象为成功空集合，不能带全局计数、隐藏域名或原始文件错误 |
| `GET /api/metrics/:id` | `metric.read` 的 `get/dictionary` 检查规范对象；绑定字段只有同时具备该source的元数据read范围才完整展示 | 未授对象与不存在对象统一404。可见指标的未授绑定字段给固定“来源范围未获授”占位，不返回连接／表名、表达式及列；客户端不得将占位写回业务Schema |
| `GET /api/metrics/health` | `metric.read` 的 `health/summary` 仅汇总获授指标，逐项来源／绑定问题还需source元数据read；同义词冲突只比较可见指标 | 不返回未授指标的冲突名称或全局健康计数；无权来源详情不可见，缺少可证明状态如实标为未知，不伪装健康 |
| `GET /api/metrics/binding-options` | 以 `metricId`（编辑）或 `targetDomain/targetName`（新建）的query参数确定指标上下文；先核对该对象的read或create／binding.apply权限，再只投影source.metadata的list/read范围，列／度量／段均同源裁剪 | 没有指标上下文或相应通道为结构化400／403；有指标权限而没有来源候选则返回授权内空候选，不暴露全连接清单；缺元数据仍保留draft+unbound保存。手填source不能绕过服务端相同检查 |
| 现有详情／列表query的回执模式 | 下节定义的receipt查询先独立处理，不以指标是否仍存在决定能否查回 | 仅当前合法主体可读其授权范围内操作回执，不因知道operation_id泄露目标或结果 |

任何详情／健康输出中的 SQL、绑定源字段和错误均经同一投影，不能由下载、深链接、浏览器缓存或手填对象绕过。未授来源的绑定占位使现有全量 PUT 无法安全保留该字段时，UI明确禁止改写绑定并提示补授来源元数据；不把占位或缺失字段当成unbound覆盖旧绑定。已有未修改的绑定可在服务端按本次对象revision核对后原样保留，普通业务字段修改不隐含清除绑定。权限已证但来源运行不可用时，按 REQ-0240／0242 的软引用／健康合同披露，不要求数据库在线才可保存纯口径草稿。

## 能力、对象与完整生命周期矩阵

| 能力契约名 | 动作及范围 | 预演要求 |
|---|---|---|
| `metric.read` | 上表的list/get/health及dictionary/summary视图，各自完整授予 | 只读，无业务写 |
| `metric.draft.create/update/import` | 新建草稿、更新草稿、导入draft+unbound | 普通草稿新建／保存无强制预演往返；导入沿既有dryRun |
| `metric.binding.apply` | 绑定新增、更换、修改公式／维度或解除；除指标范围外核对涉及来源的元数据范围 | 高影响；不能借普通PUT隐含修改 |
| `metric.certify/uncertify/certified.update` | 认证、撤回认证到草稿、已认证定义维护分别授权 | 高影响 |
| `metric.deprecate/restore/deprecated.update/delete` | 废弃、恢复废弃为草稿、维护废弃定义、删除分别授权 | 高影响 |
| `metric.move` | 改name或domain导致ID变化；原／目标分别完整匹配 | 高影响；移动不隐含状态／绑定写权 |
| `metric.receipt.read` | 当前账号本人操作的脱敏回执，按原操作对象范围授予 | 不准继续原写入；不自动包含业务定义全文 |

这些名称是待注册的稳定能力契约，不成为新站点角色。高影响业务治理可委托数据责任人；不要求每次CIO审批，也不等于账户／全启用表／allow.ops发权。账号owner标签不自动取得上述维护能力。

状态矩阵的基础能力适用于**仅该状态转移**；同一请求另有非状态业务字段修改、绑定变化或移动时，必须叠加后文能力，不允许只凭目标状态降格。`updated_at/updated_by` 等服务端派生元数据不算用户业务修改。

| 当前状态 → 候选状态 | 基础所需能力 | 行为 |
|---|---|---|
| 不存在 → draft | draft.create | 按目标域／键授权并检查不存在 |
| 不存在 → certified | draft.create ＋ certify | 高影响预演；同时满足认证数据完整性；不能用POST绕认证 |
| 不存在 → deprecated | draft.create ＋ deprecate | 高影响预演；如实保留废弃状态，不假称已认证 |
| draft → draft | draft.update（无业务变化则只需获授读取） | 普通维护；绑定／移动按额外能力 |
| draft → certified | certify | 高影响；同时改业务定义加draft.update |
| draft → deprecated | deprecate | 高影响；同时改业务定义加draft.update |
| certified → certified | certified.update（无任何变化时为读取） | 有业务修改即高影响 |
| certified → draft | uncertify | 高影响；同时改业务定义加certified.update |
| certified → deprecated | deprecate | 高影响；同时改业务定义加certified.update |
| deprecated → deprecated | deprecated.update（无任何变化时为读取） | 有业务修改即高影响，不能走draft.update |
| deprecated → draft | restore | 高影响；同时改业务定义加deprecated.update |
| deprecated → certified | restore ＋ certify | 高影响、一次计划完整覆盖两动作；同时改定义加deprecated.update |
| draft／certified／deprecated → 不存在 | delete | 各自具体对象上的高影响删除；不接受DELETE夹带业务改写 |
| 其他状态／未知转移 | 无 | 校验拒绝、零业务写入，不按默认draft处理 |

“业务定义修改”包括显示名、说明、公式、同义词、格式、负责人、caveats等持久业务字段；状态独立于binding进度与健康度。绑定差异另加binding.apply，新增／保留／更换来源的敏感检查按真实引用执行；解除坏绑定不要求来源数据库在线，但仍校验已有规范source范围。name/domain改变另加move并覆盖两键；同时改正文／状态／绑定时动作集合取并集，各目标逐项完整授权，不能拼grant片段。所有判断在锁内从当前持久条目和规范候选重算，客户端自报状态、capability或旧预检不是依据。

导入只能draft+unbound；沿[REQ-0241 §1.3](lucy-20261211-metric-webui-form-spec.md)既有合同，certified／deprecated条目始终受保护，字段／格式／资源上限及原冲突策略保持。每行按真实domain/key先授权，任一越界行整批零写，不能以allowPartial跳过越权；合法行格式错误是否允许部分导入仍沿REQ-0241的显式选择合同。

## 线级预演、CAS、幂等及回执

### 固定命名空间与记录

复用 REQ-0252 的共享持久operation权威，不能在metrics路由另起幂等库。稳定键固定为 `(instance_binding, original_actor_namespace, operation_namespace_id, idempotency_key)`；WebUI主体命名空间为`webui:<account_uid>`，指标变更统一映射到注册表显式配置的`metric_maintenance` operation_namespace_id。action、schema版本、对象及有效参数进入受校验指纹，不进入另一组键；同key换动作／对象／参数为409冲突。未来别名／schema映射和旧格式decoder遵循0252，不能靠换路由名或别名再次执行。

预演记录含operation_id、主体UID、规范动作集合、旧／新对象键、业务候选指纹、对象与涉及域的base revision、引用依赖摘要、duty generation/digest、expiry、confirm_digest；摘要按版本化规范字节生成，不信客户端重算。记录预演只写受控操作元数据，不改指标业务文件或绑定进度。过期前执行、过期后仅可查终态，不能重放业务效果。

预演记录的operation_id先作为未执行计划身份；它不单独认领一个业务幂等key。首次真实提交在共享持久事务内将该计划与稳定key关联并唯一认领，后续不能将同一计划关联为第二次效果。展示当前定义／差异的预演还须具备该指标的metric.read与涉及字段的来源元数据读取范围；写权不隐含敏感读权。变更回包与回执同样经读取投影，无读权时只返回获授的脱敏操作终态，不借保存回包泄露原条目或保留绑定。

### 请求与响应

| 场景 | 原HTTP路径的控制字段 | 可执行结果 |
|---|---|---|
| POST／PUT／DELETE可选预演；高影响必做 | 原方法／路径query `dryRun=true`，原业务payload；DELETE不带业务定义。导入沿body.dryRun，query与body同时出现而冲突则400 | 原Fastify包络中返回`data.preview={operation_id,confirm_digest,base_revision,expires_at,required_actions,targets,diff,impact}`；不改业务Schema |
| enforced中的新变更请求 | 所有写携带`Idempotency-Key`；普通草稿不强制预演，服务端认领时生成operation_id。高影响另带`X-Lucy-Operation-Id`及`X-Lucy-Confirm-Digest` | 同一业务调用不要求额外MCP前置或人工审批；缺控制字段为428，并提供原路径预演／补字段下一步 |
| 更新／删除高影响提交 | `If-Match`带预演返回的单个强revision（不接受`*`）；跨域和引用依赖revision留在服务端预演中 | 在写锁内CAS；不匹配为412，零新业务写入并要求重新预演。普通草稿若主动带If-Match也必须校验 |
| 新建即certified／deprecated | `If-None-Match: *`及有效预演；无现有对象，不伪造一个If-Match值 | 锁内证明目标不存在且预演域／依赖状态仍一致；冲突为409／412，不覆盖已有对象 |
| 回包丢失、处理中或已删除对象查回 | `GET /api/metrics?operation_id=<id>`，或`GET /api/metrics/:original_id?operation_id=<id>` | receipt query模式先于普通列表／对象存在查询分派；原始路径ID必须匹配操作的原／目标键。返回`data.receipt`，即使DELETE已使对象不存在仍可查；不新增导航或Tab |

对象revision为版本化规范序列化的当前持久指标及其键的强内容摘要，返回值作为带引号的ETag／base_revision使用；不是客户端时间戳。跨域目标存在性、域文件代次及引用依赖另绑在预演指纹内。缺revision、弱值、多值或非法格式不静默忽略。旧对象已被删除且本次尚无operation时按原对象404处理，不能靠查询预演获得隐藏对象。

回执模式按**当前已认证同一account_uid**及已存规范目标重新授权：当前仍完整覆盖原动作集合，或明确具备这些目标的receipt.read，才返回许可范围内的脱敏终态；receipt.read不允许继续执行。记录不存在或不属于当前可读范围统一404；过期／停用主体沿原认证拒绝。无当前写权者最多读取另行获授的安全终态与下一步，不返回业务定义、diff或未授来源。删除后授权可使用已存规范键与当前grant判断，不能因对象不存在跳过授权。

回执至少分列prepared、claimed/pending、persisted、completed、not_applied、recovery_required及失败原因，含operation_id、原／新对象键的可见投影和安全下一步。对象已变更／已删除不是认定成功的唯一证据。

### lookup先于新操作CAS

1. 原认证后解析最小路由、模式、稳定键与静态字段；先核对指标通道，不向无通道身份披露业务诊断。
2. 在0252共享操作锁／持久事务内，先查原／规范索引及幂等键；再用已存原始目标、动作指纹和当前权威复核。已完成操作返回原许可回执，不再对“本次写前revision”与已经改变的当前对象做CAS，也不因成功DELETE后404而重新写。请求控制字段必须与已存操作相符，变造指纹为409。
3. pending／recovery_required返回同operation及查回下一步，不自动生成新key重做，不重复执行成功组；仅已认领执行者／受控恢复过程可继续。明确not_applied才允许按当前状态重做预演，不能把结果未知当未执行。
4. 仅对真正的新操作读取当前对象／候选，计算动作集合、完整scope及所有预检；高影响必须带绑定到本operation的有效预演。普通草稿同样在锁内复核当前授权与对象差异，再认领操作，不增加必经预演往返。
5. 顺序锁定涉及域（字典序）及原权威写窗口，重读职责／对象／引用代次。授权收窄、候选冲突或依赖改变使旧预演失效；不因同人还叫Ops／owner继续写。提交前拒绝为零业务写，原表单保留草稿并给同入口重验。

## 持久意图、跨域效果与中断恢复

**现状锚点与剩余缺口（`main @ 2a8feae9` 实核）：** 现行 `webui/server/metric-store.ts` 已在单进程内实现跨域移动回滚日志 `PendingMoveJournal`（`.metric-move-<id>.json`，`L380–L582` 含 `writeMoveJournal`/`markMoveJournalStatus`/`recoverPendingMoveJournals`/`ensurePendingMovesRecovered`）及进程内 `activeMove`/`moveGeneration` 读者重试（`L390–L391`、`L590–L632`、`L853–L945`）。但它仍**不构成**满足本条 `enforced` 模式的跨载体事务底座，剩余三项硬缺口为：（1）`PendingMoveJournal` 未与 `REQ-0252` 共享 SQLite 操作账本绑定 `operation_id`，崩溃回滚若静默 `unlink` 日志会丢失操作终态追踪；（2）`moveGeneration` 为进程内变量，无法向外部读者或多进程提供已提交目录代次快照；（3）损坏日志被改名为 `.corrupt`（`L516`/`L538`）后尚无受控恢复入口与隔离态反馈。本条 `enforced` 变更激活前必须补齐并验证以下跨载体持久意图／恢复协议，否则新写面不激活，legacy 既有范围不变。

后续存储协议必须满足以下顺序，不以“写锁内”冒充跨SQLite操作账本和YAML文件的原子提交：

1. 持有共享操作归属及有序域锁，在权威复核后，先在 `REQ-0252` 共享持久操作账本中唯一认领 `operation_id` 与写意图（before/after 摘要、staging 文件、写集、目标顺序、已完成组与恢复版本），并在 `.metric-move-<id>.json` 中写入同一 `operation_id` 引用；认领唯一约束与兼容索引同事务。事务失败时不写业务文件；意图已持久后也不返回业务成功。
2. 准备并校验完整后像，按基础存储协议落盘与持久记录效果。所有读者只消费最后确认的目录代；存在未确认的相关写集时，使用可证明安全的已提交快照，或对受影响读取返回可重试恢复中状态，不能让普通列表／MCP读取半移动结果。不受影响问数继续沿原路径。
3. 全部后像、源删除与目录代发布均确认后，先在共享操作账本持久记录 `persisted` 和最终回执，再清理 `.metric-move-<id>.json`；只有回执写入也确认才能返回完成。文件效果已发生但终态未落盘时保留 `pending`／`recovery_required`，不伪装 `not_applied`，不退回 legacy 授权或重新认领另一个 operation。
4. 重启及再次写入前，恢复协调器必须将 `.metric-move-*.json`（含 `.corrupt` 隔离件）与共享操作账本中的持久意图交叉对账，核对每个目标实际 before／after 摘要。全部后像成立时只补终态，不重做效果；全部前像且确认无效果时先在账本记 `not_applied` 再清理日志，禁止静默 `unlink` 抹除操作踪迹。混合、未知或出现第三种内容时隔离相关写集并给同 operation 恢复路径，不根据客户端重试猜成功。受控恢复在原锁／当前权威下使用意图中的可验证前后像完成或还原；失去写权不授权原调用方继续，合法数据责任人经已有授权与恢复入口接手。未恢复前不开放第二写者或隐藏部分终态。
5. 原导入允许的I/O部分结果仍如实按组返回，持久记录已成功组，重放跳过其效果；授权越界不是可部分成功类型，必须在第一笔写前整批拒绝。原子跨域移动不允许以“部分导入”终态掩盖半移动。

S3 实施开工前（启用前置，非 S2 设计阻塞）必须在配对 Plan 落盘跨载体意图对账接口、已提交目录代读写者清单与恢复入口验证证据；没有该证据不得判定 SC-04／SC-07 通过或激活 `enforced` 写面。

## 核心流程（伪代码）

```text
request -> original WebUI auth / CSRF -> committed duty mode
if legacy: original metric authorization / storage contract; no duty-isolation claim
else:
  require registered route/mode and current account_uid metric channel
  if receipt query:
    stored = sharedOperationStore.lookupByOperationId()
    reauthorizeCurrentReceiptScope(stored.actorUid, stored.targets)
    return permittedReceiptOrIndistinguishable404()  # 对象已删除也可查
  if ordinary read:
    visibleMetrics = filterByCommittedAccountGrantsBeforeCountsAndSearch()
    projectAllMetricReadSurfacesAndSourceMetadata(visibleMetrics)
    return withoutFactRows()
  normalized = decodeBusinessAndControlsWithoutTrustingClaimedState()
  namespace = registry.metricMaintenanceNamespace(instance, webuiAccountUid, key)
  under shared operation identity lock:
    prior = lookupCanonicalAndCompatibilityIndexes(namespace)
    if prior:
      compareStoredFingerprintOr409(); recheckCurrentAuthorityForStoredTargets()
      return existingReceiptOrRecoveryNextStep()  # 不重新CAS已完成对象
    preview = loadSpecifiedPreviewForHighImpactOrNone()
    current = readCurrentMetricAndCandidate()
    actions = fullLifecycleMatrix(current, candidate) + bindingDiff + moveDiff
    require completeCurrentMetricAndMetadataGrants(actions, oldAndNewTargets)
    under shared authority window + ordered domain locks:
      reload duty / object / domain / reference revisions
      rederiveActionsAndReauthorize()
      verifyNewOperationCASAndPreviewOrReturn412/428()
      persistUniqueClaimAndIntentBeforeFileEffect()
      invokeVerifiedBaseStorageProtocol()
      persistEffectAndPermittedReceiptOrRecoveryRequired()
      return truthfulOutcome()  # 不假装SQLite账本与多文件是一个事务
```

## UI与工作量

沿用metrics列表及现有Drawer／导入Modal，显示实际可执行动作和范围；王五可把Excel先导为草稿再渐进绑定，不要求把所有指标一次认证。无写权时说明需要的职责／范围及责任人，不让用户反复试按钮。按钮隐藏不替代后端校验；加载、失败和字段错误保留编辑／映射草稿。人工选表／映射等待与机器处理计时分列；不新增导航或分页Tab。

## 验收与完成定义

| ID | 后续必须核对的行为（本次未执行） |
|---|---|
| SC-01 | 同为Ops的系统运维身份不能读写未授指标；按账号UID的grant验证列表items/domains/counts/errors、详情、health与binding-options同源过滤。源metadata范围与指标对象写范围分别有正负对照，匿名／伪造Agent不生效，source metadata不返回事实行；无候选仍能保存合法unbound草稿。 |
| SC-02 | owner仅发权身份在enforced模式不自动获得日常指标写；经明确合法自授后可工作；高危发权和业务治理动作边界分别校验。 |
| SC-03 | 完整生命周期矩阵逐格正反验证，含POST直接certified/deprecated、certified→draft、draft→deprecated、deprecated正文维护；同包修改状态＋正文／绑定／键时需要叠加能力，不能用候选draft降格。未知转移拒绝，原Schema/binding进度/健康独立。 |
| SC-04 | 跨域／改名两键及涉及source分别完整授权；撤权、目标冲突、条目转认证和引用代次变化使旧预演失效。首文件成功后失败／崩溃时，读者不见半移动，意图和受影响范围可恢复，基础原子协议未完成不能判本条通过。 |
| SC-05 | 导入逐行按真实域授权，越界默认整批零写；原draft/unbound、保护certified／deprecated、格式资源和I/O部分终态合同均保持。 |
| SC-06 | 高影响预演与提交按线级字段绑定operation_id、摘要、主体UID、权限代次、动作、对象及引用；更新/删除强If-Match、新建If-None-Match分别正反验证，陈旧412、缺字段428零新写且同入口可重预演。普通草稿只带幂等key即可一次保存，原合法MCP问数同窗成交。 |
| SC-07 | 按0252共享稳定命名空间验证同key异action/对象冲突及并发唯一claim；成功PUT后旧revision重放、成功DELETE后查回、丢回包、新旧别名与重启均只一次效果。认领后未写、目标已写/源未删、全部文件完成/终态未写三处故障分别核对意图和恢复；撤权后不继续写，获授receipt.read仅读脱敏终态，不靠新operation掩盖未知。 |
| SC-08 | 前台浏览器E1–E9按不同身份验证维护与受限路径、错误保留草稿、人工与机器耗时分列；独立参考指标与合法问数复读证明用户实际完成任务。 |

## 受影响画像

| 画像 | 变更前与目标行为 | 判定 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | 问数与报告主路径保持；失败后有实际下一步 | ＝ | SC-01及主路径对照；不改变Live Report独立账户 |
| P2 治理方 | 可按明确范围维护；高影响动作增加预演／CAS，未授来源须明确补授 | P2·语义口径面 ↑／P2·权限授权面 ↓ | SC-01／03／06／07；合法所有者配置明确范围后原入口可重试，高影响陈旧预演保留草稿并重做，普通草稿仍一次保存；补偿未可达不得收口 |
| P3 运维方 | 交付路径不变，运行状态和故障归因可核对 | ＝ | 不新增部署形态；局部失败与合法路径对照 |
| P4 管理层 | 从抽象命名转为可核对的责任与操作结果 | ↑ | 独立真值、拒绝及合法成交证据 |

## 夹具与验证边界

最低充分档 `lean`；复用已有 named volume，小批量自建身份／对象／哨兵行，水位只引用[scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续执行使用显式项目名的 Docker Compose，一次性容器 `run --rm`，会话后 `down` 保留卷。本次不启动环境、不造数、不跑测试或UAT；仅校验文档。涉及WebUI时真实前台浏览器＋导航至关键内容计时，与API耗时分列；纯MCP用真实客户端正反对照。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 指标维护能力：内部action授权，不新增站点角色；高影响业务状态变更与高危发权分别表述。

标识、工具名、路径、URL及专业英文进入DOM时沿用翻译防御。用户错误沿用既有结构化信封，不把技术能力ID当产品角色。

## Design System Compliance

### Referenced Specs
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`
- `webui/src/components/ui/`

### What This Change Follows
复用 PageHeader、AsyncRegion、Button、ConfirmDialog 和现有 Drawer／Modal；禁止原生确认框、裸业务表与整页空白等待。各动作组最多一个 primary，后台独立复核权限。

### Exceptions (If Any)
无；不新增一级分组、二级菜单或分页 Tab。

### Follow-up Needed
交互六问仍未评；仅文档，不执行浏览器。实现后须 `lint:design-system` 及真实前台浏览器计时。

## 交互合同

- 路由：/metrics
- 基准页：/admin/agents
- 一件事：指标日常维护职责分授与受控状态变更
- 状态：首访：显示当前范围；空：无授权有下一步；加载：区域加载；错误：原因与重试；0 条：无匹配可清空；成功：真实回执；部分：逐项终态
- 主动作：当前表单最多一个 primary；不做新增主导航或分页 Tab
- 决定信息：实际身份、能力、对象范围、影响、差异与结果完整可核对
- 术语：已登记的站点角色／授权角色／Agent／Token，本条新增术语见 Terminology Compliance
- 台账：无新台账
- 状态维度：授权、持久化及运行确认分别表达，同一状态维度不得互相否定

## 元素清单

- E1｜/metrics｜首访｜现有页面与表单｜现有入口打开并显示当前权限
- E2｜/metrics｜空｜现有页面与表单｜尚无明确授权，保留申请或所有者配置路径
- E3｜/metrics｜加载｜现有页面与表单｜独立加载权限与业务内容
- E4｜/metrics｜错误｜现有页面与表单｜就地显示失败原因及重试，保留未提交草稿
- E5｜/metrics｜0 条｜现有页面与表单｜无匹配对象并可清空筛选
- E6｜/metrics｜成功｜现有页面与表单｜实际范围和保存回执可核对
- E7｜/metrics｜部分｜现有页面与表单｜逐项区分已完成与未完成，不冒充全成
- E8｜/metrics｜主动作｜现有页面与表单｜一个 primary 完成当前任务，危险动作独立确认
- E9｜/metrics｜决定信息｜现有页面与表单｜操作者、范围、动作、影响及实际终态完整可读

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 启用前置（S3 实施与激活门禁）

- 上游契约已完成设计冻结：`REQ-0251` v0.2（S2）已冻结 `account_uid`、`duty_grants` 单条原子匹配＋逻辑 OR 公式及 `enforced` 切换合同；`REQ-0252`（S5）已冻结稳定能力身份与共享操作命名空间；`REQ-0262` v0.4（S2）已冻结中性连接 ID 映射。
- 运行时启用前置（S3 必验）：将 `webui/server/metric-store.ts` 现有 `PendingMoveJournal` 扩展为与 `REQ-0252` 共享操作账本对账的跨载体持久意图协议、已提交目录代次快照及 `.corrupt`/混合态受控恢复入口；未取得局部故障证据前不得激活 `enforced` 写面。
- 本条处于设计定稿推进阶段，未获 S3 运行开发授权、未实现、未执行 UAT；新增接口模式与控制字段在实现验收前不得宣称现行可调用。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 | 2026-12-25 | 补齐头部「架构对齐」字段并衔接已 S2 定稿的 REQ-0251 v0.2／REQ-0262 v0.4；对照 `main @ 2a8feae9` 修正 `webui/server/metric-store.ts` `PendingMoveJournal` 现状锚点与 `metrics.ts` 路由锚点，明确日志与共享操作账本交叉对账、防静默 `unlink` 与多 grant 原子匹配公式；经独立终审裁决 READY 后推进至 **S2 终稿确权**（未获 S3 开发授权） |
| v0.1-draft | 2026-12-12 | 承接已批准建议，起草P0功能合同，计划v0.45.0；本次仅文档，无实现、无UAT |
