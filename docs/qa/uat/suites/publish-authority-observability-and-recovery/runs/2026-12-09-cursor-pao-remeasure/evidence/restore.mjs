import { copyFileSync } from "node:fs";
copyFileSync("/tmp/pao-07-baseline-bak.json", "/data/lucy/.ktx-ui/publish-workbench/baseline.json");
console.log(JSON.stringify({ ok:true }));