# 角色按连接混用表范围与 connections 对象模型

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色按连接混用表范围与 connections 对象模型 |
| 文档类型 | Spec |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 对 `/admin/roles/this-test?tab=tables` 走查；委托人确认范围 **B**（按连接混用）与长期形状 **方案 3**（connections 对象数组）；明示「Spec 走 3，放在需求池，本分支暂不开发」；对照 Spec 131／150／[`lucy-20261104-role-catalog-bound-connection-card-ux-spec.md`](lucy-20261104-role-catalog-bound-connection-card-ux-spec.md) |
| 适用范围 | 功能合同草稿。**本分支暂不开发**。入池与开立 Spec ≠ 终稿确权 ≠ 开发授权。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-role-per-connection-scope-mix-spec.md |
| 稳定 ID | REQ-0152 |
| 台账号 | 无 |
| 阶段 | S1 |
| 状态 | S1｜v0.1 草稿。委托人确认方案 3 并入常青需求池；**本分支暂不开发**。未终稿确权；未获开发授权。UAT NOT RUN。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | **禁止**在本分支／未获开发授权前改运行代码（ACL、`access.yaml` 形状写入、`RoleTableGrants`、草稿序列化、种子模板）。重启开发须重新终稿确权并另发开发授权 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-01 初稿。冻结长期形状为 connections 对象数组；开放连接级混用；废止整角色语义 A 互斥为产品终态；登记读兼容与 UI／行级／`lucy_admin` 边界。本分支暂不开发。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：Role「可访问的表」支持**按连接**选择「指定表」或「跟随该连接启用表」并允许混用；持久化以 connections 对象数组为权威形状；编译、保存校验、UI、行级与 `lucy_admin` 特例与之对齐；旧 YAML 可读。
- 本条出口：SC-01–SC-12 在测试台有跑次且判定通过（开发授权之后）。
- 不在本条出口：Schema 级跟随；启用表范围页改版；AbsoluteDeny／tools 合同；客户手册长文；本分支实现；可上线。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不直接编辑 Role 表范围 | 授权结果可更贴合「部分库跟白名单、部分库钉表」；问数路径不变 | ＝／弱 ↑ | SC-07、SC-11 | 编译失败 fail-closed，不得静默扩权 |
| P2 治理方 | 卡上跟随像单连接、实为整角色清空；无法混用 | 按连接真实混用；确认清空限于本连接 | ↑ | SC-01–SC-06、SC-08–SC-10 | 混用保存校验失败时保留草稿并明示冲突连接 |
| P3 运维方 | `lucy_admin` 全跟随可读 | 特例保留；对象形 `*` 可迁移 | ＝ | SC-09 | 旧 `["*"]`+`catalog_bound` 读兼容，禁止普通 Role 写 `*` |
| P4 管理层 | 无直接操作 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 跟随连接不再允许对该连接写 `tableSelectors`／行级 scoped | 将该连接切回 `mode: names` 后再选表／配行级 |
| 保存写出对象形 connections | 旧串形／旧 `source_scope` 仍可加载编辑；升级卷不因只读而不可用 |
| 开跟随清空**本连接**明确表与行级 | 取消确认则不变；其它连接的指定表与行级保留 |

## 与既有 Spec 的关系

| 文档 | 关系 |
|---|---|
| Spec 131（`webui/docs/131-lucy-admin-catalog-bound-role-spec.md`） | **本条开发授权后修订**：废止「`catalog_bound` 与非空 `tableSelectors` 整角色互斥」为唯一合法态；保留 `enabled_tables` 交、`policy_scope_expanded`、`lucy_admin` 全连接特例与 AbsoluteDeny。本条为混用与对象形 connections 的产品合同 SOT |
| Spec 150 | **修订呈现／草稿模型指针**：编辑面按连接 mode 渲染；不再假设整角色单一 `scope.mode` |
| [`lucy-20261104-role-catalog-bound-connection-card-ux-spec.md`](lucy-20261104-role-catalog-bound-connection-card-ux-spec.md) | **废止 D2 语义 A 为终态**；保留「连接卡承载跟随开关」的呈现方向，但开关语义改为真正的连接级 mode（D1／D3／D6／D7 意图保留并改写） |
| 「启用表范围」相关 Spec | 不改；跟随连接只消费 `enabled_tables`，不在本页编辑白名单 |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None. 不新增产品概念。沿用：启用目录绑定／Catalog Bound Scope、指定表名、启用表范围、行级策略、Lucy Admin Role。

