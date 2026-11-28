# UAT-SUITE-QUERY-BIND-BLAST — Wave 2 GAP 补跑

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 承接 | [2026-11-28-cursor-qb-wave12](2026-11-28-cursor-qb-wave12.md)（Wave 1＋QB-01／06；QB-02～05 曾 BLOCKED） |
| 环境 | 本机 Docker demo **lean**；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881` |
| 脚本 | `inbox/uat-qb-wave2-gapclose.mjs`；证据 JSON `inbox/2026-11-28-uat-qb-wave2-gapclose.json`＋`inbox/2026-11-28-uat-qb05.json` |
| 汇总 | **QB-01～05 全 PASS**；夹具已还原（ktx／schema／物理表无 `uat_qb_*` 残留） |

## 用例

| ID | 结果 | 说明 |
|---|---|---|
| UAT-QB-01 | **PASS** | `CREATE uat_qb_new_table`（无 Manifest）；三好表 query 成功；新表 catalog 不可见／不可查；`DROP` |
| UAT-QB-02 | **PASS** | `ALTER superstore_orders ADD uat_qb_extra`；`total_sales` 仍成交；`DROP COLUMN` |
| UAT-QB-03 | **PASS** | 牺牲表 `uat_qb_sac` 经 Schema Manifest append＋enable 后 `DROP`；validate 出 `QUERY_BIND_TABLE_MISSING`；坏表 query 失败；三好表成功 |
| UAT-QB-04 | **PASS** | 牺牲表缺列后 validate 出 `QUERY_BIND_COLUMN_MISSING`；引用 measure 失败；三好表成功 |
| UAT-QB-05 | **PASS** | 无 join 主路径 `superstore_orders.total_sales` 成交；`dimensions` 指向不存在 `uat_qb_missing_join_target.id` 失败；returns／people 兄弟成交（`inbox/2026-11-28-uat-qb05.json`） |

## 环境注记

- Append Manifest 时曾触发 `MIRROR_SYNC_FAILED`／`semantic_recovery_required`；以恢复日志 `originalBase64` 三路对齐（config／SL／runtime）并关闭 journal 后继续。
- ≠ 可上线；本补跑关闭 Wave 2 DDL GAP。
