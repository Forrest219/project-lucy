# REQ-0246 夹具与真值

> 只定义本套件专属夹具；全局档位与复用规则以
> [CONVENTIONS.md](../../CONVENTIONS.md) 与
> [scale-baseline.md](../../scale-baseline.md) 为准。本套件为 **lean**，
> 不依赖万表规模。

## 1. 档位与隔离栈

| 项 | 值 |
|---|---|
| 档位 | `lean`（本机隔离 Docker） |
| Compose | [`deploy/compose/docker-compose.req0246-multi-engine-uat.yml`](../../../../../deploy/compose/docker-compose.req0246-multi-engine-uat.yml) |
| 项目名 | `lucy-req0246-uat` |
| Lucy 镜像 | `project-lucy:req0246-multi-engine-uat` |
| SQL Server 镜像 | `mcr.microsoft.com/mssql/server:2022-latest`（`linux/amd64`，≥2 GB） |
| StarRocks 镜像 | `docker.m.daocloud.io/starrocks/allin1-ubuntu:3.3.3`（`linux/amd64`；可用 `STARROCKS_IMAGE` 覆盖） |
| WebUI | `http://127.0.0.1:55246` |
| MCP | `http://127.0.0.1:57946/mcp` |
| SQL Server | `127.0.0.1:51437`（仅宿主调试；Lucy 容器内用 `mssql-db:1433`） |
| StarRocks MySQL | `127.0.0.1:59030`（Lucy 容器内用 `starrocks:9030`） |
| StarRocks HTTP | `127.0.0.1:58030` |
| 卷 | `lucy-req0246-data`、`starrocks-fe-meta`、`starrocks-be-storage` |

**保留策略**：默认 `down` 保留 named volume；只有明确弃用数据时才
`down -v`。跑次必须写明是否复用已有卷。

## 2. SQL Server 冻结真值

### 2.1 账号

| 账号 | 用途 | 权限 |
|---|---|---|
| `sa` | 仅容器初始化 | `sysadmin`；**禁止**写入 `ktx.yaml` |
| `lucy_ro` | Lucy 业务连接 | `lucy_demo`／`BIDM`／`BIODS` 的 `db_datareader`；无写／DDL；`private_schema` 不可见 |

密码来自 Compose 环境（UAT 默认值）：

+ `LUCY_REQ0246_SA_PASSWORD`（默认 `LucySa!Req0246Uat9`）
+ `LUCY_REQ0246_RO_PASSWORD`（默认 `LucyRo!Req0246Uat9`）

密码文件由 `lucy-data-init` 写到
`/data/lucy/.ktx/secrets/mssql-ro-password`；**不得**回显。

### 2.2 数据库与对象

| 数据库 | Schema | 对象 | 行数 | 用途 |
|---|---|---|---|---|
| `lucy_demo` | `dbo` | `orders(order_id PK, customer_id, region, amount DECIMAL(10,2), order_date)` | 6 | 干净真值；`East` 3 行／`300.00`，`West` 2 行／`200.00`，`North` 1 行／`100.00`；全量 `600.00` |
| `lucy_demo` | `dbo` | `people(region PK, manager)` | 3 | 第二张干净表 |
| `lucy_demo` | `wl_demo` | `orders(order_id PK, region, amount)` | 2 | 两段名首段∈live `sys.schemas`（warning 路径） |
| `lucy_demo` | `private_schema` | `secret_orders(order_id PK, amount)` | 0 | 对 `lucy_ro` 不可见；仅显式 `known_schemas` 可放行 |
| `BIDM` | `dbo` | `dm_app_test_voucher_sum(voucher_id PK, region, amount)` | 2 | 三段名合法；两段名 `BIDM.dm_app_test_voucher_sum` 复现 208 |
| `BIODS` | `dbo` | `uss_instance_info(instance_id PK, instance_name)` | 1 | 生产 `BIODS.uss_instance_info` 样本 |

