
const fs = require("fs");
const path = require("path");
const root = process.env.KTX_PROJECT_ROOT || "/data/lucy";
const content = process.env.LUCY_CONTENT_ROOT || path.join(root, "config");
function find(cands) {
  for (const p of cands) if (fs.existsSync(p)) return p;
  return null;
}
const sidecar = find([
  path.join(content, ".lucy", "semantic-asset-releases.json"),
  path.join(root, "config", ".lucy", "semantic-asset-releases.json"),
  path.join(root, ".lucy", "semantic-asset-releases.json")
]);
const baselinePath = find([
  path.join(content, ".lucy", "publish-baseline.json"),
  path.join(root, "config", ".lucy", "publish-baseline.json"),
  path.join(root, ".lucy", "publish-baseline.json")
]);
if (!sidecar || !baselinePath) {
  console.log(JSON.stringify({ ok: false, error: "paths_missing", sidecar, baselinePath }));
  process.exit(2);
}
const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const side = JSON.parse(fs.readFileSync(sidecar, "utf8"));
const before = side.records.length;
const baseId = baseline.releaseId;
for (let i = 0; i < 105; i++) {
  side.records.push({
    id: "pao-churn-" + Date.now() + "-" + i,
    trigger: "webui_manual_reindex",
    createdAt: new Date().toISOString(),
    activationStatus: "confirmed",
    semanticExecutionStatus: "confirmed",
    reindexStatus: "succeeded",
    files: []
  });
}
const MAX = 100;
const visible = side.records.slice(-MAX);
const visibleIds = new Set(visible.map((r) => r.id));
const protectedExtras = side.records.filter((r) => !visibleIds.has(r.id) && r.id === baseId);
side.records = [...protectedExtras, ...visible];
fs.writeFileSync(sidecar, JSON.stringify(side, null, 2));
console.log(JSON.stringify({
  ok: true, sidecar, baselinePath, baseId, before,
  after: side.records.length,
  hasBaseline: side.records.some((r) => r.id === baseId)
}));
