# REQ-0189 宽角色行级策略页查看范围 — 代码与合同评审报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0189 宽角色行级策略页查看范围代码与合同评审 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Antigravity Reviewer |
| 委托人 | zhangxingchen |
| 基于材料 | 提交 `f5954194`（2026-12-05，21 文件，+710/−54）；[Spec](../specs/lucy-20261204-row-policy-display-scope-spec.md) v1.0；[Plan](../plans/lucy-20261204-row-policy-display-scope-plan.md) v1.0；[UAT 用例](../qa/uat/suites/row-policy-display-scope/cases.md)；`webui/` 服务端与前端源码及单测 |
| 适用范围 | REQ-0189 功能合同（D1–D7 / SC-01–SC-06）代码与合同打假评审（用于交付方修改，不代替 UAT） |
| 输出位置 | docs/reviews/2026-12-05-req0189-row-policy-display-scope-code-review.md |

## 评审结论

**须改（Changes Requested）**。

- 在客户事故对应的「`>50` 表、全 `row_access=all`、0 张限定行表」主干场景下，打开页 0 次批量 / 0 次预览、搜索单表仅请求该表并带 `requestedOnly: true`、不签发确认与 `previewProof`、保存/删除仍走完整确认等逻辑成立。
- 但对照 Spec v1.0 的 D1–D7 与 SC-01–SC-06，存在 **3 项阻塞级「须改」**：
  1. **D1 在 `scoped` 场景未真正避免非请求表目录读取**：`requestedOnly: true` 只跳过了 `compileInputTables` 循环与遍历中的非请求表，但角色编译（目标角色及同实例全部其他角色）、路由预归一化编译与 Agent 个人 `constraints` 编译仍按全量读目录，且 `window.counts.fieldCatalogReads` 无法观测到这部分读取。
  2. **身份对齐与空匹配缺陷**：`onlyIdentities` 直接哈希原始 `request.tables`，未走 `resolveRuntimeTableKey`，在 `physicalTable` 别名或 schema 改写时会漏匹配；漏匹配后服务端因 `[].every(...) === true` 返回 `HTTP 200 { ok: true, tables: [] }`，前端静默误显「受限状态未知」；另服务端返回小写 `requested` 与面板严格大小写 `===` 匹配存在断链。
  3. **自动化负例测试缺口**：缺失带 `operation` 的 `requestedOnly` 路由/proof 负例、空匹配、schema/别名改写、`scoped` 目录读取 spy、以及 `RoleDetail` 切到 `rowPolicy` Tab 的 D5 断言等单测。

> **状态边界声明**
> - 本评审仅为静态代码与合同打假，**不构成客户 504 已复现，也不构成 UAT PASS**。
> - 当前运行中的 demo 镜像 `12afa6a8` 不包含 `f5954194`；`UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE` 维持 `NOT RUN`，`SC-04`（Hive ≥186 张显式表）未实跑前整套不得收口。
> - 本评审**不要求**压低保存确认的全量目录成本（D3/D5 合同保留项），**不把** `UAT-PDS-08` 视作本条已验收，**不涉及**导航 IA、Helm 或客户出包范围。

---

## 逐项评审总表（对应重点打假点 1–9）

