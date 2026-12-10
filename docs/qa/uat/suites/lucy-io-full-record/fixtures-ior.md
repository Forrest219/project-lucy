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

## 验证

```bash
node --test scripts/uat/__tests__/ior-fixtures.test.mjs
```
