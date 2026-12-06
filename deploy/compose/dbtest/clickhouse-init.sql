-- dbtest ClickHouse 冻结样本初始化脚本（仅在 clickhouse-data 卷首次初始化时执行）。
-- 数据形状与 REQ-0115 D5 冻结真值一致：orders 6 行总额 600.00（East 3 行 300.00 /
-- West 2 行 200.00 / North 1 行 100.00，含 note NULL 与冻结时间戳）、people 3 行。
-- 定位：dbtest 测试环境夹具，非 Spec 交付物。

CREATE DATABASE IF NOT EXISTS lucy_test;

CREATE TABLE IF NOT EXISTS lucy_test.orders (
    order_id Int64,
    region LowCardinality(String),
    amount Decimal64(2),
    note Nullable(String),
    created_at DateTime
) ENGINE = MergeTree
ORDER BY order_id;

CREATE TABLE IF NOT EXISTS lucy_test.people (
    person_id Int64,
    region LowCardinality(String),
    owner_name String
) ENGINE = MergeTree
ORDER BY person_id;

INSERT INTO lucy_test.orders (order_id, region, amount, note, created_at) VALUES
    (1, 'East',  100.50, 'regular note', '2026-01-01 00:00:00'),
    (2, 'East',  150.25, NULL,           '2026-01-01 00:00:00'),
    (3, 'East',   49.25, 'another note', '2026-01-01 00:00:00'),
    (4, 'West',  120.75, 'west note',    '2026-01-01 00:00:00'),
    (5, 'West',   79.25, NULL,           '2026-01-01 00:00:00'),
    (6, 'North', 100.00, 'north note',   '2026-01-01 00:00:00');

INSERT INTO lucy_test.people (person_id, region, owner_name) VALUES
    (1, 'East',  'alice'),
    (2, 'West',  'bob'),
    (3, 'North', 'carol');
