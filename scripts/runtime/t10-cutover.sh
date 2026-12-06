#!/usr/bin/env bash
set -euo pipefail

# REQ-0171 T10 / R3-W1 — SQLite WAL authority cutover orchestrator.
# Usage:
#   bash scripts/runtime/t10-cutover.sh stage <projectRoot>
#   bash scripts/runtime/t10-cutover.sh activate <projectRoot>
#   bash scripts/runtime/t10-cutover.sh rollback-proof <projectRoot>
#
# Required env for all modes:
#   LUCY_SPLIT_READONLY_TEST=1   (split runtime gate, hard-coded below)
#   LUCY_SPLIT_WAL_READONLY_TEST=1  (WAL authority switch)
#   LUCY_SPLIT_RUNTIME=1  or  LUCY_WEBUI_TEST_PROFILE=1
#   (or LUCY_RUNTIME_MODE=split-wal, which expands into all of the above)
# rollback-proof additionally requires:
#   LUCY_T10_BUNDLE_ROOT=<dir>   (bundle output parent)
#   LUCY_T10_STAGE_ROOT=<dir>    (staging tree output parent)
#
# `stage` runs the legacy→WAL migration against an offline project tree
# (KTX_PROJECT_ROOT). `rollback-proof` exports → verifies → stages the rollback
# bundle, parsing the export JSON output to get the actual bundleDir.
# `activate` prints the env combination required to boot the runtime with WAL
# as the sole authoritative store. None of the modes launch any server.

ROOT="${2:?usage: t10-cutover.sh <stage|activate|rollback-proof> <projectRoot>}"
MODE="${1:?usage: t10-cutover.sh <stage|activate|rollback-proof> <projectRoot>}"

# shellcheck source=scripts/runtime/lucy-runtime-mode.sh
source "$(dirname "${BASH_SOURCE[0]:-$0}")/lucy-runtime-mode.sh"
lucy_apply_runtime_mode || exit 2

if [[ "${LUCY_SPLIT_READONLY_TEST:-0}" != "1" ]]; then
  echo "[t10] LUCY_SPLIT_READONLY_TEST=1 required" >&2; exit 2
fi
if [[ "${LUCY_SPLIT_WAL_READONLY_TEST:-0}" != "1" ]]; then
  echo "[t10] LUCY_SPLIT_WAL_READONLY_TEST=1 required" >&2; exit 2
fi
if [[ "${LUCY_SPLIT_RUNTIME:-0}" != "1" && "${LUCY_WEBUI_TEST_PROFILE:-0}" != "1" ]]; then
  echo "[t10] LUCY_SPLIT_RUNTIME=1 or LUCY_WEBUI_TEST_PROFILE=1 required" >&2; exit 2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
WEBUI_ROOT="$REPO_ROOT/webui"

case "$MODE" in
  stage)
    echo "[t10] staging WAL authority migration for ${ROOT}" >&2
    cd "$WEBUI_ROOT"
    KTX_PROJECT_ROOT="$ROOT" \
      LUCY_SPLIT_READONLY_TEST=1 \
      LUCY_SPLIT_WAL_READONLY_TEST=1 \
      node --import tsx server/runtime/start-split-test-plane.ts stage-access-wal
    ;;
  activate)
    if [[ "${LUCY_SPLIT_WAL_WRITE_TEST:-0}" != "1" ]]; then
      echo "[t10] activate requires LUCY_SPLIT_WAL_WRITE_TEST=1 (full write profile)" >&2; exit 2
    fi
    echo "LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1 KTX_PROJECT_ROOT=$ROOT"
    ;;
  rollback-proof)
    BUNDLE_ROOT="${LUCY_T10_BUNDLE_ROOT:?LUCY_T10_BUNDLE_ROOT required}"
    STAGE_ROOT="${LUCY_T10_STAGE_ROOT:?LUCY_T10_STAGE_ROOT required}"
    echo "[t10] exporting rollback bundle from ${ROOT}" >&2
    cd "$WEBUI_ROOT"
    EXPORT_OUT="$(node --import tsx server/access-store/wal-rollback-cli.ts export \
      --root "$ROOT" --bundle-root "$BUNDLE_ROOT")"
    echo "[t10] export: $EXPORT_OUT" >&2
    BUNDLE_DIR="$(echo "$EXPORT_OUT" | node -e 'const d=JSON.parse(require("fs").readFileSync("/dev/stdin","utf8"));if(!d.bundleDir)process.exit(1);console.log(d.bundleDir)')"
    echo "[t10] verifying bundle: $BUNDLE_DIR" >&2
    node --import tsx server/access-store/wal-rollback-cli.ts verify --bundle "$BUNDLE_DIR"
    echo "[t10] staging rollback bundle" >&2
    node --import tsx server/access-store/wal-rollback-cli.ts stage \
      --bundle "$BUNDLE_DIR" --wal-root "$ROOT" --stage-root "$STAGE_ROOT"
    echo "[t10] rollback proof complete" >&2
    ;;
  *)
    echo "[t10] unknown mode: $MODE" >&2; exit 2
    ;;
esac
