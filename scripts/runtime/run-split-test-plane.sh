#!/usr/bin/env bash
set -euo pipefail

# REQ-0171 Wave 4a: expand LUCY_RUNTIME_MODE before any split flag is read.
# shellcheck source=scripts/runtime/lucy-runtime-mode.sh
source "$(dirname "${BASH_SOURCE[0]:-$0}")/lucy-runtime-mode.sh"
lucy_apply_runtime_mode || exit 2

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
    exec ktx mcp start \
      --project-dir "${KTX_PROJECT_ROOT:?}" \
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
    exec node --max-semi-space-size=8 --import tsx server/runtime/start-split-test-plane.ts "$1"
    ;;
esac

echo "[lucy] unsupported standalone test process" >&2
exit 2
