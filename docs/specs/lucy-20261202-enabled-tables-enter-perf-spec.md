# 启用表范围进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | 启用表范围进入性能 |
| 文档类型 | Spec |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 浏览器 10 次 SPA 进入计时（网络落定 avg≈1165ms／max≈3003ms；每次约 12 路 `/tables`）；`TableWhitelist` N+1 `useQueries`；`QueryClient` 默认 staleTime=0；`scannedTableCatalog` 无缓存扫盘；同族 [REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md)；2026-12-02 审阅意见交叉验证（R1–R5）；委托人明示「授权定稿」 |
| 适用范围 | 功能合同终稿。委托人 2026-12-02 明示「授权定稿」；开发授权未获得。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-enabled-tables-enter-perf-spec.md |
| 稳定 ID | REQ-0158 |
| 台账号 | 无 |
| 阶段 | S3 |
| 状态 | S3｜实现中（2026-12-02）。委托人授权按本 Spec 实现：读入口缓存（TTL 60s／上限＋淘汰／同键单飞／禁负缓存／隔离副本）与写／迁移旁路已落地；前端共享 queryOptions staleTime 60s（useQueries 仍全量 enabled:true）。缓存单测 8 例＋P1-80 回归 5 例全绿；未 Docker 重建；UAT NOT RUN。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本轮开发授权已获得（2026-12-02，委托人委托按 v1.0 合同实现）。浏览器 UAT 未跑 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-02 初稿：冻结暖进入前端 staleTime、服务端 catalog 短缓存／同键单飞；登记规模档进入基线与验收预算。仅起草。 |
| v0.2 | 2026-12-02 吸收审阅：R1 暖进入＝SC-01∧SC-02；R2 读入口缓存／写旁路／禁负缓存／返回隔离；R3 收紧 SC-05 并冻结强制 miss 口径；R4 修正筛选表述、primaryReady 不计 DisplayDegradedNotice、去掉 SC-02 筛选缩减；R5 Map 键＋上限、前端共享 queryOptions。 |
| v1.0 | 2026-12-02 委托人明示「授权定稿」；设计冻结为实施基线。开发授权未获得。 |

## 背景

启用表范围页在连接列表返回后，对**每一个**连接发起 `GET /api/connections/:id/tables`（N+1）。规模档下连接数可达十余个（含 `uat_t3m_*`），加上 React Query 默认 `staleTime=0`，治理方每次从其他页再进入都会强制 refetch；页壳可先出缓存，但网络与清单重建仍造成稳定卡顿。服务端 `scannedTableCatalog` 每次扫 Manifest YAML，无短缓存、无同键单飞，放大该热路径。

本条把「进入可交互」做成可打假的功能合同，与 P1-80 诚实态合同分离。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 Docker **规模档**（连接数 ≥ 8）默认「全部连接」筛选下，同筛选暖进入启用表范围时，管理员可在亚秒级看到筛选区并开始浏览／筛选；同连接 catalog 并发不会因重复扫盘打满事件循环；冷启动不得劣于本条登记基线；P1-80 三态诚实与保存主路径仍可用。
- 本条出口：SC-01 至 SC-08 在测试台有跑次且判定通过。
- 不在本条出口：改写启用表保存／预览 YAML 语义；删除规模造数；导航增删；把 lean 冒充规模通过；MCP 问数热路径门禁（P1-78）；整页虚拟列表重写作为唯一完成态（可后续另立）。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 治理方连点进启用表范围时 N 路扫盘占事件循环，间接拖慢同进程问数 | 暖进入跳过重复扫盘／refetch，降低尖刺 | ↑ | SC-03、SC-08 | — |
| P2 治理方 | 每次进启用表范围等约 0.7–3 s；后台强制打满全部连接 `/tables` | 暖进入亚秒级；筛选／勾选／保存仍可用 | ↑ | SC-01、SC-02、SC-04、SC-05、SC-06、SC-07 | 若缓存导致 Manifest 刚改超过 TTL 仍显示旧表清单：TTL≤60s；保存启用表或显式刷新后须可见新清单（SC-07） |
| P3 运维方 | 排查接入范围时进页慢 | 暖进入可用；同键并发不打挂 health | ↑ | SC-01、SC-03 | — |
| P4 管理层 | 不操作该页 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 短 TTL 缓存可能短暂显示构建瞬间的旧 Manifest 表清单 | TTL≤60s；**写路径强制旁路缓存**；保存启用表／Manifest 变更后 invalidate 或 digest miss；离开超 TTL 再进触发新读；P1-80 pending／error 诚实态不得被缓存伪造成「缺 Manifest」 |
| 暖路径跳过全量扫盘与强制 refetch | 冷路径与缓存未命中仍真实扫盘；合法用户仍能打开页并配置启用表范围 |
| 前端 staleTime 内不主动 refetch | 保存后既有 `invalidateQueries`、或超过 staleTime 仍会刷新；**连接筛选是纯前端过滤，不单独触发 `/tables` 新读**（本条不改该行为）；不得永远卡死旧草稿语义 |

