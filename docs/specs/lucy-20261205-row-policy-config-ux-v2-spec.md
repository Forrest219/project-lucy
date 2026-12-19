# 行权限配置交互主路径升级 Spec（向导 V2、视图直达与多表批量套用）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 行权限配置交互主路径升级 Spec |
| 文档类型 / 版本 | Spec / v1.0 |
| 撰写日期 | 2026-12-05 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-04 演示实例（`124.222.172.229:5174`）实操探查记录；`RowPolicySetupWizard.tsx`、`RowPolicyView.tsx`、`RoleRowPolicyPanel.tsx`、`RoleDetail.tsx`、`RowPolicyTemplates.tsx`、`row-policy-setup-wizard.ts`、`row-policy-views.ts` 源码审计；2026-12-05 v0.1 评审意见与委托人决策确认 |
| 适用范围 | 治理方在行权限视图、角色详情行级策略面板与行策略模板页完成行权限配置的交互主路径 |
| 与既有 Spec 的关系 | 在 [REQ-0130 行权限配置任务向导 Spec（Phase 1）](lucy-20261128-row-policy-setup-wizard-spec.md) 之上升级交互主路径，保留既有 `FinalRows`／DNF 编译语义、完整影响面预览确认与控制面 `owner` 门禁；不新增导航项 |
| 输出位置 | `docs/specs/lucy-20261205-row-policy-config-ux-v2-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S2 |
| 状态 | S2｜v1.0 终稿已确权（2026-12-19，交互评审 Q1–Q6 通过）；未获开发授权；测试台 NOT RUN；≠ 功能合同收口；≠ 可上线 |
| 关联需求 | [REQ-0193](../backlog/entries/REQ-0193-row-policy-config-ux-v2.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261205-row-policy-config-ux-v2-plan.md) |
| 测试台 | [UAT-SUITE-ROW-POLICY-CONFIG-UX-V2](../qa/uat/suites/row-policy-config-ux-v2/suite.md) |
| MECE 姊妹条目 | 性能轴见 [REQ-0194](../backlog/entries/REQ-0194-row-policy-config-perf.md)（[Spec](lucy-20261205-row-policy-config-perf-spec.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方在行权限配置向导中可通过已启用表目录级联选表、物理字段下拉、有界取值候选（支持截断提示并在失败／不支持时诚实降级手填）及「保留原角色并追加新受限角色／替换为仅此新受限角色」双模式完成行权限配置，并可在行权限视图单表详情直达对应角色表抽屉编辑、在受限表清单清晰区分含受限角色的混合授予、在角色详情对多张表批量套用行策略模板；全程不改导航 IA，不破坏已有授权与纯 MCP 问数主路径。
- 本条出口：SC-01–SC-08；测试台 `UAT-SUITE-ROW-POLICY-CONFIG-UX-V2`。
- 不在本条出口：后端接口耗时预算、模板批量固定开销消除、写后快照预热、Agent 轻量读取与服务端／前端字段元数据缓存预取（全部归 [REQ-0194](lucy-20261205-row-policy-config-perf-spec.md)）；向导内直接修改已有共享 Role（由 D5 视图直达单表抽屉承接）；宽角色 186 表 504 与 `requestedOnly` 范围裁剪（归 REQ-0189）；上游谓词笛卡尔积消除（归 REQ-0172）；取值硬存在性阻断门禁（归 P1-29）；导航分组与二级菜单改动；整库旅程与发布取证；可上线。
- 上线关系：本条收口不表示可上线

## 1. 问题与 MECE 切分边界

| 编号 | 现网实测交互痛点 | 影响 | 归属 |
|---|---|---|---|
| UX-1 | 向导 Step 2「连接／Schema／表」无 prefill 时为 3 个纯手填输入框 | 管理员无法凭记忆手填三段标识，极易拼错 | 本 Spec（REQ-0193） |
| UX-2 | 向导 Step 3「字段」为纯手填且硬编码默认 `"region"` | 非样例表直接失败，须切页查列名 | 本 Spec（REQ-0193） |
| UX-3 | `GET /api/admin/row-policy/value-candidates` 后端恒返回 `unavailable: true` | 无法参考库内枚举值，大小写／拼写易出错 | 本 Spec（REQ-0193） |
| UX-4 | 向导仅支持 `replaceRoles: true` 覆盖替换 Agent 全部角色 | 对已有生产 Agent 风险过高，管理员不敢使用 | 本 Spec（REQ-0193） |
| UX-5 | 行权限视图只读且无直达单表编辑抽屉深链；含全行角色时「仅受限表」仍仅显示「行权限：全部行」 | 修改规则需 7–9 次点击与 2 次跳转；刚配完易误判未生效 | 本 Spec（REQ-0193） |
| UX-6 | 角色详情不支持多表勾选批量套用模板；模板页「编辑选中模板」按钮埋在页面底部删除区下方 | 批量配置效率低，模板页操作动线反直觉 | 本 Spec（REQ-0193） |
| PERF-* | `templates/batch` 1.2s 固定开销、写后首查 1074ms、全量 Agent 920ms、Drawer 读字段 812ms | 交互等待长 | 互斥划归 REQ-0194 |

## 2. 设计决策

| ID | 裁定 |
|---|---|
| D1 | **向导 Step 2 已启用表目录级联选表**：数据源**不**局限于只含已授权表的 `/api/admin/row-policy/views/filter-options`，改用**已启用表目录**（复用 `/api/sources` 或等价轻量已启用表列表接口，仅筛选 `enabled === true` 的表），按「连接 → Schema → 表」三级级联并提供关键字搜索筛选，确保尚未被任何 Role 授予的新启用表也可直接选中。若当前环境或所选连接／Schema 下已启用表为 0 条，面板内明确展示原因并提示先前往启用表范围配置。有 `prefill` 时自动回填并允许改选。 |
| D2 | **向导 Step 3 物理字段下拉**：进入 Step 3 时拉取 `/api/sources/:conn/:schema/:table` 的物理字段列表并渲染下拉，**移除**硬编码 `"region"` 默认值。字段元数据加载失败或目标表无可用物理字段（0 列）时，在面板内明确提示原因并阻断「预览并确认」，不静默允许盲打提交。 |
| D3 | **向导取值候选接通、安全约束与诚实降级**：`GET /api/admin/row-policy/value-candidates` 上限从存量 500 收敛为 **`LIMIT 200`**（超时 **`5000ms`**），返回增加 `truncated: boolean`。探测前必须先经 `sourceMap` 解析 `physicalTable`（禁止裸用 `sourceName`）并经 `loadSourceFieldCatalogWithProvenance` 校验目标列为合法物理字段；按引擎方言严格转义标识符、强制只读查询、过滤 `NULL` 与空串、单值截断（≤ 128 字符），并对同表同字段做短 TTL 进程内缓存（如 30s）且仅在用户选定物理字段后触发。支持引擎矩阵：MySQL／PostgreSQL（走受控只读通道或 `ktx sql`）、SQLite（**禁止**在 Fastify 主事件循环执行同步 `better-sqlite3` 全表扫描，须走非阻塞 worker／独立受限执行或受超时护栏保护）；其余不支持引擎（如 Doris（含 MJ 基线 `2.0.14`）／StarRocks／Hive）直接返回 `{ unavailable: true, reason: "unsupported_engine", message: "候选暂不可用，请手填", values: [], limit: 200, truncated: false }`。超时或查询失败同样诚实降级手填且不阻断配置；当 `truncated === true` 时前端在取值框下方展示「仅展示前 200 个候选值，可手填其他值」。 |
| D4 | **向导角色绑定双模式（精简单一心智，不重复造 Role 编辑器）**：向导支持两种显式模式 `bindingMode`（**不在向导内直接修改已有共享 Role**，修改已有 Role 统一走 D5 视图直达单表抽屉）：① `append_role`（界面文案：「保留原角色并追加新受限角色」）——新建专用受限 Role 并追加到该 Agent 既有角色集合；若检测到该 Agent 既有角色对目标表已授予全部行，确认步必须高亮展示通俗并集提示（「该 Agent 原有角色已可查看此表全部行；追加新受限角色后按角色并集仍可见全部行。如需仅限指定行，请改选“替换为仅此新受限角色”或调整原角色权限」）；② `replace_roles`（界面文案：「替换为仅此新受限角色」）——沿用 REQ-0130 语义，替换该 Agent 全部角色为新专用 Role，须显式勾选确认框。默认值：Agent 无既有角色时默认 `replace_roles`；有既有角色时默认 `append_role`。两种模式修改涉及控制面或已委托 Agent 时均遵循既有 `owner` 门禁。确认步若修改 `roleId`，须立即作废旧预览与确认凭证并提示重新预览，禁止静默沿用旧 `preview.roleId` 提交。 |
| D5 | **行权限视图直达编辑与混合授予消歧**：① 后端 `RowPolicyTableListEntry`（`webui/server/admin/row-policy-views.ts`）新增 `scopedRoleCount: number`（该表 `grant.kind === "scoped"` 的去重角色数）；表清单在 `grantStatus === "all"` 且 `scopedRoleCount > 0` 时展示「行权限：全部行（含 N 个受限角色）」，不改底层 DNF 编译结果。② 单表详情中每个角色行提供「编辑此表行权限」深链，跳转到 `/admin/roles/:roleId?tab=rowPolicy&connectionId=...&schema=...&sourceName=...`（与 `RoleDetail.tsx` 既有 `tab=rowPolicy` 一致，同时兼容解析 `tab=row-policy`）。进入 `RoleDetail` 后自动切换至行级策略区、若表数 > 50（默认折叠）则将目标表加入 `revealedKeys` 并自动打开该表的编辑 Drawer；若该 Role 为 `catalog_bound`（不适用行级策略）或目标表不在该 Role 授权范围内，则在面板内展示明确非阻塞提示（引导至「可访问的表」调整），不崩溃、不静默忽略。 |
| D6 | **角色多表批量套用模板**：`RoleRowPolicyPanel` 在当前可见表列表中支持复选多张表（兼容大表折叠与虚拟列表，提供「清空选择」），批量操作条提供 `secondary` 按钮「批量套用模板」。语义约束：① 仅更新前端草稿，不直接写盘，保存仍走角色页完整影响面确认合同；② 仅对 `bindable` 的表生效，若该表原本已绑定其他模板则覆盖替换为新选模板，并**保留**该表既有内联谓词（模板与内联条件取交集，与单表选择器一致）；③ 对 `not_bindable`／`catalog_unknown` 表跳过并在反馈区明示已套用数与每张跳过表的原因，不静默吞错。 |
| D7 | **行策略模板页编辑动线整理**：将「编辑选中模板」操作上移至模板详情区操作栏（使用 `pl-btn pl-btn--secondary`），与底部「删除」危险区物理分离，并将模板页操作按钮统一对齐设计系统 `pl-btn` 类族；保留两步预演→正式保存／删除安全合同不变。 |
| D8 | **零导航 IA 变更**：所有改动均在现有 3 条已登记路由内完成，不增删改一级分组、二级菜单项或页内分页 Tab。 |

## 3. 核心流程（伪代码）

```text
wizardFlow(agentId, prefill?):
  step "who":
    select agentId from agents
    defaultBindingMode = (agent.roles.length > 0) ? "append_role" : "replace_roles"
  step "table":
    enabledSources = fetchEnabledSources()  // /api/sources filtered by enabled == true
    if enabledSources.length == 0:
      show empty notice ("暂无已启用表，请先在启用表范围配置") and disable "下一步"
    connectionId = prefill?.connectionId ?? userSelect(connectionsFrom(enabledSources))
    schema = prefill?.schema ?? userSelect(schemasFor(enabledSources, connectionId))
    sourceName = prefill?.sourceName ?? userSelect(searchableTablesFor(enabledSources, connectionId, schema))
  step "values":
    columns = fetchSourcePhysicalColumns(connectionId, schema, sourceName)
    if columns failed or columns.length == 0:
      show inline error and disable "预览并确认"
    field = userSelect(columns)             // no hardcoded "region"
    on field selected:
      candidates = fetchValueCandidates(connectionId, schema, sourceName, field, timeout=5000ms, limit=200)
      // backend: resolve physicalTable via sourceMap -> verify physical column ->
      // non-blocking readonly DISTINCT (supported engines only) -> filter NULL/empty -> truncate >128 chars
      if candidates.unavailable:
        show "候选暂不可用，请手填" and keep text input enabled
      else:
        populate datalist/options with candidates.values
        if candidates.truncated:
          show "仅展示前 200 个候选值，可手填其他值"
    bindingMode = userSelect("append_role" | "replace_roles")
  step "confirm":
    preview = POST /api/admin/row-policy/setup-wizard { dryRun: true, bindingMode, roleId, ... }
    if preview fails or !preview.confirmation:
      show error and block commit
    if user edits roleId in confirm step:
      invalidate preview & confirmation; require re-running dryRun before commit
    if bindingMode == "append_role" and preview.allRowOverlapOnTable:
      show plain-language union-overlap warning before commit
    if bindingMode == "replace_roles":
      require explicit replaceRoles acknowledgement checkbox
  step "done":
    result = POST /api/admin/row-policy/setup-wizard {
      dryRun: false, bindingMode, roleId: preview.roleId,
      replaceRoles: bindingMode == "replace_roles",
      rowPolicyConfirmation: preview.confirmation, ...
    }
    // backend checks owner gate when touching control-plane / delegated agent
    render deep links (role, authorizationSummary, rowPolicyView)

