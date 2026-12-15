#!/usr/bin/env bash
# Run against the immutable reference, sharing the same evidence format in both jobs.
[[ "$IMAGE_REF" == "$IMAGE_REPOSITORY@$DIGEST" && "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 2
set -uo pipefail
overall=0
# Each gate's status comes from its own exit code and is recorded against the candidate digest.
gate() {
  local name="$1"; shift
  set +e; "$@"; local rc=$?; set -e
  node scripts/gates/record-gate-result.mjs --results-dir release/results --name "${name}" --exit-code "${rc}" --image-digest "${DIGEST}" >/dev/null
  [ "${rc}" -eq 0 ] || overall=1
}
set -e
# G1: metadata arch
# shellcheck disable=SC2016
gate g1-metadata-arch bash -c 'test "$(docker image inspect "${IMAGE_REF}" --format "{{.Os}}/{{.Architecture}}")" = "linux/amd64"'
# G2: ELF arch of node + tini (metadata alone is not proof)
gate g2-elf-arch bash scripts/release/assert-image-elf-arch.sh "${IMAGE_REF}" amd64
# G3: runtime smoke
gate g3-runtime-smoke docker run --rm --network=none --platform linux/amd64 --entrypoint /bin/sh "${IMAGE_REF}" -c "echo ok"
# G4: ktx CLI version (requires native amd64; segfaults under qemu-user)
# shellcheck disable=SC2016
gate g4-ktx-version bash -c 'docker run --rm --network=none --platform linux/amd64 --entrypoint ktx "${IMAGE_REF}" --version > release/ktx-version.txt && grep -q "${KTX_VERSION}" release/ktx-version.txt'
# G4b: baked Python runtime for offline customers
gate g4b-python-runtime docker run --rm --network=none --platform linux/amd64 --entrypoint /bin/sh "${IMAGE_REF}" -c \
  "test -x /home/lucy/.ktx/runtime/${KTX_VERSION}/.venv/bin/python && /home/lucy/.ktx/runtime/${KTX_VERSION}/.venv/bin/python --version"
# LUCY_VERSION baked correctly
# shellcheck disable=SC2016
gate lucy-version-baked bash -c 'test "$(docker run --rm --network=none --platform linux/amd64 --entrypoint printenv "${IMAGE_REF}" LUCY_VERSION)" = "${LUCY_VERSION}"'
# shellcheck disable=SC2016
gate lucy-build-revision bash -c 'test "$(docker run --rm --network=none --platform linux/amd64 --entrypoint cat "${IMAGE_REF}" /app/BUILD_REVISION | tr -d "[:space:]")" = "${GITHUB_SHA}"'
# shellcheck disable=SC2016
gate lucy-build-revision-not-env bash -c 'test -z "$(docker run --rm --network=none --platform linux/amd64 --entrypoint printenv "${IMAGE_REF}" LUCY_GIT_SHA 2>/dev/null || true)"'
gate g5-image-purity python3 -B scripts/gates/image_purity.py --image "${IMAGE_REF}" --report release/g5-candidate.json
# G8: K8s contract gate
gate g8-k8s-contract bash scripts/gates/g8-image-k8s-contract-gate.sh "${IMAGE_REF}"
docker image inspect "${IMAGE_REF}" --format '{{.Id}}' > release/image-config-id.txt
exit "${overall}"
