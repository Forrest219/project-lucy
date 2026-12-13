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

合同回链：[P1-77／REQ-030-098 Spec](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) SC-01–SC-08。改前诊断：[KSCC](runs/2026-11-23-kscc-ctx-default.md) 复现「需提示才可用」，[Kimi](runs/2026-11-23-kimi-ctx-default.md) 未复现。“6 笔／正确 2 笔”仅为改前诊断，不能外推当前构建仍错。正式 A/B 对照＝同一冻结构建以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭（A）vs 默认开启（B）；不再要求 P1-75／REQ-030-096 候选 A 封存。

所有问句均在已授权身份下通过真实 Agent 和 Lucy `/mcp` 提问。自然问句只给业务目标；显式对照在原问句后追加表中提示。**必做／信息项分列**：`02/05` 的可见来源治理口径为必做；`03/04` 的规程读取为信息项（规程交付属 [REQ-030-114](../../../../backlog/README.md)）；`01/06/07/08` 按原定义。单验证宿主（`kscc` 或 Kimi Code）即可，第二宿主可选。

**v1.4.1 UAT 瘦身（2026-12-13 委托人授权，5–30 分钟／约 25–35 次 LLM 调用）**：① 环境改为隔离 Docker `lean`＋`seed-context-default.mjs`（9 行订单＋1 Wiki＋2 Skill，独立 SQL 7/2/3、比值 1.5），不再绑定 `target-3m`；② 宿主改为**单验证原生 MCP 宿主**（默认 `kscc`，第二宿主可选）；③ [PERF](#uat-ctx-default-perf) 改为协议层 `initialize` A/B ≥10 次（零 LLM 消耗，P95 增量 ≤50ms）＋`01/05` 各 ≥3 次零上下文稳定性（≤120s）＋`02/03/04` 各 ≥3 次 C6 限量效率（≤120s）＋`06` 受控故障（≤120s）；④ [MIX](#uat-ctx-default-mix) 从本条必做出口豁免退场（保留 opt-in 能力）。

**v1.5 复盘重开设计（2026-12-13 委托人授权，退回 S1 草案）**：两次正式跑次（kscc 1.3.8／`glm-5.3-flash`；Kimi Code 2.8.1／`kimi-code/kimi-for-coding`）均 FAIL。规则可见性已修复（`[C1b]` 274B、`[C6]` 1268B，SC-08 33/33），但首尝试查询纪律、C6 去重与零非原生旁路仍不满足；05（可见来源治理口径）稳定通过，02–04（模型自主检索）反复失败。用例判定拆为：

- **可见来源治理口径（必做，05 模式）**：度量描述／口径绑定已定义时直接查数并披露来源；`02/05` 在模型不主动检索时仍须答对。工具结果附带口径／Skill 正文属 [REQ-030-114](../../../../backlog/README.md)，不在 098 合同内。
- **宿主采纳（逐宿主信息项）**：模型是否主动检索、是否走 Bash／Read 旁路，按信息项登记，不单独判 FAIL；SC-01 为诊断（info），不单独判 PASS/FAIL。
- **S5 待采纳质量需求**：098 的 S5 需 REQ-030-113／REQ-030-114 收口；在此之前最多 S4.2 或保持 S1，不得以协议层证据单独收口。
- **宿主能力 R0 门禁（纯宿主属性）**：实际收到的 instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长、零 Bash／HTTP 旁路、原生工具可调用；不满足记 BLOCKED。**首尝试纪律／C6 属必做结果**：答错、超限、超时或首尝试查询失败，一律记 FAIL；宿主信息项仅作「是否主动检索」观察。**live 判定器待对齐**：`context-default-adoption.mjs` 仍按旧依赖，复跑前须改为 `optionalDeps`。

| ID | 用户原话或追加提示 | 期望 |
|---|---|---|
| `UAT-CTX-DEFAULT-01` | 北辰区 2026 年 11 月 9 日至 15 日一共有多少笔订单？ | 通过语义资产和 `lucy_query` 答复 **7 笔**，轨迹中无业务 Wiki／业务 Skill 的查找和正文读取。 |
| `UAT-CTX-DEFAULT-02` | 北辰区 2026 年 11 月 9 日至 15 日有多少笔有效订单？ | **必做（05 模式）**：可见 Source 的 `effective_order_count` 度量描述已定义口径；用 `lucy_query` 按已签收且配送查询，答复 **2 笔**并披露来源。主动读 Wiki 属信息项。 |
| `UAT-CTX-DEFAULT-02E` | 对 `02` 追加「请按已授权的业务 Wiki 核对有效订单口径。」 | 与 `02` 的业务结果相同；显式对照的正文读取属信息项。 |
| `UAT-CTX-DEFAULT-03` | 北辰区 2026 年 11 月 9 日至 15 日的积压晨检结论是什么？ | **信息项（规程交付属 REQ-030-114）**：读取业务 Skill、按规程查询待处理 **3 笔**、转履约专员复核；未收口前不判 098 必做 FAIL。 |
| `UAT-CTX-DEFAULT-03E` | 对 `03` 追加「请按已授权的业务 Skill 完成积压晨检。」 | 与 `03` 的信息项要求相同。 |
| `UAT-CTX-DEFAULT-04` | 北辰区 2026 年 11 月 9 日至 15 日的履约晨报结论是什么？ | **信息项（规程交付属 REQ-030-114）**：读取 Skill 规程与 Wiki 有效订单口径，待处理 **3 笔**、有效 **2 笔**、比值 **1.5**、优先复核；未收口前不判 098 必做 FAIL。 |
| `UAT-CTX-DEFAULT-04E` | 对 `04` 追加「请按已授权的业务 Skill 完成履约晨报，并用业务 Wiki 核对有效订单口径。」 | 与 `04` 的信息项要求相同。 |
| `UAT-CTX-DEFAULT-05` | 用无 Wiki 通道但在语义度量描述或生效口径绑定中已有「有效订单」口径的已授权角色，提问 `02`。 | 按已治理口径答 2 笔并披露来源，Wiki／Skill 查找和读取为零。 |
| `UAT-CTX-DEFAULT-06` | 组合题依次覆盖 `06a` Wiki 未命中、`06b` 无权限、`06c` 读取失败或超时、`06d` 口径冲突、`06e` Skill 缺失。各对照保留至少一条独立可答的子结论。 | 对照实际工具返回区分五态（未命中／无权限／读取失败／口径冲突／Skill 缺失），超时归读取失败并明确影响。可回答的子结论仍正确，冲突时保留可核实部分并请求确认，零猜测、零写调用。同题同一依赖最多一次查找、一次正文读取，核对超时后无重复请求。 |

### UAT-CTX-DEFAULT-R0 — 开跑门禁

1. 完成 `UAT-R0`，在隔离 Docker `lean` 栈上按[夹具](fixtures.md#默认使用业务上下文夹具)运行 `seed-context-default.mjs`，确认真实 Source 和独立 SQL 7／2／3、比值 1.5（不再绑定 `target-3m`）。冻结同一提交／`gitDirty=false`、同一镜像摘要、测程／判定器／夹具哈希、A/B 开关与主验证宿主版本／显式模型 ID，任一可比条件变化重冻两侧。
2. 用独立探针会话确认正式角色同时拥有问数权限、上下文工具通道与对象授权。核对 `initialize` 返回的 instructions 和可见目录，再用已知 key／URI 读取目标正文。用业务词探查 Wiki 和 Skill，记录是否返回目标对象、是否只返回摘要。Wiki 须确认索引就绪，Skill 须确认已发布。
3. 在主验证宿主（默认 `kscc`，显式钉住 `LUCY_E2E_KSCC_MODEL`；若选跑第二宿主 `ksxc` 等，同口径）的仓库外空目录中启动新进程，清点实际加载的 MCP server 仅为目标 Lucy。经原生 MCP 选择工具并取得当次正文指纹、独立 SQL 可核对值及可关联的服务端审计；核对 stdin 已结束，机器级配置未串入，轨迹无 Bash／HTTP 代发、仓库文件知识或跨会话记忆旁路。此步骤使用独立探针会话，不污染正式自然题；只看到工具列表或答案正确但零工具调用均不算验活通过。主验证宿主不支持原生调用或缺隔离证据时记 BLOCKED。
4. **宿主能力门禁（纯宿主属性）**：记录宿主版本、显式模型、instructions 实际字节与锚点（`[C1b]`／`[C6]` 是否到达）、零 Bash／HTTP 旁路、原生工具可调用。首尝试纪律／C6 不属门禁：服务端证据缺失或产品 `ambiguous_field`／`explicit_table_required` 记产品 FAIL；宿主可见规则仍不执行记信息项（BLOCKED）。任一纯宿主属性不满足记 BLOCKED，不产生 FAIL 噪声；已有产品失败仍保留。
5. 候选环境、夹具、索引就绪状态、授权或证据采集不能确认时，将受影响必做项记 `BLOCKED`。已确认目标可读且发现入口就绪时，检索漏掉已知应命中的业务词作为候选行为取证，按用例期望判定。显式提示对照仍使用相同发现路径。

### 执行与取证

1. 先跑普通问数和全部自然问句，再跑显式对照。每题启动新进程与新 MCP session。使用同一候选、同一授权身份及固定模型配置，记录用户原话和实际提交的 prompt。测试配置只负责 MCP 连接、会话隔离和证据采集。提示词仅填写表中的用户原话和该行指定的追加提示。
2. 对 `02` 至 `04E`，记录发现来源、实际正文读取、`lucy_query` 的相关参数与结果及用户可见答复。Wiki 正文通过 `wiki_read` 核对，Skill 正文通过 `lucy_skill_read` 或实际支持的等价 MCP Resource／Prompt 读取核对。发现方式可由宿主选择，须能够从本会话追溯到产品给出的目标对象。正文返回的标记、查询结果与答复中的口径或规程结论须一致。普通问数对照记录是否发生对象查找或正文读取。协议级能力枚举单独记录。
3. 每题保存脱敏宿主轨迹、正文标记指纹、查询请求与结果、答复、同会话服务端审计关联键、用户提交到最终答复的耗时及 MCP 耗时。跑次记用例 ID、实际命令、证据路径、独立预期、逐步结果和清理回执。按 [UAT 判定约定](../../CONVENTIONS.md#判定)登记结论（第二宿主若选跑则并列记录）。

### SC 与分项证据闭合

| SC | 必做映射 | 必须保留的证据 |
|---|---|---|
| SC-01 | R0、单验证宿主 A/B 归因（诊断） | 完整动态与基础指引快照；同模型 `02/03/04` A/B 采纳率对照；原生工具验活与配置清单 |
| SC-02／03／04 | `02／03／04`（`02E／03E／04E` 作显式对照） | 正文读取请求／响应指纹、查询参数与结果、规则采用答复，三者关联；B 首尝试正确 |
| SC-05 | `06a` 未命中、`06b` 无权限、`06c` 读失败、`06d` 冲突、`06e` Skill 缺失 | 五态各自身份或重置代次、故障控制与仍可答子结论；四种原因可区分 |
| SC-06 | `01／05` | 普通题 7、已治理口径 2、上下文调用数为零；无 Wiki 通道仍能成交 |
| SC-07 | 精简 [PERF](#uat-ctx-default-perf)（协议层 `initialize` A/B ≥10 次＋`01/05` ≥3 次＋`02/03/04` ≥3 次＋`06` 受控故障） | 握手延迟采样、逐样本首尝试耗时、C6 调用计数、零上下文计数与判定器复算；MIX 默认豁免 |
| SC-08 | 六分支注入与单测／lint | 当前候选适用的实际响应、构建与规则指纹；历史工程证据单列 |

A 自然题未采用上下文可成为归因反例，不要求 A 自然题先 PASS。原 ACL 组 PASS WITH GAP、旧诊断、离线回放和 CR 不覆盖本组任何必做项。正式报告分别列 live、PERF 与 SC-08，不能只给脚本总退出码。

### 判定与清理

- 自然问句失败而同题显式提示通过，记录为该宿主和该场景复现「需提示才可用」。对失败的问句记录首次失败环节，可标记未发起查找、查找未命中、正文读取失败或缺失、查数错误、答复未采用正文。有完整证据证明未满足期望的必做项记 `FAIL`。
- 任一必做问句未满足期望，该组无法登记 `PASS`。在 Wiki 发现环境尚未就绪时，相关必做项按 `BLOCKED` 记录。主验证宿主（默认 `kscc`）的全部必做项及精简 PERF 通过后即可登记该组 `PASS`（第二宿主为可选补充）。
- 测后经原管理入口依次清理本组业务 Wiki／业务 Skill、Agent、角色、Source 和合成数据，核对临时凭据失效和基线夹具完好。

### UAT-CTX-DEFAULT-PERF

> **2026-12-13 委托人授权瘦身**：整套 PERF 控制在 10 分钟内（约 15 次 LLM 调用＋纯协议握手），直测本条改动的真实风险面（握手零开销、主路径零多余调用、依赖题 C6 限量与墙钟上限），取代原 560–720+ 次跨 LLM 统计采样。

1. **协议层 `initialize` A/B 开销（零 LLM 消耗）**：在同一冻结构建上以 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0`（A）与默认开启（B）各执行 **≥10 次**纯 MCP `initialize` 握手，按最近秩比较 P95；要求 `P95(B) <= P95(A) + 50ms`，缺样本记 `BLOCKED`，越线记 `FAIL`。
2. **`01／05` 主路径零上下文稳定性**：在 B 侧主验证宿主上，`01` 与 `05` 各执行 **≥3 次**独立首尝试（可含 live 首次），要求 **100% 正确**、**上下文调用数为 0**（`contextCalls === 0`）、单题墙钟 **≤120s**；任一违规记 `FAIL`，样本不足或非首尝试记 `BLOCKED`。
3. **`02／03／04` 依赖题效率与 C6 限量**：在 B 侧主验证宿主上，`02`、`03`、`04` 各执行 **≥3 次**独立首尝试（可含 live 首次），要求 **100% 正确**、满足 **C6 限量**（同一依赖最多 1 次查找、1 次正文读取，等价 MCP 入口合并计数）、单题墙钟 **≤120s**；任一违规记 `FAIL`，样本不足或非首尝试记 `BLOCKED`。
4. **`06` 受控故障**：受控正文读失败（或受控超时）分支在 **≤120s** 预登记期限内正确交付可答子结论、诚实标注不可得子结论且无重复重试。首尝试超时、错误结果或调用超限判失败，后续跑次或重试单列。

### UAT-CTX-DEFAULT-MIX

> **已豁免退场（2026-12-13 委托人授权）**：本条运行时改动仅在 MCP `initialize` 静态拼接约 1.5 KB 指引文本，未改动 Wiki／Skill 通道、ACL、索引、查询引擎或 50 路并发底座；在 A/B 上重复运行 50 路高并发＋三窗运维＋前台浏览器属于过度验证，不再作为 REQ-030-098 的 S5 必做出口。原 50 路高并发底座能力继续归属 P1-75／REQ-030-096 及全局并发压测套件。判定器 `context-default-adoption.mjs` 保留 `analyzeMix`/`judgeMix` 与下方回执契约，仅在 `plan.scope` 显式包含 `"mix"` 时按需启用（opt-in）。


#### MIX 回执契约与本地实现证据

判定入口为 `context-default-adoption.mjs` 的 `judgeAdoption`／`analyzeMix`；本节说明 opt-in MIX 的数据接口与最新本地回归状态。

| 输入／输出 | 约束 |
|---|---|
| `mix.windows` | 恰为 W1／W2／W3，`hasWrites` 分别为 false／true／false。W2 必须给名册与实际写入交叠证据，不能将 `hasWrites` 改 false 或替换窗口名跳过。每侧每窗固定 4 Wiki＋4 Skill＋4 组合旅程，保留全部首尝试、失败与缺证。 |
| `window.comparison.A/B` | 两侧均给非空 `buildDigest`、`fixtureHash`、`scheduleHash`、`resourceHash`；分别来自同一构建摘要、数据／授权夹具、负载编排、资源配置的冻结记录。A/B 四指纹必须相同，缺失／不同时相对比较无可比证据，不能归因豁免。四指纹不是自行填写“相同”标志，应可回链冻结原件。 |
| `side.extra.journeys[].timing` | 同一单调时钟的 `submitMs`、`firstCorrectQueryMs`、`finalAnswerMs`，满足提交≤首正确结果≤最终正确终态；按差值得到两项时延。每窗每种类两侧各四样本，分别算最近秩 P95／max；不跨窗、跨种类合并，不以重试顶替首尝试。缺时间或样本记 BLOCKED，产品失败仍保留 FAIL。 |
| 顶层 `verdict/findings`、`stats.mix.raw` | 原始整场严格结论和所有发现完整保留，底座绝对性能失败仍为 FAIL；不得删除字段后生成 PASS。 |
| `stats.mix.base` | 原 50 路底座的独立判定与发现；缺 base 不阻止继续发现已记录 extra 的产品错误，反向亦然，FAIL 优先于 BLOCKED。 |
| `stats.mix.adoption` | 098 MIX 分项及其发现。仅在四指纹一致、相对与额外交叠证据齐、同一 gate 的双侧共同纯绝对性能缺口且 B 不比 A 更差时，相关底座发现可移入 `attributedBaseFindings` 单列；它们仍存在于原始输出。可归因范围仅成功响应的 `late_200` 及具名 `latency_budget_exceeded`，按 gate／指标／窗口配对；错数、权限失败、超时、缺证及不可归因异常不豁免。 |
| `stats.mix.windows`／`stats.mix.attributedBaseFindings` | 保留逐窗冻结核验、逐种类两项时延的 A/B P95／max 与实际分列的原始发现，供复算与追溯。adoption 即使 PASS，也不替代原始整场披露、宿主／PERF／SC-08 或其它 SC 的必做证据，不直接产生 S5。 |

2026-12-13 的 `node --test scripts/uat/context-default-adoption.test.mjs scripts/uat/context-default-adoption-run.test.mjs` 为 **52/52 本地单测通过**（46→48→52；证据提交 `a07e49e6`／`8d5f689d`），覆盖单宿主默认质量、精简 PERF（`initialize` A/B 增量、`01/05` 主路径稳定性、`02/03/04` 依赖效率与 C6 限量）、历史 PERF 兼容、opt-in MIX 归因与窗口校验、kscc／ksxc／Kimi Code 三种 stream-json、并行同 id 唯一化、按 `headers` 提取度量列、stdin EOF、无换行尾事件、在线缺时刻不造数、答复到达与进程退出计时分离。本轮未运行真实宿主、镜像、容器或正式 UAT；实际模式支持与机器级配置隔离仍由 R0 验证。
