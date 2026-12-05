# REQ-0192 QLA r2 — 双档 limitCapped 冒烟＋Claude Code QLA-03

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` |
| 跑次 | `2026-12-06-cursor-qla-r2` |
| 环境 | **共享规模栈** `compose-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；镜像 `project-lucy:demo` `sha256:467d9230…`；health `gitSha=ea4e8da5…`；工作树 dirty；**未**触碰 `lucy-wpt-0146`／`lucy-dfr-0183`；**未** `demo:upgrade`／`--fresh`／`down -v` |
| 指纹 | R0：`inbox/req0192-qla/r2-r0.txt`；冒烟汇总：`inbox/req0192-qla/r2-summary.json` |
| 判定 | **QLA-01／02（limitCapped）PASS**；双档全契约冒烟 **exit=1（未全绿）**；**QLA-03 有证**（Claude Code 载体，本窗替代经典 Hermes）；套件 **NOT PASS** |

## R0

- Admin 登录本机凭据文件（路径 only；口令不入库／不打印）。
- Agent：`demo_agent`（`workloadClass=interactive`，enabled）；`uat_qla_0192_int`（`workloadClass=integration`，enabled）均已确认。
- Admin API（RACS）签发短期 Token（`expires_at`≈+2h）；明文仅 `inbox/req0192-qla/*.token`（`chmod 600`，`inbox/` gitignore，**不提交**）。元数据：`inbox/req0192-qla/token-mint-meta.json`。

## QLA-01／02

```bash
TOKEN="$(tr -d '\r\n' < inbox/req0192-qla/interactive.token)"   # 或 integration.token
node scripts/smoke/lucy-r1-mcp-contract-smoke.mjs \
  --proxy-url http://127.0.0.1:57881/mcp \
  --connection demo-mysql --source superstore_orders \
  --measure superstore_orders.order_count --dimension superstore_orders.region \
  --forbid-tool sql_execution --forbid-source forbidden_source \
  --forbid-measure forbidden_source.revenue \
  --token "$TOKEN" --expected-max-limit <1000|10000> --expected-default-limit 100 \
  --out inbox/req0192-qla/<tier>-r2-evidence.json
```

| 档 | expected max | `checks.limitCapped` | 脚本 exit | 其它失败（摘） |
|---|---:|---|---:|---|
| interactive | 1000 | **pass**（observed／schema max=1000，default=100） | **1** | `toolSurface`／`toolSchemas`／`forbiddenToolRejected`／`concurrencyGuardrail`／`freshness`／`beginQuestion` |
| integration | 10000 | **pass**（observed／schema max=10000，default=100） | **1** | 同上族 |

证据：`inbox/req0192-qla/interactive-r2-evidence.json`、`integration-r2-evidence.json`。

**SC-06 主断言（双档 cap）**：**PASS**。全契约冒烟未绿灯 ≠ 套件 PASS。

### Spec 09 §7 安全回归臂（冒烟 forbid_* 族）

| 臂 | interactive | integration | 说明 |
|---|---|---|---|
| `forbiddenTableRejected` | pass | pass | `table_forbidden:forbidden_source` |
| `rawSqlRejected` | pass | pass | `raw_query_forbidden` |
| `deniedToolsHidden` | pass | pass | `sql_execution` 未出现在 tools/list |
| `negativeSamples` | pass | pass | forbid 探针参数齐备 |
| `forbiddenToolRejected` | **fail** | **fail** | 已拒绝 `sql_execution`（`tool_absolute_deny`），冒烟断言 reason 口径未匹配 |

`toolSurface`／`toolSchemas`／`freshness`／`beginQuestion`：当前 `demo_readonly` 缺 `lucy_freshness`／`lucy_begin_question`（非本 REQ 分档回归）。

## QLA-03

委托人明示本窗以 **Claude Code** 为 Agent 载体（替代经典 Hermes）。命令副本：`inbox/req0192-qla/qla03-command.txt`。

```bash
export LUCY_LOCAL_TOKEN="$(tr -d '\r\n' < inbox/req0192-qla/interactive.token)"
command /Users/forrest/.local/bin/claude -p \
  --strict-mcp-config \
  --mcp-config /Users/forrest/GitHub/project-lucy/.mcp.json \
  --permission-mode bypassPermissions \
  --allowedTools 'mcp__lucy__lucy_catalog,mcp__lucy__lucy_read_source,mcp__lucy__lucy_query,mcp__lucy__connection_list' \
  --output-format json \
  "…lucy_catalog demo-mysql → lucy_query superstore_orders.order_count by region limit 5…"
```

| 项 | 结果 |
|---|---|
| Claude Code exit | **0**（~268s） |
| 会话产物 | `inbox/req0192-qla/qla03-claude-code-mcp-session.jsonl`；摘要 `qla03-summary.json` |
| 问数结论 | Central South 232、East 371、Northeast 213、Southwest 184 |
| Finding | `.mcp.json` Bearer `${LUCY_LOCAL_TOKEN}` → `401 AUTH_HEADER_REJECTED`，harness MCP tools 未注册；载体对**同端点** HTTP JSON-RPC（`initialize`→`lucy_catalog`→`lucy_read_source`→`lucy_query`）取证。≠ 经典 Hermes 全矩阵。 |

## 套件判定

**NOT PASS** — 门槛＝双档全契约冒烟全绿 **且** QLA-03 有证。本跑双档 `limitCapped` 绿但全脚本 exit≠0；QLA-03 有 Claude Code 证据。不得主张套件 PASS／S5／可上线。

## 不可主张

- 不得主张套件 PASS／S5／功能合同收口／可上线
- 不得把全脚本 exit≠0 说成「分档未生效」
- 不得把本窗 Claude Code 短会话等同于完整 Hermes benchmark 矩阵
