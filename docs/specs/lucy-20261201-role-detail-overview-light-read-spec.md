# 角色详情概览轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色详情概览轻量读取 |
| 文档类型 | Spec |
| 版本 | v1.6 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | v1.5；2026-12-06 UAT r3；2026-12-08 委托人批准 S5：ROL-06 超标不多，接受 r3 实测为通过；主路径落稳 p50 门槛 ≤900ms；未新跑 |
| 适用范围 | 功能合同 **v1.6**。**S5 功能合同已收口（2026-12-08）**。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-role-detail-overview-light-read-spec.md |
| 稳定 ID | REQ-0151 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜v1.6。功能合同已收口（2026-12-08）。委托人批准 S5，接受 [r3](../qa/uat/suites/role-overview-light/runs/2026-12-06-cursor-rol-r3/report.md) 实测为通过（未新跑）；SC-06 主路径落稳 p50 门槛 ≤900ms（实测 836）。测试台按 v1.6 重判 **PASS**。[收口](../reviews/2026-12-08-req0151-s5-closure-record.md) v1.1。≠ 可上线 |
| 授权边界 | 开发授权已用于 v1.5 实现。2026-12-08 委托人批准 S5。可上线仍未授权。导航未改 |
| 收口范围 | 功能合同 SC-01–SC-09（v1.6）。不含可上线 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.6 | 2026-12-08 委托人批准 S5：ROL-06 超标不多，接受 r3 实测为通过，未新跑。SC-06 主路径落稳 p50 门槛由 800ms 改为 **900ms**（覆盖实测 p50=836；p95=909／max=918 仍只记录）。阶段 **S5**。 |
| v1.5 | 2026-12-02 吸收评审：SC-09 分前端缓存更优达标 vs 服务端索引臂；SC-08a 仅对实际发出请求的轮次断言；SC-06 收紧主路径请求集（点名 `mcp-tools` 非主路径）并强制分列 p95／max；服务端缓存须 mtime 检活或短 TTL＋`?fresh=1`；调度门闩不得仅靠 `detail` 同刻；`enrichmentReady`／骨架去文案耦合、可机判。当时仍待定稿（已作废，不得当作现值；现行是 v1.6／S5）。 |
| v1.4 | 2026-12-02 体验优先修订：主栏先稳、侧栏自动 enrichment；重写 SC-06；新增 SC-08／SC-09。阶段回 **S1** 待审阅。 |
| v1.3 | 2026-12-01 委托人明示「授权开发」。Plan 步骤 1–6 已实现；UAT r1 **FAIL**（ROL-06）；阶段曾为 S4。 |
| v1.2 | 2026-12-01 委托人明示「授权定稿」。阶段纠正为 **S2**。合同正文同 v1.1。 |
| v1.1 | 2026-12-01 吸收反对意见：SC-04 结构性不可豁免；SC-06 落稳定义；SC-02 focus；SC-03 deep link；画像补偿；BLOCKED。 |
| v1.0 | 2026-12-01 初稿。 |

## 背景

治理方从「角色权限」进入某一正式 Role 的 **概览** tab（`/admin/roles/:roleId?tab=overview`）时，主工作区长时间空白或进入后整页发木。

**v1.3 已落地**：概览零全连接 `/tables`；关键 `GET /roles/:id` 移出全量 Skill／Wiki 扫描；侧栏改第二路径 `GET .../context-access`。UAT r1：ROL-01–05／07 PASS；ROL-06 FAIL（合同「全部 `/api` 落稳」仍被 `context-access` 全量扫描拖到 p50≈1181ms）。

**v1.4 问题重述（体验，非凑预算）**：主栏（角色标识＋授权摘要）已是决策面；侧栏「上下文可见范围」仍有价值，应**自动出现**，但不得与主栏抢首帧／抢同进程重扫描。深度优化＝主路径优先调度＋把 enrichment 做成轻量可读索引，而不是藏起侧栏骗过墙钟。

## 闭口层级

