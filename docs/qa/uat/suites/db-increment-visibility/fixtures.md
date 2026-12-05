# Fixtures — UAT-SUITE-DB-INCREMENT-VISIBILITY

| 键 | 值 |
|---|---|
| 前缀 | `uat_fresh_`（库／表／source 一律带此前缀；测后可删） |
| MySQL | compose `demo-db`（容器常名 `compose-demo-db-1`）；库 `dataforai`；宿主口 `${LUCY_DEMO_MYSQL_HOST_PORT:-53306}` |
| SelectDB／Doris **内表** | `deploy/compose/docker-compose.doris-hive-uat.yml`；FE MySQL `127.0.0.1:19030`；库 `uat_freshness`（`seed … doris`） |
| Hive 直连 | `deploy/compose/docker-compose.uat-hive-local.yml`；HS2 `lucy-uat-hive-hs2`；库 `uat_freshness`（`seed … hive`） |
| **SelectDB→Hive 组合** | 见下节；数据只写 Hive；经 FE 外目录读 |
| WebUI／MCP | `http://127.0.0.1:55176`／`http://127.0.0.1:57881/mcp`（以实际映射为准） |
| Lucy 容器 | 标准 demo（如 `compose-lucy-1`）；须能 TCP 到 FE `:19030`（容器内常用 `host.docker.internal:19030`） |
| 语义模板 | [fixtures/semantic/](fixtures/semantic/)（双写进容器；**不**改 `examples/docker-demo` 常备模板） |
| 造数 | lean：`bootstrap`／`inject-nov`；**scale**：`bootstrap-scale`／`inject-scale-day`／`inject-scale-hour` |

## 对象（各引擎同名）

| 对象 | 含义 | `inject-nov` 行为 |
|---|---|---|
| `uat_fresh_sales` | 活事实表（主测） | **写入** 2025-11 三行 |
| `uat_fresh_sales_snapshot` | 故意滞后的镜像（对照） | **不更新** |
| `uat_fresh_sales_cutoff` | 业务日 `< 2025-11-01` 视图／拷贝（对照） | **不更新** |

## MCP 前置（MySQL／SelectDB 内表）

1. 表已 `bootstrap`。
2. schema 片段并入对应 `_schema`。
3. overlay `uat_fresh_sales.yaml` 双写。
4. `ktx.yaml` `enabled_tables` 含该表；Role／Agent 可 `lucy_query`。
5. 一次发布／reindex **仅**为挂上语义（夹具准备），**不算** inject 后的运维。

---


## 规模与粒度档（scale，默认门槛 ≥ 10 000 行）

lean 小表（`uat_fresh_sales*`）保留给冒烟／断点复现。**大数据量、日／小时粒度**走本档，不得用 lean 冒充 scale PASS。

| 键 | 默认 | 环境变量 |
|---|---|---|
| 行数下限 | 10000 | `UAT_FRESH_MIN_ROWS` |
| 日表 sku 维 | 100 | `UAT_FRESH_DAY_SKU` |
| 小时表 sku 维 | 10 | `UAT_FRESH_HOUR_SKU` |
| 造数 | `bootstrap-scale`／`inject-scale-day`／`inject-scale-hour`／`status-scale` | 见 seed 脚本头注释 |
| 生成器 | [`scripts/uat/div-scale-generate.py`](../../../../../scripts/uat/div-scale-generate.py) | — |

### Scale 对象

| 对象 | 粒度 | bootstrap | inject |
|---|---|---|---|
| `uat_fresh_day_sales` | **日**（`biz_date`＋region＋sku） | 2025-07-01…10-31，≥10 000 行；snapshot 拷贝；cutoff＝`<2025-11-01` | 写入 2025-11-01…11-15（snapshot／cutoff 不动） |
| `uat_fresh_hour_sales` | **小时**（`biz_ts`＋region＋sku） | 2025-09-01 00:00…10-20 23:00，≥10 000 行；snapshot／cutoff 同口径 | 写入 2025-11-01 00:00…11-05 23:00 |
| `*_snapshot`／`*_cutoff` | 同主表 | 镜像／截止拷贝 | inject **不更新** |