## 范围

- 路由：`/connections/enabled-tables`（兼容别名 `/connections/whitelist`）。
- 接口：`GET /api/connections`；`GET /api/connections/:connId/tables`（既有语义不变）。
- 完成形态（冻结）：
  1. **读入口缓存（硬冻结）**：短缓存与 single-flight **仅服务** `GET /api/connections/:connId/tables`。若实现落在 `scannedTableCatalog` 本体，必须提供 `bypassCache: true`（或等价），且下列写／迁移调用**强制旁路**：`PUT /api/connections/:connId/enabled-tables`、`ops/ops-ktx-batch` 内 catalog 读、`planEnabledTablesMigration`（及任何写盘前校验）。禁止写路径命中短缓存做校验。
  2. **缓存条目结构（硬冻结）**：进程内 Map 键＝`(projectRoot, connId)`；条目内记录 `{ digest, body, expiresAt }`；digest 变化时**原地覆盖**，不得把 digest 拼进 Map 键导致旧项滞留。TTL ≤ **60s**。须有容量上限（建议 maxEntries≤64）与淘汰（写入前清扫过期＋超限淘汰最旧）。
  3. **禁止负缓存（硬冻结）**：读盘／解析异常**不得**写入缓存；`inflight` 须在 `finally` 清理。缓存命中返回**隔离副本**（structuredClone／等价），禁止调用方改到共享对象。
  4. **同键 single-flight（进程内）**：同一 Node 进程内，并发相同 `(projectRoot, connId)` 且 digest 未变时，至多一次扫盘；其余等待同一结果。本条不承诺跨进程／多副本分布式单飞。
  5. **前端**（硬冻结）：
     - 抽取或登记共享 `connectionsQueryOptions`／`connectionTablesQueryOptions(connId)`（或 Plan 明示仅 TableWhitelist 生效的注释＋后续复用义务），`staleTime` ≥ **60_000** ms；
     - **本条不改** `useQueries`「对全部连接 `enabled: true`」策略（连接筛选保持纯前端过滤）；
     - 可保留既有缓存展示；**禁止**仅靠骨架屏而仍每次强制全量 refetch 冒充完成。
  6. **P1-80 守恒**：`tablesLoadState` 的 pending／error／ready 判定不得因缓存命中而把未就绪伪装成「缺 Manifest」或「无效启用」。
- 导航不改。

## 非目标

- 不以清空 UAT 连接／缩 Manifest／改默认「全部连接」为 lean 冒充变快。
- 不改启用表保存、预览 YAML、无效启用移出、runtimeAck 等写路径合同。
- 不新增一级／二级菜单或页内 Tab。
- 不把「只加前端 skeleton、后端仍每次扫盘打满」写成完成。
- 不要求本条一次性把冷启动压到亚秒（冷启动防回归见 SC-05；暖进入才是主承诺）。
- 不强制本条交付批量 `/tables` 聚合新 API（可后续另立）；本条以缓存＋staleTime＋单飞收口。

## 验收标准

规模档前置：`npm run uat:scale-baseline` 退出 0，且可见连接数 **≥ 8**。默认筛选＝「全部连接」＋「全部 Schema」＋状态「全部」。视口 1920×1080。浏览器与 API 耗时分列。

登记基线（优化前，2026-12-02 本机规模水位实测，供防回归）：

