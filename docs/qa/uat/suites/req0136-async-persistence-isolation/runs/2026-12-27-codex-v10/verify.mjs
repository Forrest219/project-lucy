// Mechanism checks only. No suite verdict is inferred from these samples.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for(const prefix of ["","repeat-"]) {
const read = name => JSON.parse(readFileSync(new URL(prefix + name + ".json", import.meta.url)));

const rows = (name, k) => read(name).map(x => x[k]).filter(Boolean);
for (const name of ["full10"]) {
  const data = read(name);
  assert(data.some(x => x.full && x.remaining === 0));
  const failures = data.filter(x => x.phase === "full");
  assert(failures.length === 12 && failures.every(x => x.security === "SECURITY_STORE_UNAVAILABLE" &&
    ((x.path === "resolved" && x.innerReason === "io_error" && !("uncertain" in x)) ||
     (x.path === "rejected" && x.uncertain === true)) && x.audit === "SQLITE_IOERR_SHMSIZE"));
  const recovered = data.filter(x => x.phase === "recovery");
  assert(recovered.length === 3 && recovered.every(x => x.security === "written" && x.audit === "written"));
  assert(data.some(x => x.initial === 59 && x.after === 60 && x.admitKeys === 1));
  assert.equal(data.filter(x => x.integrity === "ok").length, 2);
}
for (const db of ["security", "audit"]) {
  const requests = rows("candidate-" + db, "request");
  assert.equal(requests.length, 5);
  for (const [i, r] of requests.entries()) {
    assert.equal(r.http, i === 1 ? 503 : 200);
    assert.equal(r.calls, i === 1 ? 0 : 1);
    assert(!r.failures.length && r.canary === (i !== 1));
  }
  const target = requests[1];
  assert.equal(target.freeBefore, 0);
  assert(target[db === "security" ? "auditError" : "budgetError"]);
  assert(target.commands.some(cmd => cmd.code === (db === "security" ? "SECURITY_STORE_UNAVAILABLE" : "SQLITE_FULL")));
}
for (const [name, n] of [["safety", 41], ["ro2", 9]]) {
  const result = read(name).at(-1).summary;
  assert(result.executed === n && result.verified === n && !result.problems.length);
}
for (const method of ["lucy_query", "lucy_read_source"]) {
  const [r] = read("replay" + method);
  assert(r.oldExited && r.lateIgnored === 1 && r.final.refunds === 1 && !r.final.active && r.final.paired);
}
assert.equal(read("capacity").at(-1).result, "component-pass");
assert.equal(read("stream").at(-1).rows.length, 436);
const projection = read("projection").find(x => x.stage === "per-entry");
assert(projection.checked === 21 && !projection.orphanSources && projection.target === projection.mirror &&
  projection.mirror === projection.latest);
const [large,trial]=read("tx-trial");
assert(large.ordinaryAfter === 8 && large.priorityReads === 12);
assert.deepEqual(large.large.map(x=>x.size),[2,2]);
assert.deepEqual(trial.first.map(x=>x.unique),[16,1]);
assert(trial.first[0].msLeft<=1000 && trial.first[0].msLeft>0);
assert(trial.isolated===1 && trial.matched===16 && trial.stored===0 && trial.recovery && !trial.frozen);
assert.deepEqual(trial.rb,Array(3).fill("rejected"));
assert.deepEqual(trial.same,["fulfilled","rejected","fulfilled"]);
for (const diff of [0,1]) {
 const [r]=read(diff?"tx-mismatch":"tx-exact");
 assert(r.hit && r.recovery && r.initial===3 && r.final===diff && r.warnings===diff);
 assert(r.rows.n===3 && r.rows.distinctN===3 && r.counts["audit.log"]===1 && r.counts["audit.confirmLog"]===3);
 assert.deepEqual(r.rejected,Array(3).fill(["rejected","audit_commit_uncertain",true]));
 if(diff) assert.equal(r.block,"writer_unconfirmed");
}
console.log(prefix+"Component assertions passed");
}
