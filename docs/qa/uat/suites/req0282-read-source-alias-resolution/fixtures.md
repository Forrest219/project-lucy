# 夹具 — `UAT-SUITE-REQ0282-READ-SOURCE-ALIAS`

| 项 | 值 |
|---|---|
| 档位 | `lean` |
| Compose | `deploy/compose/docker-compose.demo.yml`，项目名 `lucy-uat-req0282` |
| 镜像 | `project-lucy:demo`（`LUCY_GIT_SHA=2062db43408861371c8540ebe603c7d1db15d797`，`LUCY_GIT_DIRTY=0`） |
| WebUI／MCP／MySQL | `http://127.0.0.1:55382`／`http://127.0.0.1:57992/mcp`／`127.0.0.1:53322` |
| 语义目录 | demo 模板 `semantic-layer/dataforai/_schema/superstore.yaml`（`superstore_orders`／`superstore_people`／`superstore_returns`，物理表 `dataforai.*`） |
| 身份 | 临时 owner 管理员 + `demo_agent`（角色 `demo_readonly`，授权三源）签发的 2 小时 MCP token；凭据仅存隔离栈与 `inbox/req0282-uat/`，未入库 |
| 数据卷 | `lucy-uat-req0282_lucy-demo-data`（跑次结束 `docker compose down`，保留 named volume） |

## 未覆盖

- 多连接/多 Schema/overlay-only/组合撞名/KTX/Hive/SQL Server 三段名/`row_access: scoped` 的专属合成夹具：SC-01～SC-05 已由定向单测覆盖；SC-09 联合臂另用合成夹具：KTX 栈 `lucy-uat-req0282-s5`（`project-lucy:demo`，`row_access: scoped`）与 Hive 栈 `lucy-hive-demo-s5`（HS2 4.0.0），见 [sc-09-joint.md](sc-09-joint.md)。
