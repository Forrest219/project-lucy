import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
const basePath = "/data/lucy/.ktx-ui/publish-workbench/baseline.json";
copyFileSync(basePath, "/tmp/pao-07-baseline-bak.json");
const b = JSON.parse(readFileSync(basePath, "utf8"));
writeFileSync(basePath, JSON.stringify({ ...b, releaseId: "pao-07-missing" }, null, 2));
console.log(JSON.stringify({ ok:true, previous: b.releaseId }));