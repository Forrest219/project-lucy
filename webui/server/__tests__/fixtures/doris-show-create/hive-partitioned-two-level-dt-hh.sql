CREATE TABLE `detail_dt_hh`(
  `id` bigint,
  `user_id` string)
PARTITIONED BY (
 `dt` string,
 `hh` string)
ROW FORMAT SERDE
  'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe'
WITH SERDEPROPERTIES (
  'serialization.format' = '1')
STORED AS INPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat'
OUTPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat'
LOCATION
  'hdfs://hdfs-lab:8020/warehouse/repro_part.db/detail_dt_hh'
TBLPROPERTIES (
  'EXTERNAL'='TRUE')
