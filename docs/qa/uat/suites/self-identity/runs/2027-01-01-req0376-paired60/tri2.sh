set -euo pipefail
umask 077
d=inbox/di/control
export LUCY_IMAGE=lucy-376:retest LUCY_DEMO_SECRET_DIR=/private/tmp/di376uat1231/p154
docker compose -f deploy/compose/docker-compose.demo.yml -f scripts/uat/lib/mcp-inquiry-performance-capacity-override.yml -f "$d/resources.yml" -p di376tri2 config --format json |python3 "$d/tri.py" >"$d/tri.json"
composeTri(){ docker compose -f "$d/tri.json" -p di376tri2 "$@"; }
composeTri config -q
if [[ "${1-}" == check ]]; then exit; fi
test -z "$(docker ps -aq --filter name=lucy-ops-accept-mip376-lucy-1)"
trap 'composeTri down >"$d/tri2-down.log" 2>&1' EXIT
composeTri up -d --no-build >"$d/tri2-up.log" 2>&1
for port in 39870 39872 39874; do
 curl -fs --retry 20 --retry-all-errors --retry-delay 1 http://127.0.0.1:$port/api/health >/dev/null
done
docker exec -i di376tri2-demo-db-1 sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" -N "$MYSQL_DATABASE"' <inbox/di/truth.sql >"$d/tri2-sql.tsv"
cmp "$d/tri2-sql.tsv" inbox/di/truth.tsv
node "$d/tri2.mjs"
python3 "$d/replay.py" >"$d/tri2-replay.json"
sleep 2
for arm in a b c; do
 docker exec -i di376tri2-$arm-1 node <"$d/ledger.cjs" >"$d/tri2-$arm-ledger.json"
done
