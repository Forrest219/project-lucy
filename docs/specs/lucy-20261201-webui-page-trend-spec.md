# WebUI 页面趋势基线

| 元数据 | 内容 |
|---|---|
| 文档名称 | WebUI 页面趋势基线 |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 探查：`perf:entry`、`perf:release-baseline`、`page-dom-probe`、`sweep:event-loop` 均不能单独覆盖全站页面、Tab 与写操作的浏览器趋势；委托人确认打运行中的 demo、模块化追加、浏览器主指标、多轮分位。同日对抗评审后，委托人接受裁定并授权修订套件 |
| 适用范围 | 终稿。测试基建功能合同。不授权改运行代码，不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-webui-page-trend-spec.md |
| 稳定 ID | REQ-0146 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜v1.0。UAT PASS 已收口（2026-12-06，[收口记录](../reviews/2026-12-06-req0146-s5-closure-record.md)）。开发授权已获得（2026-12-01）；测试台 **PASS**（[2026-12-05 lean isolate seed](../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-wpt-lean-isolate-seed.md)；正式基线 `docs/qa/perf-baselines/page-trends/20261205-233205-ea4e8da5…`；WPT-03 沿用 r4）。仅覆盖测试基建范围 |
| 授权边界 | 测试基建合同已收口（S5）；仍禁止改产品运行代码。 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-01 初稿。冻结测量对象、模块边界、浏览器主指标、20 轮分位和相对警告。终稿未确权。未获开发授权。 |
| v0.2 | 2026-12-01 按对抗评审修订计时、概览回访、写操作隔离、接口窗口、档位指纹、Tab 粒度与晋升门禁。阶段仍为 S1。终稿未确权。未获开发授权。 |
| v1.0 | 2026-12-01 委托人明示「批准定稿」。吸收复审 R1–R5：接口耗时排除未完成请求、分列两处 gitDirty 并拒绝脏工作树、Tab 按键测量、热重载等待运行时状态、计数快照与比较短路。阶段升为 S2。终稿已确权。未获开发授权。 |
| v1.0（S4） | 2026-12-01 委托人以 Claude Code 开发提示词授权开发。实现落进工作树（scripts/uat/page-trend／根 package.json 四条转发命令），单测通过。测试台 NOT RUN。阶段升为 S4。 |
| v1.0（S5） | 2026-12-06 依据隔离 lean seed 正式基线晋升与二次 compare PASS 跑次（WPT-03 沿用 r4）补齐[收口记录](../reviews/2026-12-06-req0146-s5-closure-record.md)，推进至 **S5**。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：作为测试基建，提供可重复命令，对运行中的 WebUI 用前台浏览器测量导航页面、已登记 Tab 和首批写操作，留下多轮统计，并能与上一份正式小报告对比。
- 本条出口：SC-01 至 SC-10。
- 不在本条出口：产品页面变快、绝对毫秒预算、CI 合并硬失败、客户现场墙钟、移动窄屏、用本条代替 Spec 174 或发版性能基线。
- 上线关系：本条收口不表示可上线

## 背景

治理方和运维方需要在每次代码更新之后，知道 WebUI 页面有没有变慢。现有入口分成四把尺子：`perf:entry` 只量五条路由且使用合成夹具；`perf:release-baseline` 量角色列表和 MCP 热路径；`page-dom-probe` 写死十余个页面且没有对比器；`sweep:event-loop` 量的是加载期间 `/api/livez` 是否被拖住。页内 Tab、新建连接、新建 Agent、新建角色、给已有角色加表和加 MCP 工具，都没有可复用的浏览器趋势。

## 决策

