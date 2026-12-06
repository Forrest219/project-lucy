# shellcheck shell=bash
# REQ-0171 D171-03 (SC-07) — make sure the WAL access authority holds a
# completed legacy→WAL import before the split runtime boots on it.
#
# The import first creates .lucy-access/access.sqlite and then imports into it,
# so the file existing proves nothing: an interrupted import leaves an empty or
# schema-only database. The completion proof (marker + first policy revision,
# committed together) decides:
#   completed        -> skip; restarts never re-stage
#   absent | pending -> run the idempotent stage-access-wal
#   anything else    -> refuse; the caller stops the boot
#
# Sourced by docker-entrypoint.sh. Needs the split/WAL env the entrypoint was
# started with (stage-access-wal enforces it) and stock bash 3.2.

lucy_ensure_wal_authority_staged() {
  local project_root="$1" webui_root="$2" status_out stage_out
  if ! status_out="$(cd "${webui_root}" && node --import tsx server/access-store/wal-migration-status.ts --root "${project_root}" 2>&1)"; then
    echo "[lucy] WAL access authority state unverified: ${status_out}" >&2
    return 1
  fi
  case "${status_out}" in
    *'"status":"completed"'*)
      echo "[lucy] WAL access authority migration already completed; skipping stage" >&2
      return 0
      ;;
    *'"status":"absent"'*)
      echo "[lucy] fresh WAL volume: staging access authority migration" >&2
      ;;
    *'"status":"pending"'*)
      echo "[lucy] WAL access authority migration incomplete: re-running stage" >&2
      ;;
    *)
      echo "[lucy] WAL access authority state unverified: ${status_out}" >&2
      return 1
      ;;
  esac
  if ! stage_out="$(cd "${webui_root}" && node --import tsx server/runtime/start-split-test-plane.ts stage-access-wal 2>&1)"; then
    echo "[lucy] stage-access-wal failed: ${stage_out}" >&2
    return 1
  fi
  echo "[lucy] ${stage_out}" >&2
}