控件文案（不登记为新术语）：「跟随此连接的启用表」＝将该连接 `mode` 设为 `catalog_bound`。

Forbidden:

- 把本页写成「启用表范围」配置入口。
- 暗示 Schema 级跟随，或打开一连接跟随即整角色清空其它连接指定表。
- 用户可见主文使用 `tables: ["*"]`、静默 prefix 扩权黑话。

`connection id`、`Schema`、表名、`catalog_bound`、`lucy_admin`、`Role` 保留 `notranslate`／`translate="no"`。

## 冻结决策

| ID | 决策 |
|---|---|
| D1 | **开放语义 B**：同一 Role 内连接可混用 `names` 与 `catalog_bound` |
| D2 | **长期权威形状**＝`allow.connections` 对象数组：`{ id, mode }`，`mode ∈ { names, catalog_bound }` |
| D3 | **不按 Schema 绑定**；跟随边界仍是 connection ∩ `enabled_tables` |
| D4 | **读兼容、写收敛**：加载接受旧形状；新保存（实现后）只写对象形；`source_scope: catalog_bound` 降为派生／兼容输入，不再作为混用表达手段 |
| D5 | **确认清空范围＝单连接**：打开某连接跟随时，仅清除该 `connection` 下明确表与行级；其它连接不动 |
| D6 | **`lucy_admin`**：仍为全已配置连接跟随；普通 Role 禁止 `id: "*"` |
| D7 | **行级**：仅 `mode: names` 连接上的表可配 scoped；跟随连接禁止行级 scoped |
| D8 | **本分支暂不开发**：本合同可评审／可修订，但不得落地运行代码直至另发开发授权 |

## 1. 问题

1. 现网整角色 `names`／`catalog_bound` 互斥，无法表达真实授权。
2. 连接卡跟随开关与整角色切换耦合，确认清空面过大。
3. 增量字段方案（`catalog_bound_connections` 并行列表）短期便宜、长期双轨，拒绝作为终态。

## 2. 目标与非目标

### 2.1 目标

1. 编译：`SourcesGranted(role) = ∪_c SourcesGranted(c)`，其中跟随连接走 enabled_tables，指定表连接走该连接的 `tableSelectors`。
2. 持久化权威形状为对象形 connections；旧 YAML 可读。
3. UI 按连接切换 mode；页级说明允许混用。
4. 扩权审计：仅跟随连接在 `enabled_tables` 增长时参与 `policy_scope_expanded`。
5. 测试台可验收混用、兼容加载、单连接确认清空、`lucy_admin` 边界。

### 2.2 非目标

- Schema 级／表前缀跟随。
- 本分支实现或客户包强制改写存量 Role。
- 改变「启用表范围」页的白名单编辑合同。
- 导航增删改。

## 3. 权威 YAML 形状

### 3.1 对象形 connections（写路径目标）

```yaml
roles:
  analyst:
    permission_model_version: 2
    allow:
      connections:
        - id: demo-mysql
          mode: catalog_bound
        - id: lucy-ops
          mode: names
      tableSelectors:
        - connection: lucy-ops
          schema: main
          name: ops_calls
      tools: [lucy_catalog, lucy_read_source, lucy_query]
```

规则：

1. `connections[].id` 非空；普通 Role 禁止 `"*"`。
2. `connections[].mode` 仅 `names`｜`catalog_bound`。
3. `tableSelectors` 中出现的 `connection` **必须**在 connections 中且 `mode: names`。
4. `mode: catalog_bound` 的连接 **不得**出现在任何 `tableSelectors` 行。
5. 至少保留一条用户可理解的表范围：存在 ≥1 个跟随连接，或 ≥1 条合法 `tableSelectors`（产品校验文案在 Plan 冻结；fail-closed）。
6. 实现后**新写入不得**再写角色级 `source_scope: catalog_bound` 作为混用表达；全跟随 Role 亦以对象形列出连接（或 `lucy_admin` 的 `*` 形，见 §3.3）。

### 3.2 读兼容（加载／编译输入）

| 旧输入 | 规范化 |
|---|---|
| 无 `source_scope` + 非空 `tableSelectors` + 字符串 `connections[]` | 每个声明连接 → `{ id, mode: names }`（或由 selectors 推导连接并集，与现网 connections 校验对齐） |
| `source_scope: catalog_bound` + 空／缺省 selectors + 字符串 `connections[]` | 每个声明连接 → `{ id, mode: catalog_bound }` |
| `lucy_admin` + `connections: ["*"]` + `catalog_bound` | 规范为 `{ id: "*", mode: catalog_bound }`（仅该 Role） |
| 已是对象形 | 校验 §3.1 后使用 |