| 编号 | 决策 |
|---|---|
| D1 | 测量对象是正在运行的本机 Docker demo。地址用环境变量 `LUCY_WEBUI`，缺省 `http://127.0.0.1:55176`。默认档位是 lean |
| D2 | 浏览器主指标是 `primaryReadyMs`。`document-load` 在新文档内取值，起点是该文档的 `timeOrigin`（就绪时的 `performance.now()`），同一已登录上下文 reload，允许 HTTP 缓存。`spa-return`、`tab`、`write` 在同一文档内用 `t1 - t0`。接口耗时记为 `apiMs`，不代入主指标 |
| D3 | 视口 1920×1080，系统 Chrome 前台。计入统计的每一轮开始时 `document.visibilityState` 必须为 `visible`；隐藏则该轮作废并重采，不进 20 轮，也不进 `failures`。单轮 20 秒内始终不可见，记入正式 `failures`。`HEADLESS=1` 只用于脚本自测 |
| D4 | 登录凭据只读 `LUCY_ADMIN_ID` 与 `LUCY_ADMIN_PASSWORD`。报告、日志和命令行不写出口令 |
| D5 | 场景是目录里的模块。跑分核心只负责登录、轮次、汇总、对比。新增功能加模块文件，不改核心。Playwright 与 TypeScript 加载器从 `webui/package.json` 解析。根 `package.json` 只登记转发命令 |
| D6 | 认领清单来自导入 `navigation.ts` 的全部侧栏 `to`，包含 `topLevelEntry` 的 `/overview`。每个 `to` 必须被恰好一个页面模块认领，否则本次只读跑次非零退出。禁止手抄路由 |
| D7 | Tab 清单的键是「源文件 + tablist 稳定键」。每个含 `role="tab"` 的源文件，以及该文件里的每个 tablist，都要有一行，行内列出 tab 键。动态 Tab（如 `tabsFor()`）按 tab 键列出，不按 JSX 出现次数。一行要么标成测量并测行内全部 tab 键，要么标成延期且原因非空。序列按 tab 键各写一条，不按 tablist 合并。漏文件或漏 tablist 则单测失败。时间范围 tab（统计时间窗、时间窗口）标成测量。它的 `ready` 是该 tab 的 `aria-selected` 变为真，且该页原有 `ready` 再次为真 |
| D8 | 分位使用 `webui/scripts/entry-performance.mts` 的 nearest-rank：`rank = ceil(p × n)`，取排序后第 rank 个（从 1 计） |
| D9 | 每个序列先丢 1 轮预热，默认再测 20 轮。预热超时记入 `warmupFailures`，不记入正式 `failures`，不因此让整次非零退出。汇总字段为 n、min、avg、p50、p95、p99、max，并保留原始毫秒数组 |
| D10 | 20 轮时 nearest-rank 的 p99 等于 max。报告照实写出。`--rounds 100` 时 p99 与 max 分开。默认对比键是浏览器 p95 |
| D11 | 相对警告沿用发版基线噪声带：浏览器 p95 比上一份正式报告慢超过 20% 且绝对差超过 50ms，记 `warn`。只满足一边记 `pass`。没有上一份记 `baseline-seed`。上一份 p95 为 0 或缺失，该序列记 `skip`。档位不同，或 D19 的三项计数快照不同，整份比较返回 `skip`，不计算 delta，也不记 `warn`。仅本次有的序列记 `new-series`，仅上一份有的记 `removed-series`。`skip`、`new-series`、`removed-series` 都不记 `warn`。工作树 `gitSha` 与上一份不同，仍可比 |
| D12 | 第一版 `compare` 在 `warn` 时仍退出码 0。非零退出只用于缺样本、认领缺口、就绪超时、清理失败、凭据缺失、登录失败、demo 不可达 |
| D13 | 只读命令不创建、不修改、不删除业务对象。写操作是另一条命令 |
| D14 | 写操作对象前缀 `uat_wpt_`。开跑前先清掉上次留下的该前缀对象，再采 D19 的计数快照，然后自建本轮夹具。不改 template、`catalog_bound` 或 `lucy_admin`。加表与加工具使用 `names` 模式，并预留一张未授权表、一个未授权工具。计时起点是提交点击：角色保存有审阅抽屉时，起点是抽屉里的确认，填表时间不计入。每一轮（含预热）在下一轮开始前清理，并读回状态已恢复。连接类不等待目录卡片上的 `reloadingConnections`。等待运行时状态 `execution.reload.state` 不为 `running`；若本轮提交使 `activation` 变为 `reload_required`，等到它结束。超时则本轮清理失败并停止。缺候选表或工具记失败，不记 `skip`。`LUCY_PAGE_TREND_FAIL_CLEANUP=1` 让清理步骤返回失败，只用于证明即停，该跑次不得晋升 |
| D15 | 全量采样落 `inbox/webui-page-trends/<时间>-<gitSha>/`。晋升只复制不含口令的小报告到 `docs/qa/perf-baselines/page-trends/<时间>-<gitSha>/`，并追加 `index.jsonl`。`LATEST` 是指向该目录的符号链接；创建失败时退化为单行目录名。compare 先解析指针。不另写一份 `LATEST/report.json` |
| D16 | 冷加载与站内回访分列。对比对两列分别做。序列级 `empty` 由计入统计的轮次聚合：全部空为 `empty`，全部非空为 `filled`，两者都有为 `mixed`。`empty` 与 `filled` 之间、以及任一为 `mixed` 时，记 `skip`。`/overview` 的 `spa-return` 先打开 `/admin/version`，再从侧栏点回 `/overview`；其余页面离开到 `/overview` 再点回 |
| D17 | 不改产品运行代码，不替换 `perf:entry`、`perf:release-baseline`、`sweep:event-loop` |
| D18 | `apiMs` 取自拥有该轮时钟的文档的 `PerformanceResourceTiming`。只保留同源 `/api/` 里 `requestStart` 不早于时钟起点、`responseEnd > 0` 且 `responseEnd` 不晚于就绪时刻的请求。单次耗时是 `responseEnd - requestStart`。排除 `/api/livez`、`/api/admin/ui-usage/page-view`、`/api/admin/ui-usage/catalog-navigation-event`。`apiMs` 是保留请求里单次最慢的耗时，不是串行相加。0 条记 `null`，并另记 `apiCount`。`null` 不进接口分位 |
| D19 | 小报告同时写工作树 `gitSha`、`worktreeGitDirty`、`/api/health` 的 `gitSha`（记为 `instanceGitSha`）与 `instanceGitDirty`、档位、角色数、Agent 数、已启用表数、`headless`、`filtered`、`failures`。只读跑次在登录后、测量前采一次三项计数。写操作跑次在清掉遗留 `uat_wpt_` 之后、创建本轮夹具之前采一次。`seed` 拒绝 `headless`、`filtered`、`failures > 0`、`worktreeGitDirty` 为真，以及 `instanceGitSha` 与工作树 `gitSha` 不一致 |

