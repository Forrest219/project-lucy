CREATE DATABASE IF NOT EXISTS lucy_hive_demo;
USE lucy_hive_demo;

CREATE TABLE IF NOT EXISTS orders_part (
  order_id BIGINT,
  amount DECIMAL(18,2),
  customer_id STRING
)
PARTITIONED BY (dt STRING, region STRING)
STORED AS ORC
TBLPROPERTIES ('transactional'='false');

INSERT OVERWRITE TABLE orders_part PARTITION (dt='2026-12-01', region='East')
VALUES (9007199254740993, 100.50, 'east-1'), (2, 200.25, 'east-2');
INSERT OVERWRITE TABLE orders_part PARTITION (dt='2026-12-01', region='West')
VALUES (3, 100.00, 'west-1'), (4, 100.00, 'west-2');
INSERT OVERWRITE TABLE orders_part PARTITION (dt='2026-12-02', region='East')
VALUES (5, 150.00, 'east-1');
INSERT OVERWRITE TABLE orders_part PARTITION (dt='2026-12-02', region='North')
VALUES (6, 50.00, 'north-1');

CREATE TABLE IF NOT EXISTS people_dim (customer_id STRING, region STRING)
STORED AS ORC
TBLPROPERTIES ('transactional'='false');
INSERT OVERWRITE TABLE people_dim VALUES ('east-1', 'East'), ('west-1', 'West'), ('north-1', 'North');

-- DESCRIBE FORMATTED prints this partition key like a section header, so its profile is undecidable.
CREATE TABLE IF NOT EXISTS fault_profile (event_id BIGINT, amount DECIMAL(18,2))
PARTITIONED BY (`#shard` STRING)
STORED AS ORC
TBLPROPERTIES ('transactional'='false');

-- Starts decidable so it can be enabled. The smoke later drops and recreates it with an undecidable
-- partition key to prove an enabled table that degrades to `unknown` is refused by the gate.
CREATE TABLE IF NOT EXISTS flip_probe (event_id BIGINT, amount DECIMAL(18,2))
PARTITIONED BY (dt STRING)
STORED AS ORC
TBLPROPERTIES ('transactional'='false');
INSERT OVERWRITE TABLE flip_probe PARTITION (dt='2026-12-01') VALUES (1, 10.00);
