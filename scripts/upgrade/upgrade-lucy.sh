#!/usr/bin/env bash
# Smooth upgrade Lucy: rebuild the image while preserving /data/lucy runtime state
# (WebUI accounts, ACL, audit logs, secrets, ktx.yaml).
#
# Use --fresh to wipe the Lucy data volume and reseed from template (zero-state dev testing).
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

COMPOSE_FILES=("deploy/compose/docker-compose.demo.yml")
FRESH=0
SCALE=0
NO_CACHE=0
BACKUP_DIR=""
SKIP_HEALTH=0
SKIP_PRESERVE_CHECK=0
MCP_PERF=0
SERVICE="lucy"
TIMEOUT_SECONDS="${LUCY_UPGRADE_TIMEOUT_SECONDS:-300}"
PROCESS_HELPER="${ROOT}/scripts/upgrade/upgrade-process.mjs"

usage() {
  cat <<'EOF'
Usage: upgrade-lucy.sh [options]

Smooth upgrade (default): rebuild/recreate the Lucy container without deleting /data/lucy.
Preserves WebUI admins, MCP ACL, audit logs, secrets, and project config when they already exist.

Options:
  -f, --compose-file FILE   Compose file (repeatable; default: deploy/compose/docker-compose.demo.yml)
      --fresh               Wipe Lucy data volume and reseed from template
      --scale               After health, ensure UAT scale baseline (docs/qa/uat/scale-baseline.md)
                            Idempotent: skips when already at baseline; lean template stays default
      --no-cache            Build image without Docker layer cache
      --backup-dir DIR      Tar backup of /data/lucy before upgrade (named volume only)
      --skip-health         Skip post-upgrade /api/health wait
      --skip-preserve-check Skip before/after preserve marker verification
      --mcp-perf            Capture P1-78 formal PRE/POST on an existing MCP-PERF UAT stack
      --timeout-seconds N   Core rebuild budget (default 300; extend explicitly for a cold build)
  -h, --help                Show this help

MCP compatibility (P1-53, default on; LUCY_MCP_COMPAT=0 explicitly skips):
  After real health and data-preservation verification, runs
  node scripts/e2e/run-mcp-compatibility.mjs candidate (via mcp-compatibility-hook).
  Set LUCY_MCP_URL (demo default http://127.0.0.1:57881/mcp). Missing env → BLOCKED,
  never fake PASS. Health alone is not MCP compatibility PASS. Does not auto-rollback.
  Compatibility, --scale and --mcp-perf are measured separately from the core budget.
  Failed upgrades allow up to 30 additional seconds for preservation verification.
  Logs persist under inbox/lucy-upgrade.* (override with LUCY_UPGRADE_LOG_DIR).

Examples:
  npm run demo:upgrade
  npm run demo:upgrade:scale
  bash scripts/upgrade/upgrade-lucy.sh -f docker-compose.yml --backup-dir inbox/backups
  bash scripts/upgrade/upgrade-lucy.sh --fresh
  bash scripts/upgrade/upgrade-lucy.sh --fresh --scale
  LUCY_MCP_COMPAT=1 LUCY_MCP_URL=http://127.0.0.1:57881/mcp npm run demo:upgrade
EOF
}

# First -f replaces the built-in default compose list; later -f flags append
# (so `-f demo.yml -f override.yml` keeps both). Previously every -f cleared
# when the sole entry was still the default path, dropping earlier -f files.
DEFAULT_COMPOSE_REPLACED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -f|--compose-file)
      if [[ "${DEFAULT_COMPOSE_REPLACED}" -eq 0 && ${#COMPOSE_FILES[@]} -eq 1 && "${COMPOSE_FILES[0]}" == "deploy/compose/docker-compose.demo.yml" ]]; then
        COMPOSE_FILES=()
        DEFAULT_COMPOSE_REPLACED=1
      fi
      COMPOSE_FILES+=("$2")
      shift 2
      ;;
    --fresh)
      FRESH=1
      shift
      ;;
    --scale)
      SCALE=1
      shift
      ;;
    --no-cache)
      NO_CACHE=1
      shift
      ;;
    --backup-dir)
      BACKUP_DIR="$2"
      shift 2
      ;;
    --skip-health)
      SKIP_HEALTH=1
      shift
      ;;
    --skip-preserve-check)
      SKIP_PRESERVE_CHECK=1
      shift
      ;;
    --mcp-perf)
      MCP_PERF=1
      shift
      ;;
    --timeout-seconds)
      TIMEOUT_SECONDS="${2:-}"
      [[ $# -ge 2 ]] || { echo "error: --timeout-seconds needs a value" >&2; exit 2; }
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ "${MCP_PERF}" -eq 1 && ( "${FRESH}" -eq 1 || "${SKIP_HEALTH}" -eq 1 ) ]]; then
  echo "error: --mcp-perf requires a healthy preserved instance" >&2
  exit 2
fi

