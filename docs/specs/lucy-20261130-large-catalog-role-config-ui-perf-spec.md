# WebUI 大目录 Role 配置（2,000–3,000 表）防卡死与 N+1 消除 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | WebUI 大目录 Role 配置（2,000–3,000 表）防卡死与 N+1 消除 Spec |
| 文档类型 / 版本 | Spec（功能合同）／**v1.0** |
| 日期 / 目标版本 | 2026-11-30／`—`（可调；建议排入最近发版列车） |
| 功能编号 / 优先级 | **REQ-0131**／**P0**。承接 [REQ-0129](../backlog/entries/REQ-0129-row-policy-config-ux-phase0.md) 与 [REQ-0130](../backlog/entries/REQ-0130-row-policy-setup-wizard.md) 行权限配置 UX 的大规模目录承载缺口 |
| 台账号 | 无。挂常青需求池 `REQ-0131` |
| 阶段 | S3-in-progress |
| 状态 | S3-in-progress｜**v1.0；终稿已确权**（委托人 2026-11-30）。**开发授权已获得**（委托人 2026-11-30 明示「推进 131 实现 UAT 的测试收口」）。配对 [Plan](../plans/lucy-20261130-large-catalog-role-config-ui-perf-plan.md)（v1.0）；实现进行中；测试台 `UAT-SUITE-PAGE-DOM-SCALE`／`UAT-PDS-08`（NOT RUN；缺 `target-3m`＝BLOCKED）；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | **开发授权已获得**（2026-11-30）。本条不改变写窗 503／写耗时外挂边界（0132／0134） |
| 需求来源 | 委托人 2026-11-30：未来 3 个月 500+ Agent / 200 Role / 3,000+ 表 / 200 张 RLS 表水位评估，及现网已发生的「Role 配置 2,000 张表后 WebUI 卡死」故障 |
| 实施主体 | 前端 Role 权限组件（`RoleRowPolicyPanel.tsx`、`RoleTableGrants.tsx`）、新增批量模板读路由（`webui/server/`）；不改 KTX 源码；**不改一级/二级导航 IA**（若后续拆独立二级页须另获 IA 独立确认） |
| 配对计划 | [`docs/plans/lucy-20261130-large-catalog-role-config-ui-perf-plan.md`](../plans/lucy-20261130-large-catalog-role-config-ui-perf-plan.md)（S3-in-progress｜v1.0；Task 1–4 实现中；浏览器验证未执行） |
| 测试台 | [`UAT-SUITE-PAGE-DOM-SCALE`](../qa/uat/suites/page-dom-scale/suite.md)／**`UAT-PDS-08`**（已登记，对齐 Spec v1.0 SC-01–SC-06；NOT RUN；缺 `target-3m`＝BLOCKED） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-30 初稿：对齐规模评估 v2 终稿与 REQ-0131 范围，明确 N+1 批量聚合接口、虚拟滚动与写路径隔离合同及浏览器验收门槛；未获开发授权。 |
| v0.2-draft | 2026-11-30 评审优化：统一批量分片上限与 SC-01；钉死 batch↔单表 GET 语义等价；放宽「总并发 HTTP」为观测项；保存路径显式外挂 0132／0134 并补 SC-06（草稿一致性）；补齐交互合同／元素清单／交互评审并立同号 S1 骨架 Plan；新增 §6 评审闭合项。仍为 S1；未获开发授权。 |
| v1.0 | 2026-11-30 **终稿确权（S2）**：修正头部「未立 Plan」元数据矛盾；冻结 batch 逐键状态／失败响应 schema 与 `onlyWithTemplates` 语义；明确 `catalog_bound` 模式禁发模板请求（`!catalogBound` 门控）；细化 SC-02 测量视口与展开态口径；配对 Plan 同步升 S2｜v1.0。未获开发授权。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 3,000 张启用表、200 张 RLS 表目录规模下，管理员打开、筛选、勾选与**草稿态保存提交入口可达**的关联 2,000–3,000 张表的 Role 详情页与行权限面板时，页面不再发生 N+1 HTTP 风暴或浏览器主线程卡死，单次勾选与展开保持流畅。
- 本条出口：SC-01–SC-06（§5），须经真实前台 Playwright 浏览器压测（3,000 表 Role 页）取证。
- 不在本条出口：后端写锁拆分与 `display-snapshot` 503 消除（归 `REQ-0132`／`REQ-0134`）；大目录 `access.yaml` 写耗时本身与保存窗并发读韧性（归 `REQ-0132`／`REQ-0134`）；冷编译治理（归 `REQ-0133`）；一级/二级菜单或页内导航 IA 变更；修改 KTX。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语或菜单名称；`batch` 模板接口与虚拟滚动均为内部工程实现。

