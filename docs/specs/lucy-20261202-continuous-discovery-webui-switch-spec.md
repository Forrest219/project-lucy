# 持续感知 WebUI 开关（连接卡）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 持续感知 WebUI 开关（连接卡） |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| 委托人 | xingchen |
| 基于材料 | Spec 190 §6.1／§7.7／§7.9／P6；方案 A；委托人 2026-12-02 选定 A；[REQ-0167](../backlog/entries/REQ-0167-continuous-discovery-webui-switch.md)；与 [REQ-0166](../backlog/entries/REQ-0166-live-tables-cold-read-perf.md) 正交；2026-12-02 通读审阅（P0×4／P1×5）对照 `ConnectionOverview`／`requireOwner`／`live-discovery`／`live-table-worker` |
| 适用范围 | 连接级持续感知配置与 Schema 表格展示 |
| 输出位置 | docs/specs/lucy-20261202-continuous-discovery-webui-switch-spec.md |
| 稳定 ID | REQ-0167 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜**功能合同已收口（2026-12-07）**。[收口记录](../reviews/2026-12-07-req0167-s5-closure-record.md)；测试台 **PASS**（[r4 补证](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4.md) 补齐 DWS-12 真实空 SQLite 显式 0 计数与前台分列计时，合 r1–r3 全必做闭环）。≠ 可上线 |
| 授权边界 | 委托人于 2026-12-02 明示确权并授予开发授权 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-02 委托人确认终稿，登记 S2。 |
| — | 2026-12-02 委托人授予开发授权，登记 S3。 |
| — | 2026-12-02 实现落地并通过合审，登记 S4｜待验收。UAT NOT RUN。 |
| v0.4-draft | 2026-12-02 冻结共用入口、库内目录计数和 `listReady`。与 REQ-0166 明确手动优化及后台边界，各自验收。 |
| v0.3-draft | 2026-12-02 纳入云端走查确认的三项改动，补齐 SC-10～SC-12 并同步 Spec 190 §7.9。 |
| v0.1-draft | 2026-12-02 初稿：连接卡开关＋间隔；owner 写。 |
| v0.2-draft | 2026-12-02 吸收审阅：owner＝`useAuthOptional().status.me.role==="owner"`（≠「编辑连接」禁用集）；open 模式禁用＋验收钉 required；不支持协议／`ops_evidence` 隐藏或禁用；落位定死为卡头下方独立条带（不塞 meta、不与「编辑连接」并列）；关闭时间隔 disabled 不 PUT；禁乐观更新；GET 失败降级；SC-05／07／文案与 `translate="no"` 补齐。 |

## 背景

Spec 190 已交付 `PUT /api/connections/:connId/discovery` 与连接概览只读「持续感知」列，但**没有**前台开关。P6 把「开关与间隔」留给后续 Spec。本条闭合该缺口，采用**方案 A**：连接级控件；Schema 行 `DiscoveryStateCell` 只读。

v0.1 草稿与现网冲突点（owner 误绑「编辑连接」、open 模式、`ops_evidence`／不支持协议、卡头拥挤、「关闭仍改间隔即 PUT」、乐观更新等）已在 v0.2 按代码事实修正。

2026-12-02 云端走查中，`mysql-aliyun` 的五行 Schema 重复显示配置间隔，长文案覆盖「维护启用表范围」。库内表数和清单入口还会并排显示相同数字。委托人确认将这三项纳入本草稿。

## 闭口层级

