// This is a forensic consistency check. The recorded candidate still fails AP-05.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = f => JSON.parse(readFileSync(new URL(f + ".json", import.meta.url)));
const MiB = 2 ** 20;
const historical = read("historical");
for (const [name, first, expected] of [["live09b", 229, 83], ["stream09", 184, 75]]) {
  const { rows, projection, reads } = historical[name];
  const i = rows.findIndex(r => r[4] === 503);
  const [n, , arrival, head] = rows[i];
  assert.equal(n, first);
  assert.equal(rows.filter(r => r[4] === 503).length, expected);
  const prior = rows.slice(0, i);
  const acked = prior.filter(r => r[5]?.[3] < arrival).length;
  assert.equal(i - acked, 111);
  assert.equal(projection.filter(([, queued, start]) => queued < arrival && start > head).length, 1);
  const window = Math.max(...rows.slice(0, 180).map(r => r[3]));
  assert.equal(reads.filter(r => r[3] <= window).length, 90);
  // Retrospective only. Earlier sequence numbers can still be awaiting admission.
  for (const [idx, r] of rows.entries()) {
    const outstanding = rows.slice(0, idx).filter(t => t[4] !== 503 && !(t[5]?.[3] < r[3]));
    if (r[4] === 503) assert.equal(outstanding.length, 111);
    else assert(outstanding.length < 111);
  }
  console.log(name, { first, ms: head - arrival, prior: i, acked, expected });
}
const { arms, image } = read("replicas");
assert.equal(new Set(Object.values(arms).map(a => a.snapshot)).size, 1);
assert.notEqual(read("manifest").image, image);
for (const [name, a] of Object.entries(arms)) {
  assert.equal(a.requests.stack.image, image);
  assert(a.clean && a.requests.before.pid === a.requests.after.pid);
  if (a.tail) assert(Object.values(a.tail).every(b => b === 0));
}
function replay(name, rows) {
  const arm = arms[name], held = new Map(), charges = new Map(), denied = [], failures = [];
  const finished = new Set(), busy = new Set(), requests = new Map();
  let bytes = 0, peak = 0;
  for (const [ms, ev, n, arg, amount, total, count] of rows) {
    if (ev === "+" || ev === "-") {
      if (ev === "+") {
        assert(!held.has(arg) && amount > 0);
        held.set(arg, { n, amount });
      } else {
        assert.equal(held.get(arg)?.amount, -amount);
        held.delete(arg);
      }
      bytes += amount;
      peak = Math.max(peak, bytes);
      assert.equal(bytes, total);
      assert.equal(held.size, count);
    } else if (ev === "charge") charges.set(arg, amount);
    else if (ev === "request") requests.set(n, ms);
    else if (ev === "finish") finished.add(n);
    else if (ev === "busy") busy.add(n);
    else if (ev === "head" && arg === 503) {
      if (!failures.length) console.log(name, { first503: n, ms: ms - requests.get(n) });
      failures.push(n);
    } else if (ev === "deny") {
      assert.equal(bytes, amount);
      assert.equal(held.size, arg);
      assert(arg < 512 && bytes + total > 896 * MiB);
      if (!denied.length) {
        const { first } = arm, a = first.reserve.ordinary.audit;
        assert.equal(first.reserve.reason, "audit");
        assert(!a.paused && !a.draining && !a.sealed);
        assert.equal(first.reserve.n, n);
        assert.equal(first.timeoutBefore, 0);
        assert.equal(a.bytes, bytes);
        assert.equal(a.maxBytes, 896 * MiB);
        assert.equal(total, 8 * MiB);
        const slots = [...held.values()].filter(x => x.amount === total);
        assert.equal(slots.length, 111);
        assert.equal(slots.filter(x => finished.has(x.n)).length, first.finished);
        assert.equal(slots.filter(x => finished.has(x.n) && busy.has(x.n)).length, first.busyFinished);
        const extra = [...held].filter(([, x]) => x.amount !== total);
        assert.equal(extra.length, 1);
        assert.equal(charges.get(extra[0][0]), "projection.slice");
        assert.equal(extra[0][1].amount, 4357);
        assert.equal(bytes + total - a.maxBytes, 4357);
      }
      denied.push(n);
    }
  }
  assert.equal(bytes, 0);
  assert.equal(held.size, 0);
  assert.equal(peak, arm.peak["audit.ordinary"]);
  assert.deepEqual(denied, arm.denied);
  assert.deepEqual(failures, arm.failed);
  assert.deepEqual(failures.filter(n => !denied.includes(n)), name === "rev9ack" ? [212] : []);
  assert(denied.every(n => failures.includes(n)));
}
for (const name of ["rev9watch2", "rev9ack"]) {
  const rows = read(name + "-pool");
  const { branch, afterAdmission } = arms[name];
  const denial = branch.find(z => z.blocked);
  assert.equal(denial.n, arms[name].first.reserve.n);
  assert(branch.some(z => z.event === "writeHead" && z.status === 503 && z.at > denial.at));
  const taken = branch.find(z => z.event === "pool_take" && z.pool === "security.ordinary");
  assert(branch.some(z => z.event === "pool_release" && z.seq === taken.seq && z.at <= denial.at));
  if (name === "rev9ack") {
    assert(afterAdmission.some(z => z.event === "reserve_end" && z.n === 212 && !z.blocked));
    const job = afterAdmission.find(z => z.event === "job_enqueue" && z.n === 212);
    assert.equal(job.kind, "audit.attributeInquiryCall");
    assert(afterAdmission.some(z => z.event === "job_timeout" && z.jobAt === job.jobAt && z.phase === "queued"));
    assert(afterAdmission.some(z => z.event === "writeHead" && z.n === 212 && z.status === 503));
  }
  replay(name, rows);
  const corrupt = structuredClone(rows);
  corrupt.find(r => r[1] === "+")[4]++;
  assert.throws(() => replay(name, corrupt), assert.AssertionError);
  const missing = rows.slice();
  missing.splice(rows.findIndex(r => r[1] === "+"), 1);
  assert.throws(() => replay(name, missing), assert.AssertionError);
}
