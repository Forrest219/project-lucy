
import { copyFileSync } from "node:fs";
copyFileSync("/tmp/pao-side-restore.json", "/data/lucy/.ktx-ui/semantic-asset-releases.json");
copyFileSync("/tmp/pao-base-restore.json", "/data/lucy/.ktx-ui/publish-workbench/baseline.json");
console.log(JSON.stringify({ok:true}));
