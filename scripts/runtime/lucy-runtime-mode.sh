# shellcheck shell=bash
# REQ-0171 Wave 4a — product runtime mode.
#
# LUCY_RUNTIME_MODE names the runtime instead of the stack of test flags the
# split overlays used to set. It expands into exactly those flags, so every
# existing consumer (entrypoint, lucy-supervisor, split processes, write
# ports) sees the same environment as with the overlays:
#   split      -> LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1
#                 (docker-compose.demo.split.yml)
#   split-wal  -> split + LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1
#                 (+ docker-compose.demo.split-wal.yml)
#   monolith   -> no flag; refuses an explicit LUCY_SPLIT_* flag
#   unset      -> no change (images run as before; explicit flags still work)
# The mode only adds flags, so harnesses that set flags directly keep working.
# Mirrored by webui/server/runtime/runtime-mode.ts; keep both in sync.
# Stock bash 3.2 compatible.

lucy_apply_runtime_mode() {
  local mode flag
  mode="$(printf '%s' "${LUCY_RUNTIME_MODE:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  case "${mode}" in
    "")
      return 0
      ;;
    monolith)
      for flag in LUCY_SPLIT_READONLY_TEST LUCY_SPLIT_RUNTIME LUCY_SPLIT_WAL_READONLY_TEST LUCY_SPLIT_WAL_WRITE_TEST; do
        if [[ "${!flag:-}" == "1" ]]; then
          echo "[lucy] LUCY_RUNTIME_MODE=monolith conflicts with ${flag}=1; refusing to start" >&2
          return 2
        fi
      done
      ;;
    split)
      export LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1
      ;;
    split-wal)
      export LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1
      ;;
    *)
      echo "[lucy] unsupported LUCY_RUNTIME_MODE=${LUCY_RUNTIME_MODE}; expected monolith, split or split-wal" >&2
      return 2
      ;;
  esac
}
