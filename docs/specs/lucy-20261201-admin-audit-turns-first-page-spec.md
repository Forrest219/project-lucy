# 访问日志问询列表第一页打开

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问日志问询列表第一页打开 |
| 文档类型 | Spec |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 浏览器 10 次进页／深链／点行计时；API 对照（7d turns p50≈5.7s；详情≈180ms；点行≈40ms）；库规模（7d inferred≈4.8 万）；提效预估讨论 |
| 适用范围 | 功能合同（v1.0 终稿已确权 2026-12-01）。开发授权已获得，实现已落地。≠ UAT PASS；≠ 可上线 |
| 输出位置 | docs/specs/lucy-20261201-admin-audit-turns-first-page-spec.md |
| 稳定 ID | REQ-0153 |
| 台账号 | 无 |
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收（2026-12-05）。终稿已确权；开发授权已获得（2026-12-01）。实现已落地。规模档 UAT PASS（[aat-r13](../qa/uat/suites/admin-audit-turns-first-page/runs/2026-12-02-cursor-aat-r13.md)，AAT-01–08）。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 终稿确权与开发授权均已发生（均 2026-12-01 委托人明示）。UAT 取证未授权执行（本轮约定不做 docker 重建，规模档浏览器取证留待后续跑次） |

## 背景

访问日志问询页签默认打开 7 天窗口。`listAuditTurnEntries` 对窗口内全部 `inferred_turns`／`conversation_turns` 做事实捆绑与 enrich，再在内存里 `slice` 出一页。规模档下 7 天可有数万问询，进页被这一次列表请求拖到数秒。

深链 `?turnId=` 会挂载同一页，用户感觉「侧边栏也卡」；实测点行开抽屉已约几十毫秒，详情接口约百毫秒级。卡顿主因是整页仍等慢列表，不是抽屉动画。

`Agent` 名册摘要请求是次要并行负载，本条不把它扩成独立名册合同。

## 闭口层级

- 层级：功能合同
- 本条承诺：问询列表第一页在规模档默认 7 天窗口下，服务端只为当前页（默认 50 行）做事实 enrich；筛选与搜索仍覆盖筛选后的全集；页头总数与种类计数不靠全窗逐条 enrich；带 `turnId` 的问询详情侧栏在详情接口就绪后即可用，不要求列表已完成全窗扫描。
- 本条出口：SC-01 至 SC-08 在测试台有跑次且判定通过。
- 不在本条出口：改默认时间窗为 24h 代替真分页、调用流水页签全量分页改造、导出／export-pack 加速、审计写入异步化（REQ-0136）、五个治理名单（REQ-0145）、导航增删、用 lean／小数据冒充规模通过。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数不经过访问日志页 | 问数路径不变 | ＝ | SC-08 | — |
| P2 治理方 | 进访问日志要等数秒；深链侧栏也感觉慢；搜索若页内切会丢后面的问询 | 第一页亚秒级可用；搜索仍能命中第 51 条之后；侧栏详情可独立就绪 | ↑ | SC-01、SC-02、SC-03、SC-04、SC-05、SC-06、SC-07 | — |
| P3 运维方 | 规模档下排查问询被进页拖住 | 默认 7 天仍可开，第一页可读；导出仍可走既有重路径 | ↑ | SC-01、SC-07 | — |
| P4 管理层 | 不操作访问日志 | 无新增管理口径 | ＝ | 非目标 | — |

若搜索只过滤当前已画的 50 行，P2 会变成负向。本条把搜索留在服务端全集，因此没有负向补偿。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 默认只 enrich／绘制 50 行 | 页头仍给出筛选后的总数与种类计数；翻页、搜索、原问询详情入口保留 |
| 详情侧栏不等待全窗列表 | 深链或点行后，详情卡在详情接口返回后可用；列表可并行加载 |

## 范围

- 路由：`/admin/audit`（默认问询页签 `view=turns`／缺省）。
- 接口：`GET /api/admin/audit/turns` 列表路径；`GET /api/admin/audit/turns/:turnId`；关联修订只读接口可并行。
- 分页：默认 `limit=50`，`offset`／页码从 0／1 按现行约定；不提供用户自选页大小。
- 时间窗：默认仍可 `7d`；实现须在该默认下达标，不得把「改默认 24h」写成完成。
- 筛选：现行 URL／筛选栏参数仍进服务端；搜索／key／table／outcome／inquiryKind 等作用于筛选后的全集，再切页。
- 汇总：`total`、`kindCounts`、列表摘要与 `referenceLatency` 的展示不得要求浏览器或列表 handler 先 enrich 整窗问询。
- 侧栏：`turnId` 深链与行点击打开「问询详情」；详情内容来自 turn detail，不依赖整页列表结果。

导航不改。问询／调用页签切换不是导航 IA 变更。

## 非目标

- 不以缩短默认时间窗冒充本条完成。
- 不改造调用流水（`view=calls`）的全量读路径为本条出口。
- 不加速 CSV／ZIP／export-pack／inquiry-pack（可保持重任务容量路径）。
- 不改审计写入、投影重建策略合同（REQ-0136／既有 rebuild 开关）。
- 不改 REQ-0127 证据主链语义与封存门禁。
- 不改 REQ-0145 五个治理名单。
- 不新增一级分组、二级菜单或页内分页 Tab。

