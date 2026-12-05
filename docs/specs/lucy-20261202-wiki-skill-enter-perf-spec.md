# 业务 Wiki／业务 Skill 进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | 业务 Wiki／业务 Skill 进入性能 |
| 文档类型 | Spec |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 浏览器／Playwright 实测：`/skills` SPA 10 次 ready p50≈156ms／api 10/10 必发；硬刷新 max≈16.7s；`CACHE_TTL_MS=2000`。`/wiki` SPA 10 次 ready p50≈602ms／api≈573ms／≈200KB／502 页；无列表 TTL；`listWiki`∥`listWikiDirectories` 双扫。同族 [REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md)／[REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md)／[REQ-0159](../backlog/entries/REQ-0159-admin-usage-enter-perf.md)；复核 nits（Architecture／伪代码 TTL、SC-09↔WSE-09）；委托人明示「授权定稿」 |
| 适用范围 | 功能合同终稿。委托人 2026-12-02 明示「授权定稿」；开发授权未获得。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-wiki-skill-enter-perf-spec.md |
| 稳定 ID | REQ-0160 |
| 台账号 | 无 |
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收（2026-12-05）。实现已落地并过最小相关单测＋ typecheck／lint；Docker 规模档重建后 UAT **PASS**（[wse-r1](../qa/uat/suites/wiki-skill-enter-perf/runs/2026-12-02-cursor-wse-r1.md)，WSE-01–11）。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 开发授权已发生（本轮范围：运行代码＋单测＋typecheck／lint；禁止 Docker 重建／跑 UAT／步骤 6／改导航／删 access·validation 装快） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-02 初稿：冻结 `/wiki`＋`/skills` 联合进入预算、暖进入 staleTime、Wiki 消双扫＋有界缓存、Skill TTL 对齐；登记规模档基线；补齐交互合同（`/wiki、/skills`、E1–E18、Q6）与 Wiki ACL 写失效点（`mutateWikiAccessUnlocked`）。仅起草。 |
| v1.0 | 2026-12-02 委托人明示「授权定稿」；吸收复核 nits（Skill TTL 冻结 60_000、SC-09 与 ACL／上传对齐）。开发授权未获得。 |
| S3 | 2026-12-02 开发授权发生（本轮范围：代码＋单测＋typecheck／lint）。实现落地：Wiki 单扫＋盘面 summaries 缓存（TTL 60s，写／ACL 路径失效）、Skill TTL=60_000、前端 staleTime=60_000。未 Docker 重建；UAT NOT RUN；≠ 可上线 |
| S3-r2 | 2026-12-02 二轮 code review 修复：single-flight 合并＋generation 防脏回填（wiki／skills 两缓存）、rename preview 改回写前直扫不读列表缓存、目录删除无条件失效、wiki 缓存容量上限 64；补 upload／move／restore／rename／删目录失效与前端过期重拉单测。未 Docker 重建；UAT NOT RUN；≠ 可上线 |
| UAT | 2026-12-02 规模档 Docker 重建后 UAT PASS（wse-r1，WSE-01–11）。开发台仍 S3；≠ 功能合同收口；≠ 可上线 |

## 背景

业务 Wiki（`/wiki`）与业务 Skill（`/skills`）同属「业务上下文」治理列表。两端前端均用 React Query 默认 `staleTime=0`：每次挂载都 refetch 全量列表。Skill 服务端仅有 **2s** 内存 TTL，离开再进几乎必 miss；Wiki 列表读路径**无 TTL**，且一次 `GET /api/wiki` 内 `listWiki` 与 `listWikiDirectories` **并行各调用一次** `readWikiSummaries`（同请求双扫）。规模水位下 Wiki≥300、Skill≥100；实测 demo 约 502／127，Wiki 单次进入常稳定在 **0.5–1s**，Skill 多数更快但尖刺可达数秒至十余秒。

