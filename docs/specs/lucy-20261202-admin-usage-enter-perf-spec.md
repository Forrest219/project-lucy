# 使用概况进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | 使用概况进入性能 |
| 文档类型 | Spec |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 浏览器双 Tab 联合计时（数据访问 avg≈3417ms；界面使用 avg≈21ms）；governance agents ≈204KB／508 行；QueryClient staleTime=0；对审 v0.1–v0.3；委托人 2026-12-02 明示「确认定稿」 |
| 适用范围 | 功能合同终稿。委托人 2026-12-02 明示「确认定稿」；委托人 2026-12-04 明示「授权开发落地」。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-admin-usage-enter-perf-spec.md |
| 稳定 ID | REQ-0159 |
| 台账号 | — |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口（2026-12-06，[收口记录](../reviews/2026-12-06-req0159-s5-closure-record.md)）。开发授权已获得（2026-12-04）；规模档测试台 **PASS**（[uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)：UEP-01–10 全绿，冷 miss 网络 p50=1506ms／浏览器 p50=1427ms；digest D）。B 档 `target-10k` 复验另见 REQ-0187 |
| 授权边界 | 功能合同已收口（S5）；后续变动须另获授权 |
| 关联 Plan | [lucy-20261202-admin-usage-enter-perf-plan.md](../plans/lucy-20261202-admin-usage-enter-perf-plan.md) |
| 关联 UAT | [UAT-SUITE-ADMIN-USAGE-ENTER-PERF](../qa/uat/suites/admin-usage-enter-perf/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-02 初稿：默认数据访问三接口 + 界面使用联合取证；前端 staleTime；agents TopN。仅起草。 |
| v0.2 | 2026-12-02 **对审吸收**：primaryReady 绑定 `governance-stats-time`≠未知 + 指标卡非首帧 unavailable；agents 排行投影**跳过** p95／topDenied；overview／agents／tokens **短 TTL≤60s + 进程内 single-flight** + 同窗避免重复 `readAccessConfig`；**删除**「可将默认改为 TopN」松口（无参保持全量，兼容 Spec 189）；冷路径 miss 预算收紧；SC-07／UEP-07 写清换窗顺序。 |
| v0.3 | 2026-12-02 **复核修订**：primaryReady 第 4 条对齐 `MetricCard`（`ok` 时不渲染 `data-metric-state`，断言改为「不为 unavailable／属性缺省即 ok」）；Spec 189 死链改为 `webui/docs/189-usage-metrics-truthfulness-and-cross-page-consistency-spec.md`；Plan／UEP-05 补冷 miss 分列测量与 TTL 过期复现。 |
| v1.0 | 2026-12-02 委托人明示「确认定稿」；设计冻结为实施基线（S2）。开发授权未获得。 |
| v1.0+auth | 2026-12-04 委托人明示「授权开发落地」→ **S3**；续作 overview／tokens 冷路径（UEP-05）。测试台仍 FAIL；≠ 可上线。 |
| v1.0+S4 | 2026-12-05 委托人明示「推进到 S4 即可」→ **S4｜实现已落地／待验收**。测试台仍 FAIL；≠ 功能合同收口；≠ 可上线。 |
| v1.0+S4+uat | 2026-12-06 测试台重验 **PASS**（[uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)）。阶段仍 **S4**（未升 S5）；≠ 功能合同收口；≠ 可上线。 |
| v1.0（S5） | 2026-12-06 依据 `uep-r2` 规模档 UAT PASS 跑次与 SC-01–SC-10 核验补齐[收口记录](../reviews/2026-12-06-req0159-s5-closure-record.md)，推进至 **S5**。 |

## 背景

`/admin/usage` 同菜单双 Tab：默认「数据访问」并行 `GET /api/admin/governance/{overview,agents,tokens}`；`?view=interface` 为「界面使用」`GET /api/admin/ui-usage/overview`。2026-12-02 demo（`demo_admin`，约 508 Agent／204 Token）实测：

| 入口 | Network p50（主查询） | 浏览器 p50（primaryReady） | 说明 |
|---|---|---|---|
| 数据访问冷进 | ~3.3–3.5 s（agents ~3.3–4.1 s） | ~3.4 s | 主慢点；agents ~204 KB 全量 |
| 界面使用冷进 | ~17–21 ms | ~数十 ms 量级 | 非主慢点；须同套件联测防回归 |
| SPA 暖切页（RQ 已缓存） | 0 请求时可 <100 ms | 易误判「已优化」 | 须强制刷新或清缓存再计冷路径 |

根因（v0.2 冻结，源码核对）：

1. **前端**：`App.tsx` `new QueryClient()` 默认 `staleTime=0`；离开再进强制重拉。`GovernanceOverview` 四个 `useQuery` 均未设 `staleTime`。
2. **传输**：`governance/agents` 返回全部配置 Agent；页内 `RANK_LIMIT=10` 且**不消费** `p95LatencyMs`／`topDeniedReason`／`denied`／`errors`。
3. **服务端阻塞（v0.1 漏写）**：agents 在打包前并行 `queryAgentP95LatencyMs`（按活跃用户循环同步 SQLite，典型 N+1）与 `queryAgentTopDeniedReasons`；overview 同步多路聚合（含 `json_each`／daily-question-kpi）；tokens 的 `queryTokenLastUsedMap()` 无时间窗全表扫；三接口各自 `readAccessConfig()` 重复解析 access.yaml。Node 主线程被 better-sqlite3 同步查询占满时，同进程 `/api/health` 可抖动。
4. **primaryReady 假阳性（v0.1 缺陷）**：数据访问 Tab **无** loading-only 壳；首帧即渲染 h1、已选中 access Tab、`.pl-metric-grid`（MetricCard `data-metric-state="unavailable"`＋「—」）与空排行「近 7 天暂无调用」。按 v0.1「grid／排行且非 loading 壳」在 t≈0 即假 ready，SC／UEP 计时失效；亦违反 E3「未就绪时诚实 loading」。

同族对标：[REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md) 已冻结服务端短 TTL + 进程内 single-flight。本条 v0.2 对齐该抓手，不限于响应末尾 `slice`。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 Docker **规模档**（配置 Agent ≥ 500）下，同菜单「数据访问／界面使用」暖进入可达 Spec 预算；使用概况对 agents 只拉排行投影且跳过无用 N+1；overview／agents／tokens 短 TTL＋single-flight 不因同键并发打挂 health；无参 agents 全量守恒；primaryReady 可打假；冷 miss 相对基线实质下降。
- 本条出口：SC-01 至 SC-10 在测试台有跑次且判定通过。
- 不在本条出口：改统计口径；删除规模造数；导航增删；把无参 agents 改为默认 TopN；仅靠前端 staleTime／skeleton 宣称完成；MCP 问数热路径门禁（P1-78）。
- 上线关系：本条收口不表示可上线。

## 目标

1. **主路径（SPA 暖切页）**：同会话内离开 `/admin/usage` 再进默认「数据访问」，在前端缓存未过期且时间窗未变时，**零** governance 三接口重打，浏览器 primaryReady **p50 ≤ 300 ms**（SC-02）。
2. **冷路径（防回归 + 服务端加速）**：强制刷新或清 RQ 后，在服务端缓存未命中时：三接口网络墙钟 **p50 ≤ 2.5 s**、浏览器 primaryReady **p50 ≤ 3.0 s**（SC-05；相对基线 ~3.4 s 须实质下降，禁止「仅靠前端 stale 宣称完成」）。服务端命中后同窗重复冷刷新应明显快于 miss（Plan 记录命中样本）。
3. **载荷与 CPU**：使用概况「数据访问」对 agents 必须走显式排行投影（`limit` 与／或 `projection=rank`），响应 ≤ TopN、体积相对全量下降 ≥ 80%；该投影路径**禁止**执行 `queryAgentP95LatencyMs` 与 `queryAgentTopDeniedReasons`。
4. **并发保护**：overview／agents／tokens 进程内 short TTL（≤60s）+ single-flight；同窗缓存键共享或避免重复 `readAccessConfig`；SC-08 五组并发不得打挂 `/api/health`。
5. **界面使用不回归**：冷进 Network p50 ≤ 200 ms；切 Tab 不得误打 access 三接口（或暖切 0 请求）。
6. **口径守恒**：无参 `GET .../agents?hours=` **保持全量**（Spec 189／跨页对账）；不改统计公式、不删规模 Agent。

## 非目标

- 不删除／合并 demo 规模 Agent；不为性能改 ACL／审计语义。
- 不改导航 IA、路由、默认 Tab（仍为数据访问）、页内 Tab 文案。
- 不改「界面使用」产品口径；不重做使用概况信息架构。
- 不把本条做成通用 QueryClient 全局策略（可只覆盖本页四条 query）。
- 不把无参 `/governance/agents` 默认改为 TopN。

## 受影响画像

| 画像 | 体验 | 说明 | 补偿 |
|---|---|---|---|
| 问数方 | ＝ | 不改问数主路径 | — |
| 治理方 | ↑ | 使用概况进入更快；暖切少闪 | — |
| 运维方 | ↑ | agents TopN＋跳过无用 N+1；TTL＋single-flight 降低打满事件循环风险 | 排障仍可用无参全量 agents／拉长窗；缓存 TTL 短 |
| 管理层 | ＝ | 无新导航／口径变更 | — |

无 `↓`。第一性原理：合法管理员仍可达使用概况两 Tab；失败时既有错误／空态；无参全量 agents 保留给跨页对账与排障。

## 范围

1. **后端 `GET /api/admin/governance/agents`**
   - **无参（或无 `limit`／无 `projection=rank`）**：保持**全量**配置 Agent 列表与既有字段（含 p95／topDenied 等现网字段），兼容 [Spec 189](../../webui/docs/189-usage-metrics-truthfulness-and-cross-page-consistency-spec.md) 与 `usage-governance`／`usage-metrics-cross-page` 测试。**禁止**将默认改为 TopN。
   - **显式排行投影**：`limit`（1–50，使用概况用 10）且／或 `projection=rank` 时：只返回排行所需字段与 TopN 行；**必须跳过** `queryAgentP95LatencyMs` 与 `queryAgentTopDeniedReasons`（前端排行不消费）；排序键仍为窗口内 calls（同现网）。
2. **后端 overview／agents／tokens 共用保护**（对标 REQ-0154）：每个接口（或同 `hours`+投影键）**短 TTL 缓存 ≤60s** + **进程内 single-flight**；同一次缓存填充避免三接口重复完整解析 `access.yaml`（允许共享只读快照或合并 inflight）。TTL 与键设计写进 Plan；不持久化到磁盘。
3. **前端 `GovernanceOverview.tsx`**：四条 `useQuery` `staleTime ≥ 60_000`；数据访问三查询仅在 access 视图 `enabled`；界面使用仅在 interface 视图 `enabled`；agents 请求**必须**带排行投影参数。
4. **诚实加载（E3）**：`statsReady===false`（三接口尚未均 `isSuccess`）时，数据访问主区不得把首帧 unavailable／空排行「暂无调用」呈现为最终态；须可见 loading（可复用／新增 testid，Plan 定稿），直至 `governance-stats-time` 离开「统计时间：未知」。
5. **测试**：API 断言投影跳过重字段／体积；无参全量回归；缓存／single-flight 行为（单测或集成）；前端 stale／enabled；UAT 双 Tab＋Network。
6. **文档**：本 Spec／Plan／UAT／需求池／测试台索引与本条一致。

## 不在范围

- Helm／客户拓扑；改 audit 事件语义；为性能改 MetricCard 产品文案口径（加载态除外）；移动窄屏。

## 完成标准

| ID | 标准 | 验证 |
|---|---|---|
| SC-01 | 冷进默认「数据访问」：浏览器 primaryReady（v0.3 定义）与 Network 墙钟可复现记录 | UEP-01 |
| SC-02 | SPA：访问其它 admin 页 ≥2s 再回 `/admin/usage`（同窗），governance 三接口 **0 请求**，浏览器 p50 ≤ 300 ms | UEP-02 |
| SC-03 | 使用概况发起的 agents URL 含排行投影；响应行数 ≤10；相对无参全量体积下降 ≥80%；响应**不含**依赖 p95／topDenied 查询才有的重字段（或字段恒空且服务端未跑该两查询——以服务端探针／单测为准） | UEP-03＋API |
| SC-04 | 冷进 `?view=interface`：ui-usage Network p50 ≤ 200 ms；不出现对 access 三路径的多余请求 | UEP-04 |
| SC-05 | **缓存未命中**冷进数据访问：三接口完成墙钟 p50 ≤ **2500 ms**；浏览器 primaryReady p50 ≤ **3000 ms**（n≥5）。miss 复现允许：重启进程、清进程内缓存、或等待 TTL 过期（>60s）。禁止「后端零改动、仅靠 SC-02」宣称完成；禁止现场放宽本预算 | UEP-05 |
| SC-06 | 同会话切「数据访问」↔「界面使用」：非当前 Tab 查询不因切 Tab 重打（暖）或仅当前 Tab 有请求 | UEP-06 |
| SC-07 | 数据访问 7d→24h 必见 `hours=24` 新请求且 primaryReady 更新；**紧接着**在 staleTime 窗内 24h→7d 允许 **0** 请求（命中 RQ）；再强制换到未缓存窗须更新。顺序见 UEP-07 | UEP-07 |
| SC-08 | 服务端缓存未命中时并发 5 组同键三接口：single-flight 下同键构建次数 ≤1（可测）；`/api/health` 仍 200；无进程崩溃 | UEP-08＋API |
| SC-09 | `statsReady===false` 期间主区为 loading，不得稳定展示「近 N 天暂无调用」作为最终空态；`governance-stats-time` 为「统计时间：未知」时 primaryReady 不得成立 | UEP-09 |
| SC-10 | 无参 `GET /api/admin/governance/agents?hours=168` 仍返回全量行，既有跨页对账测试不因本条红 | API／既有单测 |

### primaryReady 冻结（防假阳性）

**数据访问（默认）——须同时成立：**

1. `h1`（或等价）可见且含「使用概况」；
2. `[data-testid=governance-view-access]` 为选中／active；
3. `[data-testid=governance-stats-time]` 文本**不等于**「统计时间：未知」（与源码 `statsReady`＝overview∧agents∧tokens 均 `isSuccess` 对齐）；
4. 至少一个核心资产卡 `[data-testid=metric-agent-asset|metric-token-asset|metric-table-asset]` 的 `data-metric-state` **不为** `unavailable`：属性**缺省**（`getAttribute` 为 `null`）即 `ok`（与 `MetricCard`：`state !== "ok" ? state : undefined` 对齐），或值为 `partial`。**不是**首帧三卡均 `unavailable`。

**禁止**要求 DOM 上出现字面 `data-metric-state="ok"`（健康卡不渲染该属性，会导致 UAT 假失败）。
**禁止**仅用「存在 `.pl-metric-grid`／排行面板且无 loading 壳」判定 ready（v0.1 假阳性）。

**界面使用：** `[data-testid=governance-interface-usage]` 可见且其内**无**「正在统计界面使用」加载文案。

计时：`performance.now()` 自 `goto`／点击确认起，到 primaryReady；与 API 耗时分列；冷路径须硬刷新或清 RQ；服务端 miss 按 UEP-05（含等待 TTL>60s）。

## 核心流程（伪代码）

```text
# 前端 GovernanceOverview
accessEnabled = view !== 'interface'
interfaceEnabled = view === 'interface'
useQuery(overview, { staleTime ≥ 60s, enabled: accessEnabled })
useQuery(agents,   { queryKey: [..., hours, 'rank', 10],
                     queryFn: GET agents?hours&limit=10&projection=rank,
                     staleTime ≥ 60s, enabled: accessEnabled })
useQuery(tokens,   { staleTime ≥ 60s, enabled: accessEnabled })
useQuery(uiUsage,  { staleTime ≥ 60s, enabled: interfaceEnabled })

statsReady = overview.isSuccess && agents.isSuccess && tokens.isSuccess
# 未 statsReady：主区 loading（E3）；勿把 unavailable／空排行当最终态
primaryReadyAccess =
  h1「使用概况」AND access tab selected
  AND stats-time ≠ 「统计时间：未知」
  AND ≥1 资产卡：data-metric-state 缺省(ok) 或 = partial（≠ unavailable）

# 后端 agents
GET /agents?hours=...                    → 全量 + 既有 p95/topDenied（兼容 Spec 189）
GET /agents?hours=&limit=10&projection=rank →
  singleFlight(cacheKey):
    stats = queryAgentWindowStats(hours)   # 不要 p95 / topDenied
    rows = topN by calls, lean fields
    cache TTL ≤ 60s
    return rows

# overview / tokens：同样 short TTL + single-flight；共享 access 快照若可
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

使用概况、数据访问、界面使用、Agent、Token、调用 沿用已登记词。缓存／TopN／staleTime／single-flight 为内部工程用语，不进用户文案。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用现有使用概况页头、时间窗 Tab、数据访问／界面使用分页、指标卡与排行面板。不新造 primary。加载态遵循 states 模式（诚实 loading，不假装空／不可用）。

### Exceptions (If Any)

无。

### Follow-up Needed

无。不改导航 IA；页内两 Tab 已存在且本条不改名／不改默认。

## 交互合同

- 路由：/admin/usage
- 基准页：/admin/agents
- 一件事：打开使用概况尽快读到数据访问指标／排行，并可切到界面使用统计（`?view=interface` 为同路由查询态，不另立路由）。
- 状态：首访：页头与 Tab 可见，主区**先** loading，待 `statsReady` 后出指标／排行；空：仅在成功且无数据时「暂无调用」等既有空态；加载：诚实 loading（E3／SC-09）；错误：既有可读失败；0 条：筛选或时间窗下无匹配时沿用既有空文案且 Tab／时间窗仍保留；成功：指标卡＋排行或界面使用网格；部分：允许部分排行空、其余有数
- 主动作：不做新 primary；时间窗与 Tab 切换保持现行
- 决定信息：时间窗、活跃／排行或界面访问统计
- 术语：使用概况等已登记
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定；加载与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/admin/usage｜首访｜页头｜打开后可见「使用概况」标题
- E2｜/admin/usage｜空｜排行｜近窗暂无调用时沿用既有空态，Tab／时间窗仍保留（仅 statsReady 后）
- E3｜/admin/usage｜加载｜主区｜`statsReady` 前诚实 loading，不把 unavailable／「暂无调用」当最终态
- E4｜/admin/usage｜错误｜主区｜既有失败提示可读
- E5｜/admin/usage｜0 条｜主区｜时间窗下无匹配时沿用既有空文案，Tab／时间窗仍保留
- E6｜/admin/usage｜成功｜主区｜`governance-stats-time` 非未知；数据访问指标卡或排行可见；切到界面使用后 `governance-interface-usage` 可见
- E7｜/admin/usage｜主动作｜Tab｜「数据访问」「界面使用」可切换
- E8｜/admin/usage｜决定信息｜时间窗｜24 小时／7 天可选
- E9｜/admin/usage｜部分｜排行｜部分排行空、其余有数时可并存

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0159](../backlog/entries/REQ-0159-admin-usage-enter-perf.md)
- Plan：[lucy-20261202-admin-usage-enter-perf-plan.md](../plans/lucy-20261202-admin-usage-enter-perf-plan.md)
- UAT：[UAT-SUITE-ADMIN-USAGE-ENTER-PERF](../qa/uat/suites/admin-usage-enter-perf/suite.md)
- 同族进入性能：[REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md) · [REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md) · [REQ-0145](../backlog/entries/REQ-0145-admin-list-first-page.md)
- 跨页对账（无参 agents 守恒）：[Spec 189](../../webui/docs/189-usage-metrics-truthfulness-and-cross-page-consistency-spec.md)
