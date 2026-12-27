// Verify diagnostic reproducibility and script predicates independently of the formal gate.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const f=read("bench"),w=read("worker"),s=read("worker-summary");
for(const k of ['budget','environment','candidate','baseline'])assert.deepEqual(w[k],f[k]);
assert.deepEqual(s.diagnostic.sha256.slice(0,2),s.original.sha256);
assert.notEqual(s.diagnostic.sha256[2],s.original.sha256[1]);
assert.equal(s.recordCount,s.counts.reduce((n,c)=>n+c.at(-1),0));
assert.equal(w.cells.length,4);
function check(c){
 const n=Object.values(c.statusCounts).reduce((n,v)=>n+v,0);
 assert.equal(c.requests,n);
 assert.equal(c.okRequests,c.statusCounts['200']??0);
}
for(const [i,c] of w.cells.entries()){
 const b=f.cells[i];
 assert.equal(c.scenario,b.scenario);
 assert.equal(c.concurrency,b.concurrency);
 check(c.baseline);check(c.candidate);
 for(const q of ['p95','p99']){
  const delta=c.candidate[q+'Ms']-c.baseline[q+'Ms'];
  assert(Math.abs(delta-c.extraMs[q])<.002);
 }
 console.log(c.scenario,c.concurrency,c.extraMs.p95,c.extraMs.p99,c.pass);
}
const a=w.soak;
check(a);
assert.equal(a.concurrency,16);
assert.equal(a.seconds,300);
assert.equal(a.statusCounts['503']??0,a.status503);
assert.equal(a.securityPragmaSynchronous,2);
assert.equal(w.verdict==='pass',w.cells.every(c=>c.pass)&&a.pass);
console.log("Diagnostic only",a.requests,a.status503,a.auditWriteFailures,w.verdict);
