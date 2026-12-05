# DIV Hive SQL same-table — 2026-12-04

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 引擎臂 | Hive HS2（**仅 SQL**） |
| 档位 | lean |
| 环境 | `lucy-uat-hive-hs2`／`lucy-uat-hive-hms`；库 `uat_freshness` |
| Agent／MCP | **N/A**（Lucy 真 HS2 JDBC worker 仍 `planned`／合成维；不得主张原生 Hive MCP 问数已通） |
| 零运维 | inject 后未触碰 Lucy |

## 协议结果

| 步骤 | 结果 |
|---|---|
| DIV-R0 bootstrap（含 warehouse 目录清除） | live／snapshot／cutoff 各 5 行，max=`2025-10-28`，nov=0 |
| inject-nov | live → 8 行，nov=3，max=`2025-11-25` |
| 立即 beeline 再查（零 Lucy 操作） | live nov=3；snapshot nov=0、max 仍 10 月 |

## 判定

- **UAT-DIV-R0** PASS（Hive）
- **UAT-DIV-01** PASS（仓侧同表灌数后立刻可读）
- **UAT-DIV-02** N/A（Hive MCP planned）

**对用户话术**：Hive 仓侧「同表增量立刻可见」成立，且不依赖 Lucy reindex。这不等于 Lucy 原生 Hive Agent 问数已交付；客户若经 SelectDB／Doris 外连 Hive，走该网关的 MCP 臂另证。