- 层级：功能合同
- 本条承诺：在本机 Docker demo **lean** 且 **WebUI 鉴权为 required** 下，合格连接的 owner 可通过卡内配置条启停持续感知并在开启时设置间隔。Schema 行可独立查看感知结果、展开库内表清单及维护启用表范围。按既有权限与资格限制配置写入，关闭后后台感知停止，已授权的纯 MCP 问数继续可用。
- 本条出口：SC-01 至 SC-12 在本条测试套件独立执行与判定。沿用既有手动读取接口和后台行为即可验收，REQ-0166 的实施或性能结果不构成前置。
- 不在本条出口：按 Schema 开关；差异管理／批量启用；REQ-0166；导航增删；改 Spec 190 探测／快照／失败词表；把 `requireOwner` 改成 `requireOwnerForOps`。
- 上线关系：本条收口不表示可上线；闭合 Spec 190 **P6** WebUI 开关；不重开 Spec 190 整包 S5。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 无直接操作 | 无新增问数步骤 | ＝ | 非目标 | — |
| P2 治理方 | 配置依赖 API，数量与清单入口重复，动作被遮挡 | 合格连接可在卡内配置，库内表数可直接打开清单，维护启用表范围仍可直达 | ↑ | SC-01、SC-02、SC-08、SC-10、SC-12 | 写失败可读（SC-04），无数量时仍可打开支持的清单（SC-12） |
| P3 运维方 | 每行重复配置，感知结果和操作挤在一起 | 卡内查看配置，Schema 行查看时间、暂停原因及差异，非 owner 可查状态 | ↑ | SC-03、SC-07、SC-10、SC-11 | 配置读取失败可重试（SC-11） |
| P4 管理层 | 不操作 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 开启后后台按间隔连库扫表 | 可关闭；关闭后 worker 不再对该连接 reconcile（§7.7） |
| 仅 `role===owner` 可写（`requireOwner`，open 下 PUT→401） | 非 owner／open 只读状态列；owner＋required 可改 |
| PUT 会重置 Schema 失败计数并把 paused→error | 下一轮成功感知后回到已开启；过渡「感知失败」可接受（SC-07） |
| 不支持协议不可开 | 隐藏或禁用＋原因；避免误开打出「已暂停」红条 |

## 范围

- 路由：`/connections`（**不改**导航 IA）。
- 接口：沿用 `GET`／`PUT /api/connections/:connId/discovery` 的请求、响应和 `requireOwner`。实现须满足下文的进程内写入一致性。
- 完成形态采用方案 A，沿用 v0.2 的权限、资格及写入约束。

### 1. 落位（硬冻结）

- 在每张连接卡 `.pl-connection-card-header` **下方**、Schema 资产表 **上方**，新增**独立条带**（建议 class `pl-connection-discovery-config`，`data-testid=discovery-config-<connId>`）。
- **禁止**把开关／间隔塞进 `.pl-connection-card-meta`（该区已有连通健康、只读徽章、刷新时间、向导、「更多」）。
- **禁止**写「与编辑连接并列」——「编辑连接」在 `connection-more-*` 菜单内，不在卡头。
- 每张合格连接卡仅展示一组开关与间隔。Schema 行「持续感知」列展示只读结果，状态规则见第 9 节。

### 2. 资格：哪些连接展示可写控件（硬冻结）

对齐 Spec 190 §6.1／`supportsTableList`（mysql／postgres 家族，含 StarRocks／Doris 等经 wire 归入 mysql／postgres 者）：

| 连接 | 控件 |
|---|---|
| 内置运维问数连接（`ops_evidence`／`OPS_EVIDENCE_CONNECTION_ID`） | **整组隐藏**（不渲染 `discovery-config-*`） |
| wire／engine／driver 判定为 sqlite、athena、sqlserver、oracle、unknown 等不支持表级清单者 | 可渲染只读说明条，或渲染开关组但 **整组 disabled**，可见原因（优先复用「当前数据库类型暂不提供库内表清单」）；**0** 条 PUT |
| mysql／postgres 家族（含 Doris／StarRocks 等归入者） | 按下方权限规则可写或禁用 |

前端资格判定须与后端 `resolveWireProtocol`＋`supportsTableList` 同口径（可抽共享函数或镜像规则）；禁止仅按「有无 Schema」决定。

### 3. 开关与间隔

