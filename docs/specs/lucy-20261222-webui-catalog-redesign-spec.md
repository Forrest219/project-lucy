# Lucy WebUI 全站新界面 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（功能合同）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-22／待评审裁决（建议 `v0.45.0` 的 UX/UI 轨道，见 R3） |
| 功能编号 / 优先级 | `REQ-0305`／`P1`（建议） |
| 台账号 | 无 |
| 阶段 | **S1** |
| 状态 | S1｜v0.1 草案，待评审。未终稿确权；未获开发授权；**≠ 功能合同收口；≠ 可上线** |
| 授权边界 | 只用于评审。评审通过不等于可以写代码；改运行代码前须由委托人另发开发授权 |
| 需求来源 | [REQ-0305](../backlog/entries/REQ-0305-webui-catalog-redesign.md) |
| 配对 Plan | [lucy-20261222-webui-catalog-redesign-plan.md](../plans/lucy-20261222-webui-catalog-redesign-plan.md) |
| 目标稿 | [可点击原型](../design/webui-catalog-redesign/prototype.html)（下载后用浏览器打开）· [目标截图](../design/webui-catalog-redesign/target/) · [现状截图](../design/webui-catalog-redesign/current/) |
| 测试台 | `UAT-SUITE-WEBUI-CATALOG-REDESIGN`（待建；本 Spec 不主张 UAT PASS） |
| 夹具档 | `lean`，复用已有卷；水位见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。P01 和 P08 另在 `scale` 档看一次大目录 |
| 事实基线 | `main` @ `93c28f0`。页面元素、接口和字段都在这个提交的演示环境里逐页核对过 |

## 0. 先看这里

**要做什么。** 把 Lucy WebUI 的 41 个页面换成一套新界面。风格参考 dbt Catalog 和 KTX 官方界面：白底主区、暖纸底侧栏、资源类型色块、少框线、大标题、数字成带。首页改成一张授权链路图，直接回答「现在有没有 Agent 能查到数，断在哪」。

**怎么上线。** 新旧界面并存。左下角账户菜单里有「试用新界面」开关，默认关闭，每人在自己的浏览器里选。关闭时，旧界面和改动前一样。

**不动什么。** 后台程序、接口、权限语义、指标口径、导航分组、菜单项、页内 Tab、路由。

**怎么读这份文档。**

| 你是谁 | 读哪些 |
|---|---|
| 评审人 | §0、§1（要裁决的 8 件事）、§6 里你负责的页面 |
| 开发者或 AI | §2 到 §5 通读一遍，§6 只读当前批次的页面，再读配对 Plan |
| 测试 | §6、§8 和文末的元素清单 |

**发生冲突时，以谁为准。** 从高到低：本 Spec 正文 → 目标截图 → 原型代码。演示数据里的数字只是示意，以接口返回为准。

## 1. 需要评审裁决的事

下面 8 件没有裁决前，不能终稿确权。每件都给了建议。

| 编号 | 问题 | 为什么要裁决 | 建议 |
|---|---|---|---|
| R1 | 视觉方向是否从「保持现有，只做精修」改成本 Spec 的新界面 | [0.45 UX/UI 方向](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) 的 D1 在 2026-12-07 拍板为「保持现有，做精修」，REQ-0214 的四份 Spec 都按它写。本 Spec 与 D1 直接冲突 | 改。D1 由本 Spec 取代；D2（冻结导航）继续有效。REQ-0214 的分工见 §7 |
| R2 | 首页是否放 Agent、Token、角色的状态 | [Spec 142](../../webui/docs/142-overview-focus-and-restraint-spec.md) 明确规定不放 | 放。只修订 §7 列出的条款，「不显示 ACL 拒绝次数」「不写高风险」继续有效 |
| R3 | 目标版本和容量 | `v0.45.0` 范围单写明 0.40 核心五道闸锁仓前不启动 0.45 运行代码，且 UX 与 AI 两条轨道容量已偏紧 | 挂 `v0.45.0` 的 UX/UI 轨道，替换原「视觉精修」一波，不另加一波 |
| R4 | 汇总状态是否统一成四个词：正常、需关注、阻断、未开始 | 现在首页用「待处理／提醒」，连接用「通／需关注」，术语标准里「阻断」已有四种含义 | 只在三处汇总场景用四个词：首页待处理、链路镜头「状态」、检查结果。对象自己的状态继续用已登记的词，例如「已完成」「待修复」「校验失败」 |
| R5 | 免登录（开放模式）下要不要有开关 | 开放模式没有账户菜单，演示环境常用这种模式 | 要。开放模式下放在侧栏底部「系统手册」旁边，仍不显示账户和退出 |
| R6 | 语义表详情把「变更审阅」从独立右栏改到属性下面，是否接受 | 审阅区变窄，长 Diff 要点「放大」看 | 接受。加「放大查看」，用现有抽屉打开完整 Diff |
| R7 | 访问日志是否加「列设置」 | 现在 14 列，1440 宽下要横向滚动；这是新增小功能 | 加，只存本浏览器。不同意就保留横向滚动 |
| R8 | 品牌橙改成 `#ff8a4c`，暗色主题本期不做 | 影响设计系统取值。代码里现在是 `#ff5a3d` | 接受。新橙只作装饰，不用于文字（在白底上对比度不够） |

## 2. 范围

### 2.1 目标

1. 打开新界面后，41 个页面用同一套壳层、标题、表格、指标、状态和空态。
2. 首页一句话说清有没有 Agent 能查到数，并指到该处理的那一页。
3. 每种资源有固定的类型色块，用户在列表、详情、链路图里看到的是同一个。
4. 每一页的空、错误、无结果都写清原因，并给出下一步。

### 2.2 非目标

- 不增删改导航分组、菜单项、页内 Tab、路由。原型里和现状不同的地方，以现状为准。
- 不改接口、数据库、权限、指标口径、发布和保存流程。
- 不做暗色主题，不做手机窄屏。桌面最小宽度仍是 1200。
- 不替换访问关系图的桑基画布。
- 不顺手修旧界面的问题，旧问题单独登记（§9）。

### 2.3 原型里不能照抄的地方

原型用来看样子，不是数据合同。下面这些已经从目标稿里去掉；更早版本的原型里如果看到，不要做：

| 早期原型里有 | 为什么不做 |
|---|---|
| 侧栏菜单后面的数字 | 每个页面都要多发好几个请求，拖慢首屏 |
| 「DEMO」环境标、明暗切换按钮 | 没有环境字段；暗色不在本期 |
| 页面顶部面包屑 | [Spec 42 的规则](../../webui/docs/06-navigation-ia.md)：一级页面不渲染面包屑 |
| 首页 H1 直接写成结论 | 发版检查 UX-R05 要求 H1 与侧栏同名。结论放在 H1 下一行 |
| 表详情的「概览」「访问权限」Tab | 属于 Tab 变更，要另走导航确认 |
| 「AI 拟好 3 条描述」「7 个字段待补」 | 列表接口没有这两个数 |
| Wiki 里「文中指标和语义层对照」 | 没有接口支撑 |
| 各 AI 客户端的接入状态 | 没有接口支撑 |
| Agent 列表的状态列 | 与 [Agent 名册 Spec](lucy-20261030-agent-roster-spec.md) 冲突 |

## 3. 设计原则

1. **先给结论，再给明细。** 页头第一眼看到的是事实，不是功能介绍。
2. **一层框就够。** 面板里不再套面板。表格不加外框，只有一条顶线。
3. **颜色有固定含义。** 类型色块表示「这是什么」，圆点表示「现在怎样」，品牌橙只做点缀。
4. **数字要大，标签要小。** 指标连成一条带，不做一张张卡片。
5. **空态是指路牌。** 写清为什么空、下一步去哪。
6. **不发明数据。** 接口没有的数不画。取不到写「—」和原因，不写 0。

## 4. 全局规则

### 4.1 开关

- 位置：账户菜单「系统手册」下方，文字「试用新界面」，右侧显示开关状态。开放模式的位置按 R5。
- 语义是勾选项（`role="menuitemcheckbox"`），不是导航入口。
- 存浏览器本地，键名 `lucy.ui.version.v1`，值只认 `new`；其他值、读不到都按旧界面处理。
- 根元素加 `data-ui="new"` 表示新界面。旧界面不写这个属性。
- 点击立即生效，不刷新，菜单保持展开。首次渲染之前就要设好，不能先闪旧界面。
- 存不进去时，本页照常切换，并提示「浏览器没有保存这次选择，刷新后会恢复旧界面」。
- 布局不同的页面，新旧两套组件并存：页面入口按开关选一套，数据请求和业务逻辑共用，不复制第二份。

### 4.2 颜色

全部写成变量，只在 `:root[data-ui="new"]` 下生效。规则里用变量，不写裸色值。

| 用途 | 变量 | 值 |
|---|---|---|
| 主区底色 | `--token-color-bg-base` | `#ffffff` |
| 侧栏底色 | `--lucy-sidebar-bg` | `#faf9f6` |
| 弱底色（分组行、资源树） | `--token-color-bg-subtle` | `#f9f7f3` |
| 填充底色（分段控件、标签） | `--token-color-bg-muted` | `#f3f0ea` |
| 标题和主文字 | `--token-color-fg-default` | `#1b2b33` |
| 正文 | `--token-color-fg-body` | `#33444c` |
| 辅助文字 | `--token-color-fg-muted` | `#66625c` |
| 最浅文字 | `--token-color-fg-subtle` | `#706b64` |
| 线 | `--token-color-border-default` | `#e6e2db` |
| 弱线（行分隔） | `--token-color-border-muted` | `#f0ede7` |
| 主按钮 | `--token-color-primary` | `#1b2b33` |
| 深色区 | `--lucy-deep` | `#14222a` |
| 链接和强调 | `--token-color-accent` | `#1f5f91` |
| 品牌橙（只作装饰） | `--token-color-brand` | `#ff8a4c` |
| 选中菜单底色 / 图标 | `--token-color-nav-active-bg` / `-marker` | `#e9e4da` / `#e2712c` |

状态色分两档：普通档只用于圆点和填充，文字必须用深档。

| 状态 | 圆点 | 文字 | 浅底 |
|---|---|---|---|
| 正常 | `#0ca678` | `#1a6b4e` | `#ecf7f2` |
| 需关注 | `#f08a3c` | `#8a4513` | `#fdf4ea` |
| 阻断 | `#e5484d` | `#a93226` | `#fdf0ef` |
| 未开始 | `#a9a297` | `#66625c` | `#f3f0ea` |

以上文字与底色的组合，对比度都在 4.5 以上。已逐对计算，最低的是最浅文字配填充底色，4.64。目标截图里最浅文字仍是稍浅一档的 `#77726b`，以本表为准。

### 4.3 资源类型色块

三字母代码加图标，出现在列表名称前、详情页标题前、链路节点上。

| 代码 | 资源 | 底色 | 字色 |
|---|---|---|---|
| SRC | 数据库连接 | `#a8ecd9` | `#0b4a3c` |
| SEM | 语义表 | `#cfe5fb` | `#134a78` |
| MET | 指标 | `#ffe3a1` | `#6b4800` |
| DOC | Wiki 文档 | `#e2dafb` | `#4a3493` |
| SKL | 业务 Skill | `#fbd3de` | `#8a2446` |
| AGT | Agent | `#ffd2b8` | `#8a3410` |
| ROL | 角色 | `#dcdfe6` | `#363d50` |
| TOK | Token | `#f3e0b8` | `#5f4610` |
| EVL | 评测 | `#c5ecec` | `#125252` |

- 旁边必须有名称文字。色块本身对读屏隐藏。
- 实现成一个组件 `ResourceTag`（`kind`、`size`），不在页面里手写样式。

### 4.4 字体和字号

| 用途 | 字体 | 字号 / 行高 / 字重 |
|---|---|---|
| H1 | Outfit，中文回落苹方、微软雅黑 | 32 / 1.25 / 400 |
| 区块标题 | 同上 | 18 / 1.35 / 500 |
| 指标数字 | Outfit | 30 / 1.25 / 400 |
| 正文 | Inter，中文同上 | 14 / 1.55 / 400 |
| 表格、辅助文字 | Inter | 13 / 1.45 / 400 |
| 最小字号 | Inter | 12；色块里的三字母代码例外，10 |
| ID、路径、代码 | Geist Mono | 随上下文 |

