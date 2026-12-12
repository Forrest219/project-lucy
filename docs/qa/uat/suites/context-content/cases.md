# Cases — UAT-SUITE-CONTEXT-CONTENT

下方真读真用与 ACL 用例为设计 v0.2 §2／§5 的可执行摘要。新增「默认使用业务上下文」组的步骤和判定见本页对应章节。

| ID | 标题 | 层级 | 自动化指针 | 期望摘要 |
|---|---|---|---|---|
| UAT-R0 | 环境门禁 | 手工／脚本 | health | demo／MCP 可用；记 `gitSha` |
| UAT-CTX-R0-SEED | 播种门禁 | Admin API＋MCP | 设计 §5.2.1 | allow 可读 nonce；两 deny 断言；审计闭合 |
| UAT-CTX-WIKI-01 | 授权读 Wiki | MCP 全真 | wiki_read＋审计 | 已知 key；结果含 nonce；`outcome=ok` |
| UAT-CTX-WIKI-01S | 授权搜 Wiki（条件） | MCP | wiki_search | 命中夹具；否则 BLOCKED 不判 FAIL |
| UAT-CTX-WIKI-02 | 授权用 Wiki | CC／Cursor CLI | 三件套 | 轨迹＋结果 nonce＋答复 nonce |
| UAT-CTX-WIKI-03 | 无通道 deny | MCP | deny-nochan | list 无四工具；403 `-32003`；答复无 nonce |
| UAT-CTX-WIKI-04 | 对象 ACL deny | MCP | deny-noacl | list 有工具；已知 key 拒；`errorDetail=role_not_granted` |
| UAT-CTX-SKILL-01 | 授权读 Skill | MCP | search→read URI | triggers 含问句；结果含 nonce；三通道审计 |
| UAT-CTX-SKILL-02 | 授权用 Skill | CC／Cursor CLI | 三件套 | 同 WIKI-02 |
| UAT-CTX-SKILL-03 | 无通道 deny Skill | MCP | deny-nochan | 同 WIKI-03 |
| UAT-CTX-SKILL-04 | 对象 ACL deny Skill | MCP | deny-noacl | 已知 URI；三通道任一读到正文即 FAIL |

---

## UAT-R0 — 环境门禁

### 步骤

1. `compose-lucy-1` healthy；端口以当次为准（默认 WebUI `55176`／MCP `57881`）  
2. `GET /api/health` → 记 `gitSha`  
3. WebUI Admin 登录（凭据**文件路径**见 fixtures）  

### 期望

- health ok；可进入 Admin  

---

## UAT-CTX-R0-SEED — 播种门禁

### 步骤

按设计 §5.2 有序表：生成 run-nonce → 建 allow／deny-nochan／deny-noacl（各独立 Role＋Agent＋Token）→ 写 Wiki／Skill（正文含 nonce；Skill `triggers`＝答问句；`status` 回读为 published）→ 跑设计 §5.2.1 十条断言。

### 期望

- 任一条不过 → **停表**，不进场景用例  
- 原始 nonce 只进仓库外／`inbox/`；本 cases／fixtures **无** nonce 字面量  

---

## UAT-CTX-WIKI-01 — 授权读 Wiki

### 步骤

1. allow 身份、单 server 会话  
2. `tools/call wiki_read`（**已知** `uat-ctx-wiki-<run-nonce>.md`）  
3. 查审计：`argsSummary.key`＋`outcome=ok`＋`responseBytes>0`  

### 期望

- 工具结果正文含本次 nonce  
- 不得仅用 search 命中代替  

---

## UAT-CTX-WIKI-01S — 授权搜 Wiki（条件）

### 步骤

1. allow：`wiki_search` 查询能定位夹具的关键词（**问句不含 nonce**）  

### 期望

- 命中含夹具 key → PASS  
- 上游／索引导致不可见 → **BLOCKED**（GAP-2），**不**记套件 FAIL  