- 开关：可见标签「持续感知」；`role="switch"`（或等价）；`data-testid=discovery-enable-<connId>`；专业标识外包 `notranslate`／`translate="no"`。
- 间隔：`<select>` 仅六档 `300000`／`900000`／`1800000`／`3600000`／`21600000`／`86400000`；文案「5 分钟」…「24 小时」；`data-testid=discovery-interval-<connId>`；无配置默认展示 **1 小时**。
- **关闭态（`enabled===false`）**：间隔控件 **disabled**，仍展示保留的 `intervalMs`；**不得**因改间隔发 PUT。开启后再改间隔才 PUT。
- **开启态**：改间隔 → PUT `{ enabled:true, intervalMs }`。

### 4. 写与缓存纪律（硬冻结）

- PUT 体必须显式 `{ enabled: boolean, intervalMs: number }`。
- 在途：开关与间隔 disabled，防重复提交。
- **禁止本地乐观更新**。以 React Query（或同等）缓存为单一事实源：`useMutation` 成功后 `setQueryData`／`invalidateQueries`；失败时 UI 保持写前缓存，不得「假装已开」。
- 成功后刷新该连接 discovery（及已加载的 table-diff）。
- 同一进程内，配置写入与 worker 状态落盘须以最新持久化配置为准。已提交的开关、间隔和暂停重置不得被旧轮次结果覆盖，并发修改不同连接须保留各自结果。关闭成功后，已连库的探测可以结束。排队中或尚未提交的探测须在连库前检查当前配置，不得在关闭后发起新探测。改间隔按最新配置安排后续轮次。

### 5. 权限与 open 模式（硬冻结）

- **可写判定**：`useAuthOptional()?.status?.me?.role === "owner"`（与 `McpPlayground` 一致）。**不是**「编辑连接」那套 `ops_evidence`／sqlite／athena／`!host` 禁用逻辑。
- 非 owner（required 模式下的运维等）：控件 disabled；提示文案与后端一致：**「仅所有者可调整持续感知配置」**；0×PUT。
- **`LUCY_WEBUI_AUTH=off`（open）**：前端无可靠 owner 会话；PUT 走 `requireOwner` → **401 AUTH_REQUIRED**。产品：配置条 **disabled**，提示「当前为开放登录模式，调整持续感知需开启鉴权并由所有者操作」（或同等）；0×PUT。
- **验收环境硬冻结**：UAT／功能验收必须在 **required 鉴权** 的 demo 上执行；open 模式仅作 SC-08b 可选冒烟（控件禁用），**不得**在 open 下主张 SC-01 通过。

### 6. GET 加载／失败

- 加载中（discovery query pending）：控件 disabled，不得可点开。
- **GET 失败／超时**：不得渲染成安静的「未开启 + 可点开关」。须显示可读失败（条带内错误或既有 notice）＋可重试；开关保持不可提交。`data-testid=discovery-config-error-<connId>`（或等价）。

### 7. PUT 副作用（如实披露，非缺陷）

任一成功 PUT 会：重置该连接各 Schema `consecutiveFailures`、将 `paused` 置为 `error`、写 `recordConfigChange`。因此：

- 关闭态禁止改间隔发 PUT（本条已禁），避免无意义审计与暂停重置。
- 开启或关→开后，在下一轮 worker（tick 默认 30s）成功前，Schema 列可能短暂显示「感知失败」或「尚未感知」。成功后应显示「上次感知」和对应时间，SC-01／SC-07 的跑次需记录观察窗。

### 8. 设计系统

既有页增量；无 Switch 原语时用 `role="switch"` 的 checkbox；禁止新色板与 `window.confirm`。用户可见字符串与专业标识按术语标准；连接 ID／引擎徽章等继续 `translate="no"`。

### 9. Schema 行的感知结果与操作列

- 开启后，成功行显示「上次感知」及该 Schema 最新成功快照的 `snapshotAt`。确认没有成功快照时显示「尚未感知」。暂停行显示「持续感知已暂停」及具体原因，失败行显示「感知失败」及已知原因，并保留可获取的上次成功时间。快照落盘失败的本次完成时刻不能覆盖上次成功时间。表清单差异按当前与上一份成功快照计算，沿用「新增／已消失／列数变化」计数，三者均为 0 时省略。
- 连接关闭时，卡内开关表达关闭，行内用 `—` 并为辅助技术说明「持续感知未开启」。配置读取失败在卡内提供错误与重试，相关行用 `—` 并说明状态暂不可用。其他连接和可用的 Schema 操作仍可操作。
- 感知文案在本列内换行，保证暂停原因与差异计数完整可读。「维护启用表范围」及「更多」保留独立的可点击区域及键盘焦点。清单展开、长 Schema 名和长原因均不得遮挡操作列。

