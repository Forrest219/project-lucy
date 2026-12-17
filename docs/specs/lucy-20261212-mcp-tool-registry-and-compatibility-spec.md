# 单一工具注册表与持久操作兼容迁移 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。本附记只补上位映射，不改变本Spec阶段、实施范围、批准状态或验收。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 稳定 ID | REQ-0252 |
| 版本 | v0.3-draft |
| 日期 | 2026-12-17 |
| 阶段 | S1 |
| 状态 | S1｜草案；已获本次文档优化与去代号演进补齐授权，终稿未确权；未获本功能运行开发授权；未执行 UAT |
| 目标版本 | v0.44.0（计划标签） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0（含协议去代号与 instructions 同源派生补齐） |
| 台账号 | 无 |
| 授权边界 | 委托人2026-12-12批准P0／P1套件优化及0.42／0.43／0.45去代号演进方案；2026-12-17委托人确认将本条自v0.45.0调整至v0.44.0，阶段仍为S1，本次不做实现、不做UAT。计划标签不产生上线放行，不覆盖既有功能授权与证据 |
| 需求正文 | [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) |
| 总纲与姊妹合同 | [四类核心用户／职责／场景](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [非 MCP 系统契约去代号 REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：单一工具注册表与持久操作兼容迁移在本条定义接口上成立，协议工具名、`serverInfo` 与运行时 `instructions` 工具引用同源派生且与客户品牌外观正交解耦，旧合法主路径仍可完成。
- 本条出口：SC-01–SC-10，含能证伪本条的不变量、正反对照与局部故障检查；本次仅设计。
- 不在本条出口：整候选发布取证、多副本高可用、第三方模型合规或任意客户环境上线证明。
- 上线关系：本条收口不表示可上线。

## Before／After 与用户任务

Before：五处工具清单、前缀推断、只表示是否计费的布尔值和工具名绑定的计划／幂等键；合并名称无法证明授权保真。After：一个声明源派生分类、路由、暴露与协议投影，以稳定能力／动作和权威策略保持同一授权与操作身份。

CIO对应CIO-01／03／04：授予范围不因别名扩大；系统运维对应SYS-04：诊断与动作成本分开；数据Ops对应OPS-02／03：旧计划可继续、重复请求不重复写；Explorer对应EXP-01／02／04：少选错工具、成本可测、旧纯MCP路径和续查可达。

## 注册表数据合同

目标为无ACL／OPS执行依赖的声明模块，handler仅用受控引用，不从请求动态导入。现有`ops/control-plane.ts`安全元数据先原样承接，逐步从新注册表派生，不能删除后散入handler形成第二事实源。

| 字段 | 冻结含义 |
|---|---|
| registry_version／capability_id | 显式版本与稳定语义身份；展示名可变，能力身份不随品牌或别名改变；版本进入policy指纹 |
| canonical_name／aliases[] | 每别名显式写profile、schema版本、固定action/view和参数映射；全局唯一，无递归、前缀猜测或正则去名 |
| domain／tool_class | 四能力域与现有执行分类适配，域不自动产生授权；原Meta消费者不得因归入Data就扩大或丢失范围 |
| action／view／scope_policy_ref | 可授权最小动作、返回视图和完整对象解析；缺scope不等于all；默认action不取合入动作全集 |
| auth_policy_refs | 必要检查可组合：工具／表／行列围栏、知识对象ACL、完整ops grant等分别执行，不用单auth_channel丢掉复合授权 |
| connection_scoped／owner_only／atomicity／probe | 保留现有连接必填、所有者委托、组／批原子性与缓存peek属性；实例只读不许可写 |
| budget_tier／execution_policy_ref | query／metadata／none及唯一计费入口、执行池、workload借用限制、上游排空／截止／取消策略；readonly不推导轻成本 |
| input_schema_version／output_contract_ref | 请求归一化、响应／错误及三载体投影版本；别名不是任意返回体转换器 |
| visibility_policy_ref／handler_ref | 与调用授权同源的可见性和受控路由引用；动态启用须遵守实际协议协商与工具清单能力 |

## 合并与别名的授权保真

- 六个状态／库存探针可用协议外壳聚合，但runtime-only旧grant不能获得publish、connection或Wiki视图；同域set_canonical／reject也按action分授。每个目标必须有完整grant覆盖所需能力、动作、资产和连接，不能跨grant拼接。
- 多目标请求必须先确定授权目标集合及结果合同。未授权目标不得通过名称、计数、错误或部分结果泄露；原工具为整批的继续整批拒绝，不能为方便聚合改成静默部分执行。只读已明确可部分返回的需逐项状态与覆盖说明。
- 未登记工具、别名、循环映射、冲突schema、AbsoluteDeny别名均构建／激活失败；AbsoluteDeny不因别名或模板解除。已验证旧注册表不被坏候选替换；冷启动无有效表时not-ready且公开健康／恢复说明可达。
- 此条不批准总纲所有新名字，不要求一次把全部存量工具压到终态数量。Phase1保留外部名与参数（同时纳管 `v0.42` 指标发现规范工具 `metric_search`／`metric_get` 及其 `lucy_metric_*` 调用兼容别名，消除注册表漏项）；Phase2仅上线完成精确映射的工具profile。内置role／connection ID不随本条改名（统一由 `v0.45.0` 姊妹合同 [REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) 随 `access.yaml` v3 双读迁移承接）。
- **与客户品牌配置（`branding.yaml`）绝对正交**：注册表内的 `canonical_name`、`aliases[]`、`capability_id`、Resource URI scheme（`skill://` 兼容旧 `lucy-skill://`）及握手 `serverInfo.name`（中性标识如 `semantic-mcp-gateway`，不再写死内部代号 `lucy-mcp-proxy`）均固定为领域中性协议契约，**严禁随 WebUI 品牌外观配置动态变化**。

## 规范化、摘要与幂等

1. 先解析JSON-RPC协议必需字段、认证身份、显式解析工具名／别名到能力；对已登记但该身份无任何相应授予的工具，先工具级拒绝，不访问业务对象或披露参数诊断（REQ-0200）。
2. 有工具通道后，对action/view和字段做最小静态解析；兼容camelCase／snake_case及嵌套字段按版本逐项映射，两种写法同值合一、冲突拒绝，不静默选边。随后按实际action／对象做完整权威授权，再执行完整业务校验；非法action不读取敏感目标。
3. 稳定幂等命名空间固定为`(instance_binding, original_actor_namespace, operation_namespace_id, idempotency_key)`；operation_namespace_id由注册表显式绑定，同一逻辑操作的新旧别名和schema版本不能换命名空间。action、schema_version、对象和有效参数进入受校验指纹而非另起幂等键，跨版本decoder需证明与原指纹等价；schema_version保存解码证据，跨版本冲突判断采用冻结映射后的规范语义指纹，不能仅因版本号改变便另认操作或拒绝等价重放。请求原名仅作审计归因，不作为新业务操作的唯一身份。相同逻辑调用一次计费／容量租约，认证路由／模板原旁路计费不再进入通用重复收费。
4. 旧plan保留原始字节和digest，以冻结的旧版本decoder／adapter验证toolName、action、目标和授权；旧operation／target键有显式查回兼容索引。新旧索引必须指向同一持久operation；在原共享写锁和持久事务内查回／认领，唯一约束阻止旧新别名均查空后各建operation。原operation是唯一权威，兼容索引须同事务建立或可由原记录确定性重建，索引未建即崩溃不得导致再次写入，不允许查不到就当新操作再执行。旧格式无法验证时停止本次提交，提供原profile查回／恢复路径；结果不明先查终态，不自动另起计划重做。
5. 同一稳定命名空间及key下异action／异目标或参数冲突拒绝；旧名提交成功但回包丢失后换新名只返回原授权回执。重放先按持久operation保存的规范目标及当前授权判断回执可读范围，不以对象现在仍存在作为已完成操作查回的前提；成功删除后同key仍能查原授权回执，不再走新操作的存在性／revision校验。过期或撤权后不能凭旧plan获取业务信息或继续写；在原合同允许的安全查回范围内返回脱敏终态与下一步。
6. 合并前盘点历史同key跨旧工具的独立操作。若某组无法一对一映射或多条旧operation碰撞，暂不启用该组canonical迁移，明确保留原工具profile与查回路径；不能覆盖旧记录、丢失其中一次合法操作或自动执行第二次来蒙混兼容。该组映射和回滚证明具备后再开启。跨升级提交／重启恢复依原持久化与权威复核顺序。没有当前授权的replay不得放行，未受影响旧客户端仍按原参数工作。

## 客户端、续查与效果合同

每个会话绑定明确legacy／canonical profile及协议版本；不在listChanged:false会话中偷偷切名。新别名call兼容不代表所有宿主允许模型调用未列名工具，需目标客户端的list/call对照。Resources共用对象ACL并保留Tool读取路径（`skill://` 与旧 `lucy-skill://` 双轨同权校验），不能因资源支持不足失去任务入口。

**`initialize` 运行时 `instructions` 同源派生契约**：无论是 interactive 完整动态指引、1 秒截止基础降级指引，还是 `integration` 极简指引，正文中引用的工具标识符与调用示例（原硬编码 `Call lucy_read_source...`、`call lucy_query...`）**必须由注册表按当前会话协商的 profile 与该身份在本次 `tools/list` 的实际可见集动态渲染**——`canonical` 会话只展示规范名（如 `data_catalog_list`、`data_schema_get`、`data_query_run`、`metric_search`），`legacy` 会话只展示对应旧名；严禁出现 `tools/list` 已切新名而 `instructions` 仍诱导模型调用未列出的旧名（或反之）。

begin的原话、口径绑定、entities／followUp与active开题／重开未完整迁移前保留。预算启用且身份可续业务请求时，续查工具必须能被发现并合法调用，不等耗尽才依赖宿主刷新。question生命周期不与MCP session混淆；工作负载和元数据池不能绕integration借用闸。

效果按固定任务、同身份、同数据参考比较：首条正确结果、最终答复、必要交互、调用数／上下文体积与耗时。注册工具总数不是唯一出口；不得为优化数量增加普通事实题的强制元数据／知识调用。性能测程只消费REQ-030-099口径，不解除其暂停新跑次裁定。

## 核心流程（伪代码）

```text
validateRegistry(candidate): uniqueness + deny + complete policy refs + schema mapping
activate only if valid; otherwise keep committed registry
onCall(request):
  identity = authenticateOriginalCredential()
  entry = resolveExactAlias(request.name, negotiatedProfile)
  require original deny/classification/tool-channel decision
  normalized = mapStaticActionAndFieldsOrRejectConflicts(entry, request.args)
  targetSet = normalizeTargetReferencesWithoutRequiringCurrentObjectExistence(normalized)
  require authoritativeCompletePolicies(identity, entry, normalized.action, targetSet)
  under original shared operation lock / durable transaction:
    lookup legacy + canonical in stable namespace -> claim once or return existing operation
    validate action/schema/target fingerprint; conflict never creates a second key
  if replay: recheck authority; return original permitted receipt / pending outcome
  only claim owner enters original admission; refusal records not-executed/retryable truth
  validateBusinessArgs; acquire original budget/capacity ticket exactly once
  original preview/commit or read execution; settle on actual terminal under original policy
  audit(originalName, stableIdentity, profile, policyRevision, operationId, outcome)
```

## 验收与完成定义

| ID | 后续必须核对的行为（本次未执行） |
|---|---|
| SC-01 | 固定legacy profile的现有合法工具按原名／原参数仍成交，canonical profile只暴露已完成映射的名字；同身份禁止项和多暴露均被独立负控发现。 |
| SC-02 | 旧runtime-only／单库存域／set_canonical-only授权迁移后仍可用，但不能访问合入的新view/action；缺连接、Wiki敏感范围、跨grant拼接均拒绝。 |
| SC-03 | 原始与规范字段同值合一，冲突拒绝；旧别名固定action不可被用户参数改写；路径与对象按规范边界匹配。 |
| SC-04 | 旧名预演→新名提交、旧名提交丢回包→新名重放、schema V1→V2及重启续提定位同一operation且只写一次；旧／新别名同key首次并发查空也只允许一个claim；成功更新／删除后的同key查回不先因旧revision或对象已删失败。旧业务写已成功而新索引未建即崩溃后可重建查回，不重复写；旧摘要字节不被重算伪造。 |
| SC-05 | 同稳定命名空间key换action／目标或schema伪造不得换键二次执行；旧plan撤权／过期、未知旧schema、历史合并碰撞和结果不明均不触发重复提交，并有原profile查回或恢复下一步。 |
| SC-06 | query／metadata／none预算、元数据执行池和integration借用闸保持；认证路由／模板与新旧别名均只扣一次，取消／超时不提前释放真实在途容量。 |
| SC-07 | AbsoluteDeny的原名／别名、未知映射、冲突候选与未分类受保护能力拒绝；坏候选不替旧有效表，旧合法身份仍可用或获得明确恢复路径。 |
| SC-08 | active／inactive／unknown、预算开关、纯MCP续查耗尽与新题重开保留；未完成替代的begin不退场；普通事实题不增强制前置。 |
| SC-09 | 固定任务同身份对照正确结果、用户步骤、调用／上下文成本与耗时；只按工具数量通过的假优化被打假；本次没有新性能或UAT跑次。 |
| SC-10 | `initialize` 握手返回去内部代号的 `serverInfo.name`，且完整动态、基础降级与 `integration` 三条 `instructions` 路径内嵌的工具名及示例均与当前会话协商 profile 的 `tools/list` 可见集精确一致（无跨 profile 悬空工具名）；修改 `branding.yaml` 任意品牌文案或 Logo 后，两套 profile 的工具名、Resource URI 与权限裁决 100% 不变。 |

## 受影响画像

| 画像 | 变更前与目标行为 | 判定 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | 问数与报告主路径保持；失败后有实际下一步 | ＝ | SC-01及主路径对照；不改变Live Report独立账户 |
| P2 治理方 | 能从具体范围和差异维护；新增约束须能恢复或重授 | ↑ | 正反验收与重放／恢复用例；不以模板名替代授权 |
| P3 运维方 | 交付路径不变，运行状态和故障归因可核对 | ＝ | 不新增部署形态；局部失败与合法路径对照 |
| P4 管理层 | 从抽象命名转为可核对的责任与操作结果 | ↑ | 独立真值、拒绝及合法成交证据 |

## 夹具与验证边界

最低充分档 `lean`；复用已有 named volume，小批量自建身份／对象／哨兵行，水位只引用[scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续执行使用显式项目名的 Docker Compose，一次性容器 `run --rm`，会话后 `down` 保留卷。本次不启动环境、不造数、不跑测试或UAT；仅校验文档。涉及WebUI时真实前台浏览器＋导航至关键内容计时，与API耗时分列；纯MCP用真实客户端正反对照。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 稳定能力身份、协议profile：内部契约标识，不新增站点角色；面向用户仍用工具、权限范围与操作回执。

标识、工具名、路径、URL及专业英文进入DOM时沿用翻译防御。用户错误沿用既有结构化信封，不把技术能力ID当产品角色。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为协议、后端或工程契约。
- 不改变：现有页面、导航、表单和分页Tab；用户错误在既有载体中表达。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.3-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`（姊妹合同 REQ-0262 仍留 `v0.45.0`）；维持 S1 草案，无实现或 UAT 授权 |
| v0.2-draft | 2026-12-12 | 承接去代号长期演进方案（计划 `v0.45.0`）：纳管 `v0.42` 指标发现工具（`metric_search`／`metric_get` 及 `lucy_metric_*` 兼容别名），增补 `serverInfo` 去代号、`instructions` 按协商 profile 同源派生工具名及与 `branding.yaml` 正交隔离契约（SC-10），明确与姊妹合同 REQ-0262 边界 |
| v0.1-draft | 2026-12-12 | 承接已批准建议，起草P0功能合同，计划v0.45.0；本次仅文档，无实现、无UAT |
