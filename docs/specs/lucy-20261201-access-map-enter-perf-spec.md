# 访问关系图进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问关系图进入性能 |
| 文档类型 | Spec |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 浏览器 10 次进入计时（ready p50≈4.4s／avg≈4.8s）；API／载荷对照（≈1.30MB；1338 nodes／814 edges）；加压尖刺与健康检查掉线观察；提效预估讨论；审阅 R1／R2／T1／T2／T3 |
| 适用范围 | 功能合同。功能合同已收口（2026-12-05）。**≠ 可上线** |
| 输出位置 | docs/specs/lucy-20261201-access-map-enter-perf-spec.md |
| 稳定 ID | REQ-0154 |
| 台账号 | 无 |
| 阶段 | S5.func |
| 状态 | **S5.func｜v1.0；功能合同已收口（2026-12-05）**。UAT ame-r2 **PASS**（AME-01–08）；[收口](../reviews/2026-12-05-req0154-s5-closure-record.md)。**≠ 可上线** |
| 收口范围 | 功能合同 SC-01–SC-08。不含可上线；不含 B 档／target-10k 消费者复验 |
| 授权边界 | 功能合同已收口；发布取证／可上线未授权 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-01 初稿：冻结暖进入缓存／单飞／前端 staleTime／默认不下发 `pathRefs`；登记规模档进入基线与验收预算。仅起草。 |
| v1.0 | 2026-12-01 终稿：采纳审阅 R1（AME-02／SC-02 网络空记录取证）、R2（HTTP 层删 `pathRefs` 字段、禁置空、禁改 `buildAccessMap` 返回）、T1（进程内单飞）、T2（SC-06 体积推导与修订门禁）。委托人授权修订并定稿。 |

## 背景

访问关系图页壳很快，但治理方每次进入都要等 `GET /api/admin/access-map` 同步全量构图。规模档下授权面与响应体都大，进页稳定约数秒；并发或连点时事件循环被占满，健康检查可能失败。前端 React Query 默认 `staleTime=0`，离开再进会叠加 refetch。

本条把「进入可交互」做成可打假的功能合同，与桑基语义合同分离。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 Docker **规模档**默认筛选下，同筛选暖进入访问关系图时，管理员可在亚秒级看到 resident-line 并开始读图；同键并发不会因重复全量构图打挂进程健康检查；默认响应不再携带前端首屏未使用的 `pathRefs`；冷启动不得劣于本条登记基线。
- 本条出口：SC-01 至 SC-08 在测试台有跑次且判定通过。
- 不在本条出口：改写桑基几何／边状态语义；删除规模造数；导航增删；把 lean 冒充规模通过；MCP 问数热路径门禁（P1-78）；完整重写 `buildAccessMap` 算法作为唯一完成态（可后续另立）。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 治理方连点访问关系图时事件循环被占，间接拖慢问数 | 同键单飞＋缓存降低尖刺，降低挤占 | ↑ | SC-03、SC-08 | — |
| P2 治理方 | 每次进访问关系图等数秒；加压可能整站假死 | 暖进入亚秒级；图语义与筛选仍可用 | ↑ | SC-01、SC-02、SC-04、SC-05、SC-06、SC-07 | 若缓存导致授权变更超过 TTL 仍显示旧图：TTL≤60s 且文档／resident 行披露窗口与快照 id（既有） |
| P3 运维方 | 排查授权对照时进页慢，健康检查偶发掉线 | 暖进入可用；并发进入不打挂 health | ↑ | SC-01、SC-03 | — |
| P4 管理层 | 不操作该页 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 默认 HTTP 响应删除 `pathRefs` 字段 | 图／表视图仍用 `nodes`／`edges`／`render`；`buildAccessMap` 内部仍可带 pathRefs 供治理快照／语义测；需要 HTTP 调试可另立内部开关（非本条用户面） |
| 短 TTL 缓存可能短暂显示构建瞬间的旧授权快照 | TTL≤60s；筛选变更换键；用户可改窗口／筛选强制新键；既有快照 id／覆盖文案仍可见 |
| 暖路径跳过全量构图 | 冷路径与筛选变更仍触发真实构建；合法用户仍能打开图并读授权／访问对照 |

## 范围

