# 角色详情概览轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色详情概览轻量读取 |
| 文档类型 | Spec |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 浏览器前台对 `http://127.0.0.1:55176/admin/roles/uat_role_meta_search?tab=overview` 的 SPA 10 次进入计时与 Playwright 硬刷新 10 次交叉验证；`RoleDetail.tsx`／`GET /api/admin/roles/:roleId`／`AuthorizationSummarySection` 代码路径；参照套件体例 [REQ-0150](../backlog/entries/REQ-0150-overview-action-required-light-read.md)（**合同范围不重叠**）；2026-12-01 委托人反对意见（SC-04／SC-06／SC-02／编辑回退／消费方盘点／BLOCKED）；同日「授权定稿」 |
| 适用范围 | 功能合同。委托人 2026-12-01 明示「授权定稿」——**v1.2＝v1.1 合同正文定稿**。**开发授权未获得**前不得改运行代码。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-role-detail-overview-light-read-spec.md |
| 稳定 ID | REQ-0151 |
| 台账号 | 无 |
| 阶段 | S3 |
| 状态 | S3｜v1.3。开发授权已获得（委托人 2026-12-01 在会话中明示「授权开发」）。已按 Plan 步骤 1–6 实现并过单测／typecheck（2026-12-01）。UAT 取证未执行（ROL-01–07 NOT RUN）。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 终稿以本文件与配对 Plan／UAT 为准（v1.3）。**开发授权已获得**（2026-12-01「授权开发」，本轮范围限步骤 1–6＋单测＋CR；未 Docker 重建、未浏览器取证）。UAT 取证与可上线仍未授权。导航未改 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.3 | 2026-12-01 委托人明示「授权开发」。阶段 S3；Plan 步骤 1–6 已实现（概览零全连接 `/tables` 含 focus 探针；上下文可见范围拆第二 GET `context-access`；关键 GET 移出全量扫描），单测／typecheck 绿。合同条款无改写。UAT 未跑。 |
| v1.2 | 2026-12-01 委托人明示「授权定稿」。阶段纠正为 **S2**（终稿已确权、未获开发授权）。合同正文同 v1.1，无条款改写。 |
| v1.1 | 2026-12-01 吸收反对意见：SC-04 结构性要求不可豁免；SC-06「落稳」可判定定义；SC-02 窗口含 focus／reconnect；SC-03 补候选就绪预算与 deep link；画像 P2 补偿路径；Plan 补消费方盘点；Suite 补 BLOCKED 出口。 |
| v1.0 | 2026-12-01 初稿。冻结 Role 概览轻量进入合同、全连接 `/tables` 推迟边界、详情读路径关键路径预算与测试台套件。未获开发授权。明确不重叠 REQ-0150／REQ-0131。 |

## 背景

治理方从「角色权限」进入某一正式 Role 的 **概览** tab（`/admin/roles/:roleId?tab=overview`）时，主工作区在首屏长时间空白或进入后持续卡顿。

2026-12-01 本机规模档实测：

| 场景 | 指标 | 结果 |
|---|---|---|
| 硬刷新 ×10 | 概览可见（角色标题＋「授权摘要」） | p50 ≈ 1039ms，avg ≈ 1048ms |
| 同窗 | `GET /api/admin/roles/:roleId` | p50 ≈ 875ms，avg ≈ 874ms |
| 同窗 | `/api/connections/*/tables` | **恒为连接全集**（约 12 路） |
| SPA 列表→概览 ×10 | 后台请求落稳 | avg ≈ 1563ms，max ≈ 3657ms |

根因：`RoleDetail` 在概览挂载时无条件对全部连接 `useQueries` 拉 `/tables`；同时角色详情 GET 在关键路径上同步做 Skill／Wiki 全量汇总。二者叠加，连接数一旦到规模档水位，「每次进入」都可感知。

## 闭口层级

