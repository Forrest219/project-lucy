# Lucy 运行路径的重复计算与读取治理 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 运行路径的重复计算与读取治理 |
| 文档类型 | Spec（功能合同） |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Codex |
| 委托人 | xingchen |
| 基于材料 | 基线 `lucy-v0.40@8e04624b` 全库筛查及本机计数；[REQ-0171](lucy-20261202-control-data-plane-decoupling-spec.md)；[REQ-0172](lucy-20261202-wide-role-cartesian-elimination-spec.md)；[规模基线](../qa/uat/scale-baseline.md)；v1.1：`lucy-v0.41` HEAD `60d2b7ae`、[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.0、Codex CLI 复审 r14（2026-12-09）；v1.2：2026-12-14 委托人将 SC-05 的 Schema 规模由 200 调整为 22（测试环境实测规模） |
| 适用范围 | 0.40 隔离候选的 MCP、语义发布、启用表、外部目录、使用概况与 Ops 确认存在的重复工作 |
| 输出位置 | docs/specs/lucy-20261202-runtime-work-deduplication-spec.md |
| 稳定 ID | REQ-0173 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（scoped：W1a＝SC-09 读路径、SC-10、SC-12、SC-13＋FUP-07；[收口记录](../reviews/2026-12-10-req0173-s5-closure-record.md)；测试台 `PASS WITH FINDINGS`：[2026-12-10-w1a-s5](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-10-w1a-s5/report.md)）。缺口延后：RWD-FUP-03／04；Findings：FUP-08、MIP-06／07 NOT RUN。 |
| 收口范围 | W1a（SC-09 读／SC-10／SC-12／SC-13／FUP-07）；不含 FUP-03／04 与 RWD-01…08 |
| 授权边界 | 按[总实施计划](../plans/lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，由 KSXC CLI 分任务开发，Codex 审查与监督。v1.1 增量 W1a：委托人 2026-12-09 授权在 `lucy-v0.41` 当前工作树实施，逐单元独立代码审查；Docker 重建与验证在全部单元合入后统一进行。 |
| 配对计划 | [Plan](../plans/lucy-20261202-runtime-work-deduplication-plan.md) |

## 修订记录

- v1.2（2026-12-14，委托人裁定；不改阶段与状态行，不授权开发）。SC-05 外部目录刷新的规模口径由 200 Schema 调整为 22 Schema（测试环境 `SHOW DATABASES` 全量实测规模）；200 仅保留为历史探索性基线，不再作为验收门槛。Plan 与 UAT 套件同步；历史跑次记录不改写。
- 2026-12-09 晚（委托人授权「基于最新测试更新 Spec／套件」；不改阶段与状态行；**不授权改运行时代码**）。登记 RWD-FUP-07 实测根因与配置面子结论同窗门：监督器连续采样缺口与后台辅助进程瞬时叠加归 [REQ-0171](lucy-20261202-control-data-plane-decoupling-spec.md) §5／§6；前台 `429 WORKLOAD_CAPACITY_BUSY` 自愈归 [P1-58 v1.3](lucy-20261119-roles-agent-read-responsiveness-spec.md)；UAT 步骤见 [cases RWD-09 第 4 步](../qa/uat/suites/runtime-work-deduplication/cases.md#rwd-09-整份文档读路径去重sc-09-读路径分项)。576／640 MiB 阈值不变。
- 2026-12-09 T14 移出 W1a（委托人，不改阶段）。SC-11 目录冻结（Plan T14a、T14b）另起波次，记 REQ-0173 后续项 RWD-FUP-04；门禁改按机制判定（显式权威入口清单＋导入闭包测试），见 [Plan](../plans/lucy-20261202-runtime-work-deduplication-plan.md)「X-11 控制面冻结」。W1a 交付 SC-09 读路径分项、SC-10、SC-12、SC-13。
- 2026-12-09 X-11 目录读取方分类裁定（委托人，不改阶段）。冻结只约束权威消费方（同进程 MCP、鉴权与行策略编译、Agent／角色／行策略模板预览与写入、启用表与行策略反查展示）；语义层编辑器、项目概览、Overlay 编辑、连接导入范围与目录重载等编辑与诊断面显示盘上内容并按来源附核验状态，不签发确认与证明，其输出不进入鉴权与问数。理由：主路径可用性优先，运维方须能看到并修复坏文件。细则见 [Plan](../plans/lucy-20261202-runtime-work-deduplication-plan.md)「出口全集与边界门禁」。
- 2026-12-09 W1a 范围裁定（委托人，不改阶段）。SC-09 本增量只交付读路径分项，写路径全量处理 ≤ 2 与 `revoked_tokens` 读取有界移至 REQ-0173 后续项 RWD-FUP-03；SC-11 目录冻结只管 Lucy 同进程出口，KTX 镜像与执行层一致移至 RWD-FUP-02（与 HEAD 同等滞后，列残余风险）；T13 YAML 解析 worker 内存上限默认 2048 MiB，可由环境变量覆盖；带进程级 `--max-old-space-size` 启动时（Docker 控制面），该限制分别作用于主线程与 worker 各自的 V8 isolate、`resourceLimits` 不生效，沿用不另起解析进程。
- v1.1（2026-12-09，D5；不改阶段与状态行，不授权开发）。依据[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.0（Codex CLI 复审 r14 `READY WITH NITS`）：新增「目录与 source map 有效性」（受管证明、宿主可改树有界重验、只冻结受影响来源、读路径 200）、「整份文档读写去重」（逐字承接 REQ-0171 D171-07）、「冷启动分批与编译后 manifest」（逐字承接 D171-06，含 640–730 MiB 对照，新峰值门槛另列）、「治理读 SQL 有界」（扩展 SC-06 覆盖面）与「同代目录构建单飞」，对应新增 SC-09 至 SC-13；REQ-0213 SC-07、SC-08 的新正文即 SC-09、SC-10；目录故障注入 F1–F8 由 REQ-0172 v2 移入。SC-05 不变（外部目录改异步任务仅为统一架构合同 §12 X-07 提案）。
- 2026-12-09 事故修复记录（不改合同、阶段与状态）。`77b8f868` 让 `loadSourceMapSnapshot({ fresh: true })` 在 Manifest 树的 size／mtimeMs 指纹不变时复用常驻来源映射：复用对全部 5 个调用方生效，指纹又在构建之后才读取，违反本 Spec「MCP 目录权威来源」一条中 mtime 不能作权威凭据的规定。经委托人授权事故修复，`6d4df3de` 回退复用分支，保留逐条流式的 `sourceMapDigest`（输出与原整体摘要逐字节一致），并新增"同长度改写且 mtime 拨回后现取仍读到新内容"的回归测试（修复前失败、修复后通过）。本机 OrbStack demo 重建后 Day-0 实测：对调两张表的物理映射、文件长度和 mtime 不变时，Role 保存预览的 `compileInputsDigest` 随之变化，对调回来后精确复原；授权写必做子集与纯 MCP 主路径通过；MCP 兼容套件未运行。复盘见[错题](../lessons/2026-12-09-source-map-size-mtime-reuse.md)。
- v1.0（2026-12-03）。冻结通过独立终审的候选，明确发布证明及逐请求授权、外部目录截止与恢复、审计冷对照、Ops 写前置和候选能力矩阵。
- v0.2-draft（2026-12-03）。按 [v0.1 评审](../reviews/2026-12-03-req0173-v01-spec-review.md) 修订目录代次与授权交接、外部目录的成功门槛、局部并压与发布取证边界，并补齐用例。
- v0.1-draft（2026-12-02）。登记两批七条路径及探索性基线。

## 背景与范围

| 波次 | 路径 | 基线证据 |
|---|---|---|
| 首批 | MCP `lucy_query`／`lucy_read_source` 歧义护栏 | 20 个同代冷调用构建 20 份目录对象。文件级缓存让共享 Manifest 实际只读一次。3,000 来源时，全限定字段仍扫描 3,000 个来源，5 个未限定字段在无匹配时另检查 15,000 个候选 |
| 首批 | 语义依赖闭包、发布影响与校验 | 200 表共用一份 Manifest，建索引及解析闭包时该文件与内容根配置各读 201 次。50 表对照各读 51 次 |
| 首批 | MCP `lucy_catalog` 描述索引 | 200 个不带 Schema 的 Overlay 与 200 个来源，查找匹配 Schema 访问 40,000 个 Manifest 键，显式 Schema 对照为零 |
| 首批 | 启用表 WebUI | 3,000 张表全部启用，本机按现有页面投影和生产匹配函数计数为 27,003,000 次比较。页面耗时待测 |
| 第二批 | 外部 Doris／StarRocks 目录 | 200 Schema 的驱动替身记录 201 条串行语句（历史探索性基线；v1.2 起验收按 22 Schema）。生产通道每条重新解析连接配置并建立直连 |
| 第二批 | 使用概况完整 Agent 明细 | 冷 miss 中 1 次列用户＋每用户 2 次同步 P95 查询，500 活跃 Agent 静态计数为 1,001 条。既有排行轻量投影不调用该路径 |
| 第二批 | Ops 批量配置、来源导入和恢复 | 静态确认同一配置逐目标重解析，共享 Manifest 逐目标反复读取及计算摘要，分组冲突检测回扫全体目标 |

本机计数为探索证据。正式跑次统一记录调用计数、客户端和 API 耗时、RSS、事件循环延迟与正确成交。评测域详情与 Wiki／Skill 元数据已登记为后续观察，待有规模和使用频率证据时选排期。

## 既有合同与闭口

- 权限序列化、角色授权编译及预览归 REQ-0172。173 复用其 v0.4-draft 冻结并由 v1.0 保留的[权威代次（B-2）](lucy-20261202-wide-role-cartesian-elimination-spec.md#快路径权威代次b-2)。172 消费用于控制面确认及编译的复合快照，173 只消费项目、内容根和语义发布文件证据，并在 MCP 入口逐请求裁决授权。
- 语义发布侧在既有发布围栏内确认及失效该证据，控制面和问数入口共用证明读取。REQ-0171 继续负责策略激活及撤权围栏。跨域提交的证据接口沿用 REQ-0172 B-2，[REQ-0134](../backlog/entries/REQ-0134-control-plane-domain-locks-and-ktx-bluegreen.md) 的域锁与执行层切换另行立项。
- 发布扫描的文件级增量哈希及写前旁路沿用 [REQ-0156](lucy-20261202-publish-content-scan-hotpath-spec.md)。本条处理语义依赖解析过程中对相同输入的重复读取。
- Ops 以 [REQ-0161 §4／§5](lucy-20261202-lucy-config-control-plane-role-spec.md) 核对两工具的正式 Role 授权、目标连接和凭据。真实分进程验收使用已启用写转发的 REQ-0171 候选。支持现行合同的兼容载体可独立取证。缺合法身份或写转发的分项记 `BLOCKED`，其余分项继续。
- [REQ-0158](lucy-20261202-enabled-tables-enter-perf-spec.md) 的列表进入缓存、[REQ-0162](lucy-20261202-bulk-table-onboard-write-resilience-spec.md) 的大批量写合同、[REQ-0159](lucy-20261202-admin-usage-enter-perf-spec.md) 的使用概况排行及 [P1-82](lucy-20261124-mcp-data-plane-isolation-ha-spec.md) 的文件级合并各自保留其判定；本条验收新增的投影、完整明细或构建层重复工作。

## 闭口层级

- 层级：功能合同
- 本条承诺：七条运行路径降低重复工作，同时保持现有权限、诊断、用户操作与写入一致性。
- 本条出口：SC-01 至 SC-08 在 [UAT](../qa/uat/suites/runtime-work-deduplication/suite.md) 取得正式证据，第二批有独立分项判定。SC-08 验证 173 改动路径并行时的正确性、权限、收敛与延迟回归。v1.1 新增 SC-09 至 SC-13 同属本条出口，按统一架构合同 §10 的波次门禁独立判定，门禁前记 `BLOCKED`，不以既有 SC 代替。
- 正式候选按 [UAT 候选能力矩阵](../qa/uat/suites/runtime-work-deduplication/suite.md#候选能力矩阵) 逐一说明实际入场能力。只读校准候选用于读路径探索，Day-0 保存、权限与发布换代、完整明细及 Ops 缺入口时须逐项记 `BLOCKED`。可写兼容载体和可写 WAL 分进程候选的证据分别登记。
- 不在本条出口：REQ-0171 的控制面卡死／重启、持续高压吞吐保有率及 200／300／500 活跃 Agent 容量，和 REQ-0139 的扩容。候选可复用镜像与题组，测试台关联具名跑次，各项独立判定。
- 上线关系：本条收口不表示可上线。

## 受影响画像

依据 [Lucy 用户画像与体验判定模型](../governance/user-personas.md)。

| 画像 | 变更前体验 | 优化后的效果 | 判定 | 验收 | 负向补偿 |
|---|---|---|---|---|---|
| 问数方 | 问数面：同代冷请求重复构建目录。报告面：经既有 Live Report 固定 URL 取数 | 问数面：复用目录，合法问数、目录和修复提示在换代后可用。报告面：沿用独立 Report Viewer 和刷新入口 | 问数面 ↑／报告面 ＝ | SC-01、03、08。[Live Report 入口](../../webui/src/app/App.tsx)仍适用 | — |
| 治理方 | 语义口径面：发布与目录读面重复扫描。权限授权面：依现有权限操作和换代 | 语义口径面：同输入复用，保留发布与失败诊断。权限授权面：合法身份可继续启用表、执行 Ops 与问数，已撤权结果不可见 | 语义口径面 ↑／权限授权面 ＝ | SC-01、02、04、05、07 | — |
| 运维方 | 运行观察面：目录探测、审计读写与锁争用难以分辨。交付运维面：沿用现有部署与恢复 | 运行观察面：能区分队列、连接探测、读构建和恢复结果。交付运维面：沿用 Docker 部署、升级与备份入口，Ops 业务恢复仍按原流程 | 运行观察面 ↑／交付运维面 ＝ | SC-02、05、06、07、08。[Docker 入口](../../deploy/compose/)仍适用 | — |
| 管理层 | 使用概况页面消费轻量排行，完整 API 内部查询 P95 | 页面仍消费同口径排行。完整 API 的查询性能单独取证，统计与分母可复核 | ＝ | SC-06 分开验证页面、排行 API 与完整 API。本条不涉及对外报表和交付材料 | — |

## 第一性原理与实施合同

- 目标入口包含普通 WebUI、管理 API，以及无需 WebUI 登录、宿主证明或专有扩展的纯 MCP（正式跑次使用 Cursor MCP，也可用 Claude Code 真实 MCP 作同场景复测）。保留现有权限、工具语义和可重试路径。
- **MCP 目录权威来源**。兼容载体和 WAL 模式共同复用 REQ-0172 B-2 的 `PublishBaseline.generation`、项目／内容根身份和已验证发布清单摘要。发布侧仅在现行发布围栏内完成真实消费及确认后推进基线。目录构建以清单证明的 Manifest／Overlay 实际字节和不存在标记为输入，优先复用 [发布基线与按摘要读取](../../webui/server/publish-workbench-state.ts) 的既有入口。读取时核对实际字节与清单，缺文件、摘要不符、不完整或无法证明仍由发布围栏管理时走严格重验。WAL 的 `catalogRev` 可以辅助识别权限激活，TTL、mtime、watcher、`sourceMapVersion` 或单独的权限版本均不能作为语义目录权威凭据。
- **目录与 source map 有效性（v1.1，本条为唯一所有者；统一架构合同 §2.5）**。权威只来自发布证明（受管代次、在发布围栏内）或当前字节摘要核验。stat、mtime、TTL 与 watcher 只能触发重读，不能用来跳过核验；"未检测到变化"本身不作证明。目录构建先读取摘要，构建后复核。三种情形：受管且有发布证明时，在发布围栏内按证明激活新索引；受管但缺证明（基线换代未落终态、恢复中、证明不完整）时，控制面自动严格重验当前字节，通过则以当前字节摘要激活，失败则保持上一已提交索引并记 `CatalogIndexUnavailable`；宿主可改目录树由控制面按固定周期（提案 60 s，X0 校准）并在 stat／watcher 事件时，按执行层（KTX）实际读取的同一组文件字节比对内容摘要，一致则续期证明，不一致则激活新代次。严格重验在控制面执行，通过后作为新代次激活；数据面始终只用已提交索引（数据面零扫盘的门禁见 REQ-0171 SC-14）。
  - **冻结与恢复**：宿主可改树来源的证明有效期为自最近一次成功重验起 2 个周期（提案 120 s）。证明缺失、超期，或已检测到变更而未完成重验的来源冻结。冻结即由控制面自动触发严格重验，重验时延提案 ≤ 30 s（X0 校准）；运维方的目录重载入口只作补充。消费接口（`committedCatalogIndex()` 及下发数据面的索引）在有已提交索引时按来源给出状态（可用，或冻结并带 `CatalogIndexUnavailable` 原因），不因单个来源冻结而整体拒绝；只有尚无任何已提交索引时整个接口不可用。涉及冻结来源的部分不返回业务数据：纯 MCP 返回 JSON-RPC 错误（`data.reason: catalog_index_unavailable:<reason>`、`data.retryable: true`）；HTTP 读取路径（目录 GET、`templates/batch`、Agent／角色预览、`preview-row-policy`、角色删除预检 `dryRun:true`）返回 200 与来源级冻结状态 `{state:"frozen", reason, retryAfterMs}`，不签发确认对象与 `previewProof`，不产生 503；只有统一架构合同 §2.5 列出的动作路径（Agent／角色 PATCH 与 POST、行策略模板保存、角色删除实际提交 `dryRun:false`）在鉴权与已登记操作重放之后返回 D 类 503 `CatalogIndexUnavailable`（登记于 REQ-030-096 附录 A，统一架构合同 §7.2 F-02）。不涉及冻结来源的请求同窗成交；原纯 MCP 客户端以原参数在重验激活后重试成交。
  - **最长陈旧窗口（披露）**：宿主可改树上的来源，自最近一次成功重验起最多按上一已提交代次服务一个证明有效期，到期前未再次重验成功即冻结。重验持续失败时不承诺发现改盘，只保证到期停止以旧代服务该来源。Admin 目录状态显示每个来源最近一次成功重验的时间与证明到期时间。受管目录不受此窗口影响。
  - **依据**：`77b8f868` 曾以 size／mtime 指纹复用来源映射，已由 `6d4df3de` 回退（[错题](../lessons/2026-12-09-source-map-size-mtime-reuse.md)）；REQ-0172 B-2（附录 V1「快路径权威代次」）。
- **发布证明的就绪条件**。读取 `baseline.json` 及其 `complete` 标志只取得候选。普通入口、恢复入口和缓存命中均须确认对应发布尝试的已提交终态、当前激活证据与基线精确匹配，且清单覆盖本次目录构建的全部权威输入。只有执行层及目录读取确实使用同一受保护的已激活内容视图，所有活动内容写入均受发布围栏管理并在切换前使旧证明失效，才启用跨请求复用。缓存命中仍重读该视图的证明及围栏状态，无需逐文件重扫不可变视图。实际读取按摘要核对，未知路径与已证明不存在分别处理。基线指针先换代而终态未落盘、恢复中、新写入未确认，或当前内容根允许围栏外改盘时，走既有恢复门禁及严格重验，包括已有同代缓存的普通入口。严格重验读取当前事实，仍以规范来源逐请求鉴权并使用同一输出保护。
- **同代共享与授权交接**。共享键绑定项目、内容根、generation 与清单摘要。共享结果只含字段、度量、别名等目录事实。以连接、Schema、逻辑来源的规范身份索引，逐请求用当前授权过滤修复提示及别名目标。同名的裸表名不能使权限跨连接或 Schema 扩展。保留合法限定名、度量护栏及来源读取别名行为。成功条目沿用既有有界缓存约束。失败或旧代构建从在途表按实例条件移除，防止删掉后续同键重试，调用方取消只结束本次等待。请求返回可见提示或转发前复核目录证明与本请求的授权围栏；任一变化即丢弃已计算的提示、别名选择和参数改写，从原始参数按当前事实严格重验，仍受原请求截止限制。已撤权的请求走现有拒绝路径。所有本地提示及转发后的业务结果沿用 REQ-0171 对受影响请求的下游输出保护。
- **两条 MCP 路径**。普通入口用已验证证据命中或合并同代构建，缺证据走现有重验路径。发布或语义恢复等待后的入口继续绕过普通结果缓存，先重验恢复状态、已消费内容与当前授权。仅当严格重验确认当前不可变证据且围栏允许时，可加入该份快照的在途构建。仍无法确认时沿用现有严格读取和独立重验，进入等待超时、仍未收敛或撤权时返回现有拒绝／重试反馈。在原请求预算内重验，超出预算后提示纯 MCP 客户端在恢复后重试原请求。
- **描述索引**。每次实际构建只生成一次连接＋规范来源到 Schema 的反向索引。无显式 Schema 的健康 Overlay 和损坏 Overlay 分支共用索引。显式 Schema、同连接跨 Schema、其它连接同名、缺文件及损坏时按来源或连接的诊断沿用现行口径。复用既有文件级缓存和在途合并。
- **语义解析**。当前操作阶段按规范路径复用稳定内容根、读取与解析。文件缺失或损坏单独缓存为本阶段的诊断，下阶段重新取证。实际依赖及每表字段独立校验。提交锁内重新核对当前基线、文件集合、摘要、共享 Overlay 冲突与范围，保留 REQ-0156 写路径旁路。发现漂移走现有拒绝／重校验路径。
- 启用表页按连接规范化逻辑／物理名一次，复用现有驱动规则与索引。批量选择／反选以集合差计算并一次更新草稿，调用现有保存和运行态回执。当前清单未加载或失败时保留错误与重试语义，禁止把未验证的范围当作无效启用项清理。
- **外部目录刷新**。`live-schemas` 继续走现有探测调度器。手动刷新合并到同连接配置代次的在途探测时按一次实际探测计数。服务端排队上限 60 秒、起跑到关闭连接的整体探测预算 120 秒，首次入队到结束总上限 180 秒。合并订阅者共享原截止。探测包括读取配置、建连、所有元数据语句及连接清理。单条执行受原时限与整体剩余预算的较小值约束，截止时终止连接，实际结束后归还调度名额。浏览器从点击起 185 秒内显示完整计数或既有错误反馈并恢复原刷新操作，上限含 5 秒传输和渲染余量。超时或新刷新替代旧请求时，终止旧等待并丢弃旧响应。每个失败分支丢弃部分或旧代结果，保留同代上一次完整缓存。健康真实源及同源配对中原来能完成的慢源，必须在预算内经一次已授权只读直连，返回 22 个 Schema 的完整计数。瞬时超时后用同一身份、配置和按钮重试。若原合法慢源持续超出新预算，SC-05 判失败。先在同源对照改进执行，或依据实测重新确权预算，再验收该路径。保持 Schema 上限、源库权限及既有失败分类。批量语句以真实兼容性和完整计数对照为前提。
- **使用概况完整 API**。`GET /api/admin/governance/agents` 无 `limit`／`projection=rank` 时，用同一 SQLite 读快照内一条查询求各 Agent 的 P95，保留既有窗口、Default Usage Call 过滤、最近秩、并列、缺失时长的排序与归零、空结果和输出字段。保留 `/admin/usage` 显式排行的轻量查询，排行执行 P95 SQL 为 0。用冷 miss 的完整 API 耗时、事件循环门、RSS 和同窗审计写共同验证。
- **整份文档读写去重（v1.1，本条为唯一所有者；逐字承接 REQ-0171 D171-07 与 REQ-0213 SC-07）**。一次 Agent／角色写入对整份访问配置的读取、解析与摘要，在同一写操作内共享一份已解析快照并向下传递。激活前后的复核改为版本与摘要比对，不再重载全文。候选摘要只计算一次，摘要值与现行实现逐位相同。不得改变：写入语义、权限裁决、撤权屏障、锁内检查次序、`previewProof` 与 RACS 协议。读路径同步收敛：整份文档渲染与规范摘要按 WAL 修订号做 memo（`wal-reader.ts:32-34`、`wal-write-service.ts:167-168`；三页每个 WAL 读端口都会触发，`split-wal-write-runtime.ts:506,706,901`），memo 键只用内容摘要或 WAL 修订号，提交窗读点保持新读（REQ-0172 §11 RK-03）；GET 请求不做冷证明重算；`revoked_tokens` 读取有界。与 REQ-0172 快确认的次序不变：本项先于快确认（REQ-0171「高压加固补充合同」判定指针）。
- **冷启动分批与编译后 manifest（v1.1，本条为唯一所有者；逐字承接 REQ-0171 D171-06 与 REQ-0213 SC-08）**。控制面监听前的全量策略编译（`commitSplitReadOnlyPolicy`）与目录重载（`reloadCatalog`）按批进行，批间让出事件循环；就绪判定不得因分批而提前为真（沿用 `readyz` 的真实就绪语义）。冷启动改为按 manifest sha256 加载编译后 JSON，派生 JSON 内嵌源 sha256，校验不符即当作未命中并回到 YAML 解析（REQ-0172 §11 RK-05）；YAML 解析 worker 设 `resourceLimits`（`yaml-parse-async.ts:70`）。依据：合成测量（非本候选实机证据）10k×20 的 YAML 解析瞬时 956 MiB，JSON 为 7 ms／3.9 MiB。
- **治理读 SQL 有界（v1.1，扩展 SC-06 的覆盖面；统一架构合同 §7 使用统计与最近使用的唯一所有者）**。令牌页与 Agent 列表的「最近使用」按「用户＋令牌前缀」走索引 `LIMIT 1`，或维护 `token_last_use` 表；禁止无时间下限的 `ROW_NUMBER()`；`config_change_log` 加 `(target_id, ts)` 索引；统计预取三档区间（`agent-statistics-display.ts:120-126`）合并或限流。现状：`tokens.ts:583-586`、`agent-statistics-queries.ts:306-325`、`agents.ts:699-708`、`admin/audit.ts:543-544,665-666`。
- **同代目录构建单飞（v1.1）**。同一目录代次的并发构建合并为一次。现状 `catalogBuilds = 10`，`catalog-cache.ts` 无单飞（REQ-0213 收口记录指派给本条）。失败或旧代构建按实例条件移除，调用方取消只结束本次等待，沿用上文「同代共享与授权交接」。
- **Ops 批量**。`lucy_ops_connection_tables` 和 `lucy_ops_source_import` 在计划、锁内执行及所需恢复阶段分别读取／解析一次共享输入，按阶段以目标和文件索引定位。同一阶段每个规范文件只算一次基线摘要。锁内从新基线复核漂移，再按既有组级单写、校验、撤销、恢复及审计处理。前者继续把全部目标作为一个 `ktx.yaml` 原子组，后者按实际写集交集分组并分别留存组结果。每目标的权限、幂等边界和同一操作重放保持原合同。

## 核心流程（伪代码）

```text
guardMcpRead(request, mode):
  if mode == afterPublishRecovery:
    proof = revalidateRecoveryAndReadConfirmedProof(request)
    reuse = inflightOnly
  else:
    proof = readConfirmedPublishProof(request.project, request.contentRoot)
    reuse = completedOrInflight
  if proof unavailable:
    return strictCurrentReadAndGuardWithinOriginalBudget(request)
  shared = joinOrBuild(proof.key, reuse, buildFromDigestVerifiedBytes)
  result = awaitThisSubscriber(shared, request.signal, request.originalDeadline)
  if request cancelled or deadline elapsed:
    return existingCancellationOrRetry(request)
  if result failed or proof no longer current:
    discardFailedOrObsoleteBuild(proof.key)
    return strictCurrentReadAndGuardWithinOriginalBudget(request)
  authorization = readCurrentAuthorizationForCanonicalSources(request)
  if revoked:
    return existingDenial(request)
  decision = runExistingGuards(request, result.catalog, authorization)
  if proof or authorization changed before publication or dispatch:
    return strictCurrentReadAndGuardWithinOriginalBudget(request.originalArgs)
  return publishDecisionOrForwardUsingExistingOutputFence(decision, proof, authorization)

resolveSemanticOperation(phase, selectedTables):
  context = openVerifiedInputsForThisPhase(phase)
  graph = traverseDependencies(selectedTables, context.readEachFileOnce)
  if phase.isWrite:
    verifyCurrentWriteBaselineUnderExistingFence(context, graph)
  return graph

buildEnabledTableDraft(connection, requestedRows, action):
  index = buildCanonicalEnabledNameIndex(connection)
  return applyOneSetOperation(index, requestedRows, action)

refreshExternalSchemas(scheduledProbe):
  budget = originalProbeDeadline(scheduledProbe)
  connection = openAuthorizedReadOnlyConnectionWithin(budget)
  try:
    schemas = listSchemasWithin(connection, budget)
    counts = readAllAllowedCountsWithin(connection, schemas, budget)
  finally:
    closeConnectionWithin(connection, budget)
  if failed, incomplete or configuration generation changed:
    return existingFailureOrStaleProbeResult()
  return publishCompleteCountsIfCurrent(counts, scheduledProbe.generation)
```

共享构建在回填前必须复核同一已验证证据。丢弃旧代或失败结果时只移除对应构建条目。严格重验和写阶段分别从当前事实取证。

## 验收标准

| 编号 | 硬门槛 | 验证 |
|---|---|---|
| SC-01 | 有已验证发布证据时，20 个同项目同代合法冷调用全部得到预期结果，完整构建 = 1。3,000 来源下全限定字段的歧义候选全扫 = 0，未限定仅访问索引候选。兼容载体和 WAL 各覆盖普通入口的提前返回、发布恢复后入口、跨连接／Schema 同名、未确认发布终态、缺失／不完整证据、同代改盘、失败重试、取消与旧代迟到。在途撤权覆盖等待、本地提示将输出、已真实转发到 KTX 但首个业务结果尚未输出三个边界。持久提交但尚未激活时禁止快命中。无越权结果或提示，未被收窄的身份用原参数完成查询或来源读取 | 调用计数＋真实 MCP＋权威证据与重验分支 |
| SC-02 | 200 表共用 1 份 Manifest，单操作阶段的内容根解析 = 1、每个规范路径读取及解析尝试各 ≤ 1，含损坏和缺失路径的实际尝试。锁内从当前证据重新验证。链、环、同名跨 Schema、预览后变更／删除、坏文件和共享 Overlay 冲突保持原判 | 调用计数＋前台发布工作台、校验及安全复验 |
| SC-03 | 每次实际目录构建反向索引 = 1。200 个无显式 Schema 的健康 Overlay 和对照损坏 Overlay 分支均无逐项 Manifest 索引全量遍历。显式 Schema、同连接跨 Schema、跨连接同名、缺少及损坏诊断与真实目录结果等价 | 分支计数＋真实 `lucy_catalog` |
| SC-04 | 一连接 3,000 张全部启用的投影和批量选择／反选中逐表全量扫描已启用列表 = 0。1,500→3,000 固定比例夹具的匹配／规范化访问计数增长 ≤ 2.5 倍。前台浏览器显示、别名、错误态、草稿和保存回执等价 | 组件计数＋前台 Chrome |
| SC-05 | 健康真实兼容源和已有可成功的合法慢源在 22 Schema 下手动强制刷新。排队 ≤ 60 秒、探测 ≤ 120 秒、服务端总计 ≤ 180 秒，且一次直连返回与独立对照一致的完整计数。前台在点击后 ≤ 185 秒显示当前轮完整结果或既有可重试反馈并恢复操作。接近排队上限、超时、权限不足、超限、配置换代及旧响应迟到分别留证。失败后核对连接释放、无部分或旧代缓存写入，同配置瞬时故障恢复后能重试成功。暖态缓存单列 | 探测计数＋真实 Doris／StarRocks＋前台连接页与 API 分列 |
| SC-06 | 500 个活跃 Agent 的固定审计窗口，完整 API 冷 miss 每次 P95 统计 SQL = 1，字段逐项等价。每臂至少 40 个冷样本，冷响应 P95 相对增幅 > 20% 且绝对增量 > 50 ms 判失败。两臂分别取至少 60 秒的有效冷读与审计写重叠窗，按 15 秒间隔取至少 4 个连续有效控制面事件循环样本。样本不足记 `BLOCKED`。现有稳定性门须通过，至少 20 次同窗合法调用的审计写在末次调用后 30 秒排空内全部提交，逐条对账。报告 RSS、执行计划、磁盘临时排序和写入延迟。浏览器排行与显式 API 均验统计口径，排行 P95 统计 SQL = 0 | SQLite 固定夹具、完整／排行 API、前台排行与审计写 |
| SC-07 | 两类 Ops 生产入口均验每阶段各共享配置／Manifest 只读和解析一次、每规范文件基线摘要一次、组冲突定位按实际成员。通过正式 Role 授权身份完成写入和回执核对。验证未授权／漂移零写入、成功写入一次、同操作重放返回既有结果、失败组原子恢复及审计。连接表入口验证整批原子性，来源入口另验证不相交组的独立结果。分进程候选另核对同一操作确由控制面接收，兼容载体的成功记录单列 | 同文件多目标计数＋真实纯 MCP Ops |
| SC-08 | `target-3m`、`2C/2Gi`，冻结同一 171／172 基线，以相同输入对照 173 改前／改后。在局部并压窗口各发出 20 个合法问数，最多 4 个在途。发布与启用表、外部目录与完整 API、Ops 分场景施压，比较受影响操作的结果、范围、回执及收敛，合法问数全部正确，零非预期断连或 502／503。按 [P1-78](lucy-20261123-mcp-inquiry-performance-baseline-spec.md) 的工具级 D8 阈值判该局部对照的 MCP P95 回退。样本未按计划发齐，或基线差异无法归因时记该用例 BLOCKED | 173 改前／改后隔离栈＋前台 Chrome＋真实纯 MCP，关联 UAT-MIP |
| SC-09 | 整份文档读写去重。原验收逐字承接 REQ-0171 D171-07（REQ-0213 SC-07 同一条款）：整份访问配置全量处理次数由 11 降到 ≤ 2（以调用计数取得）；冷底线宽角色写窗进程树峰值 RSS < 576 MiB、连续 10 轮写入零进程替换；「预览暴发后底线」臂（85 次暖预览 → 空闲回落 → 严格保存，追踪行固定 ≤ 500,000）零进程替换；等价回归（`test:equivalence`）通过；合法写入仍一次成功。另验读路径：同一 WAL 修订号下整份渲染与规范摘要各 1 次；三页 GET 的冷证明重算计数为 0；`revoked_tokens` 读取有界。W1a 范围（委托人 2026-12-09 裁定）：本增量只交付读路径分项（同修订号渲染与摘要各 1 次、三页 GET 冷证明重算为 0）；写路径全量处理 ≤ 2 及其 RSS、零进程替换两臂，以及 `revoked_tokens` 读取有界，登记为后续项 RWD-FUP-03，判定记 `BLOCKED`，不以读路径分项代替。**配置面子结论同窗门（委托人 2026-12-09；RWD-FUP-07）：** ≥10 路真实 Agent 问数与前台 Agent／角色／令牌三页同窗——0 次 `budget_rss_replace`，或发生替换／准入暂停后三页 60 s 内自愈；进程级 RSS 采样；细则见 [cases RWD-09 第 4 步](../qa/uat/suites/runtime-work-deduplication/cases.md#rwd-09-整份文档读路径去重sc-09-读路径分项)；监督器与后台辅助进程合同见 REQ-0171 §5／§6，前台 429 自愈见 P1-58 v1.3 | 调用计数＋隔离 Docker；RWD 新编号（UAT 过审时编号）；REQ-0213 HPH-07 作参照 |
| SC-10 | 冷启动分批与编译后 manifest。原验收逐字承接 REQ-0171 D171-06（REQ-0213 SC-08 同一条款）：`target-10k`、`2C/4Gi` 冷重启一次就绪，零 `webui-replace`、零 `startup_deadline`；就绪后 5 分钟 `readyz` 100% `200`（对应 HWS-06）。冷启动峰值 RSS 记录并与 D171-06 登记值（640–730 MiB）对照（`lucy-20261202-control-data-plane-decoupling-spec.md:206`，v1.0）。新峰值门槛另列：target-3m ≤ 520 MiB、target-10k ≤ 560 MiB（提案，X0 实测校准，只收紧），与上述对照同时判定，不代替该对照。另验：编译后 JSON 被篡改或截断时回到 YAML 解析且结论正确 | 冷重启＋进程树 RSS 取证；RWD 新编号；REQ-0213 HPH-08 作参照 |
| SC-11 | 目录与 source map 有效性。故障注入 F1–F8（由 REQ-0172 v2 WRC2-09 移入）：F1 同一秒内以相同大小重写 manifest，只改某字段类型；F2 删除后重建同名、同大小文件并还原 mtime；F3 截断 manifest 至半行；F4 把 manifest 改为指向项目根外的符号链接；F5 `chmod 000`；F6 索引重建进行中再改写同一文件；F7 篡改或截断派生的编译后 JSON；F8 增删一个连接。每个注入点：控制面不以旧内容冒充新内容，要么重验后激活新代次，要么该来源冻结并带原因；新代次提交前的鉴权结论与上一已提交代次一致；新内容非法时不发布该代次；F7 回退为 YAML 解析且结论正确；返回陈旧内容却无标记，或以放行代替拒绝，即 FAIL。冻结窗口内：不涉及冻结来源的纯 MCP 与 WebUI 请求同窗成交；原纯 MCP 客户端以原参数在重验激活后重试成交；HTTP 读取路径对冻结来源返回 200 与来源级冻结状态、不签发确认对象、零 503；动作路径在鉴权与已登记操作重放之后返回 D 类 503 `CatalogIndexUnavailable`；Admin 预览显示原因并保留草稿，目录状态显示最近成功重验时间与证明到期时间；重验时延 ≤ 30 s（提案，X0 校准）。宿主可改树改盘后，在一个证明有效期内激活新代次或冻结该来源 | 故障注入＋真实纯 MCP＋前台浏览器；REQ-0172 SC2-09 消费侧同步验 |
| SC-12 | 治理读 SQL 有界（扩展 SC-06 覆盖面，SC-06 原判定不变）。固定夹具（`target-3m` 审计行规模）下，令牌页与 Agent 列表「最近使用」、`config_change_log` 时间线与统计预取的执行计划走索引，不出现没有时间下限的 `ROW_NUMBER()` 全表窗口；统计预取三档区间合并或限流后请求数有界；输出与改前逐字段等价 | SQLite 固定夹具＋执行计划＋等价对照 |
| SC-13 | 同代目录构建单飞：同一目录代次的并发构建计数 = 1（现状 `catalogBuilds = 10`）；失败或旧代构建移除不删后续同键重试；调用方取消只结束本次等待；结果与单次构建等价 | 调用计数＋并发同代请求 |

**数值门槛（v1.1）**：现有跑次只有定性描述。UAT 套件修订时为 SC-01 至 SC-13 补数值门槛（P95、调用计数、RSS），与 REQ-0172 GOV3 同口径，测量通则见 REQ-0172 附录 V1「验收标准」；只允许收紧本表门槛。套件修订登记测试台前单独过审。

交互合同适用

## 交互合同

- 路由：/publish/workbench、/connections/enabled-tables、/connections、/admin/usage
- 基准页：/connections/enabled-tables
- 一件事：治理方在规模数据下核对影响范围、修改启用表、读取目录和明细。
- 状态：首访：沿用现有页面入口与待就绪反馈；空：沿用无内容或无可用对象的空态；加载：待结果期间保留进度状态；错误：沿用原因、范围和可用的重试路径；0 条：真实零结果保持现有呈现；成功：显示完整结果或原有回执；部分：沿用该页已有分项状态与既有提交边界
- 主动作：沿用现有刷新、校验、启用表批量选择、保存及重新读取动作和原有 primary 层级，不做新增动作。
- 决定信息：影响范围、基线冲突、启用表状态、失败原因和运行态回执。
- 术语：沿用已登记的发布、启用表、库内目录与使用概况术语。
- 台账：无新台账
- 状态维度：在途加载、权威版本、保存结果和运行态回执各自判定，同一状态维度不得互相否定。

## 元素清单

- E1｜/publish/workbench｜首访｜工作区｜变更摘要到达后可核对影响范围
- E2｜/publish/workbench｜空｜变更清单｜无待发布内容时显示原有空态
- E3｜/publish/workbench｜加载｜校验区｜校验进行中显示原有反馈
- E4｜/publish/workbench｜错误｜校验与提交区｜基线漂移保留原因和重校验入口
- E5｜/publish/workbench｜0 条｜变更摘要｜无变更时显示现有零结果
- E6｜/publish/workbench｜成功｜校验区｜同输入显示一致的影响与依赖
- E7｜/publish/workbench｜部分｜校验区｜按原口径区分可读结果与问题项
- E8｜/publish/workbench｜主动作｜工作区｜用既有动作发起校验并查看结果
- E9｜/publish/workbench｜决定信息｜影响区｜受影响范围、基线冲突与校验结果可核对
- E10｜/connections/enabled-tables｜首访｜启用表清单｜现行范围可核对
- E11｜/connections/enabled-tables｜空｜表清单｜无目录对象时显示原有空态
- E12｜/connections/enabled-tables｜加载｜表清单｜目录未就绪时保持加载状态
- E13｜/connections/enabled-tables｜错误｜表清单与草稿区｜保留失败原因、合法草稿与重试
- E14｜/connections/enabled-tables｜0 条｜筛选与清单｜实际无匹配时显示既有零结果
- E15｜/connections/enabled-tables｜成功｜保存反馈｜回执对应正确的草稿与运行态范围
- E16｜/connections/enabled-tables｜部分｜保存反馈｜按旧回执区分受影响与失败的项目
- E17｜/connections/enabled-tables｜主动作｜表清单与保存区｜批量选择、反选和保存行为等价
- E18｜/connections/enabled-tables｜决定信息｜草稿与保存区｜当前启用范围、草稿差异和运行态回执可核对
- E19｜/connections｜首访｜连接列表｜可进入现有库内目录面板
- E20｜/connections｜空｜库内目录｜没有目录项时保留正常空态
- E21｜/connections｜加载｜库内目录｜刷新在途时使用既有反馈
- E22｜/connections｜错误｜库内目录｜超时或错误沿用现有重试动作
- E23｜/connections｜0 条｜库内目录｜真实空 Schema 显示零表
- E24｜/connections｜成功｜库内目录｜刷新后显示完整且准确的表计数
- E25｜/connections｜部分｜库内目录｜单次失败按既有状态展示，未完成计数不可作为成功
- E26｜/connections｜主动作｜库内目录｜使用原刷新入口
- E27｜/connections｜决定信息｜库内目录｜Schema、表计数和失败状态可区分
- E28｜/admin/usage｜首访｜使用概况｜现有排行和窗口可见
- E29｜/admin/usage｜空｜排行区｜无排行样本沿用原有空态
- E30｜/admin/usage｜加载｜排行区｜获取当前窗口数据期间保留原反馈
- E31｜/admin/usage｜错误｜使用概况｜排行查询失败继续使用既有反馈
- E32｜/admin/usage｜0 条｜使用统计｜真实零调用沿用原口径
- E33｜/admin/usage｜成功｜排行区｜展示旧口径对应的排序和统计
- E34｜/admin/usage｜部分｜使用概况｜各查询按原有状态呈现，可用结果与失败状态可区分
- E35｜/admin/usage｜主动作｜窗口选择｜切换现有统计窗口并查看排行
- E36｜/admin/usage｜决定信息｜排行区｜当前窗口和排行口径可核对

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None. 技术计数仅记录在诊断和验收证据中。