## 交互合同

- 路由：/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：治理方打开已关联 2,000–3,000 张表的 Role 详情，流畅勾选／筛选表权限并按需配置行权限，草稿与保存入口保持可用，不因 N+1 或整页卡死无法配置。
- 状态：首访：打开大授权 Role 详情后主工作区可交互（表权限与行权限面板可见），不出现整页假死；空：未选表时行权限区沿用既有「请先选择表」提示；加载：模板批量加载中不伪装成「无模板」；错误：单表或整批模板读取失败在面板内展示可重试原因，不得记成无模板；0 条：搜索无命中时提示改关键词且勾选态保留；成功：勾选反馈 ≤100ms，草稿集合与 UI 一致，保存入口可达；部分：写窗后端 503／协调器忙时走既有恢复提示且不丢草稿（写窗零 503 归 REQ-0132／0134）
- 主动作：页头「保存」保持所在 action group 唯一 primary；本条不做第二 primary，不做导航 IA 变更。
- 决定信息：用户凭勾选态、已选表摘要、行权限按需展开卡片与（失败时的）模板错误提示决定继续勾选、展开配置或保存／重试。
- 术语：本条新增术语已写在 Terminology Compliance。
- 台账：无新台账
- 状态维度：加载中、无模板、读取失败与勾选成功互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜Role 详情主工作区｜大授权 Role 打开后表权限与行权限面板可交互，不整页假死
- E2｜/admin/roles/:roleId｜空｜行权限面板｜未选表时提示先选择表
- E3｜/admin/roles/:roleId｜加载｜行权限模板区｜批量模板加载中不显示「无模板」空态句
- E4｜/admin/roles/:roleId｜错误｜行权限模板区｜模板读取失败展示可重试原因，不伪装无模板
- E5｜/admin/roles/:roleId｜0 条｜表权限搜索区｜搜索无命中时引导改关键词，已有勾选保留
- E6｜/admin/roles/:roleId｜成功｜表权限勾选区｜单次勾选有即时反馈，草稿与 UI 一致
- E7｜/admin/roles/:roleId｜部分｜保存／恢复提示区｜写窗 503 或协调器忙时展示既有恢复提示且草稿不丢
- E8｜/admin/roles/:roleId｜主动作｜页头动作区｜「保存」为该组唯一 primary；本条不做第二 primary
- E9｜/admin/roles/:roleId｜决定信息｜表权限与行权限工作区｜可见勾选态、已选摘要与按需展开的行权限卡片／错误提示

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
| P1 问数方 | 管理员打开大 Role 页引发后端事件循环抖动，间接拖慢问数 | 消除 2,000+ 并发模板 HTTP 风暴，不再挤占后端事件循环 | ↑ | SC-01／SC-04 | — |
| P2 治理方 | Role 配置 2,000+ 表时页面假死、勾选无响应 | 3,000 表下页面流畅打开，单次勾选 ≤ 100ms，行权限按需展开 | ↑ | SC-01／SC-02／SC-03 | — |
| P3 运维方 | 无法通过 WebUI 稳定维护宽权限大 Role | 大 Role 浏览、增删表与行权限配置恢复可用 | ↑ | SC-01／SC-02／SC-06 | — |
| P4 管理层 | — | 概览与报表不受影响 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条修复管理员在 2,000–3,000 表规模下配置 Role 表权限与行权限的主路径，不删减任何已有编辑能力 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 本条不新增业务拒单门禁；批量接口若单批超限时按稳定分片自动分批，不阻断编辑 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。验收同时覆盖 3,000 表勾选/草稿一致性、行权限模板加载正确及原有小 Role 编辑零回归；保存窗后端 503／写锁归 0132／0134，本条只保证前端提交入口可达且草稿集合正确 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。前端性能与交互验收强制执行真实前台 Playwright 浏览器测试 |

## 1. 已核实根因与问题定义

| # | 源码定位 | 已核实机制 | 3,000 表下影响 |
|---|---|---|---|
| G1 | `RoleRowPolicyPanel.tsx:206-213, 323` | 通过 `useQueries({ queries: tableIdentities.map(...) })` 按 Role 显式表数逐表发起 /api/admin/row-policy/templates GET 请求，并全量挂载 `RowPolicyTemplatePicker` / `RowPolicyDnfPreview` 卡片 | 2,000–3,000 表 Role 挂载瞬间灌入 2,000–3,000 个并发 HTTP 请求，打爆浏览器连接池与单进程 Fastify 事件循环 |
| G2 | `RoleTableGrants.tsx:259, 300, 328` | 候选表、失效授权、已选表三处 `.map` 无虚拟滚动、无分页、无按需展开 | 单页一次挂载 3,000–6,000+ 交互 DOM 节点，初始渲染与滚动严重掉帧 |
| G3 | `RoleTableGrants.tsx:21-22, 48, 55-66, 92-100` | 虽读路径 `selectedKeys`/`staleKeys` 为 `Set`，但单表勾选 `toggleTable` 仍调用 `tables.some()`/`tables.filter()` O(N) 扫描并创建新数组，触发 `selectedKeys`/`staleTables`/`staleKeys` 3 次全量 O(N) 重建及整树 React Diff | 每次单表勾选触发整棵 3,000–6,000 节点组件树重渲染，点击无响应 |

