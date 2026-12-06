# shellcheck shell=bash
# REQ-0171 Wave 4a (SC-07) — preserved-volume upgrade onto the WAL access authority.
# Sourced by upgrade-lucy.sh; runs after the image build, before the recreate.
#
#   - The target is the runtime the recreated container will run: the resolved
#     compose environment expanded by scripts/runtime/lucy-runtime-mode.sh.
#   - A volume already cut over to WAL is never switched back to the legacy
#     authority here: legacy would serve a policy that no longer matches WAL
#     (lost writes, resurrected revoked Tokens). Rollback goes through the bundle.
#   - First migration: stop the old container, take a consistent backup, run the
#     entrypoint's idempotent stage (D171-03) in a one-shot container of the new
#     image. If it fails, the old container is restarted on its own image and
#     the legacy authority, and the upgrade fails.
#   - Rollback bundle (policy, receipts and ALL revoked_tokens) under
#     /data/lucy/.lucy-rollback. Active guards or unconverged operations block
#     the export. A volume that was already migrated is exported with the runtime
#     stopped. The migration import itself records persisted=1, runtime_ack=0
#     until the first live runtime activates policyRev 1, so right after the first
#     migration the export can never succeed offline: it runs in wal_lane_finish,
#     inside the healthy upgraded container, once that acknowledgement converged.
#   - Once the migration completed, a later failure never falls back to legacy.
#
# Callers provide ROOT, COMPOSE, SERVICE, VOLUME_KIND, VOLUME_FULL, VOLUME_BIND,
# EXPECTED_IMAGE, UPGRADED_CONTAINER, BACKUP_DIR, BACKUP_FILE,
# BEFORE_SNAPSHOT(_CAPTURED), run_step and maybe_backup_volume. Every failure is returned explicitly (callers invoke
# these functions in `||` lists, where errexit is off). Stock bash 3.2.

WAL_TARGET=""
WAL_PRE_STATUS=""
WAL_MIGRATED_NOW=0
WAL_BUNDLE_DIR=""
WAL_BUNDLE_PROBLEM=""
WAL_BUNDLE_ROOT="/data/lucy/.lucy-rollback"

# $1: resolved runtime env as KEY=VALUE words (upgrade-lucy-cli.mjs volume-info).
wal_lane_resolve_target() {
  local pairs="$1" target
  # shellcheck disable=SC2086 # KEY=VALUE words, validated by volume-info
  if ! target="$(env -i PATH="${PATH}" ${pairs} "${BASH:-bash}" -c '
      . "$1" && lucy_apply_runtime_mode || exit 2
      if [[ "${LUCY_SPLIT_READONLY_TEST:-0}" == "1" && "${LUCY_SPLIT_WAL_READONLY_TEST:-0}" == "1" &&
            ( "${LUCY_SPLIT_RUNTIME:-0}" == "1" || "${LUCY_WEBUI_TEST_PROFILE:-0}" == "1" ) ]]; then
        echo wal
      else
        echo legacy
      fi' _ "${ROOT}/scripts/runtime/lucy-runtime-mode.sh")"; then
    echo "[lucy-upgrade] FAIL: the lucy service environment is not a valid LUCY_RUNTIME_MODE" >&2
    return 2
  fi
  WAL_TARGET="${target}"
}

wal_lane_data_source() {
  if [[ "${VOLUME_KIND}" == "named" ]]; then printf '%s' "${VOLUME_FULL}"; else printf '%s' "${VOLUME_BIND}"; fi
}

# $1 stage, $2 seconds, $3 entrypoint, rest: arguments. One-shot container of the new image.
wal_lane_oneshot() {
  local stage="$1" seconds="$2" entry="$3"
  shift 3
  run_step "${stage}" "${seconds}" docker run --rm --entrypoint "${entry}" \
    -v "$(wal_lane_data_source):/data/lucy" -w /app/webui \
    -e KTX_PROJECT_ROOT=/data/lucy -e LUCY_RUNTIME_MODE=split-wal \
    "${EXPECTED_IMAGE}" "$@"
}

# $1 command output (last line is one JSON object), $2 dotted field path.
wal_lane_json_field() {
  printf '%s' "$1" | node -e '
    let text = "";
    process.stdin.on("data", (chunk) => { text += chunk; }).on("end", () => {
      let value;
      try { value = JSON.parse(text.trim().split("\n").pop() || ""); } catch { process.exit(1); }
      for (const key of process.argv[1].split(".")) value = value == null ? undefined : value[key];
      if (value === undefined || value === null) process.exit(1);
      process.stdout.write(String(value));
    });' "$2"
}

wal_lane_probe_status() {
  local out status
  out="$(wal_lane_oneshot wal-status 60 node --import tsx server/access-store/wal-migration-status.ts --root /data/lucy)" || return 1
  status="$(wal_lane_json_field "${out}" status)" || return 1
  case "${status}" in
    absent|pending|completed) WAL_PRE_STATUS="${status}" ;;
    *) return 1 ;;
  esac
}

