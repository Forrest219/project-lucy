# REQ-0219 Plan 步骤 0 EP 出口清单（IOR-05／R0）与 SC-03 KTX 失败回显结论

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0219 Plan 步骤 0 EP 出口清单（IOR-05／R0）与 SC-03 KTX 失败回显结论 |
| 文档类型 | Review / Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude（Builder 子代理，只读盘点＋文档落盘） |
| 委托人 | xingchen |
| 基于材料 | worktree `.worktrees/inquiry-trace`（分支 `feat/0.45-inquiry-trace`）HEAD `fb3206ad` 的读出面源码（`webui/server/admin/audit.ts`、`admin/audit-export-v2.ts`、`admin/audit-trace-export.ts`、`admin/reconciliation.ts`、`trace/evidence.ts`、`proxy/audit.ts`、`proxy/audit-privacy.ts`、`proxy/audit-trace-span.ts`、`audit/query-artifact-capture.ts`、`webui/src/lib/audit-call-storyline.ts`）；Spec v1.2 D8／D11／§2.1／§2.2；Plan 步骤 0；`inbox/20261209-r19-static-audit-inventory.md`（主仓库，步骤 0 ④⑤⑥ 静态部分）；镜像 `project-lucy:demo` 内捆绑 `@kaelio/ktx@0.16.0` 的 `dist` 源码（只读解包，未启动容器服务、未触碰任何数据卷） |
| 适用范围 | 锁定 Plan 步骤 0 ⑥（EP：API／CSV／两代证据包／阶段记录读出字段成员）与步骤 0 ① 的静态结论，供 UAT `IOR-05`（SC-05）与 `IOR-R0` 引用 |
| 输出位置 | `inbox/20261210-ior-step0-ep-inventory.md`（Spec 附录 A 为结论指针） |

## 0. 结论摘要

1. **EP 共 9 个读出面、其中 8 个带自由文本或可含外部文本的成员**；真正可能带出结果值的成员只有三类：`error_detail`（及由它在读取时派生的 `call_result_summary`）、`generated_sql`（输入类，由观察点限定）、`decision_reason`／`reason_param`（Lucy 自有，需哨兵验证）。其余成员是结构、计数、哈希、时间或输入派生。详见 §3。
2. **SC-03「数据库执行失败」：KTX 0.16.0 不返回 SQL（结论：否）**。依据是 KTX 源码：执行失败只回 `{content:[{type:"text",text:<错误信息>}],isError:true}`，无 `structuredContent`，无 `sql` 键（§5）。**活体复现未做（NOT RUN）**——本条未启动隔离栈；静态证据可复核，活体一例留给 UAT `IOR-03`。
3. **修正 R19 静态盘点三处**（§4）：列表 API 与问询详情是显式映射，不是 `SELECT *` 透传；v2 导出元数据声明列与实际导出列是两份不同名单；阶段记录 `attrs_json` 白名单不含 `detail`，没有 R19 所称「无脱敏」风险。
4. `lucy_explain_query` 在 Lucy 本地服务，不经 KTX 编译，Spec §2.2 表中「KTX 编译结果」与代码不符（§5.3），只记录、不改 §2.2。

## 1. 现状基线（避免与实现进度混淆）

- 写入时闸门已在 HEAD：`proxy/audit.ts` 写行前对 `error_detail`、`sql_missing_reason`、`attempts[].reason` 调 `sanitizeAuditDiagnosticText`，只放行「Lucy 固定码」形态，其余替换为 `[external_text bytes=N sha256=H]` 并置 `error_detail_replaced=1`（`proxy/audit-privacy.ts:500-535`）。`decision_reason`、`compiler_reason` 不过闸（视为 Lucy 自有，注释写明）。
- **改造前的旧行不回写**，在所有出口保持现状；因此 EP 的「新行／旧行」要分列：新行靠写入闸门，旧行靠既有读取脱敏（`redactJsonString`／`redactText`，只掩码凭据形态，不替换外部文本）。
- `generated_sql` 仍原样写入（`proxy/audit.ts:1538` `generatedSql: entry.generatedSql ?? null`），按 Spec §2.1 属输入类，只由观察点限定来源（§5）。
- 新增列 `args_exec`、`attempts`、`sql_text`、`sql_missing_reason`、`sql_sent`、`sql_exec`、`error_detail_replaced`、`av_sources_json`、`av_caliber_ref_json`、`av_cutoff_status`、`operation_id`、`ingress_kind`、`direct_write` 已在 `access_log` 写入语句中，**但没有任何一个读出面输出它们**（§2 逐面核对）。此事实即 Plan 步骤 6「新增字段不进 CSV」的现状基线；REQ-0220 将来若在 API／页面输出它们，必须同批回补本 EP。

