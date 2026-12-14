# IOR 夹具：S2（模拟上游）与 DBL（语句／日志采集）

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 夹具 S2 与 DBL 使用说明 |
| 文档类型 | Checklist |
| 版本 | v1.1（2026-12-12 补 v0.43.0 待开发执行包；不表示脚本已交付） |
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
| `scripts/uat/ior-iso-env.mjs` | 强套件一键环境（见下「强套件一键环境」）；单测 `scripts/uat/__tests__/ior-iso-env.test.mjs` |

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
- 容器内访问与路由：见下文「隔离栈叠加层与测试控制面」。隔离栈**不**把全局上游改到 mock（否则 ① 与 ④ 的真实查询会失败）；用故障点 `upstreamRoute` 只把「接下来 N 次上游 `tools/call`」发到 `host.docker.internal:18991`，其余请求仍走 KTX。
- 环境变量：`IOR_MOCK_PORT`（18991）、`IOR_MOCK_HOST`（127.0.0.1）、`IOR_MOCK_MODE`、`IOR_MOCK_SUFFIX`、`IOR_MOCK_LOG`。
- Lucy 侧开关：`LUCY_AUDIT_TEST_FAULTS=1`（与其他故障点同一开关，生产默认不设）下，`mcp-proxy.ts` 的上游转发读取故障点 `upstreamRoute`；未武装或开关关闭时与改前字节一致。发往 mock 的请求不带 KTX 内部令牌。`LUCY_IOR_MOCK_UPSTREAM` 不再使用。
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

## 既有 runner 能力（IOR-R0／01–12）

`scripts/uat/ior-suite-runner.mjs` 一次编排 IOR-R0／IOR-01…IOR-12；用例体分在 `ior-cases-core.mjs`（R0／01／02／04／11／12）、`ior-cases-paths.mjs`（03／05）、`ior-cases-faults.mjs`（06／07／08）、`ior-cases-retention.mjs`（09／10），共用助手在 `ior-lib.mjs`。这是既有能力说明，其 `all` 不含 13–22、12 固定 SKIPPED，不能充作下文 v0.43.0 严格入口。原 0.41 跑次及其接受的限定替代保持历史事实，不用于扩大本批出口。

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
| `IOR_ALLOW_KILL=1` | IOR-07／08 杀进程停点（会 SIGKILL 容器内 Lucy）；未设记 `kill_not_authorized`；已设但目标容器名不含 `ior` 或是 `lucy-demo*` 记 `kill_target_not_isolated`（只授权隔离栈） |
| `IOR_S2_ROUTED=1`、`IOR_MOCK_PORT`、`IOR_S2_ROUTE_HOST` | IOR-05 ②⑥：隔离栈已叠加 `docker-compose.ior-uat.yml`（故障开关＋`host.docker.internal`）。runner 依次以 `error-body`、`next-step` 起 mock，每次先 `PUT test-faults {upstreamRoute:{host:IOR_S2_ROUTE_HOST,port:IOR_MOCK_PORT,calls:1}}` 再发 `lucy_query`，并核对故障事件 `upstream_route` 与 mock 命中；结束清除。路由控制面不可用记 `s2_route_control_unavailable` |
| `IOR_F_*` 路径钩子 | IOR-03 路径钩子，变量名见 `ior-cases-paths.mjs` 的 `HOOKS`：`IOR_F_CERTIFIED_ROUTE`、`IOR_F_REPORT_TEMPLATE`、`IOR_F_HIVE_DISPATCH`、`IOR_F_HIVE_GATE_REJECT`、`IOR_F_HIVE_EXPLAIN`、`IOR_F_CERTIFIED_HIVE`、`IOR_F_HIVE_DISCONNECT`、`IOR_F_HIVE_USE_FAIL`、`IOR_F_NET_TIMEOUT_AFTER_SEND`、`IOR_F_BUFFER_OVERFLOW`、`IOR_F_SESSION_RECOVER`、`IOR_F_PRE_SEND_FAILURE`、`IOR_F_SOURCE_AMBIGUITY`。值为 JSON：`tool`、`arguments`（含 `{{marker}}`）、`dbl`（mysql／hive／none）、`expect`（`sql_sent`、`sql_exec`、`attemptResult` 的允许值数组）、`preCmd`、`postCmd`。可选 `warm`（先暖一次调用）、`expectText`（响应文本须含的原因）、`note`、`expect.attemptsMin`（同一行最少尝试数）。未配记 `fixture_F_<路径>_unconfigured`；设了 `<变量>_UNAVAILABLE=<原因>` 记 `fixture_F_<路径>_unavailable_on_stack`（BLOCKED，原因入明细）；Hive 日志容器 `IOR_HIVE_CONTAINER` |
| `IOR_X_PAUSE_UPSTREAM_CMD`、`IOR_X_RESUME_CMD`、`IOR_X_UPSTREAM_TIMEOUT_MS`、`IOR_SSE_HOLD_MS` | IOR-06 上游超时与 SSE 观察时长 |
| `UAT_IOR_ISOLATED_CONTAINER`、`IOR_ISOLATED_MCP`、`IOR_ISOLATED_TOKEN`、`IOR_MIGRATION_CONTAINER` | IOR-09／10：编排 `ior-retention-fixture.mjs`、`ior-cap-fixture.mjs`（只写含 `ior` 的隔离栈，拒绝 `lucy-demo*`）；purge 期间并行纯 MCP 问数 |
| `IOR_BASE_EXPORT_HASHES` | IOR-11 Base 实机哈希清单 `{requests:[{name,route,sha256}]}`；缺失记 `base_fixture_absent`（`--accept-frozen-guard` 显式接受冻结守卫，仅记 INFO） |

