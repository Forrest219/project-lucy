#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
export LUCY_RECOVERY_TEST_IMAGE="${LUCY_RECOVERY_TEST_IMAGE:?required local tag}"
expected="${IR_IMAGE_ID:?required sha256 image ID}"
revision="${IR_REVISION:?required full git revision}"
[[ "$expected" =~ ^sha256:[0-9a-f]{64}$ && "$revision" =~ ^[0-9a-f]{40}$ ]]
test "$(docker image inspect "$LUCY_RECOVERY_TEST_IMAGE" --format '{{.Id}}')" = "$expected"
project="ir01-profiles-$(date +%s)-$(node -e 'process.stdout.write(require("crypto").randomBytes(4).toString("hex"))')"
mkdir -p inbox
record="inbox/$project.txt"
echo "$project"
compose(){
  docker compose -p "$project" -f deploy/compose/docker-compose.req0174-recovery.yml \
    -f scripts/uat/req0174/online.yml -f scripts/uat/req0174/split-profiles.yml "$@"
}
export IR_SPLIT=0 IR_WAL=0 IR_ROLE=0 IR_WRITE=0
cleanup(){
  local result=$?
  trap - EXIT
  # Remove the transient copy even after a failed check. A failed run keeps
  # its isolated source volume and the synthetic token expires in 30 min.
  compose down --timeout 50
  if [[ "$result" != 0 ]]; then
    compose run --rm -T --no-deps --entrypoint node lucy \
      -e 'require("node:fs").rmSync("/ir-run/identity.json",{force:true})'
    compose down --timeout 50
  fi
  test -z "$(compose ps -aq)"
  echo "down=true exit=$result" >> "$record"
  exit "$result"
}
trap cleanup EXIT
echo "project=$project image=$expected revision=$revision" > "$record"
compose run --rm -T --no-deps prepare
compose run --rm -T --no-deps --user 0:0 --entrypoint sh lucy -ec \
  'chmod 0700 /ir-run && chown 10001:10001 /ir-run'
phase(){
  local profile="$1"
  export IR_SPLIT="$2" IR_WAL="$3" IR_ROLE="$4" IR_WRITE="$5"
  echo "phase=$profile" >> "$record"
  compose up -d --force-recreate --no-deps --no-build --pull never lucy
  local id
  id=$(compose ps -q lucy)
  test "$(docker inspect --format '{{.Image}} {{.HostConfig.NetworkMode}}' "$id")" = "$expected none"
  test -z "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/webui/server"}}mounted{{end}}{{end}}' "$id")"
  test "$(compose exec -T lucy cat /app/BUILD_REVISION)" = "$revision"
  compose exec -T -w /app/webui lucy node --import tsx split-profiles.mjs "$profile" | grep '^IR-SPLIT ' | tee -a "$record"
  compose stop -t 50 lucy
}
phase setup 0 0 0 0
phase split 1 0 0 0
phase split-wal-read 1 1 0 0
phase split-wal-role 1 1 1 0
phase revoke 1 1 0 1
