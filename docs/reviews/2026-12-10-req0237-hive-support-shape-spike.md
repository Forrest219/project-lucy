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

## Iceberg 夹具取证（2026-12-10 Run 1，零支持结论）

- 委托人随后裁定版本边界锁定 Doris 2.0.14：超过该版本（如 2.1+）的修复与增强暂不支持，不作为取证出路。
- 为排除「仅因缺 Iceberg 形态导致零支持」的质疑，用一次性 Spark 3.5.7（Iceberg 1.6.1 runtime）在 HMS 建 `iceberg_detail.detail_dt`（Iceberg v2、`dt` 分区、3 分区共 30,000 行），生成 3 个真实快照，HMS `metadata_location`／`current-snapshot-id=247004330066686340` 核验通过。夹具与脚本落在 `lucy-scale-init/targets/orbstack-doris-iceberg-version/`（坚果云同步区，不入仓库）。
- Doris 2.0.14 `iceberg+hms` catalog：`SHOW DATABASES` 返回 `RuntimeMetaException: NucleusUserException ... Could not find API definition for name "JDO"`，内嵌客户端连不上 Hive 4.0.0 HMS；Run 20–27 反复复现。
- Doris 2.0.14 `iceberg+hadoop` 回退 catalog：`SHOW DATABASES`／`SHOW TABLES` 可列出库表，但 `SELECT COUNT(*)` 报 `UnknownConfigurationException: Hive options key provided but did not find Hive Metastore class in the classpath`，FE 日志出现 `Failed to connect to Hive Metastore`——2.0.14 的 hadoop 型实现仍初始化 HMS 客户端，回退无效。
- 结论：在锁定版本边界内，Iceberg v2 形态的「连接可绑定版本」取证手段不可用，加上既有普通 Parquet 无冻结机制，**支持形态为零**。SPEC 支持形态附录按零支持回填；夹具保留在 HDFS/HMS 供后续版本边界变化时复测。

截至 Run 1，已验证的支持形态为零。REQ-0237 当时保持 S2，产品开发和取全 UAT 继续受支持形态门槛约束。[支持形态附录](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md#支持形态附录)

委托人裁定继续等待真实来源。下一次支持形态复核以真实普通 Hive 分区和可核验的固定读视图为准。

2026-12-10 OrbStack 复验已恢复 Doris 并补齐 HiveServer2。普通 Hive 四分区在 Hive 与 Doris 的行数一致，目标表的历史版本查询仍返回 5090，HDFS 未发现可快照目录。该复验继续等待真实固定读视图来源。 [OrbStack 夹具复验](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-orbstack-fixture-recheck/report.md)

## OrbStack 固定读视图夹具

委托人授权通过 `lucy-scale-init` 更新本机 OrbStack。Doris 保持 2.0.14，复用 Hive Metastore 和普通 Parquet 种子。HDFS 恢复到宿主持久目录，本次仅初始化普通 Hive 所需数据。

- **直接快照路径**。Hive Metastore 记录的 `.snapshot/req0237_v1` 可通过 HDFS 读取。Doris 查询返回零行，执行计划显示零个扫描分片。
- **快照只读导出**。专用 Catalog `hive_req0237` 以 `req0237_reader` 读取快照导出。NameNode 审计确认 Doris BE 以该身份打开了四个导出文件。HDFS 拒绝该身份对导出文件与各级目录的写权限。核对了 12 个 HMS 分区位置和导出的文件清单，四个文件的 SHA-256 均与命名快照对应文件一致。
- **活动数据变化**。活动分区 `2026-12-09` 由 20,000 增至 20,500 行。固定导出仍有 20,000 行，前两批各 1,000 行的顺序、边界与内容摘要相同。活动分区已恢复为 20,000 行。 [取证 JSON](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-orbstack-fixture-recheck/evidence/req0237-fixed-view.json)

该取证覆盖本机夹具。现场普通 Hive 来源、Lucy 读视图绑定、续取合同和 HPT-01–08 仍需各自验证。开发授权与列车归属见 [REQ-0237 Spec](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md)。
