# REQ-0292 P0-2 `sn` SQL Server 冒烟（2026-12-22）

| 元数据 | 内容 |
|---|---|
| 任务 | 补跑 REQ-0292（`LUCY-031`）P0-2 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）SQL Server 冒烟 |
| 路径判定 | **路径 A 只读探查执行且未通过**（现场可达但 `sn` 仍 `visibility: hidden`，查询被 `field_exposure_unavailable` 拒绝）；**回退路径 B 本地隔离 SQL Server 执行完成** |
| 跑次结论 | `LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`（不得冒充客户现场验收；`REQ-0292` 保持 `S4`，是否接受本地等效验收待负责人裁决） |
| 分支 / 提交 | 本机 `main` @ `dfc0c8c41559505a5959de71425580fa3f5de9ed`，`gitDirty=true` |
| 镜像 | Lucy：`project-lucy:local` `sha256:0b3a12501c08c82d8a0b9e0e7f8bdeda9308cd7887dcc5cf57760e13c30afd61`（临时 tag 为 `project-lucy:sqlserver-demo`，用后已 untag）；SQL Server：`mcr.microsoft.com/mssql/server:2022-latest` `sha256:aa8b3d8c1fcfbc2613c30c9f47df4cdb83cca7d1af3793809be23d9268dc8aff`（`linux/amd64`） |
| 运行版本 | Lucy `0.43.0`，KTX `0.16.0`（`/api/health` 实测 `gitSha=dfc0c8c4…`、`gitDirty=true`） |
| 栈 | Docker 29.8.2；Compose 文件 `deploy/compose/docker-compose.sqlserver-demo.yml`；项目名 `lucy-uat-req0292-mssql`；WebUI `http://127.0.0.1:55392`；MCP `http://127.0.0.1:57932/mcp`；SQL Server `127.0.0.1:52433` |
| 执行时间（CST） | 2026-12-22 00:18–00:34（UTC 2026-12-21T16:18Z–16:34Z） |
| 夹具 | `fixture/02-seed-bidw.sql`（数据库 `BIDW`，表 `dbo.dwd_cost_gpu_server_price_info_dtl`，4 行合成数据）、`fixture/overlay-sn-hidden.yaml`、`fixture/overlay-sn-public.yaml` |

## 路径 A：现场实例只读冒烟（未修改现场）

**原则**：仅只读探测与查询；未修改现场配置、未写入或删除 `.ktx-ui/semantic-execution-stale.json`、未重启服务；凭据取自本机既有授权 Token，未在命令输出、日志或本报告落盘明文 Token。

1. **连通性与实例版本**：
   - `GET http://10.69.95.109:8276/api/health` → HTTP 200；
   - `/api/health` 返回：`lucyVersion=0.40.0`、`gitSha=29b418375ef5bb3dc38951b5378b6710ad9742ce`、`gitDirty=false`、`bundledKtxVersion=0.16.0`、`ktxRuntime.ready=true`；
   - 未携带凭据访问 `http://10.69.95.109:8277/mcp` → HTTP 401；使用既有授权凭据 `initialize` → HTTP 200，`serverInfo={name:"ktx", version:"0.16.0"}`，返回 `Mcp-Session-Id`。
2. **`lucy_catalog`**：可见连接含 `sql_server`；目标源条目为：
   - `connectionId=sql_server`、`schema=bidw`、`sourceName=dwd_cost_gpu_server_price_info_dtl`、`table=bidw.dbo.dwd_cost_gpu_server_price_info_dtl`、`grain=[dt, sever_id]`。
3. **`lucy_read_source`**（`{connectionId:"sql_server", sourceName:"dwd_cost_gpu_server_price_info_dtl"}`）：
   - HTTP 200，返回 `yaml`（8891 字符）；
   - `columns` 中 `sn` 存在，但**仍带 `visibility: hidden`**（不是“无 hidden 标记”的修复后状态）。
4. **`lucy_query`**（`dimensions:[{field:"dwd_cost_gpu_server_price_info_dtl.sn"}]`，`filters:[{field:"dwd_cost_gpu_server_price_info_dtl.dt", op:"eq", value:"2026-12-09"}]`，`limit:5`）：
   - HTTP 200，`result.isError=true`；
   - 返回：`Access denied: field_exposure_unavailable. The activated definition and execution generation could not be verified. Retry after recovery or a confirmed semantic reindex. This row request has not completed.`
   - 未观察到“不再报 hidden”或成功返回；未观察到 `semantic_execution_stale`（被更早的 `field_exposure_unavailable` 拒绝）。