rowPolicyViewTableGrantText(entry):
  if entry.grantStatus == "all" and entry.scopedRoleCount > 0:
    return "行权限：全部行（含 " + entry.scopedRoleCount + " 个受限角色）"
  return standardGrantText(entry)

rowPolicyViewDirectEdit(roleId, table):
  navigate("/admin/roles/" + roleId + "?tab=rowPolicy&connectionId=...&schema=...&sourceName=...")
  on RoleDetail mount:
    section = canonicalSection(tab)         // supports "rowPolicy" and legacy alias "row-policy"
    if role.scope.mode == "catalog_bound":
      show non-blocking notice ("当前角色使用启用目录绑定，不支持行级策略；请先在“可访问的表”关闭目录绑定")
      return
    if table not in role.tables:
      show non-blocking notice ("该角色当前未授予此表，无法直接打开行级策略抽屉")
      return
    add tableKey to revealedKeys
    open Drawer for tableKey

rolePanelBatchApplyTemplate(selectedTableKeys, templateName):
  applied = []
  skipped = []
  for key in selectedTableKeys:
    usability = templateUsability(key, templateName)
    if usability.status == "bindable":
      // overwrites existing templateName on draft; preserves inline predicates; does NOT write disk
      setTableTemplateOnDraft(key, templateName)
      applied.push(key)
    else:
      skipped.push({ key, reason: usability.reason })
  render summary(applied.length, skipped)