## 2. 读出面逐项（EP 清单）

约定：路径省略 `webui/server/`；行号为 HEAD `fb3206ad`。「可含自由文本」＝成员不是枚举、计数、哈希、时间、ID 之一。

### E1 列表 API `GET /api/admin/audit`

- 入口：`admin/audit.ts:4530`；`SELECT * FROM access_log`（`:4551`）后**显式映射**为 `entries[]`（`:4592-4660`），不是整行透传。
- 成员（自由文本类）：`errorDetail`（`redactJsonString`）、`decisionReason`、`generatedSql`、`queryPreview`、`argsSummary`（`redactSensitive`）、`tables`、`skillUri` 等标识类。
- 不输出新增列（见 §1）。`authFailureEntries` 的 `reason` 为 Lucy 固定码。

### E2 问询详情 API `GET /api/admin/audit/turns/:turnId`

- 入口：`admin/audit.ts:5141`；两个分支（`inf_` 推断、`conversation_turns`）都用**显式列清单**查询 `access_log`（`:5224-5226`、`:5288-5290`），经 `mapAccessLogRow`（`:5160-5197`）。
- 成员：`argsSummary`、`errorDetail`（`redactJsonString`）、`generatedSql`、`decisionReason`，另有计数／耗时／`tables`。
- 另：`questionSummary`、`evidence`（推断问询证据 JSON）来自 `inferred_turns`／`conversation_turns`，是输入派生，不含结果。

### E3 v1 调用 CSV（`GET /api/admin/audit/export`，及问询包 `calls.csv`、v1 证据包 `access_log.csv`）

- 入口：`admin/audit.ts:4755`（导出）、`:5107`（`export-inquiry-pack` → `calls.csv`）、`:4795`（`export-pack` → `access_log.csv`）；全部由 `renderAccessLogCsv`（`:1731`）按固定表头 `ACCESS_LOG_CSV_HEADERS`（`:1155`，66 列）渲染，**新列默认不进**。
- 自由文本成员：`call_result_summary`（`buildCallStoryLine`：失败时取 `error_detail` 首行至 160 字符，拒绝时取 `decision_reason`，成功只含行数）、`error_detail`、`generated_sql`、`decision_reason`、`query_preview`、`args_summary`、`tables`、`call_intent`。
- 注意 `call_result_summary` 是**读取时派生**，不是存储列：其泄漏面等于 `error_detail`／`decision_reason`，不是独立面（`webui/src/lib/audit-call-storyline.ts:215-245`）。

### E4 v2 调用 CSV（`GET /api/admin/audit/export-v2`；v2 证据包 `calls-v2.csv`）

- 入口：`admin/audit.ts:5684`、`:5780` → `admin/audit-export-v2.ts` `HEADERS_V2`（`:246`，约 48 列）。
- 实际导出**不含** `generated_sql`、`error_detail`、`args_summary`、`query_preview`、`call_result_summary`。
- 自由文本成员：仅 `decision_reason`、`null_reason`、`error_category`、`rejection_fingerprint`（HMAC）、`reported_role`、`observed_role_ids`、`inferred_client`。
- 元数据声明（`GET …/v2/export-metadata`，`admin/audit.ts:3739-3911`，`ACCESS_LOG_CSV_HEADERS_V2`）是另一份名单，**包含** `generated_sql`、`error_detail` 等，与实际导出不一致（§4 F2）。

### E5 v1 证据包 `GET /api/admin/audit/export-pack`

- 入口：`admin/audit.ts:4795-4990`。成员文件：`access_log.csv`（＝E3）、`access_log_sources.csv`（9 列，来源标识与物理表）、`permission_snapshots.jsonl`（6 列，角色与能力解析）、`auth_failure_log.csv`（9 列，`reason` 为 Lucy 固定码）、`audit_maintenance_log.jsonl`（12 列，`reason` 为运维人填写的原因，`before_digest`／`after_digest` 为摘要）、`manifest`。
- 自由文本成员：E3 的全部，加 `audit_maintenance_log.reason`（人工文本，非结果）。

### E6 v2 证据包 `GET /api/admin/audit/export-pack-v2`

