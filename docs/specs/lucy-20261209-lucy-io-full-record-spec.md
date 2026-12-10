# Lucy 输入输出完整留痕 Spec（完整入参、全路径 SQL、输出摘要、交付终态与对账）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 输入输出完整留痕 Spec |
| 文档类型 / 版本 | Spec / v1.2 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | 委托人 2026-12-09 原则「Lucy 自己的 input 和 output 应记尽记」与决策「只留 SQL 等记录，不留数」「热库 365 天」；[基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)；`webui/server/proxy/mcp-proxy.ts`（`recordAudit`、`recordMcpTrace`、上游失败分类、缓冲读取超限、认证路由与报表模板的 `forwardAuthorizedLucyQuery`、Hive 分流 `resolveAndMaybeServeHiveTool`）、`admission.ts`、`ingress-registry.ts`、`audit.ts`、`audit-privacy.ts`、`audit-write-health.ts`、`question-experience.ts`（空结果下一步提示）、`webui/server/security/response-commit.ts`、`ledger.ts`、`projector.ts`、`webui/server/admin/audit.ts`、`audit-inquiry-serial.ts`、`webui/server/trace/evidence.ts`、`scripts/uat/seed-scale-audit-rows.mjs` 源码审计；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | Lucy MCP Proxy 每个入口请求的输入（入参、发往上游的参数）与输出（SQL、返回给 Agent 的结果摘要、错误、交付终态）的留痕、对账、保留与清理 |
| 与既有 Spec 的关系 | 补齐 [Trace Span Ledger Spec](lucy-20261116-trace-span-ledger-spec.md) 明确不承诺的「每个请求都有一行」；入口账本、响应提交屏障与安全操作投影沿用现状；热冷分层仍归 [REQ-0136](../backlog/entries/REQ-0136-audit-trace-async-writer-and-tiering.md)；导出行为不变，不改 [导出规模守卫 Spec](lucy-20261115-audit-export-scale-and-equivalence-guard-spec.md)；不改 [审计证据主链 A1](lucy-20261129-audit-evidence-chain-a1-spec.md) 证据包合同；本条是全部审计表保留与清理的唯一负责方（含 REQ-0218 新增的问询列），也是「不留数」字段边界的唯一出处 |
| 姊妹条目 | [REQ-0218 问询原文与追问采集](lucy-20261209-inquiry-question-capture-spec.md)；[REQ-0220 访问日志问询追踪升级](lucy-20261209-audit-inquiry-trace-upgrade-spec.md) |
| 输出位置 | `docs/specs/lucy-20261209-lucy-io-full-record-spec.md` |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（0.41 功能范围，2026-12-10 委托人裁决：0.41 功能 UAT 通过即 S5）。测试台 [缩小范围跑次 narrow-2](../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md) **PASS WITH FINDINGS**（IOR-R0／01／04／08／10／11 与故障后 IOR-01 复测通过；镜像 `lucyVersion=0.41.0`，gitSha `a2b44ad8`）。[收口记录](../reviews/2026-12-10-req0219-s5-closure.md)。SC-02／03／05／06／07／09／12 定版 v0.45.0 实现，不在本条出口。≠ 可上线 |
| 关联需求 | [REQ-0219](../backlog/entries/REQ-0219-lucy-io-full-record.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261209-lucy-io-full-record-plan.md) |
| 测试台 | [UAT-SUITE-LUCY-IO-FULL-RECORD](../qa/uat/suites/lucy-io-full-record/suite.md) |
| 目标版本 | `v0.41.0` 功能合同已收口；剩余 SC 定版 `v0.45.0` 实现（见 [v0.45.0 范围单](../releases/v0.45.0-scope.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：每个写入入口账本的请求恰好有一条调用流水投影；投影按「不留数」字段边界记录 Lucy 的入参、实际发往上游的参数与各次尝试、SQL 的可得性、发送与执行情况、返回给 Agent 的输出摘要；交付终态在读取时由现有入口账本与安全操作投影得出；漏记、重复、迟到、缺终态与仅补元数据可按入口事件逐项对账；承担 365 天义务的记录不因容量上限提前淘汰，辅助记录提前淘汰时披露淘汰区间与条数；清理以问询为单位一致执行且可续。
- 本条出口：SC-01、SC-04、SC-08、SC-10、SC-11（0.41 功能 UAT：IOR-R0／01／04／08／10／11）。测试台 `UAT-SUITE-LUCY-IO-FULL-RECORD` 的缩小范围跑次。
- 不在本条出口：SC-02 超长 SQL、SC-03 全路径 SQL、SC-05 不留数、SC-06 入口故障、SC-07 在途与小时结算、SC-09 迁移、SC-12 性能（2026-12-10 委托人定版 **v0.45.0 实现**，不阻塞本条 S5；不留数未在 0.41 验证，本条不得声称敏感值不落库）。另：用户原始问题与追问的采集（归 REQ-0218）；页面上的完整性、导出续页与字段展示（归 REQ-0220）；结果数据值的任何存储；认证失败与来源校验拒绝的请求（未进入入口账本，仍由现有拒绝记录记录）；SSE 单帧的逐帧留痕；批量 JSON-RPC 的逐消息留痕（现状直接拒绝）；审计同步写入；进程崩溃时未投影内容的补回；热冷分层（归 REQ-0136）；导出格式改动；修改 KTX 上游源码；可上线。SC-10 的约 2,900 次/日峰值与 SC-11 的 Base 实机全文哈希不在本条出口，随 v0.45.0 剩余项再验。
- 上线关系：本条收口不表示可上线

## 1. 背景与问题

样本数字见 [基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)，只代表该样本。

| 编号 | 现状 | 依据 |
|---|---|---|
| IO-1 | 入参在进库前的隐私收敛层被摘要：单值 512 B 收敛、`dimensions` 等数组整体折叠、过滤只记字段与取值个数；样本 56% 带截断标记 | `audit-privacy.ts`；证据 E-11 |
| IO-2 | 成功查询已提取 `generated_sql`；样本中失败查询（error、budget_stop、denied）均无 SQL，其中 548 次 `upstream_error` | `mcp-proxy.ts` SQL 提取；证据 E-13、E-14 |
| IO-3 | 返回只记字节数、行数、列数，不记列名与类型；样本成功查询 70.9% 被截断 | `audit.ts`；证据 E-15 |
| IO-4 | 上游失败的错误详情可能拼接上游响应体摘录或驱动错误文本，这些文本可能含数据值；空结果的下一步提示回显查询参数 | `mcp-proxy.ts` 上游失败分类；`question-experience.ts` 空结果提示 |
| IO-5 | 入口账本在 Bearer 认证通过后、读请求体前为每个 HTTP 请求写一条 `received`（失败则拒绝）；批量 JSON-RPC 在准入时被拒；正常交付写 `response_delivered`，客户端断开写 `response_failed`（原因 `client_closed`），`interrupted` 只在重启恢复时补写；账本事件存于 `security.sqlite`，安全操作投影由投影调度器写入审计库（`getAuditDb`），以操作 ID 为键（入口事件 ID＝操作 ID＋`:received`），已有游标；投影状态含 `admitted`、`prepared`、`delivered`、`failed`、`interrupted`，只有 `received` 的操作被折叠为 `recorded`；失败原因有 `client_closed`、`client_closed_before_send`、`client_closed_before_finish` 等；重启恢复对未准入的操作补 `interrupted`（`received_only`）；SSE 每帧是独立操作（`<操作 ID>.event.<序号>`），关闭原因另有 `subscription_closed_before_finish`；准入拒绝（主体解析失败、非法信封含批量）由 `denyAdmitted` 在提交门安装之前直接写响应，账本只留 `received`，进程存活期间该操作一直未闭合，重启后被补成 `interrupted`（`received_only`）；准入拒绝的调用流水行不带操作 ID；`ledger.admit` 失败时（`beginGatedResponse` 与 SSE 分支各一处）直接回 503，此时已有 `received`、未装提交门、不写调用流水；请求体超限由 `readBody` 抛出，经外层捕获直接回 413，不经 `denyAdmitted`；进程内没有按操作 ID 的在途集合 | `ingress-registry.ts`；`admission.ts`；`response-commit.ts`；`sse-subscription.ts`；`ledger.ts`；`projector.ts`；`mcp-proxy.ts` 准入与提交门顺序 |
| IO-6 | 调用流水投影异步写入（多数在响应后；认领 trace 的分支等待落定）；投影与账本健康在进程内分别计数，重启清零；`trace_events` 写入失败只打日志；缓冲读取超限早退分支不写调用流水 | `audit-write-health.ts`；`mcp-proxy.ts` `recordMcpTrace` 与超限分支 |
| IO-7 | 样本 `delivery_status` 全部为 `unknown` | 证据 E-16 |
| IO-8 | 认证路由与报表模板经 `forwardAuthorizedLucyQuery` 在 Lucy 内部发出查询，也可走 Hive；Hive 连接走独立分流，授权回调先于桥接，之后仍可能因分区门禁或取消而不发库；Hive 子进程只回传最终成功或失败，没有独立的「已提交」事件；缓冲读取超限发生在已读取 KTX 响应之后 | `mcp-proxy.ts`；`hive/proxy-hook.ts`、`hive/execution.ts`、`hive/hs2-worker-child.ts` |
| IO-9 | `trace_events` 保留 365 天，另有行数与字节上限及受保护 trace；样本峰值日约 2,900 次调用 | `trace/evidence.ts`；证据 E-19 |
| IO-10 | 规模夹具清理只删调用流水与来源表，留下孤儿推断问询；问询 ID 与关联键有持久映射 | `seed-scale-audit-rows.mjs`；`audit-inquiry-serial.ts` |
| IO-11 | 现有 SQL 提取接受响应中三处的 `sql` 键（`structuredContent.sql`、`result.sql`、任一可解析文本块的顶层 `sql`）；上游自带的 `next_step` 原样保留给 Agent，Lucy 自己生成的空结果提示已对过滤取值去值；`answer_verifiability` 含自由文本摘要等字段；旧 `error_detail` 经 API、CSV 与两代证据包读出 | `audit/query-artifact-capture.ts`；`mcp-proxy.ts` `generatedSqlAuditFields` 与 `next_step` 合并；`question-experience.ts`；`answer-verifiability.ts`；`admin/audit.ts`；`audit-export-v2.ts` |

## 2. 设计决策

| 编号 | 决策 | 说明 |
|---|---|---|
| D1 | 一入口一行 | 对账单位是入口账本中的 HTTP 入口：`received` 事件且操作 ID 不含 `.event.`（SSE 帧不是入口）。每个入口恰好一条调用流水投影，以操作 ID 幂等写入：`tools/call`、协议消息与通知、被准入拒绝的请求（含批量信封）、GET／SSE 流各按类别成行。准入拒绝与其他在提交门之前直接写响应的早退（至少含：`denyAdmitted` 的主体解析失败与非法信封、请求体超限与读取中断、`ledger.admit` 失败的 POST 与 SSE 两处；Plan 步骤 1 列全），在写响应的同一处把操作 ID 写进该行，作为「拒绝响应已直接写出」的观察点；不改提交门的安装位置。上游会话恢复重发记为同一行的多次尝试；客户端再次发起请求是新入口、新行 |
| D2 | 早退也投影 | 包括缓冲读取超限（上游已收到请求）、上游超时、客户端断开、Lucy 内部异常；Plan 步骤 1 用代码审计列全早退分支 |
| D3 | 写入健康 | 进程内按时间记录投影与 `trace_events` 写入失败，提供最近 15 分钟的次数与最近一次失败时间（当前健康）；历史缺口不靠计数，由 D4 对账从持久数据得出。不在 `security.sqlite` 新增写入，避免与准入争用 |
| D4 | 逐项对账 | 全集＝D1 的 HTTP 入口（只读 `security.sqlite`）；按操作 ID 读安全操作投影（审计库）与调用流水投影。**在途**只认进程内存活集合：入口写入 `received` 时加入、HTTP 响应结束或连接关闭时移出（新增，进程内存，不写库）；重启后旧操作由现有恢复补 `interrupted`，不再在途。按小时窗口结算，窗口满足三条才 `settled`：窗口结束已满 15 分钟；安全投影游标已越过该窗口最后一条账本事件；窗口内没有在途入口（长连 SSE 关闭前一直在途）。未结算窗口记原因（`in_flight`、`cursor_lag`）与最早在途入口的接收时间。`settled` 窗口只保存汇总与缺口键：漏记、重复、缺终态各列键，迟到与仅补元数据只记条数。终态或投影迟到时重算该窗口（幂等）。保留截止逐入口判断：账本接收时间早于截止的入口不对账，跨截止的窗口只对账截止之后的入口；按策略删除的行不算漏记、不补回。漏记可手动补一条只含账本已知字段的行，标 `reconstructed_from_ledger`，计入「仅补元数据」，不算完整。直接写出观察点只存在于调用流水行：该行投影写入失败时，入口同时计入漏记与缺终态，补记行的交付终态为 `unknown`（`no_terminal`），不还原为 `admission_direct_write`；不为此在 `security.sqlite` 新增写入（D3） |
| D5 | 交付终态 | 新读数，不复用现有 `delivery_status` 列与「送达状态」术语（两者不变）。不复制到投影，读取时按 §2.3 由账本、安全投影、存活集合与 D1 的直接写出观察点得出：`delivered`（经提交门交给传输层，不是客户端确认）、`failed`（带实际原因码）、`interrupted`、`pending`（在途或投影未追平）、`unknown`（带原因：`legacy`、`admission_direct_write`、`no_terminal`）。与投影写入先后无关 |
| D6 | 入参与上游参数 | 记两份：Lucy 完成规范化后的执行参数（已不含 REQ-0218 的 `question`／`followUp`），以及每次尝试实际发出的参数。每次尝试在传输边界记录（KTX 为请求体写完并结束时，Hive 为发出 `ExecuteStatement` RPC 时；不等响应）：实际目标（KTX、Hive）、经由（直接或 Lucy 内部路由）、发出时间、实际发出的参数、结果（`sent`、`not_sent`、`failed_before_send`）。不调用上游的本地工具记 `upstream_not_called`。不再按值折叠数组与过滤取值，只掩码凭据形态的键值 |
| D7 | 序列化与上限 | 顺序：规范化 → 凭据掩码 → 规范 JSON 序列化（键排序）→ 计算字节数与 SHA-256 → 上限判断。入参单份上限 64 KiB；超出时存合法 JSON 包装 `{"_lucy_truncated":true,"original_bytes":N,"sha256":H,"preview":"<按 UTF-8 字符边界截断的文本>"}`。SQL 文本单独编码：UTF-8 原文，上限 256 KiB，超出时截断并另记原始字节数与 SHA-256 |
| D8 | SQL 三字段 | `sql_text`（拿得到即存）与缺失原因；`sql_sent`＝SQL 是否已到达数据库（`yes`／`no`／`unknown`），与「上游已收到请求」（D6 尝试结果）分开；`sql_exec`（`ok`／`failed`／`not_executed`／`unknown`）。`sql_text` 只取可信编译观察点：Plan 步骤 0 按工具（`lucy_query`、`lucy_explain_query`、`lucy_certified_route`、`lucy_report_template`）与所捆绑的 KTX 版本各自实测并锁定一个编译回显位置，写入本条；结果行与名为 `sql` 的数据列不在候选之列，其他位置出现的 `sql` 键一律不取；未锁定位置的工具记缺失原因，不回退到任意 `sql` 键；新行的 `generated_sql` 用同一观察点。`sql_sent` 与 `sql_exec` 只取 §2.2 的观察点；没有数据库侧证据时取 `unknown`，不由「有无 SQL 回显」或「上游已收到」反推。KTX 失败时是否返回 SQL 由 Plan 步骤 0 实测，未返回时如实记缺失，不由 Lucy 另行编译补造。Hive 侧新增上报契约（Lucy 子进程内，不改 Hive），只针对目标语句，默认库的 `USE` 前置语句不上报：目标语句 `ExecuteStatement` 返回操作句柄时立即上报已到达；调用抛错时，只有 Thrift 服务端状态错误记已到达，网络错误与超时记 `unknown`；`USE` 失败时目标语句未发出，记 `no` |
| D9 | 路径观察矩阵 | 见 §2.2 |
| D10 | 输出摘要 | 输出摘要是 Lucy 处理方准备的响应；提交门丢弃并改发错误（超限、撤权、准备失败）或客户端在发送前断开时，客户端未收到该内容，以交付终态（D5）为准。按 §2.1 白名单记录：结果类别、错误码、错误文本（仅 Lucy 自有文案原样，其余替换）、`next_step`（只记 Lucy 自己生成的结构；上游自带的按外部文本替换）、列名与类型（类型缺失记 `null` 与原因；超过 500 列记 `columns_truncated` 与总列数）、返回行数、截断与适用上限、响应字节数、`answer_verifiability` 按字段重建的来源标识、口径要点引用与截止状态 |
| D11 | 「不留数」字段边界 | 见 §2.1。冲突时「不留数」优先于「记尽记」。新行的现有列 `generated_sql`、`error_detail` 按同一规则写入；API、页面、CSV、两代证据包与阶段记录只读这些已按规则写入的字段，不另设出口；Plan 步骤 0 盘点各出口的实际成员。改造前的旧行在所有出口保持现状，页面对旧行的错误文本标注「改造前记录」（REQ-0220） |
| D12 | 365 天义务 | 义务记录：调用流水（含本条新增列）、阶段记录、来源表、问询与推断问询及其关联表、问询 ID 映射、对账结果、维护日志。这些表不设会在 365 天内触顶的行数或字节上限；Plan 步骤 0 核实现状。`trace_events` 是辅助记录：可按容量上限提前淘汰（受保护 trace 保留），义务字段不得只存在于 `trace_events`；提前淘汰时在维护日志记被淘汰的时间区间与条数 |
| D13 | 以问询为单位清理 | 唯一清理负责方。保留截止按问询最后活动计（最后一次关联调用或登记的时间）；REQ-0218 D7 规定问询开始 24 小时后不再接收新归属，因此一组记录的跨度有上界。问询及其关联记录在问询最后活动早于 365 天时一起删除，逐表范围、到期时钟与删除方式见 §2.4；到期问询不再是任何会话的当前问询，删除与归属不会交错；携带已删问询关联键的迟到调用按 REQ-0218 D6 记 `conflict`，不重建问询；未关联问询的调用按自身时间删除。追问指向的前序已删除时保留其问询 ID 作悬挂引用，页面显示「前序已过期」。会话访问随其调用一起保留或删除。按引用顺序分批（每批 ≤ 1,000 行）、断点可续，写维护日志。一次性迁移清理存量孤儿（关联调用在库中已不存在的推断问询），同样分批可续。规模夹具清理脚本按同一规则修正 |
| D14 | 导出不变 | 调用 CSV 的分页、续页游标与列集合、问询 CSV 的不分页行为均不变；本条新增字段本版本不进 CSV。页面续页提示由 REQ-0220 基于现有续页游标实现 |

### 2.1 「不留数」字段边界

定义：不保存 Lucy 返回给 Agent 的结果数据值（行与单元格），也不保存 Lucy 输出字段中来源不明、可能派生自数据的文本。Lucy 的输入按原样保留，即使其中的取值是用户或 Agent 从先前结果里看到并带回来的（O5 已裁决，2026-12-09）。SQL 由 KTX 按输入与语义定义编译，其字面量来自输入或语义定义而非结果行，按输入类保留。

| 字段 | 类别 | 留存 |
|---|---|---|
| 原话（REQ-0218）、执行参数、上游参数、SQL 文本 | 输入 | 全量，凭据掩码；过滤取值与 SQL 字面量保留 |
| 错误文本：Lucy 错误目录中的固定文案 | 输出 | 原样 |
| 错误文本：其余一切（上游响应摘录、KTX 文本、数据库驱动文本） | 输出 | 替换为 `[external_text bytes=N sha256=H]`，保留 `reason`、上游状态码等结构化诊断 |
| `next_step`：Lucy 生成 | 输出 | 类型、动作、Lucy 固定文案、Lucy 已去值的参数摘要 |
| `next_step`：上游自带 | 输出 | 替换为 `[external_text bytes=N sha256=H]` |
| 列结构 | 输出（结构） | 列名与类型；列名来自语义定义或 Agent 传入的别名，属输入派生，原样保留 |
| `answer_verifiability`（可核对块） | 输出 | 逐字段重建：来源标识、口径要点引用（键）、截止状态枚举；不存截止值本身与任何自由文本摘要 |
| 结果行与单元格值 | 输出 | 不留 |
| 运行日志 | 输出 | 本条新增日志不含结果体与外部错误文本；现有日志中的结果体输出由 Plan 步骤 0 盘点 |

读取权限沿用访问日志现有读权限（O1 已裁决，2026-12-09），对 API、页面、CSV 与证据包统一生效。

### 2.2 路径观察矩阵

| 路径 | 外发目标 | `sql_text` 来源 | `sql_sent` 观察点 | `sql_exec` 观察点 |
|---|---|---|---|---|
| `lucy_query` | KTX | KTX 编译回显的固定位置（D8） | KTX 返回结果行或明示数据库错误为 `yes`；其余 `unknown`。隔离环境另以数据库语句日志为 oracle | KTX 返回结果为 `ok`，明示数据库错误为 `failed`，其余 `unknown` |
| `lucy_explain_query` | KTX | KTX 编译结果 | 固定 `no` | 固定 `not_executed` |
| `lucy_certified_route`、`lucy_report_template` | Lucy 内部查询（`forwardAuthorizedLucyQuery`），实际目标为 KTX 或 Hive | 按实际目标取本表对应行 | 按实际目标取本表对应行，作为该行的一次尝试 | 同左 |
| Hive 分流（含 Hive 上的 explain） | Hive 桥 | Lucy 发给桥的 SQL | 目标语句 `ExecuteStatement` 返回操作句柄或 Thrift 服务端状态错误为 `yes`；授权回调拒绝、分区门禁拒绝、执行前取消、默认库 `USE` 失败为 `no`；RPC 已发出而网络中断或超时为 `unknown`。授权回调放行本身不算发库 | 操作成功 `ok`，服务端错误 `failed`，未发库 `not_executed`，其余 `unknown` |
| 被拒（参数、ACL、预算、选表） | 无 | 无，缺失原因为拒绝类别 | `no` | `not_executed` |
| 缓冲读取超限 | KTX | 无 | `unknown`（上游已收到，尝试记 `sent`；无数据库侧证据） | `unknown` |
| `lucy_read_source`、`lucy_catalog` 等无 SQL 工具 | KTX 或本地 | `not_applicable` | `not_applicable` | `not_applicable` |

### 2.3 交付终态映射

按表中顺序取第一条成立的行。

| 事实 | 交付终态 | 说明 |
|---|---|---|
| 安全投影 `delivered` | `delivered` | 经提交门交给传输层 |
| 安全投影 `failed` | `failed` | 原因取投影明细的实际原因码，如 `client_closed`、`client_closed_before_send`、`client_closed_before_finish`、准备失败、撤权，SSE 为 `subscription_closed_before_finish`；不另造统一的「响应写入失败」 |
| 调用流水行带 D1 的直接写出观察点（准入拒绝等） | `unknown`（原因 `admission_direct_write`） | 拒绝响应已直接写出，未经提交门，无交付证据；即使重启后账本被补成 `interrupted` 也取本行；对账不计缺终态。该行投影写入失败时没有本观察点，按下方「无终态」行处理（D4） |
| 安全投影 `interrupted`（含 `received_only`） | `interrupted` | 重启恢复补写 |
| 操作在进程内存活集合中，或投影游标未越过该入口最后一条账本事件 | `pending` | 在途或投影未追平；长连 SSE 关闭前同样为 `pending` |
| 不在存活集合、无终态（只有 `received`／`recorded`，或停在 `admitted`／`prepared`），所在窗口已 `settled` | `unknown`（原因 `no_terminal`） | 计入对账「缺终态」 |
| 改造前的行、无账本记录 | `unknown`（原因 `legacy`） | — |

### 2.4 逐表保留矩阵

删除按下表顺序分批执行（先关联表后主表，每批 ≤ 1,000 行），显式删除，不依赖外键级联。

| 表（库） | 归属 | 到期时钟 | 说明 |
|---|---|---|---|
| `conversation_turns`、`inferred_turns`（审计库） | 问询 | 问询最后活动早于 365 天 | 问询整组删除（D13） |
| `inferred_turn_access_logs`、`association_revisions`（审计库） | 问询 | 随所属问询 | — |
| `inquiry_correlation_serial`（审计库） | 问询 | 随所属问询 | 删除后该数字问询 ID 不复用；追问方显示写入时的快照（REQ-0218 D9） |
| `inquiry_serial_meta`（审计库） | 全局 | 永不删除 | 含序号高水位；删除会导致序号复用或回填失败 |
| `access_log`（审计库） | 调用 | 随所属问询；未关联问询的按自身时间 | — |
| `access_log_sources`、`access_trace_span`、`access_log_attribution_mutations`、`query_artifact_access_log`（审计库） | 调用 | 随所属调用 | — |
| `security_operation_projection`（审计库） | 入口 | 账本接收时间早于 365 天 | 与 D4 逐入口截止一致，删除不产生漏记 |
| `permission_snapshots`（审计库） | 内容寻址 | 不再被任何调用引用，且创建早于 365 天 | — |
| 登记请求记录表（REQ-0218 D8，审计库） | 请求 | 写入满 30 分钟 | 随维护批次删除 |
| 对账结果、维护日志（审计库） | 窗口 | 窗口结束早于 365 天 | — |
| `trace_events`、`evidence_events` | 辅助记录 | 按现有容量策略（D12） | 提前淘汰写维护日志 |
| 选表旅程文件 | 问询 | 按 REQ-0218 D12a | — |
| 会话访问（`access_log` 中以会话访问摘要前缀标记的行） | 调用 | 随调用行，规则同 `access_log` | 不是独立表；不因所在问询被删而单独保留 |
| `access_log_asof_meta`、`audit_meta`、`inferred_rebuild_state`、`security_projection_cursor`（审计库） | 全局状态 | 永不删除 | 单行元数据、重建状态与投影游标；删除调用行与问询整组不改这些行。`inferred_rebuild_state` 的重建记账与清理互不依赖 |
| `audit_maintenance_log`（审计库） | 窗口 | 记录时间早于 365 天 | 即上表「维护日志」的实际表名；`inquiry_registration_requests` 即上表「登记请求记录表」的实际表名，按其 `created_at` 索引清理 |
| `auth_failure_log`（审计库） | 事件 | 本版本保持现状（不新增到期）；登记后续项 | 准入拒绝（404／405／Origin／401）现在仍只落此表；D1 的入口事件投影不替代它。是否按 365 天清理另立项，不夹带在本条 |
| `discovery_audit_log`、`ui_page_views`、`ui_catalog_navigation_events`（审计库） | 非问询 | 保持现状，不新增到期；登记后续项 | 与问询无关联键，不适用「以问询为单位」；不影响 365 天承诺范围 |
| `notification_outbox`（审计库） | 自带策略 | 保持现状 | 已有 TTL（待发 7 天、sent 保留 7 天、dead 保留 30 天）与容量上限，清理另走该模块 |
| `ops_operations`、`ops_targets`、`ops_plans`（审计库） | 运维幂等 | 保持现状，不新增到期；登记后续项 | 运维操作幂等记录，非问询、非调用 |
| `ops_agents`、`ops_tokens`、`ops_agent_activity`、`ops_question_kpi_agents`、`ops_grant_paths`、`ops_access_paths`、`ops_edge_signals`、`ops_map_nodes`、`ops_map_meta`、`ops_table_adoption`（审计库） | 治理快照 | 保持现状 | 快照自带 TTL（按 snapshot_id 删除），不在本条清理 |
| `revoked_tokens`、`config_change_log`、`question_budget_state`、`question_budget_idempotency`（审计库） | 其他 | 保持现状 | 令牌、配置变更与预算状态不属问询记录；本条不改其保留 |
| `security.sqlite` 全部表 | 账本 | 不在本条清理范围，保留现状 | 对账只读截止之后的入口 |

**覆盖声明**：审计库现有 43 张表（另 2 个视图 `ops_calls`、`ops_call_tables` 无独立存储）全部在本矩阵出现；凡标「保持现状」的表，实现一律不得删除其行，新增审计表须在同批改动补入本矩阵，否则清理单测按「未登记表被触碰」失败。「保持现状」不等于已有 365 天承诺：`auth_failure_log` 等表是否到期另立后续项，由委托人另行确定。

## 3. 核心流程（伪代码）

```text
on ingress(ingress_id, http_req):                         # received 已由入口账本写入（现状）
  row = projection(key=ingress_id, trace_id, identity, session, method, received_at)
  live.add(ingress_id); on http_finish_or_close: live.remove(ingress_id)   # D4：进程内存活集合
  try:
    msg = admit(http_req)                                 # 批量、非法信封在此被拒（现状）
                                                          # 拒绝时在写响应处记 row.direct_write（D1）
    if not ledger.admit(op): row.direct_write = true; return respond_503(row)   # D1：POST 与 SSE 两处
    row.kind = kind_of(msg)                               # tools/call／协议／通知／流
    exec_args = msg.args without {question, followUp}     # REQ-0218 已分流
    row.args_exec = encode(exec_args)                     # D6/D7
    decision = run_guards(exec_args)
    if decision.rejected:
      row.sql = {missing: decision.category, sent: "no", exec: "not_executed"}
      return respond(decision.error, row)
    for attempt in dispatch(path_of(tool), exec_args):    # §2.2；含会话恢复重发、内部路由
      on transport_boundary(attempt):                     # D6：KTX 请求结束／目标语句发出 ExecuteStatement
        row.attempts.append({target: attempt.actual_target, via, sent_at: now,
                             args: encode(attempt.wire_args), result: "sent"})
      on failure_before_boundary(attempt, err):
        row.attempts.append({target, via, args: encode(attempt.args), result: "failed_before_send"})
    resp = await_response()
    row.sql = observe_sql(path_of(tool), resp)            # D8：只取观察点
    row.output = summarize_whitelist(resp)                # D10/§2.1
    return respond(resp, row)
  catch early_exit as e:                                  # D2
    row.outcome = category_of(e)
    return respond(error_of(e), row)

respond(payload, row):
  send(payload)                                           # 终态由现有账本与安全投影记录
  async: try upsert_projection(row) by ingress_id
         except err: health.note_failure(kind_of(err), now)   # D3：进程内，15 分钟窗口

delivery_of(row) = map_23(ledger(row.operation_id), sop(row.operation_id), sop_cursor)   # D5/§2.3

reconcile(window):                                        # D4
  ingress = ledger_received(window) where not ".event." in operation_id
            and received_at >= retention_cutoff                      # security.sqlite，只读；逐入口截止
  settled = now > window.end + 15 min
            and sop_cursor >= max_ledger_seq(window)
            and none in ingress is in live
  if not settled: store {window, state: "pending", reason, oldest_live_at}; return
  proj = access_log(window)
  store { window, state: "settled",
          missing_keys: ingress - proj, duplicate_keys: keys with >1 proj,
          no_terminal_keys: ingress without terminal and without direct_write,
          late_count, metadata_only_count }                # 迟到与仅补元数据只记条数
  on late terminal or late projection for window: recompute(window)   # 幂等
# 补记为手动操作：insert reconstructed_from_ledger(k) for selected missing_keys

purge(now):                                               # D12/D13
  cutoff = now - 365 days; set retention_cutoff = cutoff      # 对账据此跳过已到期窗口
  for inquiry in inquiries where last_activity < cutoff, batch ≤ 1000:
    delete its calls, spans, sources, serial mapping, then the inquiry; checkpoint
  delete unlinked calls where ts < cutoff, batch ≤ 1000; checkpoint
  enforce trace_events caps oldest-first, keep protected; log evicted range and count
  write audit_maintenance_log
```

## 4. 验收

| ID | 可观察结果 |
|---|---|
| SC-01 | 隔离库构造 ≥ 30 个维度列的宽表来源：带 30 个 `dimensions`、5 个含取值 `filters`（含中文与引号）与嵌套合成凭据的 `lucy_query`，执行参数完整记录全部维度与取值，凭据被掩码；尝试记录含钳制后 `limit`、行权限谓词标识、目标与发出时间 |
| SC-02 | 规范化后超过 64 KiB、低于请求体上限的合法入参：记录为可解析的截断包装，原始字节数与 SHA-256 等于脚本按 D7 顺序独立计算的值；超过 256 KiB 的 SQL 另记原始字节数与 SHA-256；调用本身成功 |
| SC-03 | 按 §2.2 每条路径至少一例（`lucy_query` 成功与数据库执行失败、explain、认证路由、报表模板、Hive 分流、四类被拒、缓冲读取超限、会话恢复重发）：三字段与尝试记录符合矩阵；另含 Hive 授权放行但分区门禁拒绝、Hive 上的 explain、认证路由走 Hive、发送前失败、`ExecuteStatement` 发出后断开 HiveServer2 连接各一例；每条路径分列三项：数据库实际事实（隔离库语句日志或 HiveServer2 日志）、Lucy 可观察事实、应存字段；判据为存 `yes` 时数据库必有该语句、存 `no` 时必无、存 `unknown` 时不对数据库事实作断言；缓冲读取超限一例 `sql_sent=unknown`；数据库执行失败按步骤 0 结论记 SQL 或缺失原因；另含默认库 `USE` 失败（`sql_sent=no`）与目标语句发出后网络超时（`unknown`）各一例 |
| SC-04 | 成功行的列名与类型、行数、截断与上限、字节数与 Agent 收到的一致；失败行的错误码、`next_step` 类型与 Agent 收到的一致；可核对块只记来源标识、口径引用与截止状态；提交门因超限改发错误时，输出摘要保留处理方准备的内容，交付终态为 `failed` 并带实际原因码 |
| SC-05 | 不留数（结果哨兵 S1、外部错误哨兵 S2）：① S1 经成功查询返回；② 模拟上游返回含 S2 的非 JSON-RPC 错误体；③ 构造数据库驱动错误使其错误文本含 S1；④ 第二次问询把 S1 放进原话、过滤取值与 SQL，并以 S1 作列别名；⑤ 隔离库中一列名为 `sql` 的结果列取值为 S1；⑥ 模拟上游返回带 S2 的自带 `next_step` 与带 S2 的可核对块摘要字段。断言：①②③⑤⑥ 中 S1、S2 不出现在任何记录字段（含 `generated_sql`、`sql_text`、`error_detail`、`next_step`、可核对块）、API 与 CSV 响应、两代证据包的全部成员（按 Plan 步骤 0 盘点的清单）、阶段记录、`trace_events`、`security.sqlite` 与本次容器运行日志；④ 中 S1 只出现在输入类字段与输入派生的列名（原话、执行参数、尝试参数、SQL、`next_step` 的参数回显、列名），不出现在错误文本与可核对块 |
| SC-06 | 每类入口各一次：`tools/call`、协议消息、通知、GET／SSE（含至少 3 帧）、批量信封被拒、缓冲读取超限、上游超时、客户端在响应前断开：另含主体解析失败与请求体读取中断各一例；每个 HTTP 入口恰好一条投影，SSE 帧不单独成行，类别可区分，准入拒绝行带操作 ID；以客户端发送清单与入口账本为 oracle 逐键比对，无漏、无重；另含 `ledger.admit` 失败的 POST 与 SSE 各一例，行带操作 ID |
| SC-07 | 投影写入专用故障点注入 N 次失败：查数响应全部成功、问询预算正常；当前健康显示最近 15 分钟 N 次；窗口结算后对账漏记键与注入清单逐键相等；手动补记后这些键计入「仅补元数据」，不计入完整。暂停投影调度使游标落后：窗口保持 `pending`，恢复后结算。在「响应已交给传输层、投影未写」的专用停点杀掉进程：重启后对账检出该键为漏记。用终态写入故障点让一个入口无终态而连接已关闭：窗口结算后该键计入缺终态，交付终态 `unknown`（`no_terminal`）。保持一条 SSE 长连跨越两个窗口：较早窗口为 `pending`（原因 `in_flight`），关闭后结算。把一个问询回填到保留截止之前并清理：对账不把它算作漏记、不补回；准入拒绝的投影写入失败一例：该入口同时计入漏记与缺终态，补记后交付终态为 `unknown`（`no_terminal`） |
| SC-08 | 按 §2.3 逐行各一例：正常调用 `delivered`；客户端在发送前与发送中断开分别为 `failed` 且原因码各自正确；准备失败故障点为 `failed` 且原因码为实际值；SSE 中途关闭为 `failed`（`subscription_closed_before_finish`）；响应前重启为 `interrupted`；在途与投影游标落后为 `pending`；准入拒绝为 `unknown`（`admission_direct_write`），重启后仍为该值且不计缺终态；改造前行为 `unknown`（`legacy`）；先写终态后写投影与先写投影后写终态两种顺序显示一致；客户端独立记录的收到响应清单与 `delivered` 分开核对 |
| SC-09 | 隔离副本中把问询与调用的时间列回填到 364／365／366 天：最后活动早于 365 天的问询连同其调用、阶段记录、来源行、问询 ID 映射一起删除，跨截止点的问询整体保留；未关联调用按自身时间删除；会话访问未被误删；指向已删前序的追问保留悬挂引用；清理与新调用交错进行时，新调用不挂到正在删除的问询；一次性迁移在 30 天规模副本上分批完成：每批锁等待 ≤ 500 ms、总耗时 ≤ 10 分钟，中断后重启续跑完成且服务恢复就绪，期间并行纯 MCP 问数全部成交；任一条件不满足为 FAIL；§2.4 每张表按其到期时钟删除，`inquiry_serial_meta` 不变，清理后新问询的数字 ID 大于原高水位；`security.sqlite` 行数不因清理减少 |
| SC-10 | 规模种子按样本峰值日速率生成覆盖 365 天的义务表数据：义务表无一行因容量上限被提前删除；调低 `trace_events` 上限使其触顶，按最旧先清、受保护旧 trace 仍可读，维护日志记被淘汰的时间区间与条数；对应义务字段在调用流水中仍完整 |
| SC-11 | 导出不变：用改前镜像写入并冻结的旧行，固定导出时间，改前与改后导出的调用 CSV（含续页）与问询 CSV 文件体哈希相同，续页游标行为相同；改后新写入的行只断言列集合与分页契约不变；文件名只断言命名模式 |
| SC-12 | 按 Plan「性能对比口径」，`lucy_query` 工具级 p95 不劣于改前 5%；投影写入积压（故障点延迟写入）期间 ≥ 30 次问数全部成交 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：不受审计影响；报告面：不涉及 | 问数面：投影仍异步，不新增门禁，工具级 p95 在改前 5% 以内。报告面：未触碰（Live Report 不经 MCP 投影路径） | P1·问数面 ＝／P1·报告面 ＝ | 问数面：SC-07、SC-12；报告面：Live Report 路由不经本条 | — |
| P2 治理方 | 语义口径面：失败查询无 SQL、不知道返回了哪些列；权限授权面：被拒调用只有拒绝码 | 语义口径面：完整入参、SQL 三字段与列结构可查。权限授权面：被拒调用有完整入参与拒绝类别，ACL 行为不变 | P2·语义口径面 ↑／P2·权限授权面 ↑ | 语义口径面：SC-01–SC-04；权限授权面：SC-03 | — |
| P3 运维方 | 运行观察面：写入失败重启即不可见、送达全为未知、孤儿问询干扰；交付运维面：升级不涉及审计迁移 | 运行观察面：当前健康、逐项对账、交付终态、一致清理。交付运维面：一次性孤儿迁移增加升级耗时；审计库增长为 MB/日级 | P3·运行观察面 ↑／P3·交付运维面 ↓ | 运行观察面：SC-06–SC-10；交付运维面：SC-09 | 迁移分批、断点可续，SC-09 规定单批锁等待、总耗时与中断恢复的接受条件，并行问数不中断；升级说明写明规模副本实测耗时 |
| P4 管理层 | 口径质量面与业务结果面：不直接使用调用流水 | 未触碰：用量指标口径与对外结果不在本条改动（见 REQ-0218 D16） | P4·口径质量面 ＝／P4·业务结果面 ＝ | 指标计算不读本条新增字段；导出不变（SC-11） | — |

触发最差口径：P3·交付运维面判为下降，补偿路径挂 SC-09。

## 6. 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 生效后最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。投影仍异步；不新增拒绝路径；迁移期间问数照常（SC-09） |
| 2 | 若增加拒绝／门禁，逃生路径是否可执行并纳入必做 UAT？ | 不增加门禁。投影写入失败不拒绝响应（SC-07） |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。SC-05 验证不留数，SC-06 验证不漏不重；SC-07、SC-09、SC-12 验证问数主路径 |
| 4 | 是否避免把宿主缺席记成用例前置 BLOCKED？ | 全部用例在本机隔离 Docker 上用纯 MCP 脚本与故障点执行；需测试基建授权的夹具在 Plan 中单列 |

## 7. 导航

不增删改一级分组、二级菜单项或页内分页 Tab，不触发导航 IA 独立确认。

## 8. 待决策

| 编号 | 问题 | 起草默认 | 影响 |
|---|---|---|---|
| O1 | 谁能读取完整入参、SQL 与原话（API、页面、CSV、证据包统一） | **已裁决（2026-12-09）**：沿用访问日志现有读权限，不另设权限点 | §2.1、REQ-0220 D10 |
| O2 | `trace_events` 上限 | **已裁决（2026-12-09）**：保持现有上限，触顶按最旧先清并披露淘汰区间与条数 | D12、SC-10 |
| O3 | 入参与 SQL 单份上限 | **定稿（2026-12-09）**：入参 64 KiB、SQL 256 KiB | D7 |
| O4 | 迁移与对账的批量参数 | **定稿（2026-12-09）**：每批 ≤ 1,000 行；结算等待 15 分钟 | D4、D13 |
| O5 | 输入中的取值（可能由用户或 Agent 从先前结果带回）是否原样保留 | **已裁决（2026-12-09）**：原样保留，只承诺不留查询结果；查看权限见 O1 | §2.1、SC-05 |

## 交互合同豁免

- 原因：本条只改 MCP Proxy 的记录、对账与清理，不改变用户可见 WebUI 表面，导出文件不变；页面展示归 REQ-0220。
- 不改变：访问日志、调用监控、运行状态页面的布局、按钮、筛选、文案与下载文件。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 英文 | 中文主术语 | 禁用 | 说明 |
|---|---|---|---|
| SQL Record | SQL 留痕 | SQL 结果、执行状态（混用） | 三字段：SQL 文本与缺失原因／是否发往数据库／执行结果 |
| Output Summary | 输出摘要 | 返回内容、结果数据 | 按「不留数」白名单记录的输出结构信息，不含数据值 |
| Delivery Outcome | 交付终态 | 送达状态（已用于现有 `delivery_status` 四值）、发送结果、客户端已收到 | 已交给传输层／失败／中断／待定／未知；读取时由入口账本与安全操作投影得出；「已交给传输层」不代表客户端确认 |
| Audit Completeness | 记录完整性 | 审计健康（混用）、数据完整性 | 按入口事件逐项对账得出的漏记、重复、迟到、缺终态与仅补元数据 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-09 | 初稿（S1） |
| v0.2 | 2026-12-09 | 按 Codex 对抗评审第 1 轮修订：逐字段留存（R1-01）；账本与投影分层（R1-05）；365 天义务（R1-06）；事实校正（R1-11）；SQL 三字段（R1-12）；截断包装（R1-13）；逐项对账（R1-14）；唯一清理负责方（R1-15）；导出（R1-16、R1-24）；夹具（R1-21） |
| v0.3 | 2026-12-09 | 按 Codex 对抗评审第 2 轮修订：「不留数」改为字段白名单，外部错误文本一律替换，输入取值原样保留列为待决策 O5，哨兵覆盖二次问询与驱动错误（R2-01）；对账单位改为入口事件，批量、GET／SSE、通知分类成行（R2-07）；送达读取安全操作投影，客户端断开为 `failed`（R2-08）；不新增 `security.sqlite` 写入，当前健康用 15 分钟窗口，对账复用安全投影并区分待定与仅补元数据（R2-09）；路径观察矩阵与发出时记录尝试（R2-10）；以问询为单位清理、悬挂引用与淘汰区间披露（R2-11）；去掉新增导出头，导出不变（R2-17）；画像按标准子面重填（R2-16）；时间列回填代替时钟回拨（R2-15）第 3 轮事实更正：安全操作投影位于审计库、以操作 ID 为键（R3-03）。 |
| v0.4 | 2026-12-09 | 按 Codex 对抗评审第 3 轮与委托人裁决修订：O1／O2／O5 已裁决（输入原样保留、查看权限沿用访问日志、`trace_events` 上限不变并披露）；旧列 `generated_sql`、`error_detail` 按同一规则写入，哨兵覆盖 API、CSV 与证据包（R3-01）；对账全集取账本 HTTP 入口、排除 SSE 帧，结算看游标与在途，只存汇总与缺口键，到期删除不算漏记（R3-03、R3-07、R3-10、R3-17）；新读数改名「交付终态」并给出映射，不动现有「送达状态」（R3-07、R3-12）；`sql_sent` 只认数据库侧证据，Hive 授权放行不算发库，尝试在传输边界记录（R3-09）；保留截止与归属活动的关系、清理与归属不交错（R3-10）；SC-09 写明升级接受条件（R3-15）；SC-11 限定冻结旧行（R3-16）。第 4 轮复核后就地修正：「可核验块」统一为术语标准的「可核对块」（R4-14） |
| v1.0 | 2026-12-09 | 定稿（S2，委托人明示确认，授权代理定义第 4 轮 P0 修法）：准入拒绝在直接写响应处带操作 ID，交付终态 `unknown`（`admission_direct_write`），不改提交门位置（R4-03）；`sql_text` 只取 KTX 编译回显的固定位置，`next_step` 只记 Lucy 生成的结构，可核对块逐字段重建，各出口按 Plan 步骤 0 盘点，旧行保持现状（R4-04）；在途只认新增的进程内存活集合，缺终态记 `unknown`（`no_terminal`），未结算窗口记原因（R3-07、R4-08）；保留截止逐入口判断（R4-06）；Hive 以 `ExecuteStatement` 应答判发库（R4-07）；交付终态原因码取实际值（R4-07）；SC-03 分列三项判据（R4-11）；O3、O4 定稿 |
| v1.1 | 2026-12-09 | 按提交 `ca2f9cd0` 后对抗审阅的核实结论修订（待委托人重新确认）：直接写出分支补 `ledger.admit` 失败与请求体超限，写明投影丢失时的降级口径，不在 `security.sqlite` 新增写入（审阅 P0-3）；新增 §2.4 逐表保留矩阵，`inquiry_serial_meta` 永不删除，`security.sqlite` 不在清理范围（P0-4）；Hive 上报只针对目标语句并按 Thrift 服务端状态判定（P1-1）；输出摘要为准备的响应，以交付终态为准（P1-2）；SQL 观察点按工具锁定（P1-3） |
| v1.1-S3 | 2026-12-09 | 委托人明示定稿并授权进入 S3（目标列车 v0.45.0）；合同正文仍为 v1.1 |
| v1.2 | 2026-12-09 | 开发期静态盘点（Plan 步骤 0 ④，`inbox/20261209-r19-static-audit-inventory.md`）发现 §2.4 逐表矩阵漏列审计库 21 张表；委托人授权补矩阵。补齐会话访问、全局状态单行表、实际表名、`auth_failure_log`、非问询表、`notification_outbox`、`ops_*` 与其他表，新增覆盖声明（43 张全部出现，「保持现状」表不得被清理触碰）；不新增任何到期承诺。未经 Codex 复审 |
| v1.2-A | 2026-12-10 | 新增附录 A：锁定 Plan 步骤 0 ⑥（EP 出口清单）与步骤 0 ①②（KTX 0.16.0 失败回显与 SQL 观察点）的静态结论。**只增附录，不改合同条款、状态行与验收**；活体复现 NOT RUN；未经 Codex 复审。证据：[`inbox/20261210-ior-step0-ep-inventory.md`](../../inbox/20261210-ior-step0-ep-inventory.md) |
| v1.2-S5 | 2026-12-10 | 委托人裁决：0.41 功能 UAT 通过即 S5。出口收为 SC-01／04／08／10／11。SC-02／03／05／06／07／09／12 定版 v0.45.0 实现。证据为缩小范围跑次 narrow-2。≠ 可上线 |

## 附录 A：Plan 步骤 0 锁定结论（EP 与 SC-03）

> 状态：静态盘点结论，基于 HEAD `fb3206ad` 读出面源码与镜像内 `@kaelio/ktx@0.16.0` 源码；隔离栈活体复现 **NOT RUN**，由 UAT `IOR-03`／`IOR-05` 复核。与 Plan 步骤 0 ①②⑥ 对应；不改动 D1–D14、§2.1–§2.4 与 SC-01–SC-12。

### A.1 EP：读出面与可带出结果值的成员（IOR-05 断言对象）

| 读出面 | 实际成员中的自由文本类字段 |
|---|---|
| 列表 API `GET /api/admin/audit`（显式映射，非整行透传） | `errorDetail`、`decisionReason`、`generatedSql`、`queryPreview`、`argsSummary` |
| 问询详情 API `…/turns/:turnId`（显式列清单） | `errorDetail`、`generatedSql`、`argsSummary`、`decisionReason` |
| v1 调用 CSV（`/export`、问询包 `calls.csv`、v1 证据包 `access_log.csv`，66 列） | `error_detail`、`call_result_summary`（读取时由 `error_detail`／`decision_reason` 派生）、`generated_sql`、`decision_reason`、`query_preview`、`args_summary` |
| v2 调用 CSV（`/export-v2`、v2 证据包 `calls-v2.csv`，约 48 列，**不含** `generated_sql`／`error_detail`） | `decision_reason`、`null_reason`、`error_category`、`rejection_fingerprint`（HMAC） |
| v1 证据包（`export-pack`） | v1 调用 CSV 全部＋`audit_maintenance_log.reason`（人工填写原因） |
| v2 证据包（`export-pack-v2`） | v2 调用 CSV＋`turns.csv` 的 `问询摘要`（输入派生）＋`spans.csv` 的 `reason_param`；其余文件为结构、哈希、计数 |
| 阶段记录（`spans.csv`；`GET /api/admin/trace/events`） | `reason_param`、`session_recover.reason`（固定码）；`trace_events.metadata_json`（入参摘要，输入类）、`policy_decision_json.reason`（≤256 字符，Lucy 授权原因）、`evidence_events.metadata_json`（Lucy 原因、物理表名、行列计数） |

分档：**A 档（外部文本，须写入闸门）**＝`error_detail` 与其读取时派生的 `call_result_summary`；**B 档（Lucy 自有，须哨兵验证未被上游文本污染）**＝`decision_reason`、`compiler_reason`、`reason_param`、`policy_decision_json.reason`、`null_reason`、`error_category`；**C 档（输入类，§2.1 原样保留，不是泄漏）**＝`generated_sql`、`query_preview`、`args_summary`、`问询摘要`、`trace_events.metadata_json`。结果行单元格没有任何读出面存储或输出。

要点：

1. 本条新增列（`args_exec`、`attempts`、`sql_text`、`sql_*`、`av_*` 等）**当前没有任何读出面输出**；REQ-0220 在 API、页面或导出中输出它们时，必须同批回补本表并扩 IOR-05 的 EP 清单。
2. 改造前旧行不回写，上表 A 档字段在旧行保持原文（仅凭据掩码），按 D11 在页面标注「改造前记录」；IOR-05 对新行断言替换，对旧行只断言不扩散。
3. 阶段记录的 `access_trace_span.attrs_json` 经白名单（`local_handler` 不含 `detail`），不构成外部文本出口。
4. 登记既有不一致（不在本条修）：`GET …/v2/export-metadata` 声明列含 `generated_sql`／`error_detail`，与实际 v2 导出列不一致；EP 以实际导出列为准。对账视图（`admin/reconciliation.ts`）是否整体带出 `errorDetail` 待 Plan 步骤 4 核实并补哨兵。

### A.2 `sql_text` 观察点（D8，步骤 0 ②）

- KTX 版本前缀 `0.16.`，`lucy_query`、`lucy_certified_route`、`lucy_report_template`（KTX 路径）：锁定 `result.structuredContent.sql`，取 KTX 原始响应；`result.sql` 在该版本不产生，文本块 `.sql` 仅是同值副本，不作取值位置。结果行为 `rows: unknown[][]`，名为 `sql` 的数据列不会形成顶层 `sql` 键。
- `lucy_explain_query`：由 Lucy 本地服务（权限与行权限诊断），**不经 KTX 编译**，非 Hive 路径无 `sql_text`，记缺失原因；§2.2 表中该行「KTX 编译结果」与此不符，以本附录为准（待委托人择机订正正文）。
- 其他 KTX 版本：未锁定，须重做并扩 `KTX_SQL_POSITION_TABLE`。

### A.3 SC-03 数据库执行失败：KTX 是否返回 SQL

**结论：否（KTX 0.16.0，静态源码证据）。** 执行失败时 `queryExecutor.execute` 抛错，经 `throwClassifiedQueryError` 统一为 `KtxQueryError(message)`，再由 `registerParsedTool` 转成 `{content:[{type:"text",text:<错误信息>}], isError:true}`，**无 `structuredContent`、无 `sql` 键**。故该例 `sql_text` 为空，缺失原因记 `upstream_no_sql`，不由 Lucy 补造（符合 D8 与 Plan 风险表）。

连带结论：编译期输入拒绝与数据库执行失败在 0.16.0 下同为 `isError` 加纯文本，**没有机器可读的数据库错误判别位**；生产路径在无 DBL 证据时 `sql_sent`、`sql_exec` 取 `unknown`（与 D8「没有数据库侧证据时取 `unknown`」一致），仅隔离栈以数据库语句日志为 oracle 核对。驱动错误文本是否内嵌 SQL 因驱动而异，一律按外部文本替换，不作 SQL 来源。活体复现一例须在 IOR-03 隔离栈完成。

详见 [`inbox/20261210-ior-step0-ep-inventory.md`](../../inbox/20261210-ior-step0-ep-inventory.md)（含逐面行号与对 R19 静态盘点的三处更正）。