5. **路径 A 结论**：**未通过**。现场 Lucy `0.40.0` 上 `sn` 仍为 `visibility: hidden`，且查询被 `field_exposure_unavailable` 拒绝；受“现场只读、不改配置、不重启”约束，无法在现场完成修复后正控。因此**不满足推进 `REQ-0292` 至 `S5` 的条件**。

## 路径 B：本地隔离 SQL Server 同形链路（主证据）

### B1. 隔离栈与夹具

- 启动命令（临时密钥目录用后删除，环境变量中不含明文凭据入档）：

```bash
docker tag project-lucy:local project-lucy:sqlserver-demo
LUCY_SQLSERVER_DEMO_COMPOSE_PROJECT=lucy-uat-req0292-mssql \
LUCY_SQLSERVER_DEMO_WEBUI_HOST_PORT=55392 \
LUCY_SQLSERVER_DEMO_PROXY_HOST_PORT=57932 \
LUCY_SQLSERVER_DEMO_DB_HOST_PORT=52433 \
LUCY_GIT_SHA=dfc0c8c41559505a5959de71425580fa3f5de9ed LUCY_GIT_DIRTY=1 \
docker compose -f deploy/compose/docker-compose.sqlserver-demo.yml -p lucy-uat-req0292-mssql up -d --wait
```

- `/api/health` 返回 `lucyVersion=0.43.0`、`gitSha=dfc0c8c4…`、`gitDirty=true`、`bundledKtxVersion=0.16.0`；
- **同形夹具**：通过 `sa` 执行 `fixture/02-seed-bidw.sql`，创建数据库 `BIDW` 与表 `dbo.dwd_cost_gpu_server_price_info_dtl`：
  - 列：`dt DATE`、`sever_id NVARCHAR(64)`、`sn NVARCHAR(64)`、`asset_number NVARCHAR(64)`、`purchase_price DECIMAL(12,2)`；主键 `(dt, sever_id)`；
  - 插入 4 行合成数据：3 行 `dt=2026-12-09`（`SN-SYNTH-0001`…`SN-SYNTH-0003`），1 行 `dt=2026-12-08`；
  - 登录 `lucy_ro` 授予 `BIDW` 的 `db_datareader`（仅只读）；
  - 只读账号直查验证：`SELECT dt, sever_id, sn, purchase_price … WHERE dt = '2026-12-09'` 返回 3 行（`GPU-0001`…`GPU-0003`）。
- **Lucy 配置（均经正式 Admin API）**：
  - `POST /api/connections` 创建连接 `id=sql_server`、`driver=sqlserver`、`database=BIDW`、`schemas=["dbo"]`、`readonly=true`、`trustServerCertificate=true`；probe 返回 `status=ok`；
  - `POST /api/connections/sql_server/schema-structure` 生成 Manifest（`tableCount=1`、`columnCount=5`、两段名 `table: dbo.dwd_cost_gpu_server_price_info_dtl`）；
  - `POST /api/catalog/assets/upload` 上传 `semantic-layer/sql_server/_schema/dbo.yaml`（sha256 `bb3a72881d7d0625a526364f29f35058e43267b8f50ff831625b6ad66215471e`）；
  - `PUT /api/connections/sql_server/enabled-tables` → `newEnabledTables=["dbo.dwd_cost_gpu_server_price_info_dtl"]`；
  - 创建角色 `req0292_sqlserver_role`（仅允许 `sql_server / dbo / dwd_cost_gpu_server_price_info_dtl`，工具 `lucy_catalog/lucy_query/lucy_read_source`）、Agent `req0292_sn_agent`，并签发 MCP Token（仅存临时文件，用后删除，不落盘明文）。

### B2. 负控（修复前：overlay 标记 `sn` hidden）

- 在独立 overlay YAML（`/data/lucy/config/semantic-layer/sql_server/dwd_cost_gpu_server_price_info_dtl.yaml`，仓库留档 `fixture/overlay-sn-hidden.yaml`）写入：

```yaml
name: dwd_cost_gpu_server_price_info_dtl
grain:
  - dt
  - sever_id
column_overrides:
  - name: sn
    visibility: hidden
measures:
  - name: row_count
    expr: count(distinct sever_id)
    description: REQ-0292 P0-2 isolated fixture row count
```