- 路由：`/admin/access-map`。
- 接口：`GET /api/admin/access-map`（既有查询参数语义不变）。
- 完成形态（冻结）：
  1. **服务端同键缓存**：键＝规范化查询（window／layer／inquiryKind／accessGrade／结构筛选／focus 等）＋授权身份摘要（至少含 capability／policy 一代或等价）＋访问窗起止；**TTL ≤ 60s**。
  2. **同键 single-flight（进程内）**：在**同一 Node 进程内**，并发相同键至多一次 `buildAccessMap`；其余等待同一结果。本条不承诺跨进程／多副本分布式单飞。
  3. **前端** `useQuery(["admin-access-map", queryString])` 的 `staleTime` ≥ **60_000** ms；可保留 `placeholderData`。
  4. **`pathRefs` 省略层位（硬冻结）**：仅在 **HTTP 序列化层**（`routes/access-map.ts` 的 `reply.send` 路径或其紧邻 wrapper）从**默认对外 JSON 删除 `pathRefs` 字段**。**禁止**把 `buildAccessMap` 的内部返回值改成无 pathRefs；**禁止**用响应体 `pathRefs: []` 冒充省略（置空会误导契约并可能破坏依赖真实 ref 内容的内部测试期望）。`governance-snapshot` 与既有语义测继续消费内部构建结果。不得省略首屏所需的 `nodes`／`edges`／`render`／`meta`（含 counts／signals／access／echo／snapshot 披露）。
- 导航不改。

## 非目标

- 不以清空 UAT／规模 Agent 或改默认筛选冒充变快。
- 不改边状态、折叠规则、confirmed-only、问询种类默认值等语义合同。
- 不新增一级／二级菜单或页内 Tab。
- 不把「只加前端 skeleton、后端仍每次全量打满」写成完成。
- 不要求本条一次性把冷启动压到亚秒（冷启动防回归见 SC-05；暖进入才是主承诺）。

## 验收标准

规模档前置：`npm run uat:scale-baseline` 退出 0。默认筛选＝现行页默认（无额外 agent／connection／focus；window／inquiryKind／accessGrade 与现行缺省一致）。视口 1920×1080。浏览器与 API 耗时分列。

登记基线（优化前，2026-12-01 本机规模档实测，供防回归）：冷进入 ready avg≈4.8s／p50≈4.4s；响应≈1.30MB。

- SC-01（暖进入主承诺）：同会话、同默认筛选，先完成一次成功进入后，在 TTL 内再离开（如 `/overview`）并进入 `/admin/access-map` ≥5 次：浏览器至 `[data-testid=access-map-resident-line]`（或明确空／错误态）wall **p50 ≤ 800ms**。
- SC-02（暖 API）：SC-01 同窗口内满足下列**之一**即可，且须附可复查证据：
  1. `GET /api/admin/access-map`（同查询）耗时 **p50 ≤ 300ms**（服务端缓存命中或等价）；或
  2. 该次进入**未发起**对该 URL 的网络请求，且画面来自未过期的前端查询缓存。  
  **取证形态（冻结，对应 AME-02）**：路径 (1) 记录每次请求的 wall／TTFB（或 Resource Timing）并算 p50；路径 (2) 须保留该测量窗口内 DevTools **Network** 面板导出或录屏，证明 **0 条** URL 含 `/api/admin/access-map` 的请求，并同时证明 resident-line 已可见。口头说明或仅 CR **不算**。
- SC-03（单飞／存活）：在缓存未命中条件下，**同一进程**内并发 **5** 个相同默认查询：全量 `buildAccessMap` 次数 ≤ **1**（探针／日志／单测可打假）；全部返回 200；随后 `GET /api/health` 连续 3 次 200，且容器 Health＝healthy（不得因本压测掉线重启）。
- SC-04（语义守恒）：同一默认查询下，优化后**HTTP 响应**的 `meta.counts`（agents／roles／connections／tables／edges／grantPaths／accessPaths 等合同字段）与优化前金样本（或同进程连续两次：一次强制 miss、一次 hit）一致；图区仍可出现节点组／resident-line。
- SC-05（冷启动防回归）：强制缓存未命中的单次默认查询：API **p50 ≤ 6000ms**（≥5 次，可去掉一次进程冷启动），浏览器 primaryReady **p50 ≤ 7000ms**；不得靠 lean 或缩数据达标。
- SC-06（载荷）：默认成功 **HTTP** 响应**不得出现 `pathRefs` 键**（删字段，不是 `[]`）；编码后体积须 **＜ 1.10MB**。  
  **推导（冻结）**：基线实测约 **1.30MB**；`pathRefs` 约占两成（约 0.26MB）；1.30×0.8≈1.04＜1.10 留余量。若实测删除字段后仍 ≥1.10MB，**禁止**现场放宽阈值；须修订本 Spec（新版本＋Changelog）后再验收。
