#!/usr/bin/env bash
# CI: H3 real N-1 → N in-place upgrade + H4 rollback on a disposable kind cluster.
#
# Builds N-1 image+chart from deploy/k8s/gate/n1-baseline.txt (or K8S_GATE_N1_REF)
# and N from the current checkout. Asserts different image config IDs.
#
# Environment:
#   KTX_VERSION              bundled KTX npm version (default: 0.16.0)
#   K8S_GATE_N1_REF          override N-1 git ref (default: n1-baseline.txt)
#   K8S_KIND_CLUSTER_NAME    kind cluster name (default: lucy-h3-gate-ci)
#   K8S_GATE_NAMESPACE       target namespace prefix (default: lucy-gate)
#   K8S_GATE_RELEASE         helm release name (default: lucy)
#   K8S_GATE_IMAGE_REPO      local image repo (default: project-lucy)
#   K8S_GATE_IMAGE_N1_TAG    N-1 tag (default: ci-n-1)
#   K8S_GATE_IMAGE_N_TAG     upgrade target tag (default: ci-n)
#   K8S_GATE_TIMEOUT         helm --wait timeout (default: 20m)
#   K8S_GATE_SKIP_BUILD=1    skip docker build (images must already exist and differ)
#   K8S_GATE_SKIP_H4=1       skip H4 rollback inside upgrade gate
#   K8S_GATE_KEEP_CLUSTER=1  do not delete kind cluster on exit
#   K8S_GATE_PARALLEL=1     daily CI only: overlap the two isolated default fixtures
#   K8S_GATE_PIPELINE=1     overlap cluster + N-1 import with the daily N build
#   K8S_GATE_N1_CACHE       optional exact-match Docker archive for the pipeline
#   K8S_GATE_FIXTURES        space-separated: "uid0 uid10001" (default both)
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=scripts/gates/k8s-gate-lib.sh
source "${ROOT}/scripts/gates/k8s-gate-lib.sh"

CHART_N="${ROOT}/deploy/k8s/helm/lucy"
VALUES_CI="${ROOT}/deploy/k8s/gate/values.gate-ci.yaml"
VALUES_CI_N1_PROBES="${ROOT}/deploy/k8s/gate/values.gate-ci-n1-probes.yaml"
BASELINE_FILE="${ROOT}/deploy/k8s/gate/n1-baseline.txt"

CLUSTER_NAME="${K8S_KIND_CLUSTER_NAME:-lucy-h3-gate-ci}"
NAMESPACE_PREFIX="${K8S_GATE_NAMESPACE:-lucy-gate}"
RELEASE="${K8S_GATE_RELEASE:-lucy}"
IMAGE_REPO="${K8S_GATE_IMAGE_REPO:-project-lucy}"
IMAGE_N1_TAG="${K8S_GATE_IMAGE_N1_TAG:-ci-n-1}"
IMAGE_N_TAG="${K8S_GATE_IMAGE_N_TAG:-ci-n}"
KTX_VERSION="${KTX_VERSION:-0.16.0}"
TIMEOUT="${K8S_GATE_TIMEOUT:-20m}"
SKIP_BUILD="${K8S_GATE_SKIP_BUILD:-0}"
SKIP_H4="${K8S_GATE_SKIP_H4:-0}"
KEEP_CLUSTER="${K8S_GATE_KEEP_CLUSTER:-0}"
FIXTURES="${K8S_GATE_FIXTURES:-uid0 uid10001}"

PARALLEL=0
if [[ "${K8S_GATE_PARALLEL:-0}" == 1 && "$FIXTURES" == "uid0 uid10001" &&
      "${LUCY_MCP_COMPAT:-0}" != 1 && "$SKIP_H4" == 0 ]]; then
  PARALLEL=1
fi

prepare_pid=""
create_cluster() {
  if kind get clusters 2>/dev/null | grep -qx "${CLUSTER_NAME}"; then
    log "recycling existing kind cluster ${CLUSTER_NAME}"
    kind delete cluster --name "${CLUSTER_NAME}"
  fi
  log "creating kind cluster ${CLUSTER_NAME}"
  kind create cluster --name "${CLUSTER_NAME}" --wait 300s
}