## 范围

### 模块

目录：

- `scripts/uat/page-trend/runner.mjs`：登录、轮次、写报告。依赖从 `webui/package.json` 解析
- `scripts/uat/page-trend/stats.mjs`：nearest-rank、avg、相对判定
- `scripts/uat/page-trend/registry.mjs`：装载模块，并导入 `navigation.ts`
- `scripts/uat/page-trend/compare.mjs`：解析 `LATEST` 指针后读上一份正式小报告
- `scripts/uat/page-trend/scenarios/pages/`：只读页面与 Tab
- `scripts/uat/page-trend/scenarios/writes/`：写操作
- `scripts/uat/page-trend/tab-inventory.json`：每个 tablist 一行。键为源文件加 tablist 稳定键，行内列出 tab 键

页面模块导出：`id`、`navTo`、`ready`、可选 `details`、可选 `tabs`。`ready` 为真只表示约定内容已经绘制，或明确的空态已经绘制。骨架、标题单独出现，不算就绪。空态把该轮标成 `empty: true`。

Tab 在所属页面就绪之后按 tab 键点击。计时从点击到该 Tab 自己的 `ready`。Tab 序列按 tab 键分开，不并进页面序列，也不按 tablist 合并成一条。动态 Tab（如角色详情的 `tabsFor()`）按 tab 键登记，不按 JSX 出现次数登记。

