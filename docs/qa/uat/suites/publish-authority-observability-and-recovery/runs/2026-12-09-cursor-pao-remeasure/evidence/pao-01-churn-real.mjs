
import { recordManualReindex } from "/app/webui/server/semantic-assets.ts";
import { readFileSync, existsSync } from "node:fs";
const root = "/data/lucy";
const sidePath = "/data/lucy/.ktx-ui/semantic-asset-releases.json";
const basePath = "/data/lucy/.ktx-ui/publish-workbench/baseline.json";
const before = existsSync(sidePath)
  ? JSON.parse(readFileSync(sidePath, "utf8")).records.length
  : 0;
const baseId = existsSync(basePath)
  ? JSON.parse(readFileSync(basePath, "utf8")).releaseId
  : null;
for (let i = 0; i < 105; i++) {
  await recordManualReindex(root, {
    force: false,
    actor: "pao-remeasure",
    reindex: { ok: true, exitCode: 0, stdout: "pao-churn", stderr: "" }
  });
}
const side = JSON.parse(readFileSync(sidePath, "utf8"));
const after = side.records.length;
const hasBaseline = baseId ? side.records.some((r) => r.id === baseId) : false;
console.log(JSON.stringify({
  ok: true,
  via: "recordManualReindex",
  module: "/app/webui/server/semantic-assets.ts",
  baseId,
  before,
  after,
  hasBaseline,
  appended: 105
}));