本条把「进入业务 Wiki／业务 Skill 列表并可继续治理」做成可打假的功能合同；两页**联合验收**，不得只验其一。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 Docker **规模档**（Wiki≥300、Skill≥100，`uat:scale-baseline` 退出 0）下，管理员硬进或侧栏进入 `/wiki` 与 `/skills` 后，可在合同预算内看到列表 primaryReady；同会话暖进入亚秒级；Wiki 同请求不得双扫 summaries；Skill／Wiki 列表读缓存与前端 staleTime 对齐且写路径可失效；合法治理与问数／MCP 上下文主路径仍可用。
- 本条出口：SC-01 至 SC-11 在测试台有跑次且判定通过。
- 不在本条出口：改写 Wiki ACL／Skill `roles_allowed` 语义；删除规模造数；导航增删或改名；把 lean 冒充规模通过；去掉列表行 `access`／validation 字段却不修订 Spec 193／Skill 列表合同；MCP 问数热路径门禁（P1-78）。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 治理方连点 Wiki／Skill 时全量扫盘占事件循环，间接拖慢同进程问数 | 暖进入跳过强制全量 refetch；有界缓存降低尖刺 | ↑ | SC-01、SC-03、SC-10、SC-11 | — |
| P2 治理方 | 每次进 Wiki 稳卡约 0.5–1s；进 Skill 常 refetch，偶发数秒 | 暖进入亚秒；冷进不劣于基线；两页均可打开详情 | ↑ | SC-01–SC-08、SC-09 | 若短 TTL 导致刚保存的文／Skill 未立刻进列表：TTL／staleTime≤60s；保存／上传后须失效或离开超窗再进刷新（SC-09） |
| P3 运维方 | 排查业务上下文时进页慢 | 暖进入可用；并发不打挂 health | ↑ | SC-01、SC-03、SC-10 | — |
| P4 管理层 | 不操作该页 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 暖路径跳过强制全量 refetch | 冷路径与缓存未命中仍真实扫盘；合法用户仍能打开两页并进入详情／编辑 |
| 前端 staleTime 内不主动 refetch | 超过 staleTime、显式刷新、或写成功失效后仍会更新；不得永远钉死旧列表 |
| Wiki 列表有界缓存 | 写／上传／目录变更／ACL 变更须失效；详情与 raw 读路径仍按既有合同 |
| Skill 列表 TTL 拉长 | 写／删除／reload 仍 `invalidateSkillsCache`；授权路径 `loadAllSkillsFresh` 仍可读盘 |

## 范围

- 路由：`/wiki`；`/skills`（含 `?key=`／`?skill=`／`?domain=`／`?new=` 深链，进入性能以列表 primaryReady 为准）。
- 接口（进入列表消费）：
  - `GET /api/wiki`（pages＋directories＋`role_channel_version`）
  - `GET /api/skills?includeContent=false`（治理摘要列表）
- 完成形态（冻结）：
  1. **前端** `WikiEditor` 的 `queryKeys.wiki`、`SkillList` 的 `queryKeys.skills`：`staleTime` ≥ **60_000** ms 且为有限值（建议 `60_000` ms，禁止 `Infinity`）；可保留既有缓存展示；**禁止**仅靠骨架屏而仍每次强制全量 refetch 冒充完成。
  2. **Wiki 服务端**：单次 `GET /api/wiki` 内 `readWikiSummaries`（或等价全量扫盘）**至多 1 次**；`listWikiDirectories` 须复用同次 summaries／pages，不得并行二次全扫。进程内仅缓存盘面 summaries（按 `projectRoot` 隔离，TTL ≤ **60_000** ms），`access` 仍按现行 `loadWikiAccessConfigSnapshot` 与 pending holds 计算；正文写／上传／删除／移动／版本恢复／目录变更及单条或批量 ACL 变更（含 `mutateWikiAccessUnlocked`）均须失效。
  3. **Skill 服务端**：`loadAllSkills` 列表缓存 TTL 设为 **60_000** ms（满足 ≤60s 上限纪律且与前端 `staleTime` 对齐）；既有写路径 `invalidateSkillsCache` 与授权热路径 `loadAllSkillsFresh` 保留。`includeContent=false` 仍不得回传正文 `content`／`raw`。
  4. **授权语义守恒**：Wiki 列表行仍携带 Spec 193 要求的 `access` 聚合；Skill 列表仍可带 `validation` 摘要。本条不批准「删字段装快」。
  5. **导航不改**。
- Wiki／Skill 编辑、版本、上传、MCP Resource URI 语义不改，只约束进入时延与列表读路径。

## 非目标

- 不以清空 UAT Wiki／Skill／改 lean 冒充变快。
- 不重写 Wiki 编辑器／Skill 工作台交互或 Markdown 预览性能（另案）。
- 不新增一级／二级菜单。
- 不把「只加前端 skeleton、后端仍每次双扫或 2s TTL」写成完成。
- 不要求本条把冷启动压到亚秒（冷启动防回归见 SC-05／SC-06；暖进入是主承诺）。

## 验收标准

规模档前置：`npm run uat:scale-baseline` 退出 0，且 **Wiki≥300、Skill≥100**。视口 1920×1080。浏览器与 API 耗时分列。**两页联合取证**。

登记基线（优化前，2026-12-02 本机 demo 实测，供防回归；开跑时以规模档为准复测）：