### 10. 库内表数与清单入口

- 保留「库内表数」列，由既有 `live-schemas` 库内目录计数提供 `N 张表`，含 `0 张表`。支持清单的 Schema 以该数字作为带展开指示的按钮，点击或键盘激活后读取或复用缓存中的该 Schema 库内表清单。按钮给出「查看库内表清单」的可访问名称及展开状态。移除独立的「库内表清单」列。
- 库内目录尚无可用计数时，支持清单的 Schema 仍提供「查看表清单」，库内目录的加载、缺失或失败原因在同一单元格可读。协议不支持时显示原因与可用计数，入口不可用。清单自身的加载、空结果、失败均在展开区表达。手动读取失败可重试，展开结果显示表名及可用列数。
- 列表展开沿用既有 `live-tables?purpose=manual` 的按需读路径。库内目录计数、清单结果、已发现表数与已启用表数各自保留原有来源。无论清单来自快照、人工内存缓存还是实际读库，返回条目数均不覆盖按钮计数。
- 保留共用定位符 `live-table-list-toggle-<conn>-<schema>`（入口）和 `live-table-list-<conn>-<schema>`（展开区）。合并前后的性能验收均用这两个定位符定位同一 Schema。
- REQ-0166 的 MySQL metadata channel 优化只用于 `purpose=manual` 的普通 MySQL 冷读。持续感知 worker 继续走既有自动通道，以 `refresh=true` 在每轮实际读库并推进成功快照。开启感知可能提供可复用快照，关闭后手动入口仍可用。

#### listReady 共同判定

两份 UAT 都从用户激活目标 Schema 的入口开始计时。入口 `aria-expanded=true`、展开区可见、加载状态结束，并出现本次可辨认的结果，四项齐备即为 `listReady`。结果只取以下一种：

- 成功有表，至少一个表名可见。
- 成功 0 表，明确的空清单状态可见。
- 读取失败，明确的失败文案可见，并可识别已有的具体原因。

按钮上的数字和空白区域均不足以判定。REQ-0167 记录各结果的前台计时与实际发出的 API 耗时，功能验收核对各状态。REQ-0166 按自己的时延门槛，仅用有相应手动 API 请求且读取来源已验证的成功样本计算性能 p50。

## 非目标

- 不按 Schema 开关；不批量「全部连接开启」。
- 不做差异管理、批量补 Manifest／启用表。
- 不改 live-tables 冷读（REQ-0166）；不把 `requireOwner` 改为 open 放行。
- 不新增一级／二级／页内 Tab。
- 不把 sidecar 手工编辑列为验收路径。

## 验收标准

**环境**：本机 Docker demo **lean**；**`LUCY_WEBUI_AUTH` 为 required（非 off）**；至少 1 个 **mysql／postgres 家族**连接且 **≥1 个已配置 Schema**（SC-01／05 列断言前置）。真实前台 Chrome 1920×1080；浏览器与 API 分列。owner 为主；SC-03 需非 owner 夹具。

