# HiveServer2 测试夹具

在仓库根目录执行。种数服务退出 0 后，验证脚本经受管 HS2 Worker 读取固定数据，检查聚合结果、数值字符串、分区画像与结果截断。

```sh
docker compose -p lucy-hive-demo -f deploy/compose/docker-compose.hive-demo.yml up -d
test "$(docker wait lucy-hive-demo-hive-init-1)" = 0
webui/node_modules/.bin/tsx examples/hive-demo/verify-fixture.mts
```

默认监听 `127.0.0.1:55197`，可用 `LUCY_HIVE_DEMO_HS2_PORT` 改端口。Lucy 集成验证使用 `--profile lucy`，并将 `LUCY_HIVE_DEMO_SECRET_DIR` 指向含有测试实例引导密钥的目录。Lucy 容器内的 HS2 地址为 `hs2:10000`，数据库为 `lucy_hive_demo`。这组夹具验证记录属于开发预检，正式用例见 [Hive UAT 套件](../../docs/qa/uat/suites/hive-connection-verified-full-loop/suite.md)。

MCP 冒烟使用启用了 `lucy_hive_demo.orders_part` 和 `lucy_hive_demo.people_dim` 的连接。订单源 `lucy_hive_demo_orders_part` 需发布 `row_count = count(order_id)` 和 `total_amount = sum(amount)`。准备三个隔离 Agent，分别拥有全量订单访问、`region = 'East'` 行权限和无订单访问权限。将凭据写入工作区外的私有 JSON 文件，字段为 `full`、`east`、`none`。

```sh
LUCY_HIVE_DEMO_CONNECTION_ID=hive-demo LUCY_HIVE_DEMO_TOKENS_FILE=/path/to/private-tokens.json npm run smoke:p0:hive-demo
```
