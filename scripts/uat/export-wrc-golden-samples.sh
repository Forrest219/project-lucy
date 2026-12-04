#!/usr/bin/env bash
set -euo pipefail

# REQ-0172 TB-172-W3 / R3-W1 — Wave 3 golden sample export.
# Captures the three Wave 3 read-face JSON snapshots for later deep-equality
# regression against a live instance (Docker demo / target-3m fixture).
#
# Usage:
#   LUCY_UAT_BASE_URL=http://127.0.0.1:55177 \
#   LUCY_UAT_ADMIN_TOKEN=<owner-session-cookie> \
#   LUCY_UAT_SUMMARY_AGENT_ID=<agent-id> \
#   LUCY_UAT_SUMMARY_ROLE_ID=<role-id> \
#   bash scripts/uat/export-wrc-golden-samples.sh <output-dir>
#
# Backend routes (verified against webui/server/admin/routes/):
#   GET /api/admin/row-policy/views/tables
#   GET /api/admin/authorization-summary/agent/:userId
#   GET /api/admin/authorization-summary/role/:roleId
#   GET /api/admin/access-map

BASE_URL="${LUCY_UAT_BASE_URL:?LUCY_UAT_BASE_URL required}"
COOKIE="${LUCY_UAT_ADMIN_TOKEN:?LUCY_UAT_ADMIN_TOKEN (session cookie) required}"
AGENT_ID="${LUCY_UAT_SUMMARY_AGENT_ID:?LUCY_UAT_SUMMARY_AGENT_ID required}"
ROLE_ID="${LUCY_UAT_SUMMARY_ROLE_ID:?LUCY_UAT_SUMMARY_ROLE_ID required}"
OUT="${1:?usage: export-wrc-golden-samples.sh <output-dir>}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GIT_SHA="$(cd "$REPO_ROOT" && git rev-parse --short HEAD)"
TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

mkdir -p "$OUT"

capture() {
  local name="$1" url="$2"
  local file="$OUT/${name}.json"
  echo "[wrc-golden] capturing $name from $url" >&2
  local code
  code="$(curl -sS -w '%{http_code}' -H "Cookie: $COOKIE" -H "Accept: application/json" \
    "$url" -o "$file")"
  if [[ "$code" != "200" ]]; then
    echo "[wrc-golden] FAIL $name HTTP $code; response: $(head -5 "$file" 2>/dev/null || echo "(empty)")" >&2
    return 1
  fi
  if ! node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$file" 2>/dev/null; then
    echo "[wrc-golden] FAIL $name: response is not valid JSON" >&2
    return 1
  fi
}

capture "row-policy-views" \
  "$BASE_URL/api/admin/row-policy/views/tables"
capture "authorization-summary-agent" \
  "$BASE_URL/api/admin/authorization-summary/agent/$AGENT_ID"
capture "authorization-summary-role" \
  "$BASE_URL/api/admin/authorization-summary/role/$ROLE_ID"
capture "access-map" \
  "$BASE_URL/api/admin/access-map"

cat > "$OUT/golden-manifest.json" << MANIFEST
{
  "format": "wrc-golden-sample-v1",
  "gitSha": "$GIT_SHA",
  "capturedAt": "$TS",
  "baseUrl": "$BASE_URL",
  "endpoints": [
    "row-policy-views",
    "authorization-summary-agent:$AGENT_ID",
    "authorization-summary-role:$ROLE_ID",
    "access-map"
  ]
}
MANIFEST

echo "[wrc-golden] 4 snapshots + manifest in $OUT (gitSha=$GIT_SHA)" >&2