# $1: id of the container stopped for the migration (may be empty).
wal_lane_restore_old() {
  [[ -n "$1" ]] || return 0
  if run_step wal-restore-old 60 docker start "$1" >/dev/null; then
    echo "[lucy-upgrade] previous container $1 restarted on its original image and the legacy authority" >&2
  else
    echo "[lucy-upgrade] FAIL: could not restart the previous container $1; start it manually (docker start $1)" >&2
  fi
}

# $1 stage, $2 seconds, rest: entrypoint and arguments. Runs in the upgraded
# container when WAL_CLI_CONTAINER is set (the runtime is live), else in a one-shot
# container of the new image (the runtime is stopped).
wal_lane_cli() {
  local stage="$1" seconds="$2"
  shift 2
  if [[ -n "${WAL_CLI_CONTAINER:-}" ]]; then
    run_step "${stage}" "${seconds}" docker exec -w /app/webui "${WAL_CLI_CONTAINER}" "$@"
  else
    wal_lane_oneshot "${stage}" "${seconds}" "$@"
  fi
}

# $1: seconds to wait for the migration's runtime acknowledgement (default 0).
# Only `unsettled_operations` is retried; any other outcome is final. Never fails
# the caller: a missing bundle is reported through WAL_BUNDLE_PROBLEM.
wal_lane_export_bundle() {
  local wait_seconds="${1:-0}" interval="${WAL_LANE_ACK_INTERVAL:-3}" waited=0
  local out status reason verify revoked
  [[ "${interval}" -ge 1 ]] 2>/dev/null || interval=1
  WAL_BUNDLE_PROBLEM=""
  WAL_BUNDLE_DIR=""
  while :; do
    out="$(wal_lane_cli wal-bundle-export 60 node --import tsx server/access-store/wal-rollback-cli.ts \
      export --root /data/lucy --bundle-root "${WAL_BUNDLE_ROOT}")" || true
    status="$(wal_lane_json_field "${out}" status)" || status="failed"
    reason="$(wal_lane_json_field "${out}" reason)" || reason="no_result"
    if [[ "${status}" == "blocked" && "${reason}" == "unsettled_operations" && "${waited}" -lt "${wait_seconds}" ]]; then
      sleep "${interval}"
      waited=$((waited + interval))
      continue
    fi
    break
  done
  if [[ "${status}" != "published" && "${status}" != "already_published" ]]; then
    WAL_BUNDLE_PROBLEM="export ${status}: ${reason}"
    echo "[lucy-upgrade] rollback bundle not exported (${WAL_BUNDLE_PROBLEM})" >&2
    return 0
  fi
  WAL_BUNDLE_DIR="$(wal_lane_json_field "${out}" bundleDir)" || WAL_BUNDLE_DIR=""
  verify="$(wal_lane_cli wal-bundle-verify 60 node --import tsx server/access-store/wal-rollback-cli.ts \
    verify --bundle "${WAL_BUNDLE_DIR}")" || true
  if [[ -z "${WAL_BUNDLE_DIR}" || "$(wal_lane_json_field "${verify}" status || true)" != "verified" ]]; then
    WAL_BUNDLE_PROBLEM="verify refused: ${WAL_BUNDLE_DIR:-no bundle directory}"
    WAL_BUNDLE_DIR=""
    echo "[lucy-upgrade] rollback bundle not verified (${WAL_BUNDLE_PROBLEM})" >&2
    return 0
  fi
  revoked="$(wal_lane_json_field "${verify}" manifest.counts.revokedTokens)" || revoked="unknown"
  echo "[lucy-upgrade] rollback bundle verified: ${WAL_BUNDLE_DIR} (in the data volume; revoked_tokens=${revoked})"
}