# The old baseline predates VERSION. Check the actual clean tree first, then
# the cache's input label, platform and the archive's loaded image identity.
restore_baseline() {
  local archive="$1" image="$2" expected="$3" actual id
  [[ -n "$archive" && -s "$archive" ]] || return 1
  docker load -i "$archive" || return 1
  actual="$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "io.lucy.ci.baseline"}}')" || return 1
  [[ "$actual" == "linux/amd64 $expected" ]] || return 1
  id="$(docker image inspect "$image" --format '{{.Id}}')" || return 1
  [[ -n "$id" ]] || return 1
  python3 -B "$ROOT/scripts/deploy/image_identity.py" --archive "$archive" --docker-id "$id" >/dev/null
}

N1_WORKTREE=""
EVIDENCE_ROOT=""
UPGRADE_VALUES=""

usage() {
  cat <<'EOF'
Usage: bash scripts/gates/k8s-kind-h3-gate.sh

Runs real N-1→N H3/H4 on a disposable kind cluster. Requires docker, kind,
kubectl, helm, and git.
EOF
}

# On failure, dump cluster state into the evidence dir BEFORE the cluster is deleted.
# Without this a helm --wait timeout leaves no trace of why the pod never became ready.
collect_failure_diagnostics() {
  local out="${EVIDENCE_ROOT:-}/failure-diagnostics"
  [[ -n "${EVIDENCE_ROOT:-}" ]] || return 0
  kubectl cluster-info >/dev/null 2>&1 || return 0
  mkdir -p "${out}"
  log "gate failed: collecting cluster diagnostics into ${out}"
  kubectl get pods,pvc,events -A -o wide >"${out}/cluster-state.txt" 2>&1 || true
  local ns pod
  for ns in $(kubectl get ns -o name 2>/dev/null | sed 's|namespace/||' | grep "^${NAMESPACE_PREFIX:-lucy-gate}" || true); do
    kubectl -n "${ns}" describe pods >"${out}/${ns}-describe-pods.txt" 2>&1 || true
    kubectl -n "${ns}" get events --sort-by=.lastTimestamp >"${out}/${ns}-events.txt" 2>&1 || true
    for pod in $(kubectl -n "${ns}" get pods -o name 2>/dev/null || true); do
      pod="${pod#pod/}"
      kubectl -n "${ns}" logs "${pod}" --all-containers --tail=500 >"${out}/${ns}-${pod}.log" 2>&1 || true
      kubectl -n "${ns}" logs "${pod}" --all-containers --previous --tail=500 >"${out}/${ns}-${pod}.previous.log" 2>&1 || true
    done
  done
}

