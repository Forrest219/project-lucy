# 2026-12-05 Cursor — REQ-0170 隔离 lean R0（夹具补齐）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | Lane U／Task U-0：隔离栈＋多身份夹具；**非整套** |
| 编排 | [并行 S5 收口 Plan](../../../../../plans/lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md) |
| 环境 | 隔离 compose `lucy-aoc-req0170`；WebUI `http://127.0.0.1:55181`；MCP `http://127.0.0.1:57886/mcp`；MySQL `53309`；卷 `lucy-aoc-req0170_lucy-demo-data`（未改共享 demo） |
| 镜像 | `project-lucy:demo`＝`sha256:50d6901c…`；`gitSha=8214d4b9`／dirty；`ktxRuntime.ready=true` |
| 总判定 | **AOC-R0＝PASS**（本前置）。整套仍 **NOT PASS**（W-B／W-C 未跑）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## R0 清单

| 项 | 结果 | 证据 |
|---|---|---|
| 隔离项目／端口／新卷 | **PASS** | compose up；`inbox/20261205-req0170-aoc-isolate-up.log` |
| Docker healthy＋ktx ready | **PASS** | [health.json](evidence/health.json)／[environment.json](evidence/environment.json) |
| Auth required；Admin／Ops 登录 | **PASS** | `aoc_owner`（owner）／`aoc_ops`（operator）API 登录成功 |
| 窄 Explorer initialize＋基线问数 | **PASS** | Agent `demo_agent`＋Token；MCP initialize ok；`lucy_query`＋`connectionId=demo-mysql`＋`superstore_orders.order_count` 成交（[mcp-r0-probe.json](evidence/mcp-r0-probe.json)） |
| 双全启用表 Agent | **PASS** | `aoc_pe_1`／`aoc_pe_2` 绑 `lucy_admin`；initialize ok；可见 `demo-mysql`＋`demo-mysql-alt` |
| 配置助手 | **PASS** | `demo_config`＋`lucy_config`；initialize ok（无数据面 `connection_list` 为预期） |
| 双业务连接启停面 | **PASS** | 实例 `demo-mysql`＋`demo-mysql-alt`（alt 为 R0 夹具补丁，同库只读窄表）；另有 `lucy-ops` |
| 存量快照／指纹 | **PASS** | [admins/roles/agents-snapshot.json](evidence/)；[config-sha256.txt](evidence/config-sha256.txt) |
| open 模式入口 | **DEFERRED** | 归 W-C／AOC-13；不阻塞本 R0 关闭 |

## 夹具说明

- 第二业务连接 `demo-mysql-alt`：在隔离卷 `ktx.yaml` 增加，并复制 `semantic-layer/demo-mysql`→`demo-mysql-alt`，重启 `lucy` 后 PE Agent 目录可见双连接。
- Token 明文不入跑次；仅本机 `/tmp/aoc-token-*.txt` 会话文件。

## 判定

AOC-R0 前置关闭条件已满足 → **PASS**。整套仍待 W-A 汇总／W-B／W-C。
