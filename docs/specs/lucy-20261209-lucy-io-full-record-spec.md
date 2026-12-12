# Lucy 输入输出完整留痕 Spec（完整入参、全路径 SQL、输出摘要、交付终态与对账）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 输入输出完整留痕 Spec |
| 文档类型 / 版本 | Spec / v1.3.1（文档补件；v1.3 原行为与 SC-01–SC-22 不变） |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | 委托人 2026-12-09 原则「Lucy 自己的 input 和 output 应记尽记」与决策「只留 SQL 等记录，不留数」「热库 365 天」；[基线证据记录](../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)；`webui/server/proxy/mcp-proxy.ts`（`recordAudit`、`recordMcpTrace`、上游失败分类、缓冲读取超限、认证路由与报表模板的 `forwardAuthorizedLucyQuery`、Hive 分流 `resolveAndMaybeServeHiveTool`）、`admission.ts`、`ingress-registry.ts`、`audit.ts`、`audit-privacy.ts`、`audit-write-health.ts`、`question-experience.ts`（空结果下一步提示）、`webui/server/security/response-commit.ts`、`ledger.ts`、`projector.ts`、`webui/server/admin/audit.ts`、`audit-inquiry-serial.ts`、`webui/server/trace/evidence.ts`、`scripts/uat/seed-scale-audit-rows.mjs` 源码审计；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | Lucy MCP Proxy 每个入口请求的输入（入参、发往上游的参数）与输出（SQL、返回给 Agent 的结果摘要、错误、交付终态）的留痕、对账、保留与清理 |
| 与既有 Spec 的关系 | 补齐 [Trace Span Ledger Spec](lucy-20261116-trace-span-ledger-spec.md) 明确不承诺的「每个请求都有一行」；入口账本、响应提交屏障与安全操作投影沿用现状；热冷分层仍归 [REQ-0136](../backlog/entries/REQ-0136-audit-trace-async-writer-and-tiering.md)；导出行为不变，不改 [导出规模守卫 Spec](lucy-20261115-audit-export-scale-and-equivalence-guard-spec.md)；不改 [审计证据主链 A1](lucy-20261129-audit-evidence-chain-a1-spec.md) 证据包合同；本条是全部审计表保留与清理的唯一负责方（含 REQ-0218 新增的问询列），也是「不留数」字段边界的唯一出处 |
| 姊妹条目 | [REQ-0218 问询原文与追问采集](lucy-20261209-inquiry-question-capture-spec.md)；[REQ-0220 访问日志问询追踪升级](lucy-20261209-audit-inquiry-trace-upgrade-spec.md) |
| 输出位置 | `docs/specs/lucy-20261209-lucy-io-full-record-spec.md` |
| 本次优化计划版本 | v0.45.0（仅本次新增后继设计；既有基础范围保留 v0.43.0） |
| 后继设计增量计划版本 | v0.45.0（仅 SC-23–SC-26 未授权后继提案；不随本批迁车） |
| 后继设计增量批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人授权补齐 Spec 套件至可交付开发；本次只补语义、执行包与验收准备，不改代码／脚本、不构建镜像、不执行 UAT、不新增运行授权；原已授权范围及 0.41 历史证据保持，SC-23–SC-26 仍为 v0.45.0 未授权后继提案 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5（0.41 功能范围，2026-12-10，[narrow-2](../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md) **PASS WITH FINDINGS**，[收口记录](../reviews/2026-12-10-req0219-s5-closure.md)）＋ v1.3 超时自查与上游缺证回退（含 O6）已于 2026-12-11 终稿确权并授权合入 `lucy-v0.41`（SC-13–SC-22 隔离 UAT 待跑）。2026-12-12 委托人计划将未完成范围迁入 v0.43.0；既有 S5 仅覆盖 0.41 限定范围。≠ 可上线 |
| 关联需求 | [REQ-0219](../backlog/entries/REQ-0219-lucy-io-full-record.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261209-lucy-io-full-record-plan.md) |
| 测试台 | [UAT-SUITE-LUCY-IO-FULL-RECORD](../qa/uat/suites/lucy-io-full-record/suite.md) |
| v0.43.0 独立结果槽 | `IOR-v043`＝**NOT RUN**（同一 Suite 的独立槽，严格 `--profile v043`）；必做 IOR-R0／01–22，含原 0.41 子集回归、SC-10 峰值与 SC-11 Base 全文哈希补证；不覆盖或改写 0.41 narrow PASS WITH FINDINGS／S5 |
| 目标版本 | 当前未完成范围 `v0.43.0`（2026-12-12 委托人计划迁入，见 [v0.43.0 范围单](../releases/v0.43.0-scope.md)）；0.41 限定范围已收口 |

### 版本列车计划（2026-12-12）

委托人计划将本条未完成范围与 REQ-0218／REQ-0220 一起迁入 `v0.43.0`：包括 SC-02／03／05／06／07／09／12 的剩余实现与验收、SC-13–SC-22 的隔离 UAT，以及 SC-10 峰值与 SC-11 Base 实机全文哈希补证。2026-12-10 的 0.41 限定范围 S5、2026-12-11 v1.3 已授权合入 `lucy-v0.41` 的事实保持不变；本次迁车不扩大 S5，不改变开发授权或 UAT 结论，也不新增功能授权或导航授权。`v0.42.0` 范围尚未定稿，本次登记不构成随 0.42 交付的主张。

### v0.43.0 开发交接与验收准备（文档补件）

完整出口为 IOR-R0／01–22，包含旧 0.41 子集在最终候选上的回归；历史 narrow 结果仍只证明当时限定范围。SC-10 按样本峰值约 2,900 调用／日生成 365 天义务记录并核验关联表，SC-11 对冻结旧行的调用 CSV 全部续页及问询 CSV 做 Base 全文哈希，SC-12 每侧至少 100 次成功调用加积压期间至少 30 次成交；SC-18／22 复用最终启用诊断的同一候选。缺任一必做臂不得通过，也不得沿用旧 runner 的 IOR-12 固定 SKIPPED 或 `--accept-frozen-guard` 替代实机 Base。