`empty_stage` schema 由 `examples/sqlserver-demo/sqlserver/01-init.sql`
创建，无对象，用于 `SCHEMA_NOT_FOUND` 对照。

### 2.3 运行时反例连接

| 连接 id | `enabled_tables` | 期望 |
|---|---|---|
| `mssql-clean` | `dbo.orders`、`dbo.people` | 正常查询；`dbo.orders` 两段名放行 + `SQLSERVER_AMBIGUOUS_TWO_PART` |
| `mssql-dirty` | `BIDM.dm_app_test_voucher_sum` | 预存脏配置；运行时 208 归因 `sqlserver_missing_schema` |
| `mssql-knownschema` | `dbo.no_such_table` | 两段名首段∈`knownSchemas`；208 **不得**归因 |
| `mssql-threepart` | `BIDM.dbo.no_such_table` | 三段名；208 **不得**归因 |
| `mssql-noknown` | （无；仅发布探针） | blackhole 主机；探针失败 → `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE` |

### 2.4 blackhole

`mssql-blackhole` 使用 `busybox:1.36` 的 `nc -l -p 1433` 接受 TCP 连接
但永不响应，用于验证 10s 探针预算与锁释放。宿主不可达时本臂记
`BLOCKED`。

## 3. StarRocks 冻结真值

| 表 | 列 | 行数 | 用途 |
|---|---|---|---|
| `lucy_demo.orders` | `id`、`region`、`amount`、`中文列名`、`含 空格列`、`身份证号` | 2 | `dialectHint.nonAsciiColumns`；`身份证号` 由暴露台账排除 |
| `lucy_demo.wide_cn` | `id` + 55 个 `中文列_N` | 0 | `nonAsciiColumns` ≤50 项／≤4 KiB 截断 |

账号：`lucy_ro`／`LucySr!Req0246Uat9`（`GRANT SELECT ON lucy_demo.*`）。
密码文件：`/data/lucy/.ktx/secrets/starrocks-ro-password`。

连接：

| 连接 id | driver／engine | 期望 |
|---|---|---|
| `starrocks-req0246` | `mysql`／`starrocks` | 返回 `dialect=starrocks` + `dialectHint` |
| `starrocks-mysql-req0246` | `starrocks-mysql` | 归一为 `starrocks`，同样返回 hint |
| `mysql-plain-req0246` | `mysql`（无 engine） | **不得**出现任何 `dialect`／`dialectHint` 键 |

## 4. 受控 MCP 载荷（MEV-04／MEV-02 文本臂）

生产错误文本不稳定时，用
[`scripts/uat/req0246-multi-engine/mock-upstream.mjs`](../../../../../scripts/uat/req0246-multi-engine/mock-upstream.mjs)
作为受控上游：

```bash
# 终端 A：启动 mock
MOCK_PORT=17878 node scripts/uat/req0246-multi-engine/mock-upstream.mjs

# 终端 B：把 Lucy 指到宿主 mock（会重建 Lucy 容器）
LUCY_REQ0246_UPSTREAM_HOST=host.docker.internal \
LUCY_REQ0246_UPSTREAM_PORT=17878 \
docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat up -d --no-deps lucy

# 触发对应文本（放在 lucy_query 的任意字符串参数里）
#   __unexpected_paren__    -> Unexpected input '('
#   __identifier_quote__    -> mismatched input '`中文列名`'
#   __as_field_struct__     -> AS field + STRUCT(（下推守卫对照）
#   __sqlserver_208_zh__    -> 中文 208 文本 + structuredContent.errorNumber=208
#   __sqlserver_208_text_only__ -> 仅文本 208（无结构化码）
#   __sqlserver_noncontrolled_zh__ -> 非受控中文文本（应退回泛化 upstream_error）

# 恢复真实上游
docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat up -d --no-deps lucy
```

受控载荷只能证明代理层分类／收敛；跑次必须同时列出真实 SQL Server
208 与真实 StarRocks 元数据臂。

## 5. 项目模板与角色

模板目录：
[`scripts/uat/req0246-multi-engine/project-template`](../../../../../scripts/uat/req0246-multi-engine/project-template)。