- `/skills` SPA（离开≥2.7s 再进）10 次：ready **p50≈156／p90≈780／max≈932 ms**；api **10/10**，p50≈129／max≈907；≈75 KB／≈127 条。
- `/skills` 硬刷新：ready **max≈16773 ms**（尖刺）。
- `/wiki` SPA 10 次：ready **p50≈602／max≈953 ms**；api **10/10**，p50≈573／max≈925；≈200 KB／≈502 页。
- `/wiki` 硬刷新：ready **p50≈763／max≈1141 ms**；api p50≈701。
- `/api/wiki` 连打与间隔均 ≈500–800 ms（无列表暖缓存）。

**primaryReady（Skill，冻结）**：

- `h1`／页头含「业务 Skill」；且
- `[data-testid=skills-page]` 可见；且
- `[data-testid=skills-workbench]` 可见，或合法空态／错误态已诚实展示；且
- 正文不以仅「正在加载业务 Skill」占满主区而无工作台／空／错结构。

**primaryReady（Wiki，冻结）**：

- 页头／主导航当前项体现「业务 Wiki」；且
- `[data-testid=wiki-layout]`、`[data-testid=wiki-sidebar]` 与 `[data-testid=wiki-body]` 可见，目录树或文档列表主区可读（含合法空目录／空文档）；且
- 正文不以仅「正在加载」类文案占满主区而无树／列表／空／错结构。

- SC-01（暖进入·Skill）：同会话先完成一次成功进入 `/skills` 后，在 staleTime 内离开（如 `/wiki` 或 `/overview`）再进 `/skills` ≥5 次：浏览器至 Skill **primaryReady** wall **p50 ≤ 800ms**。
- SC-02（暖网络·Skill）：SC-01 同窗口内满足下列**之一**即可，且须附可复查证据：
  1. 该次进入对 `/api/skills`（含 query）的请求合计：**0 条**；或
  2. 若仍发起，则**每一条**在 **300ms** 内完成。  
  **取证形态**：路径 (1) Network 导出／录屏；路径 (2) Resource Timing／wall。口头／CR 不算。
- SC-03（暖进入·Wiki）：同会话先完成一次成功进入 `/wiki` 后，在 staleTime 内离开再进 `/wiki` ≥5 次：浏览器至 Wiki **primaryReady** wall **p50 ≤ 800ms**。
- SC-04（暖网络·Wiki）：SC-03 同窗口内满足下列**之一**即可，且须留证：
  1. 对精确路径 `/api/wiki`（不含 `/api/wiki/...` 子资源）请求合计：**0 条**；或
  2. 若仍发起，则每一条 **≤300ms**。
- SC-05（冷启动防回归·Skill）：强制列表缓存未命中的单次进入：`GET /api/skills?includeContent=false` wall **p50 ≤ 2000ms**（≥5 次，可去掉一次进程冷启动）；浏览器 Skill primaryReady **p50 ≤ 2500ms**；不得靠 lean／删 Skill 达标。
- SC-06（冷启动防回归·Wiki）：强制列表缓存未命中的单次进入：`GET /api/wiki` wall **p50 ≤ 2000ms**（≥5）；浏览器 Wiki primaryReady **p50 ≤ 2500ms**；不得靠 lean／删 Wiki 达标。
- SC-07（Wiki 同请求单扫）：自动化或可复查探针证明：单次成功 `GET /api/wiki` 处理路径上全量 `readWikiSummaries`（或等价 walk+read 全量）**调用次数＝1**；目录列表复用同次结果。仅靠「感觉快了」不算。
- SC-08（缓存上界）：服务端 Wiki／Skill 列表读缓存 TTL **≤ 60_000** ms（Skill 默认 60_000 ms）；前端两页 `staleTime` ≥ 60_000 ms 且为有限值（禁止 `Infinity`／永不过期冒充完成）。
- SC-09（写后仍新鲜）：在 Wiki 正文保存／上传／删除／移动／版本恢复／目录变更、单条或批量 ACL 变更（含经 `mutateWikiAccessUnlocked`），或 Skill 保存／创建／删除／reload 成功后，同会话再进对应列表须看到新版本／新条目／新权限摘要，或在 staleTime 外自动刷新；不得永久钉死写前快照。
- SC-10（存活）：在缓存未命中条件下，同进程并发 **5** 次 `/api/wiki` 与 **5** 次 `/api/skills?includeContent=false`（可分两波）：随后 `GET /api/health` 连续 3 次 200，且容器 Health＝healthy。
- SC-11：一次已授权 MCP 问数成功；一次已授权 Agent 可见范围内的 Wiki 或 Skill 资源／工具读成功（按现网可见面）；主导航「业务 Wiki」「业务 Skill」入口仍可达。