## 验收标准

- SC-01：规模档且默认 7 天窗口内 `inferred_turns` ≥ 10_000（不足记 BLOCKED）。`GET /api/admin/audit/turns` 第一页 `entries.length ≤ 50`；接口耗时 p50 ≤ **800ms**（同会话连续 ≥5 次，去掉一次冷启动可选）。浏览器进入 `/admin/audit` 至问询表可见行（`audit-turns-table` 有行或明确空态）的 wall p50 ≤ **1500ms**，与接口耗时分列。
- SC-02：服务端不得在列表路径上对「筛选后全集」逐条做与第一页同级的 access-log 事实 enrich。允许的完成形态：SQL／索引切出当前页 id 后再 enrich 本页；或等价可证明工作量与页大小同阶。仅返回 50 行但日志／探针显示仍扫描并 enrich 了 ≥10_000 问询 → 失败。
- SC-03：搜索或 key 能命中默认排序在第 51 条之后的问询，结果页能打开该问询详情侧栏。
- SC-04：页头／响应中的 `total` 与 `kindCounts` 反映筛选后全集口径，且第一页响应不被「先 enrich 全集再计数」阻塞到超过 SC-01 预算。
- SC-05：深链 `/admin/audit?turnId=<已知 id>`：问询详情侧栏 meta（`audit-turn-meta-card`）可见的 wall p50 ≤ **500ms**；允许列表仍在加载。
- SC-06：列表已就绪后点击该问询行打开侧栏：至 meta 可见 wall p50 ≤ **200ms**。
- SC-07：默认仍为 7 天预设（或 URL 无 range 时行为与现行 7d 一致）；验收跑次不得靠改成 24h 才达标。
- SC-08：一次已授权 MCP 问数成功。访问日志页既有筛选、翻页、导出入口仍可用（导出可变慢，但不得 5xx／无入口）。

## 核心流程（伪代码）

```text
打开 /admin/audit（问询）:
  解析 range（缺省 7d）与筛选
  请求 GET /api/admin/audit/turns?limit=50&offset=0&hours=…
  表格区加载态 → 至多 50 行

服务端 listAuditTurnEntries(paginate=true):
  应用 since／until／user／筛选
  用轻量查询得到 total／kindCounts（禁止全窗 enrich）
  按现行排序取出当前页 turn id（≤ limit）
  仅对本页 id loadTurnFactBundle／enrich
  返回 entries＝本页，附 total／kindCounts／projection 等

深链 ?turnId=:
  并行：turns 列表第一页 + GET /turns/:turnId（+ revisions）
  侧栏在 detail 就绪后展示；不阻塞于列表全窗扫描

点行:
  写 URL turnId，打开侧栏，拉 detail（可命中缓存）
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

访问日志、问询、问询详情、调用流水沿用已登记词。翻页、本页、总数用普通中文。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用现有访问日志表格、筛选条、Trace／问询详情抽屉与 AsyncRegion 加载／错误态。不新造 primary 主动作。

### Exceptions (If Any)

无。

### Follow-up Needed

无。翻页沿用页内既有分页控件。

## 交互合同

- 路由：/admin/audit
- 基准页：/admin/agents
- 一件事：打开访问日志问询列表只看第一页，并能搜到后面的问询与打开详情。
- 状态：首访：页头与筛选可见，表格进入加载或第一页；空：不适用：零结果归 0 条；加载：不铺假行；错误：可读失败可重试；0 条：暂无问询记录，筛选仍保留；成功：至多 50 行并可见范围／总数；部分：投影延迟等提示可与当前页并存
- 主动作：页头既有导出等保持现行；翻页不做 primary
- 决定信息：可见本页范围与筛选后总数；侧栏可见问询种类与关联调用
- 术语：访问日志、问询、问询详情已登记
- 台账：无新台账
- 状态维度：错误与成功、0 条与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/admin/audit｜首访｜页头｜打开后可见页头与时间预设
- E2｜/admin/audit｜主动作｜页头｜导出等页头动作保持现行；翻页不做 primary
- E3｜/admin/audit｜加载｜问询表｜名单未返回时显示加载，不铺假行
- E4｜/admin/audit｜错误｜问询表｜读取失败写明原因并可重试
- E5｜/admin/audit｜0 条｜问询表｜暂无问询记录，筛选仍保留
- E6｜/admin/audit｜成功｜问询表｜至多 50 行，可见本页范围与总数；点行可开详情侧栏
- E7｜/admin/audit｜决定信息｜问询表｜可见种类覆盖摘要（若现行展示）
- E8｜/admin/audit｜部分｜侧栏｜深链 turnId 时 meta 卡可见，列表可仍在加载

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0153](../backlog/entries/REQ-0153-admin-audit-turns-first-page.md)
- Plan：[lucy-20261201-admin-audit-turns-first-page-plan.md](../plans/lucy-20261201-admin-audit-turns-first-page-plan.md)
- UAT：[UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE](../qa/uat/suites/admin-audit-turns-first-page/suite.md)
- 同族：[REQ-0145](../backlog/entries/REQ-0145-admin-list-first-page.md)
- 证据边界：[REQ-0127](../backlog/entries/REQ-0127-audit-evidence-chain-a1.md)