## 2. 功能合同与技术方案

### 2.1 行权限模板批量聚合接口（消除 N+1）

1. 新增批量模板读接口 `POST /api/admin/row-policy/templates/batch`（沿用现有管理员鉴权与只读权限校验）：
   - 请求体：`{ tables: Array<{ connectionId: string; schema: string; sourceName: string }>, onlyWithTemplates?: boolean }`（`onlyWithTemplates` 默认 `false`）。
   - **分片硬上限（冻结）**：单请求 `tables.length` ≤ **600**；前端对 Role 授权表集合按 600 分片；在 3,000 表水位下 templates\* 总请求数 ≤ **5**（`⌈3000/600⌉ = 5`）。超出服务端上限返回稳定 4xx（不得静默截断）。
   - **响应体（冻结）**：按规范化键 `connectionId/schema/sourceName` 返回 `{ items: Record<string, { status: "ok" | "no_template" | "not_bindable" | "error"; summary?: RowPolicyTemplateSummary; error?: { code: string; message: string } }>, missingCount: number }`。
   - **语义等价与部分失败协议（冻结）**：对同一 `tables` 集合，batch 聚合结果必须与逐表调用既有 `GET /api/admin/row-policy/templates` 的并集 100% 一致（含「可绑定／无模板／不可绑定／读取失败」四类逐表结论）。单片内某表上游读取失败时，该键**必须**以 `status: "error"` 及 `error: { code, message }` 返回并由前端展示可重试原因（E4），**禁止**记成 `no_template` 或静默省略；整片 HTTP 5xx／网络故障走分片级重试。当 `onlyWithTemplates: true` 时，仅允许省略已确认 `status: "no_template"` 的条目（并计入 `missingCount`），**严禁**省略 `status: "error"` 或 `not_bindable` 条目。原有单表 GET 保持向后兼容。
2. `RoleRowPolicyPanel.tsx` 改造：
   - 移除按 `tableIdentities.map` 展开的 `useQueries` N+1 请求，改为按 §2.1 分片批量请求。
   - **`catalog_bound` 模式门控（冻结）**：当 `catalogBound === true` 时沿用既有「启用目录绑定不支持行级策略」提示，且批量模板请求钩子必须显式以 `!catalogBound` 门控，确保目录绑定 Role 打开或切换时触发 **0 次** `templates*` 请求。
   - 默认仅渲染「已配置行权限策略」或「用户主动搜索/展开」的表卡片，并对表列表区启用虚拟滚动；`useRowPolicyPreview` 仅对当前展开/编辑中的单表触发，禁止对全部授权表并发预览。

### 2.2 表权限选择器虚拟滚动与写路径隔离

1. `RoleTableGrants.tsx` 候选表与已选表列表引入轻量虚拟滚动（优先 `@tanstack/react-virtual` 或项目既有依赖，开工核对 `webui/package.json`），将同屏挂载的 DOM 节点数压低至视口可见行 + 少量 overscan。
2. 状态变更隔离：
   - 单个 Schema / 连接卡片及表行组件使用 `React.memo` 隔离 props，避免单表勾选导致无关连接/Schema 子树重渲染。
   - 写路径不再在每次单表勾选时做 `tables.some()` 线性查重与重复构造全量集合；搜索输入增加防抖（150–200ms），保持勾选态与草稿同步正确。
3. 失效授权区（`staleTables`）与已选表区（`<details>`）改为仅在展开时挂载虚拟列表，未展开时不渲染隐藏子项 DOM。
4. **交互回归面**：Schema「全选／清除」、搜索过滤、失效授权清除、已选表折叠展开——均须在虚拟列表下保持与现网小目录行为一致。

### 2.3 保存路径边界（显式外挂）

- 本条保证：勾选后草稿集合正确、保存按钮可点、请求体与草稿授权集合一致（SC-06）。
- **不在本条保证**：保存期间 `DISPLAY_SNAPSHOT_BUSY`／`PUBLISH_COORDINATOR_BUSY`、`access.yaml` 5–12s 写耗时；分别归 `REQ-0132`／`REQ-0134`。浏览器用例若遇写窗 503，记为外挂依赖，不得用本条 SC 冒充写窗韧性 PASS。

