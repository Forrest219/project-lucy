# 访问治理：Agent／Role 治理分组目录

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问治理：Agent／Role 治理分组目录 |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 2026-12-03 委托人确认方案 A（仅治理导航／归类）；仓库 Agent／Role 名单与规模档现状；行业 Org→Project／文件夹实践对照；计划稿 Agent Role Org Nav |
| 适用范围 | 功能合同草案。本轮仅落盘需求池、Spec、Plan。**暂不开发** |
| 输出位置 | docs/specs/lucy-20261203-governance-group-directory-spec.md |
| 稳定 ID | REQ-0206（原 REQ-0171，2026-12-06 改号） |
| 台账号 | 无 |
| 阶段 | S1 |
| 状态 | **S1｜v0.1-draft 草案**。已入常青需求池。待终稿确权与开发授权。委托人 2026-12-03 明示暂不开发。测试台 not_registered。**≠ 功能合同收口；≠ 可上线** |
| 授权边界 | **入池 ≠ 终稿确权 ≠ 开发授权**。缺闸门禁止改 `access.yaml` 读写模型、Admin API、Agent／Role 名单页或 ACL／proxy。本条**不改**主导航一级／二级与页内分页 Tab 名册，故**不触发**导航 IA 独立确认清单 |
| 关联需求 | [REQ-0206](../backlog/entries/REQ-0206-governance-group-directory.md) |
| 关联 Plan | [配对 Plan](../plans/lucy-20261203-governance-group-directory-plan.md)（v0.1-draft，登记配套） |
| 测试台 | not_registered（获开发授权前挂 UAT 套件；主张 PASS 前不得写 PASS） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft（改号） | 2026-12-06：稳定 ID `REQ-0171` → `REQ-0206`（与控制面隔离撞号，原池表行在合并时丢失）；正文与阶段不变 |
| v0.1-draft | 2026-12-03 初稿。冻结方案 A、虚拟分组树模型、非目标、画像与 SC；评估摘要入库；禁止改运行代码 |

## 背景

规模档与现场可达数百 Agent／正式 Role。名单已用服务端分页与搜索保证「找得到」（REQ-0145），但仍缺「按业务单元或场景浏览／归类」的稳定容器。客户口语中的「组织机构」在本期映射为 **治理侧虚拟分组**：只服务 WebUI 定位与归类，不镜像 HR 组织树，不继承权限。

行业常见做法（Relevance／Azure AI Foundry／Sim 等）多用 Organization → Project／Workspace → Asset，且项目往往兼所有权与权限边界。Lucy 本期**只借鉴归类容器隐喻**，明确不做权限边界与身份源同步（B／C 另案）。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `/admin/agents` 与 `/admin/roles` 提供共享治理分组树；可创建／重命名／移动节点（深度 ≤3）；可将 Agent 或正式 Role 挂到至多一个分组；按分组（默认可含子孙）筛选后的名单仍每页 50 行且搜索在筛选后的全集上生效；分组元数据可读写并在平滑升级中保留；去掉分组字段后同一 Token 的 MCP／ACL 行为与基线 bit-identical。
- 本条出口：测试台套件登记后，SC-01–SC-07 有可核验证据（WebUI 真浏览器＋计时与 API 分列；SC-05／SC-07 可为纯 MCP／脚本对照）。
- 不在本条出口：权限继承、IdP／AD／OIDC 组织同步、按分组计费或经营报表、新侧栏一级／二级菜单、Token／行权限／Wiki／Skill 列表分组、多标签、可调页大小、客户环境／发布取证、可上线。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP／问数不经治理名单分组 | 问数与 MCP 路径不变 | ＝ | SC-07 | — |
| P2 治理方 | 扁平名单＋搜索／筛选；百级以上难按业务单元浏览 | 可按治理分组树浏览与归类；搜索与直达详情仍可用 | ↑ | SC-02、SC-03、SC-04 | 若分组筛选静默只作用于当前页则 ↓；合同要求服务端先滤后切（SC-03／SC-04），对齐 REQ-0145 |
| P3 运维方 | 备份／升级携带既有 access.yaml | 多一段分组元数据；无强制目录同步 | ＝ | SC-05；平滑升级保留字段 | — |
| P4 管理层 | 使用概况按 Agent／Token 聚合 | 本条不做分组维度经营报表 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 可按治理分组缩小名单 | 清空分组筛选或选「全部」；全局 search；直达 `/admin/agents/:id`／`/admin/roles/:roleId` |
| 对象单归属 | 「未分组」桶可见可筛；详情／编辑可改挂 |
| 空字典时不强制建组 | 无分组数据时名单与现网一致，不阻塞打开与搜索（SC-01） |

