# REQ-0246 UAT 用例

> 合同：[Spec v1.0](../../../../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md)。
> 本文件只展开用例步骤与断言，不复制合同状态。夹具定义见
> [`fixtures.md`](fixtures.md)；跑次模板见
> [`run-record-template.md`](run-record-template.md)。

## 通用约定

- 管理 API 基址：`http://127.0.0.1:55246`；MCP 基址：
  `http://127.0.0.1:57946/mcp`。
- 管理员会话：`POST /api/auth/bootstrap`（`x-lucy-bootstrap-token`）或
  `POST /api/auth/login`；后续请求带 `cookie`。
- MCP 会话：`initialize` → `notifications/initialized` → `tools/call`；
  请求头 `authorization: Bearer <token>` 与 `mcp-session-id`。
- Token 明文只在本机内存／环境变量使用，**不得**写入跑次报告。
- 每个用例先记 `startedAt`，再执行；证据至少包含：请求方法＋路径、
  HTTP 状态、响应 `error.code`、`data.warnings`、`data.recovery`、
  `_meta.lucy.*`、审计行关键列、容器日志片段（脱敏）。
- 任一断言失败记 `FAIL`；前置不满足（如实现未合入、受控载荷不可用）
  记 `BLOCKED` 并写明原因；不得以“看起来正确”记 PASS。

---

## MEV-R0 环境门禁与冻结真值

**目的**：证明隔离栈、只读账号、冻结样本与 MCP 入口可用。

**步骤**

1. 记录镜像 ID、`gitSha`、`gitDirty`、KTX 版本、Compose 项目名、各宿主端口。
2. `docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml -p lucy-req0246-uat ps`：`mssql-db`、`starrocks`、`lucy` 均 `healthy`；`mssql-init`、`starrocks-init`、`lucy-data-init` 均 `exited 0`。
3. `GET http://127.0.0.1:55246/api/health`：`ok=true`，`data.bundledKtxVersion=0.16.x`。
4. 用 `lucy_ro` 执行 SQL Server 真值：
   `SELECT COUNT(*), SUM(CAST(amount AS INT)), (SELECT COUNT(*) FROM dbo.people) FROM dbo.orders;`
   期望 `6 / 600 / 3`。
5. 用 `lucy_ro` 执行 StarRocks 真值：
   `SELECT COUNT(*) FROM lucy_demo.orders;` 期望 `2`。
6. 验证只读：`lucy_ro` 执行 `INSERT INTO dbo.orders ...` 与
   `INSERT INTO lucy_demo.orders ...` 均失败（权限拒绝）。
7. 用 `lucy-req0246-mssql-full-token` 与
   `lucy-req0246-starrocks-full-token` 各开一个 MCP 会话，调用
   `tools/list` 与 `connection_list`，确认连接 id 与工具可见。

**证据**：`docker compose ps` 输出、`/api/health` JSON、两条真值 SQL
输出、两次权限拒绝、`tools/list` 名称集合。

**判定**：任一步失败即 `BLOCKED`（环境未就绪）或 `FAIL`（真值不符）。

---

## MEV-01 SQL Server 发布前对象名矩阵（SC-01）

**目的**：验证五个发布入口共用的 D1 对象名判定；本条先用
`writeSchemaManifestAppend` 与 `semantic-assets` 上传/发布两个天然携带
`table:` 的入口，其余入口在 MEV-08 交叉核对。

**前置**：`mssql-clean`、`mssql-noknown` 连接存在；`lucy_ro` 只读。

**步骤与断言**

1. **两段脏名**：`POST /api/schema-manifests/mssql-clean/dbo/tables`
   body `{ "table": "BIDM.dm_app_test_voucher_sum", "yaml": "<合法 table yaml>", "dryRun": true }`。
   断言 `HTTP 422`（实现为发布前拒绝；若入口包装为 400，记录实际状态）、
   `error.code=SQLSERVER_SCHEMA_SEGMENT_MISSING`、
   `data.nextSteps`／`hint` 含 `BIDM.dbo.dm_app_test_voucher_sum`；
   磁盘无新文件。