oracle 纪律：期望由脚本独立得出——入参规范 JSON 与 SHA（D6／D7）、SQL 字节与哈希（DBL 实际语句）、漏记／重复／缺终态（账本入口全集对调用流水）、交付终态（§2.3 顺序，由账本事实推导）、哨兵扫描（审计库与 `security.sqlite` 全表全列、两代证据包成员、API／CSV、阶段记录、容器日志）；不从 Lucy 审计 API 复制。

## 隔离栈叠加层与测试控制面（REQ-0219 test-infra）

只用于 `lucy-ior-uat`；`LUCY_AUDIT_TEST_FAULTS` 未设（生产默认）时下列路由与故障点都不存在。

```bash
docker compose -p lucy-ior-uat \
  -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.ior-uat.yml up -d lucy
node scripts/uat/ior-s2-route.mjs check      # 预检：隔离栈守卫、故障开关、管理端登录、容器内能连 host:18991；通过后打印 export 行
eval "$(node scripts/uat/ior-s2-route.mjs env)"   # IOR_S2_ROUTED=1 IOR_S2_ROUTE_HOST=host.docker.internal IOR_MOCK_PORT=18991
export IOR_ALLOW_KILL=1 UAT_LUCY_CONTAINER=lucy-ior-uat-lucy-1   # 杀进程用例；仅隔离栈
node scripts/uat/ior-suite-runner.mjs --case IOR-05,IOR-07 --out inbox/ior/strong
node scripts/uat/ior-s2-route.mjs arm --calls 1 | disarm        # 手工探测：挂接／清除路由
```

| 能力 | 入口 | 说明 |
|---|---|---|
| S2 上游路由 | 故障点 `upstreamRoute {host,port,calls}`（`PUT /api/admin/audit/test-faults`） | 只改写接下来 `calls` 次 `tools/call` 的目标；host 限主机名字符，port 1–65535 |
| 对账窗口 | `POST /api/admin/audit/test-faults/reconcile` `{windowStartMs?, nowMs?, liveOperationIds?}` | 产品读账本＋访问投影＋操作投影并持久化 `ingress_reconcile_window`。`nowMs` 只覆盖结算时钟（响应带 `nowMsOverridden`），差集仍是真实读数；不传＝真实时钟，未满 15 分钟的窗口必为 `pending` |
| 手动补记 | `POST /api/admin/audit/test-faults/backfill` `{operationIds?}` 或 `{windowStartMs}`（该窗已持久化的漏记键） | 调 `insertReconstructedIngressRow`：只写账本已知字段，`reconstructed_from_ledger=1`，无直接写出观察，补后交付终态为 `unknown`（`no_terminal`） |
| 写入健康复位 | `DELETE /api/admin/audit/test-faults?writeHealth=1` | 另清空进程内 15 分钟最近失败环；IOR-07 开场调用，避免前序注入把 `N` 读数污染（`write_health_not_N`） |
| KTX 日志哨兵掩码 | 环境变量 `LUCY_UAT_LOG_REDACT_PREFIXES`（叠加层默认 `UAT_IOR_CELL_,UAT_IOR_UPSTREAM_`；需同时 `LUCY_AUDIT_TEST_FAULTS=1`） | 入口脚本把 KTX 守护进程 stdout／stderr 过一道 `sed`，把 `<前缀>[A-Za-z0-9_]*` 换成 `[REDACTED_UAT_SENTINEL]`。**这是缓解，不是产品保证**：KTX 仍会把驱动错误原文（含取值）写入其日志；runner 在该变量生效时于容器日志检查旁记 INFO `container_log_redaction_profile`，证据里可见。置空叠加层变量即可不带缓解复跑 |
| 问询序号回填标记 | `node scripts/uat/ior-retention-fixture.mjs serial-ensure --compose-project lucy-ior-uat --i-know-this-writes-container` | 夹具（T／Sc 种子）写入负序号行而库里没有产品的 `backfill_complete` 标记时，产品 fail-closed：`/api/admin/audit/turns`（及 CSV）500、`lucy_begin_question` 报 `failed to persist`。`t-seed`／`sc-seed` 现已在播种前补标记；既有坏库用 `serial-ensure` 修复（仍有未编号问询时拒绝，须先让产品回填） |

IOR-07 的 D 检查按 Spec 原文复核：终态写入故障点在响应交给传输层**之后**才触发，客户端照常收到完整响应、连接正常关闭，缺的只是账本终态；故检查「连接干净关闭」并把「客户端是否收到响应」另列 INFO，不再要求客户端收不到响应。既有 runner 的 E（SSE 跨两个窗口 `in_flight`）曾为 BLOCKED；v0.43.0 必须通过真实在途集合及产品对账读回验证，先核实当前实现／读口，不把 `liveOperationIds` 人工注入当成产品行为的 oracle。

稳定的 BLOCKED 原因码：`fixture_W_not_mounted`、`fixture_L_*`、`fixture_F_*_unconfigured`、`fixture_F_table_rename_not_authorized`、`fixture_X_*`、`fixture_S1_*`、`fixture_DE_*`、`s2_upstream_not_routed`、`s2_route_control_unavailable`、`kill_target_not_isolated`、`reconcile_trigger_failed`、`in_flight_set_not_in_product`、`needs_T_fixture`、`dbl_not_enabled`、`test_faults_route_absent`、`admin_credentials_absent`、`kill_not_authorized`、`isolated_stack_absent`、`migration_replica_absent`、`base_fixture_absent`、`reconcile_window_not_computed_by_product`（对账触发路由缺失，即容器无 `LUCY_AUDIT_TEST_FAULTS=1`）、`manual_backfill_trigger_absent`（补记路由缺失）、`window_not_settled_yet`、`live_set_readout_absent`、`delivery_terminal_readout_surface_absent`。旧 `IOR-12` 固定 SKIPPED 仅解释历史／旧 runner；v0.43.0 不继承该跳过。

