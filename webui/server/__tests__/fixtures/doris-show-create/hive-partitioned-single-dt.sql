CREATE TABLE `detail_dt`(
  `id` bigint,
  `user_id` string,
  `city` string,
  `status` string,
  `channel` string,
  `device` string,
  `int_qty` int,
  `big_seq` bigint,
  `amount` decimal(18,2),
  `discount` decimal(18,2),
  `score` double,
  `rate` double,
  `biz_date` date,
  `created_at` timestamp,
  `updated_at` timestamp,
  `chinese_name` string,
  `chinese_addr` string,
  `long_text` string,
  `flag` int,
  `remark` string)
PARTITIONED BY (
 `dt` string)
ROW FORMAT SERDE
  'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe'
WITH SERDEPROPERTIES (
  'serialization.format' = '1')
STORED AS INPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat'
OUTPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat'
LOCATION
  'hdfs://hdfs-lab:8020/warehouse/repro_part.db/detail_dt'
TBLPROPERTIES (
  'transient_lastDdlTime'='1796805311',
  'bucketing_version'='2',
  'EXTERNAL'='TRUE')