if [[ ! "${TIMEOUT_SECONDS}" =~ ^[1-9][0-9]*$ || ${#TIMEOUT_SECONDS} -gt 5 || "${TIMEOUT_SECONDS}" -gt 86400 ]]; then
  echo "error: timeout-seconds must be an integer between 1 and 86400" >&2
  exit 2
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || {
  echo "error: Node.js 22 or newer is required" >&2; exit 2;
}

umask 077
if [[ -n "${LUCY_UPGRADE_LOG_DIR:-}" ]]; then
  mkdir -p "${LUCY_UPGRADE_LOG_DIR}"
  LOG_DIR="$(cd "${LUCY_UPGRADE_LOG_DIR}" && pwd)"
else
  mkdir -p "${ROOT}/inbox"
  LOG_DIR="$(mktemp -d "${ROOT}/inbox/lucy-upgrade.XXXXXX")"
fi
UPGRADE_STARTED_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
export LUCY_UPGRADE_DEADLINE_MS="$((UPGRADE_STARTED_MS + TIMEOUT_SECONDS * 1000))"
echo "[lucy-upgrade] logs=${LOG_DIR} core_budget_seconds=${TIMEOUT_SECONDS}"

run_step() {
  local stage="$1" seconds="$2"
  shift 2
  node "${PROCESS_HELPER}" run --stage "${stage}" --timeout-seconds "${seconds}" --log-dir "${LOG_DIR}" -- "$@"
}

case "${BUILDX_BUILDER:-}" in
  lucy-amd64|lucy-builder)
    echo "error: BUILDX_BUILDER=${BUILDX_BUILDER} is reserved for customer amd64 packaging" >&2
    echo "hint: unset BUILDX_BUILDER, then re-run $0" >&2
    exit 1
    ;;
esac

export BUILDX_BUILDER="${BUILDX_BUILDER:-default}"

# The default builder must use the same local endpoint as Compose. A healthy
# active context does not prove /var/run/docker.sock (builder default) is usable.
DOCKER_TARGET_EXPLICIT=0
if [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]]; then DOCKER_TARGET_EXPLICIT=1; fi
if [[ "${BUILDX_BUILDER}" == "default" && -z "${DOCKER_HOST:-}" ]]; then
  _lucy_context="$(run_step docker-context 10 docker context show)"
  _lucy_endpoint="$(run_step docker-endpoint 10 docker context inspect "${_lucy_context}" --format '{{.Endpoints.docker.Host}}')"
  case "${_lucy_endpoint}" in
    unix://*)
      export DOCKER_HOST="${_lucy_endpoint}"
      unset DOCKER_CONTEXT
      echo "[lucy-upgrade] default builder uses local context endpoint (${_lucy_context})"
      ;;
  esac
fi
if ! run_step docker-daemon 10 docker info --format '{{.ID}}' >/dev/null; then
  _lucy_user_sock="${HOME}/.docker/run/docker.sock"
  if [[ "${DOCKER_TARGET_EXPLICIT}" -eq 0 && "${BUILDX_BUILDER}" == "default" && "${_lucy_endpoint:-unix://}" == unix://* && -S "${_lucy_user_sock}" ]]; then
    export DOCKER_HOST="unix://${_lucy_user_sock}"
    unset DOCKER_CONTEXT
    echo "[lucy-upgrade] retrying the current user's local Docker Desktop socket"
    run_step docker-daemon-fallback 10 docker info --format '{{.ID}}' >/dev/null
  else
    echo "[lucy-upgrade] Docker endpoint unavailable; explicit/remote targets are not replaced" >&2
    exit 1
  fi
fi
run_step docker-builder 10 docker buildx inspect "${BUILDX_BUILDER}" >/dev/null

case "$(uname -m)" in
  arm64|aarch64)
    export TARGETPLATFORM="${TARGETPLATFORM:-linux/arm64}"
    export TARGETARCH="${TARGETARCH:-arm64}"
    ;;
  x86_64|amd64)
    export TARGETPLATFORM="${TARGETPLATFORM:-linux/amd64}"
    export TARGETARCH="${TARGETARCH:-amd64}"
    ;;
  *)
    echo "error: unsupported host architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

# Keep existing default tags for the default project, isolate named projects.
if [[ -n "${COMPOSE_PROJECT_NAME:-}" && -z "${LUCY_IMAGE:-}" ]]; then
  export LUCY_IMAGE="project-lucy:${COMPOSE_PROJECT_NAME}"
fi
COMPOSE=(docker compose)
for compose_file in "${COMPOSE_FILES[@]}"; do
  COMPOSE+=(-f "${compose_file}")
done
# bash 3.2 (stock macOS) lacks negative array subscripts and readarray.
COMPOSE_FILE="${COMPOSE_FILES[$((${#COMPOSE_FILES[@]} - 1))]}"

VOLUME_INFO=()
VOLUME_ARGS=()
for compose_file in "${COMPOSE_FILES[@]}"; do VOLUME_ARGS+=(--compose-file "${compose_file}"); done
# Command substitution propagates config/volume errors; process substitution did not.
VOLUME_INFO_TEXT="$(run_step volume-info 30 node "${ROOT}/scripts/upgrade/upgrade-lucy-cli.mjs" volume-info "${VOLUME_ARGS[@]}")"
while IFS= read -r volume_info_line; do
  VOLUME_INFO+=("${volume_info_line}")
