#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../../webui"
export IR06_ROOT
IR06_ROOT="$(node -e 'process.stdout.write(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"lucy-ir06-")))')"
operator(){ node --import tsx ../scripts/uat/req0174/interruption.mjs "$1"; }
operator prepare
trap 'operator cleanup' EXIT
step(){
  local mode=$1 expected=$2 code=0
  operator "$mode" > "$IR06_ROOT/out" 2> "$IR06_ROOT/err" || code=$?
  if [[ $code != "$expected" ]]; then
    echo "IR06 $mode expected $expected received $code" >&2
    exit 1
  fi
  case "$code" in
    0) if [[ $mode != revoke ]]; then cat "$IR06_ROOT/out" >> "$IR06_ROOT/events"; fi ;;
    1) cat "$IR06_ROOT/err" >> "$IR06_ROOT/events" ;;
    74) echo "IR06 $mode stopped as requested"; sleep 2.1 ;;
  esac
}
step interrupt-copy 74
step status 0
step retry-partial 1
step interrupt-publish 74
step status 0
step duplicate 1
step replay 0
step checkpoint 0
step interrupt-install 74
step claimed 0
step retry-install 1
step interrupt-reply 74
step lookup 0
step repeated 0
step revoke 0
step lookup 0
step repeated 0
step verify 1
operator observe
