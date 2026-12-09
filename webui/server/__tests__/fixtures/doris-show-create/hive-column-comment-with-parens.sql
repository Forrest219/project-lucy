CREATE TABLE `dim_parens_comment`(
  `id` bigint COMMENT 'weights (a, b), (c; PARTITIONED BY (fake)',
  `odd``col` string COMMENT 'quote `` inside, comma, (paren)',
  `keep` int)
PARTITIONED BY (
 `dt``x` int)
ROW FORMAT SERDE
  'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe'
STORED AS INPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat'
LOCATION
  'file:/opt/hive/data/warehouse/dim.db/dim_parens_comment'
