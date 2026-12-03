# Fixtures — UAT-SUITE-INTEGRATION-MCP-CAP

## 身份

| 代号 | workloadClass | 用途 |
|---|---|---|
| Agent-E | `interactive` | 员工／对话式小查询探针 |
| Agent-I1／I2 | `integration` | 系统间并发与大明细臂（≥2 以测多 Agent 绕过） |
| Agent-D | 任意无目标权限 | 负控（可选） |

Token 与 Agent 一对多时，integration 合计仍受 borrowMax 约束。

## 预注册通过线（Task 0 已冻结）

事实源：[runs/2026-11-28-task0-freeze.md](runs/2026-11-28-task0-freeze.md)

| 项 | 值 | 冻结人／日期 |
|---|---|---|
| 硬件档 | Docker demo（≈2C4Gi UAT 门禁对齐；2026-12-03 起） | xingchen／2026-11-28 |
| T2 主并发 | 10（加压 20） | 同左 |
| T1 success／p95 | UAT-IMC-R0／08 实测回填；公式已预注册 | 同左 |
| OQ-A3 成功率下限 | max(95%, T1_success−2pp)；开跑前按 95% | 同左 |
| OQ-A3 p95 上限 | ≤1.5×T1_p95 | 同左 |
| global／R／borrowMax | 48／36／12 | 同左 |
| CANCEL_HOLD_MS | 5000 | 同左 |
| per-response／globalBudget 字节顶 | 64MiB／400MiB | 同左 |
| sentinel p99ThresholdMs | 250 | 同左 |
| sentinel p99Consecutive | 3 | 同左 |
| sentinel maxEventLoopMs | 1000 | 同左 |
| T2 采样窗／时长 | ≥60s | 同左 |
| Task 0 上游出口 grep 模式集 | `readUpstreamBody\|pipeResponse\|\.pipe\(|text/event-stream|passthroughBodyHeaders|handleSkillsPassthrough|handlePassthrough` | 同左 |
| 最坏名额回收时延（含 hold） | 10s | 同左 |

## 数据与构造

- 只读 demo／scale 源；独立 SQL 核对聚合或行数。
- 大响应：优先语义层可返回宽行结果的 source；或受控超限夹具；**必须**服务端触顶。
- 慢查询：真实 DB `SLEEP`／等价，PROCESSLIST 取证。

## Python／Java 行数压力通过线

- 使用专用 Docker demo 项目和数据卷，Lucy 资源档为 2 CPU／2 GiB。先跑标准 1,000 行 demo 上的 A–D，再在同一个隔离 MySQL 中追加 10,500 行合成订单（主键 10001–20500），扩容数据只用于行数压力。
- `limit=1000` 返回 1,000 行。`limit=1500` 的候选集大于 1,000 行，返回与前 1,000 行基准一致。按 `row_id` 半开区间分 11 段，10 段各 1,000 行，最后一段 500 行。单表和跨表分别合并，均须与各自独立 SQL 的 10,500 行完整有序结果一致。
- 同一时窗 Python／Java 各 3 路，每路顺序发请求，共 6 路，发压至少 60 秒。每路至少完成一轮 11 分片，每两轮交替选择单表和跨表形状。全部响应须通过行、列、类型、金额和 `totalRows` 校验，任何错误或超时判失败。记录完成批次、查询次数、返回行数和端到端批次耗时 p95。该档使用默认容量，容量拒绝另由 HP-01 验证。

复跑使用 [公开客户代码的验收跑器](../../../../../scripts/uat/integration-mcp-client-uat.py)。先启动专用 demo 栈，创建 `workloadClass=integration` 的 `demo_readonly` Agent。向执行环境提供 `LUCY_MCP_URL`、`LUCY_MCP_TOKEN`、`GSON_JAR` 及专用 MySQL 容器名 `UAT_MYSQL_CONTAINER`。运行环境需有 Python、Java／javac 和 Docker。