done <<< "${VOLUME_INFO_TEXT}"
VOLUME_KIND="${VOLUME_INFO[0]}"
VOLUME_LOGICAL="${VOLUME_INFO[1]:-}"
VOLUME_FULL="${VOLUME_INFO[2]:-}"
VOLUME_BIND="${VOLUME_INFO[3]:-}"
IMAGE_REF="${VOLUME_INFO[4]}"

echo "[lucy-upgrade] compose=${COMPOSE_FILES[*]} mode=$([[ "${FRESH}" -eq 1 ]] && echo fresh || echo preserve) scale=$([[ "${SCALE}" -eq 1 ]] && echo on || echo off) volume_kind=${VOLUME_KIND}"

snapshot_preserve_state() {
  if [[ "${VOLUME_KIND}" != "named" ]]; then
    return 0
  fi
  run_step preserve-snapshot 20 node "${ROOT}/scripts/upgrade/upgrade-lucy-cli.mjs" snapshot \
    --volume "${VOLUME_FULL}" \
    --compose-file "${COMPOSE_FILE}"
}

maybe_backup_volume() {
  if [[ -z "${BACKUP_DIR}" || "${VOLUME_KIND}" != "named" ]]; then
    return 0
  fi
  mkdir -p "${BACKUP_DIR}"
  local stamp backup_file
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup_file="${BACKUP_DIR}/lucy-data-${stamp}.tgz"
  echo "[lucy-upgrade] backing up ${VOLUME_FULL} -> ${backup_file}"
  run_step backup "${TIMEOUT_SECONDS}" docker run --rm \
    -v "${VOLUME_FULL}:/data/lucy:ro" \
    -v "${ROOT}/${BACKUP_DIR}:/backup" \
    busybox \
    tar czf "/backup/lucy-data-${stamp}.tgz" -C /data/lucy .
}

wipe_named_volume() {
  if [[ "${VOLUME_KIND}" != "named" ]]; then
    echo "[lucy-upgrade] --fresh with bind mount ${VOLUME_BIND}; remove contents manually if needed" >&2
    return 0
  fi
  echo "[lucy-upgrade] stopping ${SERVICE} and clearing volume ${VOLUME_FULL}"
  run_step fresh-stop 50 "${COMPOSE[@]}" stop "${SERVICE}"
  run_step fresh-remove 15 "${COMPOSE[@]}" rm -f "${SERVICE}"
  if run_step fresh-volume-inspect 10 docker volume inspect "${VOLUME_FULL}" --format '{{.Name}}' >/dev/null; then
    run_step fresh-volume-remove 15 docker volume rm "${VOLUME_FULL}"
  elif ! grep -qi 'no such volume' "${LOG_DIR}/fresh-volume-inspect.log"; then
    echo "error: cannot establish whether the fresh data volume exists" >&2
    return 1
  fi
}

# V-01: demo compose files mount deploy/compose/secrets/webui-bootstrap-token as a
# file secret, so `up` fails if it is missing. Generate it once (0600, never
# rotated, path-only output). Skipped for compose files that do not use it.
ensure_bootstrap_token() {
  local compose_file
  for compose_file in "${COMPOSE_FILES[@]}"; do
    if [[ -f "${compose_file}" ]] && grep -q 'webui-bootstrap-token' "${compose_file}"; then
      bash "${ROOT}/scripts/upgrade/ensure-bootstrap-token.sh" "${LUCY_DEMO_SECRET_DIR:-${ROOT}/deploy/compose/secrets}/webui-bootstrap-token"
      return 0
    fi
  done
}