2. **两段已知 schema**：同端点 body `{ "table": "dbo.orders", ... }`。
   断言 `HTTP 200`；`data.warnings[]` 含 `code=SQLSERVER_AMBIGUOUS_TWO_PART`；
   若入口写审计，`newSummary.warningCodes` 含同一 code。
3. **三段名**：`{ "table": "BIDM.dbo.dm_app_test_voucher_sum", ... }`。
   断言放行；无 `SQLSERVER_SCHEMA_SEGMENT_MISSING`；不产生“期望两段”
   反向 warning。
4. **单段**：`orders` → `SQLSERVER_OBJECT_NAME_INVALID`。
5. **四段／链接服务器**：`srv.BIDM.dbo.t` → `SQLSERVER_OBJECT_NAME_INVALID`。
6. **临时表**：`#temp`、`##temp` → `SQLSERVER_OBJECT_NAME_INVALID`。
7. **方括号转义**：`[BIDM].[dbo].[t]` → `SQLSERVER_OBJECT_NAME_INVALID`。
8. **空段／斜杠／控制字符**：`BIDM..t`、`BIDM.dbo.t/evil`、
   `BIDM.dbo.t\u0001`、`BIDM.dbo.t;DROP` → `SQLSERVER_OBJECT_NAME_INVALID`。
