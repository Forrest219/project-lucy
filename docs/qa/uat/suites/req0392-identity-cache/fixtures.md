# REQ-0392 夹具

最低配置 `2C/4Gi`，`lean`。独立 Compose 项目使用 demo 与 customer-stability 配置。仅 T01、T02 放大内存凭据或临时 YAML，不灌大数据卷。每个 Agent 三个凭据。复用同一镜像与夹具结构，独立进程及临时 SQLite 隔离缓存。真实查询使用新建的本地测试凭据，结束删除，Compose down 保留命名卷。
