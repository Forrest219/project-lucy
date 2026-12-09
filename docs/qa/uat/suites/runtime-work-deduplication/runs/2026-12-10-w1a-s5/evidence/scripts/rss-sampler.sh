#!/bin/sh
# RWD-10 external RSS sampler (runs inside the lucy container via docker exec -d).
# Every 1 s: root = control-plane PID from the supervisor state file; sum VmRSS
# (/proc/<pid>/status) over root and all descendants. Output: epoch_ms pid gen kb nproc
out="$1"; dur="$2"
state=/data/lucy/.ktx-ui/supervisor/lucy-control-plane.state.json
end=$(( $(date +%s) + dur ))
: > "$out"
while [ "$(date +%s)" -lt "$end" ] && [ ! -f "$out.stop" ]; do
  pid=$(grep -o '"pid": *[0-9]*' "$state" 2>/dev/null | head -1 | tr -dc '0-9')
  gen=$(grep -o '"generation": *[0-9]*' "$state" 2>/dev/null | head -1 | tr -dc '0-9')
  if [ -n "$pid" ] && [ -d "/proc/$pid" ]; then
    tree=$(for d in /proc/[0-9]*; do
      st=$(cat "$d/stat" 2>/dev/null) || continue
      rest=${st##*) }
      set -- $rest
      echo "${d#/proc/} $2"
    done | awk -v root="$pid" '{pp[$1]=$2} END {
      keep[root]=1; changed=1
      while (changed) { changed=0; for (p in pp) if (!(p in keep) && (pp[p] in keep)) { keep[p]=1; changed=1 } }
      for (p in keep) print p }')
    kb=0; n=0
    for p in $tree; do
      v=$(awk '/^VmRSS:/{print $2}' "/proc/$p/status" 2>/dev/null)
      [ -n "$v" ] && { kb=$((kb + v)); n=$((n + 1)); }
    done
    echo "$(date +%s%3N) $pid $gen $kb $n" >> "$out"
  else
    echo "$(date +%s%3N) - - 0 0" >> "$out"
  fi
  sleep 1
done