cleanup() {
  local rc=$?
  # A foreground build can fail while the background import is still writing.
  if [[ -n "$prepare_pid" ]]; then wait "$prepare_pid" || true; fi
  if [[ "${rc}" -ne 0 ]]; then collect_failure_diagnostics || true; fi
  if [[ -n "${UPGRADE_VALUES}" && -f "${UPGRADE_VALUES}" ]]; then
    rm -f "${UPGRADE_VALUES}"
  fi
  if [[ -n "${N1_WORKTREE}" && -d "${N1_WORKTREE}" ]]; then
    git -C "${ROOT}" worktree remove --force "${N1_WORKTREE}" >/dev/null 2>&1 || \
      rm -rf "${N1_WORKTREE}"
  fi
  if [[ "${KEEP_CLUSTER}" == "1" ]]; then
    log "K8S_GATE_KEEP_CLUSTER=1 — leaving kind cluster ${CLUSTER_NAME}"
    return 0
  fi
  log "deleting kind cluster ${CLUSTER_NAME}"
  kind delete cluster --name "${CLUSTER_NAME}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    *) fail "unknown argument: $1 (see --help)" ;;
  esac
done

require_cmd docker
require_cmd kind
require_cmd kubectl
require_cmd helm
require_cmd git
require_cmd node

read_tree_source() {
  local repo_root="$1" output line
  local lines=()
  if ! output="$(node "${ROOT}/scripts/release/lucy-build-revision.mjs" --print-build-source --repo-root "${repo_root}")"; then
    return 1
  fi
  while IFS= read -r line; do lines+=("${line}"); done <<< "${output}"
  TREE_VERSION="${lines[0]:-}"
  TREE_SHA="${lines[1]:-}"
  TREE_DIRTY="${lines[2]:-}"
  [[ "${TREE_VERSION}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || return 1
  [[ "${TREE_SHA}" =~ ^[0-9a-f]{40}$ ]] || return 1
  [[ "${TREE_DIRTY}" == "0" || "${TREE_DIRTY}" == "1" ]] || return 1
  return 0
}

capture_tree_source() {
  local repo_root="$1" label="$2"
  # The UID-10001 baseline predates VERSION. Only this exact, clean N-1
  # may report unknown in refs.txt. Never supply a synthetic image version.
  if [[ "${repo_root}" == "${N1_WORKTREE}" && "${N1_REF}" == "3c4d06719bbc7803f81f861466da1b98fa45b4db" ]]; then
    local changes
    TREE_SHA="$(git -C "${repo_root}" rev-parse --verify HEAD)" || fail "cannot read ${label} HEAD"
    [[ "${TREE_SHA}" == "${N1_REF}" ]] || fail "${label} HEAD differs from pinned baseline"
    changes="$(git -C "${repo_root}" status --porcelain --untracked-files=all)" || fail "cannot read ${label} status"
    [[ -z "${changes}" && ! -e "${repo_root}/VERSION" && ! -L "${repo_root}/VERSION" ]] || fail "unexpected changes in ${label}"
    TREE_VERSION=unknown
    TREE_DIRTY=0
    return 0
  fi
  read_tree_source "${repo_root}" || fail "cannot collect VERSION/git state from ${label} (${repo_root}); refusing build"
}

[[ -f "${VALUES_CI}" ]] || fail "missing CI values: ${VALUES_CI}"
[[ -f "${VALUES_CI_N1_PROBES}" ]] || fail "missing N-1 probe overlay: ${VALUES_CI_N1_PROBES}"
[[ -f "${BASELINE_FILE}" ]] || fail "missing N-1 baseline file: ${BASELINE_FILE}"

N1_REF="${K8S_GATE_N1_REF:-}"
if [[ -z "${N1_REF}" ]]; then
  N1_REF="$(awk 'NF && $1 !~ /^#/ {print $1; exit}' "${BASELINE_FILE}")"
fi
N_REF="$(git -C "${ROOT}" rev-parse HEAD)"
[[ -n "${N1_REF}" ]] || fail "empty N-1 ref"
[[ "${N1_REF}" != "${N_REF}" ]] || fail "N-1 ref must differ from HEAD (${N_REF})"

EVIDENCE_ROOT="${ROOT}/inbox/k8s-h3-evidence-$(date +%Y%m%d-%H%M%S)"
mkdir -p "${EVIDENCE_ROOT}"
{
  printf 'n1_ref=%s\n' "${N1_REF}"
  printf 'n_ref=%s\n' "${N_REF}"
  printf 'ktx_version=%s\n' "${KTX_VERSION}"
} > "${EVIDENCE_ROOT}/refs.txt"
log "evidence dir ${EVIDENCE_ROOT}"

if [[ "${SKIP_BUILD}" != "1" ]]; then
  N1_WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/lucy-n1-wt.XXXXXX")"
  log "creating N-1 worktree at ${N1_REF} → ${N1_WORKTREE}"
  git -C "${ROOT}" worktree add --detach "${N1_WORKTREE}" "${N1_REF}"

  N1_CHART="${N1_WORKTREE}/deploy/k8s/helm/lucy"
  [[ -d "${N1_CHART}" ]] || fail "N-1 chart missing at ${N1_CHART}"

  capture_tree_source "${N1_WORKTREE}" "N-1"
  N1_VERSION="${TREE_VERSION}"
  N1_SHA="${TREE_SHA}"
  N1_DIRTY="${TREE_DIRTY}"

  N1_BUILD_ARGS=(
    --build-arg "KTX_VERSION=${KTX_VERSION}"
    --build-arg "TARGETPLATFORM=linux/amd64"
    --build-arg "TARGETARCH=amd64"
    --build-arg "LUCY_GATE_BUILD_ID=n1-${N1_REF}"
  )
  # Old-format baseline keeps its original build call (no fabricated identity).
  # Once N-1 itself adopts the new identity format, pass explicit inputs too.
  if grep -qE 'LUCY_RELEASE_CHANNEL|write-build-identity|io\.lucy\.build\.schema' "${N1_WORKTREE}/Dockerfile"; then
    [[ "${N1_VERSION}" != unknown ]] || fail "new-format N-1 requires VERSION"
    N1_BUILD_ARGS+=(
      --build-arg "LUCY_VERSION=${N1_VERSION}"
      --build-arg "LUCY_RELEASE_CHANNEL=preview"
      --build-arg "LUCY_GIT_SHA=${N1_SHA}"
      --build-arg "LUCY_GIT_DIRTY=${N1_DIRTY}"
    )
  fi

  pipeline=0
  cached=""
  build_args=(--build-arg "KTX_VERSION=${KTX_VERSION}")
  if [[ "$PARALLEL" == 1 && "${K8S_GATE_PIPELINE:-0}" == 1 && "$N1_DIRTY" == 0 && "$N1_SHA" == "$N1_REF" ]]; then
    pipeline=1
    identity="$N1_SHA-$KTX_VERSION"
    N1_BUILD_ARGS+=(--label "io.lucy.ci.baseline=$identity" --build-arg BUILDKIT_INLINE_CACHE=1)
    if restore_baseline "${K8S_GATE_N1_CACHE:-}" "$IMAGE_REPO:$IMAGE_N1_TAG" "$identity"; then
      cached="$K8S_GATE_N1_CACHE"
      build_args+=(--cache-from "$IMAGE_REPO:$IMAGE_N1_TAG")
      log "verified N-1 cache $identity"
    fi
  fi
  if [[ -z "$cached" ]]; then
    log "building N-1 image from ${N1_REF} (${N1_SHA}, version ${N1_VERSION}, dirty ${N1_DIRTY}) → ${IMAGE_REPO}:${IMAGE_N1_TAG}"
    docker build "${N1_BUILD_ARGS[@]}" -t "${IMAGE_REPO}:${IMAGE_N1_TAG}" "${N1_WORKTREE}"
  fi
  if [[ "$pipeline" == 1 ]]; then
    (
      create_cluster
      log "loading N-1 into kind"
      if [[ -n "$cached" ]]; then
        kind load image-archive "$cached" --name "$CLUSTER_NAME"
      else
        kind load docker-image "$IMAGE_REPO:$IMAGE_N1_TAG" --name "$CLUSTER_NAME"
      fi
      log "N-1 ready in kind"
    ) &
    prepare_pid=$!
  fi

  log "building N image from ${N_REF} → ${IMAGE_REPO}:${IMAGE_N_TAG}"
  capture_tree_source "${ROOT}" "N"
  N_VERSION="${TREE_VERSION}"
  N_SHA="${TREE_SHA}"
  N_DIRTY="${TREE_DIRTY}"
  docker build "${build_args[@]}" \
    --build-arg "TARGETPLATFORM=linux/amd64" \
    --build-arg "TARGETARCH=amd64" \
    --build-arg "LUCY_GATE_BUILD_ID=n-${N_REF}" \
    --build-arg "LUCY_VERSION=${N_VERSION}" \
    --build-arg "LUCY_RELEASE_CHANNEL=preview" \
    --build-arg "LUCY_GIT_SHA=${N_SHA}" \
    --build-arg "LUCY_GIT_DIRTY=${N_DIRTY}" \
    -t "${IMAGE_REPO}:${IMAGE_N_TAG}" \
    "${ROOT}"

  # Reject source drift during either build: identity must describe the snapshot
  # that was actually built, otherwise the caller must recollect and rebuild.
  capture_tree_source "${N1_WORKTREE}" "N-1 recheck"
  [[ "${TREE_VERSION}" == "${N1_VERSION}" && "${TREE_SHA}" == "${N1_SHA}" && "${TREE_DIRTY}" == "${N1_DIRTY}" ]] || \
    fail "N-1 source changed during build; recollect and rebuild"
  capture_tree_source "${ROOT}" "N recheck"
  [[ "${TREE_VERSION}" == "${N_VERSION}" && "${TREE_SHA}" == "${N_SHA}" && "${TREE_DIRTY}" == "${N_DIRTY}" ]] || \
    fail "N source changed during build; recollect and rebuild"
  printf 'n1_version=%s\nn1_git_sha=%s\nn1_git_dirty=%s\nn_version=%s\nn_git_sha=%s\nn_git_dirty=%s\n' \
    "${N1_VERSION}" "${N1_SHA}" "${N1_DIRTY}" "${N_VERSION}" "${N_SHA}" "${N_DIRTY}" \
    >> "${EVIDENCE_ROOT}/refs.txt"
else
  log "K8S_GATE_SKIP_BUILD=1 — using existing local image tags"
  docker image inspect "${IMAGE_REPO}:${IMAGE_N1_TAG}" >/dev/null 2>&1 || \
    fail "image not found: ${IMAGE_REPO}:${IMAGE_N1_TAG}"
  docker image inspect "${IMAGE_REPO}:${IMAGE_N_TAG}" >/dev/null 2>&1 || \
    fail "image not found: ${IMAGE_REPO}:${IMAGE_N_TAG}"
  if [[ -n "${K8S_GATE_N1_CHART:-}" ]]; then
    N1_CHART="${K8S_GATE_N1_CHART}"
  else
    N1_WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/lucy-n1-wt.XXXXXX")"
    log "creating N-1 chart worktree at ${N1_REF} → ${N1_WORKTREE}"
    git -C "${ROOT}" worktree add --detach "${N1_WORKTREE}" "${N1_REF}"
    N1_CHART="${N1_WORKTREE}/deploy/k8s/helm/lucy"
  fi
  [[ -d "${N1_CHART}" ]] || fail "N-1 chart missing at ${N1_CHART}"
fi

# Offline delivery supplies both verified archives. The local Docker ID can
# identify the manifest or index on containerd-backed runners.
image_config_id() {
  local runtime_id
  runtime_id="$(docker image inspect "$1" --format '{{.Id}}')" || return
  [[ -n "$runtime_id" ]] || return 1
  if [[ -n "$2" ]]; then
    python3 -B "${ROOT}/scripts/deploy/image_identity.py" --archive "$2" --docker-id "$runtime_id" | jq -er .configId
  else
    printf '%s\n' "$runtime_id"
  fi
}
N1_CONFIG_ID="$(image_config_id "${IMAGE_REPO}:${IMAGE_N1_TAG}" "${K8S_GATE_N1_IMAGE_ARCHIVE:-}")"
N_CONFIG_ID="$(image_config_id "${IMAGE_REPO}:${IMAGE_N_TAG}" "${K8S_GATE_N_IMAGE_ARCHIVE:-}")"
printf 'n1_config_id=%s\nn_config_id=%s\n' "${N1_CONFIG_ID}" "${N_CONFIG_ID}" \
  > "${EVIDENCE_ROOT}/image-config-ids.txt"
[[ "${N1_CONFIG_ID}" != "${N_CONFIG_ID}" ]] || \
  fail "N-1 and N image config IDs must differ (got ${N1_CONFIG_ID})"
log "N-1 config ID ${N1_CONFIG_ID}"
log "N   config ID ${N_CONFIG_ID}"

N1_CHART_VERSION="unknown"
N_CHART_VERSION="unknown"
if [[ -f "${N1_CHART}/Chart.yaml" ]]; then
  N1_CHART_VERSION="$(awk '/^version:/{print $2; exit}' "${N1_CHART}/Chart.yaml")"
fi
if [[ -f "${CHART_N}/Chart.yaml" ]]; then
  N_CHART_VERSION="$(awk '/^version:/{print $2; exit}' "${CHART_N}/Chart.yaml")"
fi
printf 'n1_chart=%s\nn_chart=%s\n' "${N1_CHART_VERSION}" "${N_CHART_VERSION}" \
  >> "${EVIDENCE_ROOT}/refs.txt"

if [[ -n "$prepare_pid" ]]; then
  # No fixture may start until both imports have succeeded.
  wait "$prepare_pid" || { prepare_pid=""; fail "kind cluster or N-1 import failed"; }
  prepare_pid=""
  log "loading N into kind"
  kind load docker-image "$IMAGE_REPO:$IMAGE_N_TAG" --name "$CLUSTER_NAME"
else
  create_cluster
  log "loading images into kind"
  if [[ "$PARALLEL" == 1 ]]; then
    kind load docker-image "$IMAGE_REPO:$IMAGE_N1_TAG" "$IMAGE_REPO:$IMAGE_N_TAG" --name "$CLUSTER_NAME"
  else
    kind load docker-image "$IMAGE_REPO:$IMAGE_N1_TAG" --name "$CLUSTER_NAME"
    kind load docker-image "$IMAGE_REPO:$IMAGE_N_TAG" --name "$CLUSTER_NAME"
  fi
fi

run_fixture() {
  local fixture="$1"
  local ns="${NAMESPACE_PREFIX}-${fixture}"
  local evidence="${EVIDENCE_ROOT}/${fixture}"
  mkdir -p "${evidence}"

  log "=== fixture ${fixture} namespace=${ns} ==="
  kubectl delete namespace "${ns}" --ignore-not-found --wait=true >/dev/null 2>&1 || true
  kubectl create namespace "${ns}"

  log "H3-prep: helm install N-1 (${IMAGE_N1_TAG}) with chart ${N1_CHART_VERSION}"
  if ! helm upgrade --install "${RELEASE}" "${N1_CHART}" \
    --namespace "${ns}" \
    -f "${VALUES_CI}" \
    -f "${VALUES_CI_N1_PROBES}" \
    --set "image.tag=${IMAGE_N1_TAG}" \
    --wait \
    --timeout "${TIMEOUT}"; then
    log "N-1 helm install failed — dumping pod/events for ${ns}"
    kubectl -n "${ns}" get pods,pvc,events -o wide >"${evidence}/n1-install-dump.txt" 2>&1 || true
    kubectl -n "${ns}" describe pods >>"${evidence}/n1-install-dump.txt" 2>&1 || true
    kubectl -n "${ns}" logs -l "app.kubernetes.io/instance=${RELEASE}" --tail=200 \
      >>"${evidence}/n1-install-dump.txt" 2>&1 || true
    cat "${evidence}/n1-install-dump.txt" >&2 || true
    fail "N-1 helm install did not become Ready (see ${evidence}/n1-install-dump.txt)"
  fi

  wait_for_pod_ready "${ns}" "${RELEASE}" 900

  UPGRADE_VALUES="$(mktemp)"
  sed "s/tag: \"ci-n-1\"/tag: \"${IMAGE_N_TAG}\"/" "${VALUES_CI}" >"${UPGRADE_VALUES}"

  local fixture_uid=""
  case "${fixture}" in
    uid0) fixture_uid=0 ;;
    uid10001) fixture_uid=10001 ;;
    *) fail "unknown fixture: ${fixture}" ;;
  esac

  local upgrade_args=(
    --namespace "${ns}"
    --release "${RELEASE}"
    --chart "${CHART_N}"
    -f "${UPGRADE_VALUES}"
    --evidence-dir "${evidence}"
    --fixture-uid "${fixture_uid}"
  )
  if [[ "${SKIP_H4}" != "1" ]]; then
    upgrade_args+=(--test-rollback)
  fi

  log "H3/H4: in-place upgrade gate (target tag ${IMAGE_N_TAG}, fixture UID ${fixture_uid})"
  bash "${ROOT}/scripts/gates/k8s-upgrade-gate.sh" \
    --timeout "${TIMEOUT}" \
    "${upgrade_args[@]}"

  rm -f "${UPGRADE_VALUES}"
  UPGRADE_VALUES=""
  log "fixture ${fixture} OK"
}

if [[ "$PARALLEL" == 1 ]]; then
  # Do not call run_fixture in an if/|| context: Bash would mask errexit
  # inside it. Each child owns only its temporary values file.
  pids=()
  for fixture in uid0 uid10001; do
    (
      trap 'if [[ -n "$UPGRADE_VALUES" ]]; then rm -f "$UPGRADE_VALUES"; fi' EXIT
      run_fixture "$fixture"
    ) &
    pids+=("$!")
  done
  # Drain both children before diagnostics, worktree or cluster cleanup.
  failed=0
  for pid in "${pids[@]}"; do
    wait "$pid" || failed=1
  done
  [[ "$failed" == 0 ]] || fail "one or more H3/H4 fixtures failed"
  for fixture in uid0 uid10001; do
    for stage in pre target rollback; do
      [[ -s "$EVIDENCE_ROOT/$fixture/imageid-$stage.txt" ]] || fail "missing $fixture $stage evidence"
    done
  done
else
  for fixture in $FIXTURES; do
    run_fixture "$fixture"
  done
fi

log "kind H3/H4 gate OK (evidence: ${EVIDENCE_ROOT})"