- 入口：`admin/audit-export-v2.ts:925-1010`。成员文件：`calls-v2.csv`（＝E4）、`turns.csv`（`TURN_CSV_HEADERS`，26 列，`:3299`，含 `问询摘要`，输入派生）、`access_log_sources.csv`（10 列）、`permission_snapshots.csv`、`spans.csv`（＝E8）、`linked_handshake_rows.jsonl`（6 列，握手行，条件输出）、`manifest.json`。
- 自由文本成员：E4 ＋ E8 ＋ `问询摘要`。**不含** `generated_sql`／`error_detail`。

### E7 问询 CSV 与问询包

- `GET /api/admin/audit/turns/export`（`admin/audit.ts:5089`）：`TURN_CSV_HEADERS`，自由文本只有 `问询摘要`（输入派生）。
- `export-inquiry-pack`（`:5107`）：`turns.csv`＋`calls.csv`（＝E3）。

### E8 阶段记录读出

- `spans.csv`（`admin/audit-trace-export.ts:18-22`，16 列）：来自 `access_trace_span`。`attrs_json` 由 `sanitizeSpanAttrs` 白名单（`proxy/audit-trace-span.ts:128-145`）：按阶段限定键，字符串截 64 字节，总长 ≤ 1024 字节。自由文本成员只有 `reason_param`（`redactReasonParam(decisionReason)`）与 `session_recover.reason`（固定码集合 `handshake_threw` 等，`proxy/mcp-proxy.ts:664-709`）。
- `GET /api/admin/trace/events`（`admin/audit.ts:5379` → `trace/evidence.ts:395` `listTraceEvents`）：返回 `trace_events` 与 `evidence_events` 全列。成员：`metadata_json`（调用 trace 的值为入参摘要 `argsSummary`，输入类，经 `sanitizeMetadata`：键 ≤ 64、字符串 ≤ 4096 字符、凭据形态掩码）、`policy_decision_json.reason`（≤ 256 字符，Lucy 授权原因）、`evidence_events.metadata_json`（`reason`、`matchedRule`、`physicalTable`、行数／列数／字节数）、`result_snapshot_hash`（只含计数的哈希）。`trace/evidence.ts:150-163` 另有黑名单键（`raw_result_row` 等）拒写。

### E9 对账视图（非读出面，登记以防遗漏）

- `admin/reconciliation.ts` 的 `ReconciliationUnit`／问询对账单位带 `errorDetail`、`decisionReason`（`:107-108`、`:476`、`:935`），用于推导主状态；`admin/audit-reconciliation-routes.ts` 的三条 GET（`:636`、`:734`、`:867`）经 `buildInquiryReconciliation` 输出，**响应是否整体带出 `errorDetail` 本条未逐字段核对**。归入「待核实」：Plan 步骤 4 实施对账读出时，须对该面补哨兵。

## 3. 可带出结果值的字段成员（IOR-05 断言对象）

按「值从哪里来」分三档。**A 档＝需要写入闸门守卫的外部文本；B 档＝Lucy 自有文本，需哨兵验证不被上游文本污染；C 档＝输入类，按 §2.1 原样保留，不是泄漏。**

| 档 | 字段成员 | 出现的出口 | 新行现状 | 旧行现状 | IOR-05 断言 |
|---|---|---|---|---|---|
| A | `error_detail` | E1、E2、E3、E5、E7（`calls.csv`）；E9 待核 | 写入闸门：非 Lucy 固定码替换为 `[external_text …]`，`error_detail_replaced=1` | 原文，仅 `redactJsonString` 掩码凭据；可能含上游响应摘录、驱动错误（`mcp-proxy` 缓冲／透传两路径写入 `JSON.stringify(parsed.error ?? result.content)`，截 500 字） | ②③⑥ 中 S1、S2 不出现；旧行按「改造前记录」标注 |
| A | `call_result_summary`（读取时派生） | E3、E5、E7 | 等于新行 `error_detail` 首行 ≤ 160 字符 → 占位或固定码 | 旧行原文首行 | 与 `error_detail` 同断言，不另设夹具 |
| A | `next_step`、`answer_verifiability`（新增输出摘要） | **无任何读出面输出**（只在响应体与新增 `av_*` 列） | 白名单重建后入 `av_*`；不进 EP | — | 记作「EP 未输出」；REQ-0220 接入时回补 |
| B | `decision_reason`、`compiler_reason`、`reason_param`、`policy_decision_json.reason`、`null_reason`、`error_category` | E1、E2、E3、E4、E5、E6、E8、`trace/events` | 不过写入闸门（Lucy 内部生成） | 同 | 上游文本从不写入这些列：用 S2 注入上游错误与自带 `next_step`，断言它们不含 S2 |
| B | `attempts[].reason`、`sql_missing_reason` | **无读出面输出** | 已过闸门 | — | 同「EP 未输出」 |
| C | `generated_sql`、`sql_text`、`query_preview`、`args_summary`、`args_exec`、`attempts[].args`、`问询摘要`、`trace_events.metadata_json` | E1、E2、E3、E5、E7、E8；`sql_text`／`args_exec`／`attempts` 无出口 | 原样保留（输入类） | 同 | ④ 中 S1 只准出现在这些位置；①②③⑤⑥ 不准 |
| — | 列名与类型、行数、字节数、`response_row_count` | E1、E2、E3、E4 | 结构，不是值 | 同 | 列名按 §2.1 属输入派生，不断言为泄漏 |