详情不在侧栏里的，由父页面模块打开第一条已有记录再测 Tab：角色详情、Agent 详情、语义表编辑。没有可打开的记录时，该详情记 `skip`，并在报告里写原因，不把 0 毫秒写进统计。

### 序列

| 序列 | 做法 | 默认计入统计的轮数 |
|---|---|---|
| `document-load` | 同一已登录上下文 reload 该 URL。允许 HTTP 缓存。`primaryReadyMs` 等于新文档就绪时的 `performance.now()` | 20 |
| `spa-return` | 目标不是 `/overview` 时，离开到概览再从侧栏点回。目标是 `/overview` 时，先打开 `/admin/version`，再点回 `/overview`。时钟是同文档 `t1 - t0`，`t0` 是点回目标的那一下 | 20 |
| `tab` | 页面就绪后按 tab 键点击。序列名带 tablist 稳定键和 tab 键。时间范围 tab 的 `ready` 见 D7 | 20 |
| `write` | 填表不计入。从提交点击等到新状态可见，再清理并读回 | 20 |

预热 1 轮一律不进 n、avg 和分位。原始数组只含计入统计的轮次。

### 首批写操作模块

| 模块 id | 动作 |
|---|---|
| `write-connection-create` | 新建一条 `uat_wpt_` 连接，再删除。清理按 D14 等待运行时热重载结束，不等待 `reloadingConnections` |
| `write-agent-create` | 新建一个 `uat_wpt_` Agent，再删除 |
| `write-role-create` | 新建一个 `uat_wpt_` 角色，再删除 |
| `write-role-add-table` | 自建 `names` 模式的 `uat_wpt_` 角色，预留一张未授权表。从审阅抽屉的确认点击计时，保存后撤销并读回。不打开 template、目录绑定或 `lucy_admin` |
| `write-role-add-tool` | 自建 `names` 模式的 `uat_wpt_` 角色，预留一个未授权 MCP 工具。计时与清理同加表 |

这五个是 v1 必交付。以后新增写操作只加 `scenarios/writes/` 下的模块，并让注册表能装载它。缺候选表或工具时，对应模块失败，不记 `skip`。

### 统计与对比

`avg` 是计入统计轮次的算术平均。`p50`、`p95`、`p99` 用 D8。失败轮次（就绪超时、清理失败、单轮始终不可见）不编造成毫秒；该序列正式 `failures` 加一，且不进入分位。预热超时只加 `warmupFailures`。任一必做序列正式 `failures > 0` 时，整次跑次非零退出。

`apiMs` 见 D18。它有同样的汇总字段，但样本不含 `null`。`apiCount` 按轮保留。相对警告只读浏览器 `primaryReadyMs` 的 p95。

只读跑次在登录之后监听同源 `/api/`。放行：`GET`、`HEAD`；POST `/api/admin/ui-usage/page-view` 与 POST `/api/admin/ui-usage/catalog-navigation-event`；连接概览进页连通探测 `POST /api/connections/:id/test`（Spec 108，不改业务对象）；行级策略只读预览 `POST /api/admin/roles/preview-row-policy` 与模板 batch 查询 `POST /api/admin/row-policy/templates/batch`；语义表编辑器带 `dryRun: true` 的预览 `PUT`／`POST /api/sources/...`（请求体必须含 `dryRun: true`，否则仍判写入）。其余 POST、PUT、PATCH、DELETE 判本轮失败。这个守卫服务 D13（不创建／修改／删除业务对象），不拿来计算 `apiMs`。

