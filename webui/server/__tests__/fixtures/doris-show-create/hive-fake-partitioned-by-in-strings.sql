CREATE TABLE `dim_fake_partition_text`(
  `id` bigint,
  `note` string COMMENT 'usage: PARTITIONED BY (fake, cols) here')
PARTITIONED BY (
 `dt` string)
ROW FORMAT SERDE
  'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe'
WITH SERDEPROPERTIES (
  'serialization.format' = '1',
  'hint' = 'PARTITIONED BY (not_a_key)')
STORED AS INPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat'
OUTPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat'
LOCATION
  'hdfs://hdfs-lab:8020/warehouse/repro_part.db/dim_fake_partition_text'
TBLPROPERTIES (
  'comment'='real table; PARTITIONED BY (fake_key string)',
  'EXTERNAL'='TRUE')
