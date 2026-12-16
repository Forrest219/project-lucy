#!/usr/bin/env bash
# Reset the Build 2 stack to a clean database (same frozen image) and
# bootstrap the Build 2 admin so each UAT case starts from an empty catalogue.
set -Eeuo pipefail

set +x
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/../.."
# Validate before touching the isolated fixture.
node "$SCRIPT_DIR/run-credentials.mjs"

PROJECT="lucy-s5-build2-20261213"
BASE="http://127.0.0.1:55251"
COMPOSE=(
  compose --env-file /dev/null -p "${PROJECT}"
  -f deploy/compose/docker-compose.demo.yml
  -f inbox/metric-s5-build2/docker-compose.override.yml
)

docker "${COMPOSE[@]}" down -v --remove-orphans >/dev/null
docker "${COMPOSE[@]}" up -d >/dev/null

for _ in $(seq 1 90); do
  status="$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/api/health" || true)"
  if [ "${status}" = "200" ]; then
    break
  fi
  sleep 1
done

if [ "${status}" != "200" ]; then
  echo "Build 2 未就绪" >&2
  exit 1
fi

node "$SCRIPT_DIR/bootstrap-build2.mjs"