- 层级：功能合同
- 本条承诺：概览不为候选表编辑拉全连接 `/tables`；主栏在预算内 `primaryReady` 且主路径落稳不受 enrichment 重扫描绑架；关键角色读结构性不含全量 Skill／Wiki 扫描；侧栏上下文可见范围默认自动 enrichment（主栏就绪后发起、稳定骨架、失败诚实；服务端常态走可失效轻量索引／缓存）；「可访问的表」编辑入口可用且规模档可复测；问数主路径不被打穿。细化如下：  1. Role **概览**不为候选表编辑拉全连接 `/tables`；
  2. 概览**主栏**在预算内 `primaryReady`，且主路径请求落稳不受 enrichment 重扫描绑架；
  3. 详情关键读**结构性**不含全量 Skill／Wiki 扫描；
  4. 侧栏上下文可见范围**默认自动** enrichment：在主栏就绪之后发起，有稳定骨架，失败诚实；服务端 enrichment 读路径以可失效索引／缓存为主态，不得以每次全盘 `loadAllSkillsFresh`＋逐页 Wiki resolve 为常态；
  5. 「可访问的表」编辑入口仍可用；规模档可复测；问数主路径不被打穿。
- 本条出口：SC-01 至 SC-09 在测试台有跑次且判定通过。
- 不在本条出口：REQ-0150；REQ-0131 DOM／batch；REQ-0145；绝对全站基线；客户现场墙钟；新菜单／页内 Tab；可上线；「点击才加载上下文」作为默认成功形态。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不问 Role 概览 | 问数路径不变 | ＝ | SC-07 | — |
| P2 治理方 | 进概览整页卡；或主栏出了侧栏仍拖死交互；再进同一 Role 又全量扫描 | 主栏先可读可交互；侧栏自动补全且不抢首帧；短时再进明显更快 | ↑ | SC-01–06、SC-08、SC-09 | 表编辑推迟加载后，首次切／深链「可访问的表」须 SC-03 预算内就绪 |
| P3 运维方 | 规模档更卡 | 规模档可复测；MCP 可用 | ↑ | SC-01、SC-06、SC-08、SC-09、SC-07 | — |
| P4 管理层 | 不操作该页 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 概览不再为候选表拉全连接 `/tables` | 「可访问的表」仍加载候选；授权摘要仍可读已授权表投影 |
| Skill／Wiki 全量扫描移出关键 GET | 侧栏走第二路径；失败不阻塞身份与授权摘要；不得假计数 |
| enrichment 不得抢主栏首帧 | 侧栏仍**默认自动**加载（可延迟到 `primaryReady` 之后）；禁止把「必须点击才加载」当成深度优化的默认交付 |
| enrichment 常态走轻量索引／缓存 | 写 Skill／Wiki／相关 ACL 后须失效；代理鉴权路径仍可保持 fresh 语义，与管理只读摘要分离 |

## 范围

路由：`/admin/roles/:roleId`（默认与显式 `tab=overview`）。

- **概览挂载／tables**：同 v1.3——概览 `enabled=false`；不得靠 `staleTime` 却在 focus／reconnect 下打出全连接 `/tables`。
- **主栏关键路径**：页头角色标识＋「授权摘要」→ `primaryReady`。关键 `GET /api/admin/roles/:roleId` **不得**同步全量 Skill／Wiki 扫描（SC-04）。
- **侧栏 enrichment（v1.5）**：
  - 「上下文可见范围」默认自动请求第二路径（现行 `GET .../context-access` 或等价）；
  - **调度**：须在主栏首帧提交之后再启用（见 SC-08a／Plan 步骤 8）；**禁止**仅以 `detail` 返回同刻 `enabled=true` 作为唯一门闩（易与 `primaryReady` 测量竞态，并与尚未返回的 authorization-summary 抢事件循环）；
  - **呈现**：加载前／中须有可机判稳定骨架（见 SC-08c）；失败可见且不打倒摘要（E8）；
  - **服务端**：管理只读 enrichment **常态**不得每次 `invalidate`＋全盘扫 Skill并逐页 resolve Wiki。须采用下列之一（Plan 步骤 10 落地）：  
    （a）缓存底层 `contextEntries`／skills 元数据，并带**轻量目录／文件 mtime（或等价）检活**，**加上** WebUI 写路径显式失效，保证外部改盘立即可见；或  
    （b）纯短 TTL（须写明上限），并为 E2E／证据脚本预留 `?fresh=1`（或等价旁路），避免 `contextPolicyVersion` 与 `verify-evidence`／`ask_context_policy_mismatch` 打架。  
    代理鉴权 fresh 要求不因本条被削弱。
