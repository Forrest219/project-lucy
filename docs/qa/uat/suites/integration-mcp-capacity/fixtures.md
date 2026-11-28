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
| 硬件档 | Docker demo（≈2C2Gi 对齐） | xingchen／2026-11-28 |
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