字体随包自带（`@fontsource-variable/outfit`、`inter`、`geist-mono`，均为 OFL-1.1），不连外网，不能被打成 `data:` 内联，否则会被现有安全策略拦下。旧界面不加载这些字体。

### 4.5 间距、圆角、线

- 主区内边距：上 26、左右 36、下 60。区块之间 20 到 28。
- 圆角：控件 7，菜单项 7，面板 10。不用阴影分层；只有浮层（菜单、弹窗、抽屉）有阴影。
- 控件高度 36；行内小按钮 32；点击区不小于 24。

### 4.6 组件

| 组件 | 规则 |
|---|---|
| 侧栏 | 宽 248 不变。分组标题灰色小字，菜单项 32 高。选中项用底色加橙色图标，不要左侧竖条。分组、顺序、图标、折叠记忆不变 |
| 页头 | 类型色块（有的话）、H1、一行说明或事实、右侧动作。可见动作不超过 3 个，最多 1 个 primary，超出收进「更多」。没有下边线 |
| 指标带 | 一条横带，上下各一条线，格与格之间一条竖线。标题、ⓘ、数字、副文的内容沿用 `MetricCard` 的合同 |
| 表格 | 用 `DataGrid`／`DataGridShell`。无外框，一条顶线；表头 13 号常规字；行高约 46；悬停整行变色。分组用浅底分组行。数字列等宽对齐 |
| 行操作 | 名称是主入口，永远可点。其余操作最多露出 1 个，其他进「更多」。只在悬停时显示的操作，键盘聚焦和触屏时也必须出现，并始终留在页面结构里 |
| 状态 | 圆点加文字，没有底色。同一格最多一个圆点 |
| 工具条 | 搜索、筛选、结果数排成一行，不加外框。筛选条件写入地址栏的页面保持原样 |
| Tab | 下划线式。选中用深色线。数量写在名称后面 |
| 分段控件 | 只用于时间窗和视图切换，不用于状态筛选 |
| 提示条 | 白底或浅底、细边、一个圆点、一句话、一个去处。同一页同时最多两条 |
| 空态 | 虚线框居中：色块（可选）、标题、原因、动作。没有权限做这个动作时，写明找谁 |
| 弹窗、抽屉 | 继续用 `ModalDialog`、`SideDrawer`、`ConfirmDialog`。焦点进入、Esc 关闭、关闭后焦点归还 |
| 图标 | 继续用 lucide，线宽 1.5 |

### 4.7 授权链路画布

新组件 `LineageCanvas`，用在首页、表详情右栏、Agent 页底部。访问关系图不用它。

- 五列固定顺序：连接、语义表、指标、角色、Agent。小画布可以只取其中几列。
- 节点：色块、名称（最多两行，完整名称在悬停和读屏文本里）、右上角一个镜头标签。
- 边：能走通的实线；断开的红色虚线加叉，叉的位置在断开的那一端。
- 点节点：点亮全部上下游，其余变淡；再点一次或按 Esc 取消。
- 镜头：类型、状态、语义、发布、权限。只换标签，不重新请求，不移动节点。
- 深色版用于首页，浅色点阵版用于其他页面。
- 键盘：Tab 按列、列内从上到下走；回车选中。画布下方有一份读屏可用的列表，内容与图一致。
- 系统设置了减少动态效果时，不播放流动动画。
- 不引入新的绘图依赖；布局用纯计算。节点超过上限时按 P01 的规则折叠。
- 三种失败：整张取不到，显示错误和重试；部分取不到，画能画的并注明缺什么；没有数据，显示空态。

节点和边从哪里来：

| 元素 | 来源 | 状态判断 |
|---|---|---|
| 连接 | `/api/project` 的 `connections`；`/api/admin/mcp-runtime/status` 的 `execution.status` | 服务为 `ok` 则正常；`unavailable`、`error` 则阻断；`unknown`、`stale` 则需关注 |
| 语义表 | `/api/sources` 中 `enabled` 的表 | `completion`：`done` 正常，`partial` 需关注，`not_started` 未开始，`validation_failed` 阻断 |
| 指标 | `/api/metrics/binding-options` 的 `measures` | 有口径则正常 |
| 角色 | `/api/admin/roles` 中 `source` 为 `yaml` 的角色（不含模板） | `invalid` 为阻断；`usageCount` 为 0 是未开始；其余正常 |
| Agent | `/api/admin/agents?view=roster&projection=summary` 中启用的 Agent | `permissionSummary.state` 不是 `ok` 为阻断；从没签发过 Token（`configured` 为 0）是未开始；签发过但现在没有可用的是需关注；其余正常 |
| 边 | `/api/admin/access-map` 的授权骨架；解析失败的主体见 `meta.grant.failures` | 失败的角色到它声明的连接之间画断开的边 |

「发布」镜头用 `/api/semantic-assets/publish-authority` 的 `pendingChanges` 按文件路径对应到表。

### 4.8 加载、错误、无结果

- 200 毫秒内能回来的不显示占位。占位和最终内容占同样大的位置，不跳动。
- 出错写三件事：什么没取到、可能的原因、能做什么。原始报错收进「技术详情」。
- 有旧数据时保留旧数据，标注时间，不清空。
- 「一条都没有」和「筛选后没有」用不同文案。后者一定有「清除筛选」。
- 一块失败不影响其他块。

### 4.9 可访问性和窄窗口

- 正文、辅助文字、状态文字对比度不低于 4.5。
- 所有动作能用键盘完成，焦点可见。
- 状态不只靠颜色，必须有文字或线型。
- 1440×900 和 1280×800 下没有整页横向滚动。1280 下右栏可移到主区下方，关键列不隐藏。

## 5. 核心流程（伪代码）

### 5.1 首页结论

```text
function overviewHeadline(project, runtime, agents):
  missing = names of required responses that failed          # project, runtime, agents
  if missing is not empty:
    return { level: 需关注, title: "暂时无法判断 Agent 能不能查数", reasons: ["没取到：" + missing] }

  # agents 来自 /api/admin/agents?view=roster&projection=summary：一次返回全部 Agent，不分页
  enabled = agents where agent.enabled
  if enabled is empty:
    return { level: 未开始, title: "还没有启用的 Agent", reasons: [], action: 新建 Agent }

  serviceDown = runtime.execution.status in ("unavailable", "error")
  serviceUnknown = runtime.execution.status in ("unknown", "stale")
  broken   = enabled where permissionSummary.state != "ok"    # 与 Agent 页「暂时不能查数」同一判断
  noTables = enabled where state == "ok" and permissionSummary.sourceCount == 0
  tokenless = enabled where credentialSummary.available == 0
  if any enabled where credentialSummary.state != "ok": 按「没取到：凭据状态」处理，不当成 0
  usable   = enabled minus broken minus noTables minus tokenless

  if serviceDown or usable is empty: title = "现在没有一个 Agent 能查到数", level = 阻断
  else if usable < enabled:          title = usable.count + " 个 Agent 能查到数，" + 其余数量 + " 个暂时不能", level = 需关注
  else:                              title = enabled.count + " 个 Agent 都能查到数", level = 正常
  if serviceUnknown: 在标题后加 "（问数服务状态未确认）"，level 至少为需关注

  reasons = 按顺序取前三条非空: 问数服务不可用 / broken / tokenless / noTables
  return { level, title, reasons }
```

不能用 `/api/project` 的 `ktxAvailable`：它在 `webui/server/project.ts:591` 写死为 `true`（见 §9 K2）。

### 5.2 首页待处理事项

```text
items = []
if serviceDown:                         items += 阻断  "问数服务不可用"            -> /admin/mcp-playground
if broken not empty:                    items += 阻断  N 个 Agent 的角色解析失败    -> /admin/roles（待修复）
if tokenless not empty:                 items += 需关注 "N 个 Agent 没有可用 Token" -> /admin/tokens
if mcpEndpoint not configured:          只在右侧「MCP 接入」显示，不进待处理
if pendingFileCount > 0:                items += 需关注 "N 个文件待发布"            -> /publish/workbench
if enabled tables with completion != done: items += 需关注 "N 张表待补语义"        -> /catalog（带筛选）
if eval runs in 30 days == 0 (已确认):   items += 未开始 "近 30 天没有评测"         -> /eval/cases
任何一项取不到数据: 不造条目，在区块底部写 "有 N 项暂时没取到"
排序: 阻断 > 需关注 > 未开始；同级按上面的顺序
```

### 5.3 首页加载顺序

```text
第一批（并行）: project, sources, diff-summary, agents, mcp-runtime/status  -> 结论 + 待处理 + MCP 接入
第二批（第一批画完后）: roles, access-map, binding-options, publish-authority, eval summary -> 画布和剩余条目
第二批失败不影响第一批已显示的内容
沿用 REQ-0150 的轻量读取：待发布数量只用 /api/diff-summary，不改回 /api/diff
```

### 5.4 界面选择

```text
beforeFirstRender:
  value = try read localStorage["lucy.ui.version.v1"]; on error -> none
  if value == "new": root[data-ui] = "new"
onToggle(next):
  set or remove root[data-ui]                # 先生效
  try write or remove storage; on error -> 提示不会保留
page(route):
  if root[data-ui] == "new" and route 已有新布局: render NewLayout(sharedHooks)
  else: render existing page                 # 没做到的页面只有新样式，不会空白
```

## 6. 逐页方案

每页写四件事：给谁看什么、怎么排、什么不能动、数据从哪来。空、加载、错误、主动作等检查项在文末元素清单里，按编号对应。

没写到的样式都按 §4。文案没写明的，沿用现有文案。

### 6.1 运行状态

#### P01 系统概览（`/overview`）

**一句话**：打开就知道：现在有没有 Agent 能查到数，断在哪，先处理哪一件。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p01.webp) · [现状](../design/webui-catalog-redesign/current/p01.webp) |
| 代码 | `webui/src/pages/Onboarding.tsx` |
| 数据 | `/api/project`、`/api/sources`、`/api/diff-summary`、`/api/admin/agents?view=roster&projection=summary`、`/api/admin/roles`、`/api/admin/mcp-runtime/status`、`/api/eval/runs/summary`、`/api/semantic-assets/publish-authority`；画布另取 `/api/admin/access-map`、`/api/metrics/binding-options`，首屏之后再取。 |
| 批次 | B2 |
| 验收清单 | E1–E11 |

布局：

1. 深色页头区：小号 H1「系统概览」；下一行大字写结论（算法见 §5.1）；再下一行最多三条原因，用分号隔开。右侧动作：「刷新首页数据」；存在「没有可用 Token」时再放「签发新 Token」（primary）。
2. 授权链路画布（§4.7）：连接 → 语义表 → 指标 → 角色 → Agent。右侧固定一栏显示选中节点的属性；没选中时显示五类对象的数量。
3. 下方两栏。左「待处理事项」：一行一件，顺序按 §5.2。右「MCP 接入」：Endpoint、对外地址状态，动作「复制 MCP 配置」「查看配置」「打开 MCP 调试台」。
4. 画布折叠规则：任一列超过 8 个节点时，只画有问题的和选中链路上的，其余合成一个「另外 N 个」节点，点它进入对应列表页。

保持不变和边界：

- 保留现有发布权威提示卡（`DetailReadinessSelfCheckCard`）和它的两个动作，放在画布下方、两栏上方。
- 不显示 ACL 拒绝次数，不出现「访问风险」「高风险」「质量快照」（Spec 142 的这部分继续有效）。

> 需要先裁决 R2：本页修订 Spec 142 的分区和待办条目。

#### P02 调用监控（`/ops/calls`）

**一句话**：看清 MCP 调用量、成败和耗时，出问题时知道去哪里查。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p02.webp) · [现状](../design/webui-catalog-redesign/current/p02.webp) |
| 代码 | `webui/src/pages/ops/CallMonitor.tsx` |
| 数据 | `GET /api/ops/call-monitor` |
| 批次 | B5 |
| 验收清单 | E12–E18 |

布局：

1. 工具条：时间窗分段控件、「每 30 秒刷新」开关。
2. 指标带 6 格：调用量、成功率、错误率、拒绝率、多数请求耗时（P95）、慢于多数请求。没有调用时数值写「—」并注明「没有调用」，不写 0%。
3. 有调用时，指标带下方画一张时序图，字段来自 `series`；没有调用时不画空坐标轴。
4. 两栏：左「工具调用排行」，右「最近失败与拒绝」。