小报告至少包含：`schema` 为 `lucy-webui-page-trend/v1`、工作树 `gitSha`、`worktreeGitDirty`、`instanceGitSha`、`instanceGitDirty`、档位、角色数、Agent 数、已启用表数、`headless`、`filtered`、`failures`、WebUI 地址、视口、轮数、每条序列的汇总和原始毫秒、序列级 `empty`、相对判定。不含口令、Cookie、令牌。

### 命令

根目录 `package.json` 只转发到使用 `webui` 依赖的 runner：

- `perf:page-trend`：只读测量
- `perf:page-trend:compare`：解析 `docs/qa/perf-baselines/page-trends/LATEST` 后对照该目录里的 `report.json`（存在时）
- `perf:page-trend:writes`：五条写操作
- `perf:page-trend:seed`：把指定跑次的小报告晋升到 `docs/qa/perf-baselines/page-trends/<时间>-<gitSha>/`，把 `LATEST` 指到该目录，追加 `index.jsonl`

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数路径与本条无关 | 问数路径不被本条修改 | ＝ | SC-09 | — |
| P2 治理方 | 页面变慢要靠手点，更新前后不可比 | 同一条命令给出浏览器多轮分位和相对警告 | ↑ | SC-04、SC-05、SC-06 | — |
| P3 运维方 | 全站测速没有可重复入口，写操作测完可能留下对象 | 只读与写操作分开；清理失败会停；写操作只碰 `uat_wpt_` 对象 | ↑ | SC-07、SC-08 | — |
| P4 管理层 | 速度结论散落在单次跑次里 | 正式小报告按 gitSha 留在趋势目录，并带运行实例与档位 | ＝ | SC-08 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 导航入口缺模块则只读跑次失败 | 补一个页面模块即可，产品页面仍可打开 |
| 写操作每一轮都清理，且只碰 `uat_wpt_` 对象 | 只读命令不改 demo 数据。清理失败时停止。中断留下的也是该前缀对象 |
| 相对警告不阻断日常使用 | 警告写在报告里。demo 上的人继续使用原页面 |
| 隐藏、无头、过滤或档位不符的跑次不能当正式趋势点 | 前台可见的同档位跑次仍可测量、对比和晋升 |

## 非目标

- 不修改 `webui/src` 与 `webui/server` 的产品行为，不修改导航信息架构。
- 不把本条接到 pull request 的硬失败。
- 不宣布绝对毫秒上限。
- 不测量真实 LLM 问答墙钟。
- 不在默认 20 轮里声称 p99 与最慢一轮不同。
- 不把 `apiMs` 扩成串行总时长。
- 不把每轮禁用 HTTP 缓存的冷文档列进默认序列。
- 不替代 P1-13、Spec 174、P1-31、P1-67 的既有合同。

## 验收标准（SC）

