#!/usr/bin/env bash
set -euo pipefail
# Deliberately separate destinations. A rehearsal cannot accept a registry input.
case "$1" in
  rehearsal)
    [[ "$REGISTRY" =~ ^127\.0\.0\.1:[0-9]{1,5}$ ]] || exit 2
    REPOSITORY="$REGISTRY/rehearsal/project-lucy"
    TAG="rehearsal-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
    ;;
  candidate)
    : "${REPOSITORY:?}" "${TAG:?}"
    [[ "$TAG" == candidate-amd64-* ]] || exit 2
    ;;
  *) exit 2 ;;
esac
IMAGE="${REPOSITORY}:${TAG}"
# Native amd64 runner: plain docker build. No buildx builder is created and no QEMU/binfmt is involved.
docker build \
  --file scripts/release/Dockerfile.g5 \
  --platform linux/amd64 \
  --build-arg "KTX_VERSION=${KTX_VERSION}" \
  --build-arg "LUCY_VERSION=${LUCY_VERSION}" \
  --build-arg "LUCY_GIT_SHA=${GITHUB_SHA}" \
  --build-arg "LUCY_GIT_DIRTY=0" \
  --build-arg "TARGETPLATFORM=linux/amd64" \
  --build-arg "TARGETARCH=amd64" \
  --tag "${IMAGE}" \
  .
docker push "${IMAGE}"
docker pull --quiet "${IMAGE}" >/dev/null
# Refuse a missing or ambiguous binding. The first RepoDigest can belong to another repository.
DIGEST="$(docker image inspect "${IMAGE}" --format '{{json .RepoDigests}}' |
  node -e 'const refs = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const matches = refs.filter(ref => ref.startsWith(process.argv[1] + "@"));
    if (matches.length !== 1) throw Error("expected one exact repository digest");
    process.stdout.write(matches[0].split("@")[1]);' "${REPOSITORY}")"
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]
{
  echo "image=${IMAGE}"
  echo "tag=${TAG}"
  echo "repository=${REPOSITORY}"
  echo "digest=${DIGEST}"
  echo "ref=${REPOSITORY}@${DIGEST}"
} >> "$GITHUB_OUTPUT"
mkdir -p release/results
{
  echo "git_sha=${GITHUB_SHA}"
  echo "image=${IMAGE}"
  echo "manifest_digest=${DIGEST}"
  echo "lucy_version=${LUCY_VERSION}"
  echo "ktx_version=${KTX_VERSION}"
  echo "platforms=linux/amd64"
  echo "build_host=native-amd64-gha"
} > release/image-identity.txt
node scripts/gates/write-candidate-identity.mjs --image-digest "${DIGEST}" --ktx-version "${KTX_VERSION}" --out release/candidate-identity.json
