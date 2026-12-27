#!/usr/bin/env bash
# From the staged private run directory, use a fixed, isolated project and explicit Compose inputs.
set -euo pipefail
export LUCY_SQLITE_DEMO_IMAGE="${IMAGE:?Set IMAGE to the approved local image tag}"
export LUCY_API_SOURCES_ENABLED="${ENABLE:-1}"
export LUCY_API_UAT_GOVERNANCE=1
export LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57347/mcp
files=(-p lucy0207recheck -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml)
if [[ ${SPLIT:-0} == 1 ]]; then
  files+=(-f deploy/compose/docker-compose.demo.split.yml -f deploy/compose/docker-compose.demo.split-wal.yml)
fi
files+=(-f recheck.yml)
if [[ ${MARKERS:-0} == 1 ]]; then files+=(-f inbox/uat-api-source-mcp/marker.yml); fi
if [[ ${SUPPRESS:-0} == 1 ]]; then files+=(-f inbox/uat-api-source-mcp/preview-off.yml); fi
docker compose "${files[@]}" "$@"
