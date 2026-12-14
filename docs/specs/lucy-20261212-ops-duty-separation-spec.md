# 系统运维与数据治理职责分授 Spec

> 2026-12-12 架构对齐（REQ-0258）：共同入口为[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)；通用授权规则为[权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) AUTH-01–12。原MCP职责正文已迁至权限总纲§3，MCP旧锚点保留跳转。本附记只补上位映射，不改变本Spec阶段、实施范围、批准状态或验收。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 稳定 ID | REQ-0251 |
| 版本 | v0.1-draft |
| 日期 | 2026-12-12 |
| 阶段 | S1 |
| 状态 | S1｜草案；已获本次文档优化授权，终稿未确权；未获本功能运行开发授权；未执行 UAT |
| 目标版本 | v0.45.0（计划标签） |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 委托人2026-12-12批准P0／P1套件优化；本次不做实现、不做UAT。计划标签不产生上线放行，不覆盖既有功能授权与证据 |
| 需求正文 | [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-ops-duty-separation-plan.md) |
| 总纲 | [四类核心用户／职责／场景](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |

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

1. 站点主体使用`account_uid`（现有`auth/admins-store.ts`的不可变身份）；显示名或可复用id不是绑定键。旧账户先完成原有UID迁移；无可信UID不能启用新职责绑定，保留可达修复入口。
2. 目标扩展既有`admins.yaml`记录的`duty_grants`与根级`duty_policy`，由既有审计安全写网关原子保存；不创建第二份身份库。逻辑schema：`duty_policy={schema_version:1,mode:legacy|enforced,generation,digest}`；每条`duty_grants={grant_id,subject_account_uid,capabilities:[{capability_id,action,view}],scope,revision}`。每个capability/action/view是不可拆开的元组；缺action或未声明view不能默认取得合并工具的全部动作／视图。scope只允许显式connection_id集合、规范对象key／路径边界或实例只读范围，空缺不等于全部，不接受`*`。包名只是生成这些明确字段的模板，不作为运行时放行字段。受限MCP授权／凭据委托的待实现`duty_policy.mcp_delegations`扩展及Owner创建／撤销合同由[REQ-0177](lucy-20261203-ops-config-assistant-access-governance-spec.md)定义，REQ-0178共用；它仍落在同一admins.yaml与本条安全写网关／代次内，不是现有已实现入口或第二份权限源。
3. Agent仍使用既有Access Role、数据能力元组、对象ACL、`allow.ops`完整grant与授权代次；站点duty不自动生成Agent、Token或把人的范围拼接到Agent。MCP不要求控制台登录会话；Explorer额外获授后仍按真实Agent范围调用。
4. 系统运维默认仅健康／版本／已存脱敏诊断；敏感原问询、业务事实、Wiki正文／跨ACL库存、平台用量另授。canary、reload与Eval执行为单列action，不继承peek权限。数据治理默认明确的连接数据范围／语义／知识／指标维护；业务行读取和发权独立。普通窄包授权管理若委托，须独立列可授能力上限，不能自授另一职责。
5. WebUI的每个受保护业务端点与MCP的每项能力均映射到REQ-0252的稳定capability/action及scope解析；激活前必须有完整端点清单，未分类的受保护业务端点拒绝而非按owner/operator放行。公开health/help、登录与原有恢复路径不被新职责拦截；账户及高危授予沿原owner硬门禁。页面和按钮只是投影，API、重放、下载、导入与后台提交都重验。
6. 每个目标需要一条完整grant覆盖capability＋action＋对象；数据能力仍按元组OR并在外叠加个人行限制AND。多角色可组合，但不把工具并集和来源并集做笛卡尔放大。作用域路径先规范化，再做边界匹配；编码、`..`、同名前缀和不存在对象不能绕过。
7. 预演返回目标、能力、影响、policy generation／digest；提交在共同写锁内重读权威并复核实际差异，陈旧预演给明确重做路径。新代激活后旧会话不能凭缓存继续越权；未收窄范围的并发请求继续成交。复用现有授权屏障和首次获写转换，不重定义撤权事务。

## 迁移与恢复

- 新实例目标为enforced，首位owner保有现有账户治理与高危发权入口，可明确准备职责和本人的日常执行范围，避免无授权者可配置的死锁。
- 已有实例默认保持legacy原行为，界面如实显示未启用职责隔离。owner先预检全部现有主体／端点／Agent权限，生成实际旧能力与拟保留／收窄差异，不把旧角色自动扩为未来全部工具；逐人选择职责、验证关键合法任务，再确认激活。不能把legacy模式或仅MCP模板说成已隔离。
- 激活持久记录`activation={operation_id,from_generation,target_generation,phase,digest}`与目标策略同文件原子发布；提交前失败保留旧代，提交后不能声称无副作用或旧代仍为权威。运行确认前记录pending_runtime，失败或重启按持久目标代恢复并复核，受影响范围在目标代未确认时关闭且有重试／恢复路径，其他范围与可信Owner治理入口保持。确认成功后才记active和运行ACK；不能只以rename成功宣称完成隔离。已有主体无映射、关键合法任务无路径、引用不完整时不切换；提供补授／改职责后重试。同名重建账户不得继承旧UID的授权。故意收窄范围须预览影响、指定接手人或明确停止该任务；保留范围必须仍可达。
- 无效新候选不替换当前有效代；enforced授权段不可读时受影响业务失败关闭并给恢复指引，不回退legacy全权。身份源整体不可读时沿用现有认证unavailable与公开恢复说明，不新开无认证写口。恢复可信配置后原合法主体可重试。
- WebUI账户停用不等于MCP凭据已吊销，两者分别处理、分别验活。不得恢复旧备份后悄悄复活已撤Token，恢复安全状态由REQ-0174承接。

## 核心流程（伪代码）

```text
request -> original authentication / public-recovery handling
if trustedRegistryRouteAndAction is original account-governance / high-risk-grant:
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
| SC-02 | 新实例空duty的合法首位Owner可经可信治理支路给本人／他人明确授范围，该支路不再要求普通duty；普通业务调用仍无自动豁免。Owner有限委托创建／撤销及受托Agent正向路径按REQ-0177 SC-16／18联验；本人MCP无业务grant不能全库查询，明确授予后可完成原任务。 |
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

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-12 | 承接已批准建议，起草P0功能合同，计划v0.45.0；本次仅文档，无实现、无UAT |
