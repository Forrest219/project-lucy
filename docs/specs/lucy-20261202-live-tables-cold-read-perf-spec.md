# 连接概览「查看表清单」冷读性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | 连接概览「查看表清单」冷读性能 |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 现场 `http://124.222.172.229:5174/connections`（`mysql-aliyun`／`poc_cscec8_debt`）；浏览器实测冷读 `latencyMs`≈5.5–7s（6 表）、暖缓存≈57ms、连通测试≈5.9s；持续感知当时未开；[REQ-0166](../backlog/entries/REQ-0166-live-tables-cold-read-perf.md)；Spec 190／[catalog-scan](lucy-20261111-catalog-scan-read-path-spec.md)／同族 [REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md) |
| 适用范围 | 连接概览的手动库内表清单读取性能及后台感知回归 |
| 输出位置 | docs/specs/lucy-20261202-live-tables-cold-read-perf-spec.md |
| 稳定 ID | REQ-0166 |
| 台账号 | 无 |
| 阶段 | S5.defer |
| 状态 | S5.defer｜延期（2026-12-02）。委托人认定为非核心低频场景，暂缓首屏冷读回退追因和补验。测试台判定为失败 |
| 授权边界 | 2026-12-02 终稿确权并授权实施。现按委托人裁定归档，后续工作随恢复决定启动 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-02 初稿：冻结「成功快照优先暖路径」＋「普通 MySQL 冷读走 metadata channel」；登记现场基线与 SC-01–SC-08。仅起草。 |
| v0.2-draft | 2026-12-02 与 REQ-0167 对齐入口、计数和 `listReady`。冻结 MySQL 优化只走手动路径，补充后台回归与独立验收口径。 |
| v1.0 | 2026-12-02 委托人确认终稿，登记 S2。 |
| — | 2026-12-02 委托人授予开发授权，登记 S3。 |
| — | 2026-12-02 实现落地并通过合审，登记 S4｜待验收。UAT NOT RUN。 |
| — | 2026-12-02 委托人裁定暂缓追因和补验，登记 X_DEF。保留 [LTP r3](../qa/uat/suites/live-tables-cold-read-perf/runs/2026-12-02-codex-ltp-r3.md) 的失败样本、诊断复测及未定根因。 |

## 背景

连接概览 Schema 行「库内表清单」展开触发 `GET /api/connections/:connId/live-tables?purpose=manual`。现场 `mysql-aliyun` 上即使 Schema 仅 **6** 张表，冷读仍约 **6s**，与连通测试同量级——瓶颈是 **`ktx sql` 往返远程库的固定开销**，不是表数量。人工缓存命中后约 **57ms**。

当时持续感知未开 → 无成功快照张数 → 按钮长期显示「查看表清单」，每次展开易付冷读。运维开感知可缓解，但**产品读路径**仍应：有快照时不重复连库；无快照时的 MySQL 冷读少走一次 `ktx` 进程。

## 闭口层级