9. **不可 ack 越权**：对第 1 步请求加 `acknowledgeQueryBindRisk: true`
   （或入口对应字段），断言仍返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING`，
   且该 code 不在 `QUERY_BIND_WARNING_CODES`。
10. **修正后反例**：把同一表改为三段名保存成功；同一响应/后续读取
    不得出现“期望两段”或 `QUERY_BIND_DIALECT_HINT` 反向 warning。
11. **semantic-assets 上传/发布**：`POST /api/semantic-assets/validate`
    与 `/publish` 使用同一脏 manifest（`kind=schema_manifest`，
    `table: BIDM.dm_app_test_voucher_sum`），断言同一错误码；被拒发布
    无 `promoting` 残留、无 recovery journal。

**证据**：11 组请求/响应；`data.warnings` 与 `newSummary.warningCodes`
原文；磁盘 `find semantic-layer -newer <marker>` 为空；审计行。

**判定**：任一形态返回错误码不符或脏名被放行 → `FAIL`。

---

## MEV-02 SQL Server 运行时 208 归因（SC-02）

**目的**：验证上游 `Invalid object name` 的结构化 208 优先、D1 同源
`knownSchemas` 交叉核对、recovery 形状与审计落点。

**前置**：`mssql-dirty`（`BIDM.dm_app_test_voucher_sum`）、
`mssql-knownschema`（`dbo.no_such_table`）、`mssql-threepart`
（`BIDM.dbo.no_such_table`）连接与语义 source 已就绪。

**步骤与断言**

1. **脏两段名 208**：MCP `lucy_query` 对 `mssql-dirty` 调用
   `dm_app_test_voucher_sum.row_count`。断言 `result.isError=true`；
   `data.recovery.owner=governance`、`action=handoff`、
   `phase=executing`、`executionStatus=failed`、`traceId` 非空、
   `hint` 为固定模板；`data.retryable=false`；
   `_meta.lucy.recovery.hint` 与 `_meta.lucy.retryable` 镜像。
2. **审计**：查审计行，断言
   `decision_reason=upstream_dialect_error:sqlserver_missing_schema`、
   `reason_param=upstream_dialect_error:sqlserver_missing_schema`（或
   经 `redactAuditText` 的稳定值）、`reason_code=upstream_error`、
   `error_category=upstream_failed`、`failureDimension=用法与语义`。
3. **三段名＋208 反例**：对 `mssql-threepart` 调用
   `no_such_table.row_count`，断言 208 仍失败但**不**出现
   `sqlserver_missing_schema`；`decision_reason` 退回泛化
   `upstream_error`。
4. **两段已知 schema＋208 反例**：对 `mssql-knownschema` 调用
   `no_such_table.row_count`，断言同样不命中 `sqlserver_missing_schema`。
5. **无结构化码＋受控中文形态**：用受控 MCP 载荷（见 `fixtures.md`
   §4）返回中文 208 文本但无 `errorNumber`，断言按采样词表归因；
   返回非受控中文文本时退回泛化 `upstream_error`，不猜测。
6. **withRecovery 合并**：构造方言处理器先写 `data.recovery` 的载荷，
   断言 `withRecovery` 保留既有 `traceId`／`hint`，仅补缺省字段，不整体
   覆盖。
7. **安全**：hint 不含凭据、堆栈、原始 SQL、上游原文。

**证据**：MCP 响应 JSON（脱敏）、审计行、`_meta` 镜像、受控载荷原文
（脱敏）。

**判定**：任一反例被误归因，或 recovery／`_meta` 字段缺失 → `FAIL`。

---

## MEV-03 StarRocks 方言提示与暴露求交（SC-03）

**目的**：验证 `lucy_read_source` 仅对 StarRocks 源透出方言提示，且
`nonAsciiColumns` 只含字段暴露裁剪后的列。

**前置**：`starrocks-req0246`、`starrocks-mysql-req0246`、
`mysql-plain-req0246` 连接；字段暴露台账
`fixtures/starrocks-req0246-orders-exposure.yaml` 已发布（排除
`身份证号`）。

**步骤与断言**

1. **成功形态**：MCP `lucy_read_source` 对 `starrocks-req0246` /
   `lucy_demo.orders` 调用。断言同一节点返回
   `dialect="starrocks"` 与 `dialectHint`：
   `engine="starrocks"`、`quoteChar="`"`、
   `nonAsciiColumns` 含 `中文列名`、`含 空格列`；
   **不含** `身份证号`；`guidance` 为非空固定文案。
2. **driver 变体**：对 `starrocks-mysql-req0246` 重复第 1 步，断言同样
   返回 `dialect="starrocks"`。
3. **纯 MySQL 反例**：对 `mysql-plain-req0246` 调用，断言响应任何层级
   都**没有** `dialect`／`dialectHint` 键。
4. **trimmed 形态**：发布暴露台账后，断言成功响应的 `columns` 已裁剪，
   且 `nonAsciiColumns` 与裁剪后列集求交；`身份证号` 不出现在任何
   `columns`／`dialectHint`／`guidance` 中。
5. **fail-closed 形态**：备份并破坏
   `/data/lucy/.ktx-ui/field-exposure/serving-generation.json`（写入
   非法 JSON），重启 `lucy`，再调用 `lucy_read_source`。断言
   `result.detail.dialectHint` 为固定提示、**无列名清单**；
   `result.isError=true` 或 `error.code=field_exposure_unavailable`。
   恢复备份文件并重启。
6. **上限**：用 `wide_cn`（55 个中文列）验证 `nonAsciiColumns` 稳定
   截断到 ≤50 项、序列化 ≤4 KiB；`guidance` ≤512 B；可选
   `truncated=true`。
7. **清理**：发布 cleanup 台账（`excluded_columns: []`），确认后续读取
   恢复 full inventory。

**证据**：四类响应的列名清单与字节数；fail-closed 的固定提示；cleanup
回执。

**判定**：敏感列出现在任一形态，或纯 MySQL 出现 dialect 键 → `FAIL`。

---

## MEV-04 StarRocks 运行时分类与收敛（SC-04）

**目的**：验证 `Unexpected input '('`／标识符词法错的分类、recovery
形状、turn 级收敛与审计维度。

**前置**：StarRocks source 可用；受控 MCP 载荷或真实错误样本至少一种
可复现（见 `fixtures.md` §4）。

**步骤与断言**

1. **`Unexpected input '('`**：触发上游返回该文本的 `lucy_query`。
   断言 `decision_reason=upstream_dialect_error:starrocks_unexpected_paren`；
   `data.retryable=true`；`data.recovery.action=fix_input`；
   `traceId` 保留；hint 为固定模板。
2. **标识符词法错**：触发 `mismatched input`／`extraneous input` 文本。
   断言 `decision_reason=upstream_dialect_error:starrocks_identifier_quote`；
   `retryable=true`；hint 提示中文列名使用反引号。
3. **第 3 次降级**：同一 `identityId + turnScope + connectionId +
   sourceName + 方言 subtype 指纹` 连续第 3 次，断言 `retryable=false`
   且 hint 为治理方固定提示；第 4 次同样 `false`。
4. **跨 turn 重置**：新 `turnId` 再触发，断言重新 `retryable=true`。
5. **跨身份隔离**：另一 token 触发同一连接／source，断言计数独立。
6. **无 `turnId` 回退**：不带 `turnId` 时按 `scope:<credential/session>`
   计数；同一 session 第 3 次降级。
7. **下推守卫优先级**：构造同时含 `AS field` 与 `STRUCT(` 的文本，
   断言仍返回方言归因；`failureDimension` 不为“过滤条件下推”；
   不替换为过滤下推 hint。
8. **并发串行化**：同键并发 3 次，断言最多 2 次完整 hint，第 3 次
   必为降级（不得出现第 3 次仍完整 hint 的越界）。
9. **审计**：`decision_reason`／`reason_param` 固定标签；`reason_code`
   与 `error_category` 符合 Spec；`failureDimension` 为“用法与语义”。

**证据**：四类响应、计数键（脱敏）、并发结果、审计行。

**判定**：分类错误、第 3 次未降级、跨身份串租户或误报过滤下推 →
`FAIL`。

---

## MEV-05 StarRocks 静态反引号（SC-05）

**目的**：验证六个表达式载体的未闭合反引号拒绝。

**前置**：`starrocks-req0246` source 可用；可构造候选 YAML。

**步骤与断言**

1. 对以下每个载体各提交一个未闭合反引号表达式：
   - Manifest `columns[].expr`（如 `` expr: `中文列名 ``）；
   - overlay `columns[].expr`；
   - `measures[].expr`；
   - `segments[].expr`；
   - `joins[].on`；
   - `joins[].expr`。
   断言 `HTTP 200` 且 `data.errors[].code=STARROCKS_IDENTIFIER_QUOTE_UNCLOSED`
   （`/api/semantic-assets/validate` 入口；发布入口返回 400/422 时记录实际状态）；
   `sourceName` 与字段名出现在错误详情；表达式片段已脱敏。
2. **合法转义**：提交含 `` `` ``（双反引号）的合法标识符，断言放行。
3. **单引号字符串**：提交 `'it''s'`、`'\`'` 等字符串，断言不误报。
4. **括号深度**：提交带嵌套括号但反引号闭合的表达式，断言放行。
5. **Doris 隔离**：对 `engine: doris` 的候选（若可用）断言 StarRocks
   词表不生效；无 Doris 连接时记 `SKIPPED` 并写明。

**证据**：六组错误码、合法用例回执、脱敏片段。

**判定**：任一载体漏检或合法转义误报 → `FAIL`。

---

## MEV-06 `knownSchemas` 自污染与探针预算（SC-06）

**目的**：验证白名单不得自证、枚举失败 fail-closed、显式白名单与探针
预算。

**前置**：`mssql-clean` 的 `config/known-schemas.yaml` 含
`private_schema`；`mssql-noknown` 指向 blackhole；`private_schema` 对
`lucy_ro` 不可见。

**步骤与断言**

1. **自污染反例**：把 `BIDM.dm_x` 写入 `enabled_tables`（或候选
   manifest 的 schema 目录名），live `sys.schemas` 不含 `BIDM`；发布
   `BIDM.dm_x` 断言拒绝 `SQLSERVER_SCHEMA_SEGMENT_MISSING`。
2. **白名单不含自污染值**：通过调试端点／审计／缓存快照断言
   `knownSchemas` 不含 `bidm`；不得由 `conn.schemas`／`enabled_tables`
   派生。
3. **枚举失败 + 无白名单**：对 `mssql-noknown` 发布
   `BIDM.dm_app_test_voucher_sum`，断言
   `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；不得静默放行。
4. **显式白名单放行**：对 `mssql-clean` 发布
   `private_schema.secret_orders`，断言放行（两段名、首段∈显式
   `knownSchemas`），并返回 `SQLSERVER_AMBIGUOUS_TWO_PART` warning。
5. **KTX 键名容错**：复制 `ktx.yaml` 为含连接级 `known_schemas` 的
   变体，重启 Lucy，断言 KTX 正常加载；若 KTX 拒绝，回退
   `config/known-schemas.yaml` 并记录实查结论。
6. **探针悬挂**：对 `mssql-noknown` 发布两段名，断言 ≤10s 返回
   `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；随后立即对
   `mssql-clean` 发布三段名，断言锁已释放、发布成功。
7. **60s 缓存**：同一连接连续两次两段名发布，断言第二次不重复打满
   10s 预算（缓存生效）；跨连接不串缓存。

**证据**：错误码、`knownSchemas` 快照（脱敏）、耗时、锁释放后的成功
回执、KTX 启动日志。

**判定**：自污染值进入白名单、枚举失败放行、探针超预算或锁泄漏 →
`FAIL`。

---

## MEV-07 SQL Server 缺省 `table:`（SC-07）

**目的**：验证 append 入口缺少显式 `table:` 时 fail-closed。

**前置**：`mssql-clean` 连接；`dbo.orders` manifest 已存在。

**步骤与断言**

1. `POST /api/schema-manifests/mssql-clean/dbo/tables`
   body `{ "yaml": "<合法 table yaml>", "dryRun": true }`（无 `table`）。
   断言 `HTTP 422`（若入口包装为 400，记录实际状态）、
   `error.code=SQLSERVER_PHYSICAL_TABLE_REQUIRED`；
   `data.nextSteps` 提示显式填写三段物理名或确认默认库/schema。
2. 同 body `dryRun: false`（或省略）重复，断言同拒；磁盘无
   `${schema}.${table}` 自动生成。
3. **三段名放行**：body `{ "table": "BIDM.dbo.dm_app_test_voucher_sum",
   "yaml": "...", "dryRun": false }`，断言写入成功；
   `PUT /api/connections/mssql-clean/enabled-tables` 启用后
   `lucy_catalog` 可见，闭环一致。
4. **仅逻辑名展示**：只读展示可保留逻辑名；写路径必须阻断。

**证据**：两次拒绝、磁盘检查、三段名成功回执、catalog 可见性。

**判定**：静默生成 `${schema}.${table}` 或 dryRun 放行 → `FAIL`。

---

## MEV-08 五入口一致性与并发幂等（SC-08）

**目的**：验证五个发布/写入入口共用同一门禁，且无残留、并发安全。

**前置**：`mssql-clean` 可写；脏名候选 YAML 已准备。

**步骤与断言**

1. **五入口逐一**：用同一两段脏名分别调用
   `writeSourcePatch`（`PUT /api/sources/...`）、
   `writeSourceYamlImport`（`POST /api/sources/.../import`）、
   `writeSchemaManifestAppend`（`POST /api/schema-manifests/.../tables`）、
   `semantic-batch-service` staging/publish（`/api/semantic-assets/scopes`
   → `/check` → 发布）、`semantic-assets` 上传/发布
   （`/api/semantic-assets/validate` → `/publish`）。
   断言全部返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING`（或入口包装后的
   同一 code）；被拒发布无 `promoting` 残留、无 journal。
2. **并发双发**：两个管理员会话同时对同一脏名发布，断言均拒绝；
   无部分写入、无锁悬挂。
3. **幂等**：对未改动的脏文件重复发布，断言仍拒绝（重发不洗白）。
4. **回滚开关**：`LUCY_SQLSERVER_TABLE_IDENTITY_GATE=0` 重启，发布
   脏名，断言审计 `gate_disabled`；恢复默认值。
5. **StarRocks 开关**：`LUCY_STARROCKS_DIALECT_GATE=0` 重启，提交未闭合
   反引号，断言审计 `starrocks_gate_disabled`；恢复默认值。
6. **单次发布聚合预算**：多连接冷缓存批量发布，断言在声明的单次发布
   聚合预算内完成或 fail-closed 拒绝；记录耗时。
7. **warning 通道**：`SQLSERVER_AMBIGUOUS_TWO_PART` 在
   `data.warnings` 与 `newSummary.warningCodes` 双通道可检索；混合形状
   不重命名既有键。

**证据**：五入口请求/响应、`find . -name '*promoting*'` 与 journal
检查、并发结果、开关审计行、耗时。

**判定**：任入口错误码不一致、出现残留、并发部分成功或开关审计缺失
→ `FAIL`。

---

## MEV-09 审计与提示安全（SC-09）

**目的**：验证 hint 固定模板、审计脱敏与长度上限。

**步骤与断言**

1. 触发 MEV-02／MEV-04 的失败，抓取 `hint`：断言为服务端固定模板，
   不含上游原文、SQL、堆栈、凭据、连接串。
2. 审计 `reason_param` 过 `redactAuditText`；UTF-8 长度 ≤128 字节。
3. `nonAsciiColumns` ≤50 项、序列化 ≤4 KiB；`guidance` ≤512 B；
   超限稳定截断并保留计数（可选 `truncated=true`）。
4. 日志注入：构造含换行／制表符／中文列名的上游文本，断言结构化字段
   不破坏日志行；列名仅进结构化字段。
5. 凭据扫描：对跑次证据执行 `rg -n 'password|sa|Bearer'`，断言无明文
   秘密（白名单字段名除外）。

**证据**：hint 原文、`reason_param` 字节数、序列化字节数、扫描结果。

**判定**：出现未脱敏原文／列名／凭据，或超限 → `FAIL`。

---

## MEV-10 显式回归（SC-10）

**目的**：证明新门禁不是绕过既有回归。

**步骤与断言**

1. 在 `webui/` 下执行：
   ```bash
   npx vitest run --maxWorkers=1 \
     server/__tests__/enabled-table-identity.test.ts \
     server/__tests__/semantic-query-bind-guard.test.ts \
     server/__tests__/mcp-proxy-audit-meta.test.ts \
     server/__tests__/api.semantic-assets.publish.test.ts
   ```
   断言全绿。
2. 在仓库根执行 `npm run smoke:p0:sqlserver-demo`，断言 exit 0；
   记录镜像 ID、`gitSha`、端口。
3. **`QUERY_BIND_DIALECT_HINT` 旧断言 diff 清单**：逐条核对
   [`diffs.md`](diffs.md) §1（文件、测试名、旧期望、新期望），证明与
   新 D1 语义一致。
4. **`data-qa-instructions.md` 重试口径 diff**：核对 `diffs.md` §2，
   确认 D4 收敛（第 3 次降级、turn 级、无 turnId 回退）已同步；无第二
   套口径。
5. **`staticCoreRuleLines` 双载体 diff 清单**：核对 `diffs.md` §3，
   确认 `mcp-proxy.ts` 内联镜像行与 `data-qa-instructions.md` 同步更新。
6. 全仓门禁：`node scripts/lint-spec-docs.mjs` 与
   `npm run lint:uat-verdict` 无新增违规（本套件登记前不得以 INDEX
   PASS 主张）。

**证据**：vitest 输出、smoke 输出、三份 diff 清单、门禁输出。

**判定**：任一回归失败或 diff 清单缺失 → `FAIL`；未实现导致无法跑 →
`BLOCKED`。