## 范围

### 对象与路由

- `/admin/agents`、`/admin/agents/:userId`（归属读写）
- `/admin/roles`、`/admin/roles/new`、`/admin/roles/:roleId`（正式 Role；参考模板不参与分组）

### 数据模型（契约意图）

在 `webui/config/access.yaml`（或等价 SSOT）增加：

- 顶层 `governance_groups`：节点列表。每节点至少含稳定 `id`、显示名 `name`、可选 `parent_id`、可选 `sort_key`。
- Agent（`users[]`）与正式 Role 条目可选字段 `governance_group_id`（指向存在的节点；缺省或清空＝未分组）。

约束：

- 每个对象 **0 或 1** 个分组节点。
- 树深度最多 **3**（根为第 1 级）；拒绝成环与第 4 级。
- 删除仍有子节点或仍被对象引用的节点须失败并给出可理解错误；或提供「先清空再删」的显式路径（实现择一，须在终稿写死）。
- **proxy／ACL 编译、行策略、Wiki／Skill `allowed_roles`、MCP 工具裁决必须忽略上述字段**（SC-05）。

### API／名单行为（契约意图）

- 分组 CRUD 走现有 admin 写路径与 access.yaml 并发／版本门禁（RACS 既有合同）。
- Agent／Role 名单：`governance_group_id` 查询参数；默认 `include_descendants=1`（含子孙）；与既有 search／status 等筛选 **合取** 后服务端切页（每页 50，对齐 REQ-0145）。
- 页头总数为筛选后总数，禁止为凑分组而下载全量行。

### UI

- 名单页内分组树（或等价可键盘操作的层级控件）＋面包屑；**不**新增 `navigation.ts` 菜单项。
- 详情／编辑可改归属；批量改挂可作为后续增量，本条初稿允许仅单条改挂，终稿前须写死是否纳入出口。
- 空状态：「未分组」与「尚无治理分组」文案可区分。

### 导航 IA

本条不增删改一级分组、二级菜单或页内分页 Tab 名册。分组树为名单页内筛选控件。若未来改为独立二级菜单，须另开 IA 确认，**不在本条静默扩展**。

## 非目标（显式）

1. 组织目录／IdP 组同步（C）。
2. 分组节点上的表／工具／行策略／connections 继承（B）。
3. 与 REQ-0170 站点角色（Admin／Ops／Explorer）或 `admins.yaml` 混名混权。
4. Token、行权限视图、Wiki、Skill、连接列表的分组树。
5. 多标签（多归属）、拖拽批量、移动窄屏专门布局。
6. 用腾讯云或 lean 小数据代替规模档主张 SC-06。

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 治理分组（Governance Group）；未分组（Ungrouped）。收口／开发前写入术语标准正文；本条 UI 主标签使用上述中文，不以「组织／部门／OU／组织机构／Catalog／Wiki 目录／站点角色」指代本能力。

`Agent`／`Role`／分组 `id`／URL 节点须 `notranslate`／`translate="no"`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/16-patterns-states.md`

### What This Change Follows

- [x] 改版挂在既有 admin 名单页，复用 `PageHeader`、名单 DataGrid、筛选条节奏；不新造主题。
- [x] 树／空态／加载／失败态使用既有状态模式；键盘可达。
- [x] 页头动作预算不因本条放宽到失控；分组管理动作收纳在页内，避免与名单主 CTA 抢焦点。

### Exceptions (If Any)

- 无。树控件若无现成原语，优先组合现有 list／disclosure，而不是引入第三套导航壳。

### Follow-up Needed

- 开发授权前：术语标准落词；测试台挂套件；终稿确权。

## 核心流程（伪代码）

```
function listAgentsOrRoles(query):
  groups = readGovernanceGroups(accessYaml)   # ignored by ACL compile
  filterGroupId = query.governance_group_id   # optional
  includeDescendants = query.include_descendants ?? true
  allowedIds = null
  if filterGroupId == "ungrouped":
    allowedIds = {null}
  else if filterGroupId:
    nodeIds = includeDescendants ? subtreeIds(groups, filterGroupId) : {filterGroupId}
    allowedIds = nodeIds
  rows = allFormalAgentsOrRoles(accessYaml)
  rows = applyExistingFilters(rows, query)    # search, enabled, ...
  if allowedIds != null:
    rows = [r for r in rows if r.governance_group_id in allowedIds
            or (null in allowedIds and r.governance_group_id missing)]
  total = len(rows)
  page = slice(rows, page=query.page, size=50)
  return { total, page, groupsSummary }

