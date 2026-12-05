# UAT-SUITE-DB-INCREMENT-VISIBILITY

| 键 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 目的 | 证明：**同一张已接入表**只更新行数据后，Agent／MCP 重查即可看见新数；Lucy **不必** reindex／目录刷新／重启 |
| 验收面 | 纯 MCP（MySQL／Doris 主）＋旁路 SQL；Hive 仅 SQL（原生 MCP planned＝N/A）；无 WebUI 必做 |
| 环境 | 本机 Docker **lean**：demo-db MySQL；Hive HS2（SQL 臂）；SelectDB／Doris FE `:19030`（内表 MCP，不可用则 BLOCKED） |
| 造数 | `bash scripts/uat/seed-db-increment-visibility-fixtures.sh bootstrap\|inject-nov\|status [mysql\|doris\|hive\|all]` |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |
| 结果 | 只写 [`INDEX.md`](../../INDEX.md)；本套件 **≠** 功能合同收口；**≠** 可上线 |

## 统一协议（零 Lucy 运维）

1. `bootstrap`：活表／快照／cutoff 基线止于 10 月。
2. 基线问：`biz_date >= 2025-11-01` → **0 行**。
3. `inject-nov`：只写活表 3 行 11 月。
4. **禁止** reindex、语义发布、Catalog reload、改启用表、重启 Lucy。
5. 立刻再问同过滤 → 活表有 11 月；快照／cutoff 仍无（SQL 对照）。

## 引擎裁定

| 引擎 | 主张 |
|---|---|
| MySQL | SQL + MCP `lucy_query`（主证据） |
| Hive HS2 | **仅** beeline SQL 即时性；Agent/MCP = N/A（直连问数 planned） |
| Doris 内表 | SQL + MCP（SelectDB 类）；起不来 → 该臂 BLOCKED |

## 非目标

- 不实现物理新鲜度合同（P0-B／REQ-030-028）
- 不改客户库、不读客户表
- 不把 `lucy_freshness` 的 `semanticLayerUpdatedAt` 当成业务水位
- 不以「绑错快照对象」冒充同表增量结论
