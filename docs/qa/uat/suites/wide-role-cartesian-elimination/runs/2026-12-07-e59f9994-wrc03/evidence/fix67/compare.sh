#!/bin/bash
set -euo pipefail
root=/Users/zhangxingchen/Projects/project-lucy
ev="$root/inbox/wrc03-fix67"
worktrees=/Users/zhangxingchen/.codex/worktrees
files=()
while IFS= read -r file; do files+=("$file"); done < "$ev/files.txt"
workers="${1:-1}"
suffix="${2:-}"
order=(control compare)
if [ "${3:-}" = reverse ]; then order=(compare control); fi
for type in "${order[@]}"; do
  (
    cd "$worktrees/fix67-$type/project-lucy"
    ln -s "$root/node_modules" node_modules
    ln -s "$root/webui/node_modules" webui/node_modules
    trap 'unlink node_modules; unlink webui/node_modules' EXIT
    { git rev-parse HEAD; git status --short --untracked-files=no; } > "$ev/${type}${suffix}-source.txt"
    codes=0
    (cd webui && env -u KTX_PROJECT_ROOT -u LUCY_AUDIT_DB ./node_modules/.bin/vitest run --maxWorkers="$workers" --reporter=json --outputFile="$ev/${type}${suffix}.json" "${files[@]}") > "$ev/${type}${suffix}-vitest.log" 2>&1 || codes=$?
    printf '%s\n' "$codes" > "$ev/${type}${suffix}-exit.txt"
  )
done
