#!/usr/bin/env bash
# Doris FE/BE bootstrap for the isolated REQ-0137 UAT stack. UAT-only.
set -euo pipefail
sql() { mysql --protocol=TCP -h doris-fe -P 9030 -uroot --connect-timeout=5 "$@"; }
for _ in $(seq 1 120); do
  sql -e "SELECT 1" >/dev/null 2>&1 && break
  sleep 2
done
sql -e "ALTER SYSTEM ADD BACKEND '172.31.37.3:9050';" >/dev/null 2>&1 || true
for attempt in $(seq 1 90); do
  if sql < /init/doris.sql >/tmp/doris-init.log 2>&1; then
    echo "doris-init ok (attempt $attempt)"
    exit 0
  fi
  sleep 4
done
cat /tmp/doris-init.log >&2 || true
exit 1