- `POST /api/semantic-assets/reindex`（`force:true`）→ HTTP 200，`id=idx_20261221_163217_746_55dbf6e0`，`reindex.ok=true`、`exitCode=0`、`baselineState=ready`、`newGeneration=1`，`sl/sql_server scanned=1 rebuilt=1`；
- `GET /api/admin/semantic-execution/status` → `summary.staleCount=0`、`staleSources=[]`、`degraded=false`；
- 全新 MCP 会话：
  - `lucy_read_source` → `isError=false`，YAML 长度 470，**含 `visibility: hidden`（针对 `sn`）**，`row_count` 度量已装载；
  - `lucy_query`（`dimensions=["dwd_cost_gpu_server_price_info_dtl.sn"]`，`dt='2026-12-09'`，`limit=5`）→ `isError=true`；外层为脱敏通用失败回执（trace `trace_aa7e5576-…` / `trace_bb941b72-…`），容器日志记录 KTX 原始错误：
    ```
    tool=sl_query outcome=error message="Column 'dwd_cost_gpu_server_price_info_dtl.sn' is hidden and cannot be queried"
    ```
  - 未返回 `sn` 数据行，未触发 `semantic_execution_stale`。

### B3. 修复与装载解闸

- 移除 overlay 中 `column_overrides`（`sn` 不再 hidden；留档 `fixture/overlay-sn-public.yaml`）：

```yaml
name: dwd_cost_gpu_server_price_info_dtl
grain:
  - dt
  - sever_id
measures:
  - name: row_count
    expr: count(distinct sever_id)
    description: REQ-0292 P0-2 isolated fixture row count
```

- `POST /api/semantic-assets/reindex`（`force:true`）→ HTTP 200，`id=idx_20261221_163240_146_ab293e6a`，`reindex.ok=true`、`exitCode=0`、`baselineState=ready`、`newGeneration=2`，`sl/sql_server scanned=1 rebuilt=1`；
- `GET /api/admin/semantic-execution/status` → `summary.staleCount=0`、`staleSources=[]`、`degraded=false`；
- **说明**：本次未构造 `readback_mismatch` 故障缝，故未触发 `semantic_execution_stale`，`status` 中的 `reasonCode`/`waitingDigest`/`waitingGeneration`/`digestScope` 字段未在本跑次激活校验；属“否则直接 `reindex` 确认新口径装载完成”分支（门禁字段与 `recover(reverify)` 解闸链路由 [2026-12-20 跑次](../2026-12-20-req0292-cc-uat/report.md) 覆盖）。

### B4. 正控（修复后：全新 MCP 会话）

- `lucy_read_source`（`sql_server / dwd_cost_gpu_server_price_info_dtl`）：
  - HTTP 200，`isError=false`，YAML 长度 447；
  - **无 `visibility: hidden`**（`sn` 可见），`row_count` 度量存在。
- `lucy_query`（`dimensions=[{field:"dwd_cost_gpu_server_price_info_dtl.sn"}]`，`filters=[{field:"dwd_cost_gpu_server_price_info_dtl.dt", op:"eq", value:"2026-12-09"}]`，`limit:5`）：
  - HTTP 200，`isError=false`；`dialect=tsql`；
  - `headers=["sn"]`，`rows=[["SN-SYNTH-0001"],["SN-SYNTH-0002"],["SN-SYNTH-0003"]]`，`totalRows=3`；
  - `rowCap={requestedLimit:5, effectiveLimit:5, returnedRows:3, clamped:false}`；
  - 不再出现 `Column '…sn' is hidden and cannot be queried`，未出现 `semantic_execution_stale`。
- 正控后 `GET /api/admin/semantic-execution/status` 仍为 `staleCount=0`、`staleSources=[]`。

## 结论与边界（如实）

- **路径 B 本地隔离 SQL Server 结果：PASS**，仅证明**产品侧 SQL Server 链路 + overlay 移除 `hidden` + `reindex` 新口径装载 + 纯 MCP `sn` 可查 + 执行门禁保持 `staleCount=0`** 通过。
- **客户现场 `10.69.95.109` 未验收**：路径 A 只读探查显示现场仍为 Lucy `0.40.0`、`sn` 仍 `visibility: hidden` 且查询被 `field_exposure_unavailable` 拦截；**不得将本次本地跑次冒充客户现场 PASS**。
- 因此 `REQ-0292` 维持 **`S4｜v1.0`**，本次跑次标记 `LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`，是否接受本地等效验收并推进 `S5` 留待负责人裁决。

## 清理

- `docker compose -f deploy/compose/docker-compose.sqlserver-demo.yml -p lucy-uat-req0292-mssql down -v`：移除两个容器、Compose 网络与 named volume `lucy-uat-req0292-mssql_lucy-sqlserver-demo-data`；
- `docker rmi project-lucy:sqlserver-demo` 仅 untag 临时别名，保留 `project-lucy:local`；
- 清理临时密钥目录与临时脚本（`/tmp/lucy-req0292-mssql-secrets` 等）；
- 复核：`docker ps -a --filter name=lucy-uat-req0292-mssql` 为空，`docker volume ls` 无残留本跑次卷；现场环境未做任何写入或重启。