结果行单元格、`rows` 数据：**没有任何读出面存储或输出**（`access_log` 无此列；`trace/evidence.ts` 黑名单拒写 `raw_result_row`；`result_snapshot_hash` 只摘要行数）。S1 若出现在 EP 中，唯一合法来源是 C 档输入回显。

## 4. 对 R19 静态盘点的三处更正

| 编号 | R19 原述 | 复核事实（HEAD `fb3206ad`） | 影响 |
|---|---|---|---|
| F1 | 列表 API 与问询详情 `SELECT *`，「新列自动出现」 | 两者都是显式映射／显式列清单（`admin/audit.ts:4592-4660`、`:5224`、`:5288`、`:5160-5197`）；新列不会自动出现 | 「新增字段不进 CSV」守卫须同时对列表 API、问询详情做字段白名单快照；但风险比 R19 所述低 |
| F2 | v2 导出需核对两份名单一致 | 不一致：实际导出列＝`HEADERS_V2`（`audit-export-v2.ts:246`，无 `generated_sql`／`error_detail`）；`v2/export-metadata` 声明列＝`ACCESS_LOG_CSV_HEADERS_V2`（`admin/audit.ts:3739`，含 `generated_sql`／`error_detail`） | EP 以**实际导出列**为准；元数据与实际列不符属既有问题，只登记，不在本条修（REQ-0219 D14 导出不变） |
| F3 | `access_trace_span.attrs_json` 含 `detail: errorDetail`，无脱敏 | `local_handler` 白名单不含 `detail`（`proxy/audit-trace-span.ts:107`），`sanitizeSpanAttrs` 丢弃非白名单键；`mcp-proxy.ts:8010` 传入的 `detail` 不会落库 | 阶段记录的外部文本面只剩 `reason_param`、`session_recover.reason` |

## 5. SC-03：KTX 返回 SQL？（步骤 0 ①②）

**证据来源**：镜像 `project-lucy:demo` 内 `@kaelio/ktx` **0.16.0**（`Dockerfile` `ARG KTX_VERSION=0.16.0`，`LUCY_BUNDLED_KTX_VERSION`），只读解包 `dist/`，检视下列文件。**未做活体复现（NOT RUN）**。

### 5.1 成功路径：`sl_query` 回显位置

- `dist/context/mcp/context-tools.js:212-224`：`slQueryOutputSchema` 含可选 `sql`。
- `:379-392` `projectSlQueryResult`：只有请求 `include:["sql"]` 时才附 `sql: result.sql`（Lucy 的 `lucyQueryUpstreamArgs` 强制注入 `include:["sql"]`，`audit/query-artifact-capture.ts:282-289` `mergeIncludeSql`）。
- `:346-354` `jsonToolResult`：返回 `{content:[{type:"text",text:JSON.stringify(structured)}], structuredContent: structured}`，**文本块是 `structuredContent` 的同内容副本**。
- 结果行是 `rows: unknown[][]`（数组的数组，无键），列名在 `headers: string[]`：因此名为 `sql` 的**数据列**不会形成顶层 `sql` 键，SC-05 ⑤ 在 0.16.0 下结构上不会被误取。
- **锁定位置**（`lucy_query`、`lucy_certified_route`、`lucy_report_template` 的 KTX 路径，KTX 版本前缀 `0.16.`）：`result.structuredContent.sql`，取 **KTX 原始响应**（不取 Lucy 加工后的对外响应）。`result.sql` 在 0.16.0 从不产生；文本块 `.sql` 是同一值的副本，按 D8「其他位置一律不取」不作取值位置，只可作交叉校验。

### 5.2 失败路径：数据库执行失败是否带 SQL

链路（均在 `dist/`）：