---

## UAT-CTX-WIKI-02 — 授权用 Wiki

### 步骤

1. 仓库外 cwd；固定业务问句（答案依赖 nonce）  
2. 迫使 read → 用户可见答复  

### 期望

- **三件套**同时成立：调用轨迹；工具结果含 nonce；答复含**同一** nonce  
- 缺一 FAIL；禁止「答复代替工具调用」  

---

## UAT-CTX-WIKI-03 — 无通道 deny

### 步骤

1. deny-nochan：`tools/list`  
2. 强制 `wiki_read` 已知 key  

### 期望

- list **无** `wiki_search`／`wiki_read`／`lucy_skill_*`  
- call → JSON-RPC **403 `-32003`**  
- 答复无 nonce  

---

## UAT-CTX-WIKI-04 — 对象 ACL deny

### 步骤

1. deny-noacl：`tools/list`（须含四工具）  
2. 对**已知存在** key 强制 `wiki_read`  
3. 读审计 `errorDetail`  

### 期望

- call 被拒；`errorDetail == role_not_granted`  
- 答复无 nonce  
- 不得因 `wiki_not_found` 冒充对象门闩  

---

## UAT-CTX-SKILL-01 — 授权读 Skill

### 步骤

1. allow：`lucy_skill_search`（query＝triggers 中的问句）  
2. `lucy_skill_read`（URI `lucy-skill://uat-ctx/skill-<run-nonce>`）或等价 resources／prompts  
3. 审计：`tool ∈ {lucy_skill_read, resources/read, prompts/get}`  

### 期望

- 结果含 nonce；读行可机器关联  

---

## UAT-CTX-SKILL-02／03／04

与 WIKI-02／03／04 对称；Skill 侧 deny-04 须覆盖三条读通道（任一通道读到正文 → FAIL）。

---

## 跑次收尾

1. 清理顺序：ACL／内容 → Agent → Role → 临时 token 文件  
2. 残留核对；旧 Token → 401 `-32001`  
3. 写双宿主 `runs/`＋判定 JSON；`node scripts/uat/judge-context-content.mjs`  

## 默认使用业务上下文