## 3. 交互与导航 IA 约束

- 不新增、删除或重命名任何一级菜单、二级菜单或页内 Tab。
- 维持当前 Role 详情页的布局与保存提交流程，不改变已有 `data-testid` 契约（或于升级测试时同步更新并说明）。

## 4. 非目标

- 不处理配置保存期间后端 `DISPLAY_SNAPSHOT_BUSY` 503（归 `REQ-0132`）与 `access.yaml` 5–12s 写耗时／域锁拆分（归 `REQ-0134`）。
- 不处理 RLS 规则语义扩展（归 `REQ-0137`）。
- 不修改 KTX 源码或配置格式。

## 5. 验收标准（SC）

| ID | 可打假验收条件 | 验证方式 |
|---|---|---|
| SC-01 | 在 3,000 张启用表、200 张 RLS 表夹具下打开已授权 2,000–3,000 张表的 Role 详情页（含行权限面板），单页加载期间发出的 `/api/admin/row-policy/templates*` HTTP 请求数 ≤ **5**（硬门禁）。同窗其它管理读请求（Role 本体、候选表摘要等）单独记账；**总并发 HTTP 仅作观测**，不作本条硬失败门禁 | Playwright 网络捕获（前台浏览器） |
| SC-02 | 在 1920×1080 视口下，上述页面首屏稳定态及展开已选表态的主工作区容器（不含外层侧栏壳）DOM 节点数均 ≤ 1,500（对比基线 3,000–6,000+），主线程 Long Task Max ≤ 200ms | `page-dom-probe` / Playwright PerformanceObserver |
| SC-03 | 在 3,000 张候选表中连续勾选/取消 10 张表并搜索过滤，单次勾选到 UI 反馈耗时 ≤ 100ms；草稿授权集合与 UI 勾选态 100% 一致 | Playwright 交互计时 + 草稿态断言 |
| SC-04 | 行权限面板仅对已配置或用户主动展开的表发起预览请求；`catalog_bound` Role 触发 0 次 `templates*` 请求；batch 与既有单表 GET 在全量模板、缺失表、单表失败及 `onlyWithTemplates` 场景下语义 100% 等价（失败键必带 `status: "error"` 且不得伪装成 `no_template`） | 后端单测 + Playwright 验证 |
| SC-05 | 既有小规模 Role（10–50 表）编辑、行权限向导（REQ-0129/0130）与失效授权清理全部功能零回归 | 既有前端单测 + 浏览器回归 |
| SC-06 | 在 2,000–3,000 表草稿上点击保存：请求体授权表集合与草稿 100% 一致，保存入口可达；若服务端返回写窗 503／协调器忙，页面须走既有恢复提示且**不丢草稿**。写窗零 503 本身不在本条出口 | Playwright + 网络体核对 |

## 6. 评审闭合项（v1.0）

| ID | 裁定 |
|---|---|
| OQ-1 分片上限 | **冻结**单批 600、3,000 表水位 templates\* ≤ 5；与伪代码／SC-01 同码 |
| OQ-2 总并发 HTTP | **降级为观测项**；硬门禁仅 templates\* |
| OQ-3 保存路径 | **显式外挂** 0132／0134；本条以 SC-06 覆盖草稿一致性与入口可达 |
| OQ-4 batch 失败与过滤语义 | **冻结**逐键 `status: "ok" \| "no_template" \| "not_bindable" \| "error"` + `error` 字段；`onlyWithTemplates: true` 仅省略 `no_template`，严禁省略 `error`／`not_bindable` |
| OQ-5 `catalog_bound` 门控 | **冻结** `catalogBound === true` 时 `!catalogBound` 门控模板请求，触发 0 次 `templates*` 请求 |

## 核心流程（伪代码）

```text
on mount RoleDetailPage(roleId):
  roleScope = fetchRole(roleId)                         # 1 request
  candidates = fetchEnabledTablesSummary()              # 1 request
  render RoleTableGrants with virtualizedRows(candidates, overscan=10)
    on toggleTable(key, checked):
      updateMemoizedSelection(key, checked)             # O(1) lookup, row-level memo rerender only

  if !roleScope.catalogBound && roleScope.mode == "names" && roleScope.tables.length > 0:
    chunks = chunk(roleScope.tables, 600)               # <= 5 chunks for 3,000 tables
    templatesMap = batchPost("/api/admin/row-policy/templates/batch", chunks) # per-key status/error
    render RoleRowPolicyPanel:
      visibleCards = configuredPolicies ∪ userExpandedTables
      render virtualizedList(visibleCards)
      on expandOrEdit(tableKey):
        fetchRowPolicyPreview(tableKey)                 # on-demand only
```