- 层级：功能合同
- 本条承诺：Role **概览**进入路径不为候选表编辑拉全连接 `/tables`；概览首屏关键内容在预算内就绪；详情读路径关键路径不再被全量 Skill／Wiki 扫描拖死（可拆轻量投影或异步区）；「可访问的表」等编辑入口仍可用；规模档可复测。
- 本条出口：SC-01 至 SC-07 在测试台有跑次且判定通过。
- 不在本条出口：系统概览 `/overview` 待处理事项与 `/api/diff`（REQ-0150）；大目录表编辑虚拟滚动／行权限 templates batch（REQ-0131）；治理列表第一页（REQ-0145）；绝对全站性能基线；客户现场墙钟；新菜单或页内分页 Tab；可上线。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数不经过 Role 概览编辑页 | 问数路径不变 | ＝ | SC-07（冒烟级：一次已授权问数成功，不声称问数性能基线） | — |
| P2 治理方 | 每次进 Role 概览卡顿；后台打满连接 `/tables`；候选表在概览已预载 | 概览预算内就绪；编辑表范围时再加载候选，且候选就绪有预算 | ↑ | SC-01、SC-02、SC-03、SC-04、SC-05、SC-06 | 概览推迟预载后，首次切／深链「可访问的表」须在 SC-03 预算内候选就绪；超时或死锁＝本条失败，不得只靠「最终能出来」 |
| P3 运维方 | 同治理方；规模档连接多时更卡 | 规模档可复测通过；MCP 仍可用 | ↑ | SC-01、SC-06、SC-07（冒烟） | — |
| P4 管理层 | 不操作该页 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 概览不再为候选表拉全连接 `/tables` | 「可访问的表」tab（或等价编辑入口）仍加载编辑所需候选；已授权表在概览授权摘要中仍可读 |
| Skill／Wiki 全量扫描移出概览关键路径 | 上下文可见范围以异步区或轻量投影呈现；失败写明原因，不阻塞角色身份与授权摘要；不得用假计数冒充已加载 |

## 范围

路由：`/admin/roles/:roleId`（默认与显式 `tab=overview`）。

- **概览挂载**：不得因仅为展示概览而对 `GET /api/connections` 返回的**每一个**连接发起 `/tables`。允许的例外：用户已切换到需要候选表的编辑入口（「可访问的表」等），或显式刷新候选——Plan 须写清触发点。实现须保证概览路径上相关 query 的 `enabled=false`（或等价），不得只靠 `staleTime` 而仍在 `refetchOnWindowFocus`／`refetchOnReconnect`／`refetchOnMount` 下打出全连接 `/tables`。
- **概览关键路径**：页头角色标识、「授权摘要」（既有 `AuthorizationSummarySection`／等价）须在预算内成为 `primaryReady`。Skill／Wiki「上下文可见范围」若仍依赖全量清单，须改为异步区或独立轻量读路径，不得阻塞 `primaryReady`。
- **`GET /api/admin/roles/:roleId`（或等价投影）**：概览关键路径所依赖的载荷**不得**在服务端同步跑完「全量 Skill＋全量 Wiki 清单扫描」才返回。允许拆出第二请求／字段投影，但须在 Plan 写清字段归属、失败态，以及**既有消费方**（至少 `RoleDetail` 侧栏与 `ObjectDetailDrawer` 等读该 GET 的调用方）的兼容确认。本条**结构性要求不可被「现网碰巧够快」豁免**（见 SC-04）。
- **编辑入口**：进入「可访问的表」（含 SPA 切 tab 与 deep link `?tab=tables` 冷进）后，候选表须在预算内就绪，并足以完成勾选／保存前审阅；不得因本条把表授权编辑永久禁用或无限期「候选表加载中…」。
- 导航不改。不新增一级分组、二级菜单或页内分页 Tab。不改 `webui/src/app/navigation.ts` 与 `webui/docs/06-navigation-ia.md`。

## 非目标

