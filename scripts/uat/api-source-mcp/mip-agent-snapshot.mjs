// Run from the repository root. Send --sql only to the isolated demo-db
// mysql client (-N -B). Pipe its TSV to --verify without saving raw rows.
import { readFileSync } from "node:fs";
import { independentTruth, readOnlySql, verifySnapshot } from "./mip-agent-oracle.mjs";
if (process.argv[2] === "--sql") {
  process.stdout.write(readOnlySql);
} else if (process.argv[2] === "--verify") {
  const {data, seedSha256, queriesSha256} = independentTruth("examples/docker-demo/mysql/01-init.sql");
  const ok = verifySnapshot(data,readFileSync(0,"utf8"));
  console.log(JSON.stringify({at:new Date().toISOString(),ok,seedSha256,queriesSha256,
    groupCounts:Object.values(data).map(rows=>rows.length)}));
  if (!ok) process.exitCode=1;
} else {
  console.error("expected --sql or --verify");
  process.exitCode=2;
}
