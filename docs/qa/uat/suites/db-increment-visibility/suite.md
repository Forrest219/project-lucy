# UAT-SUITE-DB-INCREMENT-VISIBILITY

| 键 | 值 |
|---|---|
| 套件 ID | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 目的 | 复现／鉴别「库已增量（如 11 月），Lucy 问不出新数」；自造表，不用客户表 |
| 验收面 | 纯 MCP（主）＋旁路 SQL；无 WebUI 必做 |
| 环境 | 本机 Docker **lean**：demo-db MySQL；可选 SelectDB／Doris FE `:19030`；可选本机 Hive HS2 |
| 造数 | `bash scripts/uat/seed-db-increment-visibility-fixtures.sh bootstrap\|inject-nov\|status [mysql\|doris\|hive\|all]` |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |
| 结果 | 只写 [`INDEX.md`](../../INDEX.md)；本套件 **≠** 功能合同收口；**≠** 可上线 |

## 鉴别目标

| 断点 | 活表 `uat_fresh_sales` 灌 11 月后 | 快照 `uat_fresh_sales_snapshot` | cutoff 视图／拷贝 |
|---|---|---|---|
| SQL 旁路 | 有 11 月 | 仍止于 10 月 | 仍止于 10 月 |
| Lucy source 绑活表 | `lucy_query` 应有 11 月 | — | — |
| Lucy source 绑快照／cutoff | — | 仍无 11 月＝**绑错对象**复现 | 同左 |

## 非目标

- 不实现物理新鲜度合同（P0-B／REQ-030-028）
- 不改客户库、不读客户表
- 不把 `lucy_freshness` 的 `semanticLayerUpdatedAt` 当成业务水位