- 层级：功能合同
- 本条承诺：在本机 Docker demo（默认 **lean** 即可；见验收环境）下，治理方在连接概览展开「库内表清单」时：（1）存在合格成功快照或人工缓存命中时亚秒级可读清单；（2）普通 MySQL 冷 miss 不再经 `ktx sql` 拉表名（改走直连 metadata channel，失败可回退 `ktx`）；（3）Spec 190 失败词表／满页 fail-closed／人工·自动分键／队列纪律守恒；主路径仍可用。
- 本条出口：SC-01 至 SC-08 在本条测试套件独立执行与判定。可沿现有清单入口及 API／夹具取得样本，REQ-0167 的 UI 交付或 UAT 结果不构成前置。
- 不在本条出口：把「只开持续感知」写成产品完成；感知开关 UI／IA；改写 Manifest／`enabled_tables`；提高 `LIVE_TABLE_PROBE_CONCURRENCY` 作为唯一完成态；远程客户库 RTT 压到亚秒（环境网络非本条可控）；MCP 问数热路径门禁（P1-78）。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 治理方连点库内表清单时 `ktx` 占事件循环，间接拖慢同进程 | 暖路径不进探测队列／不连库；冷路径少 spawn | ↑ | SC-01、SC-02、SC-03、SC-08 | — |
| P2 治理方 | 点「查看表清单」冷等约 6s（与表多少无关） | 有快照／暖缓存时亚秒展开；冷 MySQL 少一层 CLI | ↑ | SC-01、SC-02、SC-03、SC-04、SC-05、SC-07 | `refresh=1` 与快照过期仍真实连库；失败诚实（SC-05／SC-07） |
| P3 运维方 | 排查接入时手动展开清单慢 | 暖路径可用，探测队列仍限流 | ↑ | SC-01、SC-05、SC-06 | — |
| P4 管理层 | 不操作该列 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 人工读可优先返回成功快照（短窗口内可能略旧于库） | 快照 TTL≤人工缓存 TTL（**10 分钟**，与 Spec 190 `LIVE_TABLES_MANUAL_TTL_MS` 对齐）；`refresh=1` **强制**连库；持续感知下一轮会推进快照 |
| MySQL 冷读改走 metadata channel | channel 不可用／语句不允许 → **回退**既有 `ktx sql`；不得因优化导致清单永久不可用 |
| 暖路径跳过探测队列 | 冷 miss／`refresh=1` 仍走队列；并发仍受 Spec 190 配额约束 |

## 范围

