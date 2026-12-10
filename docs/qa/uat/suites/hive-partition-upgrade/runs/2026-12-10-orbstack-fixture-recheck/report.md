# Hive 升级｜2026-12-10 OrbStack 夹具复验

| 项 | 结果 |
|---|---|
| 套件 | `UAT-SUITE-HIVE-PARTITION-UPGRADE` |
| 判定 | **PASS WITH FINDINGS**（REQ-0236 已验收范围的夹具和核心用例复验）；REQ-0237 仍 **BLOCKED** |
| 环境 | OrbStack；Doris FE／BE `2.0.14`；Hive 4.0.0 HMS；HDFS 1 个活跃 DataNode；Lucy 候选 `3445b52b30f276755dd69239c9cc8fb1755a727e`，KTX ready |
| 夹具来源 | 坚果云 `lucy-scale-init/targets/orbstack-doris-hive-partition`；沿用现有 HMS、HDFS 和 Parquet，四分区文件 SHA-256 全部与种子清单一致。 [文件对照](evidence/hdfs-parquet-checksums.json) |
| 环境恢复 | Doris BE 内存不足退出后，停止已结束采样的专用性能参考栈（保留数据卷），恢复原 BE。按 `lucy-scale-init/targets/orbstack-hive` 的 compose 单独补 HiveServer2。HiveServer2 首次在 768 MiB 限额内退出。仅重建该新容器，设 1,280 MiB 限额和 512 MiB JVM 堆。结束时 HMS、HS2、HDFS、Doris 和 Lucy 均在运行。 |
| 夹具验证 | `02-verify.sh` 首轮 H1、H3–H10 共 9 项通过。H2 首轮因 HiveServer2 内存退出未通过，单独用本地 MapReduce 重跑后，Hive 和 Doris 均确认四分区分别为 500／1,000／5,000／20,000 行。H9 首次连接超时，脚本重试通过。 [夹具验证输出](evidence/scale-init-verify.txt) · [H2 复验输出](evidence/hive-h2-local.txt) |
| HDR-01 | 原集成身份的 1／1,000／500 行与 Doris 逐行对账一致。 [字段对照](evidence/hdr01-compare.json) |
| 核心 T1–T10 | 首轮 8/10；T8、T10 的无分区过滤查询触发 Doris 内存低水位。独立复验两项均通过，`warn` 已恢复。T6 全部 5,000 行逐页对账通过。 [首轮和复验](evidence/mcp-regression.json) |
| 普通明细分批复验 | 在现有普通 Hive 夹具上，原集成身份按公开 `batchHint` 以每批 2,500 行调用 `lucy_query`。单分区读 20,000 行（8 个满页＋1 个空页），两分区共读 20,500 行（8 个满页＋1 个 500 行短页）。每页 `id`、`city`、`amount` 与 Doris 直查一致，读前与读后真值摘要一致，两次均无重复。临时令牌已撤销。结果记录的是客户端在当前夹具上的分页行为，REQ-0237 的固定读视图和取全状态机仍待验收。 [逐页对账](evidence/lucy-query-large-partition-paging.json) |
| REQ-0222 FUP PGD-F06 | **FAIL（隐藏分区键臂）**。发布字段裁剪后，合法查询仍返回预期的 1 行。显式使用隐藏分区键过滤被拒绝。三个 `partitionScan` 载体和 `lucy_catalog` 仍返回隐藏键名，未符合 SC-06。字段裁剪已恢复，临时令牌已撤销。 [受控正反例](evidence/pgd-f06-hidden-partition.json) |
| 取全前置 | 普通 Hive 表在当前连接上尝试 `FOR VERSION AS OF` 返回 5090，HDFS 没有可用快照目录。Iceberg 夹具文件仍在 HDFS，当前 Doris 未注册 Iceberg Catalog，沿用已记录的 2.0.14 同形取证。更高 Doris 版本的 Iceberg 不纳入本轮。按委托人裁定继续等待真实来源。 [支持形态复核](../../../../../../reviews/2026-12-10-req0237-hive-support-shape-spike.md) |

原正式候选、恢复和权限用例证据继续引用。此次复验覆盖已交付功能的夹具与核心用例。 [正式跑次](../2026-12-10-formal-hive-upgrade/report.md)

## REQ-0237 后续夹具验证

同日使用 `lucy-scale-init` 补齐 HDFS 快照只读导出。Doris 2.0.14 直接读取 `.snapshot` 外表时扫描零个分片，经专用读身份读取冻结导出时可见四个分区。活动分区由 20,000 增至 20,500 行时，固定分区仍为 20,000 行，两批内容摘要一致。变化对照结束后已恢复活动分区。该结果为连接和夹具取证，Lucy HPT-01–08 仍等待开发授权与实现。 [验证证据](evidence/req0237-fixed-view.json)

HPT-01 的 Doris 真值已预跑。单分区 20,000 行以 20 个满批和一个空批读尽。双分区 20,500 行以 20 个满批和一个 500 行短批读尽。两组数据分别和同一固定视图的 Doris 有序直查逐行一致，且无重复键。本跑次执行 SQL 层取证，HPT-01 的 Lucy 调用与终态验收仍待产品交付。 [HPT-01 真值预跑](evidence/hpt01-oracle-preflight.json)

## REQ-0237 排序键准入复验

隔离探针在普通 Hive 外表上为 `id` 登记了 `NOT NULL DISABLE NOVALIDATE RELY`。Hive Metastore 确认已登记约束，Doris 2.0.14 仍将 `id` 和分区键 `dt` 报为可空。实测四个固定分区内的行数、非空 ID 数和唯一 ID 数逐分区一致，当时的目录非空条件未满足。委托人随后授权在已核验固定视图上按版本全量核对非空和唯一性，正式 Lucy 产品用例仍需运行。 [元数据和数据核验](evidence/req0237-key-eligibility.json)
