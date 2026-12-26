#!/usr/bin/env bash
# REQ-0316 G-01 — Watchdog budget-denied hold / cooldown recovery / circuit breaker.
# Sourced by docker-entrypoint.sh. Runtime must not depend on UAT scripts.

LUCY_WEBUI_CONSECUTIVE_STALLS="${LUCY_WEBUI_CONSECUTIVE_STALLS:-0}"
LUCY_WEBUI_REPLACE_FAILURES=0
LUCY_WEBUI_PENDING_GENERATION=""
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

# Only an admitted replacement starts an attempt. A running PID is not a
# successful startup. Once settled, further observations of this generation
# (including repeated startup timeouts during cooldown) cannot charge it again.
lucy_webui_settle_replacement() {
  local outcome="$1"
  if [[ "${outcome}" == "ready" ]]; then
    LUCY_WEBUI_PENDING_GENERATION=""
    lucy_webui_reset_replace_failures
    return 0
  fi
  [[ "${LUCY_WEBUI_PENDING_GENERATION}" == "${LUCY_WEBUI_GENERATION}" ]] || return 0
  LUCY_WEBUI_PENDING_GENERATION=""
  lucy_webui_record_replace_failure
  echo "[lucy] webui-replace: start_failed pid=${LUCY_PID} reason=${outcome} failures=${LUCY_WEBUI_REPLACE_FAILURES} generation=${LUCY_WEBUI_GENERATION}" >&2
}