| # | 评审项 | 对应合同 | 结论 | 摘要 |
|---|---|---|---|---|
| 1 | `requestedOnly` 是否真正避免对非请求表的字段目录读取（全 `all` vs 大量 `scoped`） | D1 | **须改** | 全 `all` 且无他角色 `scoped`/个人约束时成立；存在 `scoped` 表或 Agent 个人 `constraints` 时仍全量读目录 |
| 2 | 请求表与 impact 表 schema/别名不一致及空匹配行为 | D1 / 展示正确性 | **须改** | `onlyIdentities` 未经 `resolveRuntimeTableKey`；空匹配返回 `ok: true, tables: []`；页面误显「受限状态未知」；大小写 `===` 断链 |
| 3 | 面板带 `operation` 不签发 `previewProof` 且 `RoleDetail` 仅消费页级确认 | D2 / D3 | **通过** | 服务端短路不签发 confirmation/proof，React Query key 隔离，页级独占消费（附 1 项清理级仅记录） |
| 4 | >50 空可见集 0 请求、≤50 不误伤、前缀命中多表仅等于可见集 | D4 / D6 / SC-01 / SC-02 | **通过** | 三类范围均符合（附 ≤50 表搜索范围与 `needsCatalogOnlyList` 仅记录） |
| 5 | 未改草稿打开行级策略页不启动完整确认；改草稿且带行策略才启动 | D5 | **通过** | `RoleDetail` 已移除 `\|\| activeSection === "rowPolicy"`，仅 `dirty` 且存在行策略表时启动 |
| 6 | 保存/删除门禁、零行策略只改说明、`affectedTables` 来自完整 impact | D2 / D3 / SC-03 | **通过** | 完整确认门禁与 `session.impact.tables` 未松动；零行策略可免确认保存（附 1 项既有行为仅记录） |
| 7 | 目录绑定角色不发模板批量并显示既有不支持提示 | SC-05 | **通过** | `catalogBound` 禁用全部 batch/preview/templates 查询并渲染既有提示 |
| 8 | 是否改变问数 MCP 的工具、授权或拒绝语义 | SC-06 | **通过** | 改动零触碰 MCP 运行时链路；实际问数成交仍待 UAT RPDS-06 实测 |
| 9 | 单测是否覆盖全部关键负例 | 合同证据 | **须改** | 已有单测以正例为主，缺失多项关键负例测试（详见下文点名清单） |

---

## 详细打假证据与整改要求

### 1. `requestedOnly` 是否避免非请求表的字段目录读取 — **须改**

#### 行为与代码证据

