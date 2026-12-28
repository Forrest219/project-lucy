# REQ-0338 最小夹具

- 本机 Docker Compose，`deploy/compose/docker-compose.demo.yml`，项目 `lucy-uat-req0338`，Lucy 限制 2C/4Gi。新建隔离 `lean` 具名卷，三轮复用同一卷。本合同只需两个可分别授权的真实来源，不作规模结论。
- 使用 demo MySQL 的 `demo-mysql` 连接与 `dataforai` schema。保留 `demo_agent`，另建 `r338_agent` 仅绑定 `r338_reader`。仅允许 `superstore_orders`，`row_access=all`，工具授权为 `data_catalog_list`、`data_schema_get`、`data_query_run`。`superstore_returns` 仅宽权限对照身份可直接读取。
- 通过隔离栈管理 API 建角色、Agent 并签发短期令牌。使用回环 `/mcp` 的 JSON-RPC `initialize`、`tools/list` 和 `tools/call`。传 `connectionId=demo-mysql` 和用例的 `sourceName`，列目录仅传连接。标准名与兼容名 `lucy_read_source`、`lucy_catalog` 分别验证。
- 以同一候选镜像启栈。对照轮仅把主干 `webui/server/proxy/{mcp-proxy,read-source-resolution}.ts` 只读挂入镜像对应路径并重建 Lucy 服务，再移除挂载重建复验。每轮启动后独立执行 `stability-sentinel --mode=gate`，从容器核验进程连续性，按请求 ID 只读核对 `access_log`。不跨计划重建合算连续性。