非法混搭（例如旧 `source_scope: catalog_bound` 且非空 `tableSelectors`）在实现落地后：**编译／保存失败**并给出可定位错误（不得半解释半放行导致静默扩权或缩权不清）。

### 3.3 `lucy_admin`

- 正式规范：`connections: [{ id: "*", mode: catalog_bound }]`，解析为全部已配置连接跟随 `enabled_tables`。
- 读兼容旧 `["*"]` + `source_scope: catalog_bound`。
- UI：不可逐连接拆成指定表；展示「跟随全部已配置连接（含日后新增）」。
- 普通 Role 写入 `id: "*"` → 拒绝。

## 4. 编译代数

对每个规范化连接 `c`：

```text
SourcesGranted(c) =
  if c.mode == catalog_bound:
    sourceMap(c.id) ∩ enabled_tables(c.id)
  else:
    tableSelectors where connection == c.id
    （并继续走现网 names 路径的 enabled_tables 相交／失效规则，与 Spec 182 一致）

SourcesGranted(role) = ∪ SourcesGranted(c)
```

- `policyVersion` 仍纳入 `enabledTablesDigest`（至少覆盖角色内所有 `catalog_bound` 连接的 enabled_tables；实现不得因混用而漏掉跟随连接的 digest）。
- `policy_scope_expanded`：仅当某可扩权跟随连接的 canonical source key 集合相对上次 commit **新增**时触发；纯 `names` 连接不因启用表增长自动扩权。

## 核心流程（伪代码）

```text
normalizeRoleAllow(raw):
  grants = []
  if raw.connections is object-array:
    grants = validateObjectConnections(raw.connections)
  else if raw.source_scope == "catalog_bound":
    if raw.tableSelectors non-empty: fail closed
    grants = [{ id, mode: catalog_bound } for id in raw.connections]
  else:
    grants = [{ id, mode: names } for id in declaredConnectionUnion(raw)]
  for sel in raw.tableSelectors:
    g = grants.find(sel.connection)
    if g is missing or g.mode != names: fail closed
  return grants

compileSources(role, sourceMap, enabledTables):
  grants = normalizeRoleAllow(role.allow)
  out = {}
  for g in grants:
    if g.mode == catalog_bound:
      out ∪= sourceMap[g.id] ∩ enabledTables[g.id]
    else:
      out ∪= resolveSelectors(role.allow.tableSelectors, g.id) ∩ enabledTables[g.id]
  return out

onToggleFollow(connectionId, wantOn, draft):
  if wantOn:
    confirm clear tables+rowPolicies where connection == connectionId only
    set grant(connectionId).mode = catalog_bound
    remove selectors/rowPolicies for connectionId
  else:
    set grant(connectionId).mode = names
    # other connections unchanged
```

## 5. UI（可访问的表）

适用：`/admin/roles/new`、`/admin/roles/:roleId`（及复制流）；模板只读。

1. 页级一句说明：可按连接混用「指定表」与「跟随启用表」；白名单在「启用表范围」。
2. 每张**已纳入**连接卡：
   - 开关「跟随此连接的启用表」↔ `mode`；
   - `mode: names`：渲染 Schema／表树（现网勾选、全选／清除、失效授权保留）；
   - `mode: catalog_bound`：不渲染表树；只读提示「将覆盖该连接当前启用表（约 N 张）」。
3. 打开跟随：确认主句标明**仅本连接**；确认后清除该连接明确表与行级，其它连接不变。
4. 关闭跟随：该连接回到空或可编辑的指定表树（不强制清空其它连接）；若需「改回指定表后从空开始」仅限本连接。
5. 取消纳入某连接：移除该连接及其 selectors／行级（确认策略在 Plan 写清，须防误删）。
6. 权限变更摘要须能区分：跟随连接列表 vs 指定表计数（禁止把混用摘要写成单一「目录绑定」而隐瞒仍存在的指定表）。

导航不改。

## 交互合同

