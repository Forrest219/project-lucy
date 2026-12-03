#!/usr/bin/env bash
set -euo pipefail

entry="/app/scripts/runtime/docker-entrypoint.sh"
if [[ "${LUCY_SPLIT_READONLY_TEST:-0}" == "1" ]]; then
  if [[ "$$" != "1" || "${LUCY_WEBUI_TEST_PROFILE:-0}" != "1" ]]; then
    echo "[lucy] split read-only testing requires the local test profile and PID 1" >&2
    exit 2
  fi
  exec "$entry" "$@"
fi
exec tini -- "$entry" "$@"