- SC-01（开启）：owner 在**合格连接**的独立配置条打开开关 → PUT 200；`discovery-enable-*` 为开；`GET enabled===true`；该连接 Schema 成功后显示各自的「上次感知」时间（允许短暂「感知失败」／「尚未感知」，须在跑次注明观察窗）。
- SC-02（开启态改间隔）：开启态改间隔 → PUT 含新 `intervalMs`；UI／GET 一致；选项仅六档。关闭态间隔 disabled，改 UI 不得发 PUT（同跑次 Network 证）。
- SC-03（非 owner）：disabled＋文案「仅所有者可调整持续感知配置」；0×PUT；配置不变。
- SC-04（写失败）：注入 PUT 4xx／5xx → 可见失败；控件与 GET／缓存一致；不假装已开（无乐观残留）。
- SC-05（关闭＋停扫）：owner 关闭后 GET 返回 `enabled===false`，卡内开关关闭，行内 `—` 有「持续感知未开启」的可访问说明。用原本会到期的连接覆盖至少一个实际 worker tick，观察至少 35 秒并跨过原定下次探测时刻。探针确认关闭后没有新发起该连接的 automatic 探测。另以可控在途轮次验证关闭后已发出的读取可结束，后续 Schema 不再新探测，旧轮次落盘和重新读取后开关仍关闭。
- SC-06（多连接隔离）：只打开合格连接 A，B 的开关和间隔保持原值。用受控并发写入验证两张卡的修改均能保存，并验证在途旧轮次结束后不会覆盖新间隔或恢复被清除的暂停状态。
- SC-07（暂停恢复＋过渡态）：存在 paused Schema 时，先看到暂停及具体原因。owner 关→开或开启态改间隔触发 PUT 后，失败计数重置（单测／sidecar 可证），允许先见「感知失败」，后续成功 tick 后恢复显示「上次感知」及时间。
- SC-08（主路径）：已授权 MCP 问数成功；连接概览可达；无新导航项。
- SC-09（资格）：`ops_evidence` 无 `discovery-config-*`；至少一不支持协议连接（若环境有 sqlite／athena 等）控件隐藏或 disabled＋原因，0×PUT。open 模式（可选）：控件 disabled，0×PUT，不主张 SC-01。
- SC-10（操作列）：在真实前台 Chrome 1920×1080，至少一张多 Schema 卡覆盖长 Schema 名、长暂停原因和非零差异。清单收起及展开时，感知文案均不进入操作列。鼠标和键盘均可独立操作「更多」与「维护启用表范围」，后者带正确连接和 Schema。保留展开状态截图及操作证据。
- SC-11（配置与结果）：同一多 Schema 连接只有一组开关和间隔。调整后卡内显示服务端确认的值，各行各自显示成功时间、尚未感知或带原因的异常。用不同时间与非零差异验证行级信息仍可区分，零差异不显示。快照落盘失败时核对上次成功时间未被本次完成时间覆盖。注入 discovery GET 失败时可重试，且失败卡的状态不误报关闭，其他连接及可用的行操作可继续使用。
- SC-12（单一清单入口）：支持协议的 Schema 仅有一个库内表数／清单入口，有计数时显示 `N 张表`（含 0），无可用计数时仍能用「查看表清单」展开，且持续感知关闭时也可手动读取。键盘可切换展开，显示正确 Schema 的表名、可用列数以及清单空／失败态，失败可重试。不支持协议时说明原因。使用三个来源数量不全相等的夹具核对各自计数，另用清单结果数量与库内目录计数不同的样本确认展开不会覆盖计数。网络证据须表明首屏不发手动 `live-tables`，用未命中浏览器缓存的展开验证手动读取路径，且清单交互无写请求。记录导航至 Schema 表可操作，以及展开至 `listReady` 的有表、空清单和失败三种结果，浏览器和实际 API 耗时分列。性能门槛由 REQ-0166 单独判定。

## 核心流程（伪代码）

```text
# 资格
if conn.id == ops_evidence: render nothing
if not supportsTableList(resolveWireProtocol(conn)):
  render disabled strip + reason; return

isOwner = auth?.status?.me?.role === "owner"
openMode = auth indicates open / no admin session for owner writes
canWrite = isOwner && !openMode

discoveryQuery = useQuery GET discovery
if discoveryQuery.isError: render error+retry; controls not submittable
if discoveryQuery.isPending: controls disabled

enabled = discoveryQuery.data.enabled
intervalMs = discoveryQuery.data.intervalMs ?? 3600000

# 无乐观更新：checked/value 只来自 query data；mutating 时 disabled
switch: disabled=!canWrite || mutating || !supports
        onChange=v -> mutate PUT { enabled:v, intervalMs }
select: disabled=!canWrite || mutating || !enabled   # 关闭态不可改
        onChange=ms -> mutate PUT { enabled:true, intervalMs:ms }

on mutate success: setQueryData/invalidate discovery (+ table-diff)
on mutate error: toast; cache unchanged

server config write: commit latest per-connection config in serialized file update
worker state write: apply state only if its config revision is still current
worker next schema: check that the connection is still enabled for this round
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

非 owner 提示必须与后端一致：**「仅所有者可调整持续感知配置」**。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`（增量；非新页）