```

## 4. 验收

| ID | 可观察结果 |
|---|---|
| SC-01 | 在 `/admin/row-policies` 不先选表直接点「配置行权限」，Step 2 可通过已启用表目录级联下拉选择连接、Schema 与表（包含尚未被任何 Role 授予的新启用表），支持关键字搜索，无需手填三段标识；先选表再点按钮时自动预填三段标识并可改选；无可用表时明确展示原因。 |
| SC-02 | 进入向导 Step 3 时字段下拉列出目标表的物理字段且无硬编码 `"region"`；字段加载失败或目标表无物理字段时阻断预览并展示明确错误。 |
| SC-03 | 向导 Step 3 调用 `/api/admin/row-policy/value-candidates`：受支持连接在 5 秒内通过非阻塞只读探测返回最多 200 个候选值，达到上限时展示「仅展示前 200 个候选值，可手填其他值」；不支持引擎、超时或失败时诚实返回 `unavailable: true` 并展示「候选暂不可用，请手填」，手填仍可完成配置。 |
| SC-04 | 对已有角色的 Agent 使用向导选择 `append_role`（「保留原角色并追加新受限角色」）落库后，原角色集合保留且新增专用 Role；若原有角色含该表全部行授予，确认步可见通俗并集风险提示；选择 `replace_roles`（「替换为仅此新受限角色」）须显式勾选确认后才替换全部角色；确认步修改 `roleId` 须作废旧预览并重新预览后方可提交。 |
| SC-05 | 在 `/admin/row-policies` 选中含受限角色与全行角色的表（如 `chinook/main/customers`）：表清单「有效行授予」列展示「行权限：全部行（含 N 个受限角色）」；单表详情点击某角色「编辑此表行权限」直达 `/admin/roles/:roleId?tab=rowPolicy&...` 并自动展开对应表的行级策略 Drawer（含表数 > 50 折叠场景）；命中 `catalog_bound` 或未授权表时展示明确非阻塞提示而不崩溃。 |
| SC-06 | 在 `/admin/roles/:roleId` 行级策略面板勾选多张表批量套用模板：可绑定表更新草稿模板（覆盖旧模板且保留既有内联谓词，不直接写盘），不可绑定表保持不变并在面板内列出跳过原因；保存仍走完整影响面确认合同。 |
| SC-07 | 在 `/admin/row-policy-templates` 选中模板后，在模板详情区即可点击「编辑选中模板」进入编辑态，无需滚至底部删除区；按钮对齐 `pl-btn` 规范；两步预演与保存／删除确认合同不变。 |
| SC-08 | 配置完成前后各执行一次合法受限 Agent 与合法全行 Agent 的纯 MCP 问数，约束生效且合法用户主路径仍成交。 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数走 MCP Proxy，不进入配置页面 | 运行时行权限注入与问数语义不变；SC-08 校验受限与合法问数均正常成交 | ＝ | SC-08 | — |
| P2 治理方 | 向导选表／字段靠盲打、无候选值、只能全量替换角色；视图到编辑需 7–9 步；多表套用模板须逐张点选 | 已启用表级联下拉＋物理字段＋有界候选值＋非破坏性追加模式；视图一步直达单表抽屉；多表批量套用模板 | ↑ | SC-01–SC-07 | — |
| P3 运维方 | 不涉及部署或健康检查改动 | 不改部署制品、端口或健康接口；候选探测受 5s 超时、200 行上限与非阻塞只读保护 | ＝ | D3、SC-03 | — |
| P4 管理层 | 审计与授权摘要页面不变 | 新增模式仍走统一配置审计落账，摘要口径不变（未触碰 `webui/src/pages/Overview.tsx` 与 `webui/server/admin/audit.ts` 汇总口径） | ＝ | SC-04、SC-06 | — |

未触发最差口径：无画像被判为下降；候选探测失败保留手填逃生，不引入无逃生硬门禁。

## 6. 导航

不增删改一级分组、二级菜单项或页内分页 Tab，不触发导航 IA 独立确认。

## 交互合同

- 路由：/admin/row-policies、/admin/roles/:roleId、/admin/row-policy-templates
- 基准页：/admin/agents
- 一件事：让治理方以最少步骤、零盲打且非破坏性的方式完成行权限查看、向导配置、单表直达编辑与多表模板批量套用
- 状态：首访：展示当前表清单或角色已授权表及模板列表；空：无受限表、无已启用表或无模板时展示清晰空态与配置引导；加载：下拉选项、字段元数据与候选值加载中显示行内加载文案；错误：字段元数据、无物理字段或预览接口失败时在面板内说明原因并保留草稿；0 条：筛选无匹配表或所选连接／Schema 下 0 张已启用表时区分空筛选、0 启用表与快照不可用；成功：保存或落库后展示结果并保留可跳转深链；部分：批量套用模板部分跳过、候选达到 200 上限截断、深链命中目录绑定／未授权表或快照部分可用时明示原因与明细
- 主动作：页头及各独立确认面内各自最多 1 个 primary 按钮（向导「配置行权限／下一步／确认并落库」、抽屉「应用」、模板页「正式保存」；角色页「批量套用模板」与模板详情「编辑选中模板」均为 secondary）；不做：不在行权限视图提供内联直接写盘、不在向导内直接修改已有共享 Role、不新增侧栏菜单或自动跳过预览确认
- 决定信息：当前 Agent 既有角色集合、目标表三段标识、物理字段与候选值可用性（含 200 上限截断提示）、绑定模式（追加／替换）及通俗并集覆盖风险、批量套用成功与跳过表清单
- 术语：已登记于 `webui/docs/00-product-terminology-standard.md`，新增控件文案与禁用文案已列于本 Spec 的 Terminology Compliance，全部数据库对象名与标识保持翻译防御
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定；快照不可用、无授权、编译失败与空筛选四态保持互斥，批量套用成功数与跳过数分列展示

## 元素清单

- E1｜/admin/row-policies｜首访｜行权限视图页头与双栏工作区｜展示「配置行权限」入口、全部表／仅受限表切换与表清单
- E2｜/admin/row-policies｜空｜表清单与单表详情面板｜未选表时右栏提示选择左侧表；无受限表或无已启用表时展示空态说明与引导
- E3｜/admin/row-policies｜加载｜向导 Step 2／3 表单区｜已启用表选项、物理字段列表与取值候选加载中显示行内加载提示
- E4｜/admin/row-policies｜错误｜向导错误提示区与单表详情区｜字段元数据失败、0 物理列或预览失败时展示原因并阻断落库，不清空已填输入
- E5｜/admin/row-policies｜0 条｜表清单面板与向导表步｜筛选无匹配显示「没有符合筛选条件的表」；所选连接／Schema 下 0 张已启用表时明示先去启用表范围配置，不与快照不可用混淆
- E6｜/admin/row-policies｜成功｜向导完成步与表清单授予列｜落库后展示角色／摘要／视图深链；含受限角色的全行表显示「行权限：全部行（含 N 个受限角色）」
- E7｜/admin/row-policies｜部分｜向导候选降级／截断与诊断折叠区｜候选不可用时提示「候选暂不可用，请手填」；命中 200 上限时提示「仅展示前 200 个候选值，可手填其他值」；快照部分可用时折叠展示失败条目
- E8｜/admin/row-policies｜主动作｜页头动作区与向导底部按钮区｜页头主按钮为「配置行权限」，向导每步底部仅 1 个 primary 按钮
- E9｜/admin/row-policies｜决定信息｜单表详情角色贡献与向导确认步｜每角色行提供「编辑此表行权限」深链；向导确认步展示绑定模式中文名、角色变更前后、通俗并集提示与改 `roleId` 重新预览要求
- E10｜/admin/roles/:roleId｜首访｜行级策略面板｜展示已授权表列表、搜索框、多选框与批量套用模板工具条
- E11｜/admin/roles/:roleId｜空｜行级策略面板与编辑抽屉｜未选表时提示先在可访问的表选择表；抽屉无内联条件时提示当前为全部行或仅来自模板
- E12｜/admin/roles/:roleId｜加载｜表卡片模板选择器与编辑抽屉｜模板列表与单表物理字段加载中显示行内加载提示
- E13｜/admin/roles/:roleId｜错误｜模板列表错误区、深链提示区与编辑抽屉校验区｜字段加载失败或缺少取值时在抽屉内提示并禁用应用；深链命中 `catalog_bound`（不适用行级策略）或未授权表时在面板内给出明确非阻塞提示，不崩溃
- E14｜/admin/roles/:roleId｜0 条｜行级策略搜索结果区｜搜索无匹配表时提示无匹配结果且不影响已配置表
- E15｜/admin/roles/:roleId｜成功｜深链直达抽屉与批量套用结果区｜带 `tab=rowPolicy` 及表参数深链自动展开并打开目标表抽屉；批量套用后即时更新草稿表模板标签且保留既有内联谓词
- E16｜/admin/roles/:roleId｜部分｜批量套用模板反馈区｜批量套用遇到不可绑定表时明示已套用数、覆盖说明与每张跳过表的原因
- E17｜/admin/roles/:roleId｜主动作｜批量操作栏、编辑抽屉页脚与角色保存栏｜批量套用按钮为 secondary，抽屉页脚主按钮为「应用」，角色页保存栏保持单一 primary 保存按钮
- E18｜/admin/roles/:roleId｜决定信息｜表卡片与批量操作栏｜显示表三段标识、模板／内联编写模式徽章、已勾选表数、清空选择与最终行约束预览入口
- E19｜/admin/row-policy-templates｜首访｜模板列表、详情与编辑区｜展示模板列表、选中模板详情及位于详情区内的编辑入口
- E20｜/admin/row-policy-templates｜空｜模板列表与详情面板｜无模板时展示空态说明，未选中模板时详情区提示选择模板
- E21｜/admin/row-policy-templates｜加载｜模板列表加载态与预演按钮｜读取列表或预演进行中显示加载状态并防止重复提交
- E22｜/admin/row-policy-templates｜错误｜列表错误区与影响面审计状态｜接口失败或存在阻塞引用时明确提示原因并禁用正式保存／删除
- E23｜/admin/row-policy-templates｜0 条｜模板引用表清单｜模板未被任何角色引用时明确展示 0 条引用
- E24｜/admin/row-policy-templates｜成功｜影响面面板与提示｜运行态确认后展示「已保存，运行态已确认」或「已删除，运行态已确认」
- E25｜/admin/row-policy-templates｜部分｜模板列表诊断提示区｜存在非法存量模板条目时单独列出诊断问题，不阻断无关模板保存
- E26｜/admin/row-policy-templates｜主动作｜编辑区操作栏与详情区操作栏｜编辑区仅「正式保存」为 primary，详情区「编辑选中模板」为 secondary 按钮且与删除区分离
- E27｜/admin/row-policy-templates｜决定信息｜模板详情区与影响面面板｜展示模板谓词、受影响角色与表列表、引用阻塞明细及审计状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None

新增控件文案（复用既有产品概念，不登记为新产品术语）：

| 控件／场景 | 用户可见主文案 | 禁用文案 |
|---|---|---|
| 追加模式选项（`append_role`） | 保留原角色并追加新受限角色 | 叠加权限、强制合并角色 |
| 替换模式选项（`replace_roles`） | 替换为仅此新受限角色 | 清空账号、重置用户 |
| 并集覆盖风险提示 | 该 Agent 原有角色已可查看此表全部行；追加新受限角色后按角色并集仍可见全部行。如需仅限指定行，请改选“替换为仅此新受限角色”或调整原角色权限 | 权限冲突已失效、自动降权 |
| 候选达到 200 上限 | 仅展示前 200 个候选值，可手填其他值 | 仅存在以下取值、全部枚举值 |
| 候选降级提示 | 候选暂不可用，请手填 | 查询报错无法继续 |
| 混合授予表清单文案 | 行权限：全部行（含 N 个受限角色） | 部分受限（替代主术语「行权限：全部行」） |
| 单表直达编辑深链 | 编辑此表行权限 | 修改表结构、内联改权 |
| 批量套用模板动作 | 批量套用模板 | 一键发布、批量写盘 |

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- 不新增页面与视觉模式，全部控件复用 `webui/src/components/ui/` 及既有表单、按钮（`pl-btn`）、抽屉与状态徽章原语。
- 遵守按钮规范 §3：每个 action group 最多 1 个 primary 按钮；PageHeader 可见动作 ≤ 3；批量套用与详情区编辑按钮均使用 `pl-btn--secondary`。
- 所有连接 ID、Schema、表名、字段名、Role ID、Agent ID DOM 节点均带 `translate="no"` 与 `notranslate`。

### Exceptions (If Any)

- None

### Follow-up Needed

- None

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-05 | 初稿（S1）：与 REQ-0194 按 MECE 原则拆分，覆盖行权限配置交互主路径升级 |
| v0.2 | 2026-12-05 | 按评审意见修订（S1）：D1 改走已启用表目录级联；D3 补齐 `physicalTable` 解析、方言转义、非阻塞只读护栏、支持引擎矩阵与 200 上限 `truncated` 提示；D4 按方案 A 收敛为 `append_role`/`replace_roles` 双模式并补齐改 `roleId` 作废预览；D5 对齐 `tab=rowPolicy`、`scopedRoleCount` 与 `catalog_bound`/折叠表处理；D6 明确覆盖旧模板且保留内联、仅改草稿；补齐控件文案表与交互评审 Q1–Q6 全部通过 |
| v1.0 | 2026-12-19 | 委托人正式确权推进至 S2｜v1.0（交互评审 Q1–Q6 全部通过）；D3 明示 Doris（含 MJ 基线 `2.0.14`）／StarRocks／Hive 走 `unsupported_engine` 诚实降级手填；未获开发授权（S3） |