- SC-07（筛选仍可用）：改 `window` 或 `inquiryKind`（URL）后须触发新键请求；resident-line 文案／窗口范围与筛选一致；不得永远卡在上一筛选缓存。
- SC-08：一次已授权 MCP 问数成功；访问关系图既有「对照访问日志」入口仍可用。

## 核心流程（伪代码）

```text
GET /api/admin/access-map?…:          # 单进程内
  key = normalize(query) + grantIdentity + windowBounds
  if cache[key] fresh: return cachedHttpBody   # 已无 pathRefs 键
  if inflight[key]: await same promise
  inflight[key] = buildAccessMap(...)         # 内部结果仍可含 pathRefs
  body = httpSerialize(result)                # 删除 pathRefs 字段，禁止写成 []
  cache[key] = { body, expires: now+TTL≤60s }
  return body

AccessMap page mount:
  useQuery({ queryKey, staleTime ≥ 60s, placeholderData })
  primaryReady = resident-line | error | empty
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

访问关系图、授权路径、访问路径、问询种类、访问等级沿用已登记词。缓存／单飞为内部工程用语，不进用户文案。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用现有访问关系图页头、筛选条、关系图／数据表 Tab、resident-line 与 Async／notice 加载错误态。不新造 primary。

### Exceptions (If Any)

无。

### Follow-up Needed

无。不改导航 IA。

## 交互合同

- 路由：/admin/access-map
- 基准页：/admin/agents
- 一件事：打开访问关系图尽快可读授权／访问对照骨架。
- 状态：首访：页头与筛选可见，主区加载或出图；空：既有空态／无访问提示；加载：不铺假桑基；错误：可读失败可重试；0 条：沿用既有空文案；成功：resident-line＋图或表；部分：访问面不可用时既有 notice 与授权骨架可并存
- 主动作：不做新 primary；筛选与「对照访问日志」保持现行
- 决定信息：resident-line 可见窗口、问询种类、访问等级与快照／覆盖披露
- 术语：访问关系图等已登记
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/admin/access-map｜首访｜页头｜打开后可见「访问关系图」标题与工具条
- E2｜/admin/access-map｜空｜主区｜无 Agent 授权关系时沿用既有空态文案与前往 Agent 入口（不适用「无页头」）
- E3｜/admin/access-map｜加载｜主区｜数据未返回时不假装已完成构图
- E4｜/admin/access-map｜错误｜主区｜失败可读且可回到筛选／重进
- E5｜/admin/access-map｜0 条｜主区｜筛选无匹配时沿用既有无匹配提示，筛选控件仍保留
- E6｜/admin/access-map｜成功｜resident-line｜可见窗口与筛选摘要（`access-map-resident-line`）；关系图或数据表有内容或合法空态且可切换
- E7｜/admin/access-map｜主动作｜工具条｜「对照访问日志」入口仍在
- E8｜/admin/access-map｜决定信息｜resident-line／图例｜可见覆盖或快照披露（既有）
- E9｜/admin/access-map｜部分｜主区｜访问面不可用时既有 notice 可与授权骨架并存

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md)
- Plan：[lucy-20261201-access-map-enter-perf-plan.md](../plans/lucy-20261201-access-map-enter-perf-plan.md)
- UAT：[UAT-SUITE-ACCESS-MAP-ENTER-PERF](../qa/uat/suites/access-map-enter-perf/suite.md)
- 语义族：[`UAT-SUITE-ACCESS-MAP`](../qa/uat/suites/access-map-sankey-empty/suite.md) 等（不混写为本条性能 PASS）
- 同族名单性能：[REQ-0145](../backlog/entries/REQ-0145-admin-list-first-page.md) · [REQ-0153](../backlog/entries/REQ-0153-admin-audit-turns-first-page.md)
