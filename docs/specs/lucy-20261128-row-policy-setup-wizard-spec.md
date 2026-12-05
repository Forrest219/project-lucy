# 行权限配置任务向导 Spec（Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / **v1.0** |
| 日期 / 目标版本 | 2026-11-28 / 不绑定产品版本号 |
| 功能编号 / 优先级 | REQ-0130 / **P1** |
| 阶段 | S5.func |
| 状态 | S5.func｜**v1.0；功能合同已收口（2026-11-29）**，[收口记录](../reviews/2026-11-29-req0130-s5-closure-record.md)。出口＝SC-01–SC-18（组件／接口测全绿＋SC-12 `lint:terminology` 本条改动范围 0 命中）。本条出口无浏览器 UAT；**≠ 浏览器 UAT PASS；≠ 用户场景 UAT PASS；≠ 可上线** |
| 决策来源 | [2026-11-28 审阅](../reviews/2026-11-28-row-policy-ux-functional-review.md) §3.4.1；对话锁定：完整向导／视图 CTA／替换角色／已有 Agent／distinct 可回退／编排 API |
| 实施主体 | WebUI：`RowPolicyView` CTA＋向导 UI；服务端 `POST /api/admin/row-policy/setup-wizard` 与 value-candidates。复用现有 Role／Agent 写入与行策略预览能力。不改 KTX；不改 Proxy FinalRows 代数 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位规则」 |
| 与既有 Spec 的关系 | **新增主路径**，不取代高级编辑（Role 行级策略 Tab／模板／Agent 个人限制）。Phase 0（REQ-0129）呈现合同保留。导航 IA：**本条不增删二级菜单**（入口为页内 CTA；见 [`06-navigation-ia.md`](../../webui/docs/06-navigation-ia.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方可通过行权限视图 CTA 完成「谁→表→取值」并向导一键落库（专用 Role + 替换 Agent 角色）；dryRun-first；半成功可诊断。
- 本条出口：SC-01–SC-18（组件／接口测）；`lint:terminology` 无新增禁用词；`navigation.ts` 无新增侧栏项。
- 不在本条出口：浏览器 UAT 套件、客户部署、P1-29 硬存在性、新建 Agent、多表、侧栏新菜单。用户场景浏览器冒烟另案＝[`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`](../qa/uat/suites/row-policy-ux-browser-smoke/suite.md)（lean；INDEX **NOT RUN**；[缺口台账](../reviews/2026-11-30-s5-browser-dimension-gap.md)）；不挡本条已收口史实；**不重开本条 S5**。大目录向导流畅度归 [REQ-0131](../backlog/entries/REQ-0131-large-catalog-role-config-ui-perf.md)／`UAT-PDS-08`，**不回写本条必做压力档**。
- 上线关系：本条收口不表示可上线

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None.

控件文案（不登记为新术语）：

| 控件 | 文案 |
|---|---|
| 入口 CTA | 配置行权限 |
| 步骤标题 | 谁／哪张表／哪些取值／确认 |
| 角色替换确认 | 将把该 Agent 的角色集合替换为仅新建的专用 Role |
| 候选失败 | 候选暂不可用，请手填 |
| 成功摘要 | 已创建专用 Role 并更新 Agent 角色绑定 |

Forbidden:

- 暗示未确认即已替换角色。
- 将 dryRun 预览写成已生效。
- 默认工具集暗示 scoped 源上 `lucy_read_source` 可取数。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

- [ ] 页内向导／抽屉，不新增侧栏抢主导航
- [ ] 破坏性确认（角色替换）用既有 Confirm／warning 模式，非 `window.confirm`；确认面为独立 action group
- [ ] 专业标识（Agent／Role／表身份）保留 `notranslate`
- [ ] 文案符合术语标准；PageHeader／向导区同一 action group 至多一个 primary

### Exceptions (If Any)

- None.

### Follow-up Needed

- 若日后要侧栏常驻入口，须另开条并获导航 IA 独立确认。

## 交互合同

- 路由：/admin/row-policies
- 基准页：/admin/agents
- 一件事：从行权限视图 CTA 完成「谁→表→取值」确认后一键落库专用 Role，并替换该 Agent 角色集合；未确认不得写入。
- 状态：首访：页顶可见「配置行权限」；空：未选表时向导表步说明须先选表；加载：候选取值加载中不伪装为空候选；错误：dryRun／commit 失败在向导内展示中文原因与下一步；0 条：候选失败披露「候选暂不可用，请手填」仍可继续；成功：展示已创建 Role／已替换绑定与深链；部分：partial 响应不得标成功，须展示补偿
- 主动作：页顶「配置行权限」与确认页「确认并落库」各自所在 action group 至多一个 primary；步骤「下一步」为次级；不做第二 primary 抢确认。
- 决定信息：确认页可见新 roleId、表身份、谓词、旧角色→新角色、constraints 披露（若有）。
- 术语：本条新增术语已写在 Terminology Compliance。
- 台账：无新台账
- 状态维度：错误（失败／partial）与成功（已落库）在同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/row-policies｜首访｜页顶区｜可见「配置行权限」入口
- E2｜/admin/row-policies｜主动作｜页头／页顶区｜「配置行权限」为进入向导的 primary（该组唯一）
- E3｜/admin/row-policies｜空｜向导表步｜未选表时说明须先选表
- E4｜/admin/row-policies｜加载｜取值步｜候选加载中不显示「无候选」空态句
- E5｜/admin/row-policies｜决定信息｜向导确认步｜展示旧角色→新 Role 与替换说明
- E6｜/admin/row-policies｜错误｜向导面板｜dryRun／commit 失败展示中文原因
- E7｜/admin/row-policies｜0 条｜取值步｜候选失败时「候选暂不可用，请手填」
- E8｜/admin/row-policies｜成功｜向导结果区｜成功摘要＋Role／授权摘要／行权限深链之一
- E9｜/admin/row-policies｜部分｜向导结果区｜partial 不标成功并展示补偿下一步

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 行拦截可信；不配治理台 | 拦截代数不变 | ＝ | Non-Goals：不改 FinalRows／forced_filters；Phase 0 呈现合同保留 | — |
| P2 治理方 | 多入口、并集预览易误判 | 单一 CTA 主路径；确认可见角色替换 | ↑ | SC-01／SC-03／SC-05 | — |
| P3 运维方 | 无本条部署面 | 无部署变更 | ＝ | Non-Goals | — |
| P4 管理层 | 审计分散 | 向导成交审计可按固定 action 检索 | ↑ | SC-18 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。不改 FinalRows 代数；高级编辑路径保留 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 是。dryRun 失败给中文原因；确认可取消；高级 Role／Agent 页仍可配 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。SC-04 不写盘＋SC-05／06 成交落库 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。本条出口为组件／接口测；不主张浏览器 UAT PASS |

## 1. 目标

| ID | 目标 |
|---|---|
| W1 | 行权限视图提供「配置行权限」CTA，进入三步＋确认向导 |
| W2 | 服务端编排 API dryRun／commit：建专用 Role、替换 Agent 角色 |
| W3 | 取值步尽力提供 distinct 候选；失败可手填 |
| W4 | 默认工具集为最小可读数集，不含未包装取数工具 |

## 2. Non-Goals

| 不做 | 理由 |
|---|---|
| 新增侧栏菜单 | 本条选入口 B；IA 未另确认 |
| 向导内新建 Agent | 身份生命周期仍走 Agent 页 |
| P1-29 硬存在性拒保存 | 仍 `X_DEF`；本条只做候选辅助 |
| 多表／多 Role 并集策略 | 主路径只服务「一人一表一条件」 |
| 改 FinalRows／forced_filters | 拦截原则已成立 |

## 3. 呈现与 API 要点

### 3.1 入口与路由

- 页：`/admin/row-policies`；CTA「配置行权限」。
- 可用 query（如 `wizard=1`）保持深链；**不**改 `webui/src/app/navigation.ts` 二级项。

### 3.2 步骤

1. **谁**：已有 Agent 选择器；展示当前 `roles`；提示将替换。
2. **哪张表**：connection／schema／source；可预填视图当前表；仅授此表。
3. **哪些取值**：字段 + `eq`／`in` + 取值；请求 value-candidates；失败披露手填。
4. **确认**：新 `roleId`（可改）、表、谓词、旧角色→新角色、预估行约束；显式确认替换。

### 3.3 编排 API

`POST /api/admin/row-policy/setup-wizard`

请求字段：

- `dryRun: boolean`（默认 true）
- `agentId`, `connectionId`, `schema`, `sourceName`
- `roleId?`（可选覆盖；须过 `ROLE_ID_RE`）
- `predicates: [{ field, op, value | values }]`
- `replaceRoles: true`（**`dryRun=false` 时必填且必须为 true**；缺失／非 true → 400 中文原因、零写盘）
- `rowPolicyConfirmation`（commit 时必填）：由向导 dryRun 经既有预览能力（Role overlay candidate）生成；须在 publish window 内对**该 Role overlay**重算并消费一次（缺／变 → 409 `ROW_POLICY_PREVIEW_REQUIRED`、零写盘）。**Agent PATCH 不二次消费**同一确认（现有 `agents.ts` 亦不消费）；Agent 角色替换由 `baseAccessVersion` CAS＋`replaceRoles:true`＋owner 门保护。

行为：

- `dryRun=true`：校验 + 预览 diff（含拟建 Role、旧角色→新角色、确认材料、governance gate 结果披露——无 override 字段，gate 需 override 时指引高级路径），不写盘。
- 鉴权／owner 门（含 ops-touching Agent）在**任何写盘之前**判定；不通过 → 拒绝且零写盘。
- `dryRun=false`：复用现有 `runRolesAgentMutationRequest`（或等价）并发窗 → 创建专用 Role（§3.4 形态，使 `roleCarriesRowPolicy=true` 从而触发确认门）→ 将该 Agent `roles` **替换**为 `[roleId]`（非追加；**不**向 Agent patch 传入 `rowPolicyConfirmation`）→ 返回摘要与深链。
- roleId 已存在 → 透传 409 `ROLE_ID_TAKEN`；**禁止** skip-if-exists 改绑既有宽角色。
- 重复 commit：第一次已成交后第二次允许 409＋现状摘要，或幂等成功；不得把已成交标成失败假绿。
- 半成功：返回 `partial`（须含 `roleId`、失败步骤、补偿状态）；`ok` 不得为 true；尽量删除刚建且无引用的 Role。
- 审计 action **固定**为 `row_policy_setup_wizard`（不得改名、不得加「如」）。

### 3.4 专用 Role 默认

- **形态（非 catalog_bound）**：`permission_model_version: 2`；`allow.connections: [所选连接]`；**单条** `tableSelectors` 项：`connection`／`schema`／`names: [所选表]`／`row_access: "scoped"`／内联 `row_policy`（谓词）。**禁止** `source_scope: catalog_bound`（与 tableSelectors／行策略互斥，会导致整连接全部行或创建 400）。
- `roleId` 生成：`sanitize("rp_" + agentId + "_" + sourceName)`——非法字符→`_`、折叠连续 `_`；含冲突后缀 `_2`… 后仍须匹配 `^[A-Za-z0-9_-]{1,64}$`；过长则截断保留前缀可辨识性。确认页可改，但覆盖值同样过校验；已存在／退休 id → 409，禁止改绑捷径。
- 工具默认：`lucy_catalog`、`lucy_query`、`lucy_explain_query`、`lucy_begin_question`、`lucy_continue_question`。（`lucy_begin_question` 运行时可能因 inactive 门控不可见——授予合法，不保证 UI 可见。）
- **不**默认：`lucy_read_source`、`lucy_freshness`、Wiki／KX／ops。
- 不修改 Agent 个人 `constraints`；若非空，确认页文字披露仍会 AND（SC-03）。确认页「预估行约束」来源为**角色级 union**（新建 Role 预览时 `affectedAgentIds` 通常为空，不含目标 Agent FinalRows digest）。

### 3.5 Value candidates

- 只读接口：`GET /api/admin/row-policy/value-candidates`（query：`connectionId`／`schema`／`sourceName`／`field`）；仅管理会话。
- 条数上限 ≤500；超时 ≤5s → `{ unavailable: true }`。
- 失败／超时不挡向导提交；**服务端不得**因「取值不在候选集」拒存（防 P1-29 软复活）。

### 3.6 深链 query

- `?wizard=1`：打开空向导（可预填当前详情表）；**不**恢复未提交草稿。

## 4. 核心流程（伪代码）

```text
on openWizard(from RowPolicyView CTA, ?wizard=1):
  prefill table from current detail if present
  step = who | table | values | confirm

on dryRun(req):
  validate agent exists, table identity complete, predicates shape
  propose roleId = sanitizeRoleId("rp_" + agentId + "_" + sourceName)  # ROLE_ID_RE, ≤64
  if roleId taken or retired: include conflict in preview (commit will 409)
  auth = checkOwnerAndMutationGates(agentId)  # before any write
  if not auth.ok: return error(auth)  # zero write
  confirmation = buildRowPolicyConfirmationViaExistingPreview(roleOverlayCandidate)  # five digests
  gate = accessGovernanceGatePreview(...)  # disclose; no override in wizard
  preview = { roleCreate, agentRolesBefore, agentRolesAfter=[roleId], toolsDefault,
              confirmation, constraintsDisclosure, gate, rowUnionEstimate }  # role-level union
  return { ok, preview }   # no disk write

on commit(req) where dryRun=false:
  if req.replaceRoles is not true: return 400  # zero write
  if missing/stale rowPolicyConfirmation: return 409 ROW_POLICY_PREVIEW_REQUIRED
  recompute confirmation for role-overlay candidate inside publish window; mismatch → 409
  # consume confirmation ONCE at window top for Role create — Agent patch must NOT re-consume
  auth = checkOwnerAndMutationGates(agentId)
  if not auth.ok: return error(auth)  # zero write; never createRole first
  r = createRoleViaExistingMutation(
        roleId, v2,
        connections=[connectionId],
        tableSelectors=[{ connection, schema, names:[sourceName], row_access:"scoped", row_policy: predicates }],
        toolsDefault, rowPolicyConfirmation)
  if r.code == ROLE_ID_TAKEN: return 409  # never bind existing foreign role
  if not r.ok: return error(r)
  a = patchAgentViaExistingMutation(agentId, roles=[roleId])  # REPLACE; CAS+replaceRoles+owner only
  if not a.ok:
    compensate = tryDeleteOrphanRole(roleId)  # only if no other refs
    return partial({ roleId, failedStep: "agent_roles", compensate })  # never ok:true
  audit(action="row_policy_setup_wizard", ...)
  return success({ roleId, roleHref: "/admin/roles/"+roleId, deepLinks, action })

on valueCandidates(table, field):
  # admin session only; cap 500; timeout 5s
  try distinct; on fail/timeout return { unavailable: true }
  # commit MUST accept values outside candidate set
```

## 5. 验收（SC）

| ID | 断言 | 证据 |
|---|---|---|
| SC-01 | 行权限视图可见「配置行权限」CTA | 组件测 |
| SC-02 | 无新侧栏导航项（本条不改 navigation 二级） | 静态／组件测 |
| SC-03 | 确认页可见锁定句「将把该 Agent 的角色集合替换为仅新建的专用 Role」；若 Agent 有个人 constraints 则可见 AND 披露 | 组件测 |
| SC-04 | dryRun=true 不创建 Role、不改 Agent | 接口测 |
| SC-05 | dryRun=false 后 Agent.roles 仅含新 Role | 接口测 |
| SC-06 | 新 Role 仅含所选单表且带 scoped／行条件 | 接口测 |
| SC-07 | 默认 tools 含 `lucy_query`，不含 `lucy_read_source` | 接口测 |
| SC-08 | value-candidates 失败时仍可提交手填谓词 | 组件／接口测 |
| SC-09 | 非法 Agent／表在 dryRun 被拒且有中文原因 | 接口测 |
| SC-10 | Role 写成功、Agent 写失败时 `ok≠true`；partial 含 roleId、失败步骤、补偿状态 | 接口测 |
| SC-11 | 成功响应含 `roleId` 与可路由 `/admin/roles/<roleId>`（或授权摘要／行权限深链之一，且路径可解析） | 接口测 |
| SC-12 | 本条改动文件范围内 `lint:terminology` 通过 | 门禁 |
| SC-13 | commit 缺有效 `rowPolicyConfirmation` → 409、零写盘 | 接口测 |
| SC-14 | commit 缺 `replaceRoles:true` → 400、零写盘 | 接口测 |
| SC-15 | 生成／覆盖 roleId 均通过 `ROLE_ID_RE`；已存在 id → 409 且不改绑 | 接口测 |
| SC-16 | 非 owner 对 ops-touching Agent commit → 拒绝且零写盘 | 接口测 |
| SC-17 | 候选成功时提交候选外取值仍可成交（不因「不在候选集」拒存） | 接口测 |
| SC-18 | 成功 commit 审计流含 action=`row_policy_setup_wizard` | 接口测 |

## 6. 风险

| 风险 | 缓解 |
|---|---|
| 替换角色误伤已有宽授权 | 确认页强制可见旧→新；dryRun 先预览 |
| 半成功残留 Role | SC-10；尽量回滚或返回补偿；先鉴权后建 Role（SC-16） |
| distinct 被误当成存在性保证 | 文案「候选辅助」；SC-17 禁候选集硬拒 |
| API 绕过 UI 洗角色 | `replaceRoles`＋`rowPolicyConfirmation`（SC-13／14） |

## 7. Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-11-28 | Phase 1 开条；设计 §1–§3 定稿；开发授权；补交互合同／伪代码／画像表 |
| v0.1-r1 | 2026-11-28 | Kimi R1：闭合 B1–B5；SC 扩至 SC-18 |
| v0.1-r2 | 2026-11-28 | Kimi R2：闭合 B6／B7；N11–N14 |
| v1.0 | 2026-11-28 | Kimi R3＝Approve with nits；委托人授权定稿；残留 N15–N17 实现期携带 |
