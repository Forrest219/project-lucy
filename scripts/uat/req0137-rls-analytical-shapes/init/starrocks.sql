-- REQ-0137 UAT fixtures — StarRocks allin1 3.3.3. UAT-only.
CREATE DATABASE IF NOT EXISTS lucy_uat;
USE lucy_uat;
DROP TABLE IF EXISTS orders;
CREATE TABLE orders (
  id INT NOT NULL,
  region VARCHAR(32) NOT NULL,
  channel VARCHAR(8) NOT NULL,
  status VARCHAR(16) NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  profit DECIMAL(18,2) NOT NULL,
  sales DECIMAL(18,2) NOT NULL,
  uid INT NOT NULL,
  order_id INT NOT NULL,
  order_date DATE NOT NULL,
  margin_secret DECIMAL(18,2) NOT NULL
)
DUPLICATE KEY(id)
DISTRIBUTED BY HASH(id) BUCKETS 1
PROPERTIES ("replication_num" = "1");
INSERT INTO orders VALUES (1, 'East', 'A', 'paid', 100.00, 20.00, 100.00, 1, 9001, '2026-01-05', 12.34),
  (2, 'East', 'B', 'paid', 250.00, 50.00, 250.00, 2, 9002, '2026-02-11', 15.67),
  (3, 'East', 'A', 'refund', 300.00, -10.00, 300.00, 1, 9003, '2026-03-20', 16.78),
  (4, 'Southwest', 'A', 'paid', 400.00, 80.00, 400.00, 3, 9004, '2026-01-15', 20.00),
  (5, 'Southwest', 'B', 'paid', 500.00, 100.00, 500.00, 4, 9005, '2026-02-20', 25.00),
  (6, 'Northeast', 'A', 'refund', 600.00, 10.00, 600.00, 5, 9006, '2026-03-25', 30.00);
DROP TABLE IF EXISTS dim_channel;
CREATE TABLE dim_channel (
  channel VARCHAR(8) NOT NULL,
  channel_name VARCHAR(32) NOT NULL,
  region_scope VARCHAR(32) NOT NULL
)
DUPLICATE KEY(channel)
DISTRIBUTED BY HASH(channel) BUCKETS 1
PROPERTIES ("replication_num" = "1");
INSERT INTO dim_channel VALUES ('A', 'Alpha', 'ALL'), ('B', 'Beta', 'ALL');
DROP TABLE IF EXISTS orders_archive;
CREATE TABLE orders_archive (
  archive_id INT NOT NULL,
  order_id INT NOT NULL,
  region VARCHAR(32) NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  archived_on DATE NOT NULL
)
DUPLICATE KEY(archive_id)
DISTRIBUTED BY HASH(archive_id) BUCKETS 1
PROPERTIES ("replication_num" = "1");
INSERT INTO orders_archive VALUES (1, 9001, 'East', 100.00, '2026-04-01'), (2, 9003, 'East', 300.00, '2026-04-03'), (3, 9004, 'Southwest', 400.00, '2026-04-04');
CREATE USER IF NOT EXISTS 'lucy_ro'@'%' IDENTIFIED BY 'LucyUat!Req0137';
GRANT SELECT ON lucy_uat.* TO 'lucy_ro'@'%';
