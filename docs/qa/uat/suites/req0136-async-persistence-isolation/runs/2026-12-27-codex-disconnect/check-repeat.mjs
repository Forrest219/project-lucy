// Reconcile the independent SSE, security ledger, access log, and IPC observations.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = n => JSON.parse(readFileSync(new URL(n+".json", import.meta.url)));
const s = read("stream09-streams501-streams");
assert(s.stats.initialized === 100 && s.stats.deleted === 100 && s.stats.waves.length === 2);
for (const w of s.stats.waves) assert(w.open === 100 && w.serverClosed === 100 && w.aborted === 100 && !w.premature);
assert(s.recovery.length === 3 && s.recovery.every(x => x.ok));
const offline = read("repeat-join"), events = read("repeat-commands");
assert.equal(offline.quickCheck, "ok");
assert.deepEqual(offline.rows, { n: 200, failed: 200, matched: 200, closed: 200 });
assert.equal(new Map(offline.identities).size, 200);
for (const [id, matched] of offline.identities) {
  assert.equal(matched, 1);
  const phases = [];
  let access = 0;
  for (const r of events.filter(x => x.op === "receive" && x.ops.includes(id))) {
    const match = x => x.pid === r.pid && x.id === r.id && x.g === r.g;
    const reply = events.find(x => match(x) && x.op === "reply" && x.thread === r.thread);
    const ack = events.find(x => match(x) && x.op === "ack" && x.child === r.thread);
    const send = events.find(x => match(x) && x.op === "send" && x.child === r.thread);
    assert(reply && ack && send && ack.at >= send.at);
    const result = reply.results[r.ops.indexOf(id)];
    if (r.kind === "append") {
      assert(result.ok);
      phases.push(result.phase);
    }
    if (r.kind === "audit.log") {
      assert(r.ops.length <= 16 && ack.at <= send.until && result.ok);
      access++;
    }
  }
  assert.equal(access, 1);
  assert.deepEqual(phases, ["received", "request_admitted", "response_prepared", "response_failed"]);
}
const logs = events.filter(x => x.kind === "audit.log" && x.op === "receive");
console.log("Reconciled 200 disconnects. Dispatches", logs.length, "largest", Math.max(...logs.map(x => x.ops.length)));