1. `context/sl/local-query.js:93-103`：`options.queryExecutor.execute({... sql: response.sql ...})` 抛错，**异常向上抛出，不返回 `sql`**。
2. `context/mcp/local-project-ports.js:155-168`：`catch → throwClassifiedQueryError(error)`；`:25-35` 把驱动／上游拒绝统一改成 `new KtxQueryError(error.message, {cause})`。**编译期输入拒绝（`KtxDaemonComputeError.inputRejected`）也是同一个 `KtxQueryError`**。
3. `context/mcp/context-tools.js:426-449` `registerParsedTool`：`catch → jsonErrorToolResult(formatToolError(error))`；`:394-399` 返回 `{content:[{type:"text",text:<error.message>}], isError:true}`，**无 `structuredContent`**。

**结论（KTX 0.16.0）：数据库执行失败时 KTX 不返回 SQL——答「否」**。`generated_sql`／`sql_text` 在该行记缺失原因（`upstream_no_sql`），**不由 Lucy 补造**（Plan 风险表已预置此口径）。

**对 §2.2 的含义（需在 Plan 步骤 3 实施前确认，非本条修改）**：

- 失败响应只有一段纯文本，没有机器可读的「数据库错误」标记；编译拒绝与数据库执行失败都变成 `isError:true`＋错误文本。因此 Spec §2.2 `lucy_query` 行的「明示数据库错误为 `yes`／`failed`」在 0.16.0 下**没有可信判别位**。除非引入对错误文本的启发式（不建议）或以隔离栈数据库语句日志为外部 oracle，生产路径应记 `sql_sent=unknown`、`sql_exec=unknown`。这与 Spec §2.2「没有数据库侧证据时取 `unknown`」一致，不需要改合同，只需 IOR-03 的期望值按此写。
- 驱动错误文本是否内嵌 SQL 片段取决于驱动，**未知**；该文本属外部文本，一律走闸门替换，不作为 SQL 来源。

### 5.3 其他工具（静态）

| 工具 | 观察 | 对 `sql_text` 的含义 |
|---|---|---|
| `lucy_explain_query` | Lucy 本地服务（`proxy/mcp-proxy.ts:2747-2800` `lucyExplainQuery` 只做权限与行权限诊断；`:8144-8170` 先试 Hive 分流，不经 KTX `sl_query`） | 非 Hive：无 KTX 编译回显，`sql_text` 记缺失原因；与 Spec §2.2 表「KTX 编译结果」不符（登记，不改 §2.2） |
| `lucy_certified_route`／`lucy_report_template` | `forwardAuthorizedLucyQuery` 发 `sl_query`（`:10875`）或走 Hive | 按实际目标取本节 5.1 或 Hive 行 |
| Hive 分流 | 子进程 `runOperation` 内 `executeStatement` 为唯一已发库点（R19 §D.3） | `sql_text`＝Lucy 发给桥的 SQL；不涉及 KTX |

## 6. 未做／不确定项

| 项 | 状态 | 说明 |
|---|---|---|
| 步骤 0 ① 活体复现（物理表已删） | **NOT RUN** | 本条限只读盘点与文档落盘；本机 `lucy-demo` 为现网数据卷，Plan 授权边界要求隔离 compose 项目与卷，未执行。静态结论可复核；IOR-03 活体一例须在隔离栈上用 DBL 与上游响应观测复核 |
| 步骤 0 ③ 送达状态全为 `unknown` 的原因 | 本条不覆盖 | 归 R19 §E，需样本库 |
| E9 对账视图是否整体带出 `errorDetail` | 待核实 | 见 §2 E9 |
| 驱动错误文本是否内嵌 SQL | 未知 | 驱动相关；一律按外部文本替换 |
| 其余 KTX 版本 | 未覆盖 | 只锁 `0.16.` 前缀；换版须重做 §5 并扩 `KTX_SQL_POSITION_TABLE` |

## 7. 对实现与 UAT 的落点

- `webui/server/audit/query-artifact-capture.ts` 的 `KTX_SQL_POSITION_TABLE`（`:122-134`）当前为空表、所有工具返回 `position_not_verified`；本清单给出可填值 `lucy_query／lucy_certified_route／lucy_report_template: { "0.16.": "structuredContent.sql" }`，`lucy_explain_query: { "": "unavailable" }`。**本条不改运行代码**（未获本任务授权），由后续 Task 实施。
- IOR-05 的 EP 断言范围＝§2 九个面里 E1–E8 的 §3 A、B 档成员，加 E9 待核项；C 档只按 ④ 断言「只准出现在输入位置」。
- IOR-03 数据库执行失败一例的期望：`sql_text` 为空且缺失原因 `upstream_no_sql`；`sql_sent`／`sql_exec` 在无 DBL 证据时 `unknown`；有 DBL 时按 §2.2 对照。
