#!/usr/bin/env bash
# Repository root, local prebuilt candidate, isolated lean fixture. No image rebuild or volume reuse.
set -euo pipefail
umask 077
: "${CAA_IMAGE:?Set CAA_IMAGE to the locally built image tag}"
: "${CAA_REVISION:?Set CAA_REVISION to the full clean candidate commit}"
[[ "$CAA_REVISION" =~ ^[a-f0-9]{40}$ ]]
export CAA_BATCH="$(date +%s)$$"
export LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=127.0.0.1:55541
export LUCY_SQLITE_DEMO_PROXY_HOST_PORT=127.0.0.1:57941
export LUCY_SQLITE_DEMO_IMAGE="$CAA_IMAGE"
export LUCY_SQLITE_DEMO_SECRET_DIR="$PWD/inbox/caa-$CAA_BATCH"
export COMPOSE_PARALLEL_LIMIT=1
mkdir "$LUCY_SQLITE_DEMO_SECRET_DIR"
openssl rand -hex 32 > "$LUCY_SQLITE_DEMO_SECRET_DIR/webui-bootstrap-token"
project="lucy-s5-caa-$CAA_BATCH"
compose_roles() {
  docker compose -p "$project" -f deploy/compose/docker-compose.sqlite-demo.yml \
    -f scripts/uat/req0251/limits.yml "$@"
}
if docker volume inspect "${project}_lucy-sqlite-demo-data" >/dev/null 2>&1; then
  echo "Expected new volume" >&2
  exit 1
fi
export CAA_IMAGE_ID="$(docker image inspect "$CAA_IMAGE" --format '{{.Id}}')"
trap 'compose_roles down' EXIT
compose_roles up -d --no-build --pull never
curl -fsS --retry 60 --retry-delay 1 --retry-connrefused --retry-all-errors http://127.0.0.1:55541/api/readyz >/dev/null
node scripts/uat/req0177/run.mjs
