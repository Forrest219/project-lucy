# 系统运维与数据治理职责分授 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。本附记只补上位映射，不改变本Spec阶段、实施范围、批准状态或验收。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 稳定 ID | REQ-0251 |
| 版本 | v0.2 |
| 日期 | 2026-12-25 |
| 阶段 | S3 |
| 状态 | S3｜开发授权已获得。终稿已确权（v0.2，2026-12-25 独立终审闭合 4 项 Major 后裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0251-s2-independent-review.md)）。已接入账户职责、有限委托、预检和待激活处理。部分普通任务仍无可委派入口，完整交接及 MIP 待验证。[集成裁决](../reviews/2026-12-27-ops-s5-integration.md)。正式 UAT NOT RUN |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · ADJ-004 · ADJ-005 |
| 目标版本 | v0.45.0（计划标签） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P0 |
| 评估补遗 | 2026-12-27 [收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · [UAT 套件](../qa/uat/suites/ops-duty-separation/suite.md) NOT RUN。保留已确权版本及原阶段，补遗不代替正式签字或运行证据 |
| 台账号 | 无 |
| 授权边界 | 2026-12-27 委托人批准整体开发、隔离验收及集成，以 S5 为目标。开发授权已获得，保留语义发布技术前置。导航、客户环境和发布不在本次范围 |
| 需求正文 | [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-ops-duty-separation-plan.md) |
| 总纲与姊妹合同 | [产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限与授权总纲 v1.0](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲 v0.10-draft](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [REQ-0262 非 MCP 契约去代号](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：系统运维与数据治理职责分授在本条定义接口上成立，旧合法主路径仍可完成。
- 本条出口：SC-01–SC-10，含能证伪本条的不变量、正反对照与局部故障检查；本次仅设计。
- 不在本条出口：整候选发布取证、多副本高可用、第三方模型合规或任意客户环境上线证明。
- 上线关系：本条收口不表示可上线。

## Before／After 与四类用户

| 用户与场景 | Before | After |
|---|---|---|
| CIO／CIO-01、03、04 | 站点身份与Agent授权分轴，但operator广权尚未拆 | 分别授予系统运维／数据治理／业务读取，能核对谁授予与撤回；发权资格不成为本人数据权限 |
| 系统运维／STORY-01、08 | 日常技术职责容易被理解为全部平台治理 | 李四可诊断获授技术范围，不需业务行或语义写权限；宿主机职责保持原路径 |
| 数据Ops／OPS-01–04 | 日常维护与高危发权混在角色称呼里 | 王五在明确对象范围维护，不因角色名称接管基础设施；能力上限不等于每日必做清单 |
| Explorer／EXP-02、04 | 职责隔离升级可能误断旧问数或额外控制授权 | 业务读取和已有合法额外授权继续可用，拒绝有同入口下一步 |

## 一条承诺与范围

本条只承诺站点日常职责与Agent工具授权的范围隔离、显式组合及可达迁移。保持owner/operator两种登录枚举，Explorer通常无控制台账户，不新增第四站点档、不强制拆钥。账户治理和高危发权继续由有效owner经现有入口完成；普通业务读取、技术动作和治理写入均不因owner标签默认全授。基础设施root／存储／数据库高权不由本应用ACL隔离。

## 权威数据与授权合同

1. 站点主体使用`account_uid`（现有`webui/server/auth/admins-store.ts`与`webui/server/auth/account-state.ts:65,116-142`的不可变身份）；显示名或可复用id不是绑定键。旧账户先完成原有UID迁移；无可信UID不能启用新职责绑定，保留可达修复入口。
2. 目标扩展既有`admins.yaml`记录的`duty_grants`与根级`duty_policy`，由既有审计安全写网关原子保存；不创建第二份身份库。逻辑schema：`duty_policy={schema_version:1,mode:legacy|enforced,generation,digest}`；每条`duty_grants={grant_id,subject_account_uid,capabilities:[{capability_id,action,view}],scope,revision}`。每个capability/action/view是不可拆开的元组；缺action或未声明view不能默认取得合并工具的全部动作／视图。scope只允许显式`connection_id`集合、规范对象key／路径边界或实例只读范围，空缺不等于全部，不接受`*`；其中内置遥测连接与内置角色模板标识遵循 [REQ-0262](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3 冻结映射（`platform-telemetry` ← `lucy-ops`、`system_catalog_explorer` ← `lucy_admin`、`system_usage_analyst` ← `lucy_ops_reader`、`template_config_operator` ← `lucy_config`、`template_ops_observer` ← `lucy_ops_probe_reader`），迁移窗内双 ID 等价且不得碰撞扩权。包名只是生成这些明确字段的模板，不作为运行时放行字段。受限MCP授权／凭据委托的待实现`duty_policy.mcp_delegations`扩展及Owner创建／撤销合同由[REQ-0177](lucy-20261203-ops-config-assistant-access-governance-spec.md)定义，REQ-0178共用；它仍落在同一admins.yaml与本条安全写网关／代次内，不是现有已实现入口或第二份权限源。
   - **Digest 覆盖面、跨 REQ 并发控制与零僵尸委托**：`duty_policy.digest` 必须对规范化后的 `{duty_policy(不含digest), duty_grants, duty_policy.mcp_delegations}` 整体计算；REQ-0251／0177／0178 全部写入方共享乐观并发控制（CAS 校验 `expected_generation` 与单条 `revision`），每次成功写入递增 `generation` 并重算 `digest`；`mcp_delegations` 在已绑定时与主体 `subject_account_uid` 的现行 `duty_grants` 取**交集**裁决，撤回或收窄基础 grant 立即生效，严禁残留僵尸委托。
3. Agent仍使用既有Access Role、数据能力元组、对象ACL、`allow.ops`完整grant与授权代次；站点duty不自动生成Agent、Token或把人的范围拼接到Agent。MCP不要求控制台登录会话；Explorer额外获授后仍按真实Agent范围调用。
4. 系统运维默认仅健康／版本／已存脱敏诊断；敏感原问询、业务事实、Wiki正文／跨ACL库存、平台用量（`platform-telemetry`／`lucy-ops`）另授。canary、reload与Eval执行为单列action，不继承peek权限。数据治理默认明确的连接数据范围／语义／知识／指标维护；业务行读取和发权独立。普通窄包授权管理若委托，须独立列可授能力上限，不能自授另一职责。
5. **共用能力语义，分开登记入口**。WebUI 受保护端点由本条独立站点注册表声明 `(method, route) → (capability_id, action, view, scopeExtractor)`。MCP 工具仅由 [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) 的 `TOOL_REGISTRY` 登记。跨入口同一业务动作复用稳定能力标识和对象解析规则，分别用真实主体授权。登记时列明对应关系或标明单通道，不把站点专有指标能力加入工具列表。S3 开工前重新盘点现行路由，冻结全量分类和未分类受保护端点拒绝的自动化检查。241 是 2026-12-25 的历史统计，不作固定分母。公开health/help、登录与原有恢复路径不被新职责拦截；账户及高危授予沿原owner硬门禁。**原 Owner 治理 return 支路最小权与防单点**：该支路仅白名单放行账户治理、高危发权、`duty_policy`/`duty_grants` 检视编辑（含 Phase 2 关系核验、委托创建与撤销）及 `activation` 显式中止，**明确禁止**借该支路执行普通系统运维动作或数据治理写入；系统禁止停用／撤除最后一位具备治理资格的有效 Owner（防止死锁单点）。页面和按钮只是投影，API、重放、下载、导入与后台提交都重验。
6. **多 grant 有效权限组合公式（防笛卡尔扩权）**：每个目标需要至少一条完整 `duty_grant` 同时覆盖 `(capability_id, action, view)` 与该目标 `scope`；同一主体持有多条 grant 或兼岗双职责包时，按**单条 grant 原子匹配后再做逻辑 OR 合并**（禁止跨 grant 拼出 `grantA.capability × grantB.scope` 或将低级 `view` 静默提升为敏感 `view`；未声明字段一律 fail-closed）。数据能力仍按元组OR并在外叠加个人行限制AND。作用域路径先规范化，再做边界匹配；编码、`..`、同名前缀和不存在对象不能绕过。
7. 预演返回目标、能力、影响、policy generation／digest；提交在共同写锁内重读权威并复核实际差异，陈旧预演给明确重做路径。新代激活后旧会话不能凭缓存继续越权；未收窄范围的并发请求继续成交。复用现有授权屏障和首次获写转换，不重定义撤权事务。

## 2026-12-27 评估补遗 · 首次开通、受托关系与撤回

以下为设计约束。现有 [登录账户页](../../webui/src/pages/admin/AdminAccounts.tsx) 管站点角色，[角色页](../../webui/src/pages/admin/RoleDetail.tsx) 的配置运维复制固定两项工具，控制面摘要为只读。授权人尚不能靠模板复制核清目录、动作和可授角色上限。现有 API 夹具或后台写入不构成管理员自助开通证据。

1. **给人分配职责（Phase 1）**。所有者从 `/admin/accounts` 选择现有登录账户或新建账户，先确认当前模式，再按任务选系统运维或数据治理职责、可执行动作、视图与范围。预演展示保留、收窄、新增、未覆盖的工作和接手人。兼岗逐项确认，业务问数另授。提交后区分“已保存，等待生效”和“已生效”，用实际执行者验活。系统运维查看脱敏诊断不触发探测或重载，无动作权限时将关联号和可披露摘要交给获授权者。
2. **准备助手本身的权限（Phase 2）**。所有者在同页选择“委托助手”，先选已存在的受托 Agent、目标工作和范围。无合适 Agent 时指向 `/admin/agents`，由有权者准备并返回。去 `/admin/roles` 对照正式授权角色的工具、动作、资产种类、连接和具体对象。Wiki 对照目录或文档及可授角色，C2 对照授权角色与静态模板，C3 对照目标 Agent 与凭证动作。缺精确配置入口时列清缺项和责任人，由所有者按已支持的角色配置路径准备，仍无法准备则保留原有 Wiki、角色、Agent 和凭证页面的合法处理路径，不报开通成功。涉及首次获写或失权重授时先依据 REQ-0161 §5.2.1 处理旧凭证，再确认授权生效并显式重签，已有有效写权的扩权不重复吊销。
3. **建立有限委托（仅 C2/C3）**。回到登录账户页核验下述关联、目标对象与可授上限、实际工具授权、受影响 Agent 集和有效期。明确区分缺少工具权限、缺少有效委托、受托人职责不足。仅经所有者预演、确认、持久写入和运行确认后，受托 Agent 才可无 WebUI 会话完成普通窄范围任务。超出委托上限的高危操作交所有者经已有 WebUI 路径复核。Wiki 正文与访问分授沿 0175 单独核对，不引入 C2/C3 委托前置。
4. **转岗与离职**。所有者按原 UID 与已核验 Agent 逐项清点站点登录、职责、有效委托、Agent、每把 Token 和共享角色影响。无站点账户时仍清点 MCP 身份。分别记录已撤、待确认、缺材料和接手人。接任者使用独立身份完成原范围任务，离职者既有会话和新调用均须按实际撤权验证。单独撤回一项委托保留不相关的合法问数。

### 受托关系的唯一来源（Phase 2，供 0177 与 0178 引用）

关联只在同一 `admins.yaml` 的 `duty_policy` 下由所有者通过上述可信治理支路显式核验、维护和撤回。按 `delegate_agent_id` 与可证明的 Agent 实例身份或重建代次定位，同一代受托 Agent 至多一条当前关系。保留核验人 UID、关系修订号、绑定的账户 UID 或明确无绑定的核验结果。关联、委托、职责共用本条安全写网关、代次、摘要与并发控制。关联本身不授予任何工具权限。不得以姓名、邮箱、同名账号、请求自报或缺少 UID 推断关系。

| 关系状态 | 预演、提交和实际调用的判定 | 所有者下一步 |
|---|---|---|
| 已核验无绑定 | 仅此态允许省略受托账户 UID。核对同一 Agent 的完整工具授权和当前委托，合法纯 MCP 身份无需新建登录账户 | 有后续绑定时重新核验 |
| 已绑定且有效 | 要求委托中的 `subject_account_uid` 与当前已启用账户 UID 相符，再取该 UID 现行职责、有效委托与 Agent 自身授权的交集 | 职责收窄或撤回即时重验 |
| 未知 | 记录缺失、冲突或无法证明当前 Agent 身份时不放行受影响的委托写 | 补齐关系依据后重新预演 |
| 已失效 | 账户停用、删除、同名重建、Agent 重建或解除关系时旧委托失效，不降为无绑定 | 清点旧委托并按新关系重新授权 |

首次绑定、改绑、解除或重建使旧预演与关联的存量委托失效。旧关系和相关委托在同一策略写事务中失效，按新关系另行预演创建，不自动恢复历史授权。持久化后到运行确认前冻结受影响写入，不能用旧缓存放行。撤回、中止、恢复或重放均复核当前有效关系、身份及撤权事实，不得复活已撤委托。受托身份规则由本节持有，委托操作及字段沿 [0177 §8.2.1](lucy-20261203-ops-config-assistant-access-governance-spec.md) 和 [0178 §7.2.1](lucy-20261203-ops-config-assistant-credentials-spec.md)。

## 迁移与恢复

- 新实例目标为enforced，首位owner保有现有账户治理与高危发权入口，可明确准备职责和本人的日常执行范围，避免无授权者可配置的死锁。
- 已有实例默认保持legacy原行为，界面如实显示未启用职责隔离。owner先预检全部现有主体／端点／Agent权限，生成实际旧能力与拟保留／收窄差异，不把旧角色自动扩为未来全部工具；逐人选择职责、验证关键合法任务，再确认激活。不能把legacy模式或仅MCP模板说成已隔离。
- 激活持久记录`activation={operation_id,from_generation,target_generation,phase,digest}`与目标策略同文件原子发布；提交前失败保留旧代，提交后不能声称无副作用或旧代仍为权威。运行确认前记录`pending_runtime`（期间受影响范围 fail-closed 冻结、不静默回退 legacy），失败或重启按持久目标代恢复并复核；`runtime ACK` 严格绑定三元组 `(operation_id, target_generation, digest)`，忽略或拒绝过期／重复 ACK。若目标代因配置损坏或运行校验失败长期无法完成 ACK，仅允许有效 Owner 通过可信治理支路触发**显式、审计化的中止回退**（`pending_runtime → aborted → from_generation`，写审计日志并生成新 generation），严禁静默回退 legacy。确认成功后才记active和运行ACK；不能只以rename成功宣称完成隔离。已有主体无映射、关键合法任务无路径、引用不完整时不切换；提供补授／改职责后重试。同名重建账户不得继承旧UID的授权。故意收窄范围须预览影响、指定接手人或明确停止该任务；保留范围必须仍可达。
- 无效新候选不替换当前有效代；enforced授权段不可读时受影响业务失败关闭并给恢复指引，不回退legacy全权。身份源整体不可读时沿用现有认证unavailable与公开恢复说明，不新开无认证写口。恢复可信配置后原合法主体可重试。
- WebUI账户停用不等于MCP凭据已吊销，两者分别处理、分别验活。不得恢复旧备份后悄悄复活已撤Token，恢复安全状态由REQ-0174承接。

## 核心流程（伪代码）

```text
request -> original authentication / public-recovery handling
if trustedRegistryRouteAndAction is owner governance allowlist (including verified delegation administration):
  require original authenticated owner gate and original safety invariants
  run only that original governance handler; return
  # not additionally gated by ordinary duty_grants; request fields cannot select this branch
if webui subject:
  policy = loadCommittedDutyPolicy()
  if legacy: run original authorization; label isolation-not-enabled
  else:
    route = registry.resolveEndpoint(method, actualRoute)
    require known route and complete grant(account_uid, capability, action, scope)
if mcp subject:
  registry.resolveTool -> original Agent capability/ACL/row/exposure/ops checks
  if delegated C2/C3 mutation: verify current subject link, duty if bound, valid delegation and complete ops grant
before mutation / output of sensitive results:
  recheck current generation and authoritative targets
  replay only the authorized persisted operation; otherwise preview/commit under original locks
activation:
  require owner + expectedGeneration + complete migration inventory
  validate retained legal tasks and compensations
  persist activation + target policy atomically -> pending_runtime
  before persist failure: keep prior generation
  after persist failure / crash: recover committed target; freeze affected scope until verified
  publish target generation -> persist active/ACK -> truthful receipt
  keep original owner governance route reachable; no business-operation bypass
```

## UI边界

仅在现有登录账户页及编辑表单承载职责／范围／迁移差异与确认，及REQ-0177定义的Owner有限委托列表、预演、创建／撤销与真实运行确认，不新增导航、分页Tab或身份枚举。首访展示实际模式；空授权不能误称故障；错误保留草稿和原安全路径，部分迁移不显示全部隔离成功。实现前需完整交互评审，不能以文档审阅冒充浏览器。

## 验收与完成定义

| ID | 后续必须核对的行为（本次未执行） |
|---|---|
| SC-01 | 同样Ops站点档的李四只有技术读取，王五只有指定数据治理；各自合法任务成交，越界读取／写入／发权拒绝且无业务副作用。 |
| SC-02 | **Phase 1 本体**：新实例空duty的合法首位Owner可经可信治理支路给本人／他人明确授范围，该支路不再要求普通duty；普通业务调用仍无自动豁免；本人MCP无业务grant不能全库查询，明确授予后可完成原任务。**Phase 2 跨条联验（解耦于 `REQ-0177`）**：Owner 有限委托创建／撤销及受托 Agent 正向路径按 `REQ-0177 SC-16／18` 联验，覆盖无绑定 → 已绑定 → 解除、账户停用与同名重建、旧预演拒绝、新关系重授与无关任务继续。Phase 2 不阻塞本条 Phase 1 本体交付与收口。 |
| SC-03 | 同人／同Agent组合两职责和独立业务读取均可用，跨角色或跨grant不得拼出未授工具×对象；Explorer合法额外授予不因称呼被拒。 |
| SC-04 | legacy原用户继续工作且如实标示未隔离；预检列完整影响，补齐保留范围／接手路径后可切enforced；失败无半切换，同一纯MCP身份可重试。 |
| SC-05 | 账户同名重建UID变化不继承；缺UID、路径穿越、未知能力、未知受保护业务端点、缺省scope和伪造包名均不放行。 |
| SC-06 | 写前／写锁内、输出前代次复核覆盖撤权、并发扩权、过期预演、回包丢失重放和恢复；未收窄请求同窗成交，复用原首次获写凭据转换。 |
| SC-07 | 健康／技术诊断不透出原问询、业务行、凭据或未授库存；主动动作和平台用量分别授权，授予后各自合法路径可用。 |
| SC-08 | 分别停用账户和Agent／Token核对结果，保留其他人的合法任务；无效候选不替换旧代，enforced配置不可读无广权回退，修复后原合法路径恢复。 |
| SC-09 | 真实前台浏览器覆盖E1–E9并计时，页面与API分列；界面投影与后端权限一致，无新增导航，关键路径用纯MCP正反对照。 |
| SC-10 | 提交前失败保旧代；目标策略已持久、运行代发布前崩溃／重启时按同operation恢复目标代，不伪报旧代或全成；受影响范围有恢复下一步，Owner治理与无关用户仍可用，确认后原合法任务恢复。 |

## 受影响画像

| 画像 | 变更前与目标行为 | 判定 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | 问数与报告面保持旧合法任务，新增拒绝有同入口恢复 | ＝ | SC-03／04／08；不改变Live Report账户 |
| P2 治理方 | 语义口径维护可按职责委托；原站点广权需明确范围 | P2·语义口径面 ↑／P2·权限授权面 ↓ | SC-02／04／09：切换前完整差异、补授或接手并验原保留任务；提交前失败保旧代，提交后按SC-10恢复持久目标。该代价已按委托人批准分工设计，不能无补偿缩权 |
| P3 运维方 | 运行观察职责明确，交付工具路径不变 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-01／07／08；不将职责表当宿主机隔离 |
| P4 管理层 | 授予、执行、迁移和实际模式可核对 | ↑ | SC-02／04／06；不自动得到业务行 |

## 夹具与验证边界

最低充分档 `lean`；复用已有 named volume，小批量自建身份／对象／哨兵行，水位只引用[scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续执行使用显式项目名的 Docker Compose，一次性容器 `run --rm`，会话后 `down` 保留卷。本次不启动环境、不造数、不跑测试或UAT；仅校验文档。涉及WebUI时真实前台浏览器＋导航至关键内容计时，与API耗时分列；纯MCP用真实客户端正反对照。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 系统运维职责包／数据治理职责包：复用总纲主称；duty_grants为内部配置，不称新角色。
- 职责范围表示本人能操作的对象与动作。委托助手表示授予指定 Agent 有期限的代办上限。已保存，等待生效表示配置已持久化、运行确认未完成。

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
交互设计评审结论见下。实现后须 `lint:design-system` 及真实前台浏览器计时。

## 2026-12-27 交互设计正式评审依据

评审人 Codex 主协调 Agent。核对登录账户页现有名册、编辑抽屉及页头，参照 Agent 名册的局部加载、筛选、确认和列表控件。按下表冻结交互设计，实际页面效果另由 DU-09 验证。适用 E1–E9，基准页与控件规范见 [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)。

| 问题 | 当前依据和应核对的动作 |
|---|---|
| Q1 | 现页已有“新建账户”与站点角色对照。已有人员从行内编辑职责，助手从页内委托入口开始，旧实例从模式提示进入迁移预检，不强迫纯 MCP 使用者建站点账户。 |
| Q2 | 保留页头“新建账户”，页头动作不超过三个。表单、预演和确认各自仅一个主动作。中止或撤销单独确认，不与保存并列为主动作。 |
| Q3 | 未启用显示预检入口，无权显示应联系的所有者，空职责提示分配，无匹配才提示清空筛选。加载失败局部重试并保留草稿，等待生效提供原操作查回。 |
| Q4 | 决策前列明受托与目标身份、对象范围、期限、变更前后、共享影响、旧凭证处置和接手人。范围过长可展开，无权看详情时展示可披露摘要。部分完成项分别列结果。 |
| Q5 | 复用 PageHeader、AsyncRegion、Button、抽屉及 ConfirmDialog。核对键盘返回、长列表和筛选保留，不新增导航或分页。实际界面待验证。 |
| Q6 | 现有“站点角色”“授权角色”沿用术语标准。补充本条术语中的职责范围、委托助手和等待生效提示，拒绝时给清晰中文下一步，不把字段名当角色。 |

## 交互合同

- 路由：/admin/accounts
- 基准页：/admin/agents
- 一件事：系统运维与数据治理职责分授
- 状态：首访：显示当前范围；空：无授权有下一步；加载：区域加载；错误：原因与重试；0 条：无匹配可清空；成功：真实回执；部分：逐项终态
- 主动作：当前表单最多一个 primary；不做新增主导航或分页 Tab
- 决定信息：实际身份、能力、对象范围、有限委托受托Agent／上限／有效期、影响、差异与持久／运行结果完整可核对
- 术语：已登记的站点角色／授权角色／Agent／Token，本条新增术语见 Terminology Compliance
- 台账：无新台账
- 状态维度：授权、持久化及运行确认分别表达，同一状态维度不得互相否定

## 元素清单

- E1｜/admin/accounts｜首访｜现有页面与表单｜现有入口打开并显示当前权限
- E2｜/admin/accounts｜空｜现有页面与表单｜尚无明确授权，保留申请或所有者配置路径
- E3｜/admin/accounts｜加载｜现有页面与表单｜独立加载权限与业务内容
- E4｜/admin/accounts｜错误｜现有页面与表单｜就地显示失败原因及重试，保留未提交草稿
- E5｜/admin/accounts｜0 条｜现有页面与表单｜无匹配对象并可清空筛选
- E6｜/admin/accounts｜成功｜现有页面与表单｜实际范围和保存回执可核对
- E7｜/admin/accounts｜部分｜现有页面与表单｜逐项区分已完成与未完成，不冒充全成
- E8｜/admin/accounts｜主动作｜现有页面与表单｜一个 primary 完成当前任务，危险动作独立确认
- E9｜/admin/accounts｜决定信息｜现有页面与表单｜操作者、范围、动作、影响及实际终态完整可读

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 | 2026-12-25 | 补齐头部「架构对齐」字段并复核 MCP 总纲 `v0.10-draft`／`ADJ-004`／`ADJ-005`；对照 `main @ 2a8feae9` 补齐 `account_uid` 与 `REQ-0252` ToolRegistry 代码锚点；同步消费 `REQ-0262` Wave P0 冻结中性角色／遥测连接 ID 映射；经独立终审闭合 4 项 Major（多 grant 防笛卡尔扩权、digest/CAS 与零僵尸委托、`pending_runtime` 显式中止回退与 ACK 绑定、Owner 治理支路最小权与防单点），并经独立复核明确 S3 施工三项硬前置（`/admin/accounts` 交互评审 `Q1–Q6`、241 条 REST 路由分类映射表与 fail-closed 单测门禁、SC-02 Phase 1 本体与 `REQ-0177` Phase 2 联验解耦）后推进至 **S2 终稿确权**（解锁下游 Spec 审阅；未获 S3 开发授权） |
| v0.1-draft | 2026-12-12 | 承接已批准建议，起草P0功能合同，计划v0.45.0；本次仅文档，无实现、无UAT |
