// Run from repo root. Original sessions must still be available to evaluate().
// Match this isolated serial run only. No inference from responses in other runs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { evaluate } from "../../../../../../../../scripts/uat/api-source-mcp/mip-agent-replay.mjs";
import { digest } from "../../../../../../../../scripts/uat/api-source-mcp/mip-agent-oracle.mjs";

const read = name => readFileSync(new URL(name,import.meta.url),"utf8");
const [header,raw] = read("agent9b.jsonl").trim().split("\n").map(JSON.parse);
const audit = JSON.parse(read("audit-b9-agent.json"));
assert.equal(audit.start,header.started);
assert.equal(audit.end,raw.ended);
const groups = [];
for (const {tool,outcome,ts} of audit.rows) {
  assert.ok(Date.parse(ts)>=Date.parse(audit.start)&&Date.parse(ts)<=Date.parse(audit.end));
  if(tool==="initialize") groups.push({start:Date.parse(ts),calls:0,queries:[]});
  if(tool.startsWith("lucy_")) groups.at(-1).calls++;
  if(tool==="lucy_query") groups.at(-1).queries.push(outcome);
}
assert.equal(groups.length,33);
const times = read("agent9b-progress.txt").trim().split("\n").map(r=>Date.parse(r.split(" ")[2]));
let index=0;
const counts = {bare:{},qualified:{},none:{},other:{}};
const samples = [];
const report = evaluate((record,turns)=>{
  const i=samples.length;
  const sample={scenario:record.scenarioId,sample:record.sample,calls:0,turns:[]};
  for(const turn of turns){
    const g=groups[index++];
    assert.ok(g.start>=times[i]&&g.start<(times[i+1]??Date.parse(audit.end)));
    sample.calls+=g.calls;
    assert.equal(g.queries.length,turn.segmentAttempts.length);
    for(const [j,{shape,failed}] of turn.segmentAttempts.entries()){
      const result=g.queries[j];
      assert.ok(["ok","denied","error"].includes(result));
      assert.equal(result!=="ok",failed);
      counts[shape][result]=(counts[shape][result]??0)+1;
    }
    sample.turns.push(g.queries);
  }
  assert.equal(sample.calls,record.calls);
  samples.push(sample);
});
assert.equal(index,33);
assert.equal(samples.length,15);
const replay=read("agent9b-initial-replay.json");
assert.deepEqual(report,JSON.parse(replay));
for(const suffix of ["active-segment","calendar-change"]){
  const sidecar=JSON.parse(read("agent9b-"+suffix+".json"));
  assert.equal(sidecar.originalReplaySha256,digest(replay));
  assert.equal(sidecar.samples.length,15);
  for(const [i,r] of sidecar.samples.entries()){
    const s=samples[i];
    assert.equal(r.sample,s.sample);
    assert.equal(r.scenarioId,s.scenario);
    if(suffix==="active-segment") s.remaining=r.unresolved;
    else s.remaining=s.remaining.filter(x=>!r.equivalents.includes(x));
  }
}
// Describe failed attempts by shape only. Never emit parameters or infer
// which clause caused the error. Bind each source to the replay above.
const sessions=join(homedir(),".claude","projects");
const seen=new Set();
for(const dir of readdirSync(sessions,{withFileTypes:true})){
  if(!dir.isDirectory() || !dir.name.includes("-"+header.workDir+"-")) continue;
  const root=join(sessions,dir.name);
  const files=readdirSync(root,{withFileTypes:true}).filter(f=>f.isFile()&&f.name.endsWith(".jsonl"));
  assert.equal(files.length,1);
  const content=readFileSync(join(root,files[0].name),"utf8");
  const idx=report.attempts.findIndex(a=>a.sourceSha256===digest(content));
  assert.ok(idx>=0&&!seen.has(idx));
  seen.add(idx);
  const sample=samples[idx];
  const outcomes=sample.turns.flat();
  sample.errorInputs=[];
  let calls=0;
  for(const line of content.trim().split(/\r?\n/)){
    const event=JSON.parse(line);
    if(event.type!=="assistant")continue;
    for(const part of event.message.content){
      if(part.type!=="tool_use"||part.name!=="mcp__lucy__data_query_run")continue;
      if(outcomes[calls++]!=="error")continue;
      const metrics=part.input?.measures;
      const measures=!Array.isArray(metrics)||!metrics.length?"absent":
        metrics.some(m=>/[()]/.test(typeof m==="string"?m:m?.expr??m?.name??""))?"expression":"named";
      sample.errorInputs.push({query:calls,measures});
    }
  }
  assert.equal(calls,outcomes.length);
}
assert.equal(seen.size,15);
console.log(JSON.stringify({run:header.runId,original:raw.status,initialReplay:report.status,
  binding:"serial time windows and ordered query outcomes, no shared trace IDs",
  auditSha256:digest(read("audit-b9-agent.json")),counts,samples},null,2));
