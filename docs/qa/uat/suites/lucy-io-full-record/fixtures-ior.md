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

IOR-07 的 D 检查按 Spec 原文复核：终态写入故障点在响应交给传输层**之后**才触发，客户端照常收到完整响应、连接正常关闭，缺的只是账本终态；故检查「连接干净关闭」并把「客户端是否收到响应」另列 INFO，不再要求客户端收不到响应。E（SSE 跨两个窗口 `in_flight`）仍 BLOCKED：Spec D4 的进程内在途集合尚无产品实现，`liveOperationIds` 仅供单测注入，UAT 不拿它冒充产品行为。

稳定的 BLOCKED 原因码：`fixture_W_not_mounted`、`fixture_L_*`、`fixture_F_*_unconfigured`、`fixture_F_table_rename_not_authorized`、`fixture_X_*`、`fixture_S1_*`、`fixture_DE_*`、`s2_upstream_not_routed`、`s2_route_control_unavailable`、`kill_target_not_isolated`、`reconcile_trigger_failed`、`in_flight_set_not_in_product`、`needs_T_fixture`、`dbl_not_enabled`、`test_faults_route_absent`、`admin_credentials_absent`、`kill_not_authorized`、`isolated_stack_absent`、`migration_replica_absent`、`base_fixture_absent`、`reconcile_window_not_computed_by_product`（对账触发路由缺失，即容器无 `LUCY_AUDIT_TEST_FAULTS=1`）、`manual_backfill_trigger_absent`（补记路由缺失）、`window_not_settled_yet`、`live_set_readout_absent`、`delivery_terminal_readout_surface_absent`。`IOR-12` 恒 `SKIPPED`（委托人指示 optimization-ab 不做）。

## 强套件一键环境（`ior-iso-env.mjs`，REQ-0219 UAT）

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

本栈**无法**真实配置的路径给出 `<IOR_F_*>_UNAVAILABLE=<原因>`，runner 记 `fixture_F_<路径>_unavailable_on_stack`（BLOCKED，不计 PASS）：认证路由／报表模板（产品启动路径没有任何 `registerCertifiedRoute`／`registerReportTemplate` 调用，`tools/list` 无该工具）；全部 Hive 路径（隔离栈只有 `demo-mysql`）。这与 suite.md 夹具 F「不可达的路径单项 BLOCKED 并写明原因」一致，不降为 SKIPPED。

IOR-08 的 b／c 原因码取 Spec §2.3 的实际码：发送前断开＝`client_closed` 或 `client_closed_before_send`，发送中断开＝`client_closed_before_finish`。`in_flight_pending_reason`、`product_delivery_readout_vs_derived` 记 INFO（`NOT_ASSERTED`）：读出面归 REQ-0220，存活集合只在进程内存，脚本不据此背书 a–j 场景。

## 验证

```bash
node --test scripts/uat/__tests__/ior-fixtures.test.mjs scripts/uat/__tests__/ior-lib.test.mjs scripts/uat/__tests__/ior-iso-env.test.mjs
```
