# UAT-DIV kscc Agent：注入后立刻问询 — 2026-12-05

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 档位 | MySQL **scale**（日／小时表 bootstrap ≥1万行）＋ lean 活表 |
| 引擎 | MySQL `compose-demo-db-1`／`dataforai` |
| WebUI | `http://127.0.0.1:55177` |
| MCP | `http://127.0.0.1:57882/mcp` |
| 容器 | `compose-lucy-1` healthy |
| Agent | `demo_agent`／Role `demo_readonly`（标签 `div-kscc-v2`；明文不入库） |
| 问询通道 | `kscc -p --bare --strict-mcp-config --dangerously-skip-permissions`（委托人授权） |
| 实例 | `lucyVersion=0.40.0`／`gitSha=12afa6a895e43c11f0f5f025cb1ca9e3cfc66fcd` |
| 总判 | **10/10 PASS**（另含 09b 清会话二次 inject）；同表零 Lucy 运维；≠ 功能合同收口；≠ 可上线 |

## 清除记录口径

- **已清**：每场独立 `kscc -p` 进程、独立工作目录子目录、`--no-session-persistence`、独立 `mcp.json`；09→09b 强制新会话。
- **未洗绿**：未删 `audit.sqlite`／共享会话；凭据仅 `/private/tmp/lucy-div-kscc-20261205/`（0600）。

## 前置（夹具一次，不算注入后运维）

- `bootstrap-scale mysql`：日表 12300／小时表 12000（cutoff=0）。
- 语义：日／小时 live 写入 schema Manifest＋overlay；`enabled_tables`／ACL 含 `uat_fresh_day_sales`／`uat_fresh_hour_sales`；catalog reload＋reindex；新 Token 刷新策略快照。
- 注入后：**禁止** reindex／重启／改启用表。

## 场次矩阵（注入 → 立刻 kscc 问询 → SQL oracle）

证据根：[`inbox/div-kscc-20261205/`](../../../../../inbox/div-kscc-20261205/)（无 Bearer）。逐场见 `scenes/<id>/`：`prompt.txt`／`answer.txt`／`oracle-*.tsv`／`inject.log`／`verdict.json`。

| # | 注入 | Oracle（注入后要点） | Agent 答与判定 | 耗时 |
|---|---|---|---|---|
| 01 | `inject-scale-day` | day Nov 行数 **1505**／额 **101430.00** | 报 1,505／101,430.00 → **PASS** | ~8s |
| 02 | 追加 5 行日表 | 行数 **1510**／额 **117855.00**（相对 01 上升） | 报 1,510／117,855.00 → **PASS** | ~8s |
| 03 | `inject-scale-hour` | hour 11-01 行 **240** | 合计与分时可见 → **PASS** | ~20s |
| 04 | 抬高峰 18:00 | 顶峰小时 **18:00**／**266732.60** | 正确指认 18:00 → **PASS** | ~32s |
| 05 | lean `inject-nov` | 活表 Nov **3**／**1350** 量级 | 活表数字一致 → **PASS** | ~11s |
| 06 | 日表按区追加 | 分区 EAST／WEST 等汇总 | 分区金额表 → **PASS** | ~8s |
| 07 | 点名 18:00 桶 | 18:00 合计上升至 **279077.60** | 桶合计／行数 → **PASS** | ~44s |
| 08 | lean EAST posted／draft | EAST 分 status 汇总 | 过账口径说明 → **PASS** | ~21s |
| 09 | 日表再 +1 行 | 行数 **1513** | 报 1,513 → **PASS** | ~44s |
| 09b | 清会话后再 +1 | 行数 **1514** | 报 1,514（非会话缓存）→ **PASS** | ~10s |
| 10 | 清空 Nov lean → `inject-nov` | 清零后恢复 **3**／**1350.00** | 报 3／1,350.00 → **PASS** | ~9s |

## 结论

在本机 Docker compose MySQL 上，**同表只写行、零 Lucy 运维**后，真实 kscc Agent 自然语言问询能立刻读到新数（含 scale 日／小时与 lean 活表；清会话后累计仍可见）。  
本跑次证明 Agent 臂即时性；**不**主张 SelectDB→Hive（`DIV-SH-*`）或 Doris 内表已通。

## 禁止项核对

- 未使用客户表
- 跑次未写入 Bearer／密码
- 未删共享审计洗绿
- 注入后未做 Lucy reindex／重启