保持不变和边界：

- 慢标记生效日期的说明保留，移到指标 ⓘ 里。

#### P03 使用概况（`/admin/usage`）

**一句话**：看 Agent、Token、数据表有没有真的被用起来。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p03.webp) · [现状](../design/webui-catalog-redesign/current/p03.webp) |
| 代码 | `webui/src/pages/admin/GovernanceOverview.tsx` |
| 数据 | `/api/admin/governance/overview`、`/agents`、`/tokens` |
| 批次 | B5 |
| 验收清单 | E19–E25 |

布局：

1. Tab 保持「数据访问／界面使用」。
2. 指标分两条带：上面 3 格资产活跃（Agent、Token、授权表），下面 4 格问询（真实问询、未上报查数会话、仅连接会话、浏览未问会话）。
3. 「按日问询」表格，边缘日标「未覆盖全天」。
4. 三栏排行：Agent、Token、表。

保持不变和边界：

- 指标名称、口径和 ⓘ 文案一字不改，它们登记在 KPI 合同里。
- Token 差异明细一句话和「打开审计对账」链接保留，放在第一条带下方。

#### P04 运维步骤（`/admin/ops-steps`）

**一句话**：按操作号找到某一步卡在哪、写入有没有丢。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p04.webp) · [现状](../design/webui-catalog-redesign/current/p04.webp) |
| 代码 | `webui/src/pages/admin/OpsSteps.tsx` |
| 数据 | `GET /api/admin/ops-steps` |
| 批次 | B5 |
| 验收清单 | E26–E32 |

布局：

1. 最上面一块三行：标准输出、文件副本、格式化，每行写状态和丢行数。
2. 工具条：搜索、状态筛选、「清除筛选」、结果数。
3. 一张表：步骤名、操作名、操作号、进入时间、步骤时长、状态、结果、原因码。进行中的排在最前，用分组行隔开。

保持不变和边界：

- 操作号完整可复制；列宽不够时单元格内换行，不截断。
- 「丢行计数只统计当前进程」的说明保留。

### 6.2 数据接入

#### P05 连接概览（`/connections`）

**一句话**：确认数据库连不连得上、每个 Schema 有多少表能查。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p05.webp) · [现状](../design/webui-catalog-redesign/current/p05.webp) |
| 代码 | `webui/src/pages/connections/ConnectionOverview.tsx` |
| 数据 | `/api/project`、`/api/sources`、`/api/admin/mcp-runtime/status`、`/api/catalog/reloads`，以及每个连接的 live-schemas、discovery、table-diff、test |
| 批次 | B1 |
| 验收清单 | E33–E40 |

布局：

1. 页头动作：「启动接入向导」「新建连接」（primary）。
2. 指标带 4 格：数据连接、缺 Manifest 的 Schema、已发现的表、未启用表。
3. 问数服务不可用时，在指标带下放一条阻断提示，带去处「打开 MCP 调试台」。
4. 每个连接一段：左边类型块 SRC、名称、引擎和地址；右边「通，14 ms」、「接入进度」、「添加 Schema」、「更多」。
5. 每段下面一张 Schema 表：Schema、Manifest 状态、库内表数、已发现表数、已启用表数、持续感知、操作。

保持不变和边界：

- 「更多」里收：重新拉取库内目录、刷新本地目录、编辑连接、删除连接。行内「更多」里收：查看 Manifest、下载、重新上传、从数据库读取表结构、移除 Schema。
- 「持续感知」开关和间隔的权限规则不变，挪到连接的「更多」下方一行。
- 数据库连得上和问数服务可用是两件事，不能合成一个状态。

#### P06 启用表范围（`/connections/enabled-tables`）

**一句话**：勾选哪些表进入语义层，保存前看清楚会改什么。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p06.webp) · [现状](../design/webui-catalog-redesign/current/p06.webp) |
| 代码 | `webui/src/pages/connections/TableWhitelist.tsx` |
| 数据 | `/api/connections`、`/api/sources`、每个连接的 tables |
| 批次 | B1 |
| 验收清单 | E41–E48 |

布局：

1. 工具条：搜索、连接筛选、Schema 筛选、状态筛选；右侧「已选 14 / 15 张」「全选」「反选」。
2. 一张表，按「连接 / Schema」分组：选择、表名（带 SEM 色块）、字段数、状态、操作。
3. 有改动时底部出现保存条：写清新增几张、移除几张，动作「保存变更」（primary）。

保持不变和边界：

- 保存、扫描、失败重试的流程和文案不变。
- 移出无效启用、存在性提示等规则不变。

#### P07 连通测试（`/connections/test`）

**一句话**：兼容页：单独测一个连接通不通。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/connections/ConnectionTest.tsx` |
| 数据 | `/api/connections`、`/api/project`、连接的 test |
| 批次 | B1 |
| 验收清单 | E49–E54 |

布局：

1. 连接选择、「重新测试连接」、结果面板。换新样式即可，不重新设计。

保持不变和边界：

- 不进主导航，路由保留。

### 6.3 业务上下文

#### P08 语义资产（`/catalog`）

**一句话**：从一堆表里快速找到要维护的那张，一眼看出哪些没写完。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p08.webp) · [现状](../design/webui-catalog-redesign/current/p08.webp) |
| 代码 | `webui/src/pages/Catalog.tsx` |
| 数据 | `GET /api/sources`：`completion`、`columnCount`、`measureCount`、`joinCount`、`authorizedAgentCount`、`semanticUpdatedAt` |
| 批次 | B1 |
| 验收清单 | E55–E62 |

布局：

1. 页头：SEM 色块、H1；说明行改成一行事实：14 张表、36 个指标、12 已完成、1 部分完成、1 未开始。原说明文字放进 H1 的 ⓘ。
2. 左侧资源树：全部连接 → 连接 → Schema，每行右侧写表数。
3. 右侧工具条：搜索、启用范围、语义状态、结果数；第二行：已选择数、选择全部筛选结果、批量下载、批量校验、导入语义资产包。
4. 表格按「连接 / Schema」分组：勾选、表名、语义状态、字段、指标、Agent 引用、语义更新时间、操作。原「结构」列拆成「字段」「指标」两列数字；关联数放进表名的悬停说明。

保持不变和边界：

- 「Agent 引用」数暂无法确认时显示「—」和原因，不显示 0。
- 「权限生效状态待确认」提示保留。

#### P09 语义表详情（`/catalog/:conn/:schema/:table`）

**一句话**：看懂一张表、改它的语义、知道改完会影响什么。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p09.webp) · [目标·字段 Tab](../design/webui-catalog-redesign/target/p09-fields.webp) · [现状](../design/webui-catalog-redesign/current/p09.webp) |
| 代码 | `webui/src/pages/TableEditor.tsx` |
| 数据 | `GET／PUT /api/sources/:conn/:schema/:table`、`/api/semantic-assets/publish-authority`、`/api/joins/candidates`；Agent 引用来自 `/api/sources` |
| 批次 | B1 |
| 验收清单 | E63–E71 |

布局：

1. 页头：返回语义资产；SEM 色块 + 表名；一行事实：连接 / Schema、语义状态、更新时间。动作：「校验」「更多」（导入 YAML、导出 YAML）「保存」（primary）。
2. 有未生效变更时，页头下放一条提示，动作「同步索引并生效」，权限规则不变。
3. Tab 保持现有五个：基础语义、字段、指标、分群、关联，名称后面带数量。
4. 主区左栏是当前 Tab 的编辑内容；右栏固定，从上到下：属性、变更审阅、链路。
5. 属性：连接、Schema、行粒度、字段数、指标数、分群数、Agent 引用、文件路径。
6. 变更审阅：保存状态、影响文件数、YAML Diff／YAML／校验三个切换，内容和现在一样，只是移到属性下面。
7. 链路：只画这张表的上下游（§4.7 的浅色小画布），进入可视区后才加载。

保持不变和边界：

- Tab 不增不减不改名；要加「概览」Tab 必须另走导航确认。
- 保存、未保存离开提示、YAML 往返、候选关系确认的逻辑都不改。
- `/joins/:conn/:schema/:table` 继续落到本页「关联」。

> 设计图里的字段数和类型是示意数据，以接口返回为准。

#### P10 业务 Wiki（`/wiki`）

**一句话**：找到业务文档、读懂它、管好谁能看。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p10.webp) · [现状](../design/webui-catalog-redesign/current/p10.webp) |
| 代码 | `webui/src/pages/WikiEditor.tsx` |
| 数据 | `/api/wiki`、`/api/admin/roles`、`/api/sources` |
| 批次 | B4 |
| 验收清单 | E72–E80 |

布局：

1. 左侧目录树：目录和篇数、搜索、新建目录、新建文档。
2. 没选文档时，右侧是当前目录的文档表：文档（DOC 色块、标题、路径）、Agent 权限、标签。默认打开第一个目录，不停在「从左侧选择」。
3. 阅读态：正文在中间，右栏放标签、关联表、可访问角色、文内目录。
4. 编辑态沿用现有三种模式，只换样式。

保持不变和边界：

- 页头动作在阅读态超过 3 个，按按钮规范收进「更多」：只留「编辑」（primary）和「更多」。
- 权限校验、版本历史、上传预检、移动和删除流程不变。

#### P11 业务 Skill（`/skills`）

**一句话**：看有哪些分析套路、哪些能用、谁能用。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p11.webp) · [现状](../design/webui-catalog-redesign/current/p11.webp) |
| 代码 | `webui/src/pages/skills/SkillList.tsx` |
| 数据 | `/api/skills` |
| 批次 | B4 |
| 验收清单 | E81–E87 |

布局：

1. 左侧：领域与 Skill 树。右侧：状态和校验状态筛选、结果数、表格。
2. 表格列不变：名称（SKL 色块 + 中文名）、域、状态、版本、负责人、校验结果。
3. 详情和编辑在右侧区域打开，元数据、触发词、前置依赖改成属性栏样式。

保持不变和边界：

- 预检、发布、角色授权流程不变。

#### P12 指标清单（`/metrics`）

**一句话**：登记业务指标的口径、负责人和绑定的表。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p12.webp) · [现状](../design/webui-catalog-redesign/current/p12.webp) |
| 代码 | `webui/src/pages/Metrics.tsx` |
| 数据 | `/api/metrics`、`/api/metrics/health`、`/api/metrics/binding-options` |
| 批次 | B4 |
| 验收清单 | E88–E95 |

布局：

1. 页头徽章「共 N 条、已认证、已绑表」改成指标带 3 格。
2. 工具条：搜索、业务域、治理状态、绑表进度。
3. 表格：指标名称 / 标识（MET 色块）、业务域、负责人、治理状态、绑表进度、最近更新、操作。点行打开抽屉。

保持不变和边界：

- 抽屉的三段结构、必填项和校验不变。
- 导入流程不变。

### 6.4 语义发布

#### P13 发布工作台（`/publish/workbench`）

**一句话**：看清这批要发什么、卡在哪、修好后一次生效。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p13.webp) · [现状](../design/webui-catalog-redesign/current/p13.webp) |
| 代码 | `webui/src/pages/publish/PublishWorkbench.tsx` |
| 数据 | `/api/semantic-assets/publish-authority`、`/api/diff`、`/api/semantic-assets/releases`、`/api/sources`、`POST /api/validate-changed` |
| 批次 | B4 |
| 验收清单 | E96–E102 |

布局：

1. 三段进度：审阅变更 → 校验 → 同步索引并生效。每段写状态和一句话说明。
2. 进度下方是主动作：「校验变更」「同步索引并生效」（primary）。不能点时写明原因。
3. 左栏「待发布变更」改成表格：文件（色块、文件名、目录）、所属表、变更、校验，按类型分组。点行打开现有的变更详情抽屉。
4. 右栏：校验没通过的项（逐条，带「去修复」）、最近发布。

保持不变和边界：

- 「本批一并同步，不能分文件勾选」必须保留。
- 影响核对、快照确认、恢复发布的弹层流程不变。
- 「全量重建索引」留在「更多」里，确认步骤不变。

#### P14 发布记录（`/publish/history`）

**一句话**：查历次发布改了什么、成没成功，需要时恢复。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p14.webp) · [现状](../design/webui-catalog-redesign/current/p14.webp) |
| 代码 | `webui/src/pages/publish/PublishHistory.tsx` |
| 数据 | `/api/semantic-assets/releases`、`/api/semantic-assets/publish-authority` |
| 批次 | B4 |
| 验收清单 | E103–E109 |

布局：

1. 工具条：时间窗、触发方式、重建索引状态、操作人、结果数。
2. 表格：发布时间、触发方式、操作人、变更范围、规模、生效状态、重建索引状态、操作。
3. 「序号」列去掉，默认按发布时间倒序。

保持不变和边界：

- 恢复抽屉和它的确认步骤不变。
- 发布权威提示卡保留，放在工具条上方。

### 6.5 质量评测

#### P15 评测用例（`/eval/cases`）

**一句话**：管理标准问题，看最近一次答对多少。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p15.webp) · [现状](../design/webui-catalog-redesign/current/p15.webp) |
| 代码 | `webui/src/pages/eval/CaseList.tsx` |
| 数据 | `/api/eval/domains` 及该评测域的用例接口 |
| 批次 | B6 |
| 验收清单 | E110–E117 |

布局：

1. 选了评测域后：指标带 3 格（Case 总数、最近完成 Run 通过率、最近完成 Run 失败数）、工具条、表格。
2. 表格：ID、类型、问题、指标、关联 Quiz、最近运行、操作。
3. 动作区：本地运行命令、上传运行结果、「新建 Case」。

保持不变和边界：

- `/eval/cases/:domain` 用同一页，评测域写在地址里。
- 预检和导入确认流程不变。

#### P16 用例编辑（`/eval/cases/:domain/:caseId`）

**一句话**：写清一条用例问什么、什么算对。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/eval/CaseEditor.tsx` |
| 数据 | 该用例的读取和保存接口 |
| 批次 | B6 |
| 验收清单 | E118–E123 |