```bash
python3 scripts/uat/integration-mcp-client-uat.py business \
  --db-container "$UAT_MYSQL_CONTAINER" --gson "$GSON_JAR" --out inbox/imc-business.json
docker exec -i "$UAT_MYSQL_CONTAINER" sh -c \
  'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql -uroot dataforai' \
  < docs/qa/uat/suites/integration-mcp-capacity/client-pressure-seed.sql
python3 scripts/uat/integration-mcp-client-uat.py pressure \
  --db-container "$UAT_MYSQL_CONTAINER" --gson "$GSON_JAR" --out inbox/imc-pressure.json
```

数据对照使用[业务 SQL](client-scenarios-oracles.sql)及[压力 SQL](client-pressure-oracles.sql)。数据初始化只在专用隔离 MySQL 中执行一次，避免同主键重复写入。

## 高压收口夹具（`UAT-IMC-HP-*` 强制）

| 项 | 要求 | 复用指针 |
|---|---|---|
| 慢源保活 | 首字节 ≥45s，可并行 ≥`borrowMax` 路在途；PROCESSLIST／审计取证 | 同 [budget-analyst-ux fixtures](../budget-analyst-ux/fixtures.md)／QDS：`slow-mysql`＋`slow_gauge.v_sleep_45`（或 60）；连接 `query_timeout_ms` 须盖过保活窗 |
| 大包触顶 | 上游体超过冻结 per-response（64MiB）或隔离臂临时下调 caps 后同路径触顶 | 受控超限夹具；禁止客户端截断 |
| T1 基线 | 与 T2 同硬件档；开跑前写入当次 HP 跑次的 T1_success／T1_p95 | Task 0 公式不变 |
| T2 主档／加压 | 并发 **10**／**20**；采样窗 **≥60s**；全程 interactive 探针 | 冻结表同上 |
| T4 宽限 | wait ≥ `CANCEL_HOLD_MS`＋5s（5000＋5s） | OQ-hold |
| sentinel | 全程挂载；p99=250／连续 3／max=1000 | SC-12；持续越线＝连续 3 窗 |
| 身份 | Agent-E＋≥2 integration（I1／I2）；轻／重混合含 `lucy_read_source` | 同冒烟身份表 |

开跑前确保慢源（幂等）：

```bash
node scripts/uat/ensure-imc-slow-fixture.mjs \
  --webui http://127.0.0.1:55176 \
  --cookie-file /path/to/admin.cookie
```

高压入口：

```bash
node scripts/uat/integration-mcp-capacity-run.mjs \
  --profile high-pressure \
  --webui http://127.0.0.1:55176 \
  --mcp http://127.0.0.1:57881/mcp \
  --cookie-file /path/to/admin.cookie
```

缺慢源／sentinel → harness 须对 HP 臂记 `BLOCKED` 并非零退出（不得假绿）。

HP-02 隔离臂（大包触顶）：

```bash
# 下调 caps
BUILDPLATFORM=linux/arm64 docker compose -p project-lucy \
  -f deploy/compose/docker-compose.demo.yml \
  -f inbox/imc-hp02-body-caps.override.yml \
  up -d --force-recreate --no-deps lucy
node scripts/uat/integration-mcp-capacity-run.mjs --profile hp02 \
  --webui http://127.0.0.1:55176 --mcp http://127.0.0.1:57881/mcp \
  --cookie-file /path/to/admin.cookie
# 恢复默认 caps（去掉 override -f）后再 --force-recreate --no-deps lucy
```

## 负控

- 用 interactive Agent 冒充 IMC-03／HP-01 integration 臂 → 测程失败。
- 客户端截断大包冒充 SC-06 → FAIL。
- hold 窗内「立刻恢复」成功不作为 T4／HP-04 通过证据。
- `holdN < borrowMax`、短突发、<60s 窗、纯单测代数 → 不得记 HP PASS。
