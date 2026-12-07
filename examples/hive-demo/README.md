# HiveServer2 测试夹具

在仓库根目录执行。种数服务退出 0 后，验证脚本经受管 HS2 Worker 读取固定数据，检查聚合结果、数值字符串、分区画像与结果截断。

```sh
docker compose -p lucy-hive-demo -f deploy/compose/docker-compose.hive-demo.yml up -d
test "$(docker wait lucy-hive-demo-hive-init-1)" = 0
webui/node_modules/.bin/tsx examples/hive-demo/verify-fixture.mts
```

默认监听 `127.0.0.1:55197`，可用 `LUCY_HIVE_DEMO_HS2_PORT` 改端口。Lucy 集成验证使用 `--profile lucy`，并将 `LUCY_HIVE_DEMO_SECRET_DIR` 指向含有测试实例引导密钥的目录。Lucy 容器内的 HS2 地址为 `hs2:10000`，数据库为 `lucy_hive_demo`。这组夹具验证记录属于开发预检，正式用例见 [Hive UAT 套件](../../docs/qa/uat/suites/hive-connection-verified-full-loop/suite.md)。

`npm run smoke:p0:hive-demo` 是自包含的：生成私有目录（默认 `inbox/hive-demo-secrets/`，0700；`LUCY_HIVE_DEMO_SECRET_DIR` 可改）里的引导密钥，起 compose 的 `lucy` profile 并等 Lucy 容器 healthy，核对原始 HS2 夹具，再经管理 API 完成 `provision.mjs` 的全部配置，最后用 3 个 Agent 跑 MCP 断言。Lucy 镜像由仓库 `Dockerfile` 构建；冷构建与镜像站故障按「本机 demo 重建」runbook 先做 builder 预检。

```sh
npm run smoke:p0:hive-demo
```

`provision.mjs` 的步骤：首个 owner 引导（重跑时用私有目录里的 `owner-password` 登录）→ 新建 Hive 连接 → 同步分区画像 → 启用 `orders_part`、`people_dim`、`flip_probe` → 导入 `orders_part`／`flip_probe` 的度量 overlay（`row_count`、`total_amount`）→ 建 `hive_east`（`region = 'East'` 行策略）与 `hive_none` 角色、三个 Agent 与各自 4 小时令牌，令牌写入私有目录的 `mcp-tokens.json`（0600）。可单独运行：`LUCY_HIVE_DEMO_SECRET_DIR=… node examples/hive-demo/provision.mjs`。

可用环境变量：`LUCY_HIVE_DEMO_SKIP_COMPOSE=1`（复用已起的栈）、`LUCY_HIVE_DEMO_SKIP_BUILD=1`（不重建镜像）、`LUCY_HIVE_DEMO_UP_TIMEOUT_S`（等待 healthy，默认 1500 秒）、`LUCY_HIVE_DEMO_COMPOSE_PROJECT`、`LUCY_HIVE_DEMO_WEBUI_PORT`、`LUCY_HIVE_DEMO_MCP_PORT`。冒烟结束时栈保持运行，不删卷。默认脚本只启用 `lucy` profile。真实认证排练另启 `auth` profile 并运行 `examples/hive-demo/verify-auth.mts`。

`flip_probe` 是「启用后降级」夹具：冒烟把它删表重建成不可判定分区键（`` `#shard` ``）并再次同步，断言仍在启用范围内的它被分区门禁以 `hive_partition_status_unknown` 拒绝；结束时恢复。`fault_profile` 从未启用，直接查询预期由 ACL 以 `table_forbidden:lucy_hive_demo.fault_profile` 拒绝。冒烟按本轮请求 ID 核对拒绝原因、Agent 和未执行状态。

配置脚本按 Manifest 源名导入 overlay，启用表 API 使用物理表名 `database.table`。owner、LDAP 密码和 MCP 令牌文件使用 `0600`。Compose 中的引导密钥需由容器非 root 进程读取，文件使用 `0644`，由外层 `0700` 目录隔离。
