// Recompute RS-05 and the cooldown subset of RS-08 from sanitized artifacts.
// Deliberately does not infer a whole-suite result.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
if (!dir) throw Error("expected path to 2C/4Gi run directory");
const data = file => readFileSync(join(dir, file), "utf8");
const snapshot = name => JSON.parse(data(name + ".json"));
const identities = new Set();

function processAt(name, generation, attempts) {
  const s = snapshot(name);
  assert.equal(s.current.generation, generation);
  assert.ok(s.current.pid > 1);
  assert.ok(s.current.processRunId && s.current.batch);
  assert.equal(s.current.cleanExit, false);
  assert.equal(s.budget?.attempts.length ?? 0, attempts);
  assert.ok(!identities.has(s.current.processRunId));
  identities.add(s.current.processRunId);
  return s;
}
function firstWait(snapshot, statuses) {
  const rows = snapshot.exits.filter(x => x.kind === "parent");
  assert.equal(rows.length, statuses.length);
  for (const [i, expected] of statuses.entries()) {
    const r = rows[i];
    assert.equal(r.generation, i + 1);
    assert.equal(r.batch, snapshot.current.batch);
    assert.deepEqual([r.action, r.status, r.parentSignal], expected);
  }
  for (const r of snapshot.exits) {
    assert.ok(r.bytes > 0 && r.bytes <= 2048 && r.mode === "600" && !r.leaked);
  }
  return rows;
}
const second = processAt("gen2", 2, 1);
const third = processAt("gen3", 3, 2);
const stop = snapshot("stop");
const exits = firstWait(stop, [
  ["startup_deadline", 137, "KILL"], ["confirmed_stall",137,"KILL"], ["instance_stop",0,"TERM"]
]);
assert.equal(stop.exits.length, 3);
assert.equal(stop.current.processRunId, third.current.processRunId);
assert.ok(stop.current.cleanExit);
assert.equal(third.previous.processRunId, second.current.processRunId);
assert.equal(third.previous.cleanExit, false);
assert.deepEqual(stop.budget, third.budget);
for (const [i, status] of [second, third].entries()) {
  assert.equal(status.budget.lastPid, exits[i].pid);
  assert.equal(status.budget.lastReason, exits[i].action);
  assert.ok(status.budget.attempts[i] < exits[i].tsMs);
}
const chain = [1,2,3,4].map(g => processAt("fault" + g, g, g - 1));
const recovered = snapshot("recovered");
const parents = firstWait(recovered,[1,1,137].map(code=>["unexpected_exit",code,"none"]));
assert.equal(recovered.exits.length,5);
for (const [i, e] of parents.entries()) {
  assert.equal(e.pid, chain[i].current.pid);
  assert.equal(chain[i+1].previous.processRunId, chain[i].current.processRunId);
  assert.equal(chain[i+1].previous.cleanExit,false);
  assert.equal(chain[i+1].budget.lastPid,e.pid);
  assert.ok(chain[i+1].budget.attempts[i] >= e.tsMs);
  if (i < 2) {
    const fatal = recovered.exits.find(r=>r.kind==="fatal" && r.generation===e.generation);
    assert.equal(fatal.pid, e.pid);
    assert.equal(fatal.batch,e.batch);
    assert.equal(fatal.origin,["uncaughtException","unhandledRejection"][i]);
  }
}
const denied = snapshot("held");
assert.equal(denied.current.processRunId, chain[3].current.processRunId);
assert.equal(recovered.current.processRunId, denied.current.processRunId);
assert.deepEqual(recovered.budget.attempts,chain[3].budget.attempts);
assert.equal(recovered.budget.nextAllowedAtMs,recovered.budget.attempts[0]+1800000);
const logs = data("chain.log");
assert.match(logs, /budget_denied_hold reason=confirmed_stall/);
assert.match(logs, /recovered_during_cooldown/);
assert.equal(logs.match(/webui-replace: started /g)?.length,3);
const before = snapshot("beforeloss");
const loss = snapshot("loss");
const next = snapshot("restart");
assert.equal(data("loss-state.txt").trim(),"137 false");
assert.equal(before.current.processRunId, recovered.current.processRunId);
assert.equal(loss.current.processRunId, before.current.processRunId);
assert.equal(loss.current.cleanExit, false);
assert.deepEqual(loss.exits,before.exits);
assert.equal(next.previous.processRunId,loss.current.processRunId);
assert.equal(next.previous.cleanExit,false);
assert.notEqual(next.current.batch,loss.current.batch);
assert.notEqual(next.current.processRunId,loss.current.processRunId);
assert.deepEqual(next.exits,loss.exits);
const unclean = snapshot("unclean");
assert.equal(unclean.length, 4);
for (const [index, event] of unclean.entries()) {
  const successor = chain[index+1] ?? next;
  assert.equal(event.kind, "unclean_exit_detected");
  assert.equal(event.prevRunId, chain[index].current.processRunId);
  assert.equal(event.processRunId, successor.current.processRunId);
  assert.equal(event.lastHeartbeatAt, successor.previous.updatedAt);
}
console.log(JSON.stringify({ normal:1, activeReplacements:2, unexpected:3, cooldownPreserved:true,
  simultaneousLoss:"unknown child wait", batches:3, processIdsObserved:identities.size+1 }));
