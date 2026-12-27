import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
const day = key => JSON.parse(readFileSync(new URL("../2026-12-27-codex-ap00/"+key+".json",import.meta.url)));
const cases=day("safety").flatMap(x=>x.request?[x.request]:[]);
for(const [label,status,reads,calls,visible,terminal] of [
 ["normal",200,1,1,true,"response_delivered"],
 ["invalid",401,0,0,false,undefined],
 ["malformed",400,1,0,false,"received"],
 ["received-late",503,0,0,false,"received"],
 ["admitted-close",0,1,0,false,"response_failed"],
 ["prepare-close",0,1,1,false,"response_failed"]
]){
 const matches=cases.filter(x=>x.label===label);
 assert.equal(matches.length,1);
 const [r]=matches;
 assert.deepEqual([r.http,r.bodyReads,r.calls,r.canary,r.acks.at(-1)?.phase],[status,reads,calls,visible,terminal]);
 if(label==="prepare-close") assert.equal(r.acks.at(-2)?.phase,"response_prepared");
}
const projection=day("projection");
const stage=name=>projection.find(x=>x.stage===name);
const multiset=stage("same-key-multiset");
assert.equal(multiset.id,multiset.reorderedId);
assert.deepEqual(multiset.rejected,["removed-duplicate","changed-duplicate","different-parent"]);
const trace=stage("trace-before-evidence");
assert(trace.traceRollback && trace.traceFailures15m===1);
const all=stage("per-entry");
assert.deepEqual(all.rows,[21,63]);
assert.deepEqual(all.quickCheck,["ok","ok"]);
assert(!all.orphanSources && all.latest===all.mirror && all.target===all.latest);
const gap=day("fault0ap00-gap01-browser");
assert.deepEqual(gap.windows.filter(w=>w.state==="settled").map(w=>[w.missing,w.metadata,w.noTerminal,w.duplicate]),[[1,0,0,0],[0,1,0,0]]);
assert.equal(day("after-gap").orphan,0);
console.log("Linked evidence subset verified");