- **概览旁路请求归属（v1.5）**：`GET /api/admin/mcp-tools` **不属于**主路径请求集（非 `primaryReady` 必需）。实现宜推迟到「允许的 MCP 工具」tab 才拉取（Plan 步骤 8b）；若概览仍发出，须计入跑次旁路分列，**不得**混入 SC-06 主路径落稳。`GET /api/connections` 允许保留在概览（列表本身），但若计入主路径集须在跑次写明；不得因此掩盖长尾。
- **列表预热（可选加分，写入 Plan；SC 不强制）**：角色列表 hover／聚焦可预取**关键** `GET /roles/:id`（或 summary）；**禁止**在列表滚动／hover 上预取 `context-access`。
- **编辑入口**：同 v1.3（含 deep link 与 SC-03 预算）。
- 导航不改。不改 `navigation.ts` 与 `06-navigation-ia.md`。

## 非目标

- 不改系统概览 `/overview` 或 `/api/diff`（REQ-0150）。
- 不重做 `RoleTableGrants` 虚拟滚动／行权限 templates batch（REQ-0131）。
- 不改角色保存写窗／503 自愈（REQ-0141／REQ-0117 等）。
- 不删除授权摘要；不强迫离开概览才能看已授权表投影。
- 不以 lean（连接 ＜ 8）主张规模通过。
- 不以「点击才加载上下文」作为默认成功形态（可作无障碍降级，不得当主交付）。
- 不把放宽「全部 `/api` 含 enrichment 的旧 SC-06」当成唯一优化手段而不做索引／调度。

## 验收标准

规模前置：本机 Docker **规模档**，连接数 **≥ 8**；不足 → 规模用例 **`BLOCKED`**（不是 FAIL）。正式 Role，概览可开。真实前台 Chrome 1920×1080。浏览器与接口耗时分列。

**术语（可判定）**

- **概览观察窗口**：自进入目标概览 URL 起至用例步骤结束（含 blur→focus／reconnect 探针）；窗口内不得打开会合法触发 `/tables` 的编辑入口。
- **`primaryReady`**：页头角色标识可见，且「授权摘要」标题可见或摘要面板成功／明确空态；主区非整页长时间空白。
- **候选就绪 `candidatesReady`**：同 v1.3。
- **主路径请求集**：概览观察窗口内，为满足 `primaryReady` 所必需的 `/api/*`：**仅**角色关键 GET、`authorization-summary`（或页面实际发出的等价）。`GET /api/connections` 列表本身若在概览发出，跑次须**旁路分列**——默认**不计入**主路径落稳（除非实现声明 connections 为 `primaryReady` 硬依赖并写明理由）。**明确排除**：`.../context-access`（或 enrichment 等价）、`GET /api/admin/mcp-tools`、纯遥测／埋点（如 `ui-usage/page-view`）、用户切到表编辑后才发出的 `/tables`。
- **主路径落稳墙钟**：自导航／点击起，到主路径请求集全部结束后再连续 **300ms** 无新的**主路径集内**请求。与 `primaryReady`、enrichment、旁路请求分列。
- **`enrichmentReady`**（去文案耦合）：骨架节点（约定 `data-testid="role-context-access-skeleton"` 或等价）已消失，且结果节点（`role-context-access`）、合法空态或错误态（`role-context-access-error`）之一可见。**禁止**以特定中文加载文案（如「正在加载…」／「加载中…」）作为唯一判定。

**SC（v1.5）**

