#!/usr/bin/env bash
set -euo pipefail
umask 077
project="lucy-s5-caw-$(date +%s)$$"
export LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=127.0.0.1:55544 LUCY_SQLITE_DEMO_PROXY_HOST_PORT=127.0.0.1:57944
export LUCY_SQLITE_DEMO_IMAGE="${LUCY_SQLITE_DEMO_IMAGE:-project-lucy:ops-s5-casp-final}"
export LUCY_SQLITE_DEMO_SECRET_DIR="$PWD/inbox/$project"
mkdir -m 700 "$LUCY_SQLITE_DEMO_SECRET_DIR"
export LUCY_UAT_BOOTSTRAP_TOKEN_FILE="$LUCY_SQLITE_DEMO_SECRET_DIR/webui-bootstrap-token"
openssl rand -hex 32 > "$LUCY_UAT_BOOTSTRAP_TOKEN_FILE"
export LUCY_UAT_WEBUI=http://127.0.0.1:55544 LUCY_UAT_MCP=http://127.0.0.1:57944/mcp
export LUCY_UAT_ADMIN_ID=caw_owner LUCY_UAT_RESTART_PROJECT="$project" LUCY_UAT_CONTAINER="$project-lucy-1"
LUCY_UAT_ADMIN_PASSWORD="$(openssl rand -hex 24)Aa9!"
export LUCY_UAT_ADMIN_PASSWORD
export LUCY_UAT_PREPARE_SQLITE=1 LUCY_UAT_WIKI_ACK=1 LUCY_UAT_OUT="inbox/$project/results"
wiki_compose() {
  docker compose -p "$project" -f deploy/compose/docker-compose.sqlite-demo.yml -f scripts/uat/req0251/limits.yml -f scripts/uat/req0175/ack.yml "$@"
}
trap 'wiki_compose down' EXIT
wiki_compose up -d --no-build --pull never
docker inspect --format '{{.Image}}' "$LUCY_UAT_CONTAINER"
curl --fail --silent --retry 60 --retry-all-errors --retry-delay 1 "$LUCY_UAT_WEBUI/api/readyz" >/dev/null
node scripts/uat/req0175-wiki-mcp-uat.mjs
