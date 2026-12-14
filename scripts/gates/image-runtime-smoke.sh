#!/usr/bin/env bash
# Run only against an explicitly selected, local test image.
set -euo pipefail
cd "$(dirname "$0")/../.."
export LUCY_VERIFY_IMAGE="${1:?supply a local linux/amd64 tag}"
compose=(docker compose -p "lucy-g5-$$" -f deploy/compose/docker-compose.image-purity.yml)
cleanup() {
  "${compose[@]}" down --timeout 10
}
trap cleanup EXIT
"${compose[@]}" run --rm --no-deps -T --entrypoint /bin/sh lucy -ec '
  ktx --version | grep -F "$LUCY_BUNDLED_KTX_VERSION"
  "/home/lucy/.ktx/runtime/$LUCY_BUNDLED_KTX_VERSION/.venv/bin/python" -c "import platform; assert platform.machine() == \"x86_64\""
  ktx --project-dir /app/project-template sl --connection-id customer-db validate ceo_metric_snapshot
'
if ! "${compose[@]}" up --pull never -d --wait --wait-timeout 240; then
  "${compose[@]}" logs --no-color --tail 80 | grep -Ei 'cannot find|not found|error:|failed|fatal:' | cut -c1-160 >&2 || true
  exit 1
fi
"${compose[@]}" exec -T lucy /app/scripts/runtime/docker-healthcheck.sh
"${compose[@]}" exec -T -w /app/webui lucy node --import tsx --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readHelpGuideAsset, readHelpHandbook } from "./server/help.ts";
import { auditTestFaultsEnabled } from "#lucy-hook/proxy/audit-test-faults";
assert.ok((await readHelpGuideAsset("index.html")).body.length);
assert.ok((await readHelpHandbook()).toc.length);
assert.equal(auditTestFaultsEnabled({LUCY_AUDIT_TEST_FAULTS:"1"}), false);
const ui = await fetch("http://127.0.0.1:5174/");
assert.ok(ui.ok && (await ui.text()).includes("/assets/"));
const init = token => fetch("http://127.0.0.1:7879/mcp", {
  method:"POST", headers: { authorization:"Bearer "+token, "content-type":"application/json",
    accept:"application/json, text/event-stream" },
  body:JSON.stringify({jsonrpc:"2.0",id:1,method:"initialize",params:{
    protocolVersion:"2025-03-26", capabilities:{}, clientInfo:{name:"local-g5",version:"1"}}}),
  signal:AbortSignal.timeout(30000)
});
assert.equal((await init("invalid")).status,401);
const ok = await init(readFileSync("/tmp/lucy-probe","utf8"));
assert.equal(ok.status,200);
assert.match(await ok.text(), /"serverInfo"/);
console.log("PASS local runtime: seed, restart, health, guide, handbook, static assets, MCP deny/allow");
JS