## 既有强套件环境（`ior-iso-env.mjs`，R0／01–12；不是 v0.43.0 严格入口）

`scripts/uat/ior-iso-env.mjs` 把 `lucy-ior-uat` 上跑强套件所需的 `IOR_*`／`LUCY_*` 一次导出，并给出就绪检查。只认 `lucy-ior-*` 项目（拒绝 `lucy-demo*`）；不改产品代码、不碰 demo 卷。

```bash
node scripts/uat/ior-iso-env.mjs stack-apply      # 一次性：叠加 docker-compose.ior-uat.yml＋夹具 override（钉当前镜像）并只重建 lucy 容器，保留卷
node scripts/uat/ior-iso-env.mjs check            # 逐项就绪检查，并列出本栈无法配置的钩子与原因
eval "$(node scripts/uat/ior-iso-env.mjs)"        # 导出环境（含 ioradmin 凭据；必要时仅重置隔离栈该管理员口令，写 inbox/ior-s5-rebuild/ior-iso-admin.env，0600）
node scripts/uat/ior-iso-env.mjs run -- --case all --dbl --out inbox/ior-iso-run/full   # 或一步带环境跑 runner
node scripts/uat/ior-iso-env.mjs migration-up     # 可选：起 30 天规模副本栈 lucy-ior-mig 并灌 migration-30d，之后 print 自动带出 IOR_MIGRATION_CONTAINER
```

| 导出项 | 值与安全默认 |
|---|---|
| 被测栈 | 端口取容器实际映射；`UAT_LUCY_CONTAINER`／`UAT_IOR_ISOLATED_CONTAINER`／`IOR_ISOLATED_MCP`／`IOR_ISOLATED_TOKEN`（默认 `lucy-demo-agent-token`，`check` 以 initialize 验证） |
| `IOR_ALLOW_KILL=1` | 仅当 compose 项目名恰为 `lucy-ior-uat`；`lucy-ior-mig` 副本栈不授权 |
| `IOR_ALLOW_TABLE_RENAME=1` | 仅当 MySQL 容器属于隔离项目 |
| `IOR_DBL=1`、`IOR_MYSQL_*`、`IOR_DB_*` | 取隔离库容器与其 root 口令 |
| `IOR_S2_ROUTED=1`、`IOR_S2_ROUTE_HOST`、`IOR_MOCK_PORT` | 容器带 `host.docker.internal` 别名（叠加层）时导出；镜像须含 `upstreamRoute` 故障点 |
| `IOR_X_PAUSE_UPSTREAM_CMD`／`RESUME_CMD`、`IOR_X_UPSTREAM_TIMEOUT_MS`、`IOR_SSE_HOLD_MS=55000` | 对隔离容器内 KTX 进程 `SIGSTOP`／`SIGCONT`；上游超时夹具 30 s（`LUCY_PROXY_UPSTREAM_TIMEOUT_MS`）；SSE 每 15 s 一帧 keep-alive，55 s 才凑得到 ≥3 帧 |
| 夹具容器环境（`stack-apply`） | `LUCY_MCP_UPSTREAM_BODY_MAX_BYTES=1048576`（缓冲读取超限；不能再低：IOR-02 B 的 >256 KiB SQL 在 KTX 响应里出现两次≈600 KB，256 KiB 会误杀其成功调用）、`LUCY_PROXY_UPSTREAM_TIMEOUT_MS=30000`、`LUCY_BUDGET_AUTO_ESCAPE=0`（默认的内联自动续期使预算耗尽永不可见） |

`IOR_F_*` 钩子由助手生成真实 JSON（对 `demo-mysql` 的 `superstore_orders`）：

| 钩子 | 做法 | 判据要点 |
|---|---|---|
| `IOR_F_PRE_SEND_FAILURE` | `kill -9` KTX 后立刻调用（连接被拒） | 尝试 `failed_before_send`，`sql_sent=no` |
| `IOR_F_SESSION_RECOVER` | 先暖一次，再杀 KTX 并等其就绪（新 pid、`ktx-ready`、7878 可连；需 bash 的 `/dev/tcp`），上游会话失效后再调用 | 同一行 ≥2 次尝试 |
| `IOR_F_NET_TIMEOUT_AFTER_SEND` | `SIGSTOP` KTX（请求已写出、无应答）→ 上游超时 | 尝试 `sent`，`sql_sent=unknown` |
| `IOR_F_BUFFER_OVERFLOW` | 宽表 20000 值 `in` 过滤（请求≈640 KB，KTX 响应带两份 SQL≈1.3 MB）> 1 MiB 上限；订单表 1000 行×12 维只有 405 KB，触不到 | 尝试 `sent`，`sql_sent=unknown` |
| `IOR_F_SOURCE_AMBIGUITY` | 未限定的 `region`（orders 与 people 同名）→ `ambiguous_field` | 被拒且不发库；**这是字段级歧义**：表级 `source_ambiguity_gate` 被 ACL `explicit_table_required` 先拦，demo 角色下不可达 |

