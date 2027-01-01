# UAT 约定

> **唯一测试台 SOT**＝本目录 [`docs/qa/uat/`](README.md)；判定真源 [`INDEX.md`](INDEX.md)。旧 [`docs/uat/`](../../uat/README.md) 仅为历史归档，不是现行 SOT。

日常修复的验收、收口汇报及客户侧证据的适用范围，见 [DEVELOPMENT.md「产品侧修复收口」](../../governance/DEVELOPMENT.md#产品侧修复收口)。

修复后验证是**优先级**：第一梯队 **Day-0**（约 5～10 分钟：按用例**核心逻辑**快验，且**高度还原案发现场**；压测水位可保留）；**长时间高频／大批量**默认第二梯队，不抢先开。细则只在 [DEVELOPMENT.md「修复后验证分层：Day-0 与长周期」](../../governance/DEVELOPMENT.md#修复后验证分层day-0-与长周期强制)；本文件不另写第二套。

## 第一性原则（强制）

1. **全真模拟构建／执行测试用例。** 交叉验证与对抗性测试默认在本机 Docker demo／compose 中，通过实际运行的产品入口和组件构造并跑通用例，产出可复查的 `runs/` 证据。
2. **禁止用 Code Review／读代码评论冒充 UAT。** 审阅源码、指出「看起来正确」、CR 意见**一律不算**测试台结果，不得写入 INDEX 为 PASS。  
3. **必做用例无法全真执行时记 `BLOCKED`。** 在跑次写明具体阻塞原因。需要改用降级验证时，须向委托人单独申请授权。可选用例前置不满足时，在跑次记 `SKIPPED` 及原因。
4. **对抗性 ≠ 找茬文案。** 对抗指：另造连接 id／宽表／重载时序／端点闸路径，尝试证伪既有 PASS；仍须全真执行。  
5. **WebUI：浏览器＋计时强制（严重）。** 套件／选择器若覆盖 WebUI 用户可见面（页面加载、列表／表单、名册、统计展示、按钮反馈等），除后端／API 断言外，**必须**在真实**前台**浏览器执行并记录即时计时（导航→关键内容可见，或合同 `primaryReady`／等价里程碑），与 API 耗时**分列**。仅 HTTP smoke、脚本压测、vitest 或 CR **不得**主张该 WebUI 面已通过。必做用例缺前台浏览器验证或有效计时时，记 `BLOCKED` 并写明缺口。开发规范同位见 [`docs/governance/DEVELOPMENT.md`](../../governance/DEVELOPMENT.md)「验证策略：浏览器测试约束」。
6. **数据比对必须使用确定性脚本。** 按[开发总纲](../../governance/DEVELOPMENT.md#data-comparison)在[用例](templates/cases.md)中约定基准与容差，在[跑次](templates/run-record.md)中记录脚本证据和数据判定。人工审核和模型解释不能代替脚本比对。总判定仍按[套件约定](#判定)执行。

<a id="case-origin"></a>
## 场景来源与原任务复验

新增用例在「前置」注明来源类别和可追溯的依据（REQ、合同条款或原跑次及用例）。同源用例在套件写一次，仅例外单列。按实际来源区分用户任务、事故回归、合同、对抗、探索和性能基准。自拟题在真实系统运行可证明该条件下的表现，不能据此推断实际用户需求或发生频率。

[产品缺口](../../governance/spec-and-ledger-governance.md#problem-validation)至少一条核心样例回到原问题。采用验收测试驱动开发（ATDD）的做法，设计前用一句「给定条件、执行动作、可观察结果」确定验收，已有用例直接引用。修复前后用相同任务、角色、入口和关键条件核对结果及必要成本。探索性验证不能代替正式 UAT。

在原跑次证据摘要中分清用户最终结果和各次调用的成败。换参数、身份或走替代路径须单列差异，不能冲销原失败。例如聚合查询给出了正确答案，仍须按原参数另验明细行语义。前置缺失和执行失败按[判定](#判定)分别记录。

## 新套件的验收范围

按[最小充分验收范围](../../governance/spec-and-ledger-governance.md#acceptance-scope)从本条 SC 选用例。用同一任务验证允许、适用的拒绝及恢复。局部故障注入、专项 MIP、跨 Spec 联验按需引用相应 SC 的追加依据和阻断范围。对方套件结果与本条交互结果分别登记，整版故障演练和完整发布 MIP 留给版本候选。

## 升级验收底线（强制）

> 2026-11-27 委托人明示，2026-12-15 第 4 项按委托人批准的分级规则更新。适用于一切升级／新功能合入的验收主张；与「第一性原则」「WebUI：浏览器＋计时强制」叠加生效，不替代、不降级。

1. **总底线：任何升级不得造成用户体验降级。** 新版本相对既有基线在用户可感知面（页面可用性、时延、错误率、功能可用性）只升不降；主张收口前须有对照证据，无对照即视为未验证，不得默认「无降级」。
2. **所有新发功能必须通过 UI 验证。** 仅 API、单测或 Code Review 通过**不构成**功能验收；凡有用户可见面（WebUI 页面或 MCP 工具行为）的功能，须有对应真实入口的跑次证据。
3. **WebUI 升级必须经浏览器验证。** 按下节「WebUI：浏览器＋计时强制」执行；纯 API／HTTP smoke 佐证不得替代浏览器跑次。
4. **MCP 按风险验收。** 按 [MIP 分级验收](../../governance/DEVELOPMENT.md#mip-分级验收)确定范围。普通改动在本套件内完成真实功能与局部计时对照。只有高风险和问询性能专项须关联对应 MIP 实测，发布候选统一取证。

违反上述任一条时，INDEX 判定不得以 `PASS`／`PASS WITH GAP` 表达「接近收口」；只能按 `FAIL`／`NOT RUN`／`BLOCKED` 如实登记并写明缺口。

**机检（强制）**：`npm run lint:uat-verdict`（脚本 `scripts/lint/uat-verdict-gate.mjs`）。日常和发布的 `spec-and-webui` 以及触发 Spec 检查的 Git hooks 均通过 `npm run lint:spec-suite` 入口执行。规则与 SOT：

- 每个套件的**验收面**（`webui`／`mcp`／`api`）登记在 [suite-faces.json](suite-faces.json)，目录须和 INDEX 套件路径一致。INDEX 主行的结果列以粗体总判定开头，用例结果跟在其后。
- `PASS`、`PASS WITH GAP`、`PASS WITH FINDINGS`、`FAIL`、`NOT PASS` 都须指向本套件 `runs/` 内的实存报告。辅助索引（包括 `runs/README.md`）可与报告同列。使用 `PASS WITH FINDINGS` 时写明局部结果及未验证范围。
- WebUI 的 `PASS` 或 `PASS WITH GAP` 须附有真实前台浏览器与分列计时记录，格式见下节。MCP 的这两种通过判定按以下三种方式登记，未涉及 MCP 的套件无需登记。
  - `mip local`（普通 MCP 默认）：在 `mip.reason` 写明局部范围。直接在本套件跑次报告列出至少一行 `| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |`，后两格填实测数值及单位 ms 或 s，可直接使用已有表格的前四列。逐场景保留对照来源、样本、调用次数、错误和结论，已有用例可直接复用，不要求单独跑性能套件。
  - `mip linked`（高风险或专项）：套件或跑次须链接带 `UAT-MIP` 标识的实际 MIP 文档，指明受影响的场景及通过条件，收口复核对应真实结果。链接只证明关联。
  - 共享文件中只有局部新增分支时，在功能报告同列命中、未命中、拒绝、合法恢复的证据。涉及权限热路径、预算或全局响应提交仍用 `linked`。对有争议的越线，按 [增量复核](../../governance/test-layers-and-release-gates.md#mip-增量复核)分列 A→B、B→A、失败与未知数、独立复核及问题跟踪。原始判定、增量结论和发布判定分开保存。
  - `mip exempt`（无问询执行影响或原有具名豁免）：在 `mip.reason` 写明理由与边界。
- `tier: strict`（0.35 起新套件默认）的证据违规阻断 CI。`tier: legacy` 的同类缺口输出告警，补齐后转为 `strict`。注册表和 INDEX 之间的登记完整性仍强校验。
- 门禁检查文档和链接。真实执行、预算与体验对照仍以各套件的原始回执及判定为准。

## 环境档位选型（lean／scale／target-3m／target-10k）

新合同按 [`scale-baseline.md` §0](scale-baseline.md#new-contracts) 独立选择运行资源和夹具。普通功能默认 `2C/4Gi` 和 `lean`，只在性能、容量或特定压力测试中按需提高资源。规模要求按用例生效，原有专项与在途合同仍按原判据。

| 档位 | 入口 | 何时选 |
|---|---|---|
| **lean**（默认） | `npm run demo:upgrade` | 套件未要求规模前置：功能烟测、多数问数、热重载、按钮／复制等 |
| **scale** | `npm run demo:upgrade:scale` 或 `uat:scale-baseline:ensure` | fixtures 写明须过全局规模基线；开跑前 `uat:scale-baseline` 须退出 0 |
| **target-3m** | `uat:scale-baseline:ensure:target-3m`／`check:target-3m` | 明确要求完整组合负载的专项用例 |
| **target-10k** | `uat:scale-baseline:ensure:target-10k`／`check:target-10k` | 套件明示 §1.4／`target-10k`（B 档／万表压测） |

- 跑次写明实际资源、数据档和复用情况。最低配置与高配结果分列。缺少约定环境时相应用例记 `BLOCKED`，不得以其他配置或缩量结果代替。
- **最低充分档**；禁止抬档（合同只要 scale／3m 不得默认 ensure 10k）。
- 万表／3m 先 `check`，按 [§0.3](scale-baseline.md#resource-check) 分别核对资源与数据。仅资源不符保留原卷，只有数据缺口才补数。
- 小批量专属夹具可自建测后清理；大规模压测底座默认复用本机 Docker／OrbStack named volume。
- lean → 更高档可共卷一次 ensure；`--fresh` 回到 lean。不得把 lean 结果回填为规模 PASS。

## 全局规模基线（强制；scale 档）

1. 仅在明确选用完整 `scale` 档时执行 [规模基线 §1](scale-baseline.md#1-基线总表下限不得降低) 的全部适用下限。普通功能涉及角色、Agent、表或审计时，按实际场景准备必要样本即可。
2. **开跑前置**。完整 `scale` 用例须先运行 `npm run uat:scale-baseline`，退出码须为 0。按 §1 记录 WARN 和未检查项，硬门缺失时阻断相应用例。只需特定规模维度的用例须独立核实该维度，不能据此主张完整档通过。
3. **计数口径**以 `scale-baseline.md` §1 为准（如 Skill 按 loader 同口径递归 frontmatter 计数，正式角色模板另算）；套件 `fixtures.md` 只引用、不复制数字，防止第二套口径。
4. **提高或新增维度**：先改 `scale-baseline.md` 并在当次跑次注明，保持单一出处。

## WebUI：浏览器＋计时强制

| 要求 | 说明 |
|---|---|
| 何时适用 | cases／suite 选择器、Spec SC 或跑次主张涉及 WebUI 可见行为时（含「页面卡顿／名册就绪／按钮已复制」类） |
| 浏览器 | 真实桌面视口、前台会话；1920×1080 除非套件另定 |
| 计时 | 至少一条用户可感知里程碑时延；与同窗口 API 耗时对照；合同有预算则对预算判定 |
| 不可替代 | API p95、server-timing、CR「无虚拟滚动」读代码、后台标签测量 |
| 与分层选择器 | `*-smoke` 若宣称覆盖 WebUI 面，同样适用；只想验 API 须在选择器名与判定句显式写「API-only」，且**不得**回写「页面／WebUI PASS」 |

在跑次报告正文登记以下证据表，使用实际测得的 `ms` 或 `s` 数值。报告注明对应场景、计时终点和原始观测。若同窗确认零请求，可在 API 列写「未发请求」并注明 Network 或等效观测。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 320 ms | 110 ms |

纯 MCP／纯 API／无页面选择器不适用本节；仍遵守全真与禁止 CR 冒充。

页面卡顿、首屏或列表性能的跨人复测，使用 [WebUI 性能复测指南](webui-performance-retest.md) 交接场景、计时和证据。各套件的 `cases.md`／`fixtures.md` 继续提供具体步骤和预算。

## 编号

| 前缀 | 含义 |
|---|---|
| `UAT-SUITE-*` | 套件 |
| `UAT-CAV-*` | 轻探针、重任务容量和进程排空；F61／F62／F63分开判定，R-CAV归组合发布取证 |
| `UAT-CONN-RELOAD-*` | 连接热重载用例 |
| `UAT-SCAN-*` | 库内扫表用例 |
| `UAT-ACCESS-MAP-*` | 访问关系图／空桑基用例 |
| `UAT-ETE-*` | 启用表范围进入性能（REQ-0158；暖进入／catalog 单飞／诚实态守恒） |
| `UAT-SANKEY-*` | 访问关系图桑基还原（P1-41；零访问／宽授权／未确认关联／多 Agent 的可控种子数据；含 `UAT-SANKEY-R0`） |
| `UAT-PERF-*` | Roles／Agent 页性能体感用例 |
| `UAT-UEP-*` | 使用概况进入性能（REQ-0159；同菜单数据访问／界面使用双 Tab；含 `UAT-SUITE-ADMIN-USAGE-ENTER-PERF`） |
| `UAT-WSE-*` | 业务 Wiki／业务 Skill 进入性能（REQ-0160；两页联合暖进入／消双扫／列表 TTL；含 `UAT-SUITE-WIKI-SKILL-ENTER-PERF`） |
| `UAT-RACS-*` | 角色权限与 Agent 并发及规模（P1-58／59；设计下限或经校准基线的单维与组合 2×／5×，含冲突、恢复与合法成交） |
| `UAT-PDS-*` | WebUI 页面 DOM/渲染规模横向评估（跨页面；方法学回链 P1-58/59；各页结果回链对应功能套件；含 `UAT-PDS-R0`） |
| `UAT-SNC-*` | 同 Connection 跨 Schema 短名冲突与保存 ack（P1-64；生成避名、最终集合校验、锁内竞态、旧冲突增量修复与纯 MCP 合法成交） |
| `UAT-WUA-*` | Wiki 覆盖上传 YAML 授权采用（P1-65；差异强制显式选择、digest、管理访问逃生、MCP 可读） |
| `UAT-LOOP-*` | 重读路径与存活探针（P1-21 事故看守） |
| `UAT-COPY-*` | 复制按钮假成功看守（P1-40 错题看守：明文 HTTP 下「已复制」但剪贴板未写入） |
| `UAT-SAG-*` | 表级歧义门闩（P0-3；「拦得住」） |
| `UAT-SAG-ESC-*` | 表级歧义纯 MCP 逃生（P0-3；宿主缺席死路／翻绿基线） |
| `UAT-CALIBER-*` | 口径绑定（P0-1） |
| `UAT-ZB-*` | 零绑定 begin 不影响正常问数（P1-60；R0／01–12 全部必做，关键 begin 与 query 分别断言） |
| `UAT-EXPOSURE-*` | 字段暴露（P0-A） |
| `UAT-AV-*` | 答复可核对块（P0-4） |
| `UAT-EMPTY-*` | 空结果下一步（P0-5） |
| `UAT-CATSEM-*` | Catalog 业务语义（P0-2） |
| `UAT-CTX-*` | MCP Wiki／Skill 真读真用＋ACL（P1-30；含 `UAT-CTX-R0-SEED`） |
| `UAT-OPS-CONCEPT-*` | 概念运维 Ops MCP（P1-11／P1-27；含 `UAT-R0-FIX`） |
| `UAT-ROW-*` | 行级隔离场景（P1-28／P1-29） |
| `UAT-RAS-*` | RLS 受控分析形态（REQ-0137；受控 `expr`／`OR/AND` 树／字符串 `filters`／Mode A·B 多表；含 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`） |
| `UAT-SCALE-*` | 大 Schema 接入规模（P1-34；规模下限不得降低） |
| `UAT-T10K-*`／`T10K-*` | Target-10k 规模档 ensure／check（REQ-0186；B 档发现／启用／宽角色；含 `UAT-SUITE-TARGET-10K-SCALE-BASELINE`） |
| `UAT-SWEEP-*` | 全页面／全 GET 路由事件循环看守（P1-31） |
| `UAT-EQ-*` | 审计与概览读路径等价守卫（P1-32／P1-33；冻结旧实现＋改前金样本） |
| `UAT-TRC-*` | 调用流水 trace 级可追溯与存档（P1-36；span 完整性、同事务、封存导出） |
| `UAT-MCPX-*` | MCP 握手、失败信息、会话恢复与快速失败（P1-37；含主路径回归对照） |
| `UAT-COLD-*` | 慢盘冷页缓存冷启动（P1-39；旧 schema 客户规模审计库；含 `UAT-COLD-R0` 与 0.25.0 对照 `UAT-COLD-01`） |
| `UAT-IRR-*` | 推断问询重建中断后自动恢复（P1-45；前方报告 P0-02） |
| `UAT-RML-*` | readyz 与 MCP 监听就绪一致性（P1-46；前方报告 P0-03） |
| `UAT-OPS-STEP-*` | 运维步骤账（P1-68；Lucy 运维与 IT 运维；进入步骤即落行） |
| `UAT-BESC-*` | 问询预算耗尽与主路径逃生（P1-74；触顶拦得住＋逃得生；第一性原理看守） |
| `UAT-RPB-*` | 满量重建负载下探针预算（P1-47；前方报告 P0-01） |
| `UAT-COMPAT-*` | MCP 升级兼容底线与全真用户旅程（P1-53；含真实 Agent、实例基线与耗时双门禁） |
| `UAT-MIP-*` | MCP 问询端到端性能基准与持续门禁（P1-78；真实 Agent＋MCP 双测程、按场景基线、全分母、持续压力 `SOAK` 与长追问 `LONG_FOLLOW`） |
| `UAT-MCPHA-*` | MCP 数据面执行舱壁与跨 Agent 故障隔离（P1-82；跨 Token／Session、同连接与全局容量、真实释放、内存背压、WebUI 局部 503 与混压恢复） |
| `UAT-PES-*` | 公共首页与静态公开接口隔离（P1-84；混压下 `GET /`／branding／auth 公开入口预算与主路径逃生） |
| `UAT-KSG-*` | Chart 停止宽限与 P1-63 预算对齐（P1-85；渲染负控、`Recreate`、真实 SIGTERM、审计守恒与纯 MCP 恢复） |
| `UAT-MCCC-*` | 敏感元数据工具可见性对齐与拒绝修复引导（P1-88；`tools/list` 隐藏、`sensitive_metadata_forbidden` 修复提示与 `nextTools` 身份过滤、逃生链成交、安全回归） |
| `UAT-QDE-*` | 查数拉数不得强制业务 measures（P1-89 增量形状；成形拉数无 measures 成交、`detailMode` 披露、回退开关；含 `UAT-QDE-R0`） |
| `UAT-QDS-*` | 拉数／多形态 MCP 压力基准线（P1-89；QDE-STRESS-B；scale＋Hive；`baseline.json` 可演进；含 `UAT-QDS-R0`） |
| `UAT-ALZ-*` | 资产列表 Zoom（REQ-0120；有界曝光／单 Schema 组／搜索优先／挂载合同；含 `UAT-ALZ-R0`） |
| `UAT-SM-*` | 语义地图只读 Canvas（REQ-0121；岛／连通团／并集边／筛选钻取；含 `UAT-SM-R0`） |
| `UAT-SPX-*` | 语义正式发布后问数面装载（REQ-0148；`target-3m`；三角色三 Token；含 `UAT-SPX-R0`） |
| `UAT-UGCG-*`／`UGCG-*` | UAT 防 503 洗绿与进程连续性硬门禁治理（`REQ-0317`／错题 2026-12-25；`processRunId` 恒定、`unclean_exit_detected == 0`、哨兵 fail-closed、消除 `!== 502`／静默吞 503／`< 500` 弱断言与静态防回潮；含 `UGCG-R0`, `UGCG-01`–`08`） |
| `UAT-R0` | 环境门禁（各套件共用可引用） |

自动化脚本 ID（`E2E-*`／`VERIFY-*`／`UT-*`）可写在用例「自动化指针」栏，但 UAT 编号保持稳定，便于跨 Agent 引用。

## 判定

| 结果 | 含义 |
|---|---|
| `PASS` | 步骤与期望全部满足；未依赖 `docker restart` 伪装修复 |
| `PASS WITH GAP` | 必做项全部通过；可选项未覆盖，按 [DEVELOPMENT.md「产品侧修复收口」](../../governance/DEVELOPMENT.md#产品侧修复收口) 登记具体缺口 |
| `FAIL` | 任一步期望失败，或靠整容器重启才「生效」 |
| `SKIPPED` | 前置不满足（无凭据／无外部目录）且用例标为可选 |
| `BLOCKED` | 必做用例当前无法全真执行；记录具体原因，待补齐前置条件或取得降级验证授权 |
| `NOT RUN` | 套件／用例已挂测试台，尚未执行跑次；INDEX 可写此态，**不算**通过 |

## fixtures 可写／禁写

**可写：** WebUI URL、容器名、compose 文件、连接 id、库名、表数量、命令、凭据**文件路径**、自动化 npm／bash 入口。  

**禁写：** 密码、token、secret 文件内容、客户生产主机口令。

## 跑次文件名

`runs/YYYY-MM-DD-<agent>-<short>.md`  
例：`runs/2026-11-13-cursor-docker-midstate.md`

## 与 Plan／Spec 关系

- Spec／Plan 定义合同与实现任务。  
- 本 UAT 树定义**反复复现剧本与证据槽**。  
- 功能合同状态以 Spec 头部为准，跑次按 Spec 的验收 ID 记录覆盖情况。产品侧收口与客户侧证据的适用范围以 [DEVELOPMENT.md「产品侧修复收口」](../../governance/DEVELOPMENT.md#产品侧修复收口) 为准。
