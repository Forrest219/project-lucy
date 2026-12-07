#!/bin/sh
# REQ-0115 D5 — ClickHouse 冻结只读样本幂等初始化脚本。
# 数据形状与 Spec D5 / UAT-SUITE-ANALYTICAL-CONNECTORS 冻结真值完全一致：
# - analytics_demo.orders: 6 行非均匀小数总额 600.00（East 3 行 300.00 / West 2 行 200.00 /
#   North 1 行 100.00，含 note NULL 与确定性时间戳 2026-01-01 00:00:00）
# - analytics_demo.people: 3 行（East / West / North）
# - empty_stage: 空库（区分空库与 SCHEMA_NOT_FOUND）
# - views_demo.v_orders: 视图（验证 VIEW 列入清单且默认不自动启用）
# - 只读用户 lucy_ro：仅授 SELECT（readonly = 2 允许 KTX 附带只读查询设置，禁写/禁 DDL）
set -eu

CH_USER="${CLICKHOUSE_USER:-lucy_admin}"
CH_PASS="${CLICKHOUSE_PASSWORD:-}"
RO_PASS="${LUCY_ANALYTICAL_CH_RO_PASSWORD:?LUCY_ANALYTICAL_CH_RO_PASSWORD is required}"

ch_exec() {
  clickhouse-client --host localhost --user "$CH_USER" --password "$CH_PASS" --multiquery -q "$1"
}

RO_PASS_SQL="$(printf '%s' "$RO_PASS" | sed "s/'/''/g")"

ch_exec "
CREATE DATABASE IF NOT EXISTS analytics_demo;
CREATE DATABASE IF NOT EXISTS empty_stage;
CREATE DATABASE IF NOT EXISTS views_demo;

CREATE TABLE IF NOT EXISTS analytics_demo.orders (
    order_id Int64,
    region LowCardinality(String),
    amount Decimal64(2),
    note Nullable(String),
    created_at DateTime
) ENGINE = MergeTree
ORDER BY order_id;

CREATE TABLE IF NOT EXISTS analytics_demo.people (
    person_id Int64,
    region LowCardinality(String),
    owner_name String
) ENGINE = MergeTree
ORDER BY person_id;

CREATE VIEW IF NOT EXISTS views_demo.v_orders AS
SELECT order_id, region, amount
FROM analytics_demo.orders;
"

ORDERS_COUNT="$(clickhouse-client --host localhost --user "$CH_USER" --password "$CH_PASS" -q "SELECT count() FROM analytics_demo.orders")"
if [ "$ORDERS_COUNT" = "0" ]; then
  ch_exec "
  INSERT INTO analytics_demo.orders (order_id, region, amount, note, created_at) VALUES
    (1, 'East',  100.50, 'regular note', '2026-01-01 00:00:00'),
    (2, 'East',  150.25, NULL,           '2026-01-01 00:00:00'),
    (3, 'East',   49.25, 'another note', '2026-01-01 00:00:00'),
    (4, 'West',  120.75, 'west note',    '2026-01-01 00:00:00'),
    (5, 'West',   79.25, NULL,           '2026-01-01 00:00:00'),
    (6, 'North', 100.00, 'north note',   '2026-01-01 00:00:00');
  "
fi

PEOPLE_COUNT="$(clickhouse-client --host localhost --user "$CH_USER" --password "$CH_PASS" -q "SELECT count() FROM analytics_demo.people")"
if [ "$PEOPLE_COUNT" = "0" ]; then
  ch_exec "
  INSERT INTO analytics_demo.people (person_id, region, owner_name) VALUES
    (1, 'East',  'alice'),
    (2, 'West',  'bob'),
    (3, 'North', 'carol');
  "
fi

ch_exec "
CREATE USER IF NOT EXISTS lucy_ro IDENTIFIED WITH plaintext_password BY '${RO_PASS_SQL}';
ALTER USER lucy_ro IDENTIFIED WITH plaintext_password BY '${RO_PASS_SQL}' SETTINGS readonly = 2;
GRANT SELECT ON analytics_demo.* TO lucy_ro;
GRANT SELECT ON empty_stage.* TO lucy_ro;
GRANT SELECT ON views_demo.* TO lucy_ro;
GRANT SELECT ON system.databases TO lucy_ro;
GRANT SELECT ON system.tables TO lucy_ro;
GRANT SELECT ON system.columns TO lucy_ro;
GRANT SELECT ON system.parts TO lucy_ro;
"
