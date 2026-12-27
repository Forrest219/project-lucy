#!/usr/bin/env bash
# Run from the repository root with a local, already-built DU candidate.
# Both volumes are dedicated to this run. Leave them intact for verification.
set -euo pipefail
umask 077
DU_BATCH="$(date +%s)$$"
export DU_BATCH
export LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=127.0.0.1:55541
export LUCY_SQLITE_DEMO_PROXY_HOST_PORT=127.0.0.1:57941
export LUCY_SQLITE_DEMO_IMAGE=project-lucy:ops-s5-du2
if [[ "${1:-}" == "publish" ]]; then export LUCY_SQLITE_DEMO_IMAGE="${CASP_IMAGE:-project-lucy:ops-s5-casp-final}"; fi
export LUCY_SQLITE_DEMO_SECRET_DIR="$PWD/inbox/du2-secrets"
export COMPOSE_PARALLEL_LIMIT=1
mkdir -p "$LUCY_SQLITE_DEMO_SECRET_DIR"
if [[ ! -e "$LUCY_SQLITE_DEMO_SECRET_DIR/webui-bootstrap-token" ]]; then
  ( set -C; openssl rand -hex 32 > "$LUCY_SQLITE_DEMO_SECRET_DIR/webui-bootstrap-token" )
fi
docker image inspect "$LUCY_SQLITE_DEMO_IMAGE" --format '{{.Id}}'
project="lucy-s5-du2-$DU_BATCH"
compose_duty() {
  docker compose -p "$project" -f deploy/compose/docker-compose.sqlite-demo.yml \
    -f scripts/uat/req0251/limits.yml "$@"
}
run_duty_fixture() (
  if docker volume inspect "${project}_lucy-sqlite-demo-data" >/dev/null 2>&1; then
    echo "Expected a new volume for $project" >&2
    exit 1
  fi
  trap 'compose_duty down' EXIT
  compose_duty up -d --no-build --pull never
  curl --fail --silent --show-error --retry 60 --retry-delay 1 --retry-connrefused --retry-all-errors \
    http://127.0.0.1:55541/api/readyz >/dev/null
  for stage in "$@"; do
    node scripts/uat/req0251/run.mjs "$stage"
  done
)
if [[ "${1:-}" == "owner" || "${1:-}" == "publish" ]]; then
  run_duty_fixture prepare "$1"
  exit 0
fi
run_duty_fixture prepare browser verify lifecycle runtime abort resume dual usage surface
project="$project-fresh"
run_duty_fixture fresh
