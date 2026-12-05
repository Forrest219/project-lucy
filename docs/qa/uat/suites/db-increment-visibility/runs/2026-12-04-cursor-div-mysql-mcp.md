# UAT-DIV MySQL MCP 实证 — 2026-12-04

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 档位 | lean |
| 引擎 | MySQL `demo-db`／`dataforai` |
| WebUI | `http://127.0.0.1:55176` |
| MCP | `http://127.0.0.1:57881/mcp` |
| 容器 | `compose-lucy-1` healthy |
| 身份 | `demo_agent`／Role `demo_readonly`（临时 Token，明文不入库） |
| 实例 `gitSha` | `379be24d3877d5268e14855eeeb42d6872f08825`（`/api/health`；dirty） |
| 总判 | **SQL＋MCP 差分 PASS（MySQL 臂）**；Doris 仍 BLOCKED；Hive SQL 曾验、本跑次未重开 MCP |

## 夹具

- `uat_fresh_sales`（活表）／`uat_fresh_sales_snapshot`（故意不更新）／`uat_fresh_sales_cutoff`（`< 2025-11-01` 视图）
- 旁路 SQL `status`：live max=`2025-11-25` nov_rows=3；snapshot／cutoff nov_rows=0

## MCP 用例（同形 `lucy_query`，`biz_date >= 2025-11-01`）

| Case | Source | rowCount | 结果 |
|---|---|---|---|
| DIV-02 | `uat_fresh_sales` | **3** | PASS：`2025-11-03`／`11-12`／`11-25`，金额 400／450／500 |
| DIV-03 | `uat_fresh_sales_snapshot` | **0** | PASS：空结果 + `next_step.kind=empty_result` |
| DIV-04 | `uat_fresh_sales_cutoff` | **0** | PASS：空结果 + `next_step.kind=empty_result` |

## 结论

在 Lucy 问数路径上复现了用户体感：**同一连接、同一期过滤，绑活表读得到 11 月；绑滞后快照／cutoff 读不到。**  
这与「库已增量」不矛盾——断点在**语义绑定的物理对象**，不是「Lucy 缓存住旧物理行」。

## 禁止项核对

- 未使用客户表
- 跑次未写入 Bearer／密码
