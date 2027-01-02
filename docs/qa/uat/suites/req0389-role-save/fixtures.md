# REQ-0389 夹具与环境

| 资源 | 设置 |
|---|---|
| 基线 | [lean](../../scale-baseline.md#new-contracts) 最小专用夹具，Lucy 容器 2C/4Gi，MySQL 8.4 自带 Superstore。复用本次隔离项目具名卷，三种剖面各自独立。 |
| 启停 | 显式项目名 `lucy-req0389-s5-<剖面>-<批次>`，`docker compose -p <项目> -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml` 加测试环境覆盖层。一次性准备使用 `run --rm`，结束 `down` 保留卷。仅回环端口 55389、57389、53389。 |
| 剖面 | legacy 普通。full 和 narrow 开启 LUCY_SPLIT_RUNTIME、LUCY_SPLIT_READONLY_TEST、LUCY_SPLIT_WAL_READONLY_TEST，分别另开 LUCY_SPLIT_WAL_WRITE_TEST 和 LUCY_SPLIT_WAL_ROLE_DESCRIPTION_WRITE_TEST，互斥。两种 WAL 在切换前于本卷完成 Owner 初始化与 Operator 建立。 |
| 身份 | 每个角色一个合成 Agent 和独立随机 Token，首次启动前仅在隔离卷写入摘要。纯 MCP 使用 legacy 工具名称，不携 WebUI Cookie。账号密码与明文 Token 不进入报告。 |

## 数据

主对照使用 v2 显式行范围，排除模型迁移造成的差异。另对普通和全量 WAL 运行 `uat389_migrate`，授权与 `uat389_pub` 相同，旧版未显式声明模型和行范围。按 U-VER-04 必须在预演显示 v2 及 row_access 为 all，提交后除既定迁移和说明之外授权保持不变。

- `uat389_empty` 和 `uat389_pub` 复用 demo_readonly 的具体连接及表选择器，工具依次为 wiki_search、sl_validate，分别为空说明和非空说明。运维授权在同一条 grant 上声明 gov_semantic_publish、semantic 与 publish 及 demo-mysql。
- `uat389_wiki` 仅 wiki_search 与上述 grant。另用 `uat389_revoke` 增加 wiki_read 供显式撤权，再将运维授权改为 demo-mysql 的 lucy_ops_source_import。
- `uat389_old` 复用 demo_readonly 表和连接，含 lucy_query、lucy_read_source、lucy_catalog、wiki_search、unknown_custom_x。查询 superstore_orders.order_count，按 superstore_orders.region 分组。独立计时对照 uat389_clean 仅移除 unknown_custom_x，其余授权保持一致。
- `uat389_policy` 使用 v2 的订单表行级策略，region 等于 East。`uat389_conflict` 在另一请求中修改同一角色，用于旧版本回写对照。
