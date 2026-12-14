# 只读环境前检

2026-12-12，当前 Mac，未启停服务、未写运行配置、未读取或保存凭据内容。用户现有项目保持原状。这里只记录前检事实，不声明题集通过。

- `environment-binding-20261212T012322Z.json`：运行候选完整镜像 ID、`BUILD_REVISION`、公共健康白名单、挂载与网络、四个现有连接、私有配置文件的路径及存在性。镜像 `6e333827…` 实际为 `6bd7d09e…-dirty`，版本 `0.42.0`、KTX `0.16.0`。四个探针均 HTTP 200，KTX ready，执行诊断为 unknown。现有 demo 未导入 hive-1／hive-jd／doris-main。
- `exported-fixture-config-summary.json`：持久客户组合导出配置的13连接白名单、原题目标10个结构项及文件 SHA256。它是离线导出/manifest 证据，不是运行配置或物理存在性证明。主测表8个普通列＋分区列 dt＝9列；其他 Hive 表亦按普通列和分区列的并集计总列数。
- `bounded-target-db-probe.json`：本机 `127.0.0.1:19130` 的一次只读连接尝试返回 ECONNREFUSED，未发送 COUNT 或其他 SQL。最初 Docker 盘点曾观察客户组合8服务运行；01:23Z 正式快照时这些服务已不在，原因未由本代理确认。不能把早先运行状态当成当前就绪。

当前维护源为 `WIP@坚果云/lucy-uat-mj/20-datasets/`，数据网络 `doris-hive-mysql-lab`。新卷 `lucy-data`、`lucy-config-export` 与旧命名卷同时存在。导出服务将 `lucy-config-export` 挂在 `/export`；候选可只读挂为 `/fixture-runtime`。`site-ktx.container.yaml`、`site-semantic-layer/`、合成 SQLite 和只读实验账号文件属于成套资产，不能只替换 ktx.yaml。

这两个 Lucy 相关卷当前没有可供只读 exec 的现有挂载容器，未为此新建检查容器。`lucy-data` 内 `/data/lucy/.ktx-ui/orc-uat-credentials.json`、`orc-frozen-config.json` 的存在性待主代理在已授权隔离 clone 中核实；此处只列预期路径。宿主实验只读凭据文件 `~/Library/Application Support/lucy-scale-init/private/customer-combination-v1/doris-reader` 和 `mysql-reader` 已通过文件元数据确认存在且为0600，未打印内容。

尚不能证明产品主路径可用：现有 demo 与客户数据网络未相连、没有目标连接；客户组合数据端口在正式前检时拒绝连接；导出配置尚未应用，原身份/授权/发布代亦未绑定。后续隔离候选应补运行状态、原请求、独立数据真值及配置摘要，保留本次首次前检记录。