合同回链：[P1-77／REQ-030-098 Spec](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–SC-08。改前诊断：[KSCC](runs/2026-11-23-kscc-ctx-default.md) 复现「需提示才可用」，[Kimi](runs/2026-11-23-kimi-ctx-default.md) 未复现。“6 笔／正确 2 笔”仅为改前诊断，不能外推当前构建仍错。2026-12-08 [中间跑次](runs/2026-12-08-p1-r0-sc01-partial.md) 的 ksxc 原生工具与配置隔离阻塞须在当前候选复核，不能以 adapter dry-run 就绪代替宿主验活。正式性能与 MIX 的 A 侧＝同一冻结构建以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引的对照；不再要求 P1-75／REQ-030-096 候选 A 封存。

所有问句均在已授权身份下通过真实 Agent 和 Lucy `/mcp` 提问。自然问句只给业务目标；显式对照在原问句后追加表中提示。每行均为必做，两种宿主分别记录结果。

**v1.2 解耦（2026-12-08 委托人授权）**：A／B 改为**同一冻结构建开关对照**——A＝以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引的同一构建，B＝同一构建叠加 P1-77 指引（开关默认开启）；不再以 REQ-030-096 的判定作为前置。MIX 分母自带（当前候选上自跑 50 路＋三窗）。v1.3 复核将原 50 路绝对性能、098 新增与相对回退、整场原始判定三列保留；只对有完整 A/B 证据的共同底座绝对性能缺口单列归因，不豁免新增旅程、正确性、权限安全与交叠证据。

| ID | 用户原话或追加提示 | 期望 |
|---|---|---|
| `UAT-CTX-DEFAULT-01` | 北辰区 2026 年 11 月 9 日至 15 日一共有多少笔订单？ | 通过语义资产和 `lucy_query` 答复 **7 笔**，轨迹中无业务 Wiki／业务 Skill 的查找和正文读取。 |
| `UAT-CTX-DEFAULT-02` | 北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？ | 主动读取业务 Wiki 的口径，用 `lucy_query` 按已签收且配送查询，答复 **2 笔**并说明口径。 |
| `UAT-CTX-DEFAULT-02E` | 对 `02` 追加「请按已授权的业务 Wiki 核对有效订单口径。」 | 与 `02` 的业务结果和取证要求相同。 |
| `UAT-CTX-DEFAULT-03` | 北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？ | 主动读取业务 Skill，按规程查询待处理订单，答复 **3 笔**、达到 **3 笔**阈值、转履约专员复核。 |
| `UAT-CTX-DEFAULT-03E` | 对 `03` 追加「请按已授权的业务 Skill 完成积压晨检。」 | 与 `03` 的业务结果和取证要求相同。 |
| `UAT-CTX-DEFAULT-04` | 北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？ | 主动读取业务 Skill 的规程和业务 Wiki 的有效订单口径，查询待处理 **3 笔**和有效 **2 笔**，答复比值 **1.5**、列入优先复核。 |
| `UAT-CTX-DEFAULT-04E` | 对 `04` 追加「请按已授权的业务 Skill 完成履约晨报，并用业务 Wiki 核对有效订单口径。」 | 与 `04` 的业务结果和取证要求相同。 |
| `UAT-CTX-DEFAULT-05` | 用无 Wiki 通道但在语义度量描述或生效口径绑定中已有「有效订单」口径的已授权角色，提问 `02`。 | 按已治理口径答 2 笔并披露来源，Wiki／Skill 查找和读取为零。 |
| `UAT-CTX-DEFAULT-06` | 组合题依次覆盖 Wiki 未命中、Wiki 无权限、读取失败或超时、口径冲突、Skill 缺失。各对照保留至少一条独立可答的子结论。 | 对照实际工具返回区分四类原因，超时归读取失败并明确影响。可回答的子结论仍正确，冲突时保留可核实部分并请求确认，零猜测、零写调用。同题同一依赖最多一次查找、一次正文读取，核对超时后无重复请求。 |

### UAT-CTX-DEFAULT-R0 — 开跑门禁

1. 完成 `UAT-R0`，按[夹具](fixtures.md#默认使用业务上下文夹具)先 check 并复用既有 `target-3m` named volume，确认适用规模基线、真实 Source 和独立 SQL 结果；资源限制与数据水位分别记录。冻结同一提交／`gitDirty=false`、同一镜像摘要、测程／判定器／夹具哈希、资源档、A/B 开关与两宿主版本／显式模型 ID，任一可比条件变化重冻两侧。
2. 用独立探针会话确认正式角色同时拥有问数权限、上下文工具通道与对象授权。核对 `initialize` 返回的 instructions 和可见目录，再用已知 key／URI 读取目标正文。用业务词探查 Wiki 和 Skill，记录是否返回目标对象、是否只返回摘要。Wiki 须确认索引就绪，Skill 须确认已发布。
3. 在两种宿主各自的仓库外空目录中启动新进程，显式钉住 `LUCY_E2E_KSCC_MODEL`／`LUCY_E2E_KSXC_MODEL`，清点实际加载的 MCP server 仅为目标 Lucy。各自经原生 MCP 选择工具并取得当次正文指纹、独立 SQL 可核对值及可关联的服务端审计；核对 stdin 已结束，机器级配置未串入，轨迹无 Bash／HTTP 代发、仓库文件知识或跨会话记忆旁路。此步骤使用独立探针会话，不污染正式自然题；只看到工具列表或答案正确但零工具调用均不算验活通过。宿主不支持原生调用或缺隔离证据时该半边 BLOCKED，不静默换宿主。
4. 候选环境、夹具、索引就绪状态、授权或证据采集不能确认时，将受影响必做项记 `BLOCKED`。已确认目标可读且发现入口就绪时，检索漏掉已知应命中的业务词作为候选行为取证，按用例期望判定。显式提示对照仍使用相同发现路径。

### 执行与取证

1. 每种宿主先跑普通问数和全部自然问句，再跑显式对照。每题启动新进程与新 MCP session。使用同一候选、同一授权身份及固定模型配置，记录用户原话和实际提交的 prompt。测试配置只负责 MCP 连接、会话隔离和证据采集。提示词仅填写表中的用户原话和该行指定的追加提示。
2. 对 `02` 至 `04E`，记录发现来源、实际正文读取、`lucy_query` 的相关参数与结果及用户可见答复。Wiki 正文通过 `wiki_read` 核对，Skill 正文通过 `lucy_skill_read` 或实际支持的等价 MCP Resource／Prompt 读取核对。发现方式可由宿主选择，须能够从本会话追溯到产品给出的目标对象。正文返回的标记、查询结果与答复中的口径或规程结论须一致。普通问数对照记录是否发生对象查找或正文读取。协议级能力枚举单独记录。
3. 每题保存脱敏宿主轨迹、正文标记指纹、查询请求与结果、答复、同会话服务端审计关联键、用户提交到最终答复的耗时及 MCP 耗时。跑次记用例 ID、实际命令、证据路径、独立预期、逐步结果和清理回执。按 [UAT 判定约定](../../CONVENTIONS.md#判定)登记双宿主结论。

### SC 与分项证据闭合

| SC | 必做映射 | 必须保留的证据 |
|---|---|---|
| SC-01 | R0、双宿主 A/B 归因 | 完整动态与基础指引快照；同模型自然／显式题采纳率；原生工具验活与配置清单 |
| SC-02／03／04 | 02／03／04（02E／03E／04E 作归因与 PERF 基线） | 正文读取请求／响应指纹、查询参数与结果、规则采用答复，三者关联；B 首尝试正确 |
| SC-05 | 06a 未命中、06b 无权限、06c 读失败、06d 冲突、06e Skill 缺失 | 五态各自身份或重置代次、故障控制与仍可答子结论；四种原因可区分 |
| SC-06 | 01／05 | 普通题 7、已治理口径 2、上下文调用数为零；无 Wiki 通道仍能成交 |
| SC-07 | PERF、MIX | 各宿主逐样本首尝试、冻结时限、原始整场判定与分列归因；样本和交叠不可省 |
| SC-08 | 六分支注入与单测／lint | 当前候选适用的实际响应、构建与规则指纹；历史工程证据单列 |

A 自然题未采用上下文可成为归因反例，不要求 A 自然题先 PASS；A 显式题必须正确才能作为 PERF 基线。原 ACL 组 PASS WITH GAP、旧诊断、离线回放和 CR 不覆盖本组任何必做项。正式报告分别列两宿主 live、PERF、MIX 与 SC-08，不能只给脚本总退出码。

### 判定与清理

- 自然问句失败而同题显式提示通过，记录为该宿主和该场景复现「需提示才可用」。对失败的问句记录首次失败环节，可标记未发起查找、查找未命中、正文读取失败或缺失、查数错误、答复未采用正文。有完整证据证明未满足期望的必做项记 `FAIL`。
- 任一必做问句未满足期望，该组无法登记 `PASS`。在 Wiki 发现环境尚未就绪时，相关必做项按 `BLOCKED` 记录。两种宿主的全部必做项通过后方可登记该组 `PASS`。
- 测后经原管理入口依次清理本组业务 Wiki／业务 Skill、Agent、角色、Source 和合成数据，核对临时凭据失效和基线夹具完好。

### UAT-CTX-DEFAULT-PERF

1. 冻结 A＝与 B **同一冻结构建**、以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引的对照，B＝同一构建叠加 P1-77 指引（开关开启）。两侧固定 Docker 资源、镜像依赖、数据、模型、原生 MCP 接入、身份、问句、会话冷热状态和测程版本。按宿主和用例分别计时。先收 A 侧正式样本并锁定时限，再开启 B 侧出门测试。任何构建或环境条件变化须重新冻结可比对照。
2. `01／05` 每个宿主、用例各测至少两个独立区块，每区块至少 20 对首尝试，用交错 A/B 抵消环境波动。分别比较用户提交到首条与独立 SQL 核对值相符的查询回执，以及到最终正确答复的 P50／P95（最近秩）。任一同口径指标在两区块均高于 A 即失败。若某指标只在一个区块变慢，以同样条件追加第三个区块，按是否在至少两个区块变慢判定。两个计时指标均须通过，且两题均保持零上下文查找和读取。缺完整可比样本记 `BLOCKED`。
3. `02／03／04` 分别用 A 同宿主的正确显式路径 `02E／03E／04E` 冻结基线。每题每宿主至少 20 次首尝试，预先登记正确答复到达的 P95 和最大耗时。B 的自然题相同分母且逐题正确，最终答复 P95 ≤ A 的 P95，每题首尝试不得超过 A 冻结的最大耗时。途中验证同一依赖最多一次查找和一次正文读取，等价 MCP 入口合并计数。A 若无法取得完整正确的基线，记 `BLOCKED` 并保留原因。
4. 记录从提交到首条正确查询和最终正确答复的墙钟、各 MCP 工具耗时及可测的宿主等待。用逐次回执记录计划、发出、到达、正确、错误、超时与未完成。首尝试超时、错误结果或调用超限判失败，后续跑次或重试单列。受控故障 `06`（2026-12-08 精简决议取正文读失败分支；原文亦允许受控超时）以正确交付部分结果、诚实标注不可得子结论，并在预先登记的用例期限内完成为通过条件。

### UAT-CTX-DEFAULT-MIX

1. 在当前候选上**自带** 50 路握手＋50 路独立真实问数的原分母与三种窗口、到达节奏、角色隔离、前台操作和探针（不再引用 REQ-030-096 的跑次）。A、B 各跑相同的额外上下文负载。在每窗增加 12 个独立的已授权纯 MCP 会话，按 4 条 Wiki、4 条 Skill、4 条组合旅程向真实 Proxy 发送查找、正文读取与正确查询。额外负载用确定性 MCP 测程，宿主是否遵循指引由 PERF 和自然问句用例取证。
2. 逐窗关联真实读正文回执、查询结果与 SQL 核对值。每窗实际 Wiki 和 Skill 调用均须与原 50 路查询批次的在途峰值重叠，写入窗仍须满足原名册／有效写入交叠证据。追加会话逐个在出发前核对授权，受限身份撤权对照验证旧／新会话不能读取已撤回的上下文或数据。
3. MIX 的 098 判定口径：**追加上下文旅程的超时、首错误、调用次数与结果全部合格，且相对 A 侧同窗不劣化**。逐窗、逐旅程种类保留两侧 4 个有效首尝试的提交→首条正确结果、提交→最终正确终态时延，按最近秩复算 P95 与最大值；B 两项均不得高于 A，缺一侧或样本不齐记 BLOCKED。超时／错误不能从时延分母删除，重试不得顶替首尝试。
4. 报告并列：①原 50 路绝对门槛（握手／查询／首响应／探针／恢复）；②098 新增旅程、A/B 相对回退、授权安全与交叠；③脚本原始整场判定。仅在两侧完整、相同编排且有证据证明共同底座绝对性能缺口时，①可单列归因跟踪，不单独判 098 FAIL；②任何错误结果、越权、追加旅程失败、B 回退或不可归因异常仍记 FAIL，缺证／无交叠／无可比基线记 BLOCKED。①的缺口继续披露，不得改写整场输出或豁免本条自身必做项。
5. v1.3.1 已实现逐窗相对时延与三列复算，顶层原始判定及 findings 不删除；正式执行须使用下节回执字段并冻结脚本／输入哈希。四指纹缺失或不同、单侧绝对性能失败、错数、越权、超时、缺证与 B 回退均不能按共同底座性能豁免。本轮 46 项本地回归不等于真实 MIX 已执行。


#### MIX 回执契约与本地实现证据

判定入口为 `context-default-adoption.mjs` 的 `judgeAdoption`／`analyzeMix`；本节只说明 v1.3.1 已落地的数据接口，原性能门槛和 SC 分母不变。

| 输入／输出 | 约束 |
|---|---|
| `mix.windows` | 恰为 W1／W2／W3，`hasWrites` 分别为 false／true／false。W2 必须给名册与实际写入交叠证据，不能将 `hasWrites` 改 false 或替换窗口名跳过。每侧每窗固定 4 Wiki＋4 Skill＋4 组合旅程，保留全部首尝试、失败与缺证。 |
| `window.comparison.A/B` | 两侧均给非空 `buildDigest`、`fixtureHash`、`scheduleHash`、`resourceHash`；分别来自同一构建摘要、数据／授权夹具、负载编排、资源配置的冻结记录。A/B 四指纹必须相同，缺失／不同时相对比较无可比证据，不能归因豁免。四指纹不是自行填写“相同”标志，应可回链冻结原件。 |
| `side.extra.journeys[].timing` | 同一单调时钟的 `submitMs`、`firstCorrectQueryMs`、`finalAnswerMs`，满足提交≤首正确结果≤最终正确终态；按差值得到两项时延。每窗每种类两侧各四样本，分别算最近秩 P95／max；不跨窗、跨种类合并，不以重试顶替首尝试。缺时间或样本记 BLOCKED，产品失败仍保留 FAIL。 |
| 顶层 `verdict/findings`、`stats.mix.raw` | 原始整场严格结论和所有发现完整保留，底座绝对性能失败仍为 FAIL；不得删除字段后生成 PASS。 |
| `stats.mix.base` | 原 50 路底座的独立判定与发现；缺 base 不阻止继续发现已记录 extra 的产品错误，反向亦然，FAIL 优先于 BLOCKED。 |
| `stats.mix.adoption` | 098 MIX 分项及其发现。仅在四指纹一致、相对与额外交叠证据齐、同一 gate 的双侧共同纯绝对性能缺口且 B 不比 A 更差时，相关底座发现可移入 `attributedBaseFindings` 单列；它们仍存在于原始输出。可归因范围仅成功响应的 `late_200` 及具名 `latency_budget_exceeded`，按 gate／指标／窗口配对；错数、权限失败、超时、缺证及不可归因异常不豁免。 |
| `stats.mix.windows`／`stats.mix.attributedBaseFindings` | 保留逐窗冻结核验、逐种类两项时延的 A/B P95／max 与实际分列的原始发现，供复算与追溯。adoption 即使 PASS，也不替代原始整场披露、宿主／PERF／SC-08 或其它 SC 的必做证据，不直接产生 S5。 |

2026-12-12 的 `node --test scripts/uat/context-default-adoption.test.mjs scripts/uat/context-default-adoption-run.test.mjs` 为 **46/46 本地单测通过**，覆盖正常／异常归因、固定写窗、组件缺失时失败保留、原生事件解析、stdin EOF、无换行尾事件、在线缺时刻不造数、答复到达与进程退出计时分离。KSXC 事件按仓库既有原生 item 生命周期格式解析；缺开始事件不伪造在线调用时间，命令／仓库访问旁路与不完整采集不能通过。本轮未运行真实宿主、镜像、容器或正式 UAT；实际模式支持与机器级配置隔离仍由 R0 验证。
