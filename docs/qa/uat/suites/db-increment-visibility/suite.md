# UAT-SUITE-DB-INCREMENT-VISIBILITY

| 键 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 目的 | 证明：**同一张已接入表**只更新行数据后，Agent／MCP 重查即可看见新数；Lucy **不必** reindex／目录刷新／重启。并自造「库有新数、问数像没有」的断点（含 **SelectDB→Hive**） |
| 验收面 | 纯 MCP（MySQL／SelectDB 主）＋旁路 SQL；Hive 直连仅 SQL（原生 MCP planned＝N/A）；**SelectDB→Hive 外目录组合**见 `DIV-SH-*`；无 WebUI 必做 |
| 环境 | 本机 Docker **lean**：demo-db MySQL；Hive HS2；SelectDB／Doris FE `:19030`（内表 **或** 外目录 `hive.<schema>`） |
| 造数 | lean：`bootstrap`／`inject-nov`；**scale（≥1万行，日／小时）**：`bootstrap-scale`／`inject-scale-day`／`inject-scale-hour`；组合臂见 fixtures |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |
| 结果 | 只写 [`INDEX.md`](../../INDEX.md)；本套件 **≠** 功能合同收口；**≠** 可上线 |

## 统一协议（零 Lucy 运维）

1. `bootstrap`：活表／快照／cutoff 基线止于 10 月。
2. 基线问：`biz_date >= 2025-11-01` → **0 行**。
3. `inject-nov`：只写活表 3 行 11 月（组合臂：数据写在 **Hive**，经 SelectDB 外目录读）。
4. **禁止** reindex、语义发布、改启用表、重启 Lucy。（组合臂对 SelectDB `REFRESH CATALOG` 的要求见 `DIV-SH-*`，**不得**与 Lucy reindex 混写。）
5. 立刻再问同过滤 → 活表有 11 月；快照／cutoff 仍无（SQL 对照）。

## 引擎裁定

| 引擎／路径 | 主张 |
|---|---|
| MySQL | SQL + MCP（lean＋**scale 日／小时**） |
| Hive HS2 直连 | **仅** beeline SQL 即时性；Agent/MCP = N/A（直连问数 planned） |
| Doris／SelectDB **内表** | SQL + MCP；FE/BE 未 Alive → 该臂 BLOCKED |
| **SelectDB／Doris → Hive 外目录**（`DIV-SH-*`） | 数据在 Hive；Lucy 连 SelectDB FE，`database=hive.<schema>`；旁路 SQL（经 FE）＋ MCP；缺 catalog／BE／HMS → BLOCKED |
| **Scale 日／小时**（`DIV-SG-*`／`DIV-SH-SG-*`） | ≥`UAT_FRESH_MIN_ROWS`（默认 10000）；日表 `uat_fresh_day_sales`、小时表 `uat_fresh_hour_sales`；lean 不得顶替 |

## 非目标

- 不实现物理新鲜度合同（P0-B／REQ-030-028）
- 不改客户库、不读客户表
- 不把 `lucy_freshness` 的 `semanticLayerUpdatedAt` 当成业务水位
- 不以「绑错快照对象」冒充同表增量结论
- 不以 lab SelectDB→Hive PASS 主张客户生产 SelectDB 兼容已验收（发布取证另列）
