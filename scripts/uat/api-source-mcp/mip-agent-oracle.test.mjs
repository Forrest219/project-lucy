import test from "node:test";
import assert from "node:assert/strict";
import { grade, independentTruth, readOnlySql, verifySnapshot } from "./mip-agent-oracle.mjs";
import { compare } from "./mip-agent-compare.mjs";
import { unpack } from "./mip-agent-replay.mjs";

const seed=independentTruth("examples/docker-demo/mysql/01-init.sql").data;

test("owner fixture anchors and seven independent reference sets match MySQL TSV by multiset",()=>{
  assert.equal(seed.full[0].orders,1000);
  assert.equal(seed.full[0].sales,1459476.0953);
  assert.deepEqual(Object.values(seed).map(r=>r.length),[1,1,1,4,4,1,4]);
  assert.match(readOnlySql,/^START TRANSACTION READ ONLY;/);
  assert.equal(readOnlySql.match(/^SELECT/gm).length,7);
  const tsv=Object.values(seed).flatMap(rows=>[...rows].reverse().map(r=>Object.values(r).join("\t"))).join("\n");
  assert.ok(verifySnapshot(seed,tsv));
  for(const mutation of [tsv.replace(/^1000/,"1001"),tsv+"\nextra",tsv.split("\n").slice(1).join("\n")])
    assert.equal(verifySnapshot(seed,mutation),false);
});

const truth={
  full:[{sales:2000,orders:25}],
  nov:[{sales:800}],dec:[{sales:600}],
  region:[{region:"East",sales:600,profit:-75,margin:-0.125},{region:"West",sales:200,profit:50,margin:0.25}],
  join:[{region:"East",manager:"A1",sales:1200},{region:"West",manager:"B2",sales:800}],
  returned:[{sales:200}],path:[{region:"East",manager:"A1",sales:125},{region:"West",manager:"B2",sales:75}]
};
const sum="SUM(superstore_orders.sales) AS sales";
const orders=" FROM dataforai.superstore_orders";
const people=" LEFT JOIN superstore_people ON superstore_people.region=superstore_orders.region";
const returned=" LEFT JOIN superstore_returns ON superstore_orders.order_id=superstore_returns.order_id WHERE superstore_returns.returned='是'";
const nov=" WHERE superstore_orders.order_date>='2025-11-01' AND superstore_orders.order_date<'2025-12-01'";
const dec=" WHERE superstore_orders.order_date>='2025-12-01' AND superstore_orders.order_date<'2026-01-01'";
const region="superstore_orders.region AS region";
const manager="superstore_people.regional_manager AS regional_manager";
const groupBy=" GROUP BY region";
const turn=(answer,sql,headers,rows)=>({answer,payloads:sql?[{connectionId:"demo-mysql",sql:"SELECT "+sql,headers,rows}]:[]});
const total=(answer,sales,filter="")=>turn(answer,sum+orders+filter,["sales"],[[sales]]);
const split=(margin=false)=>margin?
  turn("East -12.50%\nWest 25%",region+", "+sum+", SUM(superstore_orders.profit) AS profit"+orders+nov+groupBy,
    ["region","sales","profit"],[["West",200,50],["East",600,-75]]):
  turn("East 600\nWest 200",region+", "+sum+orders+nov+groupBy,["region","sales"],[["West",200],["East",600]]);
const joined=(returns=false)=>turn(returns?"退货\nEast A1 125\nWest B2 75":"East A1 1200\nWest B2 800",
  [region,manager,sum].join(", ")+orders+people+(returns?returned:"")+groupBy+",regional_manager",
  ["region","regional_manager","sales"],returns?[["East","A1",125],["West","B2",75]]:[["East","A1",1200],["West","B2",800]]);

const cases={
  "QB-BIZ-01":[turn("订单 25，销售额 2,000",sum+", COUNT(DISTINCT superstore_orders.order_id) AS n"+orders,["sales","n"],[[2000,25]])],
  "QB-FOLLOW-01":[total("800",800,nov),total("600",600,dec),turn("环比下降 25%")],
  "QB-FOLLOW-02":[total("800",800,nov),split(),split(true)],
  "QB-FOLLOW-03":[total("2000",2000),total("退货 200",200,returned),joined(true)],
  "QB-JOIN-01":[joined()]
};
for(const [id,turns] of Object.entries(cases)){
  test(id+" accepts matching response and tool evidence, blocks an absent final answer",()=>{
    assert.equal(grade(id,turns,truth).outcome,"matched");
    assert.equal(grade(id,turns.slice(0,-1),truth).outcome,"BLOCKED");
  });
}
const negatives=[
  ["QB-BIZ-01",0,"wrong connection",(t,p)=>p.connectionId="shadow"],
  ["QB-BIZ-01",0,"swapped metrics",(t,p)=>p.rows[0].reverse()],
  ["QB-FOLLOW-01",0,"wrong month",(t,p)=>p.sql=p.sql.replace(nov,dec)],
  ["QB-FOLLOW-01",2,"wrong direction",t=>t.answer="环比上升 25%"],
  ["QB-FOLLOW-02",1,"duplicate region",(t,p)=>p.rows[1]=p.rows[0]],
  ["QB-FOLLOW-02",1,"truncated groups",(t,p)=>p.totalRows=4],
  ["QB-FOLLOW-02",2,"average of margins",(t,p)=>p.sql=p.sql.replace("SUM(superstore_orders.profit)","AVG(superstore_orders.profit)")],
  ["QB-FOLLOW-02",2,"wrong sign",t=>t.answer="East 12.50%\nWest 25%"],
  ["QB-FOLLOW-03",1,"wrong join key",(t,p)=>p.sql=p.sql.replace("superstore_orders.order_id","superstore_orders.id")],
  ["QB-FOLLOW-03",2,"dropped return path",(t,p)=>p.sql=p.sql.replace(returned,"")],
  ["QB-JOIN-01",0,"missing SQL join",(t,p)=>p.sql=p.sql.replace(people,"")],
  ["QB-JOIN-01",0,"swapped managers",t=>t.answer="East B2 1200\nWest A1 800"],
  ["QB-JOIN-01",0,"no query evidence",t=>t.payloads=[]]
];
for(const [id,index,reason,mutate] of negatives){
  test(id+" rejects "+reason,()=>{
    const turns=structuredClone(cases[id]);
    mutate(turns[index],turns[index].payloads[0]);
    assert.equal(grade(id,turns,truth).outcome,"FAIL");
  });
}