export_product_version() {
  local repo_version
  repo_version="$(tr -d '[:space:]' < "${ROOT}/VERSION" 2>/dev/null || true)"
  if [[ ! "${repo_version}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    echo "[lucy-upgrade] FAIL: VERSION must use numeric X.Y.Z form without leading zeros; got: ${repo_version:-<empty>}" >&2
    exit 1
  fi
  if [[ -n "${LUCY_VERSION+x}" && "${LUCY_VERSION:-}" != "${repo_version}" ]]; then
    echo "[lucy-upgrade] FAIL: host LUCY_VERSION=${LUCY_VERSION:-<empty>} does not match repo VERSION=${repo_version}" >&2
    exit 1
  fi
  if [[ -n "${LUCY_RELEASE_CHANNEL+x}" && "${LUCY_RELEASE_CHANNEL:-}" != "preview" ]]; then
    echo "[lucy-upgrade] FAIL: ordinary upgrade entry only accepts LUCY_RELEASE_CHANNEL=preview; got: ${LUCY_RELEASE_CHANNEL:-<empty>}" >&2
    exit 1
  fi
  export LUCY_VERSION="${repo_version}"
  export LUCY_RELEASE_CHANNEL="preview"
  echo "[lucy-upgrade] product version ${LUCY_VERSION} channel=${LUCY_RELEASE_CHANNEL}"
}

collect_build_source() {
  local repo_root="$1" stage="${2:-build-source}"
  local output line
  local lines=()
  if ! output="$(run_step "${stage}" 10 node "${ROOT}/scripts/release/lucy-build-revision.mjs" --print-build-source --repo-root "${repo_root}")"; then
    echo "[lucy-upgrade] FAIL: cannot collect VERSION/git state from ${repo_root}" >&2
    exit 1
  fi
  while IFS= read -r line; do lines+=("${line}"); done <<< "${output}"
  COLLECTED_VERSION="${lines[0]:-}"
  COLLECTED_GIT_SHA="${lines[1]:-}"
  COLLECTED_GIT_DIRTY="${lines[2]:-}"
  COLLECTED_DIGEST="${lines[4]:-}"
  COLLECTED_RELEASE_CHANNEL="${lines[3]:-preview}"
  local invalid=0
  if [[ ! "${COLLECTED_VERSION}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then invalid=1; fi
  if [[ ! "${COLLECTED_GIT_SHA}" =~ ^[0-9a-f]{40}$ ]]; then invalid=1; fi
  if [[ "${COLLECTED_GIT_DIRTY}" != "0" && "${COLLECTED_GIT_DIRTY}" != "1" ]]; then invalid=1; fi
  if [[ "${invalid}" -ne 0 ]]; then
    echo "[lucy-upgrade] FAIL: collected source values are invalid for ${repo_root}" >&2
    exit 1
  fi
}

export_source_revision() {
  collect_build_source "${ROOT}" build-source
  if [[ "${COLLECTED_VERSION}" != "${LUCY_VERSION}" ]]; then
    echo "[lucy-upgrade] FAIL: repo VERSION=${COLLECTED_VERSION} does not match LUCY_VERSION=${LUCY_VERSION}" >&2
    exit 1
  fi
  if [[ -n "${LUCY_GIT_SHA+x}" ]]; then
    if [[ ! "${LUCY_GIT_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then
      echo "[lucy-upgrade] FAIL: host LUCY_GIT_SHA must be 40 lowercase hex; got: ${LUCY_GIT_SHA:-<empty>}" >&2
      exit 1
    fi
    if [[ "${LUCY_GIT_SHA:-}" != "${COLLECTED_GIT_SHA}" ]]; then
      echo "[lucy-upgrade] FAIL: host LUCY_GIT_SHA=${LUCY_GIT_SHA:-} does not match source HEAD=${COLLECTED_GIT_SHA}" >&2
      exit 1
    fi
  fi
  if [[ -n "${LUCY_GIT_DIRTY+x}" ]]; then
    if [[ "${LUCY_GIT_DIRTY:-}" != "0" && "${LUCY_GIT_DIRTY:-}" != "1" ]]; then
      echo "[lucy-upgrade] FAIL: host LUCY_GIT_DIRTY must be the raw value 0 or 1; got: ${LUCY_GIT_DIRTY:-<empty>}" >&2
      exit 1
    fi
    if [[ "${LUCY_GIT_DIRTY:-}" != "${COLLECTED_GIT_DIRTY}" ]]; then
      echo "[lucy-upgrade] FAIL: host LUCY_GIT_DIRTY=${LUCY_GIT_DIRTY:-} does not match source status=${COLLECTED_GIT_DIRTY}" >&2
      exit 1
    fi
  fi
  export LUCY_GIT_SHA="${COLLECTED_GIT_SHA}"
  export LUCY_GIT_DIRTY="${COLLECTED_GIT_DIRTY}"
  export LUCY_RELEASE_CHANNEL="preview"
  EXPECTED_SOURCE_DIGEST="${COLLECTED_DIGEST}"
  EXPECTED_SOURCE_VERSION="${COLLECTED_VERSION}"
  EXPECTED_SOURCE_SHA="${COLLECTED_GIT_SHA}"
  EXPECTED_SOURCE_DIRTY="${COLLECTED_GIT_DIRTY}"
  echo "[lucy-upgrade] source revision ${LUCY_GIT_SHA} dirty=${LUCY_GIT_DIRTY} channel=${LUCY_RELEASE_CHANNEL}"
}

verify_source_unchanged_after_build() {
  collect_build_source "${ROOT}" source-recheck
  if [[ "${COLLECTED_DIGEST}" != "${EXPECTED_SOURCE_DIGEST}" \
        || "${COLLECTED_VERSION}" != "${EXPECTED_SOURCE_VERSION}" \
        || "${COLLECTED_GIT_SHA}" != "${EXPECTED_SOURCE_SHA}" \
        || "${COLLECTED_GIT_DIRTY}" != "${EXPECTED_SOURCE_DIRTY}" ]]; then
    echo "[lucy-upgrade] FAIL: source changed during build; recollect the source snapshot and rebuild" >&2
    exit 1
  fi
}

write_build_receipt() {
  BUILD_RECEIPT_PATH="${LOG_DIR}/build-receipt.json"
  run_step build-receipt 15 node "${ROOT}/scripts/release/lucy-build-receipt.mjs" \
    --out "${BUILD_RECEIPT_PATH}" \
    --entry upgrade \
    --identity-format schema1 \
    --image-ref "${IMAGE_REF}" \
    --image-id "${EXPECTED_IMAGE}" \
    --platform "${TARGETPLATFORM}" \
    --product-version "${LUCY_VERSION}" \
    --release-channel "${LUCY_RELEASE_CHANNEL}" \
    --git-sha "${LUCY_GIT_SHA}" \
    --git-dirty "${LUCY_GIT_DIRTY}"
}

verify_installed_identity() {
  if [[ "${SKIP_HEALTH}" -eq 1 ]]; then
    echo "[lucy-upgrade] install verification SKIPPED (--skip-health cannot record installation success)" >&2
    return 0
  fi
  local data_args=()
  local web_port="${LUCY_WEBUI_HOST_PORT:-}"
  if [[ "${VOLUME_KIND}" == "named" ]]; then
    data_args=(--data-volume "${VOLUME_FULL}")
  else
    data_args=(--data-bind "${VOLUME_BIND}")
  fi
  if is_demo; then
    web_port="${LUCY_DEMO_WEBUI_HOST_PORT:-55176}"
  else
    web_port="${web_port:-5174}"
  fi
  run_step install-verify 60 node "${ROOT}/scripts/upgrade/lucy-install-verify.mjs" \
    --image-ref "${IMAGE_REF}" \
    --container "${UPGRADED_CONTAINER}" \
    "${data_args[@]}" \
    --webui-url "http://127.0.0.1:${web_port}" \
    --receipt "${BUILD_RECEIPT_PATH}" \
    --expected-format schema1 \
    --product-version "${LUCY_VERSION}" \
    --release-channel "${LUCY_RELEASE_CHANNEL}" \
    --git-sha "${LUCY_GIT_SHA}" \
    --git-dirty "${LUCY_GIT_DIRTY}" \
    --out "${LOG_DIR}/install-verify.json"
}

# Local demo builds: prefer Tencent mirrors when unset, so a KTX cache miss
# does not burn 120s+ on registry.npmjs.org. Opt out:
#   LUCY_DEMO_BUILD_MIRRORS=0
#   NPM_REGISTRY=            # empty = Dockerfile official-first ladder
#   UV_INDEX_URL=            # empty = Dockerfile official-first ladder
apply_demo_build_defaults() {
  if ! printf '%s\n' "${COMPOSE_FILES[@]}" | grep -q 'deploy/compose/docker-compose.demo.yml'; then
    return 0
  fi
  if [[ "${LUCY_DEMO_BUILD_MIRRORS:-1}" == "0" ]]; then
    echo "[lucy-upgrade] demo build mirrors: disabled (LUCY_DEMO_BUILD_MIRRORS=0)"
    return 0
  fi
  if [[ -z "${NPM_REGISTRY+x}" ]]; then
    export NPM_REGISTRY="mirrors.cloud.tencent.com/npm"
    echo "[lucy-upgrade] demo NPM_REGISTRY default: ${NPM_REGISTRY}"
  elif [[ -z "${NPM_REGISTRY}" ]]; then
    echo "[lucy-upgrade] NPM_REGISTRY empty: using Dockerfile npm mirror ladder"
  else
    echo "[lucy-upgrade] NPM_REGISTRY=${NPM_REGISTRY}"
  fi
  if [[ -z "${UV_INDEX_URL+x}" ]]; then
    export UV_INDEX_URL="https://mirrors.cloud.tencent.com/pypi/simple/"
    echo "[lucy-upgrade] demo UV_INDEX_URL default: ${UV_INDEX_URL}"
  elif [[ -z "${UV_INDEX_URL}" ]]; then
    echo "[lucy-upgrade] UV_INDEX_URL empty: using Dockerfile pypi mirror ladder"
  else
    echo "[lucy-upgrade] UV_INDEX_URL=${UV_INDEX_URL}"
  fi
  export LUCY_GO_DOWNLOAD_BASE="${LUCY_GO_DOWNLOAD_BASE-https://mirrors.aliyun.com/golang}"
}

report_ktx_layer_status() {
  local log_file="$1"
  local status
  status="$(
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { pathToFileURL } from "node:url";
      const lib = await import(pathToFileURL(process.argv[1]).href);
      const log = readFileSync(process.argv[2], "utf8");
      process.stdout.write(lib.parseKtxInstallLayerStatus(log));
    ' "${ROOT}/scripts/upgrade/upgrade-lucy-lib.mjs" "${log_file}" 2>/dev/null || echo UNKNOWN
  )"
  echo "[lucy-upgrade] ktx install layer: ${status}"
}

build_and_up() {
  local build_log
  export_product_version
  export_source_revision
  apply_demo_build_defaults
  if printf '%s\n' "${COMPOSE_FILES[@]}" | grep -q 'deploy/compose/docker-compose.demo.yml'; then
    run_step demo-template-sync 20 bash "${ROOT}/scripts/demo/sync-demo-skills-template.sh"
  fi
  build_log="${LOG_DIR}/build.log"
  # Always build explicitly (with plain progress) so we can report KTX CACHED/MISS,
  # then recreate the container without a second build.
  if [[ "${NO_CACHE}" -eq 1 ]]; then
    BUILDKIT_PROGRESS=plain run_step build "${TIMEOUT_SECONDS}" "${COMPOSE[@]}" --progress plain build --no-cache "${SERVICE}"
  else
    BUILDKIT_PROGRESS=plain run_step build "${TIMEOUT_SECONDS}" "${COMPOSE[@]}" --progress plain build "${SERVICE}"
  fi
  verify_source_unchanged_after_build
  report_ktx_layer_status "${build_log}"
  EXPECTED_IMAGE="$(run_step image-id 10 docker image inspect "${IMAGE_REF}" --format '{{.Id}}')"
  write_build_receipt
  if is_demo; then
    # Refresh the one-shot service without forcing the existing database to restart.
    run_step demo-init 60 "${COMPOSE[@]}" up --no-build --no-deps --force-recreate \
      --exit-code-from lucy-data-init lucy-data-init
    local init_id init_result
    init_id="$(run_step init-id 10 "${COMPOSE[@]}" ps -aq lucy-data-init)"
    init_result="$(run_step init-identity 10 docker inspect --format '{{.Image}} {{.State.ExitCode}}' "$init_id")"
    if [[ "$init_result" != "$EXPECTED_IMAGE 0" ]]; then
      echo "[lucy-upgrade] demo init must complete with the built image" >&2
      return 1
    fi
  fi
  run_step recreate 60 "${COMPOSE[@]}" up -d --force-recreate --no-deps --no-build "${SERVICE}"
  UPGRADED_CONTAINER="$(run_step container-id 10 "${COMPOSE[@]}" ps -q "${SERVICE}")"
  [[ -n "${UPGRADED_CONTAINER}" ]] || { echo "error: upgraded container is missing" >&2; return 1; }
  run_step container-target 10 node "${ROOT}/scripts/upgrade/upgrade-lucy-cli.mjs" verify-container \
    --container "${UPGRADED_CONTAINER}" --image "${EXPECTED_IMAGE}" \
    --volume "${VOLUME_FULL}" --bind "${VOLUME_BIND}" --forbid-source-mounts "$(is_demo && echo 1 || echo 0)"
}

is_demo() {
  printf '%s\n' "${COMPOSE_FILES[@]}" | grep -q 'deploy/compose/docker-compose.demo.yml'
}

wait_for_health() {
  if [[ "${SKIP_HEALTH}" -eq 1 ]]; then
    return 0
  fi
  local web_port="${LUCY_WEBUI_HOST_PORT:-}"
  if printf '%s\n' "${COMPOSE_FILES[@]}" | grep -q demo; then
    web_port="${LUCY_DEMO_WEBUI_HOST_PORT:-55176}"
  else
    web_port="${web_port:-5174}"
  fi
  local url="http://127.0.0.1:${web_port}/api/health"
  echo "[lucy-upgrade] waiting for ${url}"
  run_step ready 125 node "${PROCESS_HELPER}" health --timeout-seconds 120 \
    --url "${url}" --container "${UPGRADED_CONTAINER}" --expected-image "${EXPECTED_IMAGE}"
}

# P1-78 is an explicit UAT option on the existing in-place Docker upgrade.
# Preserve the exact fixture volume and public endpoint across both phases.
run_mcp_perf_phase() {
  local phase="$1" lucy lucy_name db published port image instance
  lucy="$("${COMPOSE[@]}" ps -q "${SERVICE}")"
  db="$("${COMPOSE[@]}" ps -q demo-db)"
  published="$("${COMPOSE[@]}" port "${SERVICE}" 7879)"
  port="${published##*:}"
  if [[ -z "${lucy}" || -z "${db}" || ! "${port}" =~ ^[0-9]+$ ]]; then
    echo "[lucy-upgrade] mcp-perf: running Lucy, demo-db and the public MCP port are required" >&2
    return 2
  fi
  # The audit oracle accepts Compose service names, not container IDs.
  lucy_name="$(docker inspect -f '{{.Name}}' "${lucy}")"
  lucy_name="${lucy_name#/}"
  if [[ ! "${lucy_name}" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*-lucy-1$ ]]; then
    echo "[lucy-upgrade] mcp-perf: expected a Compose Lucy service name for the audit oracle" >&2
    return 2
  fi
  image="$(docker inspect -f '{{.Image}}' "${lucy}")"
  instance="$(docker volume inspect -f '{{.Name}}@{{.CreatedAt}}' "${VOLUME_FULL}")"
  UAT_LUCY_CONTAINER="${lucy}" UAT_DEMO_DB_CONTAINER="${db}" \
    node "${ROOT}/scripts/uat/check-uat-scale-baseline.mjs" --profile mcp-perf
  echo "[lucy-upgrade] mcp-perf: ${phase} evidence=${MCP_PERF_EVIDENCE}"
  UAT_LUCY_CONTAINER="${lucy_name}" UAT_DEMO_DB_CONTAINER="${db}" \
  LUCY_MCP_URL="http://127.0.0.1:${port}/mcp" MIP_SCALE_PROFILE_SATISFIED=1 \
    node "${ROOT}/scripts/e2e/run-mcp-inquiry-performance-formal.mjs" \
    --trigger "upgrade-${phase}" --instance-id "${instance}" --candidate-fingerprint "${image}" \
    --evidence-dir "${MCP_PERF_EVIDENCE}"
}

if [[ "${MCP_PERF}" -eq 1 ]]; then
  if [[ "${VOLUME_KIND}" != "named" ]]; then
    echo "[lucy-upgrade] mcp-perf: the isolated MCP-PERF stack requires its named fixture volume" >&2
    exit 2
  fi
  mkdir -p "${ROOT}/inbox"
  MCP_PERF_EVIDENCE="$(mktemp -d "${ROOT}/inbox/mip-upgrade.XXXXXX")"
  _lucy_perf_started="$(node -e 'process.stdout.write(String(Date.now()))')"
  _lucy_core_deadline="${LUCY_UPGRADE_DEADLINE_MS}"
  unset LUCY_UPGRADE_DEADLINE_MS
  run_mcp_perf_phase pre
  _lucy_perf_elapsed="$(( $(node -e 'process.stdout.write(String(Date.now()))') - _lucy_perf_started ))"
  UPGRADE_STARTED_MS="$((UPGRADE_STARTED_MS + _lucy_perf_elapsed))"
  export LUCY_UPGRADE_DEADLINE_MS="$((_lucy_core_deadline + _lucy_perf_elapsed))"
fi

BEFORE_SNAPSHOT=""
BEFORE_SNAPSHOT_CAPTURED=0
PRESERVE_CHECK_DONE=0
PRESERVE_STATUS=0

verify_preserved_state() {
  if [[ "${PRESERVE_CHECK_DONE}" -eq 1 || "${BEFORE_SNAPSHOT_CAPTURED}" -eq 0 ]]; then return "${PRESERVE_STATUS}"; fi
  PRESERVE_CHECK_DONE=1
  local after_snapshot
  if ! after_snapshot="$(snapshot_preserve_state)"; then
    echo "[lucy-upgrade] preserve snapshot failed; preservation is NOT verified" >&2
    PRESERVE_STATUS=1
    return 1
  fi
  if run_step preserve-verify 10 node "${ROOT}/scripts/upgrade/upgrade-lucy-cli.mjs" verify-snapshot \
    --before "${BEFORE_SNAPSHOT}" --after "${after_snapshot}"; then
    PRESERVE_STATUS=0
  else
    PRESERVE_STATUS=1
  fi
  return "${PRESERVE_STATUS}"
}

finish_upgrade() {
  local result=$? cleanup_deadline
  trap - EXIT INT TERM
  set +e
  if [[ "${PRESERVE_CHECK_DONE}" -eq 0 && "${BEFORE_SNAPSHOT_CAPTURED}" -eq 1 ]]; then
    cleanup_deadline="$(node -e 'process.stdout.write(String(Date.now() + 30_000))')"
    export LUCY_UPGRADE_DEADLINE_MS="${cleanup_deadline}"
    verify_preserved_state
    if [[ $? -ne 0 && "${result}" -eq 0 ]]; then result=1; fi
  fi
  echo "[lucy-upgrade] finished exit=${result} logs=${LOG_DIR}"
  exit "${result}"
}
trap finish_upgrade EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ "${FRESH}" -eq 0 && "${SKIP_PRESERVE_CHECK}" -eq 0 && "${VOLUME_KIND}" == "named" ]]; then
  BEFORE_SNAPSHOT="$(snapshot_preserve_state)"
  BEFORE_SNAPSHOT_CAPTURED=1
  if [[ -z "${BEFORE_SNAPSHOT}" ]]; then echo "[lucy-upgrade] baseline has no existing preserve markers"; fi
fi

maybe_backup_volume

if [[ "${FRESH}" -eq 1 ]]; then
  wipe_named_volume
fi

ensure_bootstrap_token
build_and_up
wait_for_health
# Preservation precedes compatibility/scale mutations and is also checked by
# the EXIT trap after build/recreate/health failure, under a separate 30s cap.
verify_preserved_state
verify_installed_identity
CORE_FINISHED_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
echo "[lucy-upgrade] core complete elapsed_ms=$((CORE_FINISHED_MS - UPGRADE_STARTED_MS))"
# Optional full suites have their own budgets; never let them bypass preserve.
unset LUCY_UPGRADE_DEADLINE_MS

# MCP upgrade-compatibility candidate hook (P1-53 Task 5；P1-87／REQ-030-108 Q3).
# Default ON after health. Explicit LUCY_MCP_COMPAT=0 → SKIPPED with loud stderr.
# Exit 3 = SKIPPED; exit 2 = BLOCKED (fail closed). Never invents PASS.
maybe_run_mcp_compat_candidate() {
  local hook_rc=0
  local demo_mcp_port
  local compat_flag="${LUCY_MCP_COMPAT-}"
  case "${compat_flag}" in
    0|false|FALSE|off|OFF|no|NO)
      echo "[lucy-upgrade] mcp-compat: SKIPPED (LUCY_MCP_COMPAT=0 explicit escape; re-enable with LUCY_MCP_COMPAT=1)" >&2
      return 0
      ;;
    "")
      export LUCY_MCP_COMPAT=1
      ;;
  esac
  if [[ -z "${LUCY_MCP_URL:-}" ]]; then
    if printf '%s\n' "${COMPOSE_FILES[@]}" | grep -q demo; then
      demo_mcp_port="${LUCY_DEMO_PROXY_HOST_PORT:-57881}"
      export LUCY_MCP_URL="${LUCY_MCP_URL:-http://127.0.0.1:${demo_mcp_port}/mcp}"
    fi
  fi
  export LUCY_MCP_COMPAT_LANE="${LUCY_MCP_COMPAT_LANE:-compose}"
  # The suite may apply/restore fixtures. Recheck after it as well, including
  # its nonzero exit path, rather than treating the pre-suite check as final.
  PRESERVE_CHECK_DONE=0
  set +e
  run_step compatibility 1800 bash "${ROOT}/scripts/e2e/mcp-compatibility-hook.sh" run --lane "${LUCY_MCP_COMPAT_LANE}"
  hook_rc=$?
  set -e
  if [[ "${hook_rc}" -ne 0 && "${hook_rc}" -ne 3 ]]; then
    echo "[lucy-upgrade] mcp-compat: blocked/failed (exit ${hook_rc}); health alone is not compatibility PASS" >&2
    exit "${hook_rc}"
  fi
  export LUCY_UPGRADE_DEADLINE_MS="$(node -e 'process.stdout.write(String(Date.now() + 30_000))')"
  verify_preserved_state
  unset LUCY_UPGRADE_DEADLINE_MS
  if [[ "${hook_rc}" -eq 3 ]]; then
    echo "[lucy-upgrade] mcp-compat: SKIPPED (hook reported flag off)" >&2
    return 0
  fi
  echo "[lucy-upgrade] mcp-compat: candidate hook finished"
}

maybe_run_mcp_compat_candidate

if [[ "${MCP_PERF}" -eq 1 ]]; then
  run_mcp_perf_phase post
fi

# Optional UAT scale baseline (docs/qa/uat/scale-baseline.md). Default off —
# lean demo template stays the default seed. Idempotent via ensure script.
maybe_ensure_scale_baseline() {
  if [[ "${SCALE}" -ne 1 ]]; then
    return 0
  fi
  if [[ "${SKIP_HEALTH}" -eq 1 ]]; then
    echo "[lucy-upgrade] scale: skipped (--skip-health; ensure needs a healthy stack)" >&2
    return 0
  fi
  local lucy_container db_container
  lucy_container="$("${COMPOSE[@]}" ps -q "${SERVICE}" 2>/dev/null | head -n 1 || true)"
  if [[ -n "${lucy_container}" ]]; then
    lucy_container="$(docker inspect -f '{{.Name}}' "${lucy_container}" 2>/dev/null | sed 's#^/##')"
  fi
  lucy_container="${UAT_LUCY_CONTAINER:-${lucy_container:-compose-lucy-1}}"
  db_container="${UAT_DEMO_DB_CONTAINER:-}"
  if [[ -z "${db_container}" ]]; then
    db_container="$("${COMPOSE[@]}" ps -q demo-db 2>/dev/null | head -n 1 || true)"
    if [[ -n "${db_container}" ]]; then
      db_container="$(docker inspect -f '{{.Name}}' "${db_container}" 2>/dev/null | sed 's#^/##')"
    fi
  fi
  db_container="${db_container:-compose-demo-db-1}"
  echo "[lucy-upgrade] scale: ensuring baseline (lucy=${lucy_container} db=${db_container})"
  UAT_LUCY_CONTAINER="${lucy_container}" \
    UAT_DEMO_DB_CONTAINER="${db_container}" \
    run_step scale 1800 node "${ROOT}/scripts/uat/ensure-scale-baseline.mjs"
}

maybe_ensure_scale_baseline

if [[ "$SKIP_HEALTH" -eq 1 ]]; then
  echo "[lucy-upgrade] health and installation unverified" >&2
  exit 0
fi
if [[ "${VOLUME_KIND}" == "named" ]]; then
  echo "[lucy-upgrade] ok volume=${VOLUME_FULL} preserved=$([[ "${FRESH}" -eq 1 ]] && echo false || echo true) scale=$([[ "${SCALE}" -eq 1 ]] && echo on || echo off)"
else
  echo "[lucy-upgrade] ok bind_mount=${VOLUME_BIND} preserved=$([[ "${FRESH}" -eq 1 ]] && echo false || echo true) scale=$([[ "${SCALE}" -eq 1 ]] && echo on || echo off)"
fi
