// Mechanism checks only. No suite verdict is inferred from these samples.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = name => JSON.parse(readFileSync(new URL(name + ".json", import.meta.url)));
const manifest = read("manifest");
const rows = (name, k) => read(name).map(x => x[k]).filter(Boolean);
const old = read("full").filter(x => x.phase === "full");
assert(old.length === 24 && old.every(x => x.security === "writer_command_failed"));
const frames = rows("full-frames", "frames");
assert(frames.length === old.length && frames.every(x => x[0].startsWith("security-commands.ts:57:")));
for (const name of ["full6", "full7"]) {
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
const proofs = prefix => {
  const events = read(prefix + "-commands");
  return events.filter(x => x.op === "receive" && x.kind === "audit.rebuildProof").map(e =>
    events.find(r => r.op === "reply" && r.tid === e.tid && r.g === e.g && r.id === e.id).results[0].ok);
};
assert.deepEqual(proofs("diag06-final"), Array(7).fill(false));
assert.equal(read("diag06-final-status").at(-1).audit.frozenKeys, 1);
assert.deepEqual(proofs("fault06-locks"), [true]);
assert.equal(read("fault06-locks-status").at(-1).audit.frozenKeys, 0);
assert(!read("diag06-matrix01-role").ok);
assert(read("fault06-matrix02-role").ok);
assert(read("baseline").every(b => b.status === "SEED_ONLY" && !b.acceptedAt));
console.log("Storage, rebuild, component and historical controls verified.");
assert.deepEqual(proofs("fault07-locks"), [true]);
const status = read("fault07-health").at(-1);
assert(status.audit.lastConfirmed >= 121 && !status.audit.frozenKeys && !status.security.frozenKeys);
const matrix = read("fault07-matrix02-role");
assert(matrix.ok && matrix.continuous && matrix.mcp.length === 43 && matrix.mcp.every(x => x.pass));
assert(matrix.cleanup.every(x => x.ok));
const auth = read("fault07-faults02-role");
assert(auth.ok && auth.held.status === 403 && auth.expiry.ok && auth.expiry.held.status === 403);
for (const arm of read("fault07-long02").arms) {
  assert(arm.replies.length === 6 && arm.replies.every(x => x.status === 503 && !x.rowCount));
  assert(arm.recovery.length === 3 && arm.recovery.every(x => x.ok));
}
const [seed, first, second] = read("boot");
assert(seed.operations === 1503 && first.run !== second.run);
for (const run of [first, second]) {
  assert.deepEqual(run.rows.map(r => r.verdict), ["received_only", "before_prepare", "prepared_unconfirmed"]);
  assert(run.rows.every(r => r.n === 501 && r.keys === 501));
}
const exits = read("live07-observed").events.filter(e => e.action === "confirmed_stall");
assert.equal(exits.length, 2);
assert(exits.every(x => x.status === 137 && x.parentSignal === "KILL"));
assert.equal(read("gate-b").summary.verdict, "FAIL");
const short = read("live07-short02");
assert.equal(short.stack.image, manifest.image);
assert(short.arms[2].recovery.every(r => r.status === 503 && r.errorCode === "SERVICE_DRAINING"));
const sse = read("live07-streams504-streams").stats;
const join = read("sse-join"), events = read("sse-commands");
assert(sse.waves.length === 1 && sse.waves[0].open === 100 && sse.waves[0].serverClosed === 18);
assert(join.rows.failed === 100 && join.rows.closed === 18 && join.rows.matched === 18);
assert.equal(new Map(join.identities).size, 100);
for (const [id, matched] of join.identities) {
  const received = events.filter(r => r.op === "receive" && r.ops.includes(id));
  assert.equal(received.filter(r => r.kind === "audit.log").length, matched);
  const results = received.filter(r => r.kind === "append").map(r => {
    const reply = events.find(x => x.op === "reply" && x.id === r.id && x.tid === r.tid && x.g === r.g);
    const result = reply.results[r.ops.indexOf(id)];
    assert(result.ok);
    return result.phase;
  });
  assert.deepEqual(results, ["received","request_admitted","response_prepared","response_failed"]);
}
console.log("Auth, recovery, two confirmed stalls and 82 unmatched disconnects reproduced in evidence.");