杀进程停点（IOR-07 C、IOR-08 f）会让容器内 WebUI 被 SIGKILL，entrypoint 对「意外退出」有 30 分钟内最多 3 次的重启熔断，状态落在卷内 `webui-replace-budget.json`（`docker restart` 不会清）。全套一次跑只用 2 次；重复重跑会触发熔断（日志 `webui-replace: budget denied`，MCP initialize 失败、容器 unhealthy），先 `node scripts/uat/ior-iso-env.mjs restart`（清该状态后重启并等 healthy；`check` 的 `webui_restart_circuit_ok` 会提示）。

当前助手可经 `hive-attach` 与 `buildHivePathHooks` 接入隔离 Hive；未挂接才输出 Hive unavailable，不能再一概称没有 Hive 夹具。认证路由／报表模板启用 `LUCY_IOR_UAT_FIXTURES=1` 后，当前 `unavailableHooks` 仍因静态 query 无随机 marker 的 DBL 关联条件输出 unavailable。未配置路径按真实原因 BLOCKED，不降为 SKIPPED；其 v0.43.0 解决设计见下文。

IOR-08 的 b／c 原因码取 Spec §2.3 的实际码：发送前断开＝`client_closed` 或 `client_closed_before_send`，发送中断开＝`client_closed_before_finish`。`in_flight_pending_reason`、`product_delivery_readout_vs_derived` 记 INFO（`NOT_ASSERTED`）：读出面归 REQ-0220，存活集合只在进程内存，脚本不据此背书 a–j 场景。

## 验证

```bash
node --test scripts/uat/__tests__/ior-fixtures.test.mjs scripts/uat/__tests__/ior-lib.test.mjs scripts/uat/__tests__/ior-iso-env.test.mjs
```

## v0.43.0 可执行验收包（拟交付，未实现）

本节把既有 SC-01–SC-22 转为开发交接规格，不新增行为或运行授权。本轮只写文档：下述 runner43、manifest 检查器与新增注入桥均**尚未实现／不得宣称可运行**。原脚本可复用，但不能直接把旧 `all` 解释为 0.43 全套。0.43 独立结果槽是 **NOT RUN**；0.41 narrow PASS WITH FINDINGS／S5 和历史 FAIL／BLOCKED／SKIPPED 原样保留。SC-23–SC-26 属 0.45 后继未授权提案，不进入本包。

### 拟交付入口与严格判定

拟入口：`scripts/uat/ior-v043-runner.mjs`，提供 `prepare-baseline`、`check`、`run`，统一严格 profile 为 `--profile v043`，绑定同一 Suite 的结果槽 `IOR-v043`。开发交付时必须先证实文件和模块存在、可加载及 CLI 自检；现在不存在时只能报 `runner_not_delivered`，不得输出 READY／PASS，也不得自动回退旧入口。

以下为**待开发 CLI 合同示例，本轮不执行**。输入分两阶段：总执行 Plan 的模板／生成器先生成声明式 `prepare-manifest.json`；本入口的 `prepare-baseline` 接受该声明，完成允许的 build／seed／oracle 准备和 Base 采样后输出不可变 `resolved-run-manifest.json`。`check/run` 只接受后者，不能把未生成的运行结果反过来当作准备前置。

```bash
node scripts/uat/ior-v043-runner.mjs prepare-baseline --profile v043 --manifest <prepare-manifest.json> --resolved-out <resolved-run-manifest.json> --out <prepared-artifacts>
node scripts/uat/ior-v043-runner.mjs check --profile v043 --manifest <resolved-run-manifest.json> --case all --out <preflight.json>
node scripts/uat/ior-v043-runner.mjs run --profile v043 --manifest <resolved-run-manifest.json> --case all --strict --out <run-directory>
```

- `prepare-baseline` **只接受 `manifestKind=prepare`**：校验声明输入、隔离 namespace、适用授权与准备动作，不要求目标容器／卷、尚未构建的镜像 digest、fixtureDigest、Base 样本或任何候选运行结果已存在。随后按声明执行／收集允许的 build、seed、oracle 生成与 Base 采样；真实产物齐备后冻结 `manifestKind=resolved`、`prepareManifestSha256` 与准备工件哈希，只产生 `BASE_PREPARED`。已声明 Base 镜像不能取得、准备失败或实际产物不可比就停止，不填假值。
- `check` **只接受 `manifestKind=resolved`**，对被测栈只读并写本地预检报告：核对已生成的准备工件、runner／oracle／候选采样和回执生成器模块、镜像实际 ID／digest、实际 compose／fixture／权限／故障控制面及适用授权；运行输出只检查生成能力、路径约束和可写输出槽，**不要求候选性能／积压样本、实际回执、轮次事实或 evidence-index 已存在**。resolved 的必填准备字段缺失／哈希错误为 exit 2；能力或环境未就绪为 BLOCKED／exit 3，不启动测试或自动造数。
- `run` 内再次执行相同 resolved check，绑定其 SHA-256；候选测程、积压调用、真实补证与轮次事实在运行中生成并追加到 `evidence-index.jsonl`，不能回写已冻结 manifest。`all` 固定展开 **IOR-R0＋IOR-01…IOR-22 共 23 个 case**。每个 case 必须列出本节／suite 的全部辅助臂，重复／未知／缺失顶层 ID 或臂 ID 是结构错误；不能只跑部分臂却报该 case PASS。
- 子集允许显式 `--case`，结果写 `SUBSET_RUN`，不得生成 0.43 全套 PASS。禁止 `--profile narrow`、旧固定 IOR-12 SKIPPED、`--accept-frozen-guard` 或导入历史状态来满足本批必做项。
- 退出码：`check=0` 只表示 READY；`prepare-baseline=0` 只表示 BASE_PREPARED。`run=0` 仅当严格完整矩阵全 PASS 且恢复／清理通过；`1`＝功能断言／恢复失败；`2`＝CLI／manifest／case 结构或证据哈希错误；`3`＝缺夹具／oracle／适用授权等 BLOCKED；`4`＝仅子集完成或存在 SKIPPED／未断言。失败优先于 BLOCKED，BLOCKED 优先于子集；崩溃必须写出不完整清单并非零，不能丢弃失败样本。
- `result.json` 须分列 `caseId/armId/status/expected/observed/evidenceRefs/cleanup`，引用 resolved SHA 与 append-only evidence index；expectation 从生成器或外部清单得出，不能由被测 API 输出复制。每份引用含相对路径、字节数、SHA-256。报表汇总独立的 `v043Verdict`，不覆盖历史 narrow 判定。

