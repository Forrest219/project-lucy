#!/usr/bin/env bash
# REQ-0316 G-01 — Watchdog budget-denied hold / cooldown recovery / circuit breaker.
# Sourced by docker-entrypoint.sh. Runtime must not depend on UAT scripts.

LUCY_WEBUI_CONSECUTIVE_STALLS="${LUCY_WEBUI_CONSECUTIVE_STALLS:-0}"
LUCY_WEBUI_REPLACE_FAILURES="${LUCY_WEBUI_REPLACE_FAILURES:-0}"
LUCY_WEBUI_CIRCUIT_LIMIT="${LUCY_WEBUI_CIRCUIT_LIMIT:-3}"

lucy_webui_budget_denied_hold() {
  local pid="${1:-${LUCY_PID:-}}"
  local reason="${2:-confirmed_stall}"
  local next_allowed="${3:-${LUCY_WEBUI_RETRY_AFTER_MS:-0}}"
  local stalls="${4:-${LUCY_WEBUI_CONSECUTIVE_STALLS:-0}}"
  echo "[lucy] webui-replace: budget_denied_hold reason=${reason} nextAllowedAtMs=${next_allowed} consecutiveStalls=${stalls} pid=${pid}" >&2
}

lucy_webui_note_stall() {
  LUCY_WEBUI_CONSECUTIVE_STALLS=$(( ${LUCY_WEBUI_CONSECUTIVE_STALLS:-0} + 1 ))
}

lucy_webui_recovered_during_cooldown() {
  local pid="${1:-${LUCY_PID:-}}"
  LUCY_WEBUI_CONSECUTIVE_STALLS=0
  echo "[lucy] webui-replace: recovered_during_cooldown pid=${pid}" >&2
}

lucy_webui_record_replace_failure() {
  LUCY_WEBUI_REPLACE_FAILURES=$(( ${LUCY_WEBUI_REPLACE_FAILURES:-0} + 1 ))
}

lucy_webui_reset_replace_failures() {
  LUCY_WEBUI_REPLACE_FAILURES=0
}

lucy_webui_circuit_should_open() {
  local failures="${1:-${LUCY_WEBUI_REPLACE_FAILURES:-0}}"
  local limit="${2:-${LUCY_WEBUI_CIRCUIT_LIMIT:-3}}"
  [[ "${failures}" -ge "${limit}" ]]
}

lucy_webui_circuit_open_exit() {
  local failures="${1:-${LUCY_WEBUI_REPLACE_FAILURES:-0}}"
  echo "[lucy] webui-replace: circuit_open_exit consecutiveReplaceFailures=${failures}" >&2
  return 78
}