拟交付入口、严格 case 集合／退出码、逐臂编排、独立 oracle、基建差集、隔离 `obtained` 注入与候选 manifest 以 [suite](../qa/uat/suites/lucy-io-full-record/suite.md)／[fixtures-ior.md「v0.43.0 可执行验收包」](../qa/uat/suites/lucy-io-full-record/fixtures-ior.md#v0430-可执行验收包拟交付未实现) 为执行规格。它们是待开发交付物；不能把命令设计当成脚本已存在。运行前机器 `check` 核对已生成准备文件、严格集合、镜像／夹具指纹、oracle 生成能力及适用授权，按 fixtures 区分结构／哈希错误（exit 2）与能力／环境 BLOCKED（exit 3），不能退回旧 narrow 跑次冒充全量。

准备与运行分为两阶段：声明式 prepare-manifest 只冻结输入／隔离目标／适用授权与生成配方，允许镜像、夹具及 Base 样本尚未产生；新 wrapper 的 `prepare-baseline` 取得实际 build／seed／oracle／Base 工件后冻结 resolved-run-manifest。`check/run` 只接受 resolved 的准备工件、候选采样／回执生成能力和输出槽，不要求候选性能、积压样本、实际回执或轮次已存在。未来运行事实在 append-only `evidence-index.jsonl` 引用 resolved SHA，禁止回写冻结 manifest；这些运行证据在相应 SC 裁决时仍为必做。

本次仅整理原 SC 的辅助断言与执行准备，不新增 SC-01–SC-22 行为，不修改既有访问权限或 O6 的无生产上传边界；SC-23–SC-26 保持 v0.45.0 后继未授权。本次没有实施 runner、故障点或 UAT。

## 闭口层级

- 层级：功能合同
- 本条承诺：每个写入入口账本的请求恰好有一条调用流水投影；投影按「不留数」字段边界记录 Lucy 的入参、实际发往上游的参数与各次尝试、SQL 的可得性、发送与执行情况、返回给 Agent 的输出摘要；交付终态在读取时由现有入口账本与安全操作投影得出；漏记、重复、迟到、缺终态与仅补元数据可按入口事件逐项对账；承担 365 天义务的记录不因容量上限提前淘汰，辅助记录提前淘汰时披露淘汰区间与条数；清理以问询为单位一致执行且可续。v1.2／v1.3 增补：按调用链路 ID 取得超时触发、取消观测、数据库终态、有效时间限制、尝试关联与运行时快照，以及上游取证能力／候选关联／缺证回退；不能观测的事实明确披露缺失，不以推测归责；首版不承诺生产态补证 `obtained`（O6）。
- 本条出口：0.41 功能 UAT 已收口 SC-01、SC-04、SC-08、SC-10、SC-11（IOR-R0／01／04／08／10／11）；v1.3 增补 SC-13–SC-22 已授权合入 `lucy-v0.41`（隔离 UAT 待执行）；测试台 `UAT-SUITE-LUCY-IO-FULL-RECORD`。
- 不在本条出口：已收口的 0.41 出口不包含 SC-02 超长 SQL、SC-03 全路径 SQL、SC-05 不留数、SC-06 入口故障、SC-07 在途与小时结算、SC-09 迁移、SC-12 性能（2026-12-10 原定 v0.45.0，2026-12-12 委托人计划迁入 **v0.43.0**，不扩大既有 S5）。另：用户原始问题与追问的采集（归 REQ-0218）；页面上的完整性、导出续页与字段展示（归 REQ-0220）；结果数据值的任何存储；认证失败与来源校验拒绝的请求（未进入入口账本，仍由现有拒绝记录记录）；SSE 单帧的逐帧留痕；批量 JSON-RPC 的逐消息留痕（现状直接拒绝）；审计同步写入；进程崩溃时未投影内容的补回；热冷分层（归 REQ-0136）；导出格式改动；修改 KTX 上游源码；可上线。SC-10 的约 2,900 次/日峰值与 SC-11 的 Base 实机全文哈希不在已收口出口，随 v0.43.0 剩余项再验。
- 上线关系：本条收口不表示可上线

### v1.2／v1.3 增补授权与范围

2026-12-10 委托人授权更新本 Spec，补齐超时自查与缺证回退；2026-12-11 已明示终稿确权并授权将增补合入 `lucy-v0.41`。原范围与增补开发授权均保持有效；当前未完成范围按 2026-12-12 计划迁入 v0.43.0，既有 0.41 限定范围 S5 不变。

2026-12-10 委托人针对「上游缺证后的排障出口」与「无查询编号时的关联回退」两条评审意见，授权优化 Spec 套件；形成 v1.3 的 D21–D23、§2.5.6–§2.5.8 与 SC-19–SC-22。2026-12-11 委托人明示终稿确权（替代 Codex 终审；含 O6），同日另发增补实施授权并授权合入 `lucy-v0.41`；SC-13–SC-22 隔离 UAT 仍待执行。终稿确权与开发授权是两道独立事实，本条已分别获得，不再把旧的待授权句当作现值。

新增出口是 Lucy 自己可观察的超时／取消事实、尝试关联、配置与运行时快照，以及既有审计读口可取得的结构化诊断。原话采集仍归 REQ-0218，页面呈现仍归 REQ-0220，公开 MCP 错误／恢复回执仍沿用 REQ-0236；本条不新增工具、错误信封、导航或 CSV 列。不改变超时阈值、重试、取消传播和健康探测策略，不自动补发查询、执行 KILL、抓取数据库 Profile 或重建索引；不修改 KTX 源码。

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

v1.2 起因：[hezhou 六张历史失败原表的只读复现](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-hezhou-history-replay/report.md)。本地 270 条 hezhou 问询没有原话，失败审计缺原日期；六表同形态补入日期后 5 成功、1 返回 Timeout。不能据此推断容量根因、取消方或版本收益。该事实作为增补设计输入，不构成 SC-13–SC-18 的 UAT 证据。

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
| D15 | 超时事实分轴 | 超时触发、收到的错误、取消发起／传播／确认、数据库执行结果分别记录；只有外部 Timeout 文本时不推断数据库层或取消方，见 §2.5 |
| D16 | 时间限制与耗时 | 按实际尝试记录生效值、作用范围、配置来源、触发时间与本地单调耗时；未知的客户端／数据库配置不填默认猜值；阶段记录与总耗时分开，见 §2.5 |
| D17 | 查询与尝试关联 | 沿用调用链路 ID、入口操作 ID；每次外发尝试独立编号，记录可得的数据库 Query ID／操作句柄引用及证据来源；缺失可解释；同参指纹与 SQL 指纹分列，见 §2.5 |
| D18 | 运行时与证据完整性 | 记录调用所在进程的版本、实例、启动代次与当时生命周期快照；结束或缺失状态有原因；不能用事后健康证明故障时健康，见 §2.5 |
| D19 | 自查读模型 | 同权限的既有调用详情读口提供 `timeout_diagnostics`，沿用调用链路 ID 查询／关联；包含证据引用、缺口与固定下一步码，不自动探库、不改页面或 CSV |
| D20 | 采集成本与留存 | 诊断摘要和尝试事件是 D12 义务字段，不能只放辅助 trace 文件；白名单、写入、读取与清理一起接入，有限记录且不改变主路径，见 §2.5 |
| D21 | 上游取证能力清单 | 按实际执行路径、驱动与版本登记编号／日志／状态读口的能力、验证来源、权限及留存边界；未核实保持未知，不以连接名称推断后端或以产品文档当现场验证，见 §2.5.6 |
| D22 | 无编号的候选关联 | 以目标、时间语义、账号和可信 SQL 为检索条件，区分已证关联、单候选、多候选、未命中与不可比较；候选不得补写为原调用数据库终态，见 §2.5.7 |
| D23 | 分级回退与退出 | 先完成本地事实摘要，再按能力生成编号检索、候选检索或本地证据回退的只读补证任务；缺证有原因、执行方、期限和停止条件，不因上游不可得阻断问数；首版不承诺生产态 `obtained`（O6），见 §2.5.8 |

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

### 2.5 超时自查合同（D15–D20，v1.2；纳入 v1.3）

#### 2.5.1 诊断单位与事实边界

诊断附着在 D1 的一次入口及 D6 的各次尝试上；同一问询、同一 JSON-RPC request ID、会话恢复和客户端重试不能互相冒充。调用详情返回版本化 `timeout_diagnostics`：`schema_version=1`、`observed_error`、`attempts`、`runtime`、`completeness`、`next_actions`。非超时的正常请求也记录关联、有效时间限制、耗时与终态，才能做同口径成功对照。

每条观测含 `event_id`、入口操作 ID、`trace_id`、`attempt_id`（入口级事件为 null）、`observer`、`occurred_at`、相对本尝试起点的 `elapsed_ms`（无起点为 null）与 `evidence_ref`。`observer` 只表示记录者；不等于根因责任方。跨进程时间只作关联，耗时用本进程单调时钟计算；不能相减不同主机时钟后宣称耗时或因果先后。

| 轴 | 必记字段／枚举 | 判定边界 |
|---|---|---|
| 收到的错误 | `observed_error.kind=timeout_reported/cancelled_reported/connection_failed/other/none`；`reported_by=client/lucy/ktx/hive_bridge/database/unknown`；可验证的固定错误码、HTTP／RPC 状态、`evidence_ref` | KTX 返回纯文本 Timeout 仅证明从 KTX 收到超时报错；即使文本长得像数据库错误，`origin_layer=unknown`。外部文本仍按 D11 只存长度与哈希 |
| 本地触发 | `triggers[]`：`kind=timeout/client_disconnect/protocol_cancel/lifecycle_stop`、`origin_layer=client_transport/lucy_proxy/ktx/hive_bridge/database/unknown`、`reason_code`、`deadline_ref`、时间与证据引用 | 本地定时器触发只能证明本地截止；客户端断连不等于主动取消，也不等于知道客户端配置的 timeout。可信驱动／协议的结构化错误才可证明数据库层触发；只有文本则保持 unknown |
| 取消动作 | `cancel_events[]`：`initiator=client/lucy/ktx/database/unknown`、`action=protocol_cancel/close_connection/cancel_operation/other`、`target`、`state=requested/sent/acknowledged/failed/unknown`、时间与证据引用 | 已关闭 HTTP 连接不得记为数据库取消确认。收到取消 RPC 的应答仅证明 RPC 接收；只有明确的数据库操作终态才能确认目标查询已取消。没有观察到取消动作不等于无人取消 |
| 数据库终态 | `database_outcome=success/failed/cancelled/not_executed/unknown`、证据来源与缺失原因 | 与 D8 `sql_sent/sql_exec` 及 D5 交付终态分别记录。请求已发出而等待超时，数据库结果无证据则 unknown；从上游收到错误响应并不自动证明数据库执行失败。保留既有列语义，不以本字段重算或覆盖它们 |

`observed_error`、触发事件和取消事件可以同时存在；不能用“最后一个事件覆盖前因”。先出现客户端断连，后看到数据库错误时保留两条观测。上游结构化事实与本地事件冲突时保留来源、标 `completeness.conflicts`，不猜唯一责任方。

#### 2.5.2 时间限制与阶段耗时

每次尝试保存当时**实际生效**的 `deadlines[]`，每项为 `deadline_id`、`owner`、`kind`、`limit_ms`、`scope`、`config_source`、`known`、`missing_reason`、`started_at`、`deadline_at`（不适用或不可得为 null）、`fired_at`。

- `kind` 闭集：`request_wall_clock`、`upstream_inactivity`、`upstream_hard_deadline`、`database_statement`、`client_declared`、`other`。inactivity 是可续的空闲限制，不能用请求起点加 limit 冒充实际截止；只有定时器可证明时记具体 `deadline_at`。`scope` 指定入口／尝试／连接，不能混算。
- `config_source` 只允许固定配置键或 `default/runtime_override/client_declared/driver_observed/unknown`，不存环境变量全集、连接串或凭据。客户端自报配置只标 declared，不当作实测；数据库阈值只从既有可见结构化配置／回执获得，不为记录日志每次追加配置查询。
- `limit_ms=null` 且 `known=false` 表示未知；不能把本地默认值当远端配置。健康版本、配置摘要变更后，新尝试重取实际本地生效值。
- 至少分列本地授权／预算、来源解析、握手、上游等待、结果读取／响应准备各阶段已有可观察耗时；不可观察的编译、数据库排队和扫描耗时记 null＋`not_exposed`。可重叠阶段不求和冒充总耗时。`total_ms` 与口径 `lucy_ingress_to_terminal` 固定；客户端总时延另标 `client_declared`，不能作同口径性能 A/B。

#### 2.5.3 关联与可重放性

- 每次尝试保存 `attempt_id`、`parent_attempt_id`／`retry_of`、`dispatch_target`、开始／外发／首字节／结束的实际可观察时间与 D6 参数引用。原值未知时不从相邻请求临时文件复用；返回必须匹配本次 request ID，无法匹配则记 `response_mismatch`，不能算该题成功或失败。
- `database_operation` 保存 `id_kind=query_id/operation_handle_reference`、`id`、`provider`、`evidence_ref`、`availability=available/not_exposed/not_observed/not_applicable`。非秘密查询编号可原样保存；可复用的 Hive 操作句柄不原样入库，只保留非可复用引用／摘要，关联实际句柄的采集 oracle 留在隔离测试。无接口能力就记缺失，禁止从 SQL 哈希、日志时间或其他请求拼造 Query ID。
- 仅从 Lucy 适配层／既有驱动或 KTX 已公开响应取得编号。KTX 未暴露时合同接受 `not_exposed`；不因此改 KTX 源码、向 SQL 注入注释或每次自动探查数据库。该缺口作为诊断结果输出。
- `request_fingerprint`＝D7 凭据掩码后规范化执行参数＋工具名的 SHA-256，并带 `fingerprint_version`、是否截断与原始字节数；计算在截断之前完成。哈希字段不开放超出现有完整参数读权限的独立查询。`sql_fingerprint` 仅对 D8 可信 SQL 计算。比较结果区分 `same_parameters`、`different_parameters`、`not_comparable`；过滤值和数组次序保留语义，缺原参数／不同指纹版本则 not_comparable。
- 参数相同不代表运行环境或数据相同。对照还要分列 Lucy／KTX 版本、权限／语义代次的已有摘要、时间限制和运行时采样时间；缺失明确披露。不得由“失败后成功”直接推断修复收益、缓存效果或上游容量根因。自查只展示／复制已授权参数；本条不提供执行或自动重放动作。

#### 2.5.4 运行时快照与完整性

`runtime` 保存调用所在进程的 `instance_id`、`boot_generation`／启动时间、Lucy 版本／Git SHA、已知 KTX 版本和已观测的执行层代次；每项带来源与采样时间。开始与结束的生命周期状态只取已有本地状态；缺失为 unknown。不能因为请求收到 Timeout 就标服务宕机，也不能用后续成功或进程启动记录反推故障时没有短暂中断。

进程骤停沿用 D4／D5 的入口账本与恢复：只能恢复账本已知字段，未落定的时间线、SQL、Query ID 和进程退出原因不得补造。已有生命周期／健康记录可通过带时间窗的引用关联；无观测则缺失，不在问数热路径新增探针或外部 Profile 拉取。`unknown` 数据库终态不触发自动重试。

`completeness` 逐字段记缺口原因：`legacy/not_exposed/not_observed/interrupted/oversize/write_failed/response_mismatch/conflicting_evidence`。未升级的旧行读为 `legacy`，不得返回空数组暗示“一切正常”；字段缺失不是权限拒绝或数据库未执行的证据。

#### 2.5.5 自查输出、持久化与边界

1. 现有同权限调用详情读口按 access_log ID 或已有 trace 过滤找到原记录，输出 `timeout_diagnostics`；一次入口的各次尝试明确分列，不能把不同请求 JSON-RPC ID 相同当关联依据。纯 MCP 排障人员可由已授权日志查询或审计读接口取得这些记录，不要求 WebUI 宿主，也不强制新增 Ops 工具。没有该读权限时按既有 ACL 拒绝，不向问数身份泄露其他请求。
2. `next_actions` 只含固定码：`inspect_lucy_deadline/inspect_client_disconnect/lookup_database_operation/collect_upstream_evidence/compare_request_fingerprint/inspect_runtime_events` 及对应本记录证据引用。`collect_upstream_evidence` 必须按 §2.5.8 展开为有渠道、参数、执行方、缺口与停止条件的补证任务；无可执行渠道则直接给本地证据回退结论，不循环建议同一动作。未知来源时不显示猜测性归责或“立即重试”。公开 MCP 错误回执不在本次增补范围；沿用原恢复机制。
3. 诊断摘要、取消最新已证状态、有效时间限制和关联信息与调用流水投影一起异步持久化，受 D12／D13 的 365 天义务和整组清理约束。阶段 attrs 白名单、存储 schema、读取映射同时接入；不只写入 `trace_events`，不改变 32-span 既有限额或现有 attrs 字节上限。阶段仅存允许的小摘要与诊断引用，完整时间线存义务投影，不能塞入 attrs 后被截掉。错误、客户端断连和早退也经过 D1／D2 一入口一行与缺口对账。
4. 每次尝试的诊断时间线最多 32 条、时间限制最多 8 项、诊断体最多 32 KiB（不含已有参数／SQL）；保留首次触发、取消最新状态、数据库最后已证终态和缺口摘要，重复事件合并计数。超出记录 `truncated`、丢弃事件数与时间范围；不可把裁掉的阶段记为零耗时。摘要仍超限时保留固定标识与 `oversize` 缺口；诊断失败不改变业务响应。不得因此新增同步磁盘写入、数据库探测、阻塞重试或新拒绝门槛。
5. 结构化错误码只取固定允许字段／枚举、固定格式 SQLSTATE／驱动码等可信位置，实施步骤 0 锁定各路径白名单、编号语法与长度上限及观察点；不符合编号语法的外部字符串记 not_exposed，不按编号原样留存。不能把任意外部 text 解析后换名塞进诊断字段，仍遵守 §2.1；凭据、结果行和单元格不得进入日志。新字段按既有同权限详情 API 读取，不改变 CSV 列与证据包合同；所有已有出口继续遵守 D11。

#### 2.5.6 上游取证能力清单（D21）

实施步骤 0 交付版本化能力清单及每条已验证路径的操作说明；清单可由独立的只读接入检查／运维核验产生，不在每次问数中自动核验。既有诊断详情引用不可变的能力快照；快照不是业务查询准入条件，缺失、失效或读取失败不得拒绝正常查询。能力快照与诊断记录同权限、同 D12／D13 留存清理，不新增公共配置或导航入口。

每条清单必须包含：`capability_id/version`、逻辑连接与实际 `dispatch_target`、可证的 `provider/driver/version`、采样时间、配置摘要引用、`verification=verified/declared/not_verified`、验证者／证据引用；`query_identifier`、`operation_status`、`audit_table`、`audit_file`、`operation_log`、`profile` 各渠道独立记录 `availability=available/unsupported/disabled/forbidden/temporarily_unavailable/not_verified`、固定操作说明引用、最小读取权限、执行方角色、只读检索方法及可证的留存边界。未核实的保留时长／最早时间为 unknown；系统支持日志，不等于本实例启用或本账号可读。能力条目变更、驱动／版本／执行目标／相关授权改变后标 `needs_recheck`，旧快照保留。每次补证仍记录实际访问结果，历史 available 不是本次必然可用的证明。

路径核验至少区分：

| 路径 | 能力核验重点 | 不得默认的前提 |
|---|---|---|
| KTX → mysql 驱动 → Doris／SelectDB 等 | KTX 实际回显哪些编号／错误结构；数据库侧审计表与审计文件分别是否可读；编号／时间字段格式与版本 | 连接名带 Hive 就使用 HiveServer2 日志；有审计文件就一定有可查询审计表；Doris 文档中的能力等于当前 SelectDB 实例具备 |
| Lucy Hive 桥 → HiveServer2 | 操作句柄安全引用、可观察状态、操作日志是否启用、驱动是否暴露日志／查询编号、会话关闭后是否仍可查 | 驱动内部有操作对象就有可导出的 Query ID；存在操作日志就有读取权限或仍在留存期内 |
| 其他／后端尚未确认 | 记录已知传输目标及缺口，选本地回退；步骤 0 对实际覆盖连接另作版本化说明 | 把 mysql 协议或错误文本当作已证明数据库产品 |

产品参考仅作核验清单来源，不写成客户环境事实：[Doris Audit Log](https://doris.apache.org/docs/admin-manual/audit-plugin/)；[HiveServer2 日志说明](https://hive.apache.org/docs/latest/user/hiveserver2-clients/)。文档版本与实际版本不匹配时以隔离栈实测／目标实例授权核验为准；未取客户日志不阻断本条产品合同验收。

#### 2.5.7 无查询编号的候选关联（D22）

`association` 与 `database_operation` 分开；字段为 `method=query_identifier/target_session_sequence/sql_time_candidate/none`、`status=confirmed/single_candidate/ambiguous/no_match/not_comparable`、`candidate_count`、`criteria`、`coverage`、证据来源与缺口。只有双端可信查询编号或经验证可唯一关联的目标会话＋操作序号等直接关联证据，才可 confirmed；单个 SQL／时间候选仍为 single_candidate，不能因只返回一条就确认。无日志、未检索不是 no_match；检索已完成且范围内确无候选才是 no_match，亦不证明数据库未执行。

无编号时的补证检索单必须带：

- 入口、trace、attempt 和逻辑连接；实际后端／集群的非秘密标识（未知则明示），非秘密执行账号或凭据主体引用，不附连接串／密码。
- 本次尝试外发与结束的 UTC 时间、原时区、本地单调耗时、可证的远端时钟偏差范围，以及日志时间字段表示开始还是结束。已知偏差上界时据此扩展候选窗；未知偏差或日志仅有无法转换的完成时间时不得自动宣称时间匹配，要求补充时间语义或停止该条候选关联。检索窗只是有限检索范围，不保证覆盖超时后才执行／落日志的请求。
- D8 实际可信 SQL 或其精确 UTF-8 SHA-256、字节数、指纹版本及 D6 参数引用。受限原文只给现有同权限人员。只有参数而无实际 SQL 时可以交付参数供上游人员排查，但本条不重编译并当作原 SQL；没有可用 SQL／目标／时间语义等必要条件时记 not_comparable，停在本地回退。超限 SQL 仍可用截断前哈希作匹配，不能只比较预览文本。
- 记录匹配算法和上游 SQL 表示是否被改写／截断。精确哈希不兼容时不偷换为模糊相等；人工扩大范围或模糊检索只产生候选，不能升级为 confirmed。多条相同 SQL、重试、并发、时钟偏差和日志延迟必须保留歧义。

候选结果只能作为追加证据，带采集者、采集时间、来源、匹配方法和有限覆盖范围；不覆盖原始观测。候选日志中的成功／取消不得直接灌入原调用的 `database_outcome`；取得直接关联证据后，派生诊断可引用追加证据并注明更新时间，原记录仍保留。Profile、错误正文和结果值不直接导入审计；只按 §2.1 和步骤 0 白名单采集固定结构化字段及证据引用。

#### 2.5.8 分级 Fallback、自查任务与退出（D23）

先无条件生成已有本地证据摘要，再决定可用补证分支；能力清单不可读时仍交付本地摘要。Fallback 是证据取得方式的降级，不是降低执行安全或自动重试；完整日志也不保证能证明资源、扫描或取消根因。

| 分支 | 进入条件／动作 | 可交付结论与退出 |
|---|---|---|
| F0 本地事实 | 所有请求；汇总本地触发、实际截止、外发、取消观测、数据库已证终态、生命周期及各字段缺口 | 已有本地事件与未知边界必须立即可读，不等待上游补证；本地投影缺失则按 D4／D5 交付账本已知项及缺口 |
| F1 编号补证 | 有可信查询编号／可验证直接关联、渠道已核验可用；运维方按说明生成只读检索任务，上游数据库运维执行或由有相应权限的排障人员执行 | 可引用真实关联日志；日志只证明返回的事实。失败时尝试另一独立已核验可用渠道（如审计表→文件），否则按是否有足够匹配条件进入 F2 或 F3 |
| F2 候选补证 | 无直接编号但 §2.5.7 必要检索条件齐全且有授权日志渠道；按目标、账号、SQL、可比较时间窗查候选 | 输出 single_candidate／ambiguous／no_match 与覆盖边界；无额外直接证据不升级 confirmed；缺条件、无权限或预算到期即 F3 |
| F3 本地证据回退 | 无可用日志渠道、补证失败／过期、关联条件不足、歧义未解或期限到达 | 交付已知事实、未知问题、缺证原因、当前分支、执行方与可选后续条件；不能只返回 unknown 或重复 collect_upstream_evidence，也不能据此关闭根因问题 |

`fallback` 读模型增加 `branch`、`reason`、能力快照引用、已知事实引用、未解问题、关联状态、`evidence_tasks` 和结构化诊断结论；缺证原因至少区分 `unsupported/not_verified/disabled/forbidden/expired/temporarily_unavailable/read_failed/no_match/ambiguous/insufficient_match_keys/clock_uncertain/collection_deadline/interrupted`。expired 只在保留边界或日志读口能证明时使用；查不到日志不能直接说已过期。配置声明、推测和候选不得列入已知事实。

每个 `evidence_task` 固定包含：任务 ID、原 trace／attempt、渠道及操作说明版本、检索参数／缺少字段、`executor=lucy_operations/upstream_operations`、所需权限、创建时间与 `deadline_at`、补证可得状态 `status`、实际失败原因、替代渠道和停止条件。未有人认领时明确 `assignee=null`，不伪装在执行。运维侧负责提供 Lucy 本地摘要；上游运维负责该系统日志／配置核验。接入能力验证是独立只读任务，未核实渠道不得伪装可直接执行；F3 列出核实渠道所需条件。

**首版 `evidence_tasks[].status` 冻结为补证可得状态，沿现代码 `EvidenceTaskStatus` 四值；不是任务执行生命周期，不新增 `receipt_availability` 字段。** 渠道能力 `capability_snapshot.channels[].availability` 与候选关联 `association.status` 仍是各自独立维度，不能互相代填。

| `status` | 首版固定语义 | 禁止推导 |
|---|---|---|
| `not_started` | 已生成检索单，当前无可消费回执；首版没有生产任务调度／上传闭环，不能声称有人在执行 | 不等于查询未执行、数据库未收到或渠道故障 |
| `not_observed` | 本次没有观察到可消费补证：默认路径为现代码 `availability=not_exposed` 且无回执；隔离受控回执也可明确报告未观察到，须附缺口／覆盖说明 | 不等于已检索无命中、日志已过期或数据库已取消；无命中属于有覆盖范围的 `association.no_match`；不能把所有无人工回执一概标此值 |
| `obtained` | 有可消费的白名单回执；首版仅用于隔离 Docker 正控，且须绑定本轮原 trace／attempt 与真实归档引用 | 外部人工归档本身不会把生产 API 推进到此值，单候选也不因此变为 confirmed |
| `unavailable` | 已有受控回执证明该次补证不可取得，具体 `reason` 与覆盖范围另列；首版按隔离负控验证 | 不等于业务失败或根因已查明，不能抹去已有观测 |

`in_progress/expired/deferred` 不属于首版 `status` 枚举；此前同段把说明中的处理阶段混作产品状态的枚举由本表取代。`expired/forbidden/read_failed/collection_deadline` 等仍是缺证／停止原因，记录在说明与回执中，不被升级为任务生命周期。未知状态不得回退成 `obtained` 或伪装正常，按缺口披露。SC-21 的辅助断言覆盖四值与上述跨维度负控，归原 SC，不新增功能编号。

首版不新增远程采集器、后台补证任务调度、证据上传接口或公共导出。详情 API **只保证**生成可执行的任务说明／检索单，并按上表输出补证可得状态：通常为 `not_started`，路径未暴露渠道证据时为 `not_observed`；**不承诺**生产态产品面把任务推进到 `obtained`（无上传／回执写入合同）。实际补证与回执由已授权排障人员在产品外受控归档（runbook／工单／隔离取证目录等）；迟到或外部归档的证据不得经本条产品 API 改写首次观测。读模型仍须正确解释：无回执 → 不得显示 `obtained`；有回执字段时仅在隔离验收通过受控注入验证（见 SC-21），不伪装生产已接通写入。产品隔离跑次必须保存完整的本地摘要、检索单、实际执行回执及最终回退结论，作为可操作性的独立验收材料。若后续要在产品内闭环 `obtained`，须另开写入面与授权，不塞进本条首版。

单轮补证说明默认 10 分钟截止，可由执行人在开始前明确延长并记录理由；轮次 ID、创建时间、截止与预算在该轮首次生成检索单时冻结，刷新详情不能重置；新轮只能由排障人员明确开启并引用上一轮停止原因。超时退出本轮 F3，迟到日志可另附新证据，不能改写首次结论。每渠道每轮最多一次主检索，瞬时失败可重试一次；各读取操作建议限时 5 秒、单页最多 100 条且不自动无限翻页。若上游接口不能约束读取成本／范围，停止产品建议的直接检索，转上游运维受控导出。达到上限标 truncated／partial，不能把有限样本的单候选当唯一查询；上游异步日志有延迟时明确未结算，不在同一轮轮询直至命中。不同渠道各一次、实际尝试和停止原因记录在回执中；不自动改权限、开启日志、提高日志级别、执行 SQL 重放／KILL 或无限重试。

最小最终结论必须逐项回答：① Lucy 是否有已证的本地超时／断连／重启事件；② 请求是否发往 KTX／Hive、SQL 是否到库（分别回答）；③ 是否观察到取消发送及数据库确认；④ 上游关联达到哪种状态；⑤ 当前能确认的失败点与不能确认的根因；⑥ 未解决的数据库终态、需要补什么、由谁补、何时停止／重新开启。可以“本地截止已证、数据库终态未知、上游日志无权限”结束本轮，不能把缺证伪装根因已查明。F0–F3、任务和能力引用采用 D20 的有界摘要／D12 义务留存与 D11 权限和不留数边界；大段上游原始日志只留受控外部引用，不进入诊断文本。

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
| SC-13 | 隔离 Docker 中分别构造：① 数据库配置触发的真实查询超时（驱动可见结构化码）；② KTX 仅返回 Timeout 文本；③ Lucy upstream inactivity；④ Lucy hard deadline；⑤ 响应提交门 deadline；⑥ 客户端在发出前／发出后断连；⑦ `notifications/cancelled`。用独立客户端、可控上游和数据库日志记录实际触发方。详情 API 的错误、触发、取消与数据库终态分轴正确；② 只能记录上游报告，origin 未知；③④⑤ 的实际生效配置、范围和时间限制与隔离配置相等，不因耗时接近而归为数据库超时；① 在当前驱动不暴露结构化来源时如实记 unknown，数据库 oracle 不能被复制成 Lucy 已观测事实 |
| SC-14 | 隔离数据库执行慢查询后断开客户端：A 臂关闭传输但数据库继续执行至成功，B 臂既有取消路径真正取消数据库操作，C 臂取消请求无确认。独立 DBL 判断实际终态，Lucy 只按可观察证据存值；A／C 无数据库应答则 database_outcome=unknown，close_connection 不得成为取消确认；B 仅在可信终态已观测时为 cancelled。另造取消 RPC 已应答但数据库仍运行的负控、断连后迟到失败应答的竞态，保留所有观测；不为验收修改产品取消策略，不执行客户库 KILL |
| SC-15 | 成功、数据库超时、会话恢复两次尝试、认证路由、模板、Hive 分流分别检查入口→trace→attempt→数据库编号关联。隔离驱动可提供 ID 的路径必须读回正确编号并与 DBL 一致；KTX／驱动未提供的路径为 not_exposed，禁止挪用相邻请求编号。Hive 可复用操作句柄只记安全引用。两并发入口复用相同 JSON-RPC ID 不串证；错配响应记 response_mismatch。相同参数规范化后指纹相同，改变日期或过滤数组语义次序则不同；缺原参数／不同指纹版本则 not_comparable；SQL 只按 D8 取得，指纹计算与独立脚本一致 |
| SC-16 | 用正常成功、超时后仍有成功请求、响应前进程终止／恢复三组验证运行时快照。版本与启动代次来自本进程／既有运行时实值；重启后旧请求仅按账本记 interrupted／缺失，不补造 SQL、时间线或 Query ID。没有故障时健康观测时不得标健康；超时不标整服务停止，事后成功不证明全过程可用。阶段耗时由单调时钟记录，加入可控墙钟偏差的独立上游后不跨主机相减；不能观察的排队／扫描耗时为 null＋not_exposed |
| SC-17 | 通过既有授权详情 API 按调用 ID／trace 查回 SC-13–SC-16 的诊断，字段、attrs 白名单与持久化一致；另一无读权身份被拒、不同 trace 不串证。外部错误 text／Query ID 字段注入 S1、S2 哨兵的负控按固定字段白名单拒绝或去值，所有出口符合 SC-05。制造 33 条事件、9 项时间限制、超过 32 KiB 诊断，检查缺口与丢弃计数，首次触发／取消最新状态／数据库最后已证终态仍保留。辅助 trace 文件淘汰后，义务诊断仍可查；旧行为 legacy；365 天整组清理诊断，无孤儿 |
| SC-18 | 诊断采集器／投影写入故障和诊断读口限时失败期间，纯 MCP 合法普通聚合与明细各至少 15 次全部成交，预算及响应不受诊断失败影响；失败记录通过原对账报告缺口，不伪装正常。独立上游调用计数证明没有额外探库、重放、取消或自动重试；API 输出 next_actions 为固定补证码。启用诊断后的候选纳入 SC-12 相同镜像 A/B 测程，不新增同步日志写入或导航，CSV 等价守卫仍通过 |
| SC-19 | 隔离 Docker 的 KTX→mysql 后端、Hive 桥及未知后端三类路径分别交付 §2.5.6 能力快照与版本化操作说明；真实开启／关闭日志、读权授予／拒绝、只有文件而无审计表、驱动不回显编号、声明但未核验各臂。独立核验说明与实际可读能力一致；不得按连接名称选 HiveServer2、把 declared 当 verified 或默认现场日志可读；变更驱动／版本／权限后标 needs_recheck，旧快照可追溯；能力读取失败时合法查询仍通过，F0 摘要仍可读 |
| SC-20 | 无 Query ID 的同 SQL 并发／重试、单候选、多候选、已检索无命中、无 SQL、缺目标／时间语义、已知与未知时钟偏差、只有完成时间、SQL 被重写或截断、延迟落日志各一例；独立上游日志清单为候选集合 oracle。输出 single_candidate／ambiguous／no_match／not_comparable 与实际有限覆盖一致；单候选不变 confirmed，无命中不变 not_executed；候选成功／取消不写入原 database_outcome。另有可信双端编号及会话＋操作序号正控，只有直接关联证据可 confirmed；不得由 Lucy 重新编译补造失败 SQL |
| SC-21 | 以隔离库实际日志与受控读取代理执行 F0→F1、F0→F2、F0→F3：日志 disabled／forbidden／已证 expired／暂不可用／read_failed、未验证、缺检索条件、歧义、截止到达全部有实际回执（回执落跑次目录／受控归档，不经生产上传接口）。执行方只按详情生成的检索单及操作说明完成，无额外口头参数；核对任务必填字段、权限、未认领 assignee=null、默认 10 分钟与延长记录、5 秒建议限时／100 条上限、每渠道一次主检索加至多一次瞬时重试。能力不支持受控读取则转上游运维，不执行无限扫描。F3 始终输出六项最小结论和可选补证条件，不循环 collect；迟到证据追加而不改首次观测，有限单候选仍不确认。**生产合同**：无回执时详情不得显示 `obtained`（应为 `not_started`／`not_observed`）。**`obtained` 正控仅隔离栈**：用测试专用受控注入把白名单回执引用写入读模型后须显示 `obtained`；该注入不得做成生产上传或默认开启 |
| SC-22 | 上游所有日志渠道不可用、能力文件缺失、诊断写入失败、数据库仍在运行四个负控期间，各跑普通聚合／合法明细各 15 次；查询全部成交，F0／F3 输出可得事实与账本缺口。独立调用计数和配置快照证明未新增热路径日志检索、后台采集器、日志开启／权限提升、查询重放、KILL 或重试；运维手工补证调用与用户查询分列。能力快照／候选摘要／任务引用越权负控和结果哨兵继续通过 SC-05／17，纳入 D12 整组留存清理及最终候选的 SC-12 性能／SC-11 导出回归；只读补证不改变业务执行策略 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：不受审计影响；报告面：不涉及 | 问数面：投影仍异步，不新增门禁，工具级 p95 在改前 5% 以内。报告面：未触碰（Live Report 不经 MCP 投影路径） | P1·问数面 ＝／P1·报告面 ＝ | 问数面：SC-07、SC-12；报告面：Live Report 路由不经本条 | — |
| P2 治理方 | 语义口径面：失败查询无 SQL、不知道返回了哪些列；权限授权面：被拒调用只有拒绝码 | 语义口径面：完整入参、SQL 三字段与列结构可查。权限授权面：被拒调用有完整入参与拒绝类别，ACL 行为不变 | P2·语义口径面 ↑／P2·权限授权面 ↑ | 语义口径面：SC-01–SC-04；权限授权面：SC-03 | — |
| P3 运维方 | 运行观察面：写入失败重启即不可见、送达全为未知、孤儿问询干扰；Timeout 缺触发层、取消确认和数据库编号；交付运维面：升级不涉及审计迁移 | 运行观察面：当前健康、逐项对账、交付终态、一致清理；按 trace 读取超时独立证据、取证能力、有限候选及可执行的缺证回退。交付运维面：一次性孤儿迁移增加升级耗时；诊断增加存储，规模耗时须实测 | P3·运行观察面 ↑／P3·交付运维面 ↓ | 运行观察面：SC-06–SC-10、SC-13–SC-21；交付运维面：SC-09、SC-17／18／22 | 迁移分批、断点可续，SC-09 规定单批锁等待、总耗时与中断恢复的接受条件，并行问数不中断；SC-17／22 验整组清理及缺证回退，SC-18／12 验成本与主路径；升级说明写明规模副本实测耗时 |
| P4 管理层 | 口径质量面与业务结果面：不直接使用调用流水 | 未触碰：用量指标口径与对外结果不在本条改动（见 REQ-0218 D16） | P4·口径质量面 ＝／P4·业务结果面 ＝ | 指标计算不读本条新增字段；导出不变（SC-11） | — |

触发最差口径：P3·交付运维面判为下降，补偿路径挂 SC-09。

## 6. 第一性原理检查

| # | 问题 | 回答 |
|---|---|---|
| 1 | 生效后最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。投影仍异步；不新增拒绝路径；迁移期间问数照常（SC-09） |
| 2 | 若增加拒绝／门禁，逃生路径是否可执行并纳入必做 UAT？ | 不增加门禁。投影写入失败不拒绝响应（SC-07） |
| 3 | 验收是否同时覆盖「约束生效」与「合法路径成交」？ | 是。SC-05／17 验证不留数与诊断权限，SC-06 验证不漏不重；SC-07、SC-09、SC-12／18 验证问数主路径；SC-13／14 验证无证据不归责、不把断连记成数据库已取消 |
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
| O6 | 首版人工补证回执如何进入产品读模型（无新增上传接口） | **已裁决（2026-12-11）**：选方案 1——首版 API 只生成检索单／任务说明；补证可得状态按 §2.5.8 四值解释，未启动通常为 `not_started`、路径未暴露证据为 `not_observed`，不因无回执泛化为已检索；**不承诺**生产态 `obtained`；正控仅隔离栈受控注入，产品内闭环写入另开 | §2.5.8、SC-21 |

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
| Timeout Diagnostics | 超时诊断记录 | 超时根因（无证据时）、自动修复 | 仅 Spec、审计数据与日志字段；分列错误来源、实际触发、取消观测、数据库终态和缺口，不新增 UI 术语或公开错误文案 |
| Cancellation Observation | 取消观测 | 断连即已取消、取消请求即取消完成 | 记录发起、发送、接收与数据库终态确认的区别；未知保留 |
| Upstream Evidence Capability | 上游取证能力 | 已有上游日志（未核实时） | 按实际执行路径核验的编号、日志、读取权限与留存边界，仅用于 Spec／审计诊断 |
| Candidate Association | 候选关联 | 唯一匹配（仅返回单候选时）、已确认原查询 | SQL、账号和有限时间窗筛出的候选，与直接编号关联分开 |
| Evidence Fallback | 缺证回退 | 根因已解决、已自动修复 | 日志不可得时交付本地事实、未知边界及有期限的补证任务；不改公开错误或导航 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.3.1 | 2026-12-12 | 文档交接补件：冻结首版补证可得状态四值；增加 IOR-v043 独立 NOT RUN 槽、完整矩阵／执行包；终审修正 prepare／resolved 两阶段，候选证据运行时追加、不回写 manifest，解除准备环。原 SC-01–22 行为、0.41 收口与运行授权保持，SC-23–26 仍为后继未授权。 |
| v0.1 | 2026-12-09 | 初稿（S1） |
| v0.2 | 2026-12-09 | 按 Codex 对抗评审第 1 轮修订：逐字段留存（R1-01）；账本与投影分层（R1-05）；365 天义务（R1-06）；事实校正（R1-11）；SQL 三字段（R1-12）；截断包装（R1-13）；逐项对账（R1-14）；唯一清理负责方（R1-15）；导出（R1-16、R1-24）；夹具（R1-21） |
| v0.3 | 2026-12-09 | 按 Codex 对抗评审第 2 轮修订：「不留数」改为字段白名单，外部错误文本一律替换，输入取值原样保留列为待决策 O5，哨兵覆盖二次问询与驱动错误（R2-01）；对账单位改为入口事件，批量、GET／SSE、通知分类成行（R2-07）；送达读取安全操作投影，客户端断开为 `failed`（R2-08）；不新增 `security.sqlite` 写入，当前健康用 15 分钟窗口，对账复用安全投影并区分待定与仅补元数据（R2-09）；路径观察矩阵与发出时记录尝试（R2-10）；以问询为单位清理、悬挂引用与淘汰区间披露（R2-11）；去掉新增导出头，导出不变（R2-17）；画像按标准子面重填（R2-16）；时间列回填代替时钟回拨（R2-15）第 3 轮事实更正：安全操作投影位于审计库、以操作 ID 为键（R3-03）。 |
| v0.4 | 2026-12-09 | 按 Codex 对抗评审第 3 轮与委托人裁决修订：O1／O2／O5 已裁决（输入原样保留、查看权限沿用访问日志、`trace_events` 上限不变并披露）；旧列 `generated_sql`、`error_detail` 按同一规则写入，哨兵覆盖 API、CSV 与证据包（R3-01）；对账全集取账本 HTTP 入口、排除 SSE 帧，结算看游标与在途，只存汇总与缺口键，到期删除不算漏记（R3-03、R3-07、R3-10、R3-17）；新读数改名「交付终态」并给出映射，不动现有「送达状态」（R3-07、R3-12）；`sql_sent` 只认数据库侧证据，Hive 授权放行不算发库，尝试在传输边界记录（R3-09）；保留截止与归属活动的关系、清理与归属不交错（R3-10）；SC-09 写明升级接受条件（R3-15）；SC-11 限定冻结旧行（R3-16）。第 4 轮复核后就地修正：「可核验块」统一为术语标准的「可核对块」（R4-14） |
| v1.0 | 2026-12-09 | 定稿（S2，委托人明示确认，授权代理定义第 4 轮 P0 修法）：准入拒绝在直接写响应处带操作 ID，交付终态 `unknown`（`admission_direct_write`），不改提交门位置（R4-03）；`sql_text` 只取 KTX 编译回显的固定位置，`next_step` 只记 Lucy 生成的结构，可核对块逐字段重建，各出口按 Plan 步骤 0 盘点，旧行保持现状（R4-04）；在途只认新增的进程内存活集合，缺终态记 `unknown`（`no_terminal`），未结算窗口记原因（R3-07、R4-08）；保留截止逐入口判断（R4-06）；Hive 以 `ExecuteStatement` 应答判发库（R4-07）；交付终态原因码取实际值（R4-07）；SC-03 分列三项判据（R4-11）；O3、O4 定稿 |
| v1.1 | 2026-12-09 | 按提交 `ca2f9cd0` 后对抗审阅的核实结论修订（待委托人重新确认）：直接写出分支补 `ledger.admit` 失败与请求体超限，写明投影丢失时的降级口径，不在 `security.sqlite` 新增写入（审阅 P0-3）；新增 §2.4 逐表保留矩阵，`inquiry_serial_meta` 永不删除，`security.sqlite` 不在清理范围（P0-4）；Hive 上报只针对目标语句并按 Thrift 服务端状态判定（P1-1）；输出摘要为准备的响应，以交付终态为准（P1-2）；SQL 观察点按工具锁定（P1-3） |
| v1.1-S3 | 2026-12-09 | 委托人明示定稿并授权进入 S3（目标列车 v0.45.0）；合同正文仍为 v1.1 |
| v1.2-draft | 2026-12-10 | 委托人授权修订 Spec 补齐超时自查。基于 hezhou 真实历史调用复现，新增 D15–D20、§2.5 与 SC-13–SC-18：触发／取消／数据库终态分轴、有效时间限制与单调耗时、尝试及数据库编号关联、同参指纹、运行时与证据缺口、既有详情读口及有界异步留存。 |
| v1.3-draft | 2026-12-10 | 按委托人授权落实两条评审意见：上游缺证出口与无编号关联回退。新增 D21–D23、§2.5.6–§2.5.8、SC-19–SC-22：逐路径取证能力、候选关联状态及停止条件、F0–F3 分级回退、补证执行方／检索单／期限／实际回执。 |
| v1.3-draft | 2026-12-11 | 终审替代审阅 P0 闭合（委托人选方案 1／O6）：首版不承诺生产态 `obtained`；详情只生成检索单；当时概述「无回执 → `not_observed`」，现值由 §2.5.8 四值表细化，不得概括所有无回执；`obtained` 正控仅隔离注入。 |
| v1.3 | 2026-12-11 | **终稿确权并授权合入 `lucy-v0.41`**（委托人明示；替代 Codex 终审）。合同正文含 v1.2／v1.3 增补与 O6，并与 `feat/0.45-inquiry-trace` 合入 `lucy-v0.41`。 |
| v1.2 | 2026-12-09 | 开发期静态盘点（Plan 步骤 0 ④，`inbox/20261209-r19-static-audit-inventory.md`）发现 §2.4 逐表矩阵漏列审计库 21 张表；委托人授权补矩阵。补齐会话访问、全局状态单行表、实际表名、`auth_failure_log`、非问询表、`notification_outbox`、`ops_*` 与其他表，新增覆盖声明（43 张全部出现，「保持现状」表不得被清理触碰）；不新增任何到期承诺。未经 Codex 复审 |
| v1.2-A | 2026-12-10 | 新增附录 A：锁定 Plan 步骤 0 ⑥（EP 出口清单）与步骤 0 ①②（KTX 0.16.0 失败回显与 SQL 观察点）的静态结论。**只增附录，不改合同条款、状态行与验收**；活体复现 NOT RUN；未经 Codex 复审。证据：[`inbox/20261210-ior-step0-ep-inventory.md`](../../inbox/20261210-ior-step0-ep-inventory.md) |
| v1.2-S5 | 2026-12-10 | 委托人裁决：0.41 功能 UAT 通过即 S5。出口收为 SC-01／04／08／10／11。SC-02／03／05／06／07／09／12 定版 v0.45.0 实现。证据为缩小范围跑次 narrow-2。≠ 可上线 |
| v1.3 迁车登记 | 2026-12-12 | 委托人计划将未完成范围迁入 v0.43.0；保留 0.41 限定范围 S5 与 v1.3 已授权合入 lucy-v0.41 的事实，SC-13–SC-22 隔离 UAT 待跑；同步清理正文旧待授权句。本次不扩大 S5，不新增功能／导航授权，不据此推定 0.42 范围。 |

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

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 既有已确权合同的未完成范围按本文件头部计划迁入 v0.43.0：SC-02／03／05／06／07／09／12 剩余实现与验收、SC-13–SC-22 隔离 UAT，以及 SC-10／SC-11 补证均沿原合同与既有授权执行。仅本节新增职责分授／敏感读取设计 SC-23–SC-26 仍为 v0.45.0 未授权后继提案，不随本批迁车、不进入 v0.43.0 原合同出口。0.41 已收口 SC-01／04／08／10／11、v1.3 已有授权和未验事实保持；本次不重复主张收口，不改变超时、重试或取消策略。

### Before / After 与四类用户故事

| Before：当前不足 | After：后续可观察行为 |
|---|---|
| 记录和超时自查已有分层合同，但“缺少证据”容易被当成数据库已取消或客户端未收到；技术人员读取完整入参、SQL 与原文的范围仍须与职责分授对齐。 | 将实际发出、执行、取消观测、准备输出与交付终态分别呈现；缺证给有界检索单与下一步。后继读取通过独立敏感范围授权，不因系统运维身份默认放出原文、完整 SQL、字面量或结果值。 |

| 核心用户 | 本条承接的故事 | 后续应取得的证据 |
|---|---|---|
| CIO | 按授权核查一次访问与变更，不把审计变成业务数据副本 | 敏感字段哨兵与拒绝对照 |
| 系统运维 | 用同一调用链确认触发层和证据缺口，避免反复重启 | 有证、无证、关联多候选分列 |
| 数据部门 Ops | 按口径与执行参数排查已知异常，不被要求猜数据库终态 | 独立期望 SQL／参数与缺证任务 |
| Explorer | 失败与合法空结果区别明确，原问题恢复后可继续 | 错误不冒充零且原身份可重试 |

### 本次增量的规范顺序

1. 已确权 O1／O5 的既有访问权限与输入保留规则不被本次文档静默改写。职责粒度敏感读为待实施的后继增量，启用须与 REQ-0251 的权限表达、迁移及正反验收共同定稿；保留现有合法排障路径。
2. 结果单元格值始终不进入新增记录、详情、导出或补证说明；技术摘要按白名单重建。输入／SQL 可能含敏感字面量，不能以“不留结果值”推导其可被所有系统运维人员读取。
3. 无查询编号或上游证据不足时保留候选关联与缺失原因，不伪造唯一因果。O6 保持首版无生产态 obtained 写入闭环，不新建远程采集器、上传面或后台补证调度。

这些要求是待定稿的后继设计；与本条已有确权／已实施范围不同的行为，须先冻结增量合同及迁移，再取得独立运行开发授权。本次不通过包名、模型指引或重启改变现有权限。

### SC 增量（尚未实施／尚未执行）

| 编号 | 可打假的正向与负向判据 | 设计验证面 |
|---|---|---|
| SC-23 | 构造结果值、输入字面量、SQL 与错误体的不同哨兵；技术摘要只出现其白名单，结果值不出现在新增存储及读出口；受控完整排障范围仍能合法读取获授记录。 | 哨兵负控＋授权正控 |
| SC-24 | 有证、上游缺证、无编号、多候选及交付未确认分别产生相应事实与下一步；不把客户端断开写成数据库已取消或未收到。 | 独立数据库事实与传输观测分列 |
| SC-25 | 按检索单在隔离夹具内完成一次缺证回退并记录实际回执；生产模型仍不得伪称 obtained，合法问数不等待补证。 | 可操作性设计与后续局部验证 |
| SC-26 | 已收口入口的字段和权限保持；后继敏感范围收窄时同时验证原合法排障补偿、同窗问数与无结果值泄露。 | 兼容对照；收窄前置 |

新增编号不倒灌为旧 S4／S5 出口或历史跑次结果；后续新增／收窄行为由其增量授权与测试台实际跑次判定。仅方法、兼容或证据要求不重开已收口业务合同。

### 最低充分夹具与验证边界

本增量局部正反语义设计默认 **lean**，小批量专属身份／状态样本，优先复用已有 named volume；需要冷启动或恢复时用独立副本，不清共享卷。原合同的规模、资源、性能和故障注入硬门槛保持，不能用 lean 代替；需要规模时按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 先 check、复用最低充分档，资源不足只调限额不重灌。

纯 MCP 验约束与同入口合法恢复；涉及既有 WebUI 可见面时另做真实前台浏览器＋即时计时，并与 API 耗时分列，不新增导航或移动端范围。本轮只修文档，不启动 Compose、不造数、不执行测试台用例；未来执行会话按治理 down 保卷。