| ID | 可打假条件 | 验证 |
|---|---|---|
| SC-01 | 注册表只从 `scenarios/pages` 与 `scenarios/writes` 装载模块。缺 `id`、`navTo` 或 `ready` 的页面模块，或缺 `id`、`act`、`cleanup` 的写模块，装载失败 | 单测 |
| SC-02 | 导入 `navigation.ts`（含 `topLevelEntry`）得到每个 `to`。每个 `to` 恰好一个页面模块。缺一个或重复一个，`perf:page-trend` 非零退出。`/overview` 的 `spa-return` 经 `/admin/version` 再点回 | 单测 |
| SC-03 | `tab-inventory.json` 的键是源文件加 tablist 稳定键，行内列出 tab 键。`webui/src` 里每个含 `role="tab"` 的文件、以及其中每个 tablist，都必须有一行。标成 `measure` 的行要测行内全部 tab 键；标成 `deferred` 的行原因非空且不产生序列。时间范围 tab 为 `measure`，`ready` 符合 D7 | 单测 |
| SC-04 | 只读跑次对每个认领页面写出 `document-load` 与 `spa-return`，对每个 `measure` 的 tab 键写出一条 `tab` 序列，不按 tablist 合并。`document-load` 使用新文档 `timeOrigin`。预热不进统计，预热超时只进 `warmupFailures`。默认 n＝20，且每轮 `visibilityState` 为 `visible`。汇总含 n、min、avg、p50、p95、p99、max 和原始数组 | 单测＋测试台 WPT-01 |
| SC-05 | 同一轮有 `primaryReadyMs`、`apiMs`（数字或 `null`）和 `apiCount`。`apiMs` 只含 D18 的请求，单次耗时是 `responseEnd - requestStart`，`responseEnd` 为 0 的请求不计入，0 条为 `null` 且不进接口分位。对比键是浏览器 p95。单测证明把 `apiMs` 写进对比键会被拒绝 | 单测 |
| SC-06 | 无上一份正式报告时判定为 `baseline-seed`。p95 变慢超过 20% 且超过 50ms 为 `warn`，退出码仍为 0。只超过一边为 `pass`。上一份 p95 为 0 或缺失、空态标志不同、序列 `empty` 为 `mixed`，该序列为 `skip`。档位或三项计数快照不同时整份比较为 `skip`，且不产生 `warn`。仅一侧存在的序列为 `new-series` 或 `removed-series` | 单测 |
| SC-07 | `perf:page-trend` 不发出会创建／修改／删除业务对象的 POST、PUT、PATCH、DELETE。除 D18 两条遥测 POST 外，仅放行：连接进页探测 `POST /api/connections/:id/test`、行级策略只读预览与模板 batch、以及 body 含 `dryRun: true` 的语义表预览写入动词。`perf:page-trend:writes` 五条都自建 `uat_wpt_` 对象；加表与加工具为 `names` 模式；每轮清理读回成功后才开始下一轮；缺候选表或工具记失败。`LUCY_PAGE_TREND_FAIL_CLEANUP=1` 时进程非零退出且不再跑后续轮次 | 单测＋测试台 WPT-03 |
| SC-08 | `seed` 拒绝 `headless`、`filtered`、`failures > 0`、`worktreeGitDirty` 为真，以及 `instanceGitSha` 与工作树 `gitSha` 不一致。写入 git 的小报告含 D19 的指纹字段与原始毫秒数组，不含口令字段。`LATEST` 是符号链接或单行目录名。`index.jsonl` 增加一行。大体积 trace 仍留在 `inbox/` | 单测 |
| SC-09 | 本条实现 diff 不改 `webui/src` 与 `webui/server` 的产品行为。`perf:entry` 与 `perf:release-baseline` 脚本入口仍在 | 实现 diff |
| SC-10 | nearest-rank：n＝20 时 p95 是排序后第 19 个，p99 等于 max；n＝100 时 p99 是第 99 个。avg 等于算术平均 | 单测 |

## 导航 IA

不增删改一级分组、二级菜单或页内 Tab。无独立确认项。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 无。`primaryReadyMs`、`p95`、`baseline-seed` 只出现在工程报告，不进入产品界面。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] 本条不改页面、组件、颜色、间距或文案。
- [ ] 不新增视觉模式。

### Exceptions (If Any)

- 无。

### Follow-up Needed

- 无。

## 交互合同豁免

- 原因：本条只增加测量脚本和工程报告，不改变用户可见 WebUI 表面。
- 不改变：产品路由、菜单、Tab、按钮和文案保持原样。

## 核心流程（伪代码）

