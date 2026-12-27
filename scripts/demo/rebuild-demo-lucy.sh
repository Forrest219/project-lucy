#!/usr/bin/env bash
# Rebuild the local demo Lucy image/container on the host-native architecture.
# Preserves /data/lucy (accounts, ACL, audit logs). For a zero-state reseed use:
#   npm run demo:upgrade -- --fresh
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if [[ -n "${COMPOSE_PROJECT_NAME:-}" && -z "${LUCY_IMAGE:-}" ]]; then
  export LUCY_IMAGE="project-lucy:${COMPOSE_PROJECT_NAME}"
fi
bash "${ROOT}/scripts/upgrade/upgrade-lucy.sh" -f deploy/compose/docker-compose.demo.yml "$@"

IMAGE_REF="${LUCY_IMAGE:-project-lucy:demo}"
case "$(uname -m)" in
  arm64|aarch64) TARGETARCH="${TARGETARCH:-arm64}" ;;
  x86_64|amd64) TARGETARCH="${TARGETARCH:-amd64}" ;;
  *) echo "error: unsupported host architecture: $(uname -m)" >&2; exit 1 ;;
esac

image_platform="$(docker image inspect "${IMAGE_REF}" --format '{{.Os}}/{{.Architecture}}' 2>/dev/null || true)"
TARGETPLATFORM="${TARGETPLATFORM:-linux/${TARGETARCH}}"
if [[ -n "${image_platform}" && "${image_platform}" != "${TARGETPLATFORM}" ]]; then
  echo "error: expected ${IMAGE_REF} platform ${TARGETPLATFORM}, got ${image_platform}" >&2
  exit 1
fi

bash "${ROOT}/scripts/release/assert-image-elf-arch.sh" "${IMAGE_REF}" "${TARGETARCH}"
if [[ " $* " != *" --skip-health "* ]]; then
  echo "[lucy-demo] ok ref=${IMAGE_REF} platform=${image_platform:-unknown}"
fi
