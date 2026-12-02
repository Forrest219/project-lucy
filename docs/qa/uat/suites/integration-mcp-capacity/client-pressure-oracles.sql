SELECT 'single', row_id, order_id, sales, 1 AS _lucy_detail_count
FROM superstore_orders
WHERE is_deleted = 0 AND row_id >= 10001 AND row_id < 20501
ORDER BY row_id;
SELECT 'joined', o.row_id, o.order_id, p.regional_manager, SUM(o.sales) AS total_sales
FROM superstore_orders o JOIN superstore_people p ON o.region = p.region
WHERE o.is_deleted = 0 AND p.is_deleted = 0 AND o.row_id >= 10001 AND o.row_id < 20501
GROUP BY o.row_id, o.order_id, p.regional_manager
ORDER BY o.row_id;
