# 2026-12-03 REQ-0173 Docker Day-0

**RWD-D0 FAIL。** 具备写入能力的 WAL 候选在正式规模环境启动并完成合法纯 MCP。前台宽 Role 保存的预览阶段复现控制面 RSS 替换。保留此轮失败作为候选诊断。 [同候选 Day-0 及实际进程证据](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-day0.md)

RWD-R0 核验了 `target-3m` 数据水位与候选摘要。仍缺固定同一 171／172 形态的改前镜像，正式增量配对待执行。

RWD-05 的健康源做了独立取证。兼容载体复用本轮应用镜像，连接 StarRocks `3.5.21` 上的真实 MySQL JDBC 外部目录。独立只读身份的源端 SQL 与前台刷新逐 Schema 对照一致，合计 200 个 Schema、398 张表，包含空 Schema `rwd0173_s001`。Chrome 1920×1080 前台 2,054 ms，API 1,984 ms，服务端排队 1,221 ms。手动刷新请求含 `refresh=1&purpose=manual`。本轮未覆盖独立改前、接近 60 秒排队及慢源／超时／配置漂移负控，未判 RWD-05 完整通过。 [StarRocks JDBC 目录](https://docs.starrocks.io/docs/data_source/catalog/jdbc_catalog/)

Doris `4.1.3` 使用同源 MySQL、相同目录数据与只读授权。逐 Schema 数量等同独立实测，包含同一空 Schema。前台 259 ms，API 208 ms，排队 104 ms。首启 BE 在 Docker VM 低内存时退出，停止已结束跑次的专用测试容器后从同一 Doris 镜像启动成功。两源先后运行，耗时仅用于核对各自通路。 [Doris JDBC 目录](https://doris.apache.org/docs/4.x/lakehouse/catalogs/jdbc-catalog-overview/)
