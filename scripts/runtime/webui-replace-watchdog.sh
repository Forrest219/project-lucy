#!/usr/bin/env bash
# REQ-0316 G-01 — Watchdog budget-denied hold / cooldown recovery / circuit breaker.
# Sourced by docker-entrypoint.sh. Runtime must not depend on UAT scripts.

LUCY_WEBUI_CONSECUTIVE_STALLS="${LUCY_WEBUI_CONSECUTIVE_STALLS:-0}"
# Keep the same rolling horizon as authorization-write-liveness.REPLACE_WINDOW_MS.
# This in-memory list never edits the persisted admission budget.
LUCY_WEBUI_FAILURE_WINDOW_MS=$((30 * 60 * 1000))
LUCY_WEBUI_FAILURE_TIMES_MS=()
LUCY_WEBUI_REPLACE_FAILURES=0
LUCY_WEBUI_PENDING_GENERATION=""
LUCY_WEBUI_PENDING_FAILURE_MS=""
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
  local now="$1" observed="${2:-$1}" i kept=0
  # Compact the bounded list in-place, retaining exactly the failures in
  # (now - window, now]. Use original monotonic time even after a KTX gap.
  LUCY_WEBUI_FAILURE_TIMES_MS[LUCY_WEBUI_REPLACE_FAILURES]="${observed}"
  for ((i=0; i<=LUCY_WEBUI_REPLACE_FAILURES; i++)); do
    if (( now - LUCY_WEBUI_FAILURE_TIMES_MS[i] < LUCY_WEBUI_FAILURE_WINDOW_MS )); then
      LUCY_WEBUI_FAILURE_TIMES_MS[kept]="${LUCY_WEBUI_FAILURE_TIMES_MS[i]}"
      kept=$((kept + 1))
    fi
  done
  LUCY_WEBUI_REPLACE_FAILURES="${kept}"
}

lucy_webui_reset_replace_failures() {
  LUCY_WEBUI_FAILURE_TIMES_MS=()
  LUCY_WEBUI_PENDING_GENERATION=""
  LUCY_WEBUI_PENDING_FAILURE_MS=""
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
    lucy_webui_reset_replace_failures
    return 0
  fi
  [[ "${LUCY_WEBUI_PENDING_GENERATION}" == "${LUCY_WEBUI_GENERATION}" ]] || return 0
  LUCY_WEBUI_PENDING_GENERATION=""
  lucy_webui_record_replace_failure "$2" "${LUCY_WEBUI_PENDING_FAILURE_MS}"
  LUCY_WEBUI_PENDING_FAILURE_MS=""
  echo "[lucy] webui-replace: start_failed pid=${LUCY_PID} reason=${outcome} failures=${LUCY_WEBUI_REPLACE_FAILURES} generation=${LUCY_WEBUI_GENERATION}" >&2
}