布局：

1. 页头：返回评测用例；EVL 色块 + 用例 ID；动作「保存」（primary）。
2. 现有分区不变：元数据、问题 & 期望、SQL 断言、结果断言、关联 & 上下文、Raw JSON、YAML 预览。右栏固定放 YAML 预览。

保持不变和边界：

- 新建页 `/eval/cases/:domain/new` 用同一套布局。
- 断言字段和 YAML 往返逻辑不变。

#### P17 运行历史（`/eval/runs`）

**一句话**：看每次评测的通过率，找到要对比的那次。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p17.webp) · [现状](../design/webui-catalog-redesign/current/p17.webp) |
| 代码 | `webui/src/pages/eval/RunList.tsx` |
| 数据 | `/api/eval/domains`、`/api/eval/runs` |
| 批次 | B6 |
| 验收清单 | E124–E130 |

布局：

1. 工具条：评测域、结果数。
2. 表格：Run ID、评测域、状态、通过率、开始时间、触发原因。通过率画一条细进度条并写数字。

保持不变和边界：

- 「服务器运行」弹窗里的范围、触发原因和确认不变。

#### P18 运行详情（`/eval/runs/:runId`）

**一句话**：看这次哪些没过、和上次比变好还是变差。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/eval/RunDetail.tsx` |
| 数据 | 该 Run 的详情和对比接口 |
| 批次 | B6 |
| 验收清单 | E131–E136 |

布局：

1. 页头：返回运行历史；Run ID、状态、开始时间。
2. 指标带：通过、失败、通过率、耗时。
3. 对比：选一个 Run，表格列出 Case ID、对比 Run、当前 Run、变化。
4. 明细：Case ID、结果、语句、耗时；失败的排最前。

保持不变和边界：

- 长语句可展开，不截断。

#### P19 趋势监控（`/eval/monitor`）

**一句话**：看质量是在变好还是变差，有没有破线。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p19.webp) · [现状](../design/webui-catalog-redesign/current/p19.webp) |
| 代码 | `webui/src/pages/eval/Monitor.tsx` |
| 数据 | `/api/eval/domains`、`/api/eval/monitor/config` 及趋势接口 |
| 批次 | B6 |
| 验收清单 | E137–E142 |

布局：

1. 工具条：评测域、7d／30d／90d。标签不能被挤成竖排。
2. 指标带 4 格：最新通过率、最近运行、Top 失败用例数、红线状态。
3. 左「通过率趋势」折线图，画出红线和黄线；右侧依次是 Drift 分布、Top 失败用例数、告警阈值配置。
4. 下方「现场」表：客户端、调用、错误率。

保持不变和边界：

- 阈值的保存和校验不变。
- 少于两次评测不画线，写原因。

#### P20 现场提问（`/eval/field-questions`）

**一句话**：把反复出现的真实问法收成评测用例。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p20.webp) · [现状](../design/webui-catalog-redesign/current/p20.webp) |
| 代码 | `webui/src/pages/eval/FieldQuestions.tsx` |
| 数据 | `/api/eval/field-questions` |
| 批次 | B6 |
| 验收清单 | E143–E148 |

布局：

1. 表格：摘要、次数、语义版本、操作。
2. 收成用例前补问法的步骤用抽屉。

保持不变和边界：

- 权限拒绝的问法不出现在这里。

#### P21 安全评测候选（`/eval/security-candidates`）

**一句话**：把被拒绝的访问变成安全用例。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p21.webp) · [现状](../design/webui-catalog-redesign/current/p21.webp) |
| 代码 | `webui/src/pages/eval/SecurityCandidates.tsx` |
| 数据 | `/api/eval/security-candidates` |
| 批次 | B6 |
| 验收清单 | E149–E154 |

布局：

1. 左栏候选列表，右栏审定内容和 Diff。没有候选时整页只放一块空态，不留空的右栏。

保持不变和边界：

- 审定、生成 Diff 的步骤不变。

### 6.6 访问治理

#### P22 Agent（`/admin/agents`）

**一句话**：看哪些 Agent 能查数、哪些不能、为什么。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p22.webp) · [现状](../design/webui-catalog-redesign/current/p22.webp) |
| 代码 | `webui/src/pages/admin/AgentList.tsx` |
| 数据 | `/api/admin/agents`、`/api/admin/policy-runtime`；展开画布时取 `/api/admin/access-map` |
| 批次 | B3 |
| 验收清单 | E155–E163 |

布局：

1. 指标带 4 格不变：Agent 总数、近 N 天活跃 Agent、近 N 天业务调用量、暂时不能查数。「查看修复说明」展开在第四格下方。
2. 工具条合成一行：统计窗口、搜索、当前状态、角色、近 N 天活跃、结果数。统计时间放进指标 ⓘ。
3. 表格列不变：显示名/用户 ID（AGT 色块）、角色、Token、近 N 天业务调用量、最近业务使用、操作。
4. 角色解析失败时，在角色单元格里加一行「解析失败」，点开看原因。
5. 页面底部「谁能走到哪张表」：默认收起，展开才请求，用 §4.7 浅色画布（目标截图画的是展开后的样子）。

保持不变和边界：

- 按名册 Spec：已启用不放任何状态标记，未启用只标「已禁用」。不新增状态列。
- 新建、复制、启停、删除流程不变。

#### P23 Agent 详情（`/admin/agents/:userId`）

**一句话**：改一个 Agent 的资料和角色，看它最终能访问什么。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p23.webp) |
| 代码 | `webui/src/pages/admin/AgentDetail.tsx` |
| 数据 | `/api/admin/agents/:userId`、`/api/admin/roles`、`/api/admin/policy-runtime`、授权摘要接口 |
| 批次 | B3 |
| 验收清单 | E164–E169 |

布局：

1. 页头：返回 Agent；AGT 色块 + 显示名；动作「在 MCP 调试台试调」「变更历史」「更多」（删除）。
2. Tab 不变：基本信息、Token、权限预览、变更预览。
3. 右栏固定「生效边界」：可访问的连接、表、工具数和行限制，和当前草稿同步。

保持不变和边界：

- 基本信息一步保存、角色变更要确认 diff 的规则不变。
- 快捷键不变。

#### P24 Token 凭据（`/admin/tokens`）

**一句话**：知道哪些凭据还能用、哪些快到期，能单独吊销。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p24.webp) · [现状](../design/webui-catalog-redesign/current/p24.webp) |
| 代码 | `webui/src/pages/admin/Tokens.tsx` |
| 数据 | `/api/admin/tokens` |
| 批次 | B3 |
| 验收清单 | E170–E177 |

布局：

1. 指标带 4 格不变：可用、近 7 天业务活跃、30 天内到期、已过期 / 停用。
2. 工具条：搜索、Agent、状态、结果数。
3. 表格列不变：Token 标签 / 备注（TOK 色块）、所属 Agent、Token 核对提示、生效角色、最近业务使用、过期时间、操作。

保持不变和边界：

- 续期、定向吊销的确认步骤不变。
- 明文只在签发时显示一次。

#### P25 签发新 Token（`/admin/tokens/new`）

**一句话**：签发一个 Token，并当场把客户端接好。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p25.webp) |
| 代码 | `webui/src/pages/admin/NewToken.tsx` |
| 数据 | `/api/admin/agents`、`/api/project`、签发接口 |
| 批次 | B3 |
| 验收清单 | E178–E183 |

布局：

1. 单列表单：所属 Agent、Token 标签、设备名备注、过期时间和快捷预设。
2. 签发成功后换成结果页：明文、复制、下载配置、各客户端接入配置（Claude Code、Codex、Hermes、通用客户端）。

保持不变和边界：

- `/admin/agents/:userId/tokens/new` 用同一页，Agent 已选好。
- 离开结果页前提醒明文只显示一次。

#### P26 角色权限（`/admin/roles`）

**一句话**：看每个角色能访问什么、谁在用、哪个坏了。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p26.webp) · [现状](../design/webui-catalog-redesign/current/p26.webp) |
| 代码 | `webui/src/pages/admin/RoleList.tsx` |
| 数据 | `/api/admin/roles` |
| 批次 | B3 |
| 验收清单 | E184–E191 |

布局：

1. 指标带 4 格不变：Role 总数、使用中、未引用、解析异常。
2. 工具条：搜索、范围、高级筛选、结果数。
3. 表格：角色 ID / 说明（ROL 色块）、状态 / 来源、数据范围、MCP 工具、引用 Agent、配置写入时间、操作。「序号」列去掉。
4. 状态 / 来源里最多一个圆点：待修复优先，其次使用中、未引用；「正式」用灰字。

保持不变和边界：

- 正式 Role 与使用中可以同时成立，不能互相否定。
- 参考模板的查看和复制流程不变。

#### P27 角色详情（`/admin/roles/:roleId`）

**一句话**：配置一个角色能读哪些表、用哪些工具、看哪些行。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p27.webp) |
| 代码 | `webui/src/pages/admin/RoleDetail.tsx` |
| 数据 | `/api/admin/roles/:roleId`、`/api/connections`、`/api/admin/authorization-summary/role/:roleId`、`context-access` |
| 批次 | B3 |
| 验收清单 | E192–E198 |

布局：

1. 页头：返回角色权限；ROL 色块 + 角色 ID；引用数；动作「更多」（删除 Role）。不能删除时，原因写在「更多」的菜单项里。
2. Tab 不变：概览、可访问的表、允许的 MCP 工具、行级策略（可选）、使用情况。
3. 右栏固定「生效边界摘要」：数字用指标样式，变更前后并排。

保持不变和边界：

- 保存前的行策略预览、停用 Agent 披露、超时分级提示按 REQ-0294 执行。
- 授权摘要的分组和口径不变。

#### P28 新建 Role（`/admin/roles/new`）

**一句话**：一步步建好一个角色，最后一次确认。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p28.webp) |
| 代码 | `webui/src/pages/admin/RoleDetail.tsx`（mode=create） |
| 数据 | `/api/connections`、创建接口 |
| 批次 | B3 |
| 验收清单 | E199–E204 |

布局：

1. 四个 Tab 不变：基本信息、可访问的表、允许的 MCP 工具、行级策略（可选）。右栏「生效边界摘要」随填写更新。
2. 「用途说明」默认收成一行，可展开。

保持不变和边界：

- 复制角色用同一页。

#### P29 行权限视图（`/admin/row-policies`）

**一句话**：反查一张表：谁能看到哪些行。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p29.webp) · [现状](../design/webui-catalog-redesign/current/p29.webp) |
| 代码 | `webui/src/pages/admin/RowPolicyView.tsx` |
| 数据 | `/api/admin/row-policy/views/tables`、`filter-options` 及单表详情接口 |
| 批次 | B3 |
| 验收清单 | E205–E212 |

布局：

1. 工具条：连接、Schema、表、角色、Agent、全部表／仅受限表。
2. 解析失败时放一条提示，写明是哪几个角色，动作「去角色权限」。
3. 左栏表清单：表（SEM 色块）、角色数、Agent 数、有效行授予。右栏选中后显示每个角色的行策略和每个 Agent 的最终行约束。默认选中第一张受限表。

保持不变和边界：

- 本页只读。
- 快照身份信息收在「快照」里，长哈希换行，可复制。

#### P30 行策略模板（`/admin/row-policy-templates`）

**一句话**：把重复的行条件做成模板。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/admin/RowPolicyTemplates.tsx` |
| 数据 | `/api/admin/row-policy/templates` 及预演接口 |
| 批次 | B3 |
| 验收清单 | E213–E218 |