function createGroup(parentId, name):
  assert depth(parentId) + 1 <= 3
  assert noCycle(...)
  write accessYaml with RACS version gate

function bindObject(kind, id, groupId):
  assert groupId is null or exists(groupId)
  write object.governance_group_id = groupId  # ACL path unchanged
```

## 交互合同

- 路由：/admin/agents、/admin/roles、/admin/agents/:userId、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：让治理方用治理分组树浏览与归类 Agent／正式 Role，并在详情改挂归属，同时保留搜索与直达。
- 状态：首访：打开名单可见分组树或「尚无治理分组」与完整第一页；空：无分组节点时说明可创建且名单仍可用；加载：树与名单请求中状态可辨；错误：分组读写或名单失败可重试并保留当前筛选；0 条：当前分组筛选下无对象时可清空分组或改搜索；成功：完成建组／挂载／筛选后名单与总数正确；部分：部分对象未分组时「未分组」桶与已分组可区分
- 主动作：名单页创建分组或保存归属各自 action group 至多一个 primary；树节点展开／筛选「不做」primary
- 决定信息：可辨认当前分组节点、是否含子孙、筛选后总数、对象是否未分组。
- 术语：本条新增；治理分组／未分组见 Terminology Compliance，收口前写入术语标准。
- 台账：无新台账
- 状态维度：当前分组筛选、名单加载、分组写结果分别表达，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/agents｜首访｜分组树与名单｜进入页可见树或空分组说明与第一页名单
- E2｜/admin/agents｜空｜治理分组｜无节点时说明可创建，不阻塞搜索与翻页
- E3｜/admin/agents｜加载｜分组树与名单｜树或名单加载中可感知
- E4｜/admin/agents｜错误｜分组或名单｜失败可重试，保留筛选意图
- E5｜/admin/agents｜0 条｜分组筛选结果｜可清空分组或改搜索
- E6｜/admin/agents｜成功｜分组筛选与挂载｜按节点（含子孙）筛选后总数与翻页正确
- E7｜/admin/agents｜部分｜未分组｜未分组桶与已分组对象可区分
- E8｜/admin/agents｜主动作｜创建或管理分组｜该 action group 唯一 primary；展开筛选非 primary
- E9｜/admin/agents｜决定信息｜当前节点与总数｜当前分组、含子孙与总数可辨
- E10｜/admin/roles｜首访｜分组树与名单｜正式 Role 名单与共享分组树可见
- E11｜/admin/roles｜空｜治理分组｜与 Agent 共用空态说明，参考模板不作为挂载目标
- E12｜/admin/roles｜加载｜分组树与名单｜加载中可感知
- E13｜/admin/roles｜错误｜分组或名单｜失败可重试
- E14｜/admin/roles｜0 条｜分组筛选结果｜可清空分组或改搜索
- E15｜/admin/roles｜成功｜分组筛选｜按节点筛选正式 Role 正确
- E16｜/admin/roles｜部分｜未分组｜未分组正式 Role 可辨
- E17｜/admin/roles｜主动作｜创建或管理分组｜唯一 primary；筛选非 primary
- E18｜/admin/roles｜决定信息｜当前节点与总数｜当前分组与总数可辨
- E19｜/admin/agents/:userId｜首访｜归属字段｜可见当前治理分组或未分组
- E20｜/admin/agents/:userId｜空｜归属｜无分组字典时仍可保存其他资料并提示尚无分组可挂
- E21｜/admin/agents/:userId｜加载｜归属｜分组候选项加载中可感知
- E22｜/admin/agents/:userId｜错误｜归属保存｜失败保留草稿并可重试
- E23｜/admin/agents/:userId｜0 条｜分组候选搜索｜可清除或改词
- E24｜/admin/agents/:userId｜成功｜改挂｜保存后读回归属正确
- E25｜/admin/agents/:userId｜部分｜只读或受限｜无权改挂时说明原因且仍可查看归属
- E26｜/admin/agents/:userId｜主动作｜保存归属｜保存条唯一 primary；改选分组「不做」另抢 primary
- E27｜/admin/agents/:userId｜决定信息｜归属｜当前分组或未分组可辨
- E28｜/admin/roles/:roleId｜首访｜归属字段｜正式 Role 可见归属；参考模板只读无挂载
- E29｜/admin/roles/:roleId｜空｜归属｜无分组字典时不阻塞其他 Role 编辑
- E30｜/admin/roles/:roleId｜加载｜归属｜候选加载中可感知
- E31｜/admin/roles/:roleId｜错误｜归属保存｜失败可重试
- E32｜/admin/roles/:roleId｜0 条｜分组候选搜索｜可清除或改词
- E33｜/admin/roles/:roleId｜成功｜改挂｜保存后读回正确
- E34｜/admin/roles/:roleId｜部分｜参考模板｜只读说明不可挂载分组
- E35｜/admin/roles/:roleId｜主动作｜保存归属｜唯一 primary
- E36｜/admin/roles/:roleId｜决定信息｜归属｜当前分组或未分组可辨

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 验收标准

| ID | 断言 |
|---|---|
| SC-01 | 无任何 `governance_groups`／归属字段时，打开 Agent／Role 名单行为与现网一致；不强制引导阻塞搜索与翻页 |
| SC-02 | 可创建三级治理分组树；重命名与同级／合法跨级移动成功；创建第 4 级或成环被拒绝且有用户可见原因 |
| SC-03 | 将 Agent 与正式 Role 挂到节点后，按该节点（含子孙）筛选；页头总数与翻页正确；参考模板不出现在分组挂载目标中 |
| SC-04 | 在分组筛选与既有筛选合取下，search 仍能命中不在默认第一页的对象，并可进入原详情 |
| SC-05 | 配置中存在分组元数据时，与去掉全部 `governance_*` 字段后相比，同一 Token 的 MCP 鉴权与同一 `lucy_query`（或既有对照探针）结果一致 |
| SC-06 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0；≥500 Agent／≥200 正式 Role）下，带分组筛选的名单第一页仍满足 REQ-0145 量级合同（不回退为全量下载；浏览器与 API 耗时分列） |
| SC-07 | 无 WebUI 会话的纯 MCP 主路径不受本条影响（合法查询仍成功，越权仍拒绝） |

## 测试策略

- 环境：本机 Docker Compose／demo；SC-06 必须规模档；lean 不得主张 SC-06 PASS。
- WebUI：真实前台浏览器；即时计时与 API 分列（DEVELOPMENT／UAT CONVENTIONS）。
- SC-05／SC-07：纯 MCP 或管理脚本前后对照。
- 测试台：开发授权前登记 suite；登记 ≠ 执行；未跑不得写 PASS。

## 决策记录

| 决策 | 选择 | 理由 |
|---|---|---|
| 方案边界 | A 仅导航／归类 | 委托人 2026-12-03 确认；避免与 ACL／多租户纠缠 |
| 结构 | 虚拟分组树单归属 | 贴近「组织机构」浏览心智；比纯标签更适合层级定位 |
| 挂载面 | Agent + 正式 Role 共享字典 | 同一治理心智；模板只读不挂 |
| IA | 页内树，不改主导航 | 免本条触发导航 IA 独立确认；降低交付面 |
| 优先级 | P2／目标版本 — | 紧迫性中低；暂不开发 |

## 开放项（终稿前关闭）

1. 删除仍被引用的分组：拒绝 vs 级联清空归属——择一写死。
2. 批量改挂是否纳入本条出口。
3. YAML 字段最终蛇形命名与校验错误码表（与 access-config 现有风格对齐）。
