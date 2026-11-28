# UAT-SUITE-BUDGET-CONTINUITY — 夹具

| 项 | 要求 |
|---|---|
| 环境档 | **lean**（`npm run demo:upgrade`）；无规模前置 |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 数据 | demo 现成 `demo-mysql`／`superstore_orders`（或等价可见源） |
| 身份 | MCP-PERF Token 池（`~/.lucy-secrets/mcp-perf-tokens.json`）；证据只留 token 名＋sha256 前 12 位 |
| Agent | Claude Code CLI（本机登录态）；`--mcp-config`＋`--strict-mcp-config`；前台单进程（勿 nohup 长会话） |
| 预算开关 | 默认开启自动续窗；BC-05 可选臂才设 `LUCY_BUDGET_AUTO_ESCAPE=0` |
| 禁止 | 跑次／套件正文写入 Bearer 明文；用 `-c` 多进程冒充同 MCP session |
