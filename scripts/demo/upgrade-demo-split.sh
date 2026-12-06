#!/usr/bin/env bash
# Local REQ-0171 split-process demo stack on the legacy authority (parallel
# to the default demo, which runs split-wal); its own project and volume.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-lucy-demo-split}"
export LUCY_DEMO_WEBUI_HOST_PORT="${LUCY_DEMO_WEBUI_HOST_PORT:-55177}"
export LUCY_DEMO_PROXY_HOST_PORT="${LUCY_DEMO_PROXY_HOST_PORT:-57882}"
export LUCY_DEMO_MYSQL_HOST_PORT="${LUCY_DEMO_MYSQL_HOST_PORT:-53307}"
export LUCY_PUBLIC_MCP_URL="${LUCY_PUBLIC_MCP_URL:-http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT}/mcp}"
export LUCY_GO_DOWNLOAD_BASE="${LUCY_GO_DOWNLOAD_BASE:-https://mirrors.aliyun.com/golang}"

FRESH=0
EXTRA=()
for arg in "$@"; do
  case "$arg" in
    --fresh) FRESH=1 ;;
    *) EXTRA+=("$arg") ;;
  esac
done

echo "[demo-split] project=${COMPOSE_PROJECT_NAME}"
echo "[demo-split] WebUI  http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}"
echo "[demo-split] MCP    ${LUCY_PUBLIC_MCP_URL}"
echo "[demo-split] MySQL  127.0.0.1:${LUCY_DEMO_MYSQL_HOST_PORT}"

COMPOSE=(docker compose
  -f deploy/compose/docker-compose.demo.yml
  -f deploy/compose/docker-compose.demo.split.yml
)

# Compose merge appends cache_from from the base demo file; BuildKit then probes
# project-lucy:demo via registry mirrors (daocloud 403 / hang). Build the image
# directly, then recreate with --no-build.
GIT_SHA="$(git rev-parse HEAD)"
GIT_DIRTY=0
if [[ -n "$(git status --porcelain 2>/dev/null || true)" ]]; then GIT_DIRTY=1; fi
ARCH="$(uname -m)"
case "$ARCH" in
  arm64|aarch64) TARGETARCH=arm64; TARGETPLATFORM=linux/arm64 ;;
  x86_64|amd64) TARGETARCH=amd64; TARGETPLATFORM=linux/amd64 ;;
  *) echo "[demo-split] unsupported arch: $ARCH" >&2; exit 2 ;;
esac

if [[ "${LUCY_DEMO_BUILD_MIRRORS:-1}" != "0" ]]; then
  export NPM_REGISTRY="${NPM_REGISTRY:-mirrors.cloud.tencent.com/npm}"
  export UV_INDEX_URL="${UV_INDEX_URL:-https://mirrors.cloud.tencent.com/pypi/simple/}"
fi

echo "[demo-split] building project-lucy:demo (no compose cache_from; Go=${LUCY_GO_DOWNLOAD_BASE})"
DOCKER_BUILDKIT=1 docker build \
  --platform "${TARGETPLATFORM}" \
  --build-arg "TARGETPLATFORM=${TARGETPLATFORM}" \
  --build-arg "TARGETARCH=${TARGETARCH}" \
  --build-arg "LUCY_GIT_SHA=${GIT_SHA}" \
  --build-arg "LUCY_GIT_DIRTY=${GIT_DIRTY}" \
  --build-arg "GO_DOWNLOAD_BASE=${LUCY_GO_DOWNLOAD_BASE}" \
  --build-arg "NPM_REGISTRY=${NPM_REGISTRY:-}" \
  --build-arg "UV_INDEX_URL=${UV_INDEX_URL:-}" \
  --build-arg "KTX_VERSION=${KTX_VERSION:-0.16.0}" \
  -t project-lucy:demo \
  .

if [[ "$FRESH" -eq 1 ]]; then
  echo "[demo-split] fresh: removing lucy service + data volume"
  "${COMPOSE[@]}" stop lucy >/dev/null 2>&1 || true
  "${COMPOSE[@]}" rm -f lucy >/dev/null 2>&1 || true
  docker volume rm -f "${COMPOSE_PROJECT_NAME}_lucy-demo-data" >/dev/null 2>&1 || true
fi

echo "[demo-split] recreating stack (--no-build)"
"${COMPOSE[@]}" up -d --force-recreate --no-build

echo "[demo-split] waiting for /api/health on :${LUCY_DEMO_WEBUI_HOST_PORT}"
for _ in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}/api/health" >/dev/null 2>&1; then
    echo "[demo-split] healthy"
    break
  fi
  sleep 2
done
if ! curl -fsS "http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}/api/health" >/dev/null 2>&1; then
  echo "[demo-split] health check failed" >&2
  "${COMPOSE[@]}" ps >&2 || true
  docker ps -a --filter "name=${COMPOSE_PROJECT_NAME}" >&2 || true
  exit 1
fi

LUCY_CID="$("${COMPOSE[@]}" ps -q lucy)"
echo "[demo-split] process tree (expect lucy-supervisor + 3 children):"
docker exec "$LUCY_CID" sh -c 'tr "\0" " " < /proc/1/cmdline; echo; for d in /proc/[0-9]*; do pid=${d#/proc/}; cmd=$(tr "\0" " " < "$d/cmdline" 2>/dev/null || true); [ -n "$cmd" ] && echo "$pid $cmd"; done' || true

echo "[demo-split] WebUI  http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}"
echo "[demo-split] MCP    ${LUCY_PUBLIC_MCP_URL}"

if [[ ${#EXTRA[@]} -gt 0 ]]; then
  echo "[demo-split] note: ignored extra args: ${EXTRA[*]}" >&2
fi
