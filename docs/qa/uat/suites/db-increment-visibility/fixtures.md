# Fixtures — UAT-SUITE-DB-INCREMENT-VISIBILITY

| 键 | 值 |
|---|---|
| 前缀 | `uat_fresh_`（库／表／source 一律带此前缀；测后可删） |
| MySQL | compose `demo-db`（容器常名 `compose-demo-db-1`）；库 `dataforai`；宿主口 `${LUCY_DEMO_MYSQL_HOST_PORT:-53306}` |
| SelectDB／Doris | `deploy/compose/docker-compose.doris-hive-uat.yml`；FE MySQL `127.0.0.1:19030`；库 `uat_freshness` |
| Hive | `deploy/compose/docker-compose.uat-hive-local.yml`；HS2 `lucy-uat-hive-hs2`；库 `uat_freshness` |
| WebUI／MCP | `http://127.0.0.1:55176`／`http://127.0.0.1:57881/mcp`（以实际映射为准） |
| Lucy 容器 | `compose-lucy-1`（标准 demo） |
| 语义模板 | [fixtures/semantic/](fixtures/semantic/)（双写进容器；**不**改 `examples/docker-demo` 常备模板） |
| 造数 | `bash scripts/uat/seed-db-increment-visibility-fixtures.sh` |

## 对象

| 对象 | 含义 | `inject-nov` 行为 |
|---|---|---|
| `uat_fresh_sales` | 活事实表（主测） | **写入** 2025-11 三行 |
| `uat_fresh_sales_snapshot` | 故意滞后的镜像（对照） | **不更新** |
| `uat_fresh_sales_cutoff` | 业务日 `< 2025-11-01` 视图／拷贝（对照） | **不更新** |

## MCP 前置（MySQL／Doris）

1. 表已 `bootstrap`。
2. schema 片段并入 `_schema/dataforai.yaml`（或 Doris 对等）。
3. overlay `uat_fresh_sales.yaml` 双写。
4. `ktx.yaml` `enabled_tables` 含该表；Role／Agent 可 `lucy_query`。
5. 一次发布／reindex **仅**为挂上语义（夹具准备），**不算** inject 后的运维。