- 路由：/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：在「可访问的表」按连接选择指定表或跟随该连接启用表，并允许同一 Role 内混用
- 状态：首访：打开 tables 后按连接展示 mode 与表树或跟随提示；空：无纳入连接且无指定表时提示须至少跟随一连接或指定一表；加载：names 连接候选表加载中写明加载，跟随卡不装表树；错误：保存或编译冲突在面板内定位到 connection id 且草稿保留；0 条：某 names 连接无匹配表时沿用既有空态；成功：可保存混用并在摘要区分跟随连接与指定表；部分：取消跟随确认时该连接不变、其它连接保持
- 主动作：页头保持既有最多一个 primary；本条不做第二个 primary，跟随开关不是页头 primary
- 决定信息：页说明写明可混用；开跟随确认写明仅清空本连接；跟随卡只读提示覆盖启用表；摘要不得把混用说成单一目录绑定
- 术语：可访问的表、启用目录绑定、启用表范围、行级策略已登记；控件句见 Terminology Compliance
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜可访问的表｜打开 tables 后可见连接卡与跟随开关或表树
- E2｜/admin/roles/:roleId｜主动作｜页头｜既有最多一个 primary；本条不做第二个 primary
- E3｜/admin/roles/:roleId｜空｜可访问的表｜无纳入连接且无指定表时提示须至少跟随一连接或指定一表
- E4｜/admin/roles/:roleId｜加载｜可访问的表｜names 连接候选加载中写明加载；跟随卡不转圈装表树
- E5｜/admin/roles/:roleId｜错误｜可访问的表｜保存或编译冲突写明 connection id；草稿保留
- E6｜/admin/roles/:roleId｜0 条｜可访问的表｜某 names 连接无匹配表时沿用既有空态
- E7｜/admin/roles/:roleId｜成功｜可访问的表｜混用可保存；摘要区分跟随连接与指定表
- E8｜/admin/roles/:roleId｜部分｜可访问的表｜取消跟随确认时该连接不变
- E9｜/admin/roles/:roleId｜决定信息｜可访问的表｜页说明可混用；确认仅清本连接；跟随只读提示启用表

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 6. 行级策略

- 行级编辑面：仅列出 `mode: names` 连接下已授权表。
- 跟随连接上的表：不可配 scoped；若旧数据在跟随连接上残留行级，加载时 fail-closed 或强制清除（Plan 二选一冻结，默认 **保存前拒绝**）。
- `RoleRowPolicyPanel` 文案改为指向「关闭该连接的跟随并指定表」，不再写「整角色关闭目录绑定」。

## 7. 验收标准

开发授权与实现之后适用。环境：本机 Docker demo（混用主路径 lean 可测；扩权／规模用例按 Plan 标明档位）。真实前台 Chrome 对 UI 用例强制；编译用例可 API／单测＋至少一条浏览器保存 round-trip。

- SC-01：同一 Role 可保存「连接 A 跟随 + 连接 B 指定表」；重载后两态均在。
- SC-02：对象形 YAML 为保存权威形状（无角色级 `source_scope` 表达混用）。
- SC-03：旧全跟随 Role（字符串 connections + `source_scope: catalog_bound`）可加载；保存后收敛为对象形且能力集合不静默扩大。
- SC-04：旧纯指定表 Role 可加载／保存；能力集合不静默缩小或扩大。
- SC-05：对跟随连接写入 `tableSelectors` → 保存／编译拒绝，错误可定位到 connection id。
- SC-06：打开连接 A 跟随的确认后，仅 A 的明确表与行级被清；B 的指定表保留。
- SC-07：跟随连接 `enabled_tables` 新增表并重编译后，该 Role 获得新表能力且产生扩权审计；纯指定表连接不因此扩权。
- SC-08：行级只能配在指定表连接；跟随连接无行级编辑入口。
- SC-09：`lucy_admin` 仍全连接跟随；UI 不可拆成混用；普通 Role 拒绝 `*`。
- SC-10：UI 页说明与连接卡开关语义一致（无整角色误导）；`lint:terminology` 对本条文案出口通过。
- SC-11：已授权 MCP 问数在混用 Role 上：跟随连接表与指定表均按预期可见／不可见（至少一正一反）。
- SC-12：主路径可用性——合法治理方仍可只使用「全指定表」或「全跟随」完成授权，不被混用 UI 卡住。

## 8. 风险

- 双形状长期并存若写路径不收敛，会重现方案 1 债务 → 以 SC-02／SC-03 约束。
- 误把单连接确认做成整角色清空 → 回归现网痛点 → SC-06。
- 混用摘要说不清 → 审计／变更确认误判 → §5.6。

## 9. 本分支约束

委托人 2026-12-01：**Spec 走方案 3，放入需求池，本分支暂不开发。**

因此 v0.1 仅登记合同与测试台挂勾；**不得**改运行代码、不得把本条写入本分支 release scope 主张交付。
