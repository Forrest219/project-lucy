#!/usr/bin/env bash
# Sourceable phase runner for the staged, loopback-only recovery tests.
set -eo pipefail
: "${RECHECK_PROJECT:?isolated project name (lucy0207recheckc8... or lucy0207recheckc9...)}"
: "${CANDIDATE:?full candidate SHA}"
: "${IMAGE:?local candidate image}"
: "${NODE_PATH:?local webui/node_modules}"
export LUCY_API_UAT_GOVERNANCE=1 MARKERS=1 ENABLE=1 LUCY_0207_CANDIDATE=$CANDIDATE
suite=scripts/uat/api-source-mcp
compose(){ bash recheck.sh "$@"; }
record(){ local name=$1; shift; [[ ! -e observations/$name.jsonl ]] || return 1; node "$@" | tee "observations/$name.jsonl"; }
recovery(){ record "$1" "$suite/recovery.mjs" "$2" "$1"; }
governance(){ record "$1" "$suite/governance.mjs" "$2"; }
scan(){ compose exec -T -w /app/webui lucy node --input-type=module - < "$suite/governance-retention.mjs" | tee "observations/$1.jsonl"; }
flip(){
  export SPLIT=$1 SUPPRESS=${3:-0}
  compose up -d --no-build --pull never --no-deps lucy
  recovery "$2" ready
}
phase_setup(){
  export SPLIT=0
  [[ $RECHECK_PROJECT =~ ^lucy0207recheckc[89][a-z0-9]*$ ]]
  [[ -z $(docker volume ls -q --filter "label=com.docker.compose.project=$RECHECK_PROJECT") ]]
  [[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$RECHECK_PROJECT") ]]
  compose up -d --no-build --pull never
  recovery ordinary ready
  node "$suite/seed.mjs" --db
  governance gov-ordinary ordinary
  recovery challenge challenge
  record trial "$suite/recheck.mjs" trial ordinary
  node "$suite/seed.mjs" --roles
  recovery seeded bootstrap
  recovery initial inventory
}
phase_ordinary(){
  export SPLIT=0
  for probe in matrix stale nullable; do record "$probe" "$suite/recheck.mjs" "$probe" ordinary;done
  record journey "$suite/journey.mjs"
  record audit-ordinary "$suite/audit.mjs"
}
phase_split(){
  flip 1 migrated
  record before "$suite/recheck.mjs" wal before
  record markers "$suite/governance-fence.mjs" markers
  record audit-split "$suite/audit.mjs"
  recovery receipt reference
  recovery split-csv csv
  scan markers-before
}
phase_crash(){
  export SPLIT=1
  recovery intent crash
  recovery prepared crash
  scan post-crash
  record after "$suite/recheck.mjs" wal after
  recovery split-after csv
  recovery after-crashes inventory
}
phase_export(){
  export SPLIT=1
  compose stop lucy
  recovery offline offline
  flip 0 exported
  recovery csv csv
  recovery unresolved unknown
  scan exported-scan
  flip 1 resumed
}
phase_governance(){
  export SPLIT=1
  governance gov-split split
  governance stages interruption
  recovery receipt-lost discard
  recovery publish-disable race
  node "$suite/seed.mjs" --roles
}
phase_expiry(){
  export SPLIT=1
  node "$suite/expiry.mjs" >observations/scope.log &
  local id=$!
  sleep 9
  governance proof-age expiry
  wait "$id"
}
phase_fences(){
  export SPLIT=1
  record fences "$suite/governance-fence.mjs" fences
  record final-markers "$suite/governance-fence.mjs" markers
  flip 1 preview-off 1
  record restored "$suite/governance-fence.mjs" restored
  record suppressed "$suite/governance-fence.mjs" suppressed
  scan off-scan
  flip 1 preview-on
  record repeat "$suite/governance-fence.mjs" repeat
  scan on-scan
  record final "$suite/recheck.mjs" wal final
}
phase_shutdown(){
  export SPLIT=1
  record enabled "$suite/recheck.mjs" warm enabled
  recovery legacy-enabled legacy
  export ENABLE=0
  flip 1 disabled
  governance blocked off
  recovery legacy-disabled legacy
  export ENABLE=1
  flip 1 reenabled
  governance quarantined restored
  recovery legacy-restored legacy
  record regranted "$suite/recheck.mjs" warm regranted
  record released "$suite/recheck.mjs" wal released
  recovery still-unknown unknown
}
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  [[ $RECHECK_PROJECT =~ ^lucy0207recheckc[89][a-z0-9]*$ ]]
  actual=$(compose config --format json | node -e 'let s="";process.stdin.on("data",v=>s+=v).on("end",()=>console.log(JSON.parse(s).name))')
  [[ $actual == "$RECHECK_PROJECT" ]]
  [[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$RECHECK_PROJECT") ]]
  trap 'compose down' EXIT
  phase_setup
  phase_ordinary
  phase_split
  phase_crash
  phase_export
  phase_governance
  phase_expiry
  phase_fences
  phase_shutdown
fi
