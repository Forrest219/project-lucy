# DIV MySQL same-table — 2026-12-04

| 键 | 值 |
|---|---|
| 套件 | `UAT-SUITE-DB-INCREMENT-VISIBILITY` |
| 引擎臂 | MySQL（主） |
| 档位 | lean |
| 环境 | `compose-lucy-1` WebUI `:55177`／MCP `:57882`；demo-db `:53307`（与抢口的 `lucy-demo-split-*` 隔离） |
| gitSha | `12afa6a895e43c11f0f5f025cb1ca9e3cfc66fcd`／`gitDirty=false` |
| Agent | `demo_agent`（Token 不入库） |
| 零运维 | inject 后未 reindex／未发布／未 reload／未改启用表／未重启 Lucy |

## 协议结果

| 步骤 | 结果 |
|---|---|
| DIV-R0 bootstrap | live／snapshot／cutoff 各 5 行，max=`2025-10-28`，nov=0 |
| 基线 MCP `lucy_query`（活表，`biz_date >= 2025-11-01`） | `rows=[]`／`totalRows=0`（~2291 ms） |
| inject-nov | live max=`2025-11-25` rows=8 nov=3；snapshot／cutoff 仍止于 10 月 |
| 立即 MCP 同形查询（零运维） | `rows=[['2025-11', 3]]`／`totalRows=1`（~399 ms） |
| 对照快照 MCP | `rows=[]`／`totalRows=0` |

## 判定

- **UAT-DIV-R0** PASS
- **UAT-DIV-01** PASS
- **UAT-DIV-02** PASS（同表行增量，Agent／MCP 重查即可见）
- **UAT-DIV-03** PASS（可选对照）

**结论**：已接入的同一张 MySQL 表只增行时，Lucy **不需要**任何运维操作；Agent 重新 `lucy_query` 即可看到新数。