1. **全 `row_access=all` 场景（且同实例无其他 `scoped` 角色、受影响 Agent 无个人 `constraints`）——有效**：
   - 路由预归一化 [row-policy-routes.ts](../../webui/server/admin/row-policy-routes.ts#L219) → [roles.ts](../../webui/server/admin/roles.ts#L1464) → [acl.ts](../../webui/server/proxy/acl.ts#L2410-L2439)：`rowAccess === "all"` 不进入 `compileScopedRowGrant`，0 次目录读取。
   - 预览会话 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1650-L1660) 设 `skipCompileInputs: true`，在 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L919-L939) 跳过 `impact.tables` 的目录扫描循环。
   - 遍历 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1345-L1350) 在 `window.fieldCatalogFor`（[L1379](../../webui/server/proxy/row-policy-preview.ts#L1379)）前通过 `onlyIdentities` 跳过非请求表。
2. **「大量 `scoped` 表」以及「同实例存在其他 `scoped` 角色 / 受影响 Agent 带个人 `constraints`」——未避免，违反 D1**：
   - **候选全角色编译**：`buildRowPolicyPreviewSession`（[row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L905-L911)）在 `skipCompileInputs: true` 下仍无条件调用 `compileCandidateRoles`（[L1053-L1092](../../webui/server/proxy/row-policy-preview.ts#L1053-L1092)），遍历 `candidate.roles` 里的**全部角色**。只要目标角色或同实例任一其他角色含 `row_access: "scoped"` 选择器，`compileRole`（[acl.ts](../../webui/server/proxy/acl.ts#L2412-L2422)）就会调用 `compileScopedRowGrant`（[row-policy.ts](../../webui/server/proxy/row-policy.ts#L426-L443)），对该选择器匹配的全部 `matches` 表调用 `loadSourceFieldCatalogWithProvenance`；虽通过 `catalogPhase` 复用了同 schema manifest 解析，但仍逐表执行 `resolveServerCatalogCapability`（[row-policy-catalog.ts](../../webui/server/proxy/row-policy-catalog.ts#L1012)）和 `loadOverlayWithProvenance`（[L840](../../webui/server/proxy/row-policy-catalog.ts#L840)）。
   - **路由预归一化编译**：前端面板始终携带 `previewRole`，路由 [row-policy-routes.ts](../../webui/server/admin/row-policy-routes.ts#L219) 的 `normalizeRoleForSave` 在进入 `previewRowPolicyDraft` 之前就会对目标角色执行全量 `compileRole`（虽与后续会话共享 `roleCompileMemo`，但仍对目标角色所有 `scoped` 表读目录）。
   - **Agent 个人 `constraints` 编译**：`traverseSessionTables`（[row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1479-L1482)）对命中请求表的可达 Agent 调用 `resolvePreviewAgentFinalRows`（[acl.ts](../../webui/server/proxy/acl.ts#L3717-L3721)）→ `compileAgentConstraints`（[agent-constraints.ts](../../webui/server/proxy/agent-constraints.ts#L281-L315)），对其 `constraints` 绑定的**全部表**调用 `loadSourceFieldCatalog`（[L298](../../webui/server/proxy/agent-constraints.ts#L298)），不受 `request.tables` 约束。
   - **配套模板批量接口的同源放大**：`POST /api/admin/row-policy/templates/batch`（[routes/row-policy.ts](../../webui/server/admin/routes/row-policy.ts#L782)、[L1065-L1073](../../webui/server/admin/routes/row-policy.ts#L1065-L1073)）调用 `readRowPolicyViewSummary` → `readRowPolicyViewBase`（[row-policy-views.ts](../../webui/server/admin/row-policy-views.ts#L191-L208)），每次请求仍遍历实例内全部角色调用 `compileRoleForAdmin`（且未传 `catalogPhase`/`roleCompileMemo`，[acl.ts](../../webui/server/proxy/acl.ts#L3925-L3940)）。一旦同实例存在宽 `scoped` 角色，哪怕批量请求体只有 1 张表，服务端仍会编译那些 `scoped` 角色的全量表目录。
   - **观测盲区**：`compileScopedRowGrant` 和 `compileAgentConstraints` 直接调用 `loadSourceFieldCatalog*` 而非 `window.fieldCatalogFor`，因此 [row-policy-preview.test.ts](../../webui/server/__tests__/row-policy-preview.test.ts#L567) 中 `window.counts.fieldCatalogReads` 统计不到这些目录读取。

#### 修改要求

- 在 `requestedOnly: true`（且 `!confirmationOnly`）路径下，明确收窄并证明字段目录读取边界：
  - 若要严格满足 D1（「服务端只对请求中的表读字段目录并遍历」），须在 `requestedOnly` 模式下避免对非请求表触发 `compileScopedRowGrant` / `compileAgentConstraints`（或只在与请求表相关的角色/选择器/约束子集上编译与读目录）；同时核查 `templates/batch` 在单表读取时是否需要重编实例内全部角色。
  - 若业务合同决定将「宽 `scoped` 角色或他角色 `scoped` 的编译成本」明确划出 REQ-0189，须先修改 Spec D1 口径并经委托人确权，不得在代码实现仍会全量读目录的情况下保留当前 D1 承诺。

---

### 2. schema 改写 / 别名不一致漏匹配与空匹配后果 — **须改**

#### 行为与代码证据

1. **`onlyIdentities` 未走运行时身份解析**：
   - `computeCompleteImpact`（[row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L470-L488)、[L558-L572](../../webui/server/proxy/row-policy-preview.ts#L558-L572)）用 `resolveRuntimeTableKey(sourceMapIndex, identity)` 把影响表归一化为 `{ connectionId: entry.connectionId, schema: entry.schema, sourceName: entry.sourceName }`。
   - `previewRowPolicyDraft`（[row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1690-L1696)）直接用原始 `request.tables` 生成 `onlyIdentities`：
     - 当 `request.tables` 传入 `physicalTable` 别名（如 `fin.fin_ledger`）而 `impact.tables` 已解析为 `sourceName`（如 `fin_ledger`）时，`onlyIdentities.has(...)`（[L1347](../../webui/server/proxy/row-policy-preview.ts#L1347)）返回 `false`，表被静默跳过。
     - 当请求 `schema` 与 `impact.tables` 的运行时 `schema` 不一致时，同样会被漏掉。
2. **漏匹配变成 `ok: true` + `tables: []`**：
   - [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1698)：`ok = tables.every(...)`，对空数组 `[]` 求值为 `true`，返回 `HTTP 200 { ok: true, data: { ok: true, tables: [] } }`。
3. **前端页面误显示「受限状态未知」**：
   - 面板 [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L218-L224) 的 `previewEntryFor(table)` 返回 `undefined`；因请求 200，`previewQueryFailed` 为 `false`，`previewUnavailableReason`（[L98-L113](../../webui/src/components/RoleRowPolicyPanel.tsx#L98-L113)）返回 `null`。
   - [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L385-L398)：模板批量结束后，卡片不会一直卡在「读取模板中…」，但会落入末分支**静默误显示「受限状态未知」**，无任何报错原因（[L454](../../webui/src/components/RoleRowPolicyPanel.tsx#L454)）也不渲染预览详情（[L459](../../webui/src/components/RoleRowPolicyPanel.tsx#L459)）。
4. **大小写匹配断链**：
   - 服务端 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1436-L1443) 返回的 `requested` 实际是小写 `runtimeTableKey`；前端 [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L218-L224) 用严格区分大小写的 `===` 比对 `table.connection / table.schema / table.name`。若连接、schema 或表名含大写字母，即使服务端返回了该表，前端也会匹配失败并落入「受限状态未知」。

#### 修改要求

- 构建 `onlyIdentities` 前，使用同一份 `session.context.sourceMap`（经 `resolveRuntimeTableKey`）解析 `request.tables`，同时保留原始规范化键与解析后的运行时键，确保 `physicalTable` 别名与源映射改写 schema 不会漏匹配。
- 处理 `requestedOnly: true` 的空匹配/未命中请求表：不得把 `tables.length === 0`（或存在请求表未在 `impact.tables` 中命中）静默标为 `ok: true`；应按未授权/未命中语义输出明确的单表错误项（如 `row_policy_no_applicable_grant`）或使 `ok: false`，避免前端误显无原因的「受限状态未知」。
- 修复 `RoleRowPolicyPanel.tsx` 的 `previewEntryFor` 大小写比较（对 `connection / schema / name` 做 trim + lowercase 匹配，或由服务端按请求原样回显 `requested`）。

---

### 3. 面板带 `operation` 不签发 `previewProof` 且保存不误用 — **通过**

- 面板 [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L204-L215) 携带 `operation: previewOperation`、`copySourceRoleId`、`requestedOnly: true`。
- 路由 [row-policy-routes.ts](../../webui/server/admin/row-policy-routes.ts#L236-L273)、[L287-L294](../../webui/server/admin/row-policy-routes.ts#L287-L294) 构造 `proof` 传入 `previewRowPolicyDraft`，但 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L1650)、[L1703-L1706](../../webui/server/proxy/row-policy-preview.ts#L1703-L1706) 在 `requestedOnly === true` 时令 `confirmation = undefined`，直接短路 `if (confirmation && request.proof)`，不会调用 `makeRowPolicyPreviewConfirmation`、`resolveAuthorityProofForPreviewMint` 或 `sharedPreviewProofLifecycle.mint`。
- 缓存与消费隔离：
  - [rowPolicyPreview.ts](../../webui/src/lib/rowPolicyPreview.ts#L148-L151) 的 `queryKey` 显式区分 `confirmationOnly === true` 与 `requestedOnly === true`。
  - [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L870-L880) `rowPolicyConfirmation` 仅读取页级 `confirmationOnly: true` 查询；[L1665](../../webui/src/pages/admin/RoleDetail.tsx#L1665) 未向 `RoleRowPolicyPanel` 传 `onConfirmation`。
- **仅记录（建议顺手清理）**：
  - [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L42-L50)、[L226-L229](../../webui/src/components/RoleRowPolicyPanel.tsx#L226-L229) 及 [rowPolicyPreview.ts](../../webui/src/lib/rowPolicyPreview.ts#L12-L15)、[L167-L168](../../webui/src/lib/rowPolicyPreview.ts#L167-L168) 仍残留旧注释（「共享同一 query key / 同一 proof」）与无调用方的 `onConfirmation` prop；面板展示请求也可不再传 `operation` / `copySourceRoleId`。

---

### 4. D4 / D6（>50 空可见集、≤50 不误伤、前缀命中多表） — **通过**

- **>50 表、零行策略、无搜索**：[RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L174-L190) 得 `visibleTables = []` → `batchableTables = []`（[L231-L242](../../webui/src/components/RoleRowPolicyPanel.tsx#L231-L242)）0 次模板批量；`previewTables = []`（[L192-L202](../../webui/src/components/RoleRowPolicyPanel.tsx#L192-L202)）经 [rowPolicyPreview.ts](../../webui/src/lib/rowPolicyPreview.ts#L189) 禁用，0 次展示预览；渲染空态提示（[L510-L513](../../webui/src/components/RoleRowPolicyPanel.tsx#L510-L513)）。
- **≤50 表未误伤**：[RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L175) 短路返回全量 `tables`，打开页仍一次拉取全部可见表的模板批量。
- **>50 表搜索前缀命中多表**：`visibleTables`、`batchableTables`、`previewTables` 均仅覆盖命中可见集，不回退到整份授权。
- **仅记录**：
  - `≤50` 表角色上若在搜索框输入表名，因 [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L175) 直接返回全量 `tables`，`previewTables` 会包含全部 `≤50` 张表；仅当点击单表（设 `activeKey`、未填搜索框）时请求体才是 1 张表（执行 UAT `RPDS-03` 步骤 1 需注意操作路径）。
  - [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L248-L253) `needsCatalogOnlyList` 仍扫全量 `tables`（仅在存在缺失连接/schema/表名的异常表时触发 `GET /api/admin/row-policy/templates`，非 `/batch`）。

---

### 5. D5（页级完整确认启动时机） — **通过**

- [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L859-L878) 将页级 `useRowPolicyPreview` 固定为 `confirmationOnly: true` 且 `enabled: dirty`（移除 `|| activeSection === "rowPolicy"`），配合 [rowPolicyPreview.ts](../../webui/src/lib/rowPolicyPreview.ts#L189) 的 `Boolean(roleId) && previewTables.length > 0`：
  - 未改草稿打开行级策略页：`dirty === false` → 不启动完整确认。
  - 草稿已改且带行级策略：`dirty === true` 且 `rowPolicyPreviewTables.length > 0` → 启动完整确认（符合 D3/D5 保留合同）。
  - 草稿已改但零行级策略：`rowPolicyPreviewTables.length === 0` → 不启动。
- **仅记录**：`mode === "copy"` 时 `dirty` 初始为 `true`，但 [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L358) 将 `draft.roleId` 初始化为空 `""`，输入新 `roleId` 前不会触发；编辑旧角色若触发自动前缀迁移（`migratedPrefix`）或剔除禁用工具（`rejectedTools.length > 0`）且已有行策略，则按已变更草稿启动完整确认。

---

### 6. 保存与删除确认合同 — **通过**

- 前端保存门禁 [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L1263-L1278)：带行策略且无确认时本地拒绝；零行策略只改说明文字时不要求确认（[L981](../../webui/src/pages/admin/RoleDetail.tsx#L981)、[L1277](../../webui/src/pages/admin/RoleDetail.tsx#L1277)）。
- 前端删除门禁 [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L1217-L1257)：带行策略角色删除单独发 `POST /api/admin/roles/preview-row-policy`（`removeRole: true, operation: "role.delete", confirmationOnly: true`），无确认拒绝删除。
- 服务端保存/删除门禁 [roles.ts](../../webui/server/admin/roles.ts#L3468-L3490)、[L3684-L3733](../../webui/server/admin/roles.ts#L3684-L3733)、[L4497-L4503](../../webui/server/admin/roles.ts#L4497-L4503)、[L4757-L4807](../../webui/server/admin/roles.ts#L4757-L4807)、[L5140-L5200](../../webui/server/admin/roles.ts#L5140-L5200) 均未放松；确认对象 [row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts#L968-L981) 的 `affectedTables` 恒来自 `session.impact.tables`，且 `confirmationOnly: true` 在 [L1650](../../webui/server/proxy/row-policy-preview.ts#L1650) 压过 `requestedOnly`。
- **仅记录（既有行为，非 `f5954194` 引入）**：若角色原本带行策略、用户在编辑页清空全部行策略，前端 `draftCarriesRowPolicy` 变为 `false` 且 `rowPolicyPreviewTables` 为空而不发确认，而服务端 [roles.ts](../../webui/server/admin/roles.ts#L4497-L4498) 因 `roleCarriesRowPolicy(existing)` 为真仍要求确认。

---

### 7. 目录绑定角色 — **通过**

- [RoleDetail.tsx](../../webui/src/pages/admin/RoleDetail.tsx#L840)、[L1665](../../webui/src/pages/admin/RoleDetail.tsx#L1665) 传 `tables = []` 与 `catalogBound = true`。
- [RoleRowPolicyPanel.tsx](../../webui/src/components/RoleRowPolicyPanel.tsx#L208)、[L240](../../webui/src/components/RoleRowPolicyPanel.tsx#L240)、[L252](../../webui/src/components/RoleRowPolicyPanel.tsx#L252) 均以 `!catalogBound` 禁用请求，[L361-L368](../../webui/src/components/RoleRowPolicyPanel.tsx#L361-L368) 渲染既有「启用目录绑定不支持行级策略」。

---

### 8. 问数 MCP 工具、授权与拒绝语义 — **通过**

- `f5954194` 仅修改 5 个管理端运行文件；[row-policy-preview.ts](../../webui/server/proxy/row-policy-preview.ts) 全仓仅被 `webui/server/admin/*` 导入，未进入 MCP 代理运行路径；`acl.ts` / `row-policy.ts` / `agent-constraints.ts` / `identity.ts` 零改动。
- 实际 MCP 问数成交仍须在包含修复的镜像上执行 UAT `RPDS-06`（SC-06）取证。

---

### 9. 缺失单测清单（须补齐，均属自动化单测缺口，非已失败 UAT） — **须改**

1. **空匹配负例**：
   - 服务端（[row-policy-preview.test.ts](../../webui/server/__tests__/row-policy-preview.test.ts)）：`requestedOnly: true` 请求不在 `impact.tables` 中的表时，验证不静默返回 `ok: true, tables: []`。
   - 前端（[row-policy-dnf-preview.test.tsx](../../webui/src/__tests__/row-policy-dnf-preview.test.tsx)）：预览返回空 `tables` 或缺少目标表时，验证卡片展示与错误提示符合预期。
2. **Schema 改写 / 物理表别名 / 大小写差异负例**：
   - 服务端：`requestedOnly: true` 传入 `physicalTable` 别名或经 sourceMap 改写/大小写不同的 schema 时，不漏表且返回准确结果。
   - 前端：服务端返回小写 `requested` 而前端 `TableGrant` 含大写 schema/表名时，`previewEntryFor` 仍正确命中。
3. **展示请求带 `operation` 不签发 `previewProof` 负例**：
   - 服务端函数层与路由层（[row-policy-preview.test.ts](../../webui/server/__tests__/row-policy-preview.test.ts) / [row-policy-preview-proof-routes.test.ts](../../webui/server/__tests__/row-policy-preview-proof-routes.test.ts)）：`POST /api/admin/roles/preview-row-policy` 同带 `requestedOnly: true` + `operation: "role.patch"`（以及 `role.copy`）时，断言响应无 `confirmation` 且未向 `sharedPreviewProofLifecycle` 签发 `previewProof`。
4. **`scoped` 角色 / 多角色 / Agent 个人 `constraints` 目录读取 spy 测试**：
   - 通过 spy `loadSourceFieldCatalogWithProvenance` 与 `loadSourceFieldCatalog`（不仅看 `window.counts.fieldCatalogReads`），锁定 `requestedOnly: true` 下实际目录读取集合与预期一致。
5. **D5 切到 `rowPolicy` Tab 的前端单测**：
   - [role-detail-preview-proof.test.tsx](../../webui/src/__tests__/role-detail-preview-proof.test.tsx#L225-L249) 补充切到 `rowPolicy` Tab 且草稿未改时，断言不发 `confirmationOnly: true` 页级确认请求。
6. **其余合同边界单测**：
   - `RoleRowPolicyPanel` `≤50` 表打开页仍一次全量拉取模板批量（D6）；
   - `RoleRowPolicyPanel` `>50` 表搜索前缀命中多张表（如 3/60）时，批量与预览请求体严格等于这 3 张（D4）；
   - `RoleRowPolicyPanel` `catalogBound={true}` 时 0 批量 0 预览并展示「启用目录绑定不支持行级策略」（SC-05）；
   - `RoleDetail` 零行策略角色只改说明文字时保存成功且不发预览、不带 `rowPolicyConfirmation`（SC-03 零行策略臂）。
