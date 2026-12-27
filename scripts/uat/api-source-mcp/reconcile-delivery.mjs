// Read-only check of the redacted SC-12 evidence. No Docker, credentials, database or network access.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir=process.argv[2];
if(!dir)throw Error("specify a recovery report directory");
const documents={};
function load(file){
  const content=readFileSync(join(dir,file),"utf8");
  documents[file]=createHash("sha256").update(content).digest("hex");
  return content.trimEnd().split("\n").map(line=>JSON.parse(line));
}
function one(data,run,name){
  const observations=data.filter(r=>r.run===run && (!name || r.name===name));
  assert.equal(observations.length,1,"require one unambiguous "+run+" observation");
  return observations[0];
}
const split=load("split-audit.jsonl"), ordinary=load("offline-export.jsonl"), end=load("shutdown.jsonl");
const before=one(split,"markers-before"), after=one(split,"post-crash");
const history=[
  one(ordinary,"unresolved","manual-review"),
  one(end,"still-unknown","manual-review")
];
for(const row of history){
  assert.equal(row.verified,true);
  assert.equal(row.current.length,2);
}
const ready=[...split,...ordinary,...end].filter(r=>r.name==="ready");
assert.ok(ready.length>0);
const {gitSha,image}=ready[0];
assert.match(gitSha,/^[0-9a-f]{40}$/);
assert.match(image,/^sha256:[0-9a-f]{64}$/);
assert.ok(ready.every(r=>r.gitSha===gitSha && r.image===image));
const c8=gitSha==="9be3846e0e97fe4fc5e24a26a13b4b75a7cf07f8";
const rows=[];
for(const phase of ["intent","prepared"]){
  const prepared=phase==="prepared";
  const a=one(split,phase,"kill_requested"), client=one(split,phase,"client");
  const b=one(split,phase,"same_journal"), fresh=one(split,phase,"fresh_request");
  assert.ok(before.calls.every(r=>r.state!==phase));
  assert.equal(after.calls.find(r=>r.state===phase)?.n,1);
  const expected={n:a.n,state:phase,attempts:prepared?2:1,row_count:prepared?2:null,digest:a.digest};
  assert.match(a.digest,/^[0-9a-f]{16}$/);
  assert.ok(Number.isInteger(a.n) && a.n>0);
  assert.equal(a.active,prepared?0:1);
  assert.equal(b.active,0);
  assert.equal(a.sends,expected.attempts);
  assert.equal(b.sends,a.sends);
  assert.ok(b.same && !b.writes);
  assert.equal(fresh.down,"source_error");
  assert.ok(fresh.deniedNoRows && fresh.verified && !fresh.writes && fresh.additional===3);
  const series=[a,b,...history.map(obs=>obs.current.find(r=>r.n===a.n))];
  for(const r of series)for(const [k,v] of Object.entries(expected))assert.equal(r[k],v);
  const stamps=[a,client,b,fresh,...history].map(r=>Date.parse(r.at));
  assert.ok(stamps.every((t,i)=>Number.isFinite(t)&&(!i||t>=stamps[i-1])));
  if(prepared)assert.ok(client.success && !client.error);
  else assert.ok(client.disconnected && !client.success);
  if(!c8){
    assert.equal(client.observation,a.observation);
    assert.equal(b.observation,a.observation);
    assert.equal(a.prior+1,a.n);
    assert.equal(a.events.length,a.sends);
    assert.equal(b.events.length,a.sends);
    for(const [i,event] of b.events.entries()){
      assert.equal(event.page,i+1);
      assert.equal(event.requestDigest,a.events[i].requestDigest);
      assert.equal(event.status,prepared?200:"disconnected");
    }
    if(prepared){
      assert.equal(client.traceDigest,a.digest);
      assert.equal(client.rows,2);
    }else{
      assert.ok(client.transportError);
    }
  }
  rows.push({...expected,preCrash:a.at,clientRecorded:client.at,restarted:b.at,ordinaryCheck:history[0].at,finalCheck:history[1].at,
    clientObservation:prepared?"two_expected_amounts":"request_failed_no_valid_result",
    correlation:c8?"exclusive_request_order":prepared?"client_and_journal_trace":"exclusive_request_and_qa_event",
    businessSends:[a.sends,b.sends],automaticReplayObserved:false,
    serverDelivery:"unresolved",action:"preserve_without_replay"});
}
assert.notEqual(rows[0].n,rows[1].n);
assert.notEqual(rows[0].digest,rows[1].digest);
console.log(JSON.stringify({gitSha,image,documents,rows},null,2));
