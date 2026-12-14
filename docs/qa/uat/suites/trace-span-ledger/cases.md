# Cases — UAT-SUITE-TRACE-LEDGER

| ID | 标题 | 层级 | 自动化指针 | 期望摘要 |
|---|---|---|---|---|
| UAT-R0 | 环境门禁 | 手工／脚本 | health＋MCP `initialize` 探针；容器 `gitSha` | demo healthy；MCP Proxy 可达；记录 `gitSha`／`gitDirty`／当前 `derivation_version` |
| UAT-TRC-01 | 健康时发送清单＝落库清单；全行 `trace_id` | MCP 全真＋SQL | Spec SC-01；E1 | 混合流量脚本产出独立发送清单；审计写入健康时落库行与清单逐类一一对应，无 missing／extra；每行 `trace_id` 非空且唯一；零行即 FAIL |
| UAT-TRC-02 | span 结构完整性 | SQL | Spec SC-02 | 恰一个根 span；全部节点可达根且无环；序号连续；枚举／白名单／`reason_code` 注册表；DB `CHECK` 存在；外键与唯一键生效且既有子表写路径不被拒 |
| UAT-TRC-03 | 同事务原子性＋合法请求结果不变 | 故障注入＋SQL | Spec SC-03；D4 | span 插入失败时行与 span 都不落库；合法请求客户端结果与注入前一致；审计写入失败计数增加；清理触发器后恢复 |
| UAT-TRC-04 | 阶段时间一致性 | SQL | Spec SC-04 | C9a–C9d 零违规（取整容差 1 ms 固定） |
| UAT-TRC-05 | 封存包含 `spans.csv`，与库对账 | HTTP＋文件 | Spec SC-05；D12 | 行数、sha256、截止序号与库一致（`ledger_seq` 经 JOIN）；`unsequenced` 单列；pending＝0 且 S 相等时两次导出规范化内容一致；前缀比较一致；既有文件的既有列逐字不变（`calls-v2.csv` 仅末尾追加 D8／P1-37 列） |
| UAT-TRC-06 | 协议、wiki 与 `tools/call` 的主状态与必有 span 集合 | SQL | Spec SC-06；E2；2026-11-22裁决 | 协议／wiki主状态与最终结果一致且非unknown；其它tools/call主状态沿v2p5-1（可unknown），但最小span集合无条件齐全；被拒＝denied＋policy_denied；旧行不变 |
| UAT-TRC-07 | 错误文本适用映射与摘要类型 | MCP＋SQL | Spec SC-07／D9；REQ-0219 D11 | 新外部body整段external_text及独立bytes/hash；Lucy自有固定码／受控文案按白名单与原局部脱敏、误伤反例；legacy不回写；原串不进入新记录/出口；digest_kind补全，hdfs/sl_query纯函数等级分列 |
| UAT-TRC-08 | `ip_source` 与 `trusted_source` 联合取值 | HTTP＋SQL | Spec SC-08；D8 | 两列存在且落账；默认、可信XFF、X-Real-IP、不可信伪造XFF、不可信伪造X-Real-IP五场景分类正确；伪造头对ACL／限流地址影响另列实测，不将修地址列为本条承诺 |
| UAT-TRC-09 | 热路径开销门槛 | 基准脚本 | Spec SC-09；O1 | `lucy_query` P95 增量 ≤ 5 ms；`initialize` P95 增量 ≤ 3 ms；合法请求成功率不降 |
| UAT-TRC-10 | trace 反查链路 | MCP＋SQL＋导出 | Spec SC-10 | 给定 `trace_id` 还原请求→阶段→结果→导出行；给定会话列出全部 trace，数量与流水行一致 |
| UAT-TRC-11 | 容量：10 万 trace 导出与对账（**必做**） | 脚本 | Spec SC-11 | 导出与对账不撞 SQLite 变量上限；`/api/livez` p99 ≤ 400 ms、max ≤ 1000 ms；索引与库体积不超 O6 预算（同跑 `UAT-SUITE-PAGE-SWEEP`） |

---

