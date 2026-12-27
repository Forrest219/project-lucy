import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const input = {time:1711111111000, durationMs:201.22, msg:"tool.end", tool:"sl_query", outcome:"ok", extra:"do-not-export"};
const run = events => spawnSync(process.execPath,[fileURLToPath(new URL("./mip-ktx-times.mjs",import.meta.url))],
  {encoding:"utf8",input:events.join("\n")});
test("only numeric successful query completion data survives KTX log extraction", () => {
  const invalid = [{tool:"sl_catalog"},{outcome:"error"},{msg:"tool.start"},{durationMs:-1},{time:null},
    {durationMs:"201ms"}].map(p=>JSON.stringify({...input,...p}));
  invalid.push('{"msg":"tool.end","extra":"do-not-export",');
  const rejected = run(invalid);
  assert.equal(rejected.status,1);
  assert.equal(rejected.stdout+rejected.stderr,"");
  const ok = run([...invalid, "2026-12-27T08:00:00Z "+JSON.stringify(input)]);
  assert.equal(ok.status,0);
  assert.equal(ok.stderr,"");
  assert.deepEqual(JSON.parse(ok.stdout),{time:input.time,durationMs:input.durationMs});
});
