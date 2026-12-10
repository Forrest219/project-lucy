# IOR 夹具：S2（模拟上游）与 DBL（语句／日志采集）

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 夹具 S2 与 DBL 使用说明 |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |

服务 `suite.md` 夹具表的 S2 与 DBL 两行（IOR-02 SQL 部分、IOR-03、IOR-05 ②⑥）。只用于隔离栈；禁止指向客户库。

## 文件

| 脚本 | 作用 |
|---|---|
| `scripts/uat/ior-mock-upstream.mjs` | S2：独立 HTTP 模拟上游，不改 Lucy 代码 |
| `scripts/uat/ior-dbl-collect.mjs` | DBL：MySQL 语句日志（`general_log` TABLE／`performance_schema`）、Hive、Lucy 容器日志采集 |
| `scripts/uat/ior-hive-log-tail.mjs` | DBL：`lucy-uat-hive-hs2` 日志抓取与 `Executing command(queryId=…)` 语句提取 |
| `scripts/uat/__tests__/ior-fixtures.test.mjs` | 三者的纯函数／loopback 单测 |

## S2 模拟上游

```bash
IOR_MOCK_SUFFIX=$(openssl rand -hex 4) \
node scripts/uat/ior-mock-upstream.mjs --mode error-body --port 18991 --log inbox/ior-mock.jsonl
# stdout 首行 JSON：{"listening":"http://127.0.0.1:18991","mode":"error-body","sentinel":"UAT_IOR_UPSTREAM_<suffix>"}
```

| 模式 | 响应 |
|---|---|
| `error-body` | HTTP 502，非 JSON-RPC 体（无 `jsonrpc`），含 `UAT_IOR_UPSTREAM_<suffix>` |
| `next-step` | HTTP 200 JSON-RPC `result`，含带 S2 的 `next_step` 与 `_meta.answer_verifiability`（source／caliber／cutoff 均带 S2） |

- 请求级覆盖：`?mode=next-step` 或请求头 `x-ior-mock-mode`，无需重启即可切换两组。
- `GET /__ior/requests` 取内存请求记录（含请求／响应字节数与 SHA-256），`GET /__ior/health` 取哨兵；`--log` 同步写 JSONL，可作上游响应观测 oracle。
- 容器内访问：把 UAT 隔离栈里的上游地址指到 `http://host.docker.internal:18991`（或把脚本放进同一 compose 网络并 `--host 0.0.0.0`）。
- 环境变量：`IOR_MOCK_PORT`（18991）、`IOR_MOCK_HOST`（127.0.0.1）、`IOR_MOCK_MODE`、`IOR_MOCK_SUFFIX`、`IOR_MOCK_LOG`。
- Lucy 侧开关：本批**不**新增 `webui/server/proxy/ior-mock-upstream.ts`，也不改 `mcp-proxy.ts`；`LUCY_IOR_MOCK_UPSTREAM=1` 目前仅作为 UAT 约定标记，由 UAT 把隔离栈的上游地址配到本进程。若后续必须在 Lucy 内切换，再另开授权。
- IOR-05 判据：S2 的 `<suffix>` 由 UAT 记下；在 §IOR-05 要求的全部位置做不存在断言。

## DBL 采集

前置：隔离 MySQL 容器（`IOR_MYSQL_CONTAINER`，默认 `lucy-uat-mysql`，**以本次隔离栈实际名为准**），账号有 `SUPER`／`SYSTEM_VARIABLES_ADMIN`。

```bash
export IOR_MYSQL_CONTAINER=<隔离库容器名> IOR_MYSQL_USER=root IOR_MYSQL_PASSWORD=<密码>
export IOR_HIVE_CONTAINER=lucy-uat-hive-hs2 IOR_LUCY_CONTAINER=lucy-demo-lucy-1

node scripts/uat/ior-dbl-collect.mjs enable                 # 开 general_log（TABLE 输出）
SINCE=$(node scripts/uat/ior-dbl-collect.mjs mark)           # 起点（库内 NOW(6)）
# ……跑 UAT 路径……
node scripts/uat/ior-dbl-collect.mjs collect --since "$SINCE" --grep superstore_orders --out inbox/dbl-mysql.json
node scripts/uat/ior-dbl-collect.mjs hive --since 2026-12-10T02:00:00Z --grep UAT_IOR --out inbox/dbl-hive.json
node scripts/uat/ior-dbl-collect.mjs lucy --since 2026-12-10T02:00:00Z --grep 'Hive|hive' --out inbox/dbl-lucy.json
node scripts/uat/ior-dbl-collect.mjs all --since "$SINCE" --hive-since 2026-12-10T02:00:00Z --out inbox/dbl-all.json
node scripts/uat/ior-dbl-collect.mjs disable
```

