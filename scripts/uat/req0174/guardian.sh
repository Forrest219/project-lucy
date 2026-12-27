#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
export LUCY_RECOVERY_TEST_IMAGE="${IR_IMAGE:?}"
test "$(docker image inspect "$IR_IMAGE" --format '{{.Id}}')" = "${IR_IMAGE_ID:?}"
project="ir01-guardian-$(date +%s)-$$"
compose(){
  docker compose -p "$project" -f deploy/compose/docker-compose.req0174-recovery.yml -f scripts/uat/req0174/online.yml "$@"
}
trap 'compose down' EXIT
echo "$project $IR_IMAGE_ID"
compose run --rm --no-deps -T --entrypoint python3 lucy -I - <scripts/uat/req0174/guardian.py
