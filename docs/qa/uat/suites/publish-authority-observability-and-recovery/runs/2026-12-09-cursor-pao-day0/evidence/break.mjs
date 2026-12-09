
import { readFileSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
const sidePath="/data/lucy/.ktx-ui/semantic-asset-releases.json";
const basePath="/data/lucy/.ktx-ui/publish-workbench/baseline.json";
copyFileSync(sidePath, "/tmp/pao-side-restore.json");
copyFileSync(basePath, "/tmp/pao-base-restore.json");
const baseline=JSON.parse(readFileSync(basePath,"utf8"));
const side=JSON.parse(readFileSync(sidePath,"utf8"));
const filtered=side.records.filter(r=>r.id!==baseline.releaseId);
writeFileSync(sidePath, JSON.stringify({...side, records:filtered}, null, 2));
console.log(JSON.stringify({ok:true, removed:baseline.releaseId, left:filtered.length}));
