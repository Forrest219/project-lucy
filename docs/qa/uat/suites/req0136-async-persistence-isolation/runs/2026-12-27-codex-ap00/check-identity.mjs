import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const x=read("identity");
function verify(z) {
 assert(z.stack.image===read("manifest").image && z.ownerConfirmed && z.operatorConfirmed);
 const tags=["login","owner","anonymous","create-readonly","create-viewer","create-operator","operator-login","operator","authorized-read","owner-only-write","recovery-read","check-no-side-effects","cleanup","verify","revoked-usage","revoked-export","revoked-export?pack=closure_v1","owner-still-authorized"];
 assert.deepEqual(z.calls.map(c=>c.tag),tags);
 for(const row of z.calls) {
  const [status,code]=row.tag==="anonymous"||row.tag.startsWith("revoked-")?[401,"AUTH_REQUIRED"]:
    ["create-readonly","create-viewer"].includes(row.tag)?[400,"ADMIN_ROLE_INVALID"]:
    row.tag==="owner-only-write"?[403,"OWNER_REQUIRED"]:[200,null];
  assert.equal(row.status,status);
  assert.equal(row.code,code);
  assert.equal(row.ok,status===200);
  if(status!==200)assert(!row.payload);
  if(["authorized-read","recovery-read","owner-still-authorized"].includes(row.tag))assert(row.usage);
  if(row.tag==="owner"||row.tag==="operator")assert.equal(row.role,row.tag);
 }
 assert(z.onlyOperator && z.remaining===0);
}
verify(x);
for (const mutate of [
 z=>z.calls[3].status=200,z=>z.calls[9].status=200,z=>z.calls[10].usage=false,
 z=>z.calls[14].payload=true,z=>z.calls[7].role="owner",z=>z.remaining=1
]) {const y=structuredClone(x);mutate(y);assert.throws(()=>verify(y));}
console.log("AP-00 Admin and Ops: 18 outcomes, 6 negative controls");
