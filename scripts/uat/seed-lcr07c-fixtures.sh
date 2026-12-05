#!/usr/bin/env bash
set -euo pipefail

# REQ-0161 TB-161-D / R3-W1 — LCR-07C / AC11 fixture seed.
# Creates the fixture identities in a running Docker demo instance for the
# LCR-07C (concept→Wave-1 expansion, no full revocation) and LCR-11 (AC11
# warm baseline) test cases.
#
# Usage:
#   LUCY_UAT_BASE_URL=http://127.0.0.1:55177 \
#   LUCY_UAT_ADMIN_TOKEN=<owner-session-cookie> \
#   LUCY_UAT_MCP_URL=http://127.0.0.1:57881/mcp \
#   bash scripts/uat/seed-lcr07c-fixtures.sh <output-dir>
#
# Backend contracts (verified against source):
#   POST /api/admin/roles    — { dryRun: false, roleId, role: { description, allow } }
#   POST /api/admin/agents   — { dryRun: false, agent: { id, name, roles } }
#
# Concepts tools (verified against webui/server/ops/control-plane.ts):
#   write (managedAssetKinds=["governance"], connectionScoped=false):
#     lucy_ops_concept_scan / lucy_ops_concept_set_canonical / lucy_ops_concept_reject
#   read-only (write=false, managedAssetKinds=["governance"], connectionScoped=false):
#     lucy_ops_concept_list / lucy_ops_concept_show / lucy_ops_concept_summary
#
# Fixture identities:
#   uat_07c_concept_agent          — concepts write role (governance, write=true)
#   uat_07c_concept_readonly_agent — concepts read-only control role (governance, write=false)
#   uat_07c_readonly_agent         — plain data-plane Agent bound to LUCY_UAT_READONLY_ROLE
#   uat_07c_wave1_role             — Wave-1 tools (governance + semantic, exact connection)

BASE_URL="${LUCY_UAT_BASE_URL:?LUCY_UAT_BASE_URL required}"
COOKIE="${LUCY_UAT_ADMIN_TOKEN:?LUCY_UAT_ADMIN_TOKEN required}"
MCP_URL="${LUCY_UAT_MCP_URL:-http://127.0.0.1:57881/mcp}"
OUT="${1:?usage: seed-lcr07c-fixtures.sh <output-dir>}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GIT_SHA="$(cd "$REPO_ROOT" && git rev-parse --short HEAD)"
TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
CONNECTION="${LUCY_UAT_CONNECTION:-demo-mysql}"
READONLY_ROLE="${LUCY_UAT_READONLY_ROLE:-lucy_ops_reader}"

mkdir -p "$OUT"

post() {
  local path="$1" body="$2" outfile="$3"
  local code
  code="$(curl -sS -w '%{http_code}' -X POST \
    -H "Cookie: $COOKIE" -H "Content-Type: application/json" \
    "${BASE_URL}${path}" -d "$body" -o "$outfile")"
  if [[ "$code" != "200" ]]; then
    echo "[lcr07c] FAIL $path HTTP $code; response: $(head -5 "$outfile" 2>/dev/null || echo "(empty)")" >&2
    return 1
  fi
  echo "[lcr07c] OK $path" >&2
}

echo "[lcr07c] creating concepts-write role" >&2
post "/api/admin/roles" "$(node -e '
console.log(JSON.stringify({
  dryRun: false,
  roleId: "uat_07c_concepts_write",
  role: {
    description: "LCR-07C fixture: concepts write only (governance)",
    allow: {
      ops: [{
        tools: ["lucy_ops_concept_scan", "lucy_ops_concept_set_canonical", "lucy_ops_concept_reject"],
        asset_kinds: ["governance"]
      }]
    }
  }
}))')" "$OUT/role-concepts-write-response.json"

echo "[lcr07c] creating concepts-readonly control role" >&2
post "/api/admin/roles" "$(node -e '
console.log(JSON.stringify({
  dryRun: false,
  roleId: "uat_07c_concepts_readonly",
  role: {
    description: "LCR-07C control fixture: concepts read-only only (governance, write=false)",
    allow: {
      ops: [{
        tools: ["lucy_ops_concept_list", "lucy_ops_concept_show", "lucy_ops_concept_summary"],
        asset_kinds: ["governance"]
      }]
    }
  }
}))')" "$OUT/role-concepts-readonly-response.json"

echo "[lcr07c] creating wave1 role" >&2
post "/api/admin/roles" "$(CONNECTION="$CONNECTION" node -e '
console.log(JSON.stringify({
  dryRun: false,
  roleId: "uat_07c_wave1_role",
  role: {
    description: "LCR-07C fixture: Wave-1 governance+semantic",
    allow: {
      ops: [
        {
          tools: ["lucy_ops_connection_tables"],
          asset_kinds: ["governance"],
          connections: [process.env.CONNECTION]
        },
        {
          tools: ["lucy_ops_source_import"],
          asset_kinds: ["semantic"],
          connections: [process.env.CONNECTION]
        }
      ]
    }
  }
}))')" "$OUT/role-wave1-response.json"

echo "[lcr07c] creating concepts-write agent" >&2
post "/api/admin/agents" "$(node -e '
console.log(JSON.stringify({
  dryRun: false,
  agent: { id: "uat_07c_concept_agent", name: "uat_07c_concept_agent", roles: ["uat_07c_concepts_write"] }
}))')" "$OUT/agent-concept-response.json"

echo "[lcr07c] creating concepts-readonly control agent" >&2
post "/api/admin/agents" "$(node -e '
console.log(JSON.stringify({
  dryRun: false,
  agent: { id: "uat_07c_concept_readonly_agent", name: "uat_07c_concept_readonly_agent", roles: ["uat_07c_concepts_readonly"] }
}))')" "$OUT/agent-concept-readonly-response.json"

echo "[lcr07c] creating readonly agent (lucy_ops_reader)" >&2
post "/api/admin/agents" "$(READONLY_ROLE="$READONLY_ROLE" node -e '
console.log(JSON.stringify({
  dryRun: false,
  agent: { id: "uat_07c_readonly_agent", name: "uat_07c_readonly_agent", roles: [process.env.READONLY_ROLE] }
}))')" "$OUT/agent-readonly-response.json"

cat > "$OUT/fixture-manifest.json" << MANIFEST
{
  "format": "lcr07c-fixture-v1",
  "gitSha": "$GIT_SHA",
  "createdAt": "$TS",
  "baseUrl": "$BASE_URL",
  "mcpUrl": "$MCP_URL",
  "connection": "$CONNECTION",
  "readonlyRole": "$READONLY_ROLE",
  "roles": ["uat_07c_concepts_write", "uat_07c_concepts_readonly", "uat_07c_wave1_role"],
  "agents": ["uat_07c_concept_agent", "uat_07c_concept_readonly_agent", "uat_07c_readonly_agent"],
  "nextSteps": [
    "owner: issue tokens for fixture agents via existing token management",
    "test: verify concept agent MCP session lists only concepts tools",
    "test: owner confirms Wave-1 expansion for uat_07c_concept_agent (no additional full-token revocation; original token previews Wave-1)",
    "test: control — adding Wave-1 to uat_07c_concept_readonly_agent requires durable revocation of preexisting tokens first",
    "test: negative — ops same-group expansion rejected without owner review"
  ]
}
MANIFEST

echo "[lcr07c] 3 roles + 3 agents + manifest in $OUT (gitSha=$GIT_SHA)" >&2
