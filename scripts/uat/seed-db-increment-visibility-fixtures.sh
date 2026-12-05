#!/usr/bin/env bash
# Seed self-owned fixtures for "DB got November rows, Lucy still cannot query them".
# Idempotent phases. Stock macOS bash 3.2. Throwaway lab only — never customer tables.
#
#   bash scripts/uat/seed-db-increment-visibility-fixtures.sh bootstrap [mysql|doris|hive|all]
#   bash scripts/uat/seed-db-increment-visibility-fixtures.sh inject-nov [mysql|doris|hive|all]
#   bash scripts/uat/seed-db-increment-visibility-fixtures.sh status    [mysql|doris|hive|all]
#   bash scripts/uat/seed-db-increment-visibility-fixtures.sh reset     [mysql|doris|hive|all]
#
# Objects (same names on every engine):
#   uat_fresh_sales          — live fact; inject-nov writes here
#   uat_fresh_sales_snapshot — stale mirror; inject-nov deliberately does NOT update
#   uat_fresh_sales_cutoff   — view/filter copy with biz_date < 2025-11-01 (MySQL/Doris view; Hive table copy)
#
# Docs: docs/qa/uat/suites/db-increment-visibility/
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PHASE="${1:-}"
ENGINE="${2:-all}"

DEMO_COMPOSE="${COMPOSE_FILE:-$ROOT/deploy/compose/docker-compose.demo.yml}"
DB_SERVICE="${UAT_DEMO_DB_SERVICE:-demo-db}"
DB_USER="${UAT_DEMO_DB_USER:-root}"
DB_PASSWORD="${UAT_DEMO_DB_PASSWORD:-lucy_demo_root}"
APP_DB_USER="${UAT_FRESH_MYSQL_APP_USER:-lucy}"
MYSQL_SCHEMA="${UAT_FRESH_MYSQL_SCHEMA:-dataforai}"

DORIS_COMPOSE="$ROOT/deploy/compose/docker-compose.doris-hive-uat.yml"
DORIS_FE="${UAT_DORIS_FE_CONTAINER:-lucy-uat-doris-fe}"
DORIS_HOST="${DORIS_MYSQL_HOST:-127.0.0.1}"
DORIS_PORT="${DORIS_MYSQL_PORT:-19030}"
DORIS_DB="${UAT_FRESH_DORIS_DB:-uat_freshness}"

HIVE_COMPOSE="$ROOT/deploy/compose/docker-compose.uat-hive-local.yml"
HS2_CONTAINER="${UAT_SCALE_HS2_CONTAINER:-lucy-uat-hive-hs2}"
HIVE_DB="${UAT_FRESH_HIVE_DB:-uat_freshness}"

LIVE_TABLE="uat_fresh_sales"
SNAP_TABLE="uat_fresh_sales_snapshot"
CUTOFF_TABLE="uat_fresh_sales_cutoff"
CUTOFF_DATE="2025-11-01"

usage() {
  echo "usage: $0 {bootstrap|inject-nov|status|reset} [mysql|doris|hive|all]" >&2
  exit 2
}

[ -n "$PHASE" ] || usage

compose_args() {
  local rest="$DEMO_COMPOSE" one
  while [ -n "$rest" ]; do
    one="${rest%%:*}"
    if [ "$one" = "$rest" ]; then rest=""; else rest="${rest#*:}"; fi
    printf -- '-f\n%s\n' "$one"
  done
}

mysql_ensure_up() {
  local args=()
  while IFS= read -r line; do args+=("$line"); done < <(compose_args)
  if ! docker compose "${args[@]}" ps --status running -q "$DB_SERVICE" >/dev/null 2>&1; then
    echo "==> starting $DB_SERVICE"
    docker compose "${args[@]}" up -d "$DB_SERVICE"
  fi
  local i
  for i in $(seq 1 60); do
    if docker compose "${args[@]}" exec -T "$DB_SERVICE" \
      mysqladmin ping -h 127.0.0.1 -u"$DB_USER" -p"$DB_PASSWORD" --silent >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "BLOCKED: demo-db not healthy" >&2
  exit 2
}

mysql_exec() {
  local args=()
  while IFS= read -r line; do args+=("$line"); done < <(compose_args)
  docker compose "${args[@]}" exec -T "$DB_SERVICE" \
    mysql -u"$DB_USER" -p"$DB_PASSWORD" -N -e "$1" 2>/dev/null
}

mysql_sql() {
  local args=()
  while IFS= read -r line; do args+=("$line"); done < <(compose_args)
  docker compose "${args[@]}" exec -T "$DB_SERVICE" \
    mysql -u"$DB_USER" -p"$DB_PASSWORD" -e "$1" 2>&1 | grep -v "Using a password" || true
}

