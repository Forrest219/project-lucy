#!/bin/bash
set -euo pipefail
root=/Users/zhangxingchen/Projects/project-lucy
ev="$root/inbox/wrc03-fix67"
worktrees=/Users/zhangxingchen/.codex/worktrees
pattern='rejects an empty set, a template|SC-13 rejects expires_in 7d|disabling an Agent through the access.yaml writer cuts its stream and spares others|T1\.6 ghost role / disabled Agent existing 403s still pass'
for index in 1 2 3 4; do
  order=(control compare)
  if ((index%2==0)); then order=(compare control); fi
  for type in "${order[@]}"; do
    (
      cd "$worktrees/fix67-$type/project-lucy"
      ln -s "$root/node_modules" node_modules
      ln -s "$root/webui/node_modules" webui/node_modules
      trap 'unlink node_modules; unlink webui/node_modules' EXIT
      code=0
      (cd webui && env -u KTX_PROJECT_ROOT -u LUCY_AUDIT_DB ./node_modules/.bin/vitest run --maxWorkers=4 --testNamePattern "$pattern" --reporter=json --outputFile="$ev/$type-suspects-$index.json" server/__tests__/admin-agents.test.ts server/__tests__/admin-tokens.test.ts server/__tests__/mcp-revocation-stream.test.ts server/__tests__/spec-178-tools-list-compile-denial.test.ts) > "$ev/$type-suspects-$index.log" 2>&1 || code=$?
      printf '%s\n' "$code" > "$ev/$type-suspects-$index-exit.txt"
    )
  done
done
