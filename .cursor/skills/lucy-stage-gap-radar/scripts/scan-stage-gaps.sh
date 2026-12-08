#!/usr/bin/env bash
# lucy-stage-gap-radar: scan project-lucy specs currently at S3/S4 and print
# STAGE, FILE, PRIMARY_REQ, STATUS. Read-only. macOS stock bash 3.2 compatible.
set -u

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
if [ ! -d "$root/docs/specs" ] || [ ! -f "$root/docs/qa/uat/INDEX.md" ]; then
  echo "[lucy-stage-gap-radar] not in project-lucy root: $root" >&2
  exit 2
fi
cd "$root" || exit 2

tab="$(printf '\t')"
printf 'STAGE%sFILE%sPRIMARY_REQ%sSTATUS\n' "$tab" "$tab" "$tab"

for f in docs/specs/*.md; do
  [ -f "$f" ] || continue

  stage=$(awk -F'|' '/^\| *阶段 *\|/ {gsub(/^[ \t*]+|[ \t*]+$/,"",$3); print $3; exit}' "$f")
  case "$stage" in
    S3|S4|S4.1|S4.2) ;;
    *) continue ;;
  esac

  req=$(awk -F'|' '/^\| *(功能编号|稳定 ID|关联需求)/ {print $3; exit}' "$f" \
        | grep -oE 'REQ-[0-9]{3}-[0-9]{3}|REQ-[0-9]{4}' | head -1)
  [ -z "$req" ] && req=$(grep -oE 'REQ-[0-9]{3}-[0-9]{3}|REQ-[0-9]{4}' "$f" | sort -u | head -1)
  [ -z "$req" ] && req="-"

  status=$(awk -F'|' '/^\| *状态 *\|/ {gsub(/^[ \t*]+|[ \t*]+$/,"",$3); print $3; exit}' "$f")
  [ -z "$status" ] && status="(附件/无独立状态行)"

  printf '%s%s%s%s%s%s%s\n' "$stage" "$tab" "$f" "$tab" "$req" "$tab" "$status"
done | sort -t"$tab" -k1,1