- 路由：`/connections`。共用入口与计数遵循 [REQ-0167 §10](lucy-20261202-continuous-discovery-webui-switch-spec.md#10-库内表数与清单入口)。库内目录 `live-schemas` 计数决定按钮是否显示 `N 张表`（含 0），未知时显示「查看表清单」。快照和手动清单结果只提供展开内容。REQ-0167 验收该展示变更，本条用稳定清单定位符兼容合并前后的入口。
- 接口：`GET /api/connections/:connId/live-tables`（既有 query：`schema` 必填、`purpose`、`refresh`）；只读。不改 `PUT …/discovery` 语义。
- 完成形态（冻结）：
  1. **成功快照优先（人工 `purpose=manual`，且无 `refresh=1`）**：若存在同 `(connectionId, schema, generation)` 的**成功**快照，且 `fetchedAt` 距今 ≤ `LIVE_TABLES_MANUAL_TTL_MS`（10 分钟），则**直接**序列化为 `LiveTablesResponse`（`status=ok`，`cached=true`，表集合与快照一致），**不**进入 `liveTableProbeScheduler`、**不**调用 `ktx sql`／metadata channel。响应须可区分来源（建议 `_meta` 或顶层只读字段 `servedFrom: "snapshot" | "memory_cache" | "live"`；若用顶层字段须在 `03-api-spec.md` 同步；禁止把来源写进用户可见中文文案）。
  2. **进程内人工缓存**（既有 Spec 190）：命中行为不变；与快照优先的先后＝**先 peek 人工内存缓存，再试快照，再 live**。
  3. **普通 MySQL 手动冷读**（`purpose=manual`，非外部目录 `catalog.database`）：表名清单经 `openMetadataChannel` 执行白名单内的 `information_schema.tables` 语句，列数沿用既有可为 0 的合同。通道不可用或执行失败时，在同一探测任务内回退 `runSql`／`ktx`，按既有截止时间结束。通道在成功、失败或回退时均须释放。原始结果达满页上限直接返回 `TABLE_LIST_TOO_LARGE`。外部目录继续使用既有 `SHOW`／`runCatalogShow`，Postgres 沿用现有通道。通过 `purpose` 隔离通道选择。后台 worker 和 `purpose=automatic` 沿用既有自动读取通道、分键及队列，每轮仍以 `refresh=true` 实际读库并推进成功快照。
  4. **`refresh=1`**：跳过内存缓存与快照，强制 live（仍入探测队列）。
  5. **队列**：真实连库的 live 仍走独立 `live-tables` 队列；**本条不要求**提高 `LIVE_TABLE_PROBE_CONCURRENCY`（保持 1）。
  6. **失败词表／满页**：继续 Spec 190 封闭 `reason`；原始行数 ≥ 上限 → `TABLE_LIST_TOO_LARGE`，不返回部分表。
- 导航不改；不新增感知开关 UI（P6 仍属后续）。

## 非目标

- 不以「委托人环境已开持续感知」冒充本条产品完成。
- 不改 Schema Manifest／启用表范围写语义；不把差异管理／批量启用并入本条。
- 不新增一级／二级菜单或页内 Tab。
- 不把远程公网 RTT 压到亚秒列为验收（验收在本机 Docker）。
- 不以 lean 删 Schema／清连接冒充暖路径变快。
- 不要求本条交付感知配置 WebUI。

## 验收标准

**环境**：本机 Docker demo **lean**（`demo:upgrade` 健康即可）。须有至少 1 个普通 MySQL 协议连接、≥1 个已挂 Schema。真实前台 Chrome 1920×1080；浏览器与 API 耗时分列。现场远程库仅作背景，不作为 PASS 环境。

**登记基线（优化前，2026-12-02 远程现场，供叙事；验收用本机）**：

- `poc_cscec8_debt` 冷 `refresh=1`：`latencyMs`≈5.5–7s（6 表）；暖内存缓存 wall≈57ms；连通测试≈5.9s。

**listReady**：从激活目标 Schema 的入口开始计时，到达 [REQ-0167 的共同判定](lucy-20261202-continuous-discovery-webui-switch-spec.md#listready-共同判定) 为止。SC-01～03 的性能样本须成功并有对应手动 API 请求与预期来源。每次采样都绕过浏览器查询缓存，按场景保留或清除服务端人工内存缓存。失败结果只进入失败场景记录。

- SC-01（快照暖展开）：同会话先保证该 Schema 有合格成功快照（持续感知一轮或测试注入），清空／绕过进程内人工内存缓存后，点「查看表清单／N 张表」≥5 次：API wall **p50 ≤ 300ms**；浏览器至 listReady **p50 ≤ 500ms**；该次请求**不得**触发 `ktx sql` 或 metadata channel 连库（须有服务端探针／计数或等价取证）。
- SC-02（内存暖展开）：同 Schema 先一次成功 live 写入人工缓存后，在 TTL 内再展开 ≥5 次：API wall **p50 ≤ 300ms**；listReady **p50 ≤ 500ms**；**0** 次新的探测队列 live 执行（可与 SC-01 分跑）。
- SC-03（MySQL 手动冷读）：持续感知关闭，使用普通 MySQL，在无合格快照和人工缓存或手动带 `refresh=1` 时强制冷读。单测／探针证明 metadata channel 可用时 **0** 次 `ktx sql`，通道不可用时回退 `ktx` 并返回 `status=ok` 或诚实 `reason`。本机 demo 冷 API wall **p50 ≤ 2000ms**（≥5 个成功样本，可去掉一次进程冷启动），浏览器至 `listReady` 另记。
- SC-04（`refresh=1` 旁路）：有合格快照时给目标 Schema 的真实手动请求传 `refresh=1`，须实际读库，响应来源为 `live` 或等价。浏览器可在测试中附加查询参数并放行真实请求，无需新增产品控件。表集合与同刻库内金样本一致，注释及列数按既有 MySQL 合同校验。
- SC-05（Spec 190 守恒）：验满页、失败词表、人工与自动缓存及队列分键、失败快照不可作成功清单。对同一个普通 MySQL Schema 用探针证明 `manual` 冷读走 metadata channel，而 worker 的 `automatic` 轮询仍用既有通道（`0×metadata channel`），不消费人工缓存或成功快照，即使表清单无变化也推进成功快照。用既有 API 或测试夹具启用后台感知即可。
- SC-06（队列）：同时强制两个不同 Schema 的 live miss：仍受并发 1 约束（可观察到排队或串行完成）；`GET /api/health` 随后连续 3 次 200。
- SC-07（诚实失败）：制造连库失败时，展开区显示既有 reason 文案（如「无法连接数据库」），不得空白成功；「读取中...」须结束。
- SC-08：一次已授权 MCP 问数成功；连接概览导航入口仍可达。

## 核心流程（伪代码）

```text
GET /live-tables?schema&purpose&refresh?:
  assertSchemaIdent(schema)
  if purpose != manual: return existingAutomaticPath()
  if !refresh:
    if mem = peekManualCache(...): return mem with servedFrom=memory_cache
    if snap = loadSuccessSnapshot(conn, schema, generation)
       and age(snap.fetchedAt) <= LIVE_TABLES_MANUAL_TTL_MS:
      return okFromSnapshot(snap) with cached=true, servedFrom=snapshot
  # live
  submit liveTableProbeQueue:
    if mysql && !externalCatalog:
      try metadataChannel.run(nameListSql)   # allowlisted
      catch Unavailable: runSql(ktx)
    else: existing provider
    store manual cache; return servedFrom=live

worker tick: existing provider + refresh=true + purpose=automatic
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

库内表清单、持续感知、连接、Schema 沿用已登记词。快照／metadata channel／探测队列为内部工程用语，不进用户文案。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

沿用连接概览现有展开列表及其加载和失败状态。最终入口位置和计数按 REQ-0167 §10。

### Exceptions (If Any)

无。

### Follow-up Needed

REQ-0167 交付连接级持续感知配置和清单入口调整，两份套件分别取证。

## 交互合同

- 路由：/connections
- 基准页：/connections/enabled-tables
- 一件事：尽快看到某 Schema 在库内有哪些表。
- 状态：首访：列显示「查看表清单」或「N 张表」；空：不适用：零表成功由「0 条」覆盖，读取失败由「错误」覆盖；加载：「读取中...」；错误：既有 reason 文案；0 条：成功返回空列表且可辨认；成功：表名列表（列数可 0）；部分：不适用：单 Schema 一次读取
- 主动作：不做新 primary；展开／收起为既有链接按钮
- 决定信息：表名（及可选列数）
- 术语：库内表清单等已登记
- 台账：无新台账
- 状态维度：加载与成功、错误与成功须可区分，同一状态维度不得互相否定

## 元素清单

- E1｜/connections｜成功｜清单展开区｜`live-table-list-*` 显示表名，按共同 `listReady` 计时
- E2｜/connections｜加载｜清单展开区｜读取状态在结果到达后结束
- E3｜/connections｜错误｜清单展开区｜可见失败原因
- E4｜/connections｜首访｜清单入口｜依 REQ-0167 §10，库内目录有计数时显示 `N 张表`，无可用计数时显示「查看表清单」
- E5｜/connections｜0 条｜清单展开区｜成功且 0 表时有明确空清单状态
- E6｜/connections｜主动作｜查看表清单｜用现有链接按钮展开／收起
- E7｜/connections｜决定信息｜清单展开区｜表名可读，已有列数信息按既有行为展示

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0166](../backlog/entries/REQ-0166-live-tables-cold-read-perf.md)
- Plan：[lucy-20261202-live-tables-cold-read-perf-plan.md](../plans/lucy-20261202-live-tables-cold-read-perf-plan.md)
- UAT：[UAT-SUITE-LIVE-TABLES-COLD-READ-PERF](../qa/uat/suites/live-tables-cold-read-perf/suite.md)
- [与 REQ-0167 的文档审核记录](../reviews/2026-12-02-req0166-0167-final-document-review.md)
- Spec 190：[webui/docs/190-live-table-discovery-and-continuous-sync-spec.md](../../webui/docs/190-live-table-discovery-and-continuous-sync-spec.md)
- 共用交互：[REQ-0167 §10 及 listReady](lucy-20261202-continuous-discovery-webui-switch-spec.md#10-库内表数与清单入口)
- 同族进入性能：[REQ-0158](../backlog/entries/REQ-0158-enabled-tables-enter-perf.md)
