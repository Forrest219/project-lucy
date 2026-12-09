CREATE TABLE `iceberg_table`(
  `id` bigint,
  `event_time` timestamp)
PARTITION BY (
  days(`event_time`))
TBLPROPERTIES (
  'format-version'='2')
