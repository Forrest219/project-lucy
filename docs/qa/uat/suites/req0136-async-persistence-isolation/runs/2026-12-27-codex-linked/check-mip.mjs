// Verify the two preflights. The formal performance decision is still blocked.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const m=read("mip"),images=read("rebuild");
assert.equal(m.before.image,images.previous);
assert.equal(m.after.image,images.image);
for(const [run,total,recent,expected] of [[m.before,750500,200486,5],[m.after,1001794,201054,0]]){
 const p=run.checks['mcp-perf'];
 assert.equal(p.length,38);
 assert.equal(p.filter(c=>c[3]==="FAIL").length,expected);
 assert.equal(run.checks.default.length,16);
 for(const checks of [p,run.checks.default])assert.equal(checks.filter(c=>c[3]==="SKIPPED").length,2);
 for(const [key,n] of [['全历史',total],['30 天',recent]]){
  const row=p.find(c=>c[0]==='MCP-PERF 审计调用行（'+key+'）');
  assert.equal(Number(row[2]),n);
  assert.equal(row[3]==="PASS",n>=Number(row[1].slice(2)));
 }
 assert.deepEqual(run.r0.map(r=>r[0]),["PASS","PASS"]);
}
assert.equal(m.tests.pass,"102");
assert(m.resume.includes("integrity ok"));
assert.equal(m.baselines.length,2);
assert(m.baselines.every(b=>!b.acceptedBy&&!b.acceptedAt&&b.status==="SEED_ONLY"));
console.log("MIP fixture checks verified. Formal baseline unavailable.");