语义模板：[fixtures/semantic/demo-mysql/uat_fresh_day_sales.yaml](fixtures/semantic/demo-mysql/uat_fresh_day_sales.yaml)、[uat_fresh_hour_sales.yaml](fixtures/semantic/demo-mysql/uat_fresh_hour_sales.yaml)。  
SelectDB→Hive 组合臂 scale：数据仍只写 Hive scale 表，经 FE `hive.uat_freshness.uat_fresh_day_sales`／`…_hour_sales` 读；见 `DIV-SH-SG-*`。

### 引擎覆盖

| 引擎 | scale seed |
|---|---|
| MySQL | **已实现** |
| Hive | **已实现**（CSV `LOAD DATA LOCAL`） |
| Doris 内表 | seed 暂 BLOCKED（可后补）；组合臂用 Hive scale＋外目录 |


## SelectDB → Hive 组合（`DIV-SH-*`）

客户同形：`Lucy → SelectDB／Doris FE（MySQL 协议）→ CREATE CATALOG（Hive HMS）→ Hive 表`。  
本臂 **不**走 Lucy 原生 Hive JDBC（仍 planned）。

### 拓扑与入口

| 项 | 约定 |
|---|---|
| Doris／SelectDB 栈 | `docker compose -f deploy/compose/docker-compose.doris-hive-uat.yml up -d`；容器 `lucy-uat-doris-fe`／`lucy-uat-doris-be`；宿主 FE MySQL `:19030` |
| Hive 栈 | `docker compose -f deploy/compose/docker-compose.uat-hive-local.yml up -d`；HMS＋HS2；库 `uat_freshness` |
| 网络 | FE／BE 与 HMS 须互通；本机 lab 常把相关容器接入同一 Docker 网络（参照 large-schema／catalog-scan lab；seed／setup 脚本可处理） |
| 外目录 | `bash scripts/uat/setup-doris-hive-catalog.sh`（或等价）创建 catalog，默认名 `hive`，指向 HMS |
| 造数 | **只** `seed … hive`（bootstrap／inject-nov）；**不要**用 `seed … doris` 冒充组合臂 |
| 旁路 SQL（经 FE） | `SELECT … FROM hive.uat_freshness.uat_fresh_sales`（三段名以实际 catalog／db 为准） |
| Lucy 连接 | 类型按现网 MySQL／Doris 连接；`host`＝FE；`port`＝9030／宿主映射 19030；`database`＝`hive.uat_freshness`（或产品允许的 catalog.schema 写法） |
| 语义／启用表 | source 物理表指向 **外目录下的** `uat_fresh_sales`（connectionId＝该 SelectDB 连接，不是 `demo-mysql`） |

### 运维边界（写进用例期望）

| 动作 | 谁做 | 是否算「Lucy 运维」 |
|---|---|---|
| Hive 同表 `INSERT` 行增量 | 数仓／seed | 否 |
| SelectDB `REFRESH CATALOG hive`（或文档等价） | **数仓／FE 侧** | **否**（不是 `ktx admin reindex`） |
| Lucy reindex／语义发布 | Lucy | 仅夹具挂语义时允许；inject 后禁止当作行可见前提 |
| 新建 Hive 分区后未 refresh | — | `DIV-SH-04` 复现臂：FE 侧可能仍看不到新分区 |

### 分区夹具（`DIV-SH-04`／`DIV-SH-05`）

当前 `seed … hive` 默认表为 **非分区** Parquet。分区臂须另备：

- 受管表（示例名）`uat_fresh_sales_part`，`PARTITIONED BY (biz_month STRING)` 或等价；
- bootstrap 只建到 2025-10；inject-nov＝`ALTER TABLE … ADD PARTITION`（或动态分区落地）＋写入 11 月行；
- 对照：ADD 后 **不** `REFRESH CATALOG` 经 FE 查询 vs refresh 后再查。

无分区夹具时：`DIV-SH-04`／`05` 记 **BLOCKED（夹具）**，不得用非分区表冒充 PASS。

### 阻断与禁令

- BE `Alive=false`、catalog 未建、HMS 不可达 → 组合臂 **BLOCKED**，不得用 MySQL 臂或 Hive 直连 SQL 冒充。
- 禁止把「只 beeline 通」写成 SelectDB→Hive MCP PASS。
- 禁止把 lab PASS 写成客户生产 SelectDB 兼容验收。
