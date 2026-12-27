// Restricted to the collected diagnostics. Cannot issue AP or MIP verdicts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = name => JSON.parse(readFileSync(new URL("./" + name + ".json", import.meta.url)));
const image = "sha256:fb1f4a13d8921e201c7e5f142964e74061d9fb68a096ab92560cf074c1fef432";
const truth = r => r.ok && r.status === 200 && r.rowCount === 1 && !r.isError;
function recovered(row) {
  assert.equal(row.recovery.length, 3);
  assert(row.recovery.every(truth));
}
function verify(data) {
  assert.equal(data.stack.image, image);
  assert.equal(data.arms.length, 5);
  assert.equal(data.r0, "PASS");
  assert(!data.load.overBudget);
  const run = data.arms[0].before.processRunId;
  assert(run);
  for (const [i, row] of data.arms.entries()) {
    assert.equal(row.before.processRunId, run);
    assert.equal(row.after.processRunId, run);
    assert.equal(row.file, ["idle", "security", "audit", "security", "audit"][i]);
    assert.equal(row.hold, i < 3 ? 1550 : 8400);
    assert.equal(row.replies.length, 6);
    assert(row.replies.every(r => i < 3 ? truth(r) : !r.ok && r.status === 503 && !r.rowCount));
    recovered(row);
    assert.equal(Object.keys(row.probes).length, 5);
    for (const key of ["host/api/livez", "host/api/readyz", "host/api/version", "loopback/livez", "loopback/liveness-progress"]) {
      const samples = row.probes[key];
      assert(samples.length > 0);
      if (key.startsWith("loopback")) assert.equal(samples.length, row.probe_end.ticks);
      const ms = samples.map(([,status,time,valid]) => {
        assert(status === 200 && valid && Number.isFinite(time) && time >= 0);
        return time;
      }).sort((a,b) => a-b);
      assert(ms[Math.ceil(ms.length * .99)-1] < 150);
    }
  }
}
const windows = read("candidate03-window01");
verify(windows);
for (const breakEvidence of [
  x => x.stack.image = "wrong",
  x => x.arms[0].probes["loopback/livez"].pop(),
  x => x.arms[2].probes["host/api/readyz"][2][1] = 503,
  x => x.arms[3].after.processRunId = "unexpected",
  x => x.arms[4].recovery[0].rowCount = 0,
  x => x.arms.pop(),
]) {
  const copy = structuredClone(windows);
  breakEvidence(copy);
  assert.throws(() => verify(copy), assert.AssertionError);
}
const historical = read("fault01-faults01");
assert(historical.hit && historical.released === 1 && historical.held.rowCount === 1 && !historical.ok);
const rev = read("fault02-faults01");
assert.equal(rev.stack.image, image);
assert(rev.hit && rev.released === 1 && rev.held.status === 403 && rev.held.rowCount === 0);
for (const row of [rev, read("candidate03-role01")]) {
  assert.equal(row.stack.image, image);
  assert.equal(row.invalid.status, 401);
  assert(truth(row.post));
  for (const denial of [row.pre, row.revoked, row.final]) {
    assert(denial.errorCode === "tool_forbidden" && denial.rowCount === 0);
  }
  assert(row.calls.every(r => r.status === 200));
  recovered(row);
}
for (const fault of rev.faults) recovered(fault);
const [seed, ...boots] = read("fault02-boot");
assert.equal(seed.operations, 1503);
assert.equal(boots.length, 2);
assert.notEqual(boots[0].run, boots[1].run);
for (const boot of boots) {
  assert.deepEqual(boot.rows.map(r => r.verdict), ["received_only", "before_prepare", "prepared_unconfirmed"]);
  assert(boot.rows.every(r => r.keys === 501 && r.n === 501));
}
const posts = read("candidate03-pressure01");
assert.equal(posts.stack.image, image);
assert.equal(posts.early, 0);
assert.equal(posts.hold.events.received - posts.initial.events.received, 100);
assert.equal(posts.hold.events.request_admitted, posts.initial.events.request_admitted);
assert.equal(posts.replies.length, 100);
assert(posts.replies.every(r => r.valid && r.status === 200 && r.operation));
assert.equal(new Set(posts.replies.map(r => r.operation)).size, 100);
recovered(posts);
const streams = read("candidate03-streams01");
assert.equal(streams.stack.image, image);
assert.equal(streams.stats.waves.length, 2);
for (const wave of streams.stats.waves) {
  assert(wave.open === 100 && wave.premature === 0 && wave.serverClosed === 100 && wave.statuses[200] === 100);
}
recovered(streams);
console.log("Collected candidate diagnostics verified, six offline negative controls rejected.");
const browser = read("candidate03-browser01");
assert.equal(browser.stack.image, image);
assert.equal(browser.delete, 200);
assert.deepEqual(browser.users.map(u => u.role), ["owner","operator"]);
assert(browser.users.every(u => u.foreground && u.detailVisible && u.visibleCalls > 0 &&
  u.errors === 0 && u.apis.length >= 2 && u.apis.every(a => !a.failed) && u.faultRoute.status === 404));
for (const group of [browser.active, browser.remaining]) {
  assert.equal(group.length, 3);
  assert(group.every(r => r.status === 200 && r.asOf && r.ok));
}
assert.equal(browser.revoked.length, 3);
assert(browser.revoked.every(r => r.status === 401 && !r.dataPresent && !r.ok));
const final = read("candidate03-after-browser");
assert(!final.testing && !final.security.duplicateTerminals && !final.audit.orphans && !final.audit.unknown);
assert.equal(final.security.high, final.audit.cursor[0].last_seq);
const storage = read("storage");
assert(storage.some(r => r.full && r.remaining === 0));
for (const phase of ["readonly", "full"]) {
  const row = storage.find(r => r.phase === phase);
  assert.equal(row.security, "SECURITY_STORE_UNAVAILABLE");
  assert.equal(row.audit, phase === "readonly" ? "SQLITE_READONLY" : "SQLITE_IOERR_SHMSIZE");
}
assert.equal(storage.filter(r => r.phase === "recovery" && r.audit === "written" && r.security === "written").length,3);
const pair = storage.find(r => r.initial === 59);
assert.deepEqual(pair.actions.slice().sort(), ["allow","stop"]);
assert(pair.after === 60 && pair.admitKeys === 1);
console.log("Browser observations, session removal, counters and isolated storage controls verified.");