| 文件 | 用途 |
|---|---|
| `ktx.yaml` | 8 个连接（5 SQL Server + 3 StarRocks/MySQL）；**不含** `known_schemas` |
| `config/known-schemas.yaml` | 回退白名单：`connections.mssql-clean=[private_schema]` |
| `webui/config/access.yaml` | 角色／Token／表选择器 |
| `semantic-layer/**` | 干净 source、运行时反例 source、StarRocks 中文列 source |

### 5.1 Token（UAT 固定值）

| 标签 | 明文（仅本机） | SHA-256 |
|---|---|---|
| `lucy-req0246-mssql-full-token` | `lucy-req0246-mssql-full-token` | `e1aa541e843e992ee1690440e3434d712c4235b096bf40e7e01ae8cbc7189ee3` |
| `lucy-req0246-mssql-east-token` | `lucy-req0246-mssql-east-token` | `705fe3e712122824703050367d50a19ad36aca568cc718ae4c49f9cca3f7d8e2` |
| `lucy-req0246-mssql-none-token` | `lucy-req0246-mssql-none-token` | `298f24a663497fcfc885e1739436cb49ff8785130af5c385a654bee3739c23c5` |
| `lucy-req0246-starrocks-full-token` | `lucy-req0246-starrocks-full-token` | `a48e9ebcf32ebb03b7d6ccdb4fcd7a9d3eae91f12a184bbdf81fd210ed173413` |
| `lucy-req0246-starrocks-none-token` | `lucy-req0246-starrocks-none-token` | `42e070eb7cd86a7c45680b006ae0be38d53753b6d426721b9af948715a5fc34c` |

跑次报告只写标签与 SHA-256，不写明文。

## 6. 字段暴露台账

| 文件 | 用途 |
|---|---|
| [`fixtures/starrocks-req0246-orders-exposure.yaml`](fixtures/starrocks-req0246-orders-exposure.yaml) | 排除 `身份证号`（trimmed） |
| [`fixtures/starrocks-req0246-orders-exposure-cleanup.yaml`](fixtures/starrocks-req0246-orders-exposure-cleanup.yaml) | `excluded_columns: []`（full_expose 清理） |

发布方式（管理员会话）：

```bash
# validate
curl -sS -X POST http://127.0.0.1:55246/api/semantic-assets/validate \
  -H 'content-type: application/json' -b "$COOKIE" \
  --data @<(jq -n --rawfile content fixtures/starrocks-req0246-orders-exposure.yaml \
    '{kind:"fieldExposure", files:[{filename:"starrocks-req0246-orders-exposure.yaml", content:$content}]}')

# publish
curl -sS -X POST http://127.0.0.1:55246/api/semantic-assets/publish \
  -H 'content-type: application/json' -b "$COOKIE" \
  --data @<(jq -n --rawfile content fixtures/starrocks-req0246-orders-exposure.yaml \
    '{kind:"fieldExposure", files:[{filename:"starrocks-req0246-orders-exposure.yaml", content:$content}]}')
```

实际请求体以 `webui/docs/03-api-spec.md` 的 semantic-assets 小节为准；
跑次记录原始请求（脱敏）与响应。

## 7. 清理

```bash
# 1) 清理字段暴露台账
#    重新 publish cleanup 台账（excluded_columns: []）

# 2) 恢复 mock 上游（若使用）
docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat up -d --no-deps lucy

# 3) 保留卷，停止栈
docker compose -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat down

# 4) 仅在明确弃用数据时
# docker compose -f ... -p lucy-req0246-uat down -v
```

## 8. 禁写

- 不写客户生产环境；不读取 `.ktx/secrets/` 内容；不在报告中输出
  Token／密码／连接串。
- 不把 mock／受控载荷结果写成真实上游 PASS。
- 不把「列不存在」上游错误冒充 `field_not_exposed` PASS。
- 测后不清理字段暴露台账、不恢复 mock 上游，整套不得 PASS。
