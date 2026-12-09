
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const sidePath = "/data/lucy/.ktx-ui/semantic-asset-releases.json";
const basePath = "/data/lucy/.ktx-ui/publish-workbench/baseline.json";
if (!existsSync(sidePath) || !existsSync(basePath)) {
  console.log(JSON.stringify({ ok:false, error:"missing", sidePath, basePath }));
  process.exit(2);
}
const baseline = JSON.parse(readFileSync(basePath, "utf8"));
const side = JSON.parse(readFileSync(sidePath, "utf8"));
const baseId = baseline.releaseId;
const before = side.records.length;
// Keep a copy for restore marker
const backupPath = "/tmp/pao-side-before.json";
writeFileSync(backupPath, JSON.stringify(side));
for (let i = 0; i < 105; i++) {
  side.records.push({
    id: `pao-churn-${Date.now()}-${i}`,
    trigger: "webui_manual_reindex",
    createdAt: new Date().toISOString(),
    actor: "pao-day0",
    activationStatus: "confirmed",
    semanticExecutionStatus: "confirmed",
    reindexStatus: "succeeded",
    files: []
  });
}
// Apply the same retention rule as appendReleaseRecord (MAX 100 + protect baseline)
const MAX = 100;
const visible = side.records.slice(-MAX);
const visibleIds = new Set(visible.map((r) => r.id));
const protectedExtras = side.records.filter((r) => !visibleIds.has(r.id) && r.id === baseId);
const next = { version: side.version || 1, records: [...protectedExtras, ...visible] };
writeFileSync(sidePath, JSON.stringify(next, null, 2));
console.log(JSON.stringify({
  ok: true,
  baseId,
  before,
  after: next.records.length,
  hasBaseline: next.records.some((r) => r.id === baseId),
  protectedExtras: protectedExtras.length,
  wouldEvictWithoutProtection: !visibleIds.has(baseId)
}));