## 核心流程（伪代码）

```text
# Frontend
useQuery({ queryKey: queryKeys.wiki,   queryFn: GET /api/wiki,                      staleTime ≥ 60_000 })
useQuery({ queryKey: queryKeys.skills, queryFn: GET /api/skills?includeContent=false, staleTime ≥ 60_000 })

# GET /api/wiki
snapshot = loadWikiAccessConfigSnapshot(projectRoot)   # once
summaries = readWikiSummariesCached(projectRoot)       # ≤1 full scan per request; TTL ≤ 60s
pages = attachAccess(summaries, snapshot)
directories = deriveDirectories(summaries, metadata)   # NO second readWikiSummaries
return { pages, directories, role_channel_version }

# GET /api/skills?includeContent=false
skills = loadAllSkills()   # CACHE_TTL_MS = 60_000; writers invalidate
return summaries without content/raw
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

业务 Wiki、业务 Skill、领域、目录 沿用已登记词。缓存／staleTime／TTL 为内部工程用语，不进用户文案。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用现有 Wiki 工作台与 Skill 工作台页头、树／列表、空／错／加载态。不新造 primary。

### Exceptions (If Any)

无。

### Follow-up Needed

无。不改导航 IA。

## 交互合同

- 路由：/wiki、/skills
- 基准页：/admin/agents
- 一件事：打开业务 Wiki／业务 Skill 列表尽快可读，并可继续打开详情或编辑入口。
- 状态：首访：页头可见，主区加载或出树／列表；空：既有空目录／无 Skill；加载：既有「正在加载」类提示；错误：既有可读失败；0 条：筛选无匹配时沿用既有空文案；成功：树／列表或 Skill 工作台可见；部分：允许部分目录或域展开、其余折叠
- 主动作：不做新 primary；新建／上传 Wiki 与新建 Skill 保持现行
- 决定信息：目录／文档键与访问权限摘要，或 Skill 域、名称、状态与校验结果
- 术语：业务 Wiki／业务 Skill 已登记
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定；加载与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/wiki｜首访｜页头｜打开后可见「业务 Wiki」标题与既有操作区
- E2｜/wiki｜空｜主区｜无文档或空目录时沿用既有空态，目录栏与导航保留
- E3｜/wiki｜加载｜主区｜列表未就绪时诚实加载提示，不假装已有全量目录
- E4｜/wiki｜错误｜主区｜列表加载失败时既有可读错误提示展示
- E5｜/wiki｜0 条｜主区｜访问权限筛选无匹配文档时沿用既有空文案，筛选控件保留
- E6｜/wiki｜成功｜主区｜目录栏与文档列表／阅读工作区可见，可点进详情或编辑
- E7｜/wiki｜部分｜目录栏｜允许当前目录展开、其余目录折叠，结构清晰可读
- E8｜/wiki｜主动作｜页头｜既有上传 Markdown／新建文档／编辑入口可达，不新增 primary
- E9｜/wiki｜决定信息｜列表与目录栏｜展示目录路径、文档键与访问权限状态摘要
- E10｜/skills｜首访｜页头｜打开后可见「业务 Skill」标题与面包屑
- E11｜/skills｜空｜主区｜当前治理范围无 Skill 时沿用既有空态（`skills-empty`），新建入口保留
- E12｜/skills｜加载｜主区｜未就绪时诚实展示「正在加载业务 Skill…」
- E13｜/skills｜错误｜主区｜加载失败时展示 `skills-error` 可读错误提示
- E14｜/skills｜0 条｜主区｜搜索或状态／校验筛选无匹配时展示既有无匹配空态与清除筛选入口
- E15｜/skills｜成功｜主区｜`skills-workbench` 可见，左侧域树与治理总览表可读可点进详情
- E16｜/skills｜部分｜左侧域树｜允许部分领域展开、其余折叠并显示各域计数
- E17｜/skills｜主动作｜页头｜既有「新建 Skill」入口可达，不新增 primary
- E18｜/skills｜决定信息｜治理总览表｜展示 Skill 名称、域、状态、版本、负责人与校验结果

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求：[REQ-0160](../backlog/entries/REQ-0160-wiki-skill-enter-perf.md)
- Plan：[lucy-20261202-wiki-skill-enter-perf-plan.md](../plans/lucy-20261202-wiki-skill-enter-perf-plan.md)
- UAT：[UAT-SUITE-WIKI-SKILL-ENTER-PERF](../qa/uat/suites/wiki-skill-enter-perf/suite.md)
