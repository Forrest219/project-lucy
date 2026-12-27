# REQ-0207 直连功能夹具

在独立任务工作树根执行。先将 `LUCY_SQLITE_DEMO_IMAGE` 指向要验证的本地候选镜像，记录候选 Git SHA 和镜像摘要，确认 55207、57207、59207 及项目名 `lucy0207` 未占用。仅使用隔离合成数据。

```sh
node scripts/uat/api-source-mcp/setup.mjs
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml config --quiet
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml up -d --no-build
node scripts/uat/api-source-mcp/control.mjs '{"reset":true}'
node scripts/uat/api-source-mcp/control.mjs
```

- 脚本在本工作树 `inbox/uat-api-source-mcp/` 生成一周有效的测试 CA、临时服务与控制凭据、引导文件及 `contracts/`。同目录重跑复用，避免损坏已有会话。不要提交该目录，不要将凭据输出到跑次。QA 和 Lucy 分处不同 Docker 网络，QA 仅读取脱敏计数、写入合成故障模式。Lucy 与业务服务通过真实 HTTPS 通信。
- 由 Owner 在现有管理端（本机 55207）导入或配置 `contracts/daily_net.json` 对应的手工声明，分别做离线校验、试查、预览、提交及授权。协议端口 57207。按[身份矩阵](../../../docs/qa/uat/suites/api-source-mcp/fixtures.md)分别新建或配置 East、West、Semantic、Dual、Split、Old 和 None。该夹具不会更改 Lucy 授权库。
- `sales_live.daily_net` 用 `from_date`、`to_date`，业务授权域为华东、华西。首问取 2026-12-01 至 03。订单操作 `sales_live.order_state` 用 `order_id`（E01、W01），返回 `order_id` 和 `status`。试查统一使用保留测试域，仅输出隔离样本。日序列分页操作 `sales_live.paged_net` 每页 1 行。容量测量用 `capacity.items`，输出 `seq`、`text`。另有 `load_1` 至 `load_5` 五个独立连接的同名操作。
- `control.mjs` 无参读取总数、试查数、业务请求数、在途、峰值、写入数和最多 512 条无业务值事件。传入 JSON 对象修改模式，未给的字段继承。可用 `{"version":"V2"}` 切换真值。用 `{"fault":"503_once","reset":true}` 在首次请求返回临时失败，`{"fault":"none"}` 解除。完整故障枚举见无参调用的 `faults`。用 `delay_ms`、`page_rows`、`total`、`padding`（解压后额外字节）和 `width`（每页首行文本宽度）控制容量。用 `{"reset":true}` 复原 V1、取消故障并重置计数，先等在途归零。
- 出口按[套件](../../../docs/qa/uat/suites/api-source-mcp/suite.md)逐项留证。夹具启动、组件测试和探测结果均不能代替真实 Agent、纯 MCP、前台浏览器或 MIP 结论。结束时清场并保留命名卷。

```sh
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml down
```
