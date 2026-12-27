import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const x=read("identity"), y=read("identity-cleanup");
assert.equal(x.stack.image,read("manifest").image);
assert.deepEqual(x.stack,y.stack);
const call=t=>x.calls.find(r=>r.tag===t);
for(const t of ["create-readonly","create-viewer"]){
 assert.equal(call(t).status,400);
 assert.equal(call(t).code,"ADMIN_ROLE_INVALID");
}
assert.equal(call("owner").role,"owner");
assert.equal(call("operator").role,"operator");
assert.equal(call("anonymous").status,401);
assert(call("authorized-read").ok && call("recovery-read").ok);
assert(call("owner-only-write").status===403 && call("owner-only-write").code==="OWNER_REQUIRED");
assert.equal(call("cleanup").code,"FST_ERR_CTP_EMPTY_JSON_BODY");
assert(x.remaining===1 && y.calls.find(r=>r.tag==="cleanup").ok && y.remaining===0);
console.log("Verified actual role boundaries and cleanup. No standalone read-only site role.");