- SPA 离开再进 10 次：网络落定 wall **avg ≈ 1165 ms／p50 ≈ 809–846 ms／max ≈ 3003 ms**；
- 每次约 **12** 路 `/tables`＋1 路 `/connections`；
- `/api/connections` ≈ **87 KB**；就绪后 **82** 个 Schema 分组头。

- **暖进入联合门禁（硬冻结，对应审阅 R1）**：暖路径通过 ⟺ **SC-01 与 SC-02 同时满足**。SC-01 单独绿**不得**主张暖进入通过（优化前页壳约 60–80ms 即可满足旧式「仅看筛选区」定义，会造成假阳性）。
- SC-01（暖进入壳就绪）：同会话、同默认筛选，先完成一次成功进入后，在 **tables staleTime（≥60s）** 内再离开（如 `/overview`）并进入 `/connections/enabled-tables` ≥5 次：浏览器至 **primaryReady** wall **p50 ≤ 800ms**。  
  **primaryReady（冻结）**：
  1. `[data-testid=pl-whitelist-filter-area]` 可见；且
  2. **不存在** `[data-testid^=whitelist-tables-loading-]`；且
  3. 正文**不出现**「正在加载连接列表…」；  
  **不计** `DisplayDegradedNotice`（`whitelist-display-degraded-notice`）上的「正在读取表清单…」——该文案来自 `/api/sources` 展示态（`DISPLAY_STALE_TIME_MS=30s`），不属于本条 tables 暖进入合同。  
  **测量窗建议**：每次暖进入采样落在最近一次 sources 成功读之后的 **30s** 内，避免 sources pending 干扰观察（非判定失败条件）。
- SC-02（暖网络，与 SC-01 同窗口必验）：满足下列**之一**，且须附可复查证据：
  1. 该次进入对 `/api/connections/*/tables` 的请求：**0 条**；或
  2. 若仍发起 `/tables`，则全部在 **300ms** 内完成。本条**不**要求按连接筛选缩减请求集合（默认仍可对全部可见连接发请求）。  
  **取证形态**：路径 (1) 保留 DevTools Network 导出或录屏证 0 条 tables；路径 (2) 记录每次 tables 的 Resource Timing／wall 并证明 max≤300ms。口头／CR 不算。
- SC-03（单飞／存活）：在 catalog **强制 miss** 条件下，**同一进程**内并发 **5** 个相同 `GET /api/connections/<同一connId>/tables`：全量扫盘次数 ≤ **1**；全部返回 200；随后 `GET /api/health` 连续 3 次 200，且容器 Health＝healthy。
- SC-04（清单守恒）：同一连接下，优化后成功响应的 `tables`／`physicalNames` 键集合与优化前金样本（或同进程连续两次：一次强制 miss、一次 hit）一致；页面筛选区与表清单／合法空态仍可读。写路径旁路后校验所用清单须与磁盘 Manifest 一致（不得脏读短缓存）。
- SC-05（冷启动防回归）：在 **强制 miss**（见下）且前端查询未命中下的默认进入：全部可见连接的 `/tables` 网络落定 wall **p50 ≤ 2000ms**（≥5 次，可去掉一次进程冷启动）；浏览器 primaryReady **p50 ≤ 2500ms**；不得靠 lean 或删连接达标。推导：优化前 SPA 网络落定 p50≈809–846ms／avg≈1165ms／max≈3003ms；2000ms 约为 p50 的 ~2.4× 余量，**禁止**放宽到 ≥4× 基线 p50。
- **强制 miss 口径（硬冻结，ETE-03／04／05 共用）**：跑次须明示采用下列之一，不得含糊：
  1. **探针清空**：进程内清空 catalog 读缓存（单测假时钟／可注入 cache，或受控运维探针）；或
  2. **digest 失效**：修改该连接 `_schema` 下任一 Manifest 的内容或 mtime，使条目 digest 变化；或
  3. **TTL 过期**：等待 TTL（≤60s）过期后再请求。  
  禁止用 lean、删连接、或「未证明 miss 仍当作冷」冒充。
- SC-06（诚实态与写路径）：制造一连接 tables 失败或挂起时，不得出现「缺 Manifest／无效启用」伪造成功空清单（P1-80）；一次合法勾选→预览或保存主路径仍可达（既有按钮与 API）；保存校验不得命中短缓存脏读。
- SC-07（筛选仍可用）：改「连接筛选」到单一连接后，**前端过滤**后清单仅展示该连接（不要求少发 `/tables`）；改回「全部连接」仍可用；Manifest／启用表刚保存后，经既有 invalidate 或超 staleTime 后须可见新状态，不得永久钉死旧缓存。
- SC-08：一次已授权 MCP 问数成功；启用表范围页导航入口仍可达。