- `collect` 每条语句输出 `sql`、`bytes`（UTF-8）、`sha256`：IOR-02 超长 SQL 与 IOR-03 `sql_text` 哈希的独立 oracle；采集器自身查询带 `/*ior-dbl-self*/` 标记并默认排除（`--include-self` 保留）。
- `ps` 子命令：`general_log` 不可用时读 `performance_schema.events_statements_history_long`（需 consumer 已开启，`--limit` 默认 500，不按时间过滤）。
- Hive：`hive` 子命令（或直接 `node scripts/uat/ior-hive-log-tail.mjs --since … --grep …`）输出原始行与启发式提取的 `statements`（`Executing command(queryId=…)`／`Compiling command`）。提取是候选，不是权威，UAT 须抽检原始行。`sql_sent=yes/no` 以数据库侧有无该语句为准；断连后缺证据按 `unknown`。
- `general_log` 会记录全部连接，开启期间仅在隔离库使用，跑完 `disable`。
- 时间：`general_log.event_time` 用库的会话时区；`mark` 直接取库侧 `NOW(6)` 以避免主机时区偏差。`docker logs --since` 用 RFC3339。
- 限制：本批未在真实隔离栈上跑通；容器名／账号需 UAT 现场确认，脚本只做纯函数与 loopback 单测。

## 全量矩阵 runner

`scripts/uat/ior-suite-runner.mjs` 一次编排 IOR-R0／IOR-01…IOR-12；用例体分在 `ior-cases-core.mjs`（R0／01／02／04／11／12）、`ior-cases-paths.mjs`（03／05）、`ior-cases-faults.mjs`（06／07／08）、`ior-cases-retention.mjs`（09／10），共用助手在 `ior-lib.mjs`。

```bash
node scripts/uat/ior-suite-runner.mjs --case all --out docs/qa/uat/suites/lucy-io-full-record/runs/ [--dbl] [--strict] [--accept-frozen-guard]
node scripts/uat/ior-suite-runner.mjs --case IOR-01,IOR-05 --out inbox/ior/run1
```

输出同名 `.json`＋`.md`；`--case` 非 `all` 时整套判定固定为 `SUBSET_RUN_*`，整套永不输出裸 PASS。默认退出码：有 FAIL 才非零；`--strict` 时 BLOCKED 亦非零。

