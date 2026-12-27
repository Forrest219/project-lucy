// Mechanism checks only. No suite verdict is inferred from these samples.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = name => JSON.parse(readFileSync(new URL(name + ".json", import.meta.url)));
const manifest = read("manifest");
const rows = (name, k) => read(name).map(x => x[k]).filter(Boolean);
for (const name of ["full8"]) {
  const data = read(name);
  assert(data.some(x => x.full && x.remaining === 0));
  const failures = data.filter(x => x.phase === "full");
  assert(failures.length === 12 && failures.every(x => x.security === "SECURITY_STORE_UNAVAILABLE" &&
    x.uncertain && x.audit === "SQLITE_IOERR_SHMSIZE"));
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
const events = read("sse-commands"), join = read("sse-join");
assert(join.rows.failed === 200 && join.rows.closed === 200 && join.rows.matched === 200);
assert.equal(new Map(join.identities).size, 200);
for (const [id, matched] of join.identities) {
  assert.equal(matched, 1);
  const logs = events.filter(r => r.op === "receive" && r.kind === "audit.log" && r.ops.includes(id));
  const results = logs.map(r => events.find(x => x.op === "reply" && x.pid === r.pid &&
    x.thread === r.thread && x.id === r.id && x.g === r.g).results[r.ops.indexOf(id)]);
  assert.equal(results.length, 2);
  assert(results[0].ok && !results[1].ok && results[1].code === "audit_log_mismatch");
}
assert.equal(read("burst7").rows.ids, 59);
assert.equal(read("burst8").rows.ids, 100);
assert.equal(read("burst8").batches.length, 7);
assert.equal(read("burst8").status.timeouts, 0);
for (const name of ["live08-matrix01-role","fault08-matrix02-role"]) {
  const matrix = read(name);
  assert(matrix.ok && matrix.continuous && matrix.mcp.length === 43 && matrix.mcp.every(x => x.pass));
  assert(matrix.cleanup.every(x => x.ok));
}
const [seed, first, second] = read("boot");
assert(seed.operations === 1503 && first.run !== second.run);
for (const run of [first,second]) assert(run.rows.length === 3 && run.rows.every(r => r.n === 501 && r.keys === 501));
console.log("Confirmed 200 duplicate writes rejected despite 200 complete durable rows. Candidate FAIL.");
