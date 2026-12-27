# REQ-0174 · 同一业务身份离线恢复工程验证

2026-12-27（上海时间） · [候选与主审裁决](../../../../../reviews/2026-12-27-ops-s5-integration.md) · [套件](../../suite.md)

[同凭据前后对照](continuity.json) · [冻结、重签、失效与工程故障历史](../20261227-recovery-engineering/README.md) · [隔离编排](../../../../../../deploy/compose/docker-compose.req0174-integrated.yml)

源为本次专属 SQLite 项目。先用业务身份 demo_agent 冻结 6 笔、600 元、3 名经理的原题答案，停源保卷。目标、检查点、归档各用独立私有卷，目标与源运行路径同为 /data/lucy。首次只读导出因停机后 SQLite 缺少必要临时文件而失败（SQLITE_CANTOPEN）。在离线源上增加只执行查询的 authority-reader，保持 WAL 侧文件可用。检查点及恢复进程只读挂载源，目标不开放端口，未覆盖镜像内程序。配置备份不含业务数据，目标单独只读接入仓库合成夹具。

最终镜像同一临时凭据贯穿原卷、目标及重启。捕获 170 ms，安装 100 ms。两次待执行复核时 Public MCP 均为 503。每次从目标调用 verify，通过 KTX 重载与执行代核对后，使用同一凭据初始化、发现目录并查询 orders 与 people。分别用时 2759 ms、1070 ms，均核对东区三笔、西区两笔、北区一笔、每笔 100 元、三名经理。源端临时凭据吊销返回 200。业务结果与 CLI 仅承诺执行代的 pending 字段分别记录。单步时间不代表 RTO 或 RPO。

复现时绑定专属测试镜像与已停源卷，给 Compose 指定新项目名。依次 run --rm prepare、capture（--offline），启动 authority-reader，再 run --rm checkpoint、restore（--current /current）。启动 runtime，在容器内以 /app/webui 为工作目录执行 node --import tsx server/recovery/cli.ts verify --target /data/lucy --current /current。重启必须重新核验。完成后同项目 down 保留卷。

正式套件未执行。场景使用旧式权限存储和停机捕获。尚缺全拓扑在线冻结、WAL 重签、IR 专用退款口径、局部准入、恢复时限与正式 MIP。此轮未切换任何实际实例。