### What This Change Follows

沿用既有页头、数据表、状态样式和行操作。感知配置条独立，表格列内可换行，清单入口可用键盘展开。

### Exceptions (If Any)

无 Switch 原语 → `role="switch"` checkbox；Plan 注明。

### Follow-up Needed

无导航 IA 变更。

## 交互合同

- 路由：/connections
- 基准页：/connections/enabled-tables
- 一件事：对支持协议的连接打开／关闭持续感知；开启后设定间隔。
- 状态：首访：条带反映 GET，清单默认收起；空：无合格连接则无条带或仅禁用说明；加载：配置控件不可提交，清单局部加载；错误：配置及清单错误可读可重试；0 条：可展开的 0 张表及清单空态；成功：配置与 GET 一致，清单显示表名和可用列数；部分：单卡失败不影响其他卡，计数缺失时可读取支持的清单
- 主动作：维持现有 PageHeader primary；不做新增主动作
- 决定信息：连接的启停和间隔、Schema 的感知时间与暂停原因、独立的三类表数与清单入口
- 术语：持续感知等已登记
- 台账：无新台账
- 状态维度：GET 失败与未开启分列，PUT 过渡失败与永久失败分列（SC-07），同一状态维度不得互相否定

## 元素清单

- E1｜/connections｜成功｜独立配置条｜`discovery-enable-<id>` 反映 enabled
- E2｜/connections｜间隔输入｜独立配置条｜`discovery-interval-<id>`；关闭态 disabled
- E3｜/connections｜加载｜独立配置条｜pending 时不可提交
- E4｜/connections｜错误｜条带／Toast｜PUT 失败可读
- E5｜/connections｜决定信息｜Schema 持续感知列｜上次成功时间、尚未感知或带原因的异常，非零差异可见
- E6｜/connections｜首访｜非 owner｜disabled＋「仅所有者可调整持续感知配置」
- E7｜/connections｜读取失败｜独立配置条｜GET 失败：错误＋重试，非假「未开启」
- E8｜/connections｜空｜ops_evidence／不支持协议｜无合格连接时隐藏或禁用并说明原因
- E9｜/connections｜部分｜连接卡｜单卡操作失败时其他连接保持可操作
- E10｜/connections｜主动作｜持续感知配置条｜启停与间隔由条带提交，沿用页头动作层级
- E11｜/connections｜清单展开｜库内表数列｜每 Schema 一个入口，鼠标和键盘可展开并查看该 Schema 的表名及可用列数
- E12｜/connections｜行内操作｜Schema 行｜清单或长感知文案展开时，行内操作保持独立可用
- E13｜/connections｜0 条｜库内表数列｜可展开 0 张表并显示清单空态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 关联

- 需求正文：[REQ-0167](../backlog/entries/REQ-0167-continuous-discovery-webui-switch.md)
- Plan：[lucy-20261202-continuous-discovery-webui-switch-plan.md](../plans/lucy-20261202-continuous-discovery-webui-switch-plan.md)
- UAT：[UAT-SUITE-DISCOVERY-WEBUI-SWITCH](../qa/uat/suites/continuous-discovery-webui-switch/suite.md)
- [与 REQ-0166 的文档审核记录](../reviews/2026-12-02-req0166-0167-final-document-review.md)
- Spec 190：[§7.9 展示约定](../../webui/docs/190-live-table-discovery-and-continuous-sync-spec.md#79-ui最小展示)及 P6
- 手动清单读取性能：[REQ-0166 Spec](lucy-20261202-live-tables-cold-read-perf-spec.md)。共用入口和 `listReady`，功能与性能分别验收。
