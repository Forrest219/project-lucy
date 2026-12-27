#!/usr/bin/env bash
# Local REQ-0171 split-process demo stack (parallel to default demo).
# Leaves the existing lean demo (tini + single Node) untouched.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-lucy-demo-split}"
export LUCY_DEMO_WEBUI_HOST_PORT="${LUCY_DEMO_WEBUI_HOST_PORT:-55177}"
export LUCY_DEMO_PROXY_HOST_PORT="${LUCY_DEMO_PROXY_HOST_PORT:-57881}"
export LUCY_DEMO_MYSQL_HOST_PORT="${LUCY_DEMO_MYSQL_HOST_PORT:-53307}"
export LUCY_PUBLIC_MCP_URL="${LUCY_PUBLIC_MCP_URL:-http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT}/mcp}"
export LUCY_GO_DOWNLOAD_BASE="${LUCY_GO_DOWNLOAD_BASE:-https://mirrors.aliyun.com/golang}"
# Isolate concurrent projects: the shared demo default stays project-lucy:demo,
# while split defaults to a project-scoped tag.
export LUCY_IMAGE="${LUCY_IMAGE:-project-lucy:${COMPOSE_PROJECT_NAME}}"

collect_build_source() {
  local output line
  local lines=()
  if ! output="$(node "${ROOT}/scripts/release/lucy-build-revision.mjs" --print-build-source --repo-root "${ROOT}")"; then
    echo "[demo-split] FAIL: cannot collect VERSION/git state" >&2
    exit 1
  fi
  while IFS= read -r line; do lines+=("${line}"); done <<< "${output}"
  SOURCE_VERSION="${lines[0]:-}"
  SOURCE_SHA="${lines[1]:-}"
  SOURCE_DIGEST="${lines[4]:-}"
  SOURCE_DIRTY="${lines[2]:-}"
  local invalid=0
  if [[ ! "${SOURCE_VERSION}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then invalid=1; fi
  if [[ ! "${SOURCE_SHA}" =~ ^[0-9a-f]{40}$ ]]; then invalid=1; fi
  if [[ "${SOURCE_DIRTY}" != "0" && "${SOURCE_DIRTY}" != "1" ]]; then invalid=1; fi
  if [[ "${invalid}" -ne 0 ]]; then
    echo "[demo-split] FAIL: collected source values are invalid" >&2
    exit 1
  fi
}

assert_source_unchanged() {
  local expected_digest="${SOURCE_DIGEST}"
  local expected_version="$1" expected_sha="$2" expected_dirty="$3"
  collect_build_source
  if [[ "${SOURCE_DIGEST}" != "${expected_digest}" || "${SOURCE_VERSION}" != "${expected_version}" || "${SOURCE_SHA}" != "${expected_sha}" || "${SOURCE_DIRTY}" != "${expected_dirty}" ]]; then
    echo "[demo-split] FAIL: source changed during build; recollect the source snapshot and rebuild" >&2
    exit 1
  fi
}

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
collect_build_source
if [[ -n "${LUCY_VERSION+x}" && "${LUCY_VERSION:-}" != "${SOURCE_VERSION}" ]]; then
  echo "[demo-split] FAIL: host LUCY_VERSION=${LUCY_VERSION:-<empty>} does not match VERSION=${SOURCE_VERSION}" >&2
  exit 1
fi
if [[ -n "${LUCY_GIT_SHA+x}" ]]; then
  if [[ ! "${LUCY_GIT_SHA:-}" =~ ^[0-9a-f]{40}$ || "${LUCY_GIT_SHA:-}" != "${SOURCE_SHA}" ]]; then
    echo "[demo-split] FAIL: host LUCY_GIT_SHA=${LUCY_GIT_SHA:-<empty>} does not match source HEAD=${SOURCE_SHA}" >&2
    exit 1
  fi
fi
if [[ -n "${LUCY_GIT_DIRTY+x}" ]]; then
  if [[ "${LUCY_GIT_DIRTY:-}" != "0" && "${LUCY_GIT_DIRTY:-}" != "1" ]]; then
    echo "[demo-split] FAIL: host LUCY_GIT_DIRTY must be the raw value 0 or 1; got: ${LUCY_GIT_DIRTY:-<empty>}" >&2
    exit 1
  fi
  if [[ "${LUCY_GIT_DIRTY:-}" != "${SOURCE_DIRTY}" ]]; then
    echo "[demo-split] FAIL: host LUCY_GIT_DIRTY=${LUCY_GIT_DIRTY:-} does not match source status=${SOURCE_DIRTY}" >&2
    exit 1
  fi
fi
if [[ -n "${LUCY_RELEASE_CHANNEL+x}" && "${LUCY_RELEASE_CHANNEL:-}" != "preview" ]]; then
  echo "[demo-split] FAIL: ordinary split entry only accepts LUCY_RELEASE_CHANNEL=preview" >&2
  exit 1
fi
export LUCY_VERSION="${SOURCE_VERSION}"
export LUCY_GIT_SHA="${SOURCE_SHA}"
export LUCY_GIT_DIRTY="${SOURCE_DIRTY}"
export LUCY_RELEASE_CHANNEL="preview"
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

echo "[demo-split] building ${LUCY_IMAGE} (no compose cache_from; Go=${LUCY_GO_DOWNLOAD_BASE})"
DOCKER_BUILDKIT=1 docker build \
  --platform "${TARGETPLATFORM}" \
  --build-arg "TARGETPLATFORM=${TARGETPLATFORM}" \
  --build-arg "TARGETARCH=${TARGETARCH}" \
  --build-arg "LUCY_VERSION=${LUCY_VERSION}" \
  --build-arg "LUCY_RELEASE_CHANNEL=${LUCY_RELEASE_CHANNEL}" \
  --build-arg "LUCY_GIT_SHA=${LUCY_GIT_SHA}" \
  --build-arg "LUCY_GIT_DIRTY=${LUCY_GIT_DIRTY}" \
  --build-arg "GO_DOWNLOAD_BASE=${LUCY_GO_DOWNLOAD_BASE}" \
  --build-arg "NPM_REGISTRY=${NPM_REGISTRY:-}" \
  --build-arg "UV_INDEX_URL=${UV_INDEX_URL:-}" \
  --build-arg "KTX_VERSION=${KTX_VERSION:-0.16.0}" \
  -t "${LUCY_IMAGE}" \
  .

assert_source_unchanged "${LUCY_VERSION}" "${LUCY_GIT_SHA}" "${LUCY_GIT_DIRTY}"
SPLIT_IMAGE_ID="$(docker image inspect "${LUCY_IMAGE}" --format '{{.Id}}')"
mkdir -p "${ROOT}/inbox"
LUCY_BUILD_RECEIPT="${LUCY_BUILD_RECEIPT:-${ROOT}/inbox/${COMPOSE_PROJECT_NAME}-build-receipt.json}"
node "${ROOT}/scripts/release/lucy-build-receipt.mjs" \
  --out "${LUCY_BUILD_RECEIPT}" \
  --entry split \
  --identity-format schema1 \
  --image-ref "${LUCY_IMAGE}" \
  --image-id "${SPLIT_IMAGE_ID}" \
  --platform "${TARGETPLATFORM}" \
  --product-version "${LUCY_VERSION}" \
  --release-channel "${LUCY_RELEASE_CHANNEL}" \
  --git-sha "${LUCY_GIT_SHA}" \
  --git-dirty "${LUCY_GIT_DIRTY}"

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
INIT_CID="$("${COMPOSE[@]}" ps -aq lucy-data-init)"
if [[ "$(docker inspect --format '{{.Image}} {{.State.ExitCode}}' "$INIT_CID")" != "$SPLIT_IMAGE_ID 0" ]]; then
  echo "[demo-split] demo init must complete with the built image" >&2
  exit 1
fi
node scripts/upgrade/lucy-install-verify.mjs \
  --image-ref "$LUCY_IMAGE" --container "$LUCY_CID" --expected-format schema1 \
  --receipt "$LUCY_BUILD_RECEIPT" --data-volume "${COMPOSE_PROJECT_NAME}_lucy-demo-data" \
  --webui-url "http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}" \
  --product-version "$LUCY_VERSION" --release-channel preview \
  --git-sha "$LUCY_GIT_SHA" --git-dirty "$LUCY_GIT_DIRTY" \
  --out "${ROOT}/inbox/${COMPOSE_PROJECT_NAME}-install-verify.json"
echo "[demo-split] process tree (expect lucy-supervisor + 3 children):"
docker exec "$LUCY_CID" sh -c 'tr "\0" " " < /proc/1/cmdline; echo; for d in /proc/[0-9]*; do pid=${d#/proc/}; cmd=$(tr "\0" " " < "$d/cmdline" 2>/dev/null || true); [ -n "$cmd" ] && echo "$pid $cmd"; done' || true

echo "[demo-split] WebUI  http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT}"
echo "[demo-split] MCP    ${LUCY_PUBLIC_MCP_URL}"

if [[ ${#EXTRA[@]} -gt 0 ]]; then
  echo "[demo-split] note: ignored extra args: ${EXTRA[*]}" >&2
fi