布局：

1. 左栏模板表：名称、说明、谓词、引用数。右栏：模板详情；点「新建模板」或「编辑」换成表单。
2. 删除收进详情的「更多」，不再单独占一块。
3. 输入框和按钮改用公共组件。

保持不变和边界：

- 必须先预演再保存、先预演再删除，规则不变。

#### P31 访问关系图（`/admin/access-map`）

**一句话**：对照授权路径和实际访问，找出闲置和越权。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p31.webp) |
| 代码 | `webui/src/pages/admin/AccessMap.tsx` |
| 数据 | `GET /api/admin/access-map` |
| 批次 | B5 |
| 验收清单 | E219–E225 |

布局：

1. 工具条合成一行：统计窗口、Schema 层、问询种类、访问等级、Agent、连接、定位。
2. Tab 不变：关系图、数据表。
3. 四格节点计数改成指标带样式。
4. 图例和口径说明收成一行，长说明放进 ⓘ。画布上方的大片空白去掉。

保持不变和边界：

- **桑基画布本身不换。** 流带宽度、闲置、需复核、确凿越权的画法由 Spec 187 和三份后续 Spec 规定。原型里的节点图只用于首页和小画布。
- 边明细抽屉、键盘清单不变。

#### P32 访问日志（`/admin/audit`）

**一句话**：追一次问询：问了什么、调了哪些工具、为什么被拒。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p32.webp) · [现状](../design/webui-catalog-redesign/current/p32.webp) |
| 代码 | `webui/src/pages/admin/Audit.tsx` |
| 数据 | `/api/admin/audit/turns`、`/api/admin/audit/facets`、`/api/admin/agents` |
| 批次 | B5 |
| 验收清单 | E226–E233 |

布局：

1. Tab 不变：问询记录、调用流水。
2. 常用筛选一行：时间窗、Agent、结果状态、问询种类、搜索。其余进「高级筛选」。
3. 「筛选计数」一大块改成可收起，默认收起，只显示不为 0 的项。
4. 表格保留全部列，默认显示：问询 ID、开始时间、问询时长、Agent、客户端、问询摘要、关联调用数、涉及数据表、结果；其余列在「列设置」里打开。表头统一对齐。
5. 点行打开现有的明细抽屉。

保持不变和边界：

- 筛选条件写入地址栏的规则、保存上次筛选、导出三种格式都不变。
- 「字段说明」「查看审计口径」保留。

> 「列设置」是新增的小功能，评审不同意时改为横向滚动，见 R7。

#### P33 审计对账（`/admin/audit-reconciliation`）