### 运行前 manifest

拟目录为 `inbox/ior-v043/<runId>/`。其中 `prepare-manifest.json` 冻结声明输入，允许产物尚未生成；`resolved-run-manifest.json` 在准备完成后冻结真实准备产物，不含尚未运行的候选测程／补证事实。正式 runs 保存脱敏后的两阶段 manifest、各自 SHA、preflight、append-only `evidence-index.jsonl`、结果及唯一证据；失败跑次也归档，不得让唯一证据只在可删 inbox。凭据保存在仓外私有文件（0600），两份 manifest 只存引用／标签，不存 Token、Cookie、密码或实际敏感样本。

`prepare` 必填只有 schema/run/profile/resultSlot、Spec 引用、Base／候选来源或构建配方、隔离 namespace、资源与种子／case 声明、准备动作及适用授权、输出槽／清理模板。镜像、fixture、Base 采样和 oracle 的生成配方必须可解析，但其产物此时可以不存在；不得拿下表 resolved 的 required 字段校验 prepare。唯一 canonical 仍是上述新 wrapper 三个子命令，声明式 prepare-manifest 由总执行 Plan 的模板／生成器产生，不增加第四个 IOR CLI 动作。

| resolved 准备字段组 | 准备结束后生成与校验；不要求候选运行产物提前存在 |
|---|---|
| `schemaVersion/manifestKind/prepareManifestSha256/runId/productVersion/profile/resultSlot/specRefs/specHashes` | `manifestKind=resolved`；绑定 prepare 原文 SHA，保留同一 run ID、`profile=v043`、`resultSlot=IOR-v043`；产品版本与本批文档实际文件哈希读取。范围固定 SC-01–22，排除后继 SC-23–26。 |
| `candidate/base` | 分别记录 image ID、可得 RepoDigest（缺时给本地不可变 image ID 及 `digestMissingReason`）、构建 gitSha／dirty 指纹、KTX／Lucy 版本；由 inspect 与容器实值交叉核对，不能把宿主 HEAD 当镜像 gitSha。 |
| `host/client` | 宿主 OS／架构／CPU／RAM、Docker 版本／context、容器资源限额；确定性 MCP 客户端名称／版本、Node 版本及 runner 源文件哈希。IOR 为纯 MCP，不要求 LLM 宿主；与 IQC 的真实宿主测程分别引用，不冒用其成绩。 |
| `compose/volumes/endpoints` | 记录显式 project name、compose 文件与哈希、实际容器名／端口、named volume／快照指纹、健康状态；从实际 compose/inspect 读取。Base／候选不得同时挂同一可写卷，拒绝 demo／客户目标。 |
| `identities/credentialsRefs/permissions` | 标签、对应角色／读权、MCP 与管理端地址；凭据只记私有引用；通过实际登录／initialize 与无读权负控确认，不读取后打印密钥。 |
| `fixtureProfile/seed/cutoff/dataFingerprint` | 最低充分档、种子版本／随机种子、冻结时间／高水位、每表行数与关联 fanout、数据库快照校验；局部语义用 lean，SC-09／10 按合同足量数据使用规模副本，不默认 target-10k，不以 lean 减少峰值合同。 |
| `cases/arms/runnerHashes/oracleHashes` | 固定严格 case／臂集合及每个执行、oracle、清理模块的实际路径与哈希；文件缺失／新臂无映射即 check 失败。 |
| `paths/sqlPositions/routeFixtures` | KTX 固定 SQL 位置表版本、每条 KTX／Hive／认证／模板实际工具与对象、route/template 唯一 ID 与 marker、DBL 对应规则；机器预检 tools/list 与 fixture 注册。 |
| `faults/authorizationRefs` | 故障开关和控制面、每臂 arm/disarm 方法、已有运行／测试基建授权的文档或会话证据引用、待补差集适用范围；原已授权不撤回，本轮文档不充作新的运行授权。缺适用依据只报 BLOCKED。 |
| `dbOraclePreparation/capabilities/clockConfiguration` | 已生成的预置 expected 数据集／路径及哈希、DBL／HS2 采集模块与读权／日志配置就绪、时区／单调钟来源与墙钟偏差的注入配方；候选运行实际日志、触发和观测三列是运行输出。 |
| `baseArtifacts/candidatePerformancePlan` | **Base** ≥100 成功样本、失败样本与数据指纹已在 prepare-baseline 生成，引用实际文件／哈希；**候选**只冻结同数据身份、≥100／积压≥30 判据、采样模块／哈希和输出槽。候选原始样本、p95、积压清单及最终 A/B／MIP 关联在 run 时产生，不是 resolved 的预置文件。 |
| `exports` | Base 冻结旧行快照、固定 since/until、maxId 高水位、两代接口／格式、calls 全部游标页与 inquiry CSV 的请求和全文 SHA-256；不是仅表头哈希。 |
| `receiptGenerators/roundPolicy/operators/outputSlots` | 冻结检索单／回执生成器与测试桥模块的路径／哈希、操作说明版本、执行方标签、默认截止／延长政策、受控读取能力及输出槽。实际回执、trace／attempt、轮次起止／延长和每渠道尝试均由 run 产生；不要求回执或轮次文件已存在。 |
| `outputs/cleanup` | 正式 runs 目录、各 case 证据槽、故障复位／日志关闭／进程恢复及会话末 `docker compose ... down` 保卷的实际命令模板；不自动 down 其他项目，不默认 down -v。 |

