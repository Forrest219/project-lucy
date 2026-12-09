CREATE TABLE `dim_sim_001_stat_i_d`(
  `c000` bigint,
  `c001` string,
  `c002` double)
ROW FORMAT SERDE
  'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe'
WITH SERDEPROPERTIES (
  'serialization.format' = '1')
STORED AS INPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat'
OUTPUTFORMAT
  'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat'
LOCATION
  'file:/opt/hive/data/warehouse/dim.db/dim_sim_001_stat_i_d'
TBLPROPERTIES (
  'external.table.purge'='TRUE',
  'totalSize'='0',
  'numRows'='0',
  'rawDataSize'='0',
  'EXTERNAL'='TRUE',
  'COLUMN_STATS_ACCURATE'='{...}',
  'numFiles'='0',
  'transient_lastDdlTime'='1796785544',
  'TRANSLATED_TO_EXTERNAL'='TRUE',
  'bucketing_version'='2',
  'numFilesErasureCoded'='0')
