#!/usr/bin/env bash
# Run from the staged run directory. No pull, build, volume deletion, or remote model.
set -euo pipefail
: "${LEGACY:?set the legacy local image tag}"
: "${C5:?set the first candidate local image tag}"
: "${C6:?set the second candidate local image tag}"
: "${NODE_PATH:?use the local webui/node_modules directory}"
: "${EVIDENCE:?select the redacted evidence directory}"
export IMAGE=$LEGACY ENABLE=0 SPLIT=0 MARKERS=0 SUPPRESS=0 LUCY_API_UAT_GOVERNANCE=1
suite=scripts/uat/api-source-mcp
compose(){ bash recheck.sh "$@"; }
project=$(compose config --format json | node -e 'let s="";process.stdin.on("data",b=>s+=b).on("end",()=>console.log(JSON.parse(s).name))')
[[ $project =~ ^lucy0207recheck[a-z0-9]*$ ]]
[[ -z $(docker volume ls -q --filter "label=com.docker.compose.project=$project") ]]
[[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]
mkdir observations
trap 'compose down' EXIT
record(){ local filename=$1; shift; node "$@" | tee "observations/$filename.log"; }
observe(){ local filename=$1; shift; record "$filename" "$suite/recheck.mjs" "$@"; }
gov(){ record "$1" "$suite/governance.mjs" "$2"; }
qmark(){ record "$1" "$suite/governance-fence.mjs" "$2"; }
scan(){ compose exec -T lucy node --input-type=module - < "$suite/governance-retention.mjs" | tee "observations/$1.log"; }
phase(){
  export ENABLE=$1
  compose up -d --no-deps --no-build --pull never lucy
  observe "db_$2" db "$2"
}
matrix(){
  node "$suite/seed.mjs" --roles
  observe "$1matrix$2" matrix "$3"
  observe "$1stale$2" stale "$3"
  observe "$1nullable$4" nullable "$3"
  record "$1journey$2" "$suite/journey.mjs" 05 08
  record "$1audit$2" "$suite/audit.mjs"
}
compose up -d --no-build --pull never --wait --wait-timeout 120
node "$suite/seed.mjs" --db
observe db1 db legacy
export IMAGE=$C5
observe gate0 preflight legacy
phase 0 upgrade_off
phase 1 upgrade_enabled
observe trial1 trial ordinary
gov governance0 ordinary
observe gate1 preflight active
matrix "" 0 ordinary 1
observe db_active db active
observe export0 export ordinary
# Avoid the per-source, five-minute login window across the identity setup batches.
sleep 305
export IMAGE=$C6
phase 0 c6off
gov c6off off
observe c6gateoff preflight off
phase 1 c6restored
gov c6restored restored
observe c6trial trial c6
gov c6ordinary ordinary
matrix c6 "" c6 ""
node "$suite/governance-fence.mjs" prepare
export MARKERS=1
compose up -d --no-deps --no-build --pull never api-source-origin
sleep 2
qmark c6markers markers
scan c6retention
observe c6export export c6
export SUPPRESS=1
phase 1 c6suppressed
qmark c6suppressed suppressed
scan c6offretention
observe c6offexport export c6off
sleep 305
export SPLIT=1 SUPPRESS=0
phase 1 c6split
observe c6splitexport export c6split
gov c6split split
observe c6splitgate preflight split
observe db_c6splitactive db c6splitactive
observe splittrial trial c6split
observe splitwal0 wal c6split
matrix split "" c6split 2
qmark splitmarkers markers
scan splitretention
observe splitexport export splitagain
qmark splitrepeat repeat
scan splitrepeatretention
observe splitwarm warm beforeoff
observe splitwal1 wal beforeoff
phase 0 splitoff
gov splitoff off
phase 1 splitrestore
gov splitrestore restored
observe splitwarm2 warm restored
observe splitwal2 wal restored
node "$suite/collect-recheck.mjs" "$EVIDENCE"