准备解析器从真实构建／seed／Base 采样及 oracle 准备输出生成 resolved，保留原始摘要；执行方／授权引用／说明版本显式输入。必填准备产物未取得不得冻结 resolved，更不能用示意值满足 required；运行前 check 只要求准备文件和生成能力，不预判尚未执行的候选结果。

| append-only 运行输出 | 在 run 中生成／消费的时点与约束 |
|---|---|
| `candidate-performance/backlog/ab-comparison` | IOR-12 在 check 通过后采集候选 ≥100 成功与全部失败样本、积压 ≥30 次清单，再与 Base 工件比对；最终 A/B 引用含同候选指纹。初始不存在合法，运行后缺少必做样本不能 PASS。 |
| `receipts/rounds/attempts/injection-index` | IOR-19–22 实际检索／回退时生成轮次、单调起止／截止／延长、每渠道尝试及实际回执；正控在实际回执归档后消费其引用。resolved 只声明生成能力，不包含这些未来事实。 |
| `client/db-actual/lucy-observed/cleanup` | 每臂运行采集，分列实际 DB／传输事实、Lucy 观测、断言与恢复；预置 oracle 与运行 oracle 的来源分别标识。 |
| `evidence-index.jsonl` | 每条追加记录包含 `runId/resolvedManifestSha256/caseId/armId/kind/artifactRef/bytes/sha256/recordedAt/parentRefs`；文件封口后登记哈希，流式证据分段封口；不得覆盖已有条目或回写冻结 manifest。result.json 只引用这些记录。 |

交付负控必须证明：prepare 输入无镜像 digest／fixtureDigest／Base 样本仍能开始准备；误把 prepare 传给 check/run 为 exit 2；resolved 缺准备字段／文件或哈希错误为 exit 2；resolved 具有生成能力而候选样本／回执尚未生成时 check 可 READY；run 后必做运行证据不足仍不得 PASS。候选镜像／准备夹具改变须重新准备并冻结新的 resolved，不在原文件补写事实。

### 完整覆盖、峰值与 Base

- IOR-R0／01／04／08／10／11 在最终候选重新运行，作为旧子集关联回归；这不重新裁决历史 0.41 S5。
- IOR-02／03／05／06／07／09 按原用例表全部子臂交付命令、oracle 和清理；IOR-03 覆盖当前矩阵全部 KTX／Hive／认证／模板路径，不能用 unavailable 替代一个已承诺的最终 PASS。
- IOR-10 的峰值义务主调用按约 **2,900／日 ×365 日** 生成，关联 span／来源／问询／映射按实际种子关系足量生成并逐表列 oracle 计数，不把只够 30 天迁移的副本当 365 天峰值。容量触发前后核对义务记录集合不减、辅助事件最旧先清和受保护引用仍可读；真实维护 Worker、Proxy lazy purge、统一 retention 三个入口分别保存触发证据与维护日志区间／条数，归 SC-10 辅助臂，不新建保留合同。
- IOR-11：Base 上先写冻结旧行、等待 pending=0，记录固定绝对时间与 ID 高水位，并从该冻结卷快照复制到独立候选卷后升级；两边不能并发写同一卷。Base 生成 `{requests:[{name,route,pageIndex,inputCursor,nextCursor,rowCount,maxId,sha256}], fixtureHash, imageIdentity}`。calls 逐游标读至无 next cursor，逐页全文哈希、累计 ID 集合无重无漏，另保存 inquiry CSV 全文哈希；候选逐一使用同一冻结范围比对。新行只验原列集合和分页契约，文件名验模式；不能比较含新增数据的非冻结文件体后放宽结果。
- IOR-12：同机／同限额／同数据指纹／同身份／并发 1，只切镜像；每侧 `lucy_query` ≥100 次成功调用，以原始发送到读完响应的单调时延按同一最近秩方法计算 p95，候选 ≤Base×1.05。所有错误／超时保留在原始清单并报告失败率，不静默删样本；积压故障期间另跑 ≥30 次且全部成交。最终启用诊断的同一候选覆盖 IOR-18／22 的回归关联。缺 Base 或不可比＝BLOCKED；超预算＝FAIL；旧固定 skip 仅保留历史。

### IOR-13–22 逐臂交付规格

每臂目录固定 `cases/<caseId>/<armId>/`；均须交付 `fixture.json`（独立预期）、`client.jsonl`（发送／接收／单调时间）、`db-oracle.json`（实际 DB／上游事实及覆盖范围）、`lucy-observed.json`（只读 API／库的观测）、`assertions.json`、`cleanup.json` 及引用哈希。缺字段不得由 Lucy 观测反填 DB oracle。

