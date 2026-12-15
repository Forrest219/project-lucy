#!/usr/bin/env bash
# G8 — image-only K8s upgrade contract gates (no Helm dependency).
# See docs/runbooks/customer-amd64-image-build-checklist.md
set -Eeuo pipefail

IMAGE="${1:-}"
KTX_VERSION="${KTX_VERSION:-0.16.0}"

usage() {
  cat <<'EOF'
Usage: bash scripts/gates/g8-image-k8s-contract-gate.sh <image-tag>

Verifies customer image K8s contract:
  G8-1  empty volume seed creates /data/lucy/.git (entrypoint authority)
  G8-2  process runs as UID/GID 10001
  G8-3  runtime path under /home/lucy/.ktx (not /root)
EOF
}

[[ -n "${IMAGE}" ]] || { usage >&2; exit 2; }
command -v docker >/dev/null 2>&1 || { echo "FAIL: docker required" >&2; exit 1; }

KTX_RUNTIME_PYTHON="/home/lucy/.ktx/runtime/${KTX_VERSION}/.venv/bin/python"

echo "[g8-image-gate] G8-1 empty volume git init (entrypoint)"
G8_VOL="$(mktemp -d)"
# The container runs as UID 10001 and creates nested directories owned by that
# uid. The host runner cannot delete those nested files, so clean up through a
# short-lived root container and never let cleanup failure mask the gate result.
chmod 0777 "${G8_VOL}"
cleanup_g8_volume() {
  if [[ -n "${G8_VOL:-}" && -d "${G8_VOL}" ]]; then
    docker run --rm --platform linux/amd64 --user 0:0 \
      -v "${G8_VOL}:/data/lucy" \
      --entrypoint /bin/sh "${IMAGE}" \
      -c 'rm -rf /data/lucy/* /data/lucy/.[!.]*' >/dev/null 2>&1 || true
    rm -rf "${G8_VOL}" >/dev/null 2>&1 || true
  fi
}
trap cleanup_g8_volume EXIT
docker run --rm --platform linux/amd64 \
  -e LUCY_ENTRYPOINT_SEED_ONLY=1 \
  -e LUCY_ALLOW_PLACEHOLDER_KTX=1 \
  -v "${G8_VOL}:/data/lucy" \
  "${IMAGE}" >/dev/null
[[ -d "${G8_VOL}/.git" ]] || {
  echo "FAIL G8-1: /data/lucy/.git was not created on empty volume" >&2
  cleanup_g8_volume
  exit 1
}
cleanup_g8_volume
echo "  ok entrypoint created .git"

echo "[g8-image-gate] G8-2 non-root UID 10001"
docker run --rm --platform linux/amd64 --entrypoint /bin/sh "${IMAGE}" -c \
  'test "$(id -u)" -eq 10001 && test "$(id -g)" -eq 10001' || {
  echo "FAIL G8-2: container must run as UID/GID 10001" >&2
  exit 1
}
echo "  ok uid/gid 10001"

echo "[g8-image-gate] G8-3 runtime path under /home/lucy (not /root)"
docker run --rm --platform linux/amd64 --entrypoint /bin/sh "${IMAGE}" -c "
  test -x ${KTX_RUNTIME_PYTHON}
  ! test -e /root/.ktx/runtime/${KTX_VERSION}/.venv/bin/python
" || {
  echo "FAIL G8-3: expected runtime at ${KTX_RUNTIME_PYTHON}, not /root/.ktx" >&2
  exit 1
}
echo "  ok runtime under /home/lucy"

echo "[g8-image-gate] OK"
