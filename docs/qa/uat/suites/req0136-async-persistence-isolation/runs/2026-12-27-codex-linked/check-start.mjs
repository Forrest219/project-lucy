// Short diagnostic windows with a read-only mounted observer, not AP-10.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const a=read("startseed"),b=read("startbare"),main=read("soak");
assert.equal(a.clone,b.clone);
assert.notEqual(a.clone,main.clone);
assert.deepEqual(a.source,b.source);
for(const s of [a,b]){
 assert.equal(s.image,main.image);
 assert.equal(s.soakMs,12000);
 assert.equal(s.verdict,"FAIL");
 assert.equal(s.cleanup.shaMatchesBackup,true);
 assert.equal(s.revoke[1].issued,0);
 assert.equal(s.calls.length,150);
 const col=key=>s.columns.split(" ").indexOf(key);
 const missed=s.calls.filter(x=>x[col("missed")]);
 const refused=s.calls.filter(x=>x[col("status")]===503);
 assert.equal(missed.length,5);
 assert.equal(refused.length,s===a?21:3);
 assert.equal(s.seeds.filter(x=>x.inserted===3000).length,s===a?1:0);
 const cmds=s.audit.filter(([kind,send])=>kind==="trace.purge"&&send<6000);
 const ms=Math.round(cmds.reduce((n,r)=>n+r[4]-r[3],0));
 assert.equal(ms,s===a?2305:50);
 console.log(s.arm,{missed:missed.length,refused:refused.length,commands:cmds.length,ms});
}