| case／原 SC | 必交辅助臂与可执行编排 | 独立 oracle／附加证据 |
|---|---|---|
| IOR-13／SC-13 | `db-timeout/plain-timeout/inactivity/hard-deadline/gate-deadline/client-before-send/client-after-send/protocol-cancel`：隔离库慢查询及配置超时、mock 纯文本 Timeout、逐项缩短本层限制、独立客户端按指定传输边界断连／cancel；每臂先清其他故障，结束恢复配置 | DBL 结构化码／实际语句与终态、mock 原始响应、配置读回及触发清单；不能把 oracle 事实复制成 Lucy origin。 |
| IOR-14／SC-14 | `close-db-continues/cancel-confirmed/cancel-unconfirmed/cancel-ack-still-running/late-failure`：同一慢查询按原有取消路径或客户端断连触发，独立观察数据库继续／终止；迟到应答保持首次触发 | DB 连接／操作 ID 与实际终态时间线、客户端断连／cancel 时间线；不得为造成功修改产品取消策略或对客户库 KILL。 |
| IOR-15／SC-15 | 成功／超时／恢复两尝试／认证／模板／Hive 各一臂；另跑 `same-rpc-id-concurrent/mismatched-response/changed-date/array-order/missing-original/version-mismatch`，Query ID 暴露和不暴露分列 | DBL 的真实 Query ID／安全句柄关联；独立规范参数／SQL 精确 SHA；原 RPC ID 仅作线索，两个入口 trace／attempt 不得串证。 |
| IOR-16／SC-16 | `success/timeout-then-success/terminate-restart/upstream-clock-skew/no-stage-exposure`：记录真实启动代次，专用停点中断并恢复，独立上游改变墙钟声明但不回拨宿主时钟 | 容器／进程实值、原客户端清单、上游墙钟与本地单调时间分别存；未知排队／扫描仍为空，不以事后成功证明全过程健康。 |
| IOR-17／SC-17 | `authorized/unauthorized/cross-trace/diagnostic-sentinels/events33/deadlines9/payload32k/aux-eviction/legacy/retention365`：通过真实详情 API 读回；以隔离可控上游和窄故障桥造事件／负控；复用 retention 夹具 | 预置字段白名单、独立哨兵清单／全出口扫描、截断前生成器计数与应保留关键事件；触发不了的臂不得拿纯函数单测充 UAT。 |
| IOR-18／SC-18 | `collector-failure/projection-failure/detail-read-timeout` 各故障窗，普通聚合／合法明细各 ≥15 次；恢复后正常重查；引用同候选 IOR-11／12 | 客户端成功清单、独立上游调用／取消计数、固定 next_actions 清单与对账缺口；无额外重放／探库／重试。 |
| IOR-19／SC-19 | KTX→mysql／Hive／未知后端三路径；分别覆盖日志开／关、允许／拒绝读、仅文件渠道、ID 不暴露、declared 未核验、能力文件缺失、版本／权限变更 | 人工核验的路径／版本／日志配置／权限／留存能力清单，保留命令／实际回执；declared 不等 verified，缺能力仍验合法问数。 |
| IOR-20／SC-20 | `same-sql-concurrent/retry/single/multiple/no-match/no-sql/missing-target/missing-time/known-skew/unknown-skew/completion-only/rewritten/truncated/delayed`；另有直接双端 ID 与会话＋操作序号正控 | 候选数据集由独立日志生成器先落 `candidates.jsonl`，固定覆盖窗及预期 ID 集合；只含完成时间、截断或有限覆盖不得变唯一确认。 |
| IOR-21／SC-21 | F0→F1／F2／F3；`disabled/forbidden/proven-expired/temporary/read-failed/not-verified/missing-keys/ambiguous/deadline/extended-round`；无回执四值负控与 obtained 隔离正控。人员仅按生成检索单执行，默认 10 分钟截止必须真实计时，不用回拨或短 deadline 冒充；每渠道最多主读一次＋一次瞬时重试 | 实际检索单／操作说明版本、人员独立执行回执、读取代理请求清单（5s 建议限时／100 条边界）、截止／延长单调时间线、六项 F3 结论；晚到回执追加不覆盖原观测。 |
| IOR-22／SC-22 | `all-logs-unavailable/capability-missing/diagnostic-write-failure/database-still-running` 四故障窗，每窗对独立正常授权表聚合／合法明细各 ≥15 次；回链 IOR-05／17／10／12／11 | 独立业务与手工补证两套调用清单、配置快照、结果哨兵、权限负控；证明未自动开日志／提权／KILL／重放或无限重试，不能强令故障目标表成功。 |

状态辅助负控归 IOR-21：分别构造 `not_started/not_observed/obtained/unavailable`；渠道 `availability`、任务说明中的停止 `reason`、候选 `association.status` 三列独立断言。`not_observed` 表示本次未观察到可消费补证，覆盖默认渠道 not_exposed／无回执及受控回执明确未观察到两种；已实际检索无命中必须有覆盖范围且为 association.no_match，不能借它声称数据库未执行。

### 基建差集与适用授权

“已具备”只表示仓库可见入口／历史证据，不推定当前候选可用；check 须用实际镜像核验。适用授权记录来自 Spec 的 2026-12-09 原范围、2026-12-11 v1.3 增补与已有运行／测试基建证据；本次 2026-12-12 只有文档补件授权，不把所有待补代码默认为已获新运行授权，也不把原授权撤回。