- SC-01：硬进／冷进概览 ≥10 次，`primaryReady` p50 ≤ **500ms**。接口另列。
- SC-02：概览观察窗口内 **0** 次 `GET /api/connections/*/tables`；须 HAR；至少一次 blur→focus（或等价），focus 后仍为 0。
- SC-03：（a）SPA 概览→「可访问的表」；（b）deep link `?tab=tables`；各 ≥5 次，`candidatesReady` p50 ≤ **1200ms**；无永久加载死锁。
- SC-04：**结构性不可豁免**：关键角色读不在 handler 内同步全量 Skill／Wiki 扫描；**且**该请求 p50 ≤ **300ms**（≥10 次）。仅延迟达标＝FAIL。
- SC-05：授权摘要与同世代 authorization-summary（或等价）一致可用；失败页内可见。
- SC-06（**主路径落稳**）：列表→同一概览 ≥10 次；每次满足 SC-02（focus 至少覆盖 2 次）；**主路径落稳墙钟** p50 ≤ **900ms**（定义见上；v1.5 为 800ms。2026-12-08 委托人批准 S5，接受 r3 实测 p50=836／p95=909／max=918，未新跑，门槛改为 900ms）。跑次**必须**分列记录主路径落稳的 **p50／p95／max** 及各轮样本，并对 p95／max 尖峰写明归因（冷路径／争用／旁路等）；不得只报 p50 掩盖长尾。p95／max 不另设硬门。enrichment、`mcp-tools`、纯遥测不得计入主路径落稳。禁止「仅改口径、零改动实现」却对 r1 已知长尾不做说明。
- SC-07：一次已授权纯 MCP 问数成功（冒烟；非问数性能基线）。
- SC-08（**enrichment 体验**）：同批列表→概览 ≥10 次（可与 SC-06 同窗）。须同时满足：  
  （a）**调度（仅对实际发出网络请求的轮次）**：该轮若发出 `context-access`（或等价），其请求**开始**不早于该次 `primaryReady`（允许 ≤50ms 测量误差）。命中前端查询缓存、**0 次**网络请求的轮次**不**适用本款 start 断言，但仍须满足（b）（c）（d）的就绪／骨架语义（瞬时就绪算通过（d））。  
  （b）**自动**：默认路径会自动 enrichment（「仅点击加载」＝本 SC FAIL）；允许前端 `staleTime` 等短时内存缓存。  
  （c）**骨架**：自挂载至 `enrichmentReady` 之间，须曾可见带**固定占位高度**的骨架节点（`data-testid="role-context-access-skeleton"` 或等价）；不得无占位空白猛跳成最终块。瞬时缓存命中导致骨架不可观测时，须在跑次注明「FE cache hit／骨架跳过」且（d）瞬时就绪。  
  （d）**就绪**：对发出请求的轮次，`enrichmentReady − primaryReady` p50 ≤ **700ms**；对 FE 缓存命中轮次，`enrichmentReady` 须在 `primaryReady` 后立即可达（跑次记录）。失败走诚实错误且不打倒摘要。  
  服务端须有可复核证据表明 enrichment **非常态**全盘 fresh 扫描（代码路径／mtime 检活／`?fresh=1`／单测至少一种；写后失效与外部改盘可见性见范围条款）。
- SC-09（**短时再进，两层命中**）：不得靠关闭自动 enrichment 达标；不得为凑网络样本而拆除合理的前端 `staleTime`。分两臂，**都必做**：  
  （A）**前端缓存臂（更优达标）**：同一 Role 冷进一次后 **30s 内** SPA 再进 ≥5 次；若轮次 **0** 次 `context-access` 网络请求且 `enrichmentReady` 瞬时就绪 → **直接 PASS**（记录 FE cache hit）。若仍发出请求，则该臂改按（B）的接口耗时门槛判定。  
  （B）**服务端索引／缓存臂**：验证服务端命中，须用下列之一取得**真实网络样本**（≥5 次）：冷进 Role A 后 30s 内改进 **Role B**；或硬刷新／清除前端查询缓存后再进同一 Role。`context-access` 接口耗时 p50 ≤ 该臂冷进对照 p50 的 **70%**，或 p50 ≤ **150ms**。

