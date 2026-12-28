# 系统手册独立子站与免登录深链 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.2 |
| 日期／需求／台账号 | 2026-12-28 · [REQ-0326](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · P1 · 无 |
| 阶段 | S5 |
| 状态 | S5｜v1.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；v1.1 全量 + v1.2 增量；[UAT 报告](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../reviews/2026-12-28-req0326-0320-s5-closure.md)） |
| 目标版本 | v0.45.0 非核心跟踪，未承诺排期 |
| 授权边界 | 2026-12-27 委托人授权本条开发，REQ-0215 另行授权；2026-12-28 委托人批准 UX-HELP-010..014 修复与文档对齐，并批准复盘与 S5 推进。无管理导航、Docs MCP 或发布授权。 |
| 架构对齐 | AUTH-01 · AUTH-06 · MCP §6.3 · ADJ-004 · ADJ-005 · AR-04 |
| 夹具档／复用 | lean，复用隔离项目已有 named volume。帮助改版免独立 MIP。 |
| 配对文档 | [Plan](../plans/lucy-20261227-help-center-major-upgrade-plan.md) · [测试套件](../qa/uat/suites/req0326-help-center-major-upgrade/suite.md) · [v1.2 UAT 报告](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../reviews/2026-12-28-req0326-0320-s5-closure.md) · [v1.1 审阅](../reviews/2026-12-27-req0326-help-subsite-v11-review.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：在同域、同服务、同镜像的独立文档子站中免登录阅读公开手册，按任务找到章节、接入示例和排障方法。无管理会话也能从登录页找到恢复说明。
- 本条出口：SC-01–13，含现行书签与机器接口回归、真实浏览器、纯 MCP 对照与失败恢复。
- 不在本条出口：Ask Docs、Docs MCP、跨页抽屉、Token 签发、外部客户端全版本认证、发布取证。二期另案，无占位按钮或未实现端点。
- 上线关系：本条收口不表示可上线。

## 1. 一期合同与依赖

| 事实与冲突 | 本轮裁定 |
|---|---|
| [REQ-0188](lucy-20261204-help-center-ai-native-docs-spec.md) SC-04、E1–E7、HN-01/04 以默认 FAQ 及页头下载为基准 | 受控修订仅作用于新版。裸根改为通栏门户，目录可展开，站内搜索常驻。FAQ 一击直达，文章三栏及 nav.defaultPageId 不变。下载迁移遵循下行。历史跑次含 F1 保留。 |
| [REQ-0215 v0.3](lucy-20261207-help-center-quick-wins-spec.md) 五项已独立验证（44cca72f6），QW-4 显式修订 REQ-0188 E6/E7/SC-04 | QW-1–5 由原条目实施，原 SC-01–08 在门户切换前独立验收。首次引入去重字段的生产者提交必须同时满足 §3 校验器合同，交接缺证或实现不符时退回该提交责任方，不接收后补方案。已有交付则复用并复验。未交付时须单独获得其授权，先在保留默认页的提交上取证。0326 不代签、不重复施工。子站版调整默认内容、目录位置、返回操作所在栏与搜索范围，继续满足五项效果。 |
| [REQ-0320](lucy-20261225-req0320-public-mcp-start-intro-spec.md) 提议实例地址首页 | 不依赖 `/start` 或 `/api/public/start`。保留已存在的入口，不生成未落地链接。公开模板不读取 `/api/project`、私有配置、真实地址或凭据。 |
| 手册、图解与开发示例分开维护 | 正文唯一来源为 `docs/SYSTEM_HANDBOOK.md`。指南走既有公开文件，不内嵌 HTML、不扩文件清单。所有新增交互均在已有两条路由中，不改一级、二级菜单及分页 Tab。若升级为导航项须另获当次独立确认并同步 `06-navigation-ia.md`。 |

### 独立子站的边界

2026-12-27 委托人批准独立子站设计。沿用同一来源、SPA 构建入口、静态服务、公开帮助 API、品牌、设计令牌和产品版本。独立的是布局、路由分支、搜索、查询缓存和加载错误处理。无需第二域名、进程、证书、数据库或安装包。整站或静态服务离线时无独立可用性承诺，匿名阅读也不等于跨内网可达。

| 区域 | 用户所见及行为 |
|---|---|
| 主系统入口 | 账号菜单、独立帮助按钮、命令面板、登录恢复、账号与审计页内链接保留现有目标及 section，默认新标签打开。使用真实链接、`target="_blank"` 与 `rel="noopener noreferrer"`，有可访问的新窗口提示。菜单激活后关闭，保留原页 URL、筛选和未提交内容。命令面板选择手册须由当前键鼠事件直接激活链接，不能走业务路由 navigate。若浏览器限制打开，仍可从可见链接复制地址，不能静默丢失当前工作。 |
| 独立顶栏 | 品牌标识和「系统手册」回 `/help`，使用指南 → `quick-start`、管理指南 → `access-governance`、开发者接入 → `tools`、排障 → `troubleshooting`。均为手册内已有路径的普通链接，不产生管理菜单或分页 Tab。仅精确目标页标当前，门户标首页。显示当前产品版本和「返回系统概览」。 |
| 门户与阅读 | 门户采用通栏搜索和任务卡，提供可展开的完整分组目录。文章采用左文档目录、中正文、右本页目录。搜索在门户主区和文章顶栏各用一个输入框，每视图只挂一个。模板和结果页沿用子站壳。无管理侧栏、账号菜单、退出、治理抽屉或管理命令面板。 |
| 退出手册 | 站内阅读同标签切换。返回用固定 `/overview` 普通链接整页进入主系统，不接受任意 returnUrl，不依赖 opener 或关闭窗口。由主系统按实际会话处理登录。正文指向管理路由同样走完整导航和原授权，绝不透传搜索词、身份或密钥。 |

该清单限定于独立文档界面。与 [WebUI Spec 188](../../webui/docs/188-sidebar-account-menu-spec.md) AC-04/08 的衔接为主系统保留账号菜单与原手册地址，匿名手册内改由子站标识提供回首页入口，取消管理侧栏的手册选中态。与 [Spec 148](../../webui/docs/148-admin-interface-usage-spec.md) §5 的衔接见 §3。主系统导航树及 `/start` 归属不变。

## 2. 用户从哪里开始

门户沿用「系统手册」H1。主搜索框下依次为三张任务卡、高频任务、常见问题速查。首屏可见三条主链接和搜索。角色仅供自选，不读取或推断登录身份。卡片用普通链接，不嵌套可点击控件。

| 任务卡主链接 | 同卡直达 | 来源与边界 |
|---|---|---|
| 业务问数与口径理解 → 更好地提问 | 术语表、指标清单、业务 Wiki | `asking-better`、`glossary` 为系统手册独立页，后两项用 `metric-catalog`、`business-wiki` |
| 管理员部署与权限治理 → 快速上手 | 连接、权限、行策略、语义发布 | `quick-start`、`data-access-connections`、`access-governance`、`row-level-policy`、`semantic-publish` |
| Agent / 客户端接入 → `/help/tools` | 可用工具、接入自检、技术问答 | `available-tools`、`onboarding-self-check` 属于 `mcp-integration`，`mcp-technical-faq` 属于 `system-overview`。按映射生成页和锚点 |

- 高频任务包括忘记管理员密码（`admin-break-glass`）、排障、AI Resources、架构与文档流转。两张图使用系统手册内部入口 `architecture-topology` 与 `product-architecture-diagrams`；全屏图继续由 `/api/help/diagrams/:id` 提供。旧 `/api/help/guide/*.html` 只做 302 兼容，不再作为门户链接。FAQ 用 `faq-developer`、`faq-admin`、`faq-agent-integration` 三组各 3 条问题短链，指向对应组，另给完整 `faq-quick-reference`。只维护问题标签与目标，答案留在手册。
- 每篇 V2 文章保留上下篇、目录预取、跨页锚点、ScrollSpy、代码复制、Copy as Markdown 和 `.md`。底部「下一步」优先取同任务其他目标，再顺序补 `quick-start`、`mcp-integration`、`troubleshooting`、`faq-quick-reference`、`business-wiki`、`access-governance`。按解析后页去重，排除当前及上下篇，取前 2 项。客户端派生，不新增 `nextSteps` 网络字段。旧库不足时展示可用项和返回手册，禁止死链。
- `troubleshooting` 继续展示完整文章。其顶部增加排障索引，条目含现象、可能原因和正文直跳。筛选只改变索引，默认「全部」，单选，无 URL 写入。最低映射为权限拒绝 → `json-rpc-access-denied-decision-reason`，连接失败 → `ktx-upstream-unavailable`，SQL 与口径 → `lucy-query-no-join-path`、`lucy-query-fanout-locality`，发布与索引 → `manifest-wiki-reindex-sync`，客户端接入 → `mcp-401`。切换文章或目标锚点重置。索引缺项不隐藏正文。

## 3. 核心流程（伪代码）

### 先分流，再加载

```text
BrowserRouter -> chooseSurface(location.pathname)
  if !isHelpUiPath(pathname):
    return existingMainTree()  # 原 /login、AuthProvider、RequireAuth 和 AppFrame 顺序
  else:
    mount HelpLayout with help-only QueryClient, Toaster, Suspense and error boundary
    start nav and optional branding/version in parallel
    render portal/article/search using only public Help data
    observeUsageSeparately(pathname)  # 不进入阅读依赖图
```

- 在 `App.tsx` 内以浏览器当前路径先做严格判断，再进入唯一对应的 Routes。将 `/help`、`/help/:pageId` 两条显式声明移出 AppFrame，保留在独立分支，避免默认路由大小写或解码差异绕过判定。子站不挂载 AuthProvider、RequireAuth、AppFrame、DisplayWriteSync、管理查询预取或全局命令面板。子站 QueryClient 每个子站实例创建一次，切文章复用，退出丢弃，不读取管理缓存。跨站入口使用完整文档导航。共享构建不承诺物理分包隔离。
- 加载与恢复不等待认证、品牌或版本。可选 `GET /api/branding` 和现有 logo 失败用默认标识，`GET /api/version` 只投影 `data.lucyVersion`，缺失隐藏，禁止写死版本。手册模块加载异常展示重试及原始 `/api/help/handbook` 链接。公开模板不读取私有数据，匿名与已登录看到同一份手册。无新增公开方法。
- 独立访问统计只观察合法 pathname。每次路径进入单独编号，稳定约 300 ms 后独立请求 `GET /api/auth/status`，不共享缓存。仅 open 或 required 且有 me 时按既有受保护合同 POST `/api/admin/ui-usage/page-view`，只传 pathname。未登录、bootstrap、unavailable、异常或发出 GET 后 5 秒超时均跳过。换路径、卸载或超时使旧编号失效，即使返回原路径也丢弃旧响应。仅 q、hash、焦点或会话变化不重启观察。正常符合条件上报一次，每次进入最多尝试一次，拒绝不重试。失败不得触发认证刷新、登录回跳、全局提示或阻塞手册。除此之外子站不请求认证或管理 API。
- GET 只决定是否尝试发送。沿用 Spec 148，统计归属以服务端处理 POST 时的 `actorIdFromRequest` 为准，不保存、传递或复用 GET 身份。甲的检查通过后换为乙再发，记乙一次、甲零次。required 退出或过期后再发返回 401，零入库。已受理的记录不随换号改写。open 记 `local-admin`。归一化尾斜杠后 `/help` 记 `help`，文章等子路径仍记 `unknown`，两者菜单和分组均为空，不持久化原路径或查询。
- 此处解除前端认证初始化依赖，保留公开 GET 的原服务端处理流程。禁止把「不等认证」解释为放行其他页面、绕过反向代理或免除 MCP 身份校验。

### 公开阅读与定位

`isHelpUiPath` 只接受大小写精确的 `/help` 或再加一个非空 `[A-Za-z0-9_-]+` 段，两者可带一个尾斜杠。按浏览器提供的 pathname 匹配，不做二次解码。`isPublicUiPath` 复用相同判定，登录规则独立保留。未知合法单段显示手册内错误，不能回落到受保护业务页。拒绝相邻前缀、空中段、多段和编码分隔符。管理分支的 RequireAuth 不再负责渲染手册。非手册路径仍走原判定，不改服务端 guard。

```text
onLocationChange(path, q, section):
  cancelPendingInputAndScroll(); resetSelectionAndLocalFilters()
  nav = GET /api/help/nav
  if nav failed: return legacy(GET /api/help/handbook, path, q, section)
  if trim(q): return search(trim(q))                         # 不发本次正文请求
  resolve(id) = own(sectionToPage,id) or own(sectionToPage,own(legacySectionMap,id))
  if resolve(section): return article(target.pageId, target.anchorId)
  if section supplied but unknown: show recoverable notice, continue with path
  if no path segment: return portal(nav)                     # 不发 pages/default
  if segment == "tools": return clientExamples()             # 不进入 pages、预取或 llms
  if resolve(segment): return article(mapped.pageId, mapped.anchorId)
  return unknownPage(retryNav, home, search)

article(id, anchor):
  load pages/{id} by canonical id; on failure keep nav with retry and home
  if response is stale or page.id != id: never display as current
  after render locate unique anchor, scroll and update current outline
  if missing: keep article and offer page top; never claim accurate positioning
```

`own` 只查自有属性，无值即未命中。别名只展开一次，含历史十位哈希。构建测试遍历实际 nav，`tools` 与页、章节、旧别名冲突时阻断，禁止悄悄遮蔽。`?section=` 取首值，空值视为缺省，非空且有效才优先于路径，合法目标即使在另一页也直达。正文 `#anchor` 点击先查本页，再查全局映射，同页与跨页均 push `/help/<pageId>?section=<anchorId>`，刷新还原，后退恢复原目标。同一目标重复点击只滚动，ScrollSpy 不写历史。不认识的锚点提示未找到，保留原文。门户区内跳转独立处理。

降级时先验 handbook 可读，双失败给重试导航和整本手册入口。整本模式中 q 先展示搜索，点击或清除后按 section、路径、toc 首部顺序定位（当前 id 优先，再用 handbook.legacySectionMap）。tools 指向 `mcp-integration`，合成页 AI Resources 无对应章节则提示降级并展示整本目录，不伪造下载成功。搜索不可用时可清除并浏览。旧响应缺 pageId 时按 sectionId 查表，缺分组时只展示全部。整本模式点击无页信息的结果按 sectionId 在 toc 定位，旧别名表缺失时仅以真实 toc 为准，找不到则提示并保留目录。单页失败不触发全书请求。异步回包、复制反馈、滚动与键盘选中绑定当前路径、查询和请求代次，前进后退或切页取消旧定时器，迟到结果不得覆盖。

### 阅读去噪与搜索

1. 所有视图统一「系统手册」，同名单项面包屑允许抑制。首页、内容页与降级页头均不再展示「无需登录即可查看」与秒级「更新时间」角标（UX-HELP-012），secondary 返回系统概览移至子站顶栏，整页仅一个。登录要求沿用目标页。来源路径只在 AI Resources 文章信息区展示，`ApiDownloadLink` 位于该文操作区，保留 `/api/help/llms.txt`。不删原文内技术引用。
2. 按 QW-2 在两端 HelpPage 保留 description，新增兼容可选 `descriptionDuplicatesLead?: boolean`。按 extractPageDescription 同源清洗首段首个有效内容行，折叠空白，按相同 140 截断规则比较，命中仅隐藏文章头摘要。缺位用同算法，标题回填不显示。按标题层级和归一标题仅去掉与文章题名相同的首个展示标题行（含模块 H3），不删首段、异名标题、围栏、标题锚点或原始 Markdown。首次改变页面 JSON 表示的提交（含 REQ-0215）同步更新该路由 HTTP ETag，保留原手册、品牌和页面区分，追加 ASCII 的 JSON 版本和实际序列化响应摘要。不得把后续门户提交当作修补窗口。Markdown 保持独立，输出未变不重标；其他有条件请求的资源若内容变化也须同批更新各自校验器。升级和回滚都须旧值换新 200、当前值复用 304。保持原内存缓存失效机制和正文真源。
3. `searchHelpSlicesV2` 仅剥离手册深链模板（含反引号、独立裸链接及尾标点），保留正常入口和可见链接文案。标题和正文分别清洗一次，然后同源匹配、排名、摘要。沿用大小写不敏感、空白分词 AND、标题优先和原平局排序，trim 后上限 80，默认 20、最多 50。超长提示缩短，保留 `ERR_HELP_QUERY_TOO_LONG`。不改 search 响应结构。
4. 分组仅筛本次返回项，显示「本次结果 x/y」，不声称全库总数。按原序筛选，清空筛选恢复全部。建议与命中分列，不混入 API 排名。单词精确匹配（忽略大小写）`401`、`token`、`权限`、`fanout`、`join`、`超时` 分别建议 `mcp-401`、`token-boundaries`、`json-rpc-access-denied-decision-reason`、`lucy-query-fanout-locality`、`lucy-query-no-join-path`、`mcp-session-troubleshooting`。最后一项标为会话排查参考。无目标不显示。零命中仍给清除、FAQ、快速上手三动作，建议独立，不展示 AI Resources。
5. `/` 在非编辑、非组合输入、无弹层时聚焦手册搜索。`Ctrl/⌘K` 在子站仅聚焦手册搜索，忽略组合输入和已打开的弹层。管理端仍归全局命令面板。输入防抖 replace 写 q，组合结束才提交，历史变化同步草稿。↑↓ 在可见结果中移动并朗读选中项，边界停止。Enter 有选中时同点击，未选中提交当前输入，输入变化立即解除旧选中。Esc 清除 q 保留原路径与 section，焦点回输入框。点击结果、建议、目录或空态跳转均 push 干净目标并移除 q，后退还原查询。加载、错误和零条互斥。

## 4. 六类接入示例

`/help/tools` 由已有 `:pageId` 分支渲染，无服务端同名页。页内单选筛选一张配置卡，默认 Claude Code，刷新复位。无二级导航、分页 Tab 或客户端 URL 参数。每张卡显示前置条件和管理员获取途径、复制模板、最小自检及预期、报错入口。401、权限拒绝、上游不可用分别跳 §2 对应锚点。始终提供 `mcp-integration` 原文链接。

| 客户端 | 复制内容与对照 |
|---|---|
| Claude Code | HTTP JSON，按 `webui/src/lib/mcpEndpoint.ts` 的 `buildMcpConfig` 结构 |
| Codex | TOML，对照 `buildCodexMcpToml`，禁止把手册通用 JSON 标成 TOML |
| Cursor | `setupAssistant.ts` 的 `buildClientConfigs(...).cursor.snippet` JSON |
| Hermes / 通用 HTTP | 手册 `hermes-http-mcp-client` 的 HTTP JSON，明确为通用请求配置示例 |
| Python、Java | 各给对应环境变量配置示例，使用 `LUCY_MCP_URL`、`LUCY_MCP_TOKEN`。分别以 ApiDownloadLink 下载 `/api/help/guide/lucy_mcp_client.py`、`/api/help/guide/LucyMcpClient.java`，标出指南依赖和用例文件。完整样例执行查询，不当作只读握手命令。 |

模板固定使用 `<LUCY_PUBLIC_MCP_URL>`、`<LUCY_AGENT_TOKEN>`，明确需在客户端替换，禁止收集、回显、缓存真实值或从浏览器推算地址。共享自检给出可复制的环境变量版 HTTP 请求示例，顺序为 initialize、notifications/initialized、tools/list，沿用协商版本和返回的会话头，只检查授权可见结果，不承诺固定工具名或数量。页面不发起 MCP 请求。结构对照须再经目标格式解析与隔离实例自检，记录适用客户端版本，未验证不得标为已兼容。失败时允许手选复制，`copyTextWithToast` 成功才反馈已复制。普通点击下载遇非成功状态、空体、传输中断或误返 HTML 时显示原因和重试，禁止将错误体保存为源码。为源码下载按需增加可选响应校验，在保存前核对 text/plain 与目标文件名，读取异常也须捕获；其他下载方和修饰键原生行为不变。

### 普通问询用户如何查手册

- 浏览器可直接打开 `/help` 和章节，无需站点账号。机器若另有 HTTP 访问能力并能到达该实例的 WebUI 来源，可无 Cookie、无 MCP Token 调 `GET /api/help/search?q=MCP%20401`，按 `data.items[].pageId` 读取 `GET /api/help/pages/troubleshooting.md` 等对应原文。需要人工引用时生成 `/help/troubleshooting?section=mcp-401`。索引仍为 `/api/help/llms.txt`。不向公开搜索传入密钥或业务明细。
- 只接入 Lucy 数据 MCP 的客户端不能据此发现或调用手册 HTTP 接口。`wiki_search`、`wiki_get` 仅查被授权的 Wiki，Skill 资源按自身授权。客户自行发布的同名材料不保证与随包手册同版。不得将 Wiki 命中、工具帮助或 HTTP 检索记为原生 MCP 手册检索。当前范围不新增工具、资源、授权包或运行时指令。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与负向补偿 |
|---|---|---|---|---|
| P1 问数方 | 登录外单页受阻，原问数、报告独立 | 提问指南直达，问数不依赖 WebUI，报告 URL 不变 | 问数面 ↑／报告面 ＝，整体 ＝ | SC-01/03/09，报告路由无差异 |
| P2 治理方 | 语义与权限章节靠目录查找 | 卡片直达 Wiki、行策略和拒绝原因 | 语义口径面 ↑／权限授权面 ↑ | SC-02/03/06，不改变发权 |
| P3 运维方 | 全局页头直接下载，旧排障逐段找 | 下载多一次入口选择，故障可按现象过滤 | 交付运维面 ↓／运行观察面 ↑，整体 ↓ | SC-04/06/08，门户高频任务及文章目录均可一击进 AI Resources，保留免登录直链和 HTTP 索引 |
| P4 管理层 | 可查指标与业务口径 | 指标卡直达，质量计算、结果及对外口径不变 | 口径质量面 ＝／业务结果面 ＝ | SC-03/08，核对原文及输出范围 |

按最差子面复核 P3。入口多一步，但同一无会话环境可直开 `/help/ai-resources` 或 `/api/help/llms.txt`，无新凭证和宿主前置，不违反主路径原则。若补偿不可达或对照出现未解决的体验回退，阻断收口。纯 MCP 用户不经门户，拒绝与合法问数均须实测。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无新增产品对象。「下一步」「客户端接入」「常见问题速查」作任务文案。技术名、路径、配置、客户端名及 AI Resources 使用 `translate="no"` 与 `notranslate`，手册标题和品牌说明分开。

## Design System Compliance

### Referenced Specs

[页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)、同目录 10 按钮、14 筛选输入、16 状态、20 页面布局与 30 合规模板。

### What This Change Follows

HelpLayout 复用 PageHeader、AsyncRegion、Button、文章三栏与设计令牌，使用子站作用域样式。页头无 primary。选择、焦点和错误有文字或形状提示，正文及高亮对比度 ≥ 4.5:1，长代码块内部滚动。

### Exceptions (If Any)

使用已批准的独立文档外壳，门户无管理侧栏。保留设计系统原语与静态门禁，不申请管理导航变更。

### Follow-up Needed

实施核验键盘焦点、对比度、双桌面视口及静态门禁。实际复制下载调用点与两张清单逐一配对。

## 交互合同

- 路由：/help、/help/:pageId
- 基准页：/skills
- 一件事：从当前问题找到可读说明、接入模板或排障步骤。
- 状态：首访：门户或目标单页；空：不适用：手册随包提供，缺失走错误；加载：内容区占位；错误：失败原因与重试；0 条：搜索三动作；成功：门户、正文、模板或搜索结果；部分：整本降级提示
- 主动作：本页不做 primary，搜索和普通链接为入口，返回系统概览为 secondary
- 决定信息：位置、当前筛选、返回条数、模板占位提示和失败原因
- 术语：已登记系统手册、搜索、快速开始
- 台账：UX-HELP-005 至 UX-HELP-014
- 状态维度：同一状态维度不得互相否定，动作失败不得显示成功

## 元素清单

- E1｜/help｜首访｜任务门户｜独立顶栏、主搜索、三张任务卡和 FAQ 可达
- E2｜/help｜加载｜内容区｜导航加载占位，不闪默认文章
- E3｜/help｜错误｜恢复区｜导航和手册双失败可重试
- E4｜/help｜0 条｜搜索区｜清除、FAQ、快速上手
- E5｜/help｜成功｜目录与结果｜可展开完整目录，任务、搜索和分组可用
- E6｜/help｜主动作｜页头与检索｜返回系统概览与键盘搜索
- E7｜/help｜决定信息｜元信息｜位置面包屑、当前筛选与命中计数（移除免登录与秒级更新时间角标）
- E8｜/help/:pageId｜首访｜阅读区｜旧链接定位或六类接入示例
- E9｜/help/:pageId｜加载｜主栏｜占位，无旧页误显
- E10｜/help/:pageId｜错误｜主栏｜未知页、单页失败可重试与返回
- E11｜/help/:pageId｜0 条｜搜索区｜三动作可执行且可恢复原页
- E12｜/help/:pageId｜成功｜文章与排障｜锚点、筛选、上下篇和下一步
- E13｜/help/:pageId｜主动作｜操作区｜示例复制、原文复制、资源下载有反馈
- E14｜/help/:pageId｜决定信息｜文章与示例｜分组、来源位置、占位符、当前客户端
- E15｜/help｜部分｜整本模式｜说明降级与恢复入口
- E16｜/help/:pageId｜部分｜整本模式｜按已有章节定位或提示目标缺失
- E17｜/help｜独立子站｜顶栏与返回｜无账号依赖，品牌版本可降级，返回固定受保护入口
- E18｜/help/:pageId｜独立子站｜文档导航与阅读｜无管理侧栏，可直达、搜索、回首页与返回系统

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 5. 验收标准

每条 SC 对应 [用例](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md) 同号 HC，HC-R0 为共同前置。[开发验证](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-27-dev/report.md)已记录，首轮正式验收发现冷开回退，修复后[正式复验](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-27-7f96155c1/report.md)通过。

| 编号 | 成交与失败边界 |
|---|---|
| SC-01 | 匿名直达与刷新不被要求登录，子站显示正确的当前目标。错误路径不取得公共豁免，受保护页与 API 维持原判定。 |
| SC-02 | 现行和旧映射全量测试，登录恢复、哈希、跨页、冲突和未知目标实测。无错误回跳或伪定位。 |
| SC-03 | 裸根不默认拉正文。三卡、高频入口、FAQ、四个指南及每页两项下一步可达，无回链自身。 |
| SC-04 | 五项快赢及原合同 SC-06–08 复验。无正文损失、噪声误删、页头下载、横溢或剪贴板假成功。 |
| SC-05 | 六卡各四步，配置可解析且只含占位，最小自检可用，报错链接和两份源码内容正确，下载失败可恢复。 |
| SC-06 | 全部与五域筛选命中预定锚点，正文不丢。检索 AND、排名、分组、六个建议、键盘与三动作符合 §3。 |
| SC-07 | 旧后端、双失败、单页错误、缺字段、并发搜索和后退恢复符合 §3。无过时内容覆盖。 |
| SC-08 | 原八类 GET、媒体类型、缓存与 404 兼容，首尾缓存切换不返旧 JSON，文件白名单不扩。 |
| SC-09 | 无 WebUI 的受权 MCP 可完成已知只读问题，拒绝样本保持拒绝。静态、构建、自动化和前台证据全部到位。 |
| SC-10 | 三类角色各一名初次接触候选界面的受试者，从门户可操作起 ≤10 秒选对路径、同一起点 ≤60 秒完成约定配置或定位任务。逐人判定，不平均，不含安装客户端、实际发权或等待第三方。本轮按委托人 2026-12-27 授权使用三个隔离的 Claude Code 首访会话扮演，结果仅适用于代理。 |
| SC-11 | 主系统各入口保留原页状态并开新标签，门户和文章使用独立外壳。子站键盘范围正确，站内同标签、站外按主系统鉴权。 |
| SC-12 | 冷开与刷新不挂管理组件，不等认证初始化。可选依赖失败不妨碍阅读与恢复。每次稳定路径最多上报一次，按 POST 有效身份和既有分类入库。 |
| SC-13 | 同镜像及同源交付。无会话 HTTP 检索、原文和引用链接一致。纯 MCP 合法问数单独成立，不承诺 MCP 手册能力。 |

## 6. 变更记录

2026-12-28，v1.2 收口回填：正式 UAT 通过（v1.1 全量 `7f96155c1` + v1.2 增量 `7a3691e67`，隔离 Docker lean + 前台 Chrome，见 [UAT 报告](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md)），S5 功能合同收口；下条保留落地时记录。

2026-12-28，v1.2。落地 UX-HELP-010 至 UX-HELP-014：排障筛选与客户端接入选择器由原生 `<select>` 升级为水平分段 Tabs（支持键盘方向键导航）；移除首页/文章页/降级页的「无需登录即可查看」与秒级「更新时间」角标并同步更新 E7；在 `MarkdownPreview` 中引入白名单声明式 SVG 架构图组件（`diagram:lucy-architecture`、`diagram:mcp-query-flow`、`diagram:access-setup-order`）并保留原始纯文本 `.md`/`llms.txt` 可读性；在 `.pl-docs-site` 作用域内统一中文排版字号、行高与阶梯目录缩进；按 `main`（`0.45.0`）重建 `4.3 工具全集`（75 个可授予工具）并加固 `handbook-tool-surface` 门禁；旧 `docs/user-guide` 中有价值内容迁移进系统手册（更好提问、术语表、数据源矩阵、质量评测、Python/Java 接入等），旧静态页面删除并保留 302 兼容与下载附件。

2026-12-27，v1.1。按委托人批准的独立子站方案调整外壳、入口、快捷键和使用统计，新增 SC-11–13。保留 v1.0 的快赢前置、缓存迁移、深链、降级与证据要求。

2026-12-27，v0.1 草案 → v1.0 终稿，独立复审通过。冻结一期边界、依赖顺序、检索与失败策略。原 AC-01–06 依次由 SC-01、04、02/03、05、03/06、07–09 承接，补 SC-10 与独立测试套件。

## 草稿调研链接

以下仅保留原草稿设计参考，未作本轮外站实测或客户端兼容证据。

- Claude · [概览](https://code.claude.com/docs/en/overview) / [阅读](https://code.claude.com/docs/en/vs-code) / [索引](https://code.claude.com/docs/llms.txt) / [接入](https://platform.claude.com/docs/en/get-started)
- OpenAI · [文档](https://developers.openai.com/api/docs) / [试用](https://developers.openai.com/resources/playground) / [开发者入口](https://developers.openai.com/learn/codex)
- MiniMax · [概览](https://platform.minimax.io/docs/api-reference/api-overview) / [导航](https://platform.minimax.io/docs/guides/models-intro) / [调用](https://platform.minimax.io/docs/guides/text-generation) / [客户端](https://platform.minimax.io/docs/m-plan/other-tools) / [场景](https://platform.minimax.io/docs/solutions)