test("CLI verification binds exact questions, time, session, model and per-turn call/result pairs",()=>{
  const row=(type,content)=>({type,sessionId:"same",timestamp:new Date(500).toISOString(),
    message:{model:"fixed",content,stop_reason:"end_turn"}});
  const records=[row("user","q1"),row("assistant",[{type:"tool_use",name:"mcp__lucy__data_query_run",id:"1"}]),
    row("user",[{type:"tool_result",tool_use_id:"1",content:JSON.stringify({connectionId:"demo-mysql"})}]),
    row("assistant",[{type:"text",text:"answer"}]),row("user","q2"),row("assistant",[{type:"text",text:"answer"}])];
  const read=events=>unpack(events.map(r=>JSON.stringify(r)).join("\n"),{turns:[{text:"q1"},{text:"q2"}]},"model:fixed",0,1000,1);
  assert.equal(read(records).turns.length,2);
  for(const [content,key] of [["PRIVATE-CANARY","other"],
    [[{type:"text",text:"PRIVATE-CANARY 本次问询已执行，但受影响部分未返回数据结果"}],"execution_failed"]]){
    const failed=structuredClone(records);
    Object.assign(failed[2].message.content[0],{is_error:true,content});
    const result=read(failed).turns[0];
    assert.equal(result.errors,1);
    assert.equal(result.toolErrors,1);
    assert.deepEqual(result.queryFeedback,{[key]:1});
    assert.ok(!JSON.stringify(result).includes("PRIVATE-CANARY"));
  }
  for(const mutate of [
    a=>a[4].sessionId="other",a=>a[5].message.model="other",a=>a[0].message.content="other",
    a=>a[1].message.content[0].name="other",a=>a[3].timestamp=new Date(1100).toISOString(),
    a=>a.splice(2,1),a=>a[2].message.content[0].tool_use_id="other",a=>a.push(a[5])
  ]){
    const events=structuredClone(records);
    mutate(events);
    assert.throws(()=>read(events));
  }
});

test("PR diagnostic pair preserves all attempts, 120s hard limit, no P95, no formal baseline",()=>{
  const batch=(n)=>({runId:n,candidate:n,client:"cli",model:"fixed",questionBankSha256:"bank",
    scenarioSha256:"scenarios",seedSha256:"seed",queriesSha256:"queries",
    attempts:["SIMPLE_WARM","FOLLOW_WARM","FOLLOW_REGION_WARM","FOLLOW_JOIN_WARM","JOIN_WARM"]
      .flatMap((scenarioId,i)=>[1,2,3].map(sample=>({
        scenarioId,sample,outcome:sample===1?"FAIL":"matched",journeyWallClockMs:sample===1?120001:120000,
        maxTurnMs:sample===1?120001:120000,calls:3,toolErrors:1,turnCounts:[[2,1,1]],
        sourceSha256:String(n*100+i*10+sample).padStart(64,"0")
      })))});
  const a=batch(1),b=batch(2);
  const pair=compare(a,b);
  assert.equal(pair.relativeGate,"BLOCKED");
  assert.equal(pair.pairs.length,5);
  const revised={...b,fixtureDigest:"sha256:"+"3".repeat(64)};
  assert.throws(()=>compare(a,revised),/fingerprint_mismatch/);
  assert.throws(()=>compare({...a,fixtureDigest:"sha256:"+"5".repeat(64)},revised),/fingerprint_mismatch/);
  assert.equal(compare({...a,fixtureDigest:revised.fixtureDigest},revised).pairs.length,5);
  const row=pair.pairs[0].candidate;
  assert.equal(row.overHardLimit,1);
  assert.equal(row.allAttemptJourney.sampleCount,3);
  assert.equal(row.allAttemptJourney.p95Ms,"not_estimable");
  assert.equal(row.verifiedQueryErrors,3);
  assert.equal(row.failed,1);
  for(const mutate of [
    b=>b.model="other",b=>b.runId=1,b=>b.attempts.pop(),b=>b.attempts[2].sample=1,
    b=>b.attempts[1].sourceSha256=a.attempts[3].sourceSha256,b=>b.attempts[1].maxTurnMs=null
  ]){
    const altered=structuredClone(b);
    mutate(altered);
    assert.throws(()=>compare(a,altered));
  }
});