## 核心流程（伪代码）

```text
打开 /admin/roles/:roleId?tab=overview:
  关键 GET := 角色身份与概览关键载荷
    禁止在关键 handler 内全量 loadAllSkills / listContextInventory
  并行 authorization-summary
  connection-tables: enabled=false（概览）
  mcp-tools: 宜推迟到 tools tab（非主路径）
  primaryReady := 页头角色标识 + 授权摘要标题／面板可见
  // v1.5 调度：首帧提交后（rAF／idle）或 summary 就绪后再启用；禁止仅 detail 同刻
  after firstPaintCommitted (and preferably summary settled):
    侧栏骨架节点可见（固定占位高度）
    GET context-access（mtime 检活 inventory 或短 TTL；?fresh=1 旁路可选）
    enrichmentReady := 骨架消失 + 结果／空态／错误态可见

概览观察窗口:
  assert 0 × /tables（含 focus）
  主路径落稳 := 仅 critical GET + authorization-summary（+300ms）
  旁路分列: connections／mcp-tools／page-view／context-access
  SC-09A: 同 Role 30s SPA 再进允许 FE cache（0 请求＝更优）
  SC-09B: Role B 或硬刷新／清 FE 缓存 验服务端命中
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

「角色权限」「概览」「可访问的表」「授权摘要」「上下文可见范围」沿用既有文案。enrichment、inventory、fan-out 为实现用语，不进入用户可见新概念。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/10-components-button.md`

### What This Change Follows

Role 详情既有 Tab／页头／授权摘要布局不变。侧栏 enrichment 加载／错误／成功沿用既有状态模式；骨架占位不新造卡片体系。

### Exceptions (If Any)

无。

### Follow-up Needed

无。

## 交互合同

- 路由：/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：进入默认概览时尽快看到角色身份与授权摘要并可交互；侧栏上下文范围自动补全且不抢首帧；需要时再进「可访问的表」。
- 状态：首访：页头与 Tab 可见，摘要加载或已有内容；空：无摘要前不展示假授权；加载：摘要与侧栏 enrichment 分态；错误：分面板写明；0 条：沿用空态；成功：摘要＋侧栏计数；部分：enrichment 失败时摘要仍成功
- 主动作：页头既有最多一个 primary；本条不做第二个 primary
- 决定信息：角色标识、授权摘要要点；侧栏 Wiki／Skill 可见范围为辅助；编辑表走「可访问的表」
- 术语：已登记（沿用既有文案，本条不新增用户可见概念）
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定（错误与成功、空与成功分面板呈现）

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜页头｜打开后可见角色标识与返回「角色权限」（默认概览）
- E2｜/admin/roles/:roleId｜主动作｜页头｜既有最多一个 primary
- E3｜/admin/roles/:roleId｜空｜授权摘要｜尚无摘要结果前不展示假授权
- E4｜/admin/roles/:roleId｜加载｜授权摘要｜摘要未返回时显示加载
- E5｜/admin/roles/:roleId｜错误｜授权摘要｜失败写明原因
- E6｜/admin/roles/:roleId｜0 条｜授权摘要｜无表／无工具授权时沿用空态
- E7｜/admin/roles/:roleId｜成功｜授权摘要｜与 authorization-summary 一致
- E8｜/admin/roles/:roleId｜部分｜上下文可见范围｜enrichment 失败不打倒摘要
- E9｜/admin/roles/:roleId｜编辑入口｜可访问的表｜切 tab／deep link 后候选预算内就绪
- E10｜/admin/roles/:roleId｜决定信息｜页头＋摘要｜可见角色标识与授权要点
- E11｜/admin/roles/:roleId｜加载（enrichment）｜上下文可见范围｜enrichmentReady 前可见 `role-context-access-skeleton`（或等价）固定高度占位（v1.5）
- E12｜/admin/roles/:roleId｜成功（enrichment）｜上下文可见范围｜自动 enrichment 后 `role-context-access`（或空／错态）可见（v1.5）

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