t0_rows_sql_values() {
  # Oct + Sep baseline shared by engines that accept MySQL-like VALUES.
  cat <<'SQL'
('2025-09-15','EAST',100.00,'posted'),
('2025-09-20','WEST',150.00,'posted'),
('2025-10-05','EAST',200.00,'posted'),
('2025-10-18','WEST',250.00,'posted'),
('2025-10-28','NORTH',300.00,'posted')
SQL
}

nov_rows_sql_values() {
  cat <<'SQL'
('2025-11-03','EAST',400.00,'posted'),
('2025-11-12','WEST',450.00,'draft'),
('2025-11-25','NORTH',500.00,'posted')
SQL
}

# ---- MySQL -----------------------------------------------------------------
mysql_bootstrap() {
  mysql_ensure_up
  echo "==> MySQL bootstrap schema=$MYSQL_SCHEMA"
  mysql_sql "
CREATE DATABASE IF NOT EXISTS \`$MYSQL_SCHEMA\`;
USE \`$MYSQL_SCHEMA\`;
DROP VIEW IF EXISTS \`$CUTOFF_TABLE\`;
DROP TABLE IF EXISTS \`$LIVE_TABLE\`;
DROP TABLE IF EXISTS \`$SNAP_TABLE\`;
CREATE TABLE \`$LIVE_TABLE\` (
  biz_date DATE NOT NULL,
  region VARCHAR(32) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (biz_date, region)
);
CREATE TABLE \`$SNAP_TABLE\` LIKE \`$LIVE_TABLE\`;
INSERT INTO \`$LIVE_TABLE\` (biz_date, region, amount, status) VALUES
$(t0_rows_sql_values);
INSERT INTO \`$SNAP_TABLE\` SELECT * FROM \`$LIVE_TABLE\`;
CREATE OR REPLACE VIEW \`$CUTOFF_TABLE\` AS
  SELECT * FROM \`$LIVE_TABLE\` WHERE biz_date < '$CUTOFF_DATE';
GRANT SELECT ON \`$MYSQL_SCHEMA\`.\`$LIVE_TABLE\` TO '$APP_DB_USER'@'%';
GRANT SELECT ON \`$MYSQL_SCHEMA\`.\`$SNAP_TABLE\` TO '$APP_DB_USER'@'%';
GRANT SELECT ON \`$MYSQL_SCHEMA\`.\`$CUTOFF_TABLE\` TO '$APP_DB_USER'@'%';
FLUSH PRIVILEGES;
"
  mysql_status
}

mysql_inject_nov() {
  mysql_ensure_up
  echo "==> MySQL inject-nov (live only; snapshot untouched)"
  mysql_sql "
USE \`$MYSQL_SCHEMA\`;
INSERT INTO \`$LIVE_TABLE\` (biz_date, region, amount, status) VALUES
$(nov_rows_sql_values)
ON DUPLICATE KEY UPDATE amount=VALUES(amount), status=VALUES(status);
"
  mysql_status
}

mysql_status() {
  mysql_ensure_up
  echo "-- MySQL $MYSQL_SCHEMA --"
  mysql_exec "
SELECT 'live' AS obj, DATE_FORMAT(MAX(biz_date),'%Y-%m-%d'), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$MYSQL_SCHEMA\`.\`$LIVE_TABLE\`
UNION ALL
SELECT 'snapshot', DATE_FORMAT(MAX(biz_date),'%Y-%m-%d'), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$MYSQL_SCHEMA\`.\`$SNAP_TABLE\`
UNION ALL
SELECT 'cutoff_view', DATE_FORMAT(MAX(biz_date),'%Y-%m-%d'), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$MYSQL_SCHEMA\`.\`$CUTOFF_TABLE\`;
" | awk -F'\t' 'BEGIN{printf "%-12s %12s %8s %10s\n","object","max_biz_date","rows","nov_rows"} {printf "%-12s %12s %8s %10s\n",$1,$2,$3,$4}'
}

mysql_reset() { mysql_bootstrap; }

# ---- Doris / SelectDB ------------------------------------------------------
doris_run_sql() {
  local sql="$1"
  if command -v mysql >/dev/null 2>&1 \
    && mysql -h "$DORIS_HOST" -P "$DORIS_PORT" -uroot --protocol=TCP --connect-timeout=5 -e "SELECT 1" >/dev/null 2>&1; then
    mysql -h "$DORIS_HOST" -P "$DORIS_PORT" -uroot --protocol=TCP -e "$sql"
  else
    docker exec -i "$DORIS_FE" mysql -h 127.0.0.1 -P 9030 -uroot -e "$sql"
  fi
}

doris_ensure_up() {
  if ! docker ps --format '{{.Names}}' | grep -qx "$DORIS_FE"; then
    echo "==> starting Doris FE/BE (SelectDB image; first boot can take several minutes)"
    docker compose -f "$DORIS_COMPOSE" up -d
  fi
  local i
  for i in $(seq 1 90); do
    if doris_run_sql "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 5
  done
  echo "BLOCKED: Doris FE MySQL $DORIS_HOST:$DORIS_PORT not ready" >&2
  exit 2
}

doris_bootstrap() {
  doris_ensure_up
  echo "==> Doris bootstrap db=$DORIS_DB"
  doris_run_sql "CREATE DATABASE IF NOT EXISTS \`$DORIS_DB\`;"
  doris_run_sql "DROP VIEW IF EXISTS \`$DORIS_DB\`.\`$CUTOFF_TABLE\`;" || true
  doris_run_sql "DROP TABLE IF EXISTS \`$DORIS_DB\`.\`$LIVE_TABLE\`;"
  doris_run_sql "DROP TABLE IF EXISTS \`$DORIS_DB\`.\`$SNAP_TABLE\`;"
  doris_run_sql "
CREATE TABLE \`$DORIS_DB\`.\`$LIVE_TABLE\` (
  biz_date DATE NOT NULL,
  region VARCHAR(32) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL
) DUPLICATE KEY(biz_date, region)
DISTRIBUTED BY HASH(region) BUCKETS 1
PROPERTIES (\"replication_num\"=\"1\");
"
  doris_run_sql "
CREATE TABLE \`$DORIS_DB\`.\`$SNAP_TABLE\` (
  biz_date DATE NOT NULL,
  region VARCHAR(32) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL
) DUPLICATE KEY(biz_date, region)
DISTRIBUTED BY HASH(region) BUCKETS 1
PROPERTIES (\"replication_num\"=\"1\");
"
  doris_run_sql "
INSERT INTO \`$DORIS_DB\`.\`$LIVE_TABLE\` VALUES
$(t0_rows_sql_values);
"
  doris_run_sql "
INSERT INTO \`$DORIS_DB\`.\`$SNAP_TABLE\`
SELECT * FROM \`$DORIS_DB\`.\`$LIVE_TABLE\`;
"
  doris_run_sql "
CREATE VIEW \`$DORIS_DB\`.\`$CUTOFF_TABLE\` AS
SELECT * FROM \`$DORIS_DB\`.\`$LIVE_TABLE\` WHERE biz_date < '$CUTOFF_DATE';
"
  doris_status
}

doris_inject_nov() {
  doris_ensure_up
  echo "==> Doris inject-nov (live only; snapshot untouched)"
  doris_run_sql "
INSERT INTO \`$DORIS_DB\`.\`$LIVE_TABLE\` VALUES
$(nov_rows_sql_values);
"
  doris_status
}

doris_status() {
  doris_ensure_up
  echo "-- Doris $DORIS_DB --"
  doris_run_sql "
SELECT 'live' AS obj, CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$DORIS_DB\`.\`$LIVE_TABLE\`
UNION ALL
SELECT 'snapshot', CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$DORIS_DB\`.\`$SNAP_TABLE\`
UNION ALL
SELECT 'cutoff_view', CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= '$CUTOFF_DATE' THEN 1 ELSE 0 END)
FROM \`$DORIS_DB\`.\`$CUTOFF_TABLE\`;
"
}

doris_reset() { doris_bootstrap; }

# ---- Hive ------------------------------------------------------------------
beeline() {
  docker exec "$HS2_CONTAINER" beeline -u "jdbc:hive2://localhost:10000/" "$@" 2>&1
}

hive_ensure_up() {
  if ! docker ps --format '{{.Names}}' | grep -qx "$HS2_CONTAINER"; then
    echo "==> starting local Hive (HMS + HS2); first start ~1 min"
    docker compose -f "$HIVE_COMPOSE" up -d
  fi
  local i probe ok=0
  for i in $(seq 1 60); do
    probe="$(beeline -e "show databases;" 2>/dev/null || true)"
    case "$probe" in *default*) ok=1; break ;; esac
    sleep 5
  done
  [ "$ok" -eq 1 ] || { echo "BLOCKED: HiveServer2 not ready" >&2; exit 2; }
}

hive_bootstrap() {
  hive_ensure_up
  echo "==> Hive bootstrap db=$HIVE_DB"
  local sql
  sql="$(mktemp -t uat-fresh-hive.XXXXXX)"
  # DROP DATABASE CASCADE alone can leave warehouse dirs on this Hive 4 image;
  # purge managed files so CREATE+INSERT does not append stale parquet.
  beeline -e "DROP DATABASE IF EXISTS ${HIVE_DB} CASCADE;" >/dev/null 2>&1 || true
  docker exec -u 0 "$HS2_CONTAINER" rm -rf "/opt/hive/data/warehouse/${HIVE_DB}.db" 2>/dev/null || true
  cat >"$sql" <<SQL
CREATE DATABASE ${HIVE_DB};
CREATE TABLE ${HIVE_DB}.${LIVE_TABLE} (
  biz_date DATE,
  region STRING,
  amount DOUBLE,
  status STRING
) STORED AS PARQUET;
CREATE TABLE ${HIVE_DB}.${SNAP_TABLE} (
  biz_date DATE,
  region STRING,
  amount DOUBLE,
  status STRING
) STORED AS PARQUET;
CREATE TABLE ${HIVE_DB}.${CUTOFF_TABLE} (
  biz_date DATE,
  region STRING,
  amount DOUBLE,
  status STRING
) STORED AS PARQUET;
INSERT INTO ${HIVE_DB}.${LIVE_TABLE} VALUES
  (DATE '2025-09-15','EAST',100.0,'posted'),
  (DATE '2025-09-20','WEST',150.0,'posted'),
  (DATE '2025-10-05','EAST',200.0,'posted'),
  (DATE '2025-10-18','WEST',250.0,'posted'),
  (DATE '2025-10-28','NORTH',300.0,'posted');
INSERT INTO ${HIVE_DB}.${SNAP_TABLE} SELECT * FROM ${HIVE_DB}.${LIVE_TABLE};
INSERT INTO ${HIVE_DB}.${CUTOFF_TABLE}
  SELECT * FROM ${HIVE_DB}.${LIVE_TABLE} WHERE biz_date < DATE '${CUTOFF_DATE}';
SQL
  docker cp "$sql" "$HS2_CONTAINER:/tmp/uat-fresh.sql"
  docker exec -u 0 "$HS2_CONTAINER" chmod 644 /tmp/uat-fresh.sql
  rm -f "$sql"
  beeline -f /tmp/uat-fresh.sql
  hive_status
}

hive_inject_nov() {
  hive_ensure_up
  echo "==> Hive inject-nov (live only; snapshot + cutoff table untouched)"
  beeline -e "
INSERT INTO ${HIVE_DB}.${LIVE_TABLE} VALUES
  (DATE '2025-11-03','EAST',400.0,'posted'),
  (DATE '2025-11-12','WEST',450.0,'draft'),
  (DATE '2025-11-25','NORTH',500.0,'posted');
"
  hive_status
}

hive_status() {
  hive_ensure_up
  echo "-- Hive $HIVE_DB --"
  beeline --silent=true --outputformat=tsv2 -e "
SELECT 'live' AS obj, CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= DATE '${CUTOFF_DATE}' THEN 1 ELSE 0 END)
FROM ${HIVE_DB}.${LIVE_TABLE}
UNION ALL
SELECT 'snapshot', CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= DATE '${CUTOFF_DATE}' THEN 1 ELSE 0 END)
FROM ${HIVE_DB}.${SNAP_TABLE}
UNION ALL
SELECT 'cutoff_copy', CAST(MAX(biz_date) AS STRING), COUNT(*),
       SUM(CASE WHEN biz_date >= DATE '${CUTOFF_DATE}' THEN 1 ELSE 0 END)
FROM ${HIVE_DB}.${CUTOFF_TABLE};
" 2>/dev/null | grep -E '^(live|snapshot|cutoff)' || true
}

hive_reset() { hive_bootstrap; }

run_engine() {
  local eng="$1"
  case "$eng" in
    mysql)
      case "$PHASE" in
        bootstrap) mysql_bootstrap ;;
        inject-nov) mysql_inject_nov ;;
        status) mysql_status ;;
        reset) mysql_reset ;;
        *) usage ;;
      esac
      ;;
    doris|selectdb)
      case "$PHASE" in
        bootstrap) doris_bootstrap ;;
        inject-nov) doris_inject_nov ;;
        status) doris_status ;;
        reset) doris_reset ;;
        *) usage ;;
      esac
      ;;
    hive)
      case "$PHASE" in
        bootstrap) hive_bootstrap ;;
        inject-nov) hive_inject_nov ;;
        status) hive_status ;;
        reset) hive_reset ;;
        *) usage ;;
      esac
      ;;
    *)
      echo "unknown engine: $eng" >&2
      usage
      ;;
  esac
}

case "$ENGINE" in
  all)
    run_engine mysql
    run_engine doris
    run_engine hive
    ;;
  mysql|doris|selectdb|hive)
    run_engine "$ENGINE"
    ;;
  *)
    usage
    ;;
esac

echo "==> db-increment-visibility fixtures: phase=$PHASE engine=$ENGINE done"