**一句话**：核对统计口径，解释数字为什么对不上。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/admin/AuditReconciliation.tsx` |
| 数据 | `/api/admin/audit/reconciliation/usage` 等 |
| 批次 | B5 |
| 验收清单 | E234–E239 |

布局：

1. 页头：返回访问日志；动作「导出对账证据包」。
2. 分区不变：Token 对账、差异集合、完整使用明细、表排行、单问询对账。外层只留一层框。

保持不变和边界：

- 看不到的量写原因，不写 0。

#### P34 授权摘要（`/admin/authorization-summary`）

**一句话**：说清某个主体能访问什么。

| 项 | 内容 |
|---|---|
| 截图 | 无；按布局文字和全局规则做 |
| 代码 | `webui/src/pages/admin/AuthorizationSummary.tsx` |
| 数据 | `/api/admin/authorization-summary/...` |
| 批次 | B3 |
| 验收清单 | E240–E245 |

布局：

1. 沿用授权摘要组件，换新样式。没有带主体参数时写原因，给出去 Agent 或角色页的入口。

保持不变和边界：

- 不进主导航。

#### P35 MCP 调试台（`/admin/mcp-playground`）

**一句话**：用某个 Agent 的身份走一遍，看卡在哪一步。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p35.webp) · [现状](../design/webui-catalog-redesign/current/p35.webp) |
| 代码 | `webui/src/pages/admin/McpPlayground.tsx` |
| 数据 | `/api/admin/agents`、`/api/admin/mcp-runtime/status` 及检查接口 |
| 批次 | B5 |
| 验收清单 | E246–E251 |

布局：

1. 左栏检查设置：选 Agent、选连接、选表。只选 Agent 时动作是「检查接入」，选了表时是「检查权限」。
2. 右栏检查结果：一步一行，写状态、结论和下一步。没运行前显示会检查哪几步。

保持不变和边界：

- 确认检查接入的步骤和真实调用范围不变。

#### P36 配置审计（`/admin/config-audit`）

**一句话**：查谁在什么时候改了什么。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p36.webp) · [现状](../design/webui-catalog-redesign/current/p36.webp) |
| 代码 | `webui/src/pages/admin/ConfigAudit.tsx` |
| 数据 | `GET /api/admin/config-audit` |
| 批次 | B5 |
| 验收清单 | E252–E258 |

布局：

1. 工具条一行：时间窗、资产域、变更类型、目标 ID、文件路径、来源。窗口较窄时折成两行。
2. 表格：时间、操作者、来源、资产域、变更类型、目标、文件路径。「序号」列去掉。点行看变更内容。

保持不变和边界：

- 文件路径和目标 ID 完整显示，换行不截断。

### 6.7 系统设置

#### P37 品牌外观（`/admin/branding`）

**一句话**：换成客户自己的 Logo 和名称。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p37.webp) · [现状](../design/webui-catalog-redesign/current/p37.webp) |
| 代码 | `webui/src/pages/admin/BrandingSettings.tsx` |
| 数据 | 品牌读取和保存接口 |
| 批次 | B6 |
| 验收清单 | E259–E265 |

布局：

1. 左栏：客户 Logo、产品名称与副标题（四个输入框和保存）。右栏固定预览：侧栏和登录页。

保持不变和边界：

- 上传限制、默认值、校验规则不变。
- 新样式下客户 Logo 不加底色、不加彩线；字母标识才用深色底。

#### P38 登录账户（`/admin/accounts`）

**一句话**：管理谁能登录这个界面。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p38.webp) · [现状](../design/webui-catalog-redesign/current/p38.webp) |
| 代码 | `webui/src/pages/admin/AdminAccounts.tsx` |
| 数据 | `/api/admin/admins` |
| 批次 | B6 |
| 验收清单 | E266–E271 |

布局：

1. 账户表放最前：登录账户、邮箱、显示名、站点角色、状态、登录方式、操作。
2. 「站点角色 vs 授权角色」移到表格下面。
3. 开放模式时，最上面放需关注提示，写明怎么开启登录。

保持不变和边界：

- 新建、重置密码、停用、单点登录绑定流程不变。
- 最后一个所有者不能停用的规则不变。

#### P39 版本信息（`/admin/version`）

**一句话**：确认现在跑的是哪个版本。

| 项 | 内容 |
|---|---|
| 截图 | [目标](../design/webui-catalog-redesign/target/p39.webp) · [现状](../design/webui-catalog-redesign/current/p39.webp) |
| 代码 | `webui/src/pages/admin/VersionInfo.tsx` |
| 数据 | `GET /api/health` |
| 批次 | B6 |
| 验收清单 | E272–E277 |

布局：

1. 一组属性：产品版本、构建提交（可复制）、随包 KTX 版本。

保持不变和边界：

- 取不到时写「未知」，不写空白。

### 6.8 登录与帮助

#### P40 登录页（`/login`）

**一句话**：登录，或创建第一个所有者。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p40.webp) |
| 代码 | `webui/src/pages/Login.tsx` |
| 数据 | `/api/auth/*`、品牌读取接口 |
| 批次 | B0 |
| 验收清单 | E278–E283 |

布局：

1. 居中一张卡片，暖色点阵底。字段、按钮文案、单点登录入口、找回说明不变。

保持不变和边界：

- 跟随本浏览器保存的界面选择。
- 引导密钥只保存在页面内存里。

#### P41 系统手册（`/help`）

**一句话**：查怎么用、怎么排障。

| 项 | 内容 |
|---|---|
| 截图 | [现状](../design/webui-catalog-redesign/current/p41.webp) |
| 代码 | `webui/src/pages/HelpCenter.tsx` |
| 数据 | `/api/help/nav`、`/api/help/pages/:pageId` |
| 批次 | B6 |
| 验收清单 | E284–E289 |

布局：

1. 三栏不变：左章节、中正文、右本页目录。换新样式。
2. H1 比正文标题大一级，两处不重复同一句话。

保持不变和边界：

- 章节、搜索、复制 Markdown、llms.txt 不变。
- 不登录也能打开。`/help/:pageId` 用同一页。

## 7. 与既有 Spec 的关系

| 文档 | 关系 |
|---|---|
| [REQ-0214 四份 Spec](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) | R1 通过后：「27 入口视觉精修」由本 Spec 取代；「设计基座」只保留对比度、字号、点击区、焦点规则，取值以本 Spec §4 为准；「壳层与原语」「六条旅程」继续有效 |
| [Spec 142 首页聚焦](../../webui/docs/142-overview-focus-and-restraint-spec.md) | R2 通过后修订三处：§5 分区加入结论和链路图；§6 待办条目按本 Spec §5.2；§9 红色还可用于「角色解析失败」。其余不变 |
| [Spec 188 账户菜单](../../webui/docs/188-sidebar-account-menu-spec.md) | 增加「试用新界面」和开放模式入口 |
| [Agent 名册](lucy-20261030-agent-roster-spec.md) | 不改列、不加状态标记、指标口径不变 |
| [Spec 187 访问关系图](../../webui/docs/187-access-relation-sankey-spec.md)及后续呈现 Spec | 画布不变，只换外围布局 |
| [REQ-0150 首页轻量读取](lucy-20261201-overview-action-required-light-read-spec.md) | 预算和接口不变 |
| [REQ-0294 角色保存](lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md) | 交互照它执行，本 Spec 只换样式 |
| [UXR 存量缺陷](lucy-20261114-webui-uiux-remediation-spec.md) | 编号继续用它的，不另立一套。改到的页面顺带满足 UXR-08、10、11、12、14、15 |
| [REQ-0220 访问日志升级](lucy-20261209-audit-inquiry-trace-upgrade-spec.md) | 同改 `Audit.tsx`，先合它，再做本 Spec 的 P32 |

设计系统要跟着补的章节：`01` 颜色取值和类型色、`03` 字体字号、`11` 表格无框、`12` 指标带、`16` 空态、`20` 页面布局和链路画布。每个批次开工时先登记临时决策，新界面转为默认时升格为正式条文。

## 8. 验收

| 编号 | 条件 | 怎么验 |
|---|---|---|
| SC-01 | 开关关闭时，41 个页面与改动前逐像素一致，账户菜单多一行除外 | 同一份接口响应，新旧代码各截一次图对比 |
| SC-02 | 开关默认关闭；打开、切回立即生效；刷新后保持；存储不可用时页面可用 | 单元测试加真实浏览器 |
| SC-03 | 打开后首次渲染没有旧界面闪现；旧界面不加载新字体 | 浏览器记录渲染过程和字体请求 |
| SC-04 | 每页的 H1 与侧栏同名；页头可见动作不超过 3 个、primary 不超过 1 个 | `e2e:release-ux` 加逐页核对 |
| SC-05 | 导航分组、菜单项、路由、页内 Tab 与基线一致 | `lint:ia-boundary` 加 `navigation.ts` 差异为空 |
| SC-06 | 首页结论在下列情况都正确：服务不可用、角色解析失败、没有 Token、部分可用、全部可用、没有 Agent、接口失败 | §5.1 的单元测试，每种情况一条 |
| SC-07 | 首页结论与 Agent 页「暂时不能查数」在同一份数据下不矛盾 | 单元测试加浏览器核对 |
| SC-08 | 链路画布断开的边位置正确；键盘可用；取不到数据时其余区块正常 | 组件测试加浏览器 |
| SC-09 | 元素清单 E1 到 E289 逐条有结果 | 每批次一份浏览器证据 |
| SC-10 | 1440×900 与 1280×800 下没有整页横向滚动，关键列和长 ID 不被截断 | 浏览器脚本加人工看 |
| SC-11 | 正文、辅助文字、状态文字对比度不低于 4.5；所有动作可用键盘完成 | 计算加人工 |
| SC-12 | 改动只在前端：`webui/server`、接口、配置没有差异 | 查看改动文件清单 |
| SC-13 | 首页首屏内容出现的时间不比旧界面慢 10% 以上；页面和接口耗时分开记录 | 同环境前台浏览器各测 5 次取中位数 |
| SC-14 | 合法用户的主路径仍能走通：新建连接、补语义并发布、建角色和 Agent、签发 Token、查访问日志；纯 MCP 问数不受影响 | 新旧界面各走一遍，MCP 问一次 |
| SC-15 | `npm run test`、`typecheck`、`build` 和六项 lint 通过 | 命令输出 |

## 9. 已知问题，不在本 Spec 内修

| 编号 | 问题 | 处理 |
|---|---|---|
| K1 | 业务 Wiki「新建文档」弹窗被遮罩盖住，整个弹窗发灰。新旧界面都有 | 单独立缺陷修，修好后 P10 才能验收弹窗 |
| K2 | `webui/server/project.ts:591` 把 `ktxAvailable` 写死为 `true`，现有首页永远显示 KTX 正常 | 单独立缺陷。本 Spec 改用 `mcp-runtime/status`，不依赖它 |
| K3 | `webui/pnpm-lock.yaml` 与 `package.json` 已经对不上（例如 `fastify` 版本、缺少若干依赖） | 单独处理。加字体时只加三个字体包的条目 |
| K4 | 行权限视图和模板页的边框类 `border-line` 没有对应变量，边框显示成文字色 | 新界面改用公共组件后消失；旧界面不动 |

## 闭口层级

- 层级：功能合同
- 本条承诺：打开「试用新界面」后，41 个页面按本 Spec 呈现并完成原有任务；关闭时旧界面不变。
- 本条出口：SC-01 至 SC-15。
- 不在本条出口：把新界面设为默认、删除旧界面、整库旅程、客户环境、暗色主题、手机窄屏。
- 上线关系：本条收口不表示可上线。

## 受影响画像

口径见 [`user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 通过 MCP 问数，通常不进 WebUI | 不变 | ＝ | 不改 MCP、权限和执行路径，见 SC-12、SC-14 | 不需要 |
| P2 治理方 | 要逐页判断哪里没配好，同类页面长得不一样 | 首页直接指出断点；类型和状态处处一致 | ↑ | §5.1、§5.2、SC-06、SC-09 | 熟悉旧界面的人不受影响，默认仍是旧界面，可随时切回（SC-02） |
| P3 运维方 | 首页 KTX 状态不可信，要去别处确认 | 首页用真实探测结果 | ↑ | §5.1、K2 | 不需要 |
| P4 管理层 | 首页看不出平台能不能用 | 一句话结论 | ↑ | SC-06；指标口径不变 | 不需要 |

## 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 原来能完成的主任务是否仍能完成 | 是。流程和接口不变，SC-14 逐条走通，含纯 MCP |
| 2 | 新增拒绝或门禁时有没有出路 | 不新增拒绝和门禁 |
| 3 | 是否同时验「约束」和「合法路径」 | 是。SC-06 验异常，SC-14 验主路径 |
| 4 | 是否把缺环境记成 BLOCKED 来冒充收口 | 否。不依赖客户环境和 Agent 宿主 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 试用新界面：切换本浏览器所用界面的开关，不影响权限、数据和其他人。
- 授权链路：从连接到语义表、指标、角色、Agent 的一条可达关系。与「访问关系图」分开：后者对照授权和实际访问。
- 镜头：同一张链路图上切换显示哪一类信息。
- 汇总状态四词：正常、需关注、阻断、未开始。只用于 R4 写明的三处；「阻断」在这里指「现在做不成」，不替代「发布阻断」「交付阻断」。

资源类型代码 SRC、SEM、MET、DOC、SKL、AGT、ROL、TOK、EVL 是图形标记，不单独作为文字术语使用。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/01-foundations-color.md`
- `webui/docs/design-system/03-foundations-typography.md`
- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/12-components-metric-card.md`
- `webui/docs/design-system/15-components-overlay.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- [ ] 页头可见动作不超过 3 个，每个动作组最多一个 primary。
- [ ] 颜色只用变量；取值集中在一处。
- [ ] 表格、弹窗、抽屉、确认框、空态用现有公共组件。
- [ ] 指标标题、ⓘ、主值、副文的合同不变。
- [ ] 焦点、禁用、加载状态覆盖完整。

### Exceptions (If Any)

- 新界面的颜色、字体、无框表格、指标带、类型色块、链路画布与现行章节不同。试用期按 99-governance 登记临时决策，转为默认时升格。

### Follow-up Needed

- 每批次开工前补对应章节或临时决策；新界面转为默认时清理旧样式。

## 交互合同

- 路由：/overview、/ops/calls、/admin/usage、/admin/ops-steps、/connections、/connections/enabled-tables、/connections/test、/catalog、/catalog/:conn/:schema/:table、/wiki、/skills、/metrics、/publish/workbench、/publish/history、/eval/cases、/eval/cases/:domain/:caseId、/eval/runs、/eval/runs/:runId、/eval/monitor、/eval/field-questions、/eval/security-candidates、/admin/agents、/admin/agents/:userId、/admin/tokens、/admin/tokens/new、/admin/roles、/admin/roles/:roleId、/admin/roles/new、/admin/row-policies、/admin/row-policy-templates、/admin/access-map、/admin/audit、/admin/audit-reconciliation、/admin/authorization-summary、/admin/mcp-playground、/admin/config-audit、/admin/branding、/admin/accounts、/admin/version、/login、/help
- 基准页：/catalog
- 一件事：打开「试用新界面」后，每个页面用同一套版式说清现状、原因和下一步，并能完成原有任务
- 状态：首访：不适用：登录和首次引导流程不变，只换样式；空：写明为什么空并给出下一步；加载：占位与最终内容同样大小，不跳动；错误：写明什么没取到、原因和能做什么，保留旧数据和草稿；0 条：不适用：只有带筛选的页面才有，在元素清单里逐页单列；成功：主区内容、筛选和动作都可用；部分：不适用：只有部分页面会出现，在元素清单里逐页单列
- 主动作：每个动作组最多一个 primary，页头可见动作不超过 3 个；不做新导航、新 Tab、新业务功能，只读页不放 primary
- 决定信息：对象名称、类型、状态、原因和去处；长 ID 和路径完整可见
- 术语：本条新增（试用新界面、授权链路、镜头、汇总状态四词），其余已登记
- 台账：无新台账
- 状态维度：对象自身状态、发布状态、问数服务状态分开显示，同一状态维度不得互相否定

## 元素清单

- E1｜/overview｜空｜主区｜没有任何连接时，画布位置换成一块空态：「还没有接入数据库」，动作「启动接入向导」
- E2｜/overview｜加载｜主区｜结论行和待处理先出骨架；画布区域单独加载，不挡住待处理事项
- E3｜/overview｜错误｜主区｜连接、问数服务、Agent 三项有一项没取到：结论改为「暂时无法判断」，并写明是哪一项没取到；不得显示 0 或「正常」
- E4｜/overview｜成功｜整页｜结论、画布、待处理、MCP 接入四块都有内容；点节点后上下游高亮，其余变淡
- E5｜/overview｜主动作｜页头或主区｜有「没有可用 Token」时为「签发新 Token」；否则本页没有 primary
- E6｜/overview｜决定信息｜整页｜结论、原因、每件待办的对象名和去处
- E7｜/overview｜结论｜页头区｜算法照 §5.1，与 Agent 页「暂时不能查数」口径一致
- E8｜/overview｜链路断点｜画布｜角色解析失败的边画虚线并带叉，旁边有文字，不只靠颜色
- E9｜/overview｜镜头切换｜画布左下｜类型、状态、语义、发布、权限五个；切换不重新请求
- E10｜/overview｜节点键盘操作｜画布｜Tab 能走到节点，回车选中，Esc 取消选中
- E11｜/overview｜画布失败｜画布｜画布接口失败时只有画布区显示错误和重试，其余三块照常
- E12｜/ops/calls｜空｜主区｜左栏写「还没有调用」和原因，动作「去签发 Token」
- E13｜/ops/calls｜加载｜主区｜指标带保持格数不变，数值处显示占位
- E14｜/ops/calls｜错误｜主区｜写明没取到调用数据，提供「重试」；保留上一次的数据并标注时间
- E15｜/ops/calls｜成功｜整页｜六个指标、时序图、排行、失败列表都有数据
- E16｜/ops/calls｜主动作｜页头或主区｜无 primary：只读页；「刷新」是普通按钮
- E17｜/ops/calls｜决定信息｜整页｜失败与拒绝的工具名、原因、时间，点开进入访问日志对应记录
- E18｜/ops/calls｜时间窗｜工具条｜四档切换写入地址栏，刷新页面后保持
- E19｜/admin/usage｜空｜主区｜排行区写「近 7 天没有调用」；指标照常显示 0
- E20｜/admin/usage｜加载｜主区｜指标带和表格先占位
- E21｜/admin/usage｜错误｜主区｜哪个接口失败就在哪一块写原因和重试，其他块照常
- E22｜/admin/usage｜成功｜整页｜两条指标带、日表、三个排行齐全
- E23｜/admin/usage｜主动作｜页头或主区｜无 primary：只读页
- E24｜/admin/usage｜决定信息｜整页｜活跃数与总数同时出现，例如 0 / 3
- E25｜/admin/usage｜界面使用 Tab｜主区｜沿用现有内容和口径，只换样式
- E26｜/admin/ops-steps｜空｜主区｜「当前筛选条件下没有进行中的步骤」；一条记录都没有时写「还没有运维步骤」
- E27｜/admin/ops-steps｜加载｜主区｜表格占位
- E28｜/admin/ops-steps｜错误｜主区｜写原因和重试，写入状态块单独显示
- E29｜/admin/ops-steps｜成功｜整页｜三行写入状态和步骤表都有内容
- E30｜/admin/ops-steps｜主动作｜页头或主区｜无 primary：「刷新」由 primary 改成普通按钮
- E31｜/admin/ops-steps｜决定信息｜整页｜原因码旁边有中文解释
- E32｜/admin/ops-steps｜操作号｜表格｜完整显示并可一键复制
- E33｜/connections｜空｜主区｜「还没有数据库连接」，动作「新建连接」和「启动接入向导」
- E34｜/connections｜加载｜主区｜先出连接段落，连通结果逐个补上
- E35｜/connections｜错误｜主区｜库内表数读取失败写「读取失败」并能看原因；长原因换行，不盖住右边的列
- E36｜/connections｜成功｜整页｜每个连接都有连通结果、Schema 表和操作
- E37｜/connections｜主动作｜页头或主区｜「新建连接」
- E38｜/connections｜决定信息｜整页｜连得上没有、可查询几张表、问数服务是否可用
- E39｜/connections｜新建连接抽屉｜抽屉｜三步条、密码只提交一次的提示、失败原因都保留
- E40｜/connections｜删除连接｜确认框｜列出影响范围，键盘可取消
- E41｜/connections/enabled-tables｜空｜主区｜「还没有发现数据表」，动作「去连接概览刷新本地目录」
- E42｜/connections/enabled-tables｜加载｜主区｜分组行先出，表行占位；表格没就绪时勾选不可用
- E43｜/connections/enabled-tables｜错误｜主区｜哪个连接读取失败就在该分组下写原因和重试，其他连接照常
- E44｜/connections/enabled-tables｜成功｜整页｜分组、状态和勾选都正确
- E45｜/connections/enabled-tables｜主动作｜页头或主区｜有改动时为保存条里的「保存变更」；没有改动时本页没有 primary
- E46｜/connections/enabled-tables｜决定信息｜整页｜新增和移除各几张、分别是哪些
- E47｜/connections/enabled-tables｜0 条｜表格｜筛选没有结果时写「没有匹配的表」，动作「清除筛选」
- E48｜/connections/enabled-tables｜部分｜表格｜部分连接失败时，成功的连接仍可勾选和保存
- E49｜/connections/test｜空｜主区｜没有连接时写原因，动作「去连接概览」
- E50｜/connections/test｜加载｜主区｜测试中按钮显示进行中并禁用
- E51｜/connections/test｜错误｜主区｜写明失败原因和可尝试的下一步
- E52｜/connections/test｜成功｜整页｜显示结论、耗时和检查时间
- E53｜/connections/test｜主动作｜页头或主区｜「重新测试连接」
- E54｜/connections/test｜决定信息｜整页｜结论、耗时、失败原因
- E55｜/catalog｜空｜主区｜「当前范围还没有表」，动作「去启用表范围」
- E56｜/catalog｜加载｜主区｜资源树和表格占位，列宽不跳动
- E57｜/catalog｜错误｜主区｜写原因和重试；目录过期时保留旧数据并标注时间
- E58｜/catalog｜成功｜整页｜资源树、状态数、分组表格齐全，点表名进入详情
- E59｜/catalog｜主动作｜页头或主区｜本页页头没有 primary；空态里的动作是 primary
- E60｜/catalog｜决定信息｜整页｜语义状态、指标数、有几个 Agent 能读
- E61｜/catalog｜0 条｜表格｜搜索没有结果时写「没有匹配的表」，动作「清除筛选」
- E62｜/catalog｜状态数｜页头｜点「1 部分完成」等于套用该状态筛选
- E63｜/catalog/:conn/:schema/:table｜空｜主区｜某个 Tab 没有内容时写原因和动作，例如「还没有指标」，动作「新增指标」
- E64｜/catalog/:conn/:schema/:table｜加载｜主区｜先出页头和 Tab，编辑区占位；加载中不能编辑
- E65｜/catalog/:conn/:schema/:table｜错误｜主区｜表不存在、没有权限、读取失败分开写；保存失败保留全部草稿
- E66｜/catalog/:conn/:schema/:table｜成功｜整页｜五个 Tab、属性、变更审阅、链路都可用
- E67｜/catalog/:conn/:schema/:table｜主动作｜页头或主区｜「保存」
- E68｜/catalog/:conn/:schema/:table｜决定信息｜整页｜有没有未保存的改动、影响几个文件、校验过没过
- E69｜/catalog/:conn/:schema/:table｜字段 Tab｜主区｜字段名和类型、物理注释（DB）、AI 建议描述、人工描述（Human）四列；采纳 AI 描述的单个和批量入口保留
- E70｜/catalog/:conn/:schema/:table｜部分｜主区｜有失效的行粒度字段时，逐个标出并可移除
- E71｜/catalog/:conn/:schema/:table｜右栏｜主区｜窗口较窄时右栏移到主区下方，不挤压编辑区
- E72｜/wiki｜空｜主区｜「这个目录还没有文档」，动作「新建文档」
- E73｜/wiki｜加载｜主区｜目录树和列表占位
- E74｜/wiki｜错误｜主区｜写原因和重试；保存失败保留正文草稿
- E75｜/wiki｜成功｜整页｜目录、列表、阅读、编辑四种视图都可用
- E76｜/wiki｜主动作｜页头或主区｜列表视图为「上传 Markdown」；阅读视图为「编辑」；编辑视图为「保存」
- E77｜/wiki｜决定信息｜整页｜谁能看到这篇文档、关联了哪些表
- E78｜/wiki｜无人可见｜列表和阅读态｜用需关注圆点加「无人可见」，动作「选择可访问角色」
- E79｜/wiki｜新建文档框｜弹窗｜弹窗在遮罩之上，见 已知问题 K1
- E80｜/wiki｜0 条｜目录树｜搜索没有结果时写原因，可一键清空
- E81｜/skills｜空｜主区｜「还没有业务 Skill」，动作「新建 Skill」
- E82｜/skills｜加载｜主区｜树和表格占位
- E83｜/skills｜错误｜主区｜写原因和重试；保存失败保留草稿
- E84｜/skills｜成功｜整页｜树、表格、详情都可用
- E85｜/skills｜主动作｜页头或主区｜列表为「新建 Skill」；详情为「编辑」；编辑为「保存并预检」
- E86｜/skills｜决定信息｜整页｜状态、版本、校验结果、哪些角色能用
- E87｜/skills｜0 条｜表格｜「当前范围没有匹配的 Skill」，动作「清除筛选」
- E88｜/metrics｜空｜主区｜「还没有登记业务指标」，动作「新建第一个指标」和「导入 Excel / CSV」
- E89｜/metrics｜加载｜主区｜指标带和表格占位
- E90｜/metrics｜错误｜主区｜写原因和重试；导入失败逐行列出原因
- E91｜/metrics｜成功｜整页｜指标带、筛选、表格、抽屉可用
- E92｜/metrics｜主动作｜页头或主区｜「新建指标」
- E93｜/metrics｜决定信息｜整页｜治理状态和绑表进度分开显示，互不替代
- E94｜/metrics｜0 条｜表格｜「没有匹配的指标」，动作「清除筛选」
- E95｜/metrics｜指标抽屉｜抽屉｜未保存时关闭要确认
- E96｜/publish/workbench｜空｜主区｜「没有待发布的变更」，并显示最近一次发布
- E97｜/publish/workbench｜加载｜主区｜进度条和文件表占位；校验中显示已校验几张
- E98｜/publish/workbench｜错误｜主区｜校验接口失败和校验没通过分开写；发布失败写到哪一步
- E99｜/publish/workbench｜成功｜整页｜三段进度、文件表、校验结果、最近发布齐全
- E100｜/publish/workbench｜主动作｜页头或主区｜「同步索引并生效」
- E101｜/publish/workbench｜决定信息｜整页｜几个文件、几张表没通过、为什么、谁会受影响
- E102｜/publish/workbench｜部分｜右栏｜1 张表没通过就写明整批被挡住，列出表名和原因
- E103｜/publish/history｜空｜主区｜「还没有发布过」，动作「打开发布工作台」
- E104｜/publish/history｜加载｜主区｜表格占位
- E105｜/publish/history｜错误｜主区｜写原因和重试
- E106｜/publish/history｜成功｜整页｜记录表和恢复入口可用
- E107｜/publish/history｜主动作｜页头或主区｜无 primary；空态里的「打开发布工作台」是 primary
- E108｜/publish/history｜决定信息｜整页｜生效状态和重建索引状态分两列，不合并
- E109｜/publish/history｜0 条｜表格｜「当前筛选下暂无发布记录」，动作「清除筛选」
- E110｜/eval/cases｜空｜主区｜「未找到评测域」，写明要在 evals/ 目录放 cases yaml
- E111｜/eval/cases｜加载｜主区｜指标带和表格占位
- E112｜/eval/cases｜错误｜主区｜写原因和重试；YAML 解析失败写到文件和行
- E113｜/eval/cases｜成功｜整页｜指标带、用例表、导入可用
- E114｜/eval/cases｜主动作｜页头或主区｜「新建 Case」；没有评测域时不可点并写明原因
- E115｜/eval/cases｜决定信息｜整页｜用例的期望结果和最近一次结果
- E116｜/eval/cases｜0 条｜表格｜筛选没有结果时写原因，可清除筛选
- E117｜/eval/cases｜删除用例｜确认框｜写明删除的 ID，键盘可取消
- E118｜/eval/cases/:domain/:caseId｜空｜主区｜新建时各分区为空，写示例提示
- E119｜/eval/cases/:domain/:caseId｜加载｜主区｜先出页头，表单占位
- E120｜/eval/cases/:domain/:caseId｜错误｜主区｜字段错误标在对应输入旁；保存失败保留草稿
- E121｜/eval/cases/:domain/:caseId｜成功｜整页｜各分区可编辑，YAML 预览同步更新
- E122｜/eval/cases/:domain/:caseId｜主动作｜页头或主区｜「保存」
- E123｜/eval/cases/:domain/:caseId｜决定信息｜整页｜期望结果、断言方式、绑定的语义版本
- E124｜/eval/runs｜空｜主区｜「暂无 run 记录」，动作「先建用例」
- E125｜/eval/runs｜加载｜主区｜表格占位；进行中的 Run 自动更新
- E126｜/eval/runs｜错误｜主区｜写原因和重试
- E127｜/eval/runs｜成功｜整页｜列表可点进详情
- E128｜/eval/runs｜主动作｜页头或主区｜「服务器运行」
- E129｜/eval/runs｜决定信息｜整页｜通过率、状态、为什么跑
- E130｜/eval/runs｜0 条｜表格｜该评测域没有记录时写原因
- E131｜/eval/runs/:runId｜空｜主区｜没有明细时写原因
- E132｜/eval/runs/:runId｜加载｜主区｜指标带和表格占位
- E133｜/eval/runs/:runId｜错误｜主区｜「找不到该评测运行，可能已被删除或 ID 无效」，动作「返回运行历史」
- E134｜/eval/runs/:runId｜成功｜整页｜指标、对比、明细可用
- E135｜/eval/runs/:runId｜主动作｜页头或主区｜无 primary：只读页
- E136｜/eval/runs/:runId｜决定信息｜整页｜失败的用例、失败原因、和上次的差别
- E137｜/eval/monitor｜空｜主区｜「有两次以上评测后才能画趋势」，动作「去评测用例」
- E138｜/eval/monitor｜加载｜主区｜图表区固定高度占位
- E139｜/eval/monitor｜错误｜主区｜写原因和重试；阈值保存失败保留输入
- E140｜/eval/monitor｜成功｜整页｜指标带、趋势图、分布、阈值可用
- E141｜/eval/monitor｜主动作｜页头或主区｜页头没有 primary；阈值区「保存」是该区 primary
- E142｜/eval/monitor｜决定信息｜整页｜当前通过率离红线和黄线多远
- E143｜/eval/field-questions｜空｜主区｜「暂无现场提问」和原因，动作「看访问日志」
- E144｜/eval/field-questions｜加载｜主区｜表格占位
- E145｜/eval/field-questions｜错误｜主区｜写原因和重试
- E146｜/eval/field-questions｜成功｜整页｜列表和收成用例可用
- E147｜/eval/field-questions｜主动作｜页头或主区｜无 primary；抽屉里「收成用例」是该抽屉 primary
- E148｜/eval/field-questions｜决定信息｜整页｜出现次数和对应的语义版本
- E149｜/eval/security-candidates｜空｜主区｜「暂无安全评测候选」和说明
- E150｜/eval/security-candidates｜加载｜主区｜抽取时按钮显示进行中
- E151｜/eval/security-candidates｜错误｜主区｜写原因和重试
- E152｜/eval/security-candidates｜成功｜整页｜列表、审定、Diff 可用
- E153｜/eval/security-candidates｜主动作｜页头或主区｜「抽取候选」；选中候选后右栏的确认动作是该区 primary
- E154｜/eval/security-candidates｜决定信息｜整页｜来自哪次拒绝、涉及哪个角色和表
- E155｜/admin/agents｜空｜主区｜「还没有 Agent」，动作「新建 Agent」
- E156｜/admin/agents｜加载｜主区｜指标带和表格占位
- E157｜/admin/agents｜错误｜主区｜写原因和重试；指标不可用时写「—」和原因
- E158｜/admin/agents｜成功｜整页｜指标、筛选、表格、行操作可用
- E159｜/admin/agents｜主动作｜页头或主区｜「新建 Agent」
- E160｜/admin/agents｜决定信息｜整页｜能不能查数、差在角色还是 Token
- E161｜/admin/agents｜0 条｜表格｜筛选没有结果时写原因，动作「清除筛选」
- E162｜/admin/agents｜部分｜表格｜有 Agent 权限无法解析时，其余行照常显示
- E163｜/admin/agents｜新建 Agent 框｜弹窗｜两步流程不变，焦点进入弹窗，Esc 可关闭
- E164｜/admin/agents/:userId｜空｜主区｜Token Tab 没有凭据时写原因，动作「生成新 Token」
- E165｜/admin/agents/:userId｜加载｜主区｜先出页头和 Tab
- E166｜/admin/agents/:userId｜错误｜主区｜Agent 不存在和没有权限分开写；保存冲突时保留草稿并说明谁先改了
- E167｜/admin/agents/:userId｜成功｜整页｜四个 Tab 和右栏可用
- E168｜/admin/agents/:userId｜主动作｜页头或主区｜有改动时为「保存」；Token Tab 为「生成新 Token」
- E169｜/admin/agents/:userId｜决定信息｜整页｜改完之后能多看到或少看到哪些表
- E170｜/admin/tokens｜空｜主区｜「还没有签发 Token」和原因，动作「签发新 Token」
- E171｜/admin/tokens｜加载｜主区｜指标带和表格占位
- E172｜/admin/tokens｜错误｜主区｜写原因和重试
- E173｜/admin/tokens｜成功｜整页｜指标、筛选、表格、续期、吊销可用
- E174｜/admin/tokens｜主动作｜页头或主区｜「签发新 Token」
- E175｜/admin/tokens｜决定信息｜整页｜属于哪个 Agent、什么时候到期、最近有没有用
- E176｜/admin/tokens｜0 条｜表格｜「暂无匹配的 Token 凭据」，动作「清除筛选」；不要和「一个都没有」共用文案
- E177｜/admin/tokens｜吊销确认｜确认框｜写明标签和所属 Agent，说明立即失效
- E178｜/admin/tokens/new｜空｜主区｜没有 Agent 时写原因，动作「新建 Agent」
- E179｜/admin/tokens/new｜加载｜主区｜提交时按钮显示进行中并禁用
- E180｜/admin/tokens/new｜错误｜主区｜字段错误标在旁边；签发失败保留输入
- E181｜/admin/tokens/new｜成功｜整页｜明文、复制、下载、客户端配置可用
- E182｜/admin/tokens/new｜主动作｜页头或主区｜「生成 Token」；结果页为「复制」
- E183｜/admin/tokens/new｜决定信息｜整页｜给谁签的、什么时候到期、明文只显示一次
- E184｜/admin/roles｜空｜主区｜「还没有角色」，动作「新建 Role」
- E185｜/admin/roles｜加载｜主区｜指标带和表格占位
- E186｜/admin/roles｜错误｜主区｜写原因和重试
- E187｜/admin/roles｜成功｜整页｜指标、筛选、表格、行操作可用
- E188｜/admin/roles｜主动作｜页头或主区｜「新建 Role」
- E189｜/admin/roles｜决定信息｜整页｜几张表、几个工具、哪些 Agent 在用、为什么解析失败
- E190｜/admin/roles｜0 条｜表格｜筛选没有结果时写原因，动作「清除筛选」
- E191｜/admin/roles｜待修复｜表格｜悬停或点开能看到失败原因和「去修复」
- E192｜/admin/roles/:roleId｜空｜主区｜某个 Tab 没有内容时写原因，例如「没有带行约束的表」
- E193｜/admin/roles/:roleId｜加载｜主区｜先出页头和 Tab，右栏占位
- E194｜/admin/roles/:roleId｜错误｜主区｜保存失败按原因分开写，草稿不丢
- E195｜/admin/roles/:roleId｜成功｜整页｜五个 Tab 和右栏可用
- E196｜/admin/roles/:roleId｜主动作｜页头或主区｜有改动时为「保存权限配置」
- E197｜/admin/roles/:roleId｜决定信息｜整页｜改完之后多了或少了哪些表、影响几个 Agent
- E198｜/admin/roles/:roleId｜部分｜预览弹层｜有停用 Agent 时说明已跳过几个
- E199｜/admin/roles/new｜空｜主区｜没有可选的表时写原因，动作「去启用表范围」
- E200｜/admin/roles/new｜加载｜主区｜连接和表加载时占位
- E201｜/admin/roles/new｜错误｜主区｜标识重复、格式不对写在输入框旁
- E202｜/admin/roles/new｜成功｜整页｜四步都能填，摘要同步
- E203｜/admin/roles/new｜主动作｜页头或主区｜「保存权限配置」
- E204｜/admin/roles/new｜决定信息｜整页｜会授予几张表、几个工具
- E205｜/admin/row-policies｜空｜主区｜「没有带行约束的表」或「还没有授权的表」，分开写
- E206｜/admin/row-policies｜加载｜主区｜左栏先出，右栏占位
- E207｜/admin/row-policies｜错误｜主区｜快照不可用时写原因；部分可用时照常显示其余表
- E208｜/admin/row-policies｜成功｜整页｜左右两栏可用
- E209｜/admin/row-policies｜主动作｜页头或主区｜「配置行权限」
- E210｜/admin/row-policies｜决定信息｜整页｜最终能看到哪些行、由哪条策略决定
- E211｜/admin/row-policies｜0 条｜左栏｜筛选没有结果时写原因，动作「清除筛选」
- E212｜/admin/row-policies｜部分｜提示条｜写明几条解析失败、影响哪些 Agent
- E213｜/admin/row-policy-templates｜空｜主区｜「还没有模板」，动作「新建模板」
- E214｜/admin/row-policy-templates｜加载｜主区｜列表占位；预演中显示进行中
- E215｜/admin/row-policy-templates｜错误｜主区｜预演失败写原因，不允许保存
- E216｜/admin/row-policy-templates｜成功｜整页｜列表、详情、预演、保存可用
- E217｜/admin/row-policy-templates｜主动作｜页头或主区｜「新建模板」；表单里预演通过后为「正式保存」
- E218｜/admin/row-policy-templates｜决定信息｜整页｜影响哪些表和 Agent、引用数
- E219｜/admin/access-map｜空｜主区｜「当前筛选没有进入访问路径的允许调用」，说明授权骨架仍显示
- E220｜/admin/access-map｜加载｜主区｜画布固定高度占位
- E221｜/admin/access-map｜错误｜主区｜写原因和重试；快照部分可用时照常画并注明
- E222｜/admin/access-map｜成功｜整页｜图、表、筛选、明细可用
- E223｜/admin/access-map｜主动作｜页头或主区｜无 primary：只读页
- E224｜/admin/access-map｜决定信息｜整页｜闲置几条、需复核几条、确凿越权几条
- E225｜/admin/access-map｜部分｜提示条｜几个 Agent 授权没能解析，去处「配置审计」
- E226｜/admin/audit｜空｜主区｜「近 7 天没有问询」，动作「去 MCP 调试台试一次」
- E227｜/admin/audit｜加载｜主区｜表格占位；自动刷新不跳动、不丢选中行
- E228｜/admin/audit｜错误｜主区｜写原因和重试；导出失败写原因
- E229｜/admin/audit｜成功｜整页｜两个 Tab、筛选、明细、导出可用
- E230｜/admin/audit｜主动作｜页头或主区｜无 primary：「导出」是普通按钮
- E231｜/admin/audit｜决定信息｜整页｜结果、拒绝原因、涉及的表、耗时
- E232｜/admin/audit｜0 条｜表格｜有筛选条件时写「没有匹配的记录」，列出当前条件，可一键清除
- E233｜/admin/audit｜列设置｜表格｜只存在本浏览器；导出内容不受影响
- E234｜/admin/audit-reconciliation｜空｜主区｜「窗口内没有差异」与「没有数据」分开写
- E235｜/admin/audit-reconciliation｜加载｜主区｜各分区占位
- E236｜/admin/audit-reconciliation｜错误｜主区｜哪个分区失败就在哪里写原因
- E237｜/admin/audit-reconciliation｜成功｜整页｜各分区可用
- E238｜/admin/audit-reconciliation｜主动作｜页头或主区｜无 primary：只读页
- E239｜/admin/audit-reconciliation｜决定信息｜整页｜差异类型、规模、涉及的身份和原因
- E240｜/admin/authorization-summary｜空｜主区｜没有指定主体时写原因和两个去处
- E241｜/admin/authorization-summary｜加载｜主区｜占位
- E242｜/admin/authorization-summary｜错误｜主区｜写原因和重试
- E243｜/admin/authorization-summary｜成功｜整页｜表、工具、行边界可用
- E244｜/admin/authorization-summary｜主动作｜页头或主区｜无 primary：只读页
- E245｜/admin/authorization-summary｜决定信息｜整页｜能访问哪些表、用哪些工具、行边界
- E246｜/admin/mcp-playground｜空｜主区｜没有 Agent 时写原因，动作「新建 Agent」
- E247｜/admin/mcp-playground｜加载｜主区｜正在检查的那一步显示进行中，已完成的先显示
- E248｜/admin/mcp-playground｜错误｜主区｜某一步失败时，后面的步骤写「未检查」，不写「正常」
- E249｜/admin/mcp-playground｜成功｜整页｜每一步都有结论和去处
- E250｜/admin/mcp-playground｜主动作｜页头或主区｜「检查接入」或「检查权限」，同一时刻只有一个 primary
- E251｜/admin/mcp-playground｜决定信息｜整页｜停在哪一步、为什么、去哪里修
- E252｜/admin/config-audit｜空｜主区｜「近 24 小时没有变更」和说明
- E253｜/admin/config-audit｜加载｜主区｜表格占位
- E254｜/admin/config-audit｜错误｜主区｜写原因和重试
- E255｜/admin/config-audit｜成功｜整页｜筛选、表格、导出可用
- E256｜/admin/config-audit｜主动作｜页头或主区｜无 primary：「导出 CSV」是普通按钮
- E257｜/admin/config-audit｜决定信息｜整页｜谁、什么时候、改了哪个对象
- E258｜/admin/config-audit｜0 条｜表格｜有筛选条件时写「没有匹配的记录」，可清除筛选
- E259｜/admin/branding｜空｜主区｜没有自定义时说明正在用默认值
- E260｜/admin/branding｜加载｜主区｜占位
- E261｜/admin/branding｜错误｜主区｜上传失败写原因，保留已填文字
- E262｜/admin/branding｜成功｜整页｜上传、保存、预览可用
- E263｜/admin/branding｜主动作｜页头或主区｜「保存品牌文案」，没有改动时不可点
- E264｜/admin/branding｜决定信息｜整页｜改完后侧栏和登录页长什么样
- E265｜/admin/branding｜客户 Logo｜侧栏和登录页｜浅色、深色、横长、方形四种 Logo 都不变形、不看不清
- E266｜/admin/accounts｜空｜主区｜开放模式下说明没有登录账户
- E267｜/admin/accounts｜加载｜主区｜表格占位
- E268｜/admin/accounts｜错误｜主区｜写原因和重试
- E269｜/admin/accounts｜成功｜整页｜账户表和管理动作可用
- E270｜/admin/accounts｜主动作｜页头或主区｜「新建账户」
- E271｜/admin/accounts｜决定信息｜整页｜站点角色、状态、登录方式
- E272｜/admin/version｜空｜主区｜不会为空：取不到写「未知」
- E273｜/admin/version｜加载｜主区｜占位
- E274｜/admin/version｜错误｜主区｜写原因和重试
- E275｜/admin/version｜成功｜整页｜三项都有值
- E276｜/admin/version｜主动作｜页头或主区｜无 primary
- E277｜/admin/version｜决定信息｜整页｜产品版本和构建提交
- E278｜/login｜空｜主区｜首次使用时显示「创建首个所有者」
- E279｜/login｜加载｜主区｜提交时按钮显示进行中
- E280｜/login｜错误｜主区｜账户或密码错误、配置不可用分开写
- E281｜/login｜成功｜整页｜登录后回到原来要去的页面
- E282｜/login｜主动作｜页头或主区｜「登录」或「创建并登录」
- E283｜/login｜决定信息｜整页｜为什么登录不了、找谁处理
- E284｜/help｜空｜主区｜搜索没有结果时写原因和建议
- E285｜/help｜加载｜主区｜正文占位
- E286｜/help｜错误｜主区｜写原因和重试；章节不存在时回到目录
- E287｜/help｜成功｜整页｜章节、搜索、目录跳转可用
- E288｜/help｜主动作｜页头或主区｜无 primary
- E289｜/help｜决定信息｜整页｜当前在哪一章、去哪里看相关内容

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 变更记录

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-22：首版，提交评审 |
