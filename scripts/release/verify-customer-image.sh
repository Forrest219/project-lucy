#!/usr/bin/env bash
# Same G1-G4e/G8 at build time and after restoring the sealed image.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
IMAGE="${1:?image}"
LUCY_VERSION="${2:?version}"
KTX_VERSION="${3:?ktx}"
GIT_FULL="${4:?commit}"
LUCY_GIT_DIRTY="${5:-0}"
[[ "$GIT_FULL" =~ ^[0-9a-f]{40}$ && "$KTX_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
[[ "$LUCY_GIT_DIRTY" == "0" ]] || {
  echo "FAIL: controlled customer image requires clean source (GIT_DIRTY=${LUCY_GIT_DIRTY})" >&2
  exit 1
}

echo "[build-customer-amd64] gate G1 metadata"
meta="$(docker image inspect "$IMAGE" --format '{{.Os}}/{{.Architecture}}')"
[[ "$meta" == "linux/amd64" ]] || { echo "FAIL G1: metadata=${meta}"; exit 1; }
echo "  ok ${meta}"

echo "[build-customer-amd64] gate G2 ELF (node + tini)"
bash scripts/release/assert-image-elf-arch.sh "$IMAGE" amd64

echo "[build-customer-amd64] gate G3 runtime smoke (entrypoint path)"
docker run --rm --platform linux/amd64 --entrypoint /bin/sh "$IMAGE" -c 'echo ok' >/dev/null
echo "  ok docker run sh"

echo "[build-customer-amd64] gate G4 ktx --version"
ver="$(docker run --rm --platform linux/amd64 --entrypoint ktx "$IMAGE" --version)"
echo "  ${ver}"
echo "$ver" | grep -q "${KTX_VERSION}" || {
  echo "FAIL G4: expected ktx version ${KTX_VERSION}, got: ${ver}" >&2
  exit 1
}

KTX_RUNTIME_PYTHON="/home/lucy/.ktx/runtime/${KTX_VERSION}/.venv/bin/python"

# G4b: KTX Python runtime must be baked in. Customer intranet cannot download uv.
echo "[build-customer-amd64] gate G4b-1 baked Python runtime"
docker run --rm --platform linux/amd64 --entrypoint /bin/sh "$IMAGE" -c "
  test -x ${KTX_RUNTIME_PYTHON}
" || {
  echo "FAIL G4b-1: missing ${KTX_RUNTIME_PYTHON}" >&2
  echo "  Image is unsafe for offline/intranet: queries will try to download uv." >&2
  exit 1
}
echo "  ok runtime python present"

echo "[build-customer-amd64] gate G4b-2 ktx --version with --network=none"
offline_ver="$(docker run --rm --network=none --platform linux/amd64 --entrypoint ktx "$IMAGE" --version)"
echo "  ${offline_ver}"
echo "$offline_ver" | grep -q "${KTX_VERSION}" || {
  echo "FAIL G4b-2: ktx --version failed without network (runtime not fully baked)" >&2
  exit 1
}
echo "  ok offline ktx"

echo "[build-customer-amd64] gate G4b-3 offline python + sl validate"
docker run --rm --network=none --platform linux/amd64 --entrypoint /bin/sh "$IMAGE" -ec "
  PY=${KTX_RUNTIME_PYTHON}
  test -x \"\$PY\"
  \"\$PY\" -c 'import platform; assert platform.machine() in (\"x86_64\", \"AMD64\")'
  ktx --project-dir /app/project-template sl --connection-id customer-db validate ceo_metric_snapshot
" || {
  echo "FAIL G4b-3: offline Python/runtime functional check failed" >&2
  exit 1
}
echo "  ok offline python + sl validate"

echo "[build-customer-amd64] gate G4c Lucy product version env"
img_lucy="$(docker run --rm --platform linux/amd64 --entrypoint printenv "$IMAGE" LUCY_VERSION || true)"
echo "  LUCY_VERSION=${img_lucy}"
[[ "${img_lucy}" == "${LUCY_VERSION}" ]] || {
  echo "FAIL G4c: expected LUCY_VERSION=${LUCY_VERSION}, got: ${img_lucy}" >&2
  exit 1
}
echo "  ok product version"

echo "[build-customer-amd64] gate G4d source revision file"
expected_revision="${GIT_FULL}"
img_revision="$(docker run --rm --platform linux/amd64 --entrypoint cat "$IMAGE" /app/BUILD_REVISION | tr -d '[:space:]' || true)"
echo "  BUILD_REVISION=${img_revision}"
[[ "${img_revision}" == "${expected_revision}" ]] || {
  echo "FAIL G4d: expected BUILD_REVISION=${expected_revision}, got: ${img_revision:-<empty>}" >&2
  exit 1
}
img_revision_env="$(docker run --rm --platform linux/amd64 --entrypoint printenv "$IMAGE" LUCY_GIT_SHA 2>/dev/null || true)"
[[ -z "${img_revision_env}" ]] || {
  echo "FAIL G4d: LUCY_GIT_SHA must not be a runtime env; got: ${img_revision_env}" >&2
  exit 1
}
echo "  ok source revision"

echo "[build-customer-amd64] gate G4e build identity schema 1 (unknown, root-owned directory)"
python3 -B scripts/release/offline/proof.py check-image \
  --image "$IMAGE" --product-version "$LUCY_VERSION" --git-sha "$GIT_FULL"
echo "  ok build identity"

echo "[build-customer-amd64] gate G8 image K8s contract (image-only, no Helm)"
bash scripts/gates/g8-image-k8s-contract-gate.sh "${IMAGE}"