本版执行门与完整套件分别记账，见 [suite](suite.md#本版必须条件与完整套件分列)。本次文档校齐不是放宽验收：[2026-11-22裁决](../../../../reviews/2026-11-22-p136-p137-s5-closure-record.md) F-3=A已冻结仅协议／wiki强制非unknown，F-2=B允许旧scoped出口用诊断包，TRC=B保留07/08/09另期。下述原SC与未验子项仍保留，本版只按新增文档gate要求补证，不改历史runs/S5；完整R0/TRC-01～11缺项不得写整套PASS。

## UAT-R0 — 环境门禁

### 步骤

1. 从本次隔离compose解析结果读取WebUI／MCP地址与容器名，调用 `/api/health`并发 `initialize`（Bearer取自私有文件，不落盘）；不得使用默认端口误打0.42活动demo。记录项目／卷和端口映射。
2. 记录容器 `gitSha`、`gitDirty`，以及新写入行的 `derivation_version`。

### 期望

- healthy；`initialize` 200；信息写进跑次。

### 清理

无。

---

## UAT-TRC-01 — 发送清单＝落库清单；全行 `trace_id`

### 前置

UAT-R0 通过。记下当前最大 `access_log.id` 为起点 `ID0`。

### 步骤

1. 用混合流量脚本（见 fixtures）发一轮请求；**脚本在发送侧独立生成清单**。**关联键（仓库现有列，不新增）**：所有请求带 `User-Agent: lucy-uat/<test_run_id>`（落 `access_log.user_agent`，用于划出本次范围）；带 id 的请求使用唯一 JSON-RPC id `<test_run_id>-<序号>`（落 `rpc_request_id`，逐条对应）；无 id 的通知与 `ping` 按（本次 UA，方法）计数核对。Plan 步骤 0 先只读核对这两列确实被写入。覆盖类别：协议请求（`initialize`、`notifications/initialized`、`tools/list`、`ping`）、`wiki_search`、`wiki_read`、合法 `lucy_query`、ACL 拒绝、门闩拒绝、不存在的工具名。
2. **前置**：确认审计写入 pending＝0（等待后再查）。取 `access_log WHERE id > ID0 AND user_agent = 'lucy-uat/<run>'` 的行，与发送清单做**双向差集**：`missing`（发了没落库）与 `extra`（落库不在清单）。
3. `SELECT tool, COUNT(*), SUM(trace_id IS NULL) FROM access_log WHERE id > ID0 AND <属于本次> GROUP BY tool;`
4. `SELECT trace_id, COUNT(*) FROM access_log WHERE id > ID0 GROUP BY trace_id HAVING COUNT(*) > 1;`

### 期望

- 第 2 步 `missing`、`extra` 均为空；逐类落库数＝期望数；**零行落库即 FAIL**（不得空表通过）。若出现 `missing`，如实记为漏记缺口（S02 范畴）并 FAIL 本用例，**不得**以「该行不在库里所以不算」放过。
- 第 3 步 `SUM(trace_id IS NULL)` 全为 0（含 `initialize`、`tools/list`、`notifications/*`、`ping`、`wiki_*`）。
- 第 4 步结果集为空。

### 清理

无。

---

## UAT-TRC-02 — span 结构完整性

### 步骤

1. 对 UAT-TRC-01 产生的 trace 逐个检查：根 span 数＝1；`parent_span_id` 均存在于同 trace；`stage` 在 Spec §5.2 枚举内；`attrs_json` 的键均在 §5.3 白名单；`attrs.dropped` 恒为 0；span 数 ≤ 32。
2. 外键与唯一键：读取 admin 审计状态接口的 `sqlite.foreign_keys`（服务单例连接的实际值）必须为 ON，**不得**用另开 `sqlite3` 连接自查（PRAGMA 逐连接）；`access_trace_span` 无孤儿（`access_log_id` 均存在，且 `trace_id` 与所指行一致）；每个纳入行至少 1 个 span；`UNIQUE(trace_id, seq)` 无冲突；**既有子表写路径不被拒**（跑一次带来源引用的 `lucy_query`，`access_log_sources` 正常写入）。
3. 拓扑：递归查询确认每个 span 沿 `parent_span_id` 可达根且无环；`parent.seq < child.seq`；每个 trace 的 `seq` 从 1 连续无空洞。
4. 列约束：核对 `status` 值域、`duration_ms ≥ 0`、`attrs_json` 的 **UTF-8 字节数** ≤ 1024 且 `json_valid`、`derivation_version`；读表结构确认对应 `CHECK` 存在（含 `reason_code IN (17 项)`）；在测试副本库上尝试写入 1024 个中文字符的 `attrs_json` 与未登记 `reason_code`，两者都必须被 `CHECK` 拒；`reason_code` 均在 Spec §5.4 注册表内。**固定场景表**：为每类拒绝／失败各造一条真实请求（越权表→`acl_denied`；源歧义门闩→`gate_denied`；缺参→`arg_invalid`；预算耗尽→`budget_stopped`；上游错误→`upstream_error`；超时→`timeout`），断言期望 `reason_code`；命中 `unclassified` 即 FAIL。
5. `tools/call` 最小集合：对合法 `lucy_query`／`lucy_read_source`／`lucy_catalog` 各取一条，断言非拒绝请求有 `acl`(ok)＋执行方式（`upstream_call` 或 `local_handler`）＋`response_serialize`；只有根 span 即 FAIL。
6. **不在此用例构造 `truncated`**：真实流量不会触顶，该分支由 vitest 契约覆盖（31＋1、`dropped` 计算），不得把 vitest 结果写成本用例 PASS。

### 期望

- 全部满足；任何一项违规即 FAIL，并列出前 10 个反例 trace。

### 清理

无。

---

## UAT-TRC-03 — 同事务原子性＋合法请求结果不变

### 步骤

1. 记录审计写入失败计数与 `access_log`／`access_trace_span` 行数。
2. 在容器内 demo 审计库建触发器，使对 `access_trace_span` 的 INSERT 抛错（命令原样记录）。
3. 发一个合法 `lucy_query`；记录客户端 HTTP 状态与响应体、`access_log` 与 `access_trace_span` 是否新增行、失败计数。
4. `DROP TRIGGER`；再发同一个 `lucy_query`；对比客户端结果。

### 期望

- 第 3 步：`access_log` 与 `access_trace_span` 都**没有**该请求的行（无孤儿行、无孤儿 span）；**客户端结果与第 4 步（及注入前）一致**，不出现 503、不新增失败形态；审计写入失败计数增加，运行日志有对应记录。
- 第 4 步：恢复正常，行与 span 同时出现。
- 必须清理触发器；未清理即 FAIL。

### 清理

`DROP TRIGGER`；确认库内无遗留触发器。

---

## UAT-TRC-04 — 阶段时间一致性

### 步骤

1. 取 UAT-TRC-01 的所有 trace，按 Spec C9 逐项检查（取整容差固定 1 ms，写进跑次，**不得事后放宽**；根终点与行 `duration_ms` 取自同一读数，故不再需要 20 ms 级容差）：
   - C9a 每个子 span 区间落在根 span 区间内（1 ms 取整容差）。
   - C9b `|根 span.duration_ms − access_log.duration_ms| ≤ 1 ms`。
   - C9c 墙钟锚定：`|(root.started_at_ms + root.duration_ms) − ts_ms| ≤ 1 ms` 且 `|root.started_at_ms − (ts_ms − access_log.duration_ms)| ≤ 1 ms`（`v2p5-2` 行 `ts` 与根终点同一读数）；**反例**：把某 trace 全部 span 的 `started_at_ms` 整体平移一年（只在测试副本库上做），本检查必须 FAIL，否则 C9 恒真。跑次内发生时钟跳变则作废重跑。
   - 另造一个**慢序列化／发送背压**请求（如大结果集的 `lucy_read_source`），确认 C9b 仍成立（根 span 包含 `response_serialize`）。
   - C9d 串行阶段集合在同一父 span 下区间不重叠（1 ms 容差）；并行阶段（`catalog_resolve`／`skills_load`）不检查。
2. **不检查「同级 `duration_ms` 之和」**（并行阶段会合法超过总耗时）。

### 期望

- C9a–C9d 零违规；列出任何违规的前 10 个 trace。

### 清理

无。

---

## UAT-TRC-05 — 封存导出

### 步骤

1. 先按2026-11-22 F-2=B的scoped出口调用 `export-pack-v2?mode=diagnostic&confirmDiagnostic=true`；记录实际支持的协议纳入规则、固定筛选、`ledgerUpperSeq`＝S1、manifest、`exportId`。不得悄悄忽略不支持的参数；正式complete另按第6–8步的本版gate验证。
2. 校验 `spans.csv`：`wc -l`、`sha256`，与 manifest 登记一致；与库内 `access_trace_span JOIN access_log`（`access_log.ledger_seq ≤ S1`）行数一致；manifest 报出的 `unsequenced` 计数与库内 `ledger_seq IS NULL` 的所属行对应 span 数一致。导出**前**确认审计写入 pending＝0。
3. 保持账本静止并确认 pending＝0，再导一次；记录 S2。若 `S2 ≠ S1`，本次比较**作废**并重做。比较两份 `spans.csv` 的**规范化内容**（按 `trace_id, seq` 排序后逐行）；允许 `exportId`、`exportedAt`、整包字节与 manifest 不同，但版本链字段须按 S06 关联前版。
4. 发一轮新流量并待 pending＝0 后第三次导出（S3 > S1）；`S3` 包中 `ledger_seq ≤ S1` 的 `spans.csv` 行须与第一次逐行一致（前缀比较）。
5. 与改前导出对比既有文件（调用流水 CSV 等）：既有列逐字相同；`calls-v2.csv` 仅在末尾多出 `ip_source`／`trusted_source`／`rejection_fingerprint` 三列，历史行这三列为空。
6. **本版 `G-043-TRC-COMPLETE` 映射**：实际端点为 `GET /api/admin/audit/export-pack-v2`。同一获授身份、固定三键交集筛选（`from/until/userId`）准备有可证权限快照和span的非空主链，实际 `mode=complete` 须成功；包内 `manifest.json.schemaVersion=audit-export-manifest/v2`，核 `calls-v2.csv`、`turns.csv`、`spans.csv` 与文件行数／哈希。`asOf=ledgerUpperSeq`、投影／范围／组合完整键须由真实事实成立；spanCoverage与C7–C9另核，不能只看mode或combinedComplete。
7. 分别构造投影未追平、as-of／范围不可证、空选择窗，验证complete失败关闭、不出假完整zip；记录HTTP状态与实际原因码。同身份同筛选改请求 `mode=diagnostic&confirmDiagnostic=true`，须得到诚实列不足项的包或合同规定的可读失败；空窗不足项含 `empty_scope`。实际route使用camelCase确认参数；文档旧称 `confirm_diagnostic`只记录映射，不新增参数。diagnostic缺确认须拒绝；无读权身份对complete和diagnostic均不得越权。v1 `export-pack`不得充作A1正式证据。
8. 逐项记录F-02旧现象是否在当前候选复现及其A1映射，不从“已有A1”推定已修；任何偏离/超授权新修复记相关gate `BLOCKED`。原诊断包scoped出口不变，也不把本版映射结果倒填旧跑次。

### 期望

- 行数／哈希／截止序号一致；规范化内容与前缀比较一致；既有文件的既有列不变。**不要求整包字节一致。**

### 清理

删除临时导出包。

---

## UAT-TRC-06 — 协议与 wiki 主状态与必有 span 集合

### 步骤

1. 取 UAT-TRC-01 产生的协议、wiki 与 `tools/call` 行，按 Spec §6.2 表逐类核对：该类**必有 span 集合**是否齐全（SQL：每类行 `LEFT JOIN` 期望 span，列出缺失者；含已传证据的既有分支如 `resources/list`）。
2. `SELECT primary_status, error_category, COUNT(*) …` 按 `tool` 分组；核对 `unknown` 计数。
3. 构造三个场景核对映射：①上游可达的 `initialize`；②对 `wiki_search` 触发「上游失败＋本地回退成功」（见 fixtures）；③被 ACL 拒绝的调用。
4. 取升级前已有的旧行抽样：`derivation_version` 与 `primary_status`。

### 期望

- 新行：必有 span 集合**无条件**齐全（缺失即 FAIL，不得以「无凭据」豁免）；协议与 wiki 行 `primary_status` 非 `unknown` 且与最终返回结果一致（成功→`succeeded`，失败→`failed`）。
- 其它 `tools/call`：按§6.2检查非拒绝的 `acl(ok)`＋执行方式＋`response_serialize` 或被拒阶段span；主状态证据路径保持v2p5-1，入参校验失败等允许保留unknown。逐行记录实际值与原路径oracle，不把仅协议／wiki的非unknown断言套到全部业务调用。[2026-11-22 F-3=A](../../../../reviews/2026-11-22-p136-p137-s5-closure-record.md)是此校齐依据，原未验子项仍分别保留。
- 场景②：同时有 `upstream_call(error)` 与 `local_handler(wiki_fallback)`，`primary_status` 按最终返回结果。
- 场景③：`primary_status=denied`，且 `error_category=policy_denied`；**两列分别断言**，不得出现 `primary_status=policy_denied`。
- 旧行：`derivation_version=v2p5-1`，`primary_status` 与升级前相同，不回写。

### 清理

无。

---

## UAT-TRC-07 — 脱敏与摘要类型

### 步骤

1. 新外部body臂：用隔离合成连接触发真实内网IP连接错误；若合法入参可触发含sl_query的真实错误则另存该臂，不使用缺measures的本地校验错误替代。独立观测D11文本边界的原UTF-8文本，在私有合成附件计算字节数N与SHA-256 H，预期 `error_detail` **整段且仅为** `[external_text bytes=N sha256=H]`。hdfs/sl_query一旦作为新外部body出现也整段占位，不要求局部REDACTED。读取API、适用CSV与两代证据包核同值及原串零命中；oracle不得import产品清洗函数。
2. Lucy自有受控族臂：从白名单固定码/模板产生技术摘要，逐项断言结构化原因另字段保留；受控模板含敏感地址/路径/工具槽位时按原REDACTED规则。公网IPv4/IPv6、版本号、时间戳、端口样式串、公网文档域名误伤反例**仅对受控文案**要求原样保留，不把该要求施加于新外部body。来源无法证明为受控族的文本一律不能借此原样存储。
3. 查 `lucy_query` 与 `wiki_search` 行的 `digest_kind`。
4. legacy臂：升级前冻结旧行及其原读出字节/hash，升级后不回写不重算、不要求换成external_text，原旧版本局部脱敏结果保持原样；不得把旧body复制到新增诊断/span字段或公共证据。旧样本敏感原串只留私有引用/摘要。
5. **本版 `G-043-TRC-PRIVACY`**按2026-12-12文档授权明确的D11优先映射分别判三族，不再保留互斥的同文本双重期望。hdfs纯字符串契约与合法入参无法触发的sl_query局部脱敏子项仍按原O8保留vitest等级和未验事实；不能由其它臂PASS推成全真已验。实际不符三族映射或缺独立oracle记相关gate失败／BLOCKED，历史S5/runs不改。

### 期望

- 新外部body的完整固定占位及N/H逐字等于独立oracle，非空非NULL；凭据、内部地址、路径、工具名、外部哨兵原串在新记录／读出面零命中。`[external_text ...]`是有效占位，不因缺局部REDACTED或外部上下文判失败。
- Lucy自有固定原因/技术摘要遵白名单，必要的REDACTED局部占位在位，受控文案的非敏感上下文与误伤反例保留；可诊断稳定原因码在另一允许字段单独断言。不得把外部body改名塞到该字段。
- legacy输出与升级前冻结值一致、不回写，旧敏感样本不扩散到新字段／公共测试证据。
- `lucy_query` SQL 摘要 `digest_kind=sql`；`wiki_search` 为 `search_text`。

### 清理

删除测试连接（若建过）。

---

## UAT-TRC-08 — `ip_source` 与 `trusted_source`

### 步骤

0. 先确认 `access_log` 已有 `ip_source`、`trusted_source` 两列（只读核对表结构）；缺列即 FAIL。
1. 默认配置下发请求；查 `ip_source`、`trusted_source`、`client_ip`。
2. 设 `LUCY_TRUST_PROXY` 与 `LUCY_TRUSTED_PROXY_CIDRS`（含测试对端），带 `X-Forwarded-For` 发请求；查。
3. 带 `X-Real-IP` 发请求；查。
4. **反例 A**：对端不在可信 CIDR 内，伪造 `X-Forwarded-For`；查 `trusted_source`、`ip_source`、`client_ip`、`client_forwarded_for`。
4b. **反例 B**：同样的不可信对端，只伪造 `X-Real-IP`（不带 XFF）；查同样四列。两种反例的 `trusted_source` 都不得为 `customer`／`trusted_proxy`。另**记录**伪造头是否影响该请求的 ACL 判断／限流所用地址（既有风险，如实写进跑次，不在本条修）。
5. 还原配置。

### 期望

- 默认：`ip_source=socket`，不冒充客户端地址。
- 可信代理＋XFF：`ip_source=xff`，`trusted_source=trusted_proxy`。
- `X-Real-IP`：`ip_source=real_ip`。
- 伪造（XFF 与 `X-Real-IP` 两种）：`trusted_source=untrusted_peer`；伪造值保留可见，不得被报表当作已验证来源；ACL／限流地址受影响与否按实测如实记录。

### 清理

还原 `LUCY_TRUST_PROXY`、`LUCY_TRUSTED_PROXY_CIDRS` 与容器配置。

---

## UAT-TRC-09 — 热路径开销

### 步骤

1. 在改前基线版本记录：`lucy_query` 与 `initialize` 各 N=200 次的 P50／P95（稳态，无人工负载），并记录合法请求成功率。
2. 在同一隔离compose项目中切换至最终候选digest（显式项目/compose文件，不对共享demo执行默认升级），保持身份、配置、数据、并发与环境指纹相同后再测。每侧query及initialize分别N=200，保留失败与原始耗时。
3. **本版 `G-043-TRC-PERF`**：可与0218／0219在MIP旁登记的专项测程复用相同最终候选与可比原始样本，但另算本用例两个绝对增量阈值和成功率；只有query或只算相对5%的成绩不能通过本门。记录改前镜像为何可比；若只有已经含span的0.43开发基线，分列“本版增量”与“原SC-09首次写入开销缺证”，不得补写历史基线或销项原未验事实。

### 期望

- `lucy_query` P95 增量 ≤ 5 ms；`initialize` P95 增量 ≤ 3 ms；合法请求成功率不低于基线。超出即 FAIL，**不得**放宽阈值凑绿（回 Spec 评审）。

### 清理

无。

---

## UAT-TRC-10 — trace 反查链路

### 步骤

1. 分别取五类各一条——合法查询、协议请求、本地处理（wiki 本地）、门闩拒绝、上游失败——用各自 `trace_id` 查 `access_log` 与 `access_trace_span`，还原阶段序列与结果。
2. 在 `export-pack-v2` 的 `spans.csv` 里找到同一 `trace_id` 的所有 span，与库一致。
3. 用 `lucy_session_id` 列出该会话全部 trace，对比调用流水行数。

### 期望

- 能从 `trace_id` 还原完整链路；导出与库一致；会话下 trace 数与流水行数一致。

### 清理

无。

---

## UAT-TRC-11 — 容量（必做）

### 步骤

1. 用规模夹具把沙箱审计库扩到 10 万 trace（见 fixtures），并记录库文件与索引体积。
2. 调 `export-pack-v2` 与对账；记录是否报 `too many SQL variables`。
3. 同跑 `npm --prefix webui run sweep:event-loop:gate`。
4. 对照 O6 冻结的容量预算：每 trace 的 span 表＋索引平均 ≤ 8 KB；平均 span 数协议类 ≤ 6、业务类 ≤ 14。

### 期望

- 无变量上限错误；对账完成；`/api/livez` p99 ≤ 400 ms、max ≤ 1000 ms；`regressions=0`；体积在预算内（超限即 FAIL，回到委托人决策）。未跑，本套件**不得写整体 PASS**。

### 清理

删除沙箱库。