# After build, before recreate. Returns 2 for a refused rollback, 1 for any other failure.
wal_lane_prepare() {
  local old_container
  # A legacy upgrade of data that never held a WAL authority (per the preserve
  # snapshot) runs exactly as before; without a snapshot the probe decides.
  if [[ "${WAL_TARGET}" != "wal" && "${BEFORE_SNAPSHOT_CAPTURED:-0}" -eq 1 &&
        "${BEFORE_SNAPSHOT:-}" != *".lucy-access/access.sqlite|"* ]]; then
    return 0
  fi
  if ! wal_lane_probe_status; then
    echo "[lucy-upgrade] FAIL: cannot establish the WAL migration state of the data; the running container was not touched" >&2
    return 1
  fi
  echo "[lucy-upgrade] runtime target=${WAL_TARGET} wal_migration=${WAL_PRE_STATUS}"
  if [[ "${WAL_TARGET}" != "wal" ]]; then
    if [[ "${WAL_PRE_STATUS}" == "completed" ]]; then
      echo "[lucy-upgrade] FAIL: this data already runs on the WAL access authority; refusing to switch it back to the legacy authority (lost policy writes, resurrected revoked Tokens). Keep LUCY_RUNTIME_MODE=split-wal, or roll back through the rollback bundle (wal-rollback-cli.ts verify/stage) on a stopped runtime." >&2
      return 2
    fi
    return 0
  fi
  old_container="$(run_step wal-old-container 15 "${COMPOSE[@]}" ps -q "${SERVICE}")" || return 1
  if [[ -n "${old_container}" ]]; then
    # compose stop honours stop_grace_period (whole-instance drain).
    run_step wal-stop 50 "${COMPOSE[@]}" stop "${SERVICE}" >/dev/null || return 1
  fi
  if [[ "${WAL_PRE_STATUS}" != "completed" ]]; then
    if [[ -z "${BACKUP_FILE}" ]]; then
      BACKUP_DIR="${BACKUP_DIR:-inbox/backups}"
      if ! maybe_backup_volume; then
        echo "[lucy-upgrade] FAIL: pre-migration backup failed" >&2
        wal_lane_restore_old "${old_container}"
        return 1
      fi
    fi
    if [[ -z "${BACKUP_FILE}" ]]; then
      echo "[lucy-upgrade] WARN: bind-mounted data is not backed up automatically; keep your own copy before relying on the migration" >&2
    fi
    if ! wal_lane_oneshot wal-stage 180 bash -c '. /app/scripts/runtime/lucy-runtime-mode.sh && lucy_apply_runtime_mode && . /app/scripts/runtime/lucy-wal-stage.sh && lucy_ensure_wal_authority_staged /data/lucy /app/webui'; then
      echo "[lucy-upgrade] FAIL: legacy→WAL migration failed (backup: ${BACKUP_FILE:-none})" >&2
      wal_lane_restore_old "${old_container}"
      return 1
    fi
    WAL_MIGRATED_NOW=1
    echo "[lucy-upgrade] legacy→WAL migration completed (backup: ${BACKUP_FILE:-none}); rollback bundle follows once the new runtime acknowledged policyRev 1"
    return 0
  fi
  wal_lane_export_bundle
}

# The recreated WAL runtime did not become healthy.
wal_lane_boot_failed() {
  [[ "${WAL_TARGET}" == "wal" ]] || return 0
  echo "[lucy-upgrade] the WAL runtime did not become healthy. The data is on the WAL authority, so the legacy path is not restored automatically (it would diverge from WAL). Backup: ${BACKUP_FILE:-none}; rollback bundle: ${WAL_BUNDLE_DIR:-none}." >&2
}

# After health and the preservation check. $1 = 1 when health was skipped.
wal_lane_finish() {
  local out status
  [[ "${WAL_TARGET}" == "wal" ]] || return 0
  if [[ "$1" -ne 1 ]]; then
    out="$(run_step wal-status-running 60 docker exec -w /app/webui "${UPGRADED_CONTAINER}" \
      node --import tsx server/access-store/wal-migration-status.ts --root /data/lucy)" || out=""
    status="$(wal_lane_json_field "${out}" status)" || status="unverified"
    if [[ "${status}" != "completed" ]]; then
      echo "[lucy-upgrade] FAIL: the running WAL runtime reports migration=${status}" >&2
      return 1
    fi
  fi
  if [[ "${WAL_MIGRATED_NOW}" -eq 1 ]]; then
    if [[ "$1" -eq 1 ]]; then
      WAL_BUNDLE_PROBLEM="runtime health was skipped, so the acknowledgement of policyRev 1 was not awaited"
      echo "[lucy-upgrade] WARN: rollback bundle not exported (${WAL_BUNDLE_PROBLEM}); export it once the runtime is healthy (wal-rollback-cli.ts export)" >&2
    else
      WAL_CLI_CONTAINER="${UPGRADED_CONTAINER}" wal_lane_export_bundle "${WAL_LANE_ACK_WAIT:-120}"
    fi
  fi
  if [[ -n "${WAL_BUNDLE_PROBLEM}" ]]; then
    if [[ "${WAL_MIGRATED_NOW}" -eq 1 && "$1" -ne 1 ]]; then
      echo "[lucy-upgrade] FAIL: migrated to WAL but no verified rollback bundle (${WAL_BUNDLE_PROBLEM}); the pre-migration backup is ${BACKUP_FILE:-none}. Rerun the export once the runtime acknowledged policyRev 1 (wal-rollback-cli.ts export)" >&2
      return 1
    fi
    echo "[lucy-upgrade] WARN: rollback bundle not refreshed (${WAL_BUNDLE_PROBLEM}); the previous bundle under ${WAL_BUNDLE_ROOT} stays as is" >&2
  fi
  echo "[lucy-upgrade] wal authority ok migrated_now=${WAL_MIGRATED_NOW} rollback_bundle=${WAL_BUNDLE_DIR:-none} backup=${BACKUP_FILE:-none}"
}