| 变量 | 作用 |
|---|---|
| `LUCY_WEBUI`、`LUCY_MCP`、`LUCY_MCP_TOKEN`、`UAT_LUCY_CONTAINER` | 被测栈（默认同 `ior-core-probe.mjs`） |
| `LUCY_ADMIN_ID`、`LUCY_ADMIN_PASSWORD` | 管理端登录：故障点路由（容器需 `LUCY_AUDIT_TEST_FAULTS=1`）、EP 出口扫描、导出契约。缺失则相关子检查 BLOCKED（`admin_credentials_absent`、`test_faults_route_absent`） |
| `IOR_DB_CONTAINER`、`IOR_DB_ROOT_PASSWORD` | W／S1／DE 夹具单元格改写（IOR-05 每次随机 S1，结束还原） |
| `IOR_DBL=1` 或 `--dbl`；`IOR_MYSQL_CONTAINER`、`IOR_MYSQL_PASSWORD` | 开 general_log 作 IOR-02 SQL 与 IOR-03 的数据库侧 oracle（跑完关闭）；未开记 `dbl_not_enabled` |
| `IOR_ALLOW_TABLE_RENAME=1` | IOR-03「数据库执行失败」：临时 `RENAME TABLE` 宽表后还原 |
| `IOR_ALLOW_KILL=1` | IOR-07／08 杀进程停点（会 SIGKILL 容器内 Lucy）；未设记 `kill_not_authorized` |
| `IOR_S2_ROUTED=1`、`IOR_MOCK_PORT` | IOR-05 ②⑥：运维已把隔离栈上游指到本机 mock 端口；runner 依次以 `error-body`、`next-step` 起 mock |
| `IOR_F_*` 路径钩子 | IOR-03 路径钩子，变量名见 `ior-cases-paths.mjs` 的 `HOOKS`：`IOR_F_CERTIFIED_ROUTE`、`IOR_F_REPORT_TEMPLATE`、`IOR_F_HIVE_DISPATCH`、`IOR_F_HIVE_GATE_REJECT`、`IOR_F_HIVE_EXPLAIN`、`IOR_F_CERTIFIED_HIVE`、`IOR_F_HIVE_DISCONNECT`、`IOR_F_HIVE_USE_FAIL`、`IOR_F_NET_TIMEOUT_AFTER_SEND`、`IOR_F_BUFFER_OVERFLOW`、`IOR_F_SESSION_RECOVER`、`IOR_F_PRE_SEND_FAILURE`、`IOR_F_SOURCE_AMBIGUITY`。值为 JSON：`tool`、`arguments`（含 `{{marker}}`）、`dbl`（mysql／hive／none）、`expect`（`sql_sent`、`sql_exec`、`attemptResult` 的允许值数组）、`preCmd`、`postCmd`。未配记 `fixture_F_<路径>_unconfigured`；Hive 日志容器 `IOR_HIVE_CONTAINER` |
| `IOR_X_PAUSE_UPSTREAM_CMD`、`IOR_X_RESUME_CMD`、`IOR_X_UPSTREAM_TIMEOUT_MS`、`IOR_SSE_HOLD_MS` | IOR-06 上游超时与 SSE 观察时长 |
| `UAT_IOR_ISOLATED_CONTAINER`、`IOR_ISOLATED_MCP`、`IOR_ISOLATED_TOKEN`、`IOR_MIGRATION_CONTAINER` | IOR-09／10：编排 `ior-retention-fixture.mjs`、`ior-cap-fixture.mjs`（只写含 `ior` 的隔离栈，拒绝 `lucy-demo*`）；purge 期间并行纯 MCP 问数 |
| `IOR_BASE_EXPORT_HASHES` | IOR-11 Base 实机哈希清单 `{requests:[{name,route,sha256}]}`；缺失记 `base_fixture_absent`（`--accept-frozen-guard` 显式接受冻结守卫，仅记 INFO） |

oracle 纪律：期望由脚本独立得出——入参规范 JSON 与 SHA（D6／D7）、SQL 字节与哈希（DBL 实际语句）、漏记／重复／缺终态（账本入口全集对调用流水）、交付终态（§2.3 顺序，由账本事实推导）、哨兵扫描（审计库与 `security.sqlite` 全表全列、两代证据包成员、API／CSV、阶段记录、容器日志）；不从 Lucy 审计 API 复制。

稳定的 BLOCKED 原因码：`fixture_W_not_mounted`、`fixture_L_*`、`fixture_F_*_unconfigured`、`fixture_F_table_rename_not_authorized`、`fixture_X_*`、`fixture_S1_*`、`fixture_DE_*`、`s2_upstream_not_routed`、`dbl_not_enabled`、`test_faults_route_absent`、`admin_credentials_absent`、`kill_not_authorized`、`isolated_stack_absent`、`migration_replica_absent`、`base_fixture_absent`、`reconcile_window_not_computed_by_product`（当前代码无对账调度或触发入口）、`manual_backfill_trigger_absent`、`window_not_settled_yet`、`live_set_readout_absent`、`delivery_terminal_readout_surface_absent`。`IOR-12` 恒 `SKIPPED`（委托人指示 optimization-ab 不做）。

## 验证

```bash
node --test scripts/uat/__tests__/ior-fixtures.test.mjs scripts/uat/__tests__/ior-lib.test.mjs
```
