#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
export LUCY_RECOVERY_TEST_IMAGE="${LUCY_RECOVERY_TEST_IMAGE:-project-lucy:ops-s5-casp-final}"
expected="${IR_IMAGE_ID:-sha256:75cbe8dc2b98da36674c01e9e36a7a5d4b6df0920343a4650bdb60422d0806ea}"
revision="${IR_REVISION:-a97c29ac7ef53a2810c3fe23099c646838be3870}"
test "$(docker image inspect "$LUCY_RECOVERY_TEST_IMAGE" --format '{{.Id}}')" = "$expected"
project="ir01-$(date +%s)-$(node -e 'process.stdout.write(require("crypto").randomBytes(4).toString("hex"))')"
mkdir -p inbox
record="inbox/$project.txt"
echo "$project"
overlays=()
if [[ "${IR_PREVIEW:-0}" == 1 ]]; then
  overlays=(-f scripts/uat/req0174/online-preview.yml)
else
  test "$(git rev-parse HEAD)" = "$revision"
  git diff --quiet HEAD -- webui/server scripts/runtime
fi
compose(){
  docker compose -p "$project" -f deploy/compose/docker-compose.req0174-recovery.yml -f scripts/uat/req0174/online.yml ${overlays[@]+"${overlays[@]}"} "$@"
}
cleanup(){
  compose down
  echo "down=true" >> "$record"
}
trap cleanup EXIT
echo "project=$project" > "$record"
echo "image=$expected" >> "$record"
compose run --rm --no-deps prepare
compose up -d --no-deps --no-build --pull never lucy
test "$(docker inspect --format '{{.Image}}' "$project-lucy-1")" = "$expected"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$project-lucy-1")" = none
mode=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/webui/server"}}{{.RW}}{{end}}{{end}}' "$project-lucy-1")
if [[ "${IR_PREVIEW:-0}" == 1 ]]; then test "$mode" = false; else test -z "$mode"; fi
echo "preview=${IR_PREVIEW:-0}" >> "$record"
test "$(compose exec -T lucy cat /app/BUILD_REVISION)" = "$revision"
echo "baseRevision=$revision" >> "$record"
echo "sourceRevision=$(git log -1 --format=%H -- webui/server)" >> "$record"
for f in server/recovery/{admission,consistent-recovery,write-freeze,guard-job}.ts server/recovery/ktx-{guard.mjs,group.py}; do
  hash=$(compose exec -T -w /app/webui lucy sha256sum "$f")
  test "${hash%% *}" = "$(shasum -a 256 "webui/$f" | cut -d ' ' -f 1)"
  echo "$hash" >> "$record"
done
compose exec -T -w /app/webui lucy node --import tsx online-probe.mjs | grep '^IR01 ' | tee -a "$record"
