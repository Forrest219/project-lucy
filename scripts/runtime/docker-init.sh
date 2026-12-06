#!/usr/bin/env bash
set -euo pipefail

# REQ-0171 Wave 4a: expand LUCY_RUNTIME_MODE before any split flag is read.
# shellcheck source=scripts/runtime/lucy-runtime-mode.sh
source "$(dirname "${BASH_SOURCE[0]:-$0}")/lucy-runtime-mode.sh"
lucy_apply_runtime_mode || exit 2

entry="/app/scripts/runtime/docker-entrypoint.sh"
if [[ "${LUCY_SPLIT_READONLY_TEST:-0}" == "1" ]]; then
  if [[ "$$" != "1" ]]; then
    echo "[lucy] standalone supervisor requires PID 1" >&2
    exit 2
  fi
  if [[ "${LUCY_SPLIT_RUNTIME:-0}" != "1" && "${LUCY_WEBUI_TEST_PROFILE:-0}" != "1" ]]; then
    echo "[lucy] standalone supervisor requires LUCY_SPLIT_RUNTIME=1 or LUCY_WEBUI_TEST_PROFILE=1" >&2
    exit 2
  fi
  exec "$entry" "$@"
fi
exec tini -- "$entry" "$@"
