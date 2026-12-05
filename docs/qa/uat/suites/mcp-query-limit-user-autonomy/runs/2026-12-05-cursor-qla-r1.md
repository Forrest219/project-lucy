# REQ-0192 QLA r1 — 双档 limitCapped 冒烟

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY` |
| 跑次 | `2026-12-05-cursor-qla-r1` |
| 环境 | 本机 Docker demo；MCP `http://127.0.0.1:57881/mcp`；镜像 `project-lucy:demo` `sha256:467d9230…` |
| 指纹 | `gitSha=ea4e8da5…`；`gitDirty=true` |
| 判定 | **QLA-01／02（limitCapped）PASS**；整脚本其它断言未全绿；**QLA-03 NOT RUN**；套件 **NOT PASS** |

## R0

- `/api/health` ok；ktx ready。
- 新建 Agent `uat_qla_0192_int`（`workloadClass: integration`）并签发短期 Token；`demo_agent` 另签 interactive Token（明文不入库）。

## QLA-01／02

命令（证据在 `inbox/req0192-qla/`，Token 未写入仓库）：

```bash
node scripts/smoke/lucy-r1-mcp-contract-smoke.mjs \
  --proxy-url http://127.0.0.1:57881/mcp \
  --connection demo-mysql --source superstore_orders \
  --measure superstore_orders.order_count --dimension superstore_orders.region \
  --forbid-tool sql_execution --forbid-source forbidden_source \
  --forbid-measure forbidden_source.revenue \
  --token "$TOKEN" --expected-max-limit <1000|10000> --expected-default-limit 100 \
  --out inbox/req0192-qla/<tier>-evidence.json
```

| 档 | expected max | `checks.limitCapped` | 脚本 exit | 其它失败（摘） |
|---|---:|---|---:|---|
| interactive | 1000 | **pass** | 1 | `toolSurface`／`toolSchemas`／`forbiddenToolRejected`／`concurrencyGuardrail`／`freshness`／`beginQuestion` |
| integration | 10000 | **pass** | 1 | 同上族 |

**SC-06 主断言（双档 cap）**：本窗视为 **PASS**。全契约冒烟未绿灯 ≠ 套件 PASS。

## QLA-03

**NOT RUN**（Spec 09 §7 安全回归＋Hermes benchmark 未开）。

## 不可主张

- 不得主张套件 PASS／S5／可上线  
- 不得把全脚本 exit≠0 说成「分档未生效」（`limitCapped` 已双档 pass）
