SELECT 'singleTableAggregate', region, SUM(sales), COUNT(DISTINCT order_id)
FROM superstore_orders WHERE is_deleted = 0 GROUP BY region ORDER BY SUM(sales) DESC;
SELECT 'singleTableDetail', row_id, order_id, customer_name, sales, region, 1 AS _lucy_detail_count
FROM superstore_orders WHERE is_deleted = 0 AND region = 'East' ORDER BY row_id LIMIT 3;
SELECT 'multiTableAggregate', o.region, p.regional_manager, SUM(o.sales), COUNT(DISTINCT o.order_id)
FROM superstore_orders o JOIN superstore_people p ON o.region = p.region
WHERE o.is_deleted = 0 AND p.is_deleted = 0
GROUP BY o.region, p.regional_manager ORDER BY SUM(o.sales) DESC;
SELECT 'multiTableDetail', o.row_id, o.order_id, p.regional_manager, SUM(o.sales)
FROM superstore_orders o JOIN superstore_people p ON o.region = p.region
WHERE o.is_deleted = 0 AND p.is_deleted = 0 AND o.region = 'East'
GROUP BY o.row_id, o.order_id, p.regional_manager ORDER BY o.row_id LIMIT 3;
