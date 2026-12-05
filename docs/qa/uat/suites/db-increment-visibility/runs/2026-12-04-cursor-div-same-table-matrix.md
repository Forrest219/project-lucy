# DIV 同表增量矩阵汇总 — 2026-12-04

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 档位 | lean |
| Lucy | `compose-lucy-1`；WebUI `:55177`／MCP `:57882`；`gitSha=12afa6a8…` |
| 分臂 | [MySQL MCP](2026-12-04-cursor-div-mysql-same-table.md) · [Hive SQL](2026-12-04-cursor-div-hive-sql.md) · [Doris BLOCKED](2026-12-04-cursor-div-doris-blocked.md) |

## 矩阵

| 引擎 | SQL 同表即时 | MCP／Agent 同表零运维 | 判定 |
|---|---|---|---|
| MySQL | PASS | PASS（`rows=[['2025-11',3]]`，inject 后 ~399ms，无 reindex） | **PASS** |
| Hive HS2 | PASS（boot nov=0 → inject nov=3；snapshot 仍 0） | N/A（原生 Hive MCP planned） | SQL **PASS**／MCP N/A |
| Doris 内表 | 未达（BE Alive=false） | 未跑 | **BLOCKED** |

## 给用户的操作清单（本跑次结论）

| 场景 | Lucy 要做的事 |
|---|---|
| **同一张已接入表只增行／改行**（本机 MySQL 已实证） | **无**。Agent 重新提问／重新 `lucy_query` 即可 |
| 新表／新列／改指标或 segment | 启用表＋授权＋语义发布／reindex |
| 连接串／账密变更 | 走连接写路径后的执行层热重载 |
| Hive 分区仅在 Metastore 可见性变化 | **数仓侧** refresh／分区可见；不是语义 reindex |
| 原生 Hive 经 Lucy Agent 问数 | 产品仍 `planned`；仓侧可读 ≠ Lucy Hive Agent 已交付 |

**不要**把 `lucy_freshness`（现网 `metadata_only`）或成功查数块的 `cutoff=not_checked` 当成「物理数据已更新」证明。

## 套件结论（测试台）

- 主证据臂 MySQL：**PASS**
- Hive SQL：**PASS**（MCP N/A 已披露）
- Doris：**BLOCKED**（有根因）
- 整套：**PASS WITH GAP**（Doris 臂缺口；≠ 功能合同收口；≠ 可上线）