- 不改系统概览 `/overview` 待处理事项或 `/api/diff`（归 REQ-0150）。
- 不重做大目录 `RoleTableGrants` 虚拟滚动／行权限 templates batch（归 REQ-0131；本条只约束**何时**拉 `/tables`，不替代其 DOM 合同）。
- 不改角色保存写窗／503 自愈（归 REQ-0141／REQ-0117 等）。
- 不删除授权摘要、不强迫治理方离开概览才能看到已授权表只读投影。
- 不用 lean 少连接（连接数 ＜ 8）主张规模通过。

## 验收标准

规模前置：本机 Docker **规模档**，且实例 **连接数 ≥ 8**（实测基线约 12；不足则该规模用例 **`BLOCKED`**，不得降夹具冒充，也不得记成 FAIL 冒充「测过失败」）。目标 Role 为正式 Role，且概览可打开。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。

**术语（本条可判定定义）**

- **概览观察窗口**：自导航／点击进入目标概览 URL 起，至该用例步骤结束（含用例内故意执行的 blur→focus／reconnect 探针）；窗口内用户**不得**打开「可访问的表」或其他会合法触发 `/tables` 的编辑入口。
- **候选就绪 `candidatesReady`**：「可访问的表」面板不再显示「候选表加载中…」，且本 Role 已授权表在编辑／只读呈现中至少可见一行（或合法 0 表空态）。
- **后台落稳墙钟**：自导航／点击发起时刻起，到「该次导航引发、且在概览观察窗口内发出的全部 `/api/*` XHR／fetch 均已结束」的时刻；判定采用「最后一个相关请求完成后再连续 **300ms** 无新的 `/api/*` 请求」。相关请求**不含**用户主动切到表编辑入口之后才发出的 `/tables`。落稳墙钟与 `primaryReady` **分列**。

- SC-01：硬导航或等价冷进 `/admin/roles/<roleId>?tab=overview` 后，`primaryReady`（页头角色标识可见，且「授权摘要」标题可见或摘要面板成功／明确空态，且主区非整页长时间空白）p50 ≤ **500ms**（至少 10 次）。接口耗时另列。
- SC-02：在**概览观察窗口**内，网络中 **0** 次 `GET /api/connections/*/tables`（允许 `GET /api/connections` 列表本身）。跑次须保存全量请求清单／HAR（自导航起至用例结束）。窗口内须至少做一次 **document blur→focus**（或等价标签切换）探针；focus／reconnect 触发的 refetch 若打出 `/tables`，同样失败。
- SC-03：（a）SPA 从概览切到「可访问的表」，以及（b）deep link 冷进 `/admin/roles/<roleId>?tab=tables`，两种路径均须达到 `candidatesReady`；不得永久「候选表加载中…」。（a）（b）各自至少 5 次，`candidatesReady` 墙钟 p50 ≤ **1200ms**（规模档、连接 ≥ 8）。接口耗时另列。大目录 DOM 流畅度仍归 REQ-0131。
- SC-04：**结构性要求不可豁免**：跑次须证明概览关键路径所依赖的角色读请求（现行 `GET /api/admin/roles/:roleId` 或其轻量投影）**不**在服务端同步执行全量 Skill 清单扫描与全量 Wiki／上下文清单扫描（不得在该关键 handler 内 `await loadAllSkills()`／`await listContextInventory()` 或等价全量扫描；允许第二请求／异步区）。**并且**该关键请求 p50 ≤ **300ms**（至少 10 次）。仅延迟达标而扫描仍同步留在关键请求内 → **FAIL**。跑次须标明实现形态与证明方式（代码路径断言、服务端计时／日志、或第二请求分离证据）。
- SC-05：概览「授权摘要」与同世代 `GET /api/admin/authorization-summary/role/:roleId`（或页面实际发出的等价）一致可用；失败须页内可见错误，不得整页假死。
- SC-06：从 `/admin/roles` 点击进入同一 Role 概览 ≥10 次，每次在概览观察窗口内仍满足 SC-02（无 `/tables`，含 focus 探针可在子集次数执行但至少覆盖 2 次）；**后台落稳墙钟** p50 ≤ **800ms**（定义见上；与 `primaryReady` 分列）。
- SC-07：一次已授权纯 MCP 问数成功（**冒烟级**；证明问数主路径未被本条打穿，不构成问数性能基线）。