| 基建 | 已具备证据 | 待补交付物／机器 check | 授权证据槽 |
|---|---|---|---|
| Wf／S2／DBL | `audit-test-faults.ts`、`audit-test-reconcile.ts`；`ior-mock-upstream/ior-dbl-collect/ior-s2-route`；旧 IOR 跑次 | 与候选对齐控制面／权限／on-off；日志与读口实际可达；每臂恢复清单 | manifest 引用原运行／基建授权及旧跑次，不能仅引用本次文档授权 |
| 保留／峰值／迁移 | `ior-retention-fixture/ior-cap-fixture` 与 30 天副本助手已有 | 核对全部义务表；补峰值足量生成清单、三路 purge 披露与不中断迁移证据 | 原 SC-09／10 适用授权；操作范围限定自有隔离副本 |
| Hive 路径 | `ior-hive-fixture`、`hive-attach`、`buildHivePathHooks` 可复用 | 实际 HS2 网络／连接／语义源／日志 readback；认证 Hive 路由与 marker 独立关联 | 原 SC-03／15 适用授权与隔离连接证明 |
| route／template | `LUCY_IOR_UAT_FIXTURES` 可注册静态测试对象；当前助手因 marker 仍标 unavailable | 下节 run-scoped 夹具生成、注册／tools-list／DBL 匹配及卸载 | 原 SC-03 的夹具差集与适用基建依据，缺失不伪造可达 |
| TO／CX／ID／RT／DG | 诊断 runtime 与单元测试、既有停点和 timeout 配置可复用 | runner13–18、真实 DB 终态与传输 oracle、跨请求／超限／权限及读口失败窄注入 | 2026-12-11 增补原授权＋具体新增测试桥的适用依据 |
| UC／CA／FB／obtained | 能力／关联／fallback 纯函数与测试 provider 已存在 | 版本化实际能力清单、候选数据集、外部读取代理／人员回执、同进程 Docker 注入桥和关闭态 | 同上；生产采集／上传／后台调度不在授权范围 |
| 0.43 runner／性能／Base | 旧 runner R0–12、冻结导出守卫、MIP 跑次设施可复用 | 新严格入口、每侧100／积压30、Base全续页哈希、manifest生成器；不得继承固定skip | 原 SC-11／12 及适用测程基建依据；本轮仅交付设计 |
| 原始日志出口 | 旧 overlay 有 KTX 哨兵掩码缓解，文档已披露 | IOR-05 必须扫描实际未提前掩去哨兵的原始来源；若只有被测试层预先掩码的日志，不能据此裁决“不留数”PASS | 不改变产品不留数边界；私有原始取证受控保存、正式附件脱敏 |

### route／template 随跑次独立关联

拟夹具生成器在运行前给每个 route/template 分配唯一 `runId+caseId+armId` 对象 ID，并在**测试对象注册时**把合法 marker 过滤值写入其静态 query；隔离数据库预置对应 marker 行／已知结果，原正常业务对象不变。工具请求仍使用既有 `routeId/templateId` 协议，不加随意参数或 SQL 注入接口。只有 `LUCY_IOR_UAT_FIXTURES=1` 的隔离启动路径读取该测试对象清单；卸载／重启后对象消失。

生成器在发送前独立保存 query／参数与预期 marker，runner 从 DBL 的真实语句取 marker、目标表、时间窗和可得 DB 操作 ID，与客户端入口／trace／attempt 联合匹配；并发另一 marker 作不串证负控。若当前实现不能消费此测试对象清单，check 报 `route_marker_fixture_not_delivered`，不得修改 `sql_sent` 预期或用相邻语句充数。此设计只解决原 SC-03／15 的夹具关联，不引入生产注册能力。

### Docker 同进程 obtained 正控

现有 `__setTestEvidenceReceiptProviderForTests` 是被测进程内 provider；另起 `docker exec node` 调函数不会修改服务进程单例，不能作为有效注入。拟交付测试适配桥在隔离服务启动时、测试开关 `LUCY_AUDIT_TEST_FAULTS=1` 与专用拟开关 `LUCY_IOR_V043_RECEIPTS_FILE` 同时存在时才注册该 provider；第二开关为**待开发测试基建**，当前不是可用产品配置，不新增 HTTP 上传路由。

1. 排障人员先按产品生成检索单完成真实读取，将回执和日志引用受控归档；独立回执清单含 `runId/caseId/armId/channel/traceId/attemptId/auditRowId/receiptRef/receiptSha256/status/association/coverage`。先校验归档文件存在／哈希和本轮关联，再将 provider 支持的白名单字段映射给读模型，原始日志和结果值不送入 API。
2. 清单只读挂载到该隔离 compose 的 `/uat-fixtures/receipts/`，每份有界并绑定实际 trace／attempt／调用行；路径越界、哈希不符、跨 run／trace／attempt、未归档却声称 obtained、未知状态均拒绝注入并让该臂 FAIL／BLOCKED，不能降格匹配邻近请求。
3. 同一候选通过真实 HTTP 详情 API 读取：注入有效引用后 status=obtained，原 `database_outcome` 和首次触发保持；单候选仍为 single_candidate。无回执分别核 not_started／not_observed，unavailable 需要实际负控回执。生产合同臂使用无注入同镜像实例，任何无回执 obtained 都是 FAIL。
4. 清理时删除测试桥开关／只读挂载并重建隔离服务，确认 provider 未注册，读取仍按无回执规则；普通合法查询成交，所有故障复位。check 读取实际环境与测试桥关闭态证明，而非只看宿主 env。正式产物不含注入默认值／回执／凭据。

本桥只验证 O6 规定的隔离正控；它不为生产提供补证任务推进、远程采集、上传或持久回执写入。原输出状态语义以 Spec §2.5.8 为准；若桥尚未交付，对应正控明确 BLOCKED，不能退回单元测试代替。