```text
runRead(demo, rounds = 20):
  assert credentialsFromEnvOnly()
  modules = loadPageModules()                 # playwright and tsx from webui/package.json
  navTos = import navigation.ts all sidebar to values, including topLevelEntry
  assert each navTo claimed by exactly one module
  login(headedChrome, 1920x1080)
  watch same-origin /api/ :
    allow GET, HEAD
    allow POST /api/admin/ui-usage/page-view
    allow POST /api/admin/ui-usage/catalog-navigation-event
    any other POST, PUT, PATCH, DELETE => fail the read run
  report = emptyReport(worktreeGitSha, worktreeGitDirty, health.gitSha, health.gitDirty, tier, rounds)
  report.counts = snapshot(roleCount, agentCount, enabledTableCount)   # read run: after login, before any sample
  for module in modules:
    report.add(measureSeries(module, "document-load", warmup=1, rounds))
    report.add(measureSeries(module, "spa-return", warmup=1, rounds))
    for tabKey in module.measuredTabKeys:    # one series per tab key, including time-range tabs
      report.add(measureSeries(tabKey, "tab", warmup=1, rounds))
  writeInbox(report with raw milliseconds)
  return report

measureSeries(target, kind, warmup, rounds):
  samples = []
  warmupFailures = 0
  failures = 0
  repeat until samples.length == rounds:
    if document.visibilityState != "visible" for 20s: failures += 1; break
    perform(kind)
    wait until target.ready or 20s
    if timed out:
      if still in warmup: warmupFailures += 1; continue
      failures += 1; break
    if this round is warmup: continue
    samples.append(primaryReadyMs, apiMs or null, apiCount, empty)
  return summarize(samples)                   # null apiMs stays out of api percentiles

clocks:
  document-load:
    reload the URL in the same logged-in document; HTTP cache allowed
    primaryReadyMs = performance.now() at ready in the new document
  spa-return:
    if target is /overview: open /admin/version and wait ready
    else: open /overview and wait ready
    t0 = performance.now() at the sidebar click back to target
    primaryReadyMs = readyNow - t0
  tab:
    t0 = performance.now() at the tab click, after the page is ready
    primaryReadyMs = tabReadyNow - t0
  write:
    fill the form outside the sample
    t0 = the commit click
      role save: confirm in the review drawer
      other writes: the create or save button
    primaryReadyMs = readyNow - t0

apiMs:
  read PerformanceResourceTiming on the document that owns the clock
  keep same-origin /api/ with requestStart >= clock start and responseEnd > 0 and responseEnd <= readyNow
  duration = responseEnd - requestStart
  drop /api/livez, /api/admin/ui-usage/page-view, /api/admin/ui-usage/catalog-navigation-event
  apiCount = kept count
  apiMs = max duration, or null when apiCount is 0

compare(current, previous):
  if previous is missing: return baseline-seed
  if tier or role/agent/enabled-table count snapshot differs: return skip
  for each browser p95 series:
    if only in current: new-series
    if only in previous: removed-series
    if previous.p95 is 0 or missing: skip
    if series empty is mixed, or empty flags differ: skip
    delta = current.p95 - previous.p95
    if delta > 50ms and delta / previous.p95 > 0.20: warn
    else: pass
  exit 0

runWrites(rounds = 20):
  delete leftover uat_wpt_ objects from an earlier interrupted run
  report.counts = snapshot(roleCount, agentCount, enabledTableCount)   # before fixtures exist
  for module in fiveInitialWriteModules plus any later write modules:
    module.ensureOwnUatWptFixture()           # names-mode role, one free table, one free tool when that module needs them
    if the required table or tool does not exist: fail, do not skip
    repeat warmup + rounds times:
      fill outside the clock
      measure from the commit click
      module.cleanup()                        # read back restored state
      connections: wait until execution.reload.state != "running"
        if this commit set activation to reload_required: wait until it clears
        on timeout: cleanup failed
      if cleanup failed or LUCY_PAGE_TREND_FAIL_CLEANUP=1:
        exit non-zero before the next round

seed(report):
  reject when headless or filtered or failures > 0 or worktreeGitDirty or instanceGitSha != worktree gitSha
  copy the small report to page-trends/<time>-<gitSha>/
  point LATEST at that directory (symlink, else one directory name per line)
  append index.jsonl
```