## 核心流程（伪代码）

```text
打开 /admin/roles/:roleId?tab=overview:
  关键 GET := 角色身份与概览关键载荷
    禁止在关键 handler 内全量 loadAllSkills / listContextInventory
  并行读取 authorization-summary（既有）
  connection-tables queries: enabled=false（概览）
  不得因 refetchOnWindowFocus / refetchOnReconnect / refetchOnMount
    在 enabled=false 被破坏时打出全连接 /tables
  primaryReady := 页头角色标识 + 授权摘要可见
  上下文可见范围 := 异步查询或轻量投影（失败写明原因）

概览观察窗口（至用例结束）:
  assert 0 × GET /api/connections/*/tables
  含 blur→focus 探针后仍为 0

切换 tab=tables 或 deep link ?tab=tables:
  enabled=true 后再按需加载候选 /tables
  candidatesReady 墙钟受 SC-03 预算约束
  RoleTableGrants 的大目录 DOM 合同仍归 REQ-0131

再次从列表进入同一概览:
  仍遵守「概览零 /tables fan-out」
  落稳墙钟按「末个 /api 完成 + 300ms 静默」计量
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

「角色权限」「概览」「可访问的表」「授权摘要」「上下文可见范围」沿用既有文案。轻量投影、候选表、fan-out 为实现用语，不进入用户可见新概念。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/10-components-button.md`

### What This Change Follows

Role 详情既有 Tab／页头／授权摘要布局不变。上下文可见范围若改为异步，沿用既有加载／错误／成功态，不新造卡片体系。

### Exceptions (If Any)

无。不新增设计系统组件。

### Follow-up Needed

无。

## 交互合同

- 路由：/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：进入 Role 详情默认概览（`tab=overview`）时尽快看到角色身份与授权摘要，并在需要时再进入「可访问的表」编辑。
- 状态：首访：页头与 Tab 可见，授权摘要进入加载或已有内容；空：尚无摘要结果前不展示假授权；加载：摘要未返回前显示加载，不铺假授权；错误：摘要或上下文区失败写明原因；0 条：Role 无表／无工具授权时沿用既有空态文案；成功：摘要与只读授权投影可见；部分：上下文异步失败时摘要仍可成功
- 主动作：页头保持既有最多一个 primary；本条不做第二个 primary，也不把「可访问的表」做成第二个 primary
- 决定信息：可见角色标识、授权摘要要点；编辑表范围走「可访问的表」
- 术语：角色权限、概览、可访问的表、授权摘要均已登记或沿用
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜页头｜打开后可见角色标识与返回「角色权限」（默认概览）
- E2｜/admin/roles/:roleId｜主动作｜页头｜既有最多一个 primary；本条不做第二个 primary
- E3｜/admin/roles/:roleId｜空｜授权摘要｜尚无摘要结果前不展示假授权
- E4｜/admin/roles/:roleId｜加载｜授权摘要｜摘要未返回时显示加载
- E5｜/admin/roles/:roleId｜错误｜授权摘要｜失败写明原因
- E6｜/admin/roles/:roleId｜0 条｜授权摘要｜Role 无表／无工具授权时沿用既有空态文案
- E7｜/admin/roles/:roleId｜成功｜授权摘要｜展示与 authorization-summary 一致的授权投影
- E8｜/admin/roles/:roleId｜部分｜上下文可见范围｜异步失败时不打倒已成功的摘要
- E9｜/admin/roles/:roleId｜编辑入口｜可访问的表｜切 tab 或 deep link `?tab=tables` 后候选在预算内就绪，编辑入口可达
- E10｜/admin/roles/:roleId｜决定信息｜页头＋摘要｜可见角色标识与授权要点

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