## 核心流程（伪代码）

```text
# 读入口 only；写路径 scannedTableCatalog(..., { bypassCache: true })
GET /api/connections/:connId/tables:
  key = (projectRoot, connId)                 # Map 键不含 digest
  digest = schemaDirDigest(connId)
  entry = cache.get(key)
  if entry && entry.digest == digest && entry.fresh:
    return clone(entry.body)                  # 隔离副本；禁负缓存
  if inflight[key]: await same promise
  try:
    inflight[key] = scannedTableCatalog(...)  # 扫盘
    body = serialize(result)
    cache.set(key, { digest, body, expires: now+TTL≤60s })  # 原地覆盖；有上限
    return clone(body)
  finally:
    delete inflight[key]

TableWhitelist mount:
  useQuery(connectionsQueryOptions)           # staleTime ≥ 60s；可共享
  useQueries(connectionTablesQueryOptions)    # 仍对全部连接 enabled:true
  primaryReady = filter-area
                 AND NO whitelist-tables-loading-*
                 AND NOT「正在加载连接列表」
  warmPass = primaryReady AND (0 tables req OR all tables ≤300ms)
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

启用表范围、连接、Schema、无效启用、预览 YAML 沿用已登记词。缓存／单飞为内部工程用语，不进用户文案。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用现有启用表范围页头、筛选区、分组表、loading／error 横幅与浮动保存条。不新造 primary。

### Exceptions (If Any)

无。

### Follow-up Needed

无。不改导航 IA。

## 交互合同

- 路由：/connections/enabled-tables
- 基准页：/catalog
- 一件事：打开启用表范围尽快可读筛选区与表清单骨架，开始配置启用范围。
- 状态：首访：页头与筛选可见，主区加载或出表；空：既有空态；加载：按连接诚实 loading，不伪造成缺 Manifest；错误：按连接可读失败可重试；0 条：沿用既有空文案；成功：筛选区＋分组表或合法空态；部分：部分连接失败时既有横幅与其余连接清单可并存
- 主动作：不做新 primary；预览 YAML／保存变更保持现行
- 决定信息：连接／Schema／状态筛选与勾选摘要
- 术语：启用表范围等已登记
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定；pending≠缺 Manifest

## 元素清单

- E1｜/connections/enabled-tables｜首访｜页头｜打开后可见「启用表范围」标题
- E2｜/connections/enabled-tables｜空｜主区｜无连接或无表时沿用既有空态（`enabled-tables-empty` 或等价）
- E3｜/connections/enabled-tables｜加载｜主区｜连接或表清单未返回时显示诚实 loading，不假装已扫完 Manifest
- E4｜/connections/enabled-tables｜错误｜主区｜单连接失败可读且可重试
- E5｜/connections/enabled-tables｜0 条｜主区｜筛选无匹配时沿用既有提示，筛选控件仍保留
- E6｜/connections/enabled-tables｜成功｜筛选区｜`pl-whitelist-filter-area` 可见；表或合法空态可读
- E7｜/connections/enabled-tables｜主动作｜工具条／浮动条｜预览 YAML／保存变更仍在（有脏数据时）
- E8｜/connections/enabled-tables｜决定信息｜筛选区｜连接／Schema／状态筛选可见
- E9｜/connections/enabled-tables｜部分｜主区｜部分连接 loading／error 横幅可与其余就绪清单并存

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md)
- Plan：[lucy-20261202-enabled-tables-enter-perf-plan.md](../plans/lucy-20261202-enabled-tables-enter-perf-plan.md)
- UAT：[UAT-SUITE-ENABLED-TABLES-ENTER-PERF](../qa/uat/suites/enabled-tables-enter-perf/suite.md)
- 诚实态族：P1-80／`lucy-20261123-enabled-tables-load-state-honesty`（不混写为本条性能 PASS）
- 同族进入性能：[REQ-0154](../backlog/entries/REQ-0154-access-map-enter-perf.md)
