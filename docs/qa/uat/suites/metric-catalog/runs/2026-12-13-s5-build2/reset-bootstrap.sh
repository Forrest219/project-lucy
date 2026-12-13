#!/usr/bin/env bash
# Reset the Build 2 stack to a clean database (same frozen image) and
# bootstrap the Build 2 admin so each UAT case starts from an empty catalogue.
set -Eeuo pipefail

cd "$(dirname "$0")/../.."

PROJECT="lucy-s5-build2-20261213"
BASE="http://127.0.0.1:55251"
CONTAINER="${PROJECT}-lucy-1"
COMPOSE=(
  compose --env-file /dev/null -p "${PROJECT}"
  -f deploy/compose/docker-compose.demo.yml
  -f inbox/metric-s5-build2/docker-compose.override.yml
)

docker "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
docker "${COMPOSE[@]}" up -d >/dev/null

for _ in $(seq 1 90); do
  status="$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/api/health" || true)"
  if [ "${status}" = "200" ]; then
    break
  fi
  sleep 1
done

token="$(docker exec "${CONTAINER}" cat /run/secrets/webui_bootstrap_token | tr -d '\r\n')"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/api/auth/bootstrap" \
  -H 'content-type: application/json' \
  -H "origin: ${BASE}" \
  -H "x-lucy-bootstrap-token: ${token}" \
  -d '{"adminId":"s5b2_admin","displayName":"Build2 Admin","password":"S5Build2!20261213"}')"
echo "reset=ok bootstrap=${code}"
