# 数据、权限与独立真值

采用 [lean](../../scale-baseline.md#0-环境档位选型leanscale)，优先复用内容及绑定均核验一致的专属卷，否则小批量自建。沿用 [H42 环境](../../../../../scripts/uat/hezhou-042/README.md) 的 MySQL 8.4、Doris/Hive 与隔离 Lucy。使用 `docker compose -p <独立项目> -f deploy/compose/<文件>.yml`，一次性任务用 `run --rm`，结束按项目 down 保卷。固定网络、时区、字符集、排序规则与可信 TLS，禁止接客户源。

- F0 冻结 [历史结构](../../../../reviews/evidence/2026-12-12-h42-optimization-round2/physical-manifest-v3.json#L3446-L3505) 与 [合成数据清单](../../../../reviews/evidence/2026-12-12-three-track-environment/synthetic-assets-summary.json#L1043-L1049)。用原资产或 [生成器](../../../../../scripts/uat/hezhou-042/generate-fixtures.py) 核对 INSERT SHA256、物理类型及多重集。tblu.qm_dau_weather_month 五列依次 id、start_time、month、app_name、dau，均可空，无主键。冻结月份 2026-09，12 行，完全相同副本 1。禁止添加唯一键、去重或用近似数据替代。无写入窗口内对账，前后快照摘要不一致即作废。
- F1 独立发布同型扩展表，增加 tenant、seq、secret、精确 DECIMAL(30,8) 与保留字列。按 seq 1–6 构造 A、B、A、A、B、A 六行。1、3 行投影相同但其他字段不同，4 行 NULL，6 行空串。B 两行带不同标记。另设两条完全相同且可空粒度为 NULL 的 A 行。冻结时写入大于安全整数的精确小数、日期、含引号及非 ASCII 字符。另备独立边界表，不改变 F0。A、B 各按对应身份的生效最大值 L 生成至少 L+1 条窄行，带稳定排序列和重复投影，用筛选分别精确命中 L−1、L、L+1。两租户各另备有界长文本，分多行形成 8 MiB−1、恰好 8 MiB、8 MiB+1 的行编码总量，按 Spec 字节算法预检并记录。在隔离数据库用同候选真实驱动读取相同行集，独立验证行字节边界。纯 MCP 保留默认外层限制，包含协议开销后超限须拒绝。任一身份水位不足为 BLOCKED。
- I、J 分别为 interactive、integration 的独立真实身份及会话，F0 均有完整读取权限，允许 100 行。F1 分别限定 tenant=A、B，均隐藏 secret，另备无权身份 N、跨角色分支和越表目标。预先验证权限和发布已激活。每组变更后恢复并重新核对，凭据仅留隔离环境。
- F2 以 [MySQL 5.7、8.0](../../../../../deploy/compose/docker-compose.uat-mysql-matrix.yml) 和 H42 8.4 分别准备显式 MySQL 和仅 driver 配置，各复制 F0 内容。保存原端点清单、授权及前测结果。设正常代理、明确兼容引擎、仅 driver 的伪同协议端点、信号缺失及冲突、错误引擎与端点、非默认库、未启用表，外部 Catalog、原生 Doris、Hive 及现有复杂语义各有合法可观测对照。故障用隔离连接、真实超时、断连及发布切换，仅设置时序停顿，不伪造业务回执。

独立核验者按冻结行域与请求列在同快照执行参数化只读 SELECT，独立写出条件，不复用 Lucy 编译器。按类型和列序对每行无损编码，NULL 独立标记，日期不移日，精确数值不转浮点。无序逐行比较出现次数，有序用确定性排序逐项比较，无序截断检查返回长度及子多重集。分别核验列头、行宽和截断披露，不能只比行数或摘要。
