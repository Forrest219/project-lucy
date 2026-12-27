import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const live=n=>read("live010b-"+n);
const m=read("manifest");
assert(m.wrongImageExit===2 && m.clocks.length===3 && m.clocks.every(([a,c,b])=>a<=c && c<=b));
assert(m.firstPreflight.down && m.firstPreflight.load.every(r=>r[0]>=10));
assert(Object.values(m.clones).every(r=>r.down && r.sha256===m.firstPreflight.clone));
assert(read("continuity").result.pass);
assert(live("fingerprint").revision===m.commit);
assert(live("initial").testing===false);
const p=live("pressure501-pressure"),a=live("matrix01-role"),b=live("browser01-browser"),r=live("role601-role"),s=live("streams501-streams");
for(const x of [p,a,b,r,s]) assert.equal(x.stack.image,m.image);
for(const x of [p,a,r,s]) {
 assert.equal(x.before.processRunId,read("continuity").before.processRunId);
 assert.equal(x.after.processRunId,x.before.processRunId);
}
assert(a.ok && a.continuous && a.mcp.length===43 && a.mcp.every(t=>t.pass) && a.cleanup.every(t=>t.ok));
assert(r.ok && r.post.ok && !r.revoked.ok && !r.pre.ok && !r.final.ok);
assert(p.early===0 && p.hold.events.received-p.initial.events.received===100);
assert.equal(p.hold.events.request_admitted,p.initial.events.request_admitted);
assert(p.replies.length===100 && p.replies.every(t=>t.valid));
assert.equal(p.post.events.request_admitted-p.initial.events.request_admitted,100);
assert.equal(p.post.unknown,0);
for (const t of [p,r,s]) assert(t.recovery.length===3 && t.recovery.every(x=>x.ok && x.rowCount===1));
assert(b.delete===200 && b.users.length===2 && b.users.every(t=>t.foreground && t.detailVisible && t.visibleCalls>0 && t.faultRoute.status===404));
console.log("Preflight, role, pressure and foreground controls passed");
