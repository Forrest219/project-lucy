// Reconcile the independent SSE, security ledger, access log, and IPC observations.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = n => JSON.parse(readFileSync(new URL(n+".json", import.meta.url)));
const s = read("liveap00-streams501-streams");
assert(s.stats.initialized === 100 && s.stats.deleted === 100 && s.stats.waves.length === 2);
for (const w of s.stats.waves) assert(w.open === 100 && w.serverClosed === 100 && w.aborted === 100 && !w.premature);
assert(s.recovery.length === 3 && s.recovery.every(x => x.ok));
const offline = read("sse-join"), events = read("sse-commands");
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
const signals=read("client-signals"), clients=s.client;
function cancelled(input) {
 return input.length===2 && input.every(w=>!w.pending && w.traces.length===100 && w.traces.every(t=>t.fired && t.signal && t.end && t.error==="AbortError"));
}
assert(cancelled(signals));
const broken=structuredClone(signals);
for(const t of broken[0].traces.slice(0,59)) delete t.signal;
assert(!cancelled(broken));
assert.deepEqual(signals.flatMap(w=>w.traces.map(t=>t.key)).sort(),offline.identities.map(x=>x[0]).sort());
assert.equal(clients.length,500);
assert.equal(new Set(clients.map(r=>r.id)).size,500);
const seen=new Set(), sizes={};
for(const [kind,n] of Object.entries({initialize:100,"notifications/initialized":100,GET:200,DELETE:100})){
 const group=clients.filter(x=>x.kind===kind);
 assert.equal(group.length,n);
 for(const row of group){
   assert(row.status>=200 && row.status<300 && row.id);
   const ingress=kind==="GET"?"stream":kind.startsWith("notifications/")?"notification":"protocol";
   assert.equal(offline.protocol.filter(x=>x[0]===row.id && x[1]===ingress && x[2]===kind).length,1);
   const wires=events.filter(x=>x.op==="head" && x.operation===row.id);
   assert(wires.length===1 && wires[0].status===row.status);
   const batch=logs.filter(x=>x.ops.includes(row.id));
   assert.equal(batch.length,1);
   const r=batch[0],match=x=>x.pid===r.pid && x.id===r.id && x.g===r.g;
   const reply=events.find(x=>match(x) && x.op==="reply" && x.thread===r.thread);
   const ack=events.find(x=>match(x) && x.op==="ack" && x.child===r.thread);
   const send=events.find(x=>match(x) && x.op==="send" && x.child===r.thread);
   assert(ack && send && reply && ack.at<=send.until && reply.results[r.ops.indexOf(row.id)].ok);
   assert(r.ops.length<=16 && new Set(r.ops).size===r.ops.length);
   if(!seen.has(r)) {seen.add(r); sizes[r.ops.length]=(sizes[r.ops.length]??0)+1;}
 }
}
console.log("Client, headers, dispatch, ACK, database all matched",clients.length,sizes);
