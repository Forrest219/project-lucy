# REQ-0237｜Hive 支持形态只读取证

| 项目 | 观察 |
|---|---|
| 运行面 | 2026-12-10，本机 OrbStack Doris 外部 Catalog → Hive HMS，Doris 2.0.14 构建 `eaaf726019` |
| 已核验形态 | `repro_part.detail_dt` 是按 `dt` 分区的普通 Hive 外部 Parquet 表。DDL 的存储格式是 `ParquetHiveSerDe`。目标环境只登记 HMS 外部 Catalog。 |
| 版本绑定探针 | 对同一分区执行只读 `FOR VERSION AS OF` 查询，Doris 返回 5090，明确当前版本仅支持 Iceberg／Hudi 外部表历史查询。 |
| 读批对照 | 同分区能读出两个各 1,000 行的有序批次。最初两次读取因本机 Doris 内存低水位被取消。成功返回的有序批次只证明读取可用，无法证明跨请求视图固定。 |
| 可核验冻结 | 只读检查 `hdfs lsSnapshottableDir` 未列出可快照目录，目标表目录下 `.snapshot` 不存在；现有夹具未提供 Doris 可核验的冻结机制。核验未写入业务表或运行代码。 |
| 判定 | 当前夹具形态不支持取全。委托人确认当前只有普通 Hive 分区表。目标表尚无稳定读视图证据。Iceberg／Hudi 的提示来自引擎回执，未在目标表上验证，暂不列为支持。 |


## OrbStack 现有实例排查

- OrbStack 当前只发现一套 Doris FE／BE（SelectDB Doris 2.0.14）、两套 Hive Metastore（Hive 4.0.0）和一个 HDFS 服务。没有额外的 Doris 版本、Iceberg、Hudi 或 Paimon 服务实例。
- Doris FE 的外部 Catalog 为 `hive`、`hive_jd`、`hive_scale`，类型均为 HMS。逐个枚举可见库和表名，覆盖普通业务夹具和规模夹具；对三个 Catalog 的疑似候选及典型表执行 `SHOW CREATE TABLE`。唯一名字看起来像 Iceberg 的 `app_shape_iceberg_like` 是普通 ORC Hive 测试表。其余抽样表为普通 Parquet，没有快照指向或湖表元数据。
- 唯一 HDFS 服务的 `lsSnapshottableDir` 无条目。两个 HMS 的 `fs.defaultFS` 是 `file:///`，现场源连接的冻结能力仍须独立验证。HDFS 仓库只读查找未发现 `*.metadata.json`、`.hoodie` 或 `snapshot` 条目。
- 结论限于 OrbStack 当时可见的实例、元数据清单与 DDL 抽样。未发现能实际验证稳定读视图的既有 Hive／Doris 来源。

支持形态当前为零。REQ-0237 在取得正向证据前保持 S2，产品开发和取全 UAT 继续受支持形态门槛约束。[支持形态附录](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md#支持形态附录)

委托人裁定继续等待真实来源。下一次支持形态复核以真实普通 Hive 分区和可核验的固定读视图为准。
