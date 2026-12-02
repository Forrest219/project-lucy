-- Run once in an isolated Docker demo seeded with the 1,000 standard orders.
INSERT INTO superstore_orders (
  row_id, order_id, order_date, ship_date, customer_name, region, sales,
  source_system, source_file, source_sheet, source_row_number, batch_id, row_hash
)
WITH RECURSIVE shards (shard_id) AS (
  SELECT 0 UNION ALL SELECT shard_id + 1 FROM shards WHERE shard_id < 10
),
expanded AS (
  SELECT 10000 + shard_id * 1000 + original.row_id AS id,
         original.order_date, original.ship_date, original.customer_name, original.region
  FROM shards CROSS JOIN superstore_orders original
  WHERE original.row_id BETWEEN 1 AND 1000
    AND (shard_id < 10 OR original.row_id <= 500)
)
SELECT id, CONCAT('IMC-UAT-', id), order_date, ship_date, customer_name, region,
       CAST((id * 13849 MOD 75000000) * 0.0001 AS DECIMAL(12, 4)),
       'lucy-uat', 'imc-client-pressure', 'orders', id, 'imc-client-pressure', CONCAT('uat-', id)
FROM expanded;
