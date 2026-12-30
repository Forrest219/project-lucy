#!/usr/bin/env bash
set -euo pipefail

# R2-W1／T05: LUCY_SPLIT_READONLY_TEST=1 plus either LUCY_SPLIT_RUNTIME=1
# (demo.split) or LUCY_WEBUI_TEST_PROFILE=1 (legacy harness).
if [[ "${LUCY_SPLIT_READONLY_TEST:-0}" != "1" ]]; then
  echo "[lucy] standalone split process requires LUCY_SPLIT_READONLY_TEST=1" >&2
  exit 2
fi
if [[ "${LUCY_SPLIT_RUNTIME:-0}" != "1" && "${LUCY_WEBUI_TEST_PROFILE:-0}" != "1" ]]; then
  echo "[lucy] standalone split process requires LUCY_SPLIT_RUNTIME=1 or LUCY_WEBUI_TEST_PROFILE=1" >&2
  exit 2
fi

case "${1:-}" in
  ktx-daemon)
    LUCY_EXECUTION_DIR="$(cd "${LUCY_WEBUI_ROOT:-${LUCY_APP_ROOT:-/app}/webui}" && node --import tsx server/runtime/prepare-execution-view.ts split)"
    export LUCY_EXECUTION_DIR
    if [[ "${LUCY_RECOVERY_ONLINE:-0}" == "1" ]]; then
      export KTX_MCP_HOST="${KTX_MCP_HOST:-127.0.0.1}" KTX_MCP_PORT="${KTX_MCP_PORT:-7878}"
      exec node "${LUCY_WEBUI_ROOT:-${LUCY_APP_ROOT:-/app}/webui}/server/recovery/ktx-guard.mjs"
    fi
    exec ktx mcp start \
      --project-dir "${LUCY_EXECUTION_DIR:?}" \
      --host "${KTX_MCP_HOST:-127.0.0.1}" \
      --port "${KTX_MCP_PORT:-7878}" \
      --token "${KTX_INTERNAL_TOKEN:?}" \
      --foreground
    ;;
  lucy-mcp-proxy)
    cd "${LUCY_WEBUI_ROOT:-${LUCY_APP_ROOT:-/app}/webui}"
    exec node --import tsx server/runtime/start-split-test-plane.ts "$1"
    ;;
  lucy-control-plane)
    cd "${LUCY_WEBUI_ROOT:-${LUCY_APP_ROOT:-/app}/webui}"
    # The supervisor only injects --max-old-space-size into a `node` argv[0]; this
    # wrapper is the real exec, so apply the same budget it exports here.
    exec node --max-old-space-size="${LUCY_V8_OLD_SPACE_MIB:-384}" --max-semi-space-size=8 --import tsx server/runtime/start-split-test-plane.ts "$1"
    ;;
esac

echo "[lucy] unsupported standalone test process" >&2
exit 2
