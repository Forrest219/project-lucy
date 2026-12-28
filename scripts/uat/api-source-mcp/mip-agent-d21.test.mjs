import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadQuestionBank} from "../../e2e/run-mcp-inquiry-performance.mjs";
import {parseFormalHostEvent} from "../../e2e/run-mcp-inquiry-performance-formal.mjs";
import {classifyProviderErrors,judgeD21Dimensions,summarizeD21Dimensions} from "../../e2e/lib/mcp-inquiry-performance.mjs";
import {owner,activeMarginOnly} from "./mip-agent-active-segment.mjs";
import {dualRateVerdict} from "./mip-agent-calendar-change.mjs";
import {createJourneyOracle,hostTurn,returnSemantics} from "./mip-agent-journey.mjs";
import {auditJourney} from "./mip-agent-audit.mjs";
import {demoHooks} from "./mip-agent-hooks.mjs";
import {bindCandidate,bindTranscript} from "./mip-agent-ksxc-replay.mjs";

const {data}=owner(),bank=loadQuestionBank(),verify=createJourneyOracle();
const tc=id=>bank.cases.find(c=>c.id===id);
const testCase=tc("QB-BIZ-01");
const {total_sales:sales,order_count:orders}=data.total[0];
const total={connectionId:"demo-mysql",headers:["total_sales","order_count"],rows:[[sales,orders]],totalRows:1,
  sql:"SELECT SUM(CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.sales END) AS total_sales, "+
    "COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.order_id END) AS order_count "+
    "FROM dataforai.superstore_orders AS superstore_orders LIMIT 100"};
const event=(type,block)=>parseFormalHostEvent(JSON.stringify({type,message:{content:[block]}}))[0];
const call=event("assistant",{type:"tool_use",name:"mcp__lucy__data_query_run",id:"rpc"});
const receipt=event("user",{type:"tool_result",tool_use_id:"rpc",content:[{type:"text",text:JSON.stringify(total)}]});
const input={text:testCase.turns[0].text,answer:"订单数 "+orders+" 销售额 "+sales,events:[call,receipt]};
const turn={...hostTurn(input),start:100,end:200,sessionId:"host-session"};
const rows=()=>["initialize","notifications/initialized","tools/list","GET","lucy_query","DELETE"].map((tool,i)=>({
  tool,sid:i?"mcp-session":null,operation:"op"+i,received:101+i,outcome:"ok",terminal:"response_delivered",
  preparedStatus:200,frames:[]}));
const audit=(batch,extra={})=>auditJourney({runId:"run",attemptId:"a",turns:[turn],rows:batch,...extra});
function verdict(audit){
  return classifyProviderErrors([{attemptId:"a",scenarioId:"s",outcome:"correct",audit}]).scenarios.s.verdict;
}

test("formal host events + independent SQL + isolated ledger give a positive control without disclosing results",async()=>{
  const hooks=demoHooks({},()=>rows());
  for(const [attemptId,expected] of [["one","OK"],["two","BLOCKED"]]){
    const decisions=hooks.journeyOracle({testCase,turns:[input],attemptId,
      records:[{questionStartedAtUtc:new Date(100).toISOString(),turnWallClockMs:100,sessionId:"host-session"}]});
    assert.equal(decisions[0].verdict,"correct");
    const receipt=await hooks.auditLookup({runId:"run",attemptId});
    assert.equal(verdict(receipt),expected);
    assert.doesNotMatch(JSON.stringify({decisions,receipt}),/host-session|mcp-session|superstore|订单|op3/);
    await assert.rejects(hooks.auditLookup({runId:"run",attemptId}));
  }
});

const host={oracleVerdict:"correct",finalAnswer:"receipt",ok:true,exitCode:0,turnWallClockMs:100};
function split(batch,{legacy=false,record=host,complete=true}={}){
  const receipt=audit(batch,{legacy,turns:[{...turn,complete}]});
  const dimensions=judgeD21Dimensions([record],receipt,receipt.scopes);
  const result=classifyProviderErrors([{attemptId:"a",scenarioId:"s",outcome:"correct",audit:receipt,dimensions}]);
  return [dimensions.answer.verdict,dimensions.execution.verdict,dimensions.cleanup.verdict,result.scenarios.s.verdict];
}
test("D21 historical P11-S01 shape: host completion and independent SQL do not certify cancellation",()=>{
  const batch=rows();
  assert.deepEqual(split(batch),["PASS","PASS","PASS","OK"]);
  Object.assign(batch[3],{outcome:"error",terminal:"response_failed",category:"cancelled",reason:"subscription_client_closed"});
  assert.deepEqual(split(batch,{legacy:true}),["PASS","PASS","BLOCKED","BLOCKED"]);
  assert.deepEqual(split(batch),["PASS","PASS","BLOCKED","BLOCKED"]);
  batch[3].cleanup={operation:batch[3].operation,cancelRequested:true,taskComplete:true,inflight:0,released:true};
  assert.deepEqual(split(batch),["PASS","PASS","PASS","OK"]);
  batch[3].cleanup.leaked=true;
  assert.deepEqual(split(batch),["PASS","PASS","FAIL","FAIL"]);
});

test("D21 answer and execution are independent, neither can waive a failed or missing gate",()=>{
  const check=override=>split(rows(),{record:{...host,...override}});
  assert.deepEqual(check({oracleVerdict:"wrong"}),["FAIL","PASS","PASS","FAIL"]);
  assert.deepEqual(check({oracleVerdict:"unknown"}),["BLOCKED","PASS","PASS","BLOCKED"]);
  assert.deepEqual(check({finalAnswer:" "}),["FAIL","FAIL","PASS","FAIL"]);
  assert.deepEqual(check({exitCode:2}),["PASS","FAIL","PASS","FAIL"]);
  assert.deepEqual(check({turnWallClockMs:120000}),["PASS","PASS","PASS","OK"]);
  assert.deepEqual(check({turnWallClockMs:120001}),["PASS","FAIL","PASS","FAIL"]);
  assert.deepEqual(split(rows(),{complete:false}),["PASS","BLOCKED","PASS","BLOCKED"]);
  assert.deepEqual(split(rows(),{record:{...host,oracleVerdict:"wrong"},legacy:true}),["FAIL","PASS","BLOCKED","FAIL"]);
});

test("D21 attributes time windows and identical terminal conflicts to the operation that produced them",()=>{
  const batch=rows();
  batch[5].received=201;
  assert.deepEqual(split(batch),["PASS","PASS","BLOCKED","BLOCKED"]);
  batch[4].received=202;
  assert.deepEqual(split(batch),["PASS","BLOCKED","BLOCKED","BLOCKED"]);
  batch[4].phaseConflict=true;
  assert.deepEqual(split(batch),["PASS","FAIL","BLOCKED","FAIL"]);
  batch[5].phaseConflict=true;
  assert.deepEqual(split(batch),["PASS","FAIL","FAIL","FAIL"]);
});

test("D21 tool rejection and DELETE mismatch remain visible even when the final answer matches",()=>{
  const batch=rows();
  batch[5].terminal="response_failed";
  assert.deepEqual(split(batch,{legacy:true}),["PASS","PASS","FAIL","FAIL"]);
  batch[4].outcome="denied";
  assert.deepEqual(split(batch,{legacy:true}),["PASS","FAIL","FAIL","FAIL"]);
  batch[5].terminal="response_delivered";
  assert.deepEqual(split(batch,{legacy:true}),["PASS","FAIL","BLOCKED","FAIL"]);
  batch[4].outcome="ok";
  batch[3].requiredDelivery=true;
  batch[3].terminal="response_failed";
  assert.deepEqual(split(batch),["PASS","FAIL","FAIL","FAIL"]);
});

test("D21 separates session and turn counts and carries global gaps through all turns",()=>{
  const scopes={execution:{failed:["1:tool_failure"],missing:["0:host_binding"]},
    cleanup:{failed:["2:delete_mismatch"],missing:["legacy_operation_ids"]}};
  const dimensions=judgeD21Dimensions([host,host,host],{reconciled:false},scopes);
  assert.deepEqual(dimensions.execution.perTurn,["BLOCKED","FAIL","PASS"]);
  assert.deepEqual(dimensions.cleanup.perTurn,["BLOCKED","BLOCKED","FAIL"]);
  const stats=summarizeD21Dimensions([{dimensions}]);
  assert.deepEqual(stats.answer.sessions,{PASS:1,FAIL:0,BLOCKED:0});
  assert.deepEqual(stats.execution.turns,{PASS:1,FAIL:1,BLOCKED:1});
  assert.deepEqual(stats.cleanup.sessions,{PASS:0,FAIL:1,BLOCKED:0});
  const unknown=judgeD21Dimensions([],{},null);
  assert.ok(Object.values(unknown).every(x=>x.verdict==="BLOCKED"));
});

test("D21 dimensions never exempt a failed audit or consume a verified provider retry",()=>{
  const audit={required:true,reconciled:true,failedCallsThisTurn:0};
  const dimensions=judgeD21Dimensions([host],audit);
  const first={scenarioId:"s",attemptId:"a",outcome:"correct",audit,dimensions};
  const classify=attempts=>classifyProviderErrors(attempts).scenarios.s.verdict;
  assert.equal(classify([{...first,audit:{...audit,failedCallsThisTurn:1}}]),"FAIL");
  assert.equal(classify([{...first,audit:{...audit,reconciled:false}}]),"BLOCKED");
  assert.equal(classify([{...first,dimensions:{...dimensions,cleanup:undefined}}]),"BLOCKED");
  const attempts=Array.from({length:10},(_,i)=>({...first,attemptId:"a"+i,planItemId:"p"+i}));
  const error={...first,attemptId:"error",planItemId:"p0",outcome:"error",statusCode:429,timestamp:1,
    dimensions:judgeD21Dimensions([{...host,ok:false,finalAnswer:""}],audit)};
  attempts[0].retryOf="error";
  const result=classifyProviderErrors([error,...attempts]);
  assert.equal(result.scenarios.s.verdict,"OK");
  assert.equal(result.attempts[0].judgmentSample,false);
  assert.equal(result.scenarios.s.providerErrorCount,1);
});

test("D21 P8–P11 adds only dimensions to the previous 60 bound samples and preserves all audit causes",()=>{
  const read=name=>JSON.parse(readFileSync(new URL(
    "../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-"+name+".json",import.meta.url),"utf8"));
  const before=read("steps"),after=read("dimensions");
  assert.equal(after.baselineEligible,false);
  assert.equal(after.diagnosticOnly,true);
  assert.equal(after.rule,"REQ-0207/D21/2026-12-28.3");
  for(const run of Object.values(after.runs)){
    assert.equal(run.samples.length,15);
    assert.equal(run.turns,33);
    assert.deepEqual(run.dimensions,summarizeD21Dimensions(run.samples));
    delete run.dimensions;
    for(const s of run.samples){
      const {answer,execution,cleanup}=s.dimensions;
      const axes=[answer,execution,cleanup];
      for(const axis of axes)assert.equal(axis.perTurn.length,s.decisions.length);
      assert.deepEqual([...execution.failed,...cleanup.failed].sort(),s.audit.failed.slice().sort());
      assert.deepEqual(new Set([...execution.missing,...cleanup.missing]),new Set(s.audit.missing));
      assert.equal(s.classification,axes.some(a=>a.verdict==="FAIL")?"FAIL":"BLOCKED");
      delete s.dimensions;
    }
  }
  assert.deepEqual({...after,rule:before.rule},before);
});

test("no scalar-only approval, result borrowing or duplicate RPC pairing",()=>{
  for(const events of [[],[receipt],[call],[call,call,receipt],[call,receipt,receipt],
    [call,{...receipt,hostToolId:"other"}],[call,{...receipt,isError:true}],
    [call,{...receipt,result:{...total,totalRows:2}}]]){
    const t=hostTurn({...input,events});
    assert.ok(!t.complete||verify({testCase,turns:[t]})[0].verdict!=="correct");
  }
  assert.throws(()=>verify({testCase,turns:[{...turn,text:"other"}]}));
  assert.throws(()=>verify({testCase,turns:[]}));
});

test("missing or reused operation, wrong session, extra operation and partial host logs cannot pass",()=>{
  const batch=rows();
  assert.equal(verdict(audit(batch)),"OK");
  for(const edits of [[4,{operation:null}],[5,{operation:"op3"}],[4,{sid:"other"}],
    [4,{received:201}],[1,{received:90}],[4,{tool:"lucy_catalog"}],[5,{terminal:"received"}]]){
    const [i,fields]=edits;
    assert.equal(verdict(audit(batch.with(i,{...batch[i],...fields}))),"BLOCKED");
  }
  assert.equal(verdict(audit([...batch,batch[5]])),"BLOCKED");
  assert.equal(verdict(audit(batch.slice(0,-1))),"BLOCKED");
  assert.equal(verdict(audit(batch,{legacy:true})),"BLOCKED");
  assert.equal(verdict(audit(batch,{turns:[{...turn,complete:false}]})),"BLOCKED");
  assert.equal(verdict(audit(batch,{turns:[turn,turn]})),"BLOCKED");
  assert.equal(verdict(audit([...batch,{...batch[4],sid:"other",outcome:"error"}])),"FAIL");
});

test("failed business operation, required delivery and contradictory DELETE always beat missing proof",()=>{
  const batch=rows();
  for(const [i,fields] of [[4,{outcome:"denied"}],[4,{outcome:"error"}],[2,{terminal:"response_failed"}],
    [5,{terminal:"response_failed"}],[5,{outcome:"error"}],[3,{cleanup:{leaked:true}}]]){
    const check=audit(batch.with(i,{...batch[i],...fields}),{legacy:true});
    assert.equal(verdict(check),"FAIL");
    assert.ok(check.failed.length&&check.missing.length);
  }
});

test("normal idle GET, cancelled streams and DELETE require operation-specific release evidence",()=>{
  const batch=rows();
  assert.equal(verdict(audit(batch)),"OK");
  for(const i of [3,5]){
    const cleanup={operation:batch[i].operation,cancelRequested:true,taskComplete:true,inflight:0,released:true};
    const closed={...batch[i],outcome:"error",category:"cancelled",terminal:"response_failed",
      reason:i===3?"subscription_client_closed":"client_closed"};
    const check=fields=>audit(batch.with(i,{...closed,...fields}));
    assert.equal(verdict(check({cleanup})),"OK");
    assert.equal(check({cleanup}).counters.expectedCancellations,1);
    assert.equal(check({cleanup}).counters[i===3?"subscriptionUndelivered":"deleteUndelivered"],1);
    for(const field of Object.keys(cleanup))
      assert.equal(verdict(check({cleanup:{...cleanup,[field]:undefined}})),"BLOCKED");
    for(const fields of [{category:"upstream_failed"},{requiredDelivery:true},
      {cleanup:{...cleanup,inflight:1}},{cleanup:{...cleanup,releaseFailed:true}}])
      assert.equal(verdict(check({cleanup,...fields})),"FAIL");
  }
  const frames=["request_admitted","response_prepared","response_delivered"].map(phase=>({phase,n:1}));
  assert.equal(verdict(audit(batch.with(3,{...batch[3],frames}))),"OK");
  assert.equal(verdict(audit(batch.with(3,{...batch[3],frames:frames.slice(0,-1)}))),"FAIL");
  assert.equal(verdict(audit(batch.with(3,{...batch[3],frames:undefined}))),"BLOCKED");
});

test("month-on-month decline and level must independently match amounts, direction, period and precision",()=>{
  const answer=["2025年12月较11月：","- **环比变化量**：减少 11,505.42",
    "- 环比变化率：下降 32.1%（12月销售额是11月的约67.9%）","- 对比基准：11月35,850.19 → 12月24,344.77"].join("\n");
  const accepts=s=>dualRateVerdict(s,data.november[0].total_sales,data.december[0].total_sales);
  assert.equal(accepts(answer),"correct");
  assert.equal(accepts(answer.replace("32.1","32.2")),"wrong");
  for(const [a,b] of [["下降","上涨"],["较11月","较10月"],["32.1","32.2"],["67.9","68.0"],
    ["12月销售额是11月","11月销售额是12月"],["11,505.42","11,505.43"],["35,850.19","35,850.20"],
    ["24,344.77","24,344.78"],["67.9%","67.9% 下降31%"],["销售额","订单数"]])
    assert.notEqual(accepts(answer.replace(a,b)),"correct");
  assert.equal(accepts(answer.replace("32.1","TEMP").replace("67.9","32.1").replace("TEMP","67.9")),"wrong");
  assert.equal(accepts("下降32.1%"),null);
});

test("margin alone requires both active sums, denominator guard, same month and all distinct region cells",()=>{
  const sql="SELECT superstore_orders.region AS region, SUM(CASE WHEN superstore_orders.is_deleted = 0 "+
    "THEN superstore_orders.profit END) / NULLIF(SUM(CASE WHEN superstore_orders.is_deleted = 0 "+
    "THEN superstore_orders.sales END), 0) AS profit_margin FROM dataforai.superstore_orders AS superstore_orders "+
    "WHERE superstore_orders.order_date >= '2025-11-01' AND superstore_orders.order_date < '2025-12-01' "+
    "GROUP BY superstore_orders.region ORDER BY profit_margin DESC LIMIT 100";
  const rows=data.region.map(r=>[r.region,String(r.profit_margin)]);
  const p={connectionId:"demo-mysql",sql,headers:["region","profit_margin"],totalRows:4,rows};
  assert.ok(activeMarginOnly(p,data));
  for(const change of [{sql:sql.replace("2025-12","2026-01")},{sql:sql.replace(" = 0"," = 1")},
    {sql:sql.replace("NULLIF","IFNULL")},{sql:sql.replace("sales END","profit END")},
    {sql:sql.replace(" = 0 THEN superstore_orders.sales"," = 1 THEN superstore_orders.sales")},
    {rows:rows.with(0,rows[1])},{rows:rows.with(0,[rows[0][0],0])},{totalRows:3},
    {headers:["region","region"]},{connectionId:"other"}])
    assert.equal(activeMarginOnly({...p,...change},data),false);
});

test("returned state and regional grouping must be present in the same query",()=>{
  const sql="WHERE superstore_returns.returned='是' GROUP BY superstore_orders.region,superstore_people.regional_manager";
  const p={sql,headers:["region","regional_manager","total_sales"],rows:[["A","X",21]]};
  assert.deepEqual(returnSemantics(p,true),[]);
  for(const replacement of ["is_deleted=0","order_id IS NOT NULL","returned='否'","returned='是' OR 1=1"])
    assert.deepEqual(returnSemantics({...p,sql:sql.replace("returned='是'",replacement)},true),["return_status"]);
  assert.deepEqual(returnSemantics({...p,sql:sql.replace("superstore_orders.region,","")},true),["return_group"]);
});

test("KSXC binding rejects a different candidate, extra prompt, wrong model or unmatched receipt",()=>{
  assert.throws(()=>bindCandidate({commit:"a"},{commit:"b",binding:{agentDigest:"b"}},"raw"),/candidate/);
  const wrap=payload=>({payload});
  const a={sessionId:"id",turns:[{turnIndex:0,ok:true,exitCode:0,startedAtUtc:new Date(0).toISOString(),startedAt:0,endedAt:50}],toolCalls:[],calls:0};
  const prompt=wrap({type:"message",role:"user",content:[{text:input.text}]});
  const events=[{type:"session_meta",payload:{id:"id"}},wrap({type:"task_started"}),prompt,
    {type:"turn_context",payload:{model:"fixed"}},{timestamp:new Date(10).toISOString(),payload:{type:"task_complete",last_agent_message:"answer"}}];
  const bind=x=>bindTranscript(x,a,testCase,"fixed",{modelCount:0});
  assert.equal(bind(events).length,1);
  assert.throws(()=>bind(events.toSpliced(3,0,prompt)),/question/);
  assert.throws(()=>bind(events.with(3,{type:"turn_context",payload:{model:"other"}})),/model/);
  assert.throws(()=>bind(events.toSpliced(3,0,wrap({type:"function_call_output",call_id:"X"}))),/unbound_result/);
});

test("ledger reader isolates identity and window and detects duplicate terminals and per-frame imbalance",async t=>{
  const {DatabaseSync}=await import("node:sqlite");
  const {collectLedger}=await import("./mip-agent-ledger.cjs");
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE access_log(id INTEGER PRIMARY KEY,user_id,ts,tool,outcome,operation_id,error_category);"+
    "CREATE TABLE security_events(seq INTEGER PRIMARY KEY,operation_id,phase,created_at,result_summary);"+
    "INSERT INTO access_log VALUES (1,'uat_compat_schema_mysql','b','GET','ok','secret-id',null),"+
    "(2,'other','b','GET','ok','secret-id',null),(3,'uat_compat_schema_mysql','z','GET','ok','secret-id',null)");
  const insert=db.prepare("INSERT INTO security_events(operation_id,phase,created_at,result_summary) VALUES (?,?,?,?)");
  const add=(phase,op="secret-id")=>insert.run(op,phase,104,JSON.stringify({session_id:"secret-session",status:200}));
  for(const phase of ["received","response_prepared","response_delivered"])add(phase);
  const read=()=>collectLedger(db,db,"a","c");
  assert.equal(read().length,1);
  const [row]=read();
  assert.equal(row.preparedStatus,200);
  assert.equal(row.frameConflict,false);
  assert.equal(row.phaseConflict,false);
  assert.doesNotMatch(JSON.stringify(row),/secret/);
  for(const i of [1,2]){
    add("request_admitted","secret-id.event."+i);
    add("response_prepared","secret-id.event."+i);
    add("response_delivered","secret-id.event.1");
  }
  add("response_failed");
  assert.equal(read()[0].frameConflict,true);
  assert.equal(read()[0].phaseConflict,true);
});

test("ledger reader parses durable server cleanup receipt and hashes client_trace_id without leaking secrets",async t=>{
  const {DatabaseSync}=await import("node:sqlite");
  const {collectLedger}=await import("./mip-agent-ledger.cjs");
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE access_log(id INTEGER PRIMARY KEY,user_id,ts,tool,outcome,operation_id,error_category);"+
    "CREATE TABLE security_events(seq INTEGER PRIMARY KEY,operation_id,phase,created_at,result_summary);"+
    "INSERT INTO access_log VALUES (1,'uat_compat_schema_mysql','b','GET','error','op-secret-get','cancelled'),"+
    "(2,'uat_compat_schema_mysql','b','DELETE','error','op-secret-del','cancelled')");
  const insert=db.prepare("INSERT INTO security_events(operation_id,phase,created_at,result_summary) VALUES (?,?,?,?)");
  insert.run("op-secret-get","received",101,JSON.stringify({session_id:"sid-secret",client_trace_id:"trace-secret-get"}));
  insert.run("op-secret-get","response_failed",105,JSON.stringify({
    method:"GET",reason:"subscription_client_closed",
    cleanup:{sessionInflight:0,released:true,leaked:false,releaseFailed:false,upstreamDestroyed:true,timersCleared:true}
  }));
  insert.run("op-secret-del","received",106,JSON.stringify({session_id:"sid-secret",client_trace_id:"trace-secret-del"}));
  insert.run("op-secret-del","response_failed",107,JSON.stringify({
    method:"DELETE",reason:"delete_closed_before_dispatch",
    cleanup:{sessionInflight:1,released:false,leaked:false,releaseFailed:false,sessionDeleted:false}
  }));
  const [getRow,delRow]=collectLedger(db,db,"a","c");
  assert.doesNotMatch(JSON.stringify([getRow,delRow]),/secret/);
  assert.equal(typeof getRow.clientTrace,"string");
  assert.deepEqual(getRow.serverCleanup,{inflight:0,released:true,leaked:false,releaseFailed:false,sessionDeleted:undefined});
  assert.deepEqual(delRow.serverCleanup,{inflight:1,released:false,leaked:false,releaseFailed:false,sessionDeleted:false});
});

test("D21 4-layer cleanup proof: aligns teardown window, passes only when all 4 proofs match, fails on inflight/unreleased, blocks on crash/missing",async()=>{
  const {deriveHostCleanupProofs}=await import("./mip-agent-observer.mjs");
  const {attachCleanupProofs}=await import("./mip-agent-hooks.mjs");
  const baseRows=()=>rows().map((r,i)=>i===3
    ? {...r,outcome:"error",terminal:"response_failed",category:"cancelled",reason:"subscription_client_closed",
      serverCleanup:{inflight:0,released:true,leaked:false,releaseFailed:false}}
    : i===5
      ? {...r,received:280,clientTrace:"trace-del-hash",outcome:"error",terminal:"response_failed",category:"cancelled",reason:"client_closed",
        serverCleanup:{inflight:0,released:true,leaked:false,releaseFailed:false}}
      : r);

  // 1. Clean exit with GET op-id match + DELETE arriving 80ms after turnWallClockMs (pre-header clientTrace fallback)
  const fakeObserver={
    drain:async()=>{},
    collectForTurns:(turns)=>deriveHostCleanupProofs({
      turns,
      operations:[
        {method:"GET",operation:"op3",clientTrace:"trace-get-hash",startedAt:104,closedAt:210,clientClosed:true},
        {method:"DELETE",operation:null,clientTrace:"trace-del-hash",startedAt:280,closedAt:285,clientClosed:true}
      ]
    })
  };
  const hooks=demoHooks({},()=>baseRows(),fakeObserver);
  hooks.journeyOracle({testCase,turns:[input],attemptId:"clean",
    records:[{questionStartedAtUtc:new Date(100).toISOString(),turnWallClockMs:100,sessionId:"host-session",exitCode:0}]});
  const okReceipt=await hooks.auditLookup({runId:"run",attemptId:"clean"});
  assert.equal(verdict(okReceipt),"OK");
  assert.equal(okReceipt.counters.expectedCancellations,2);
  assert.deepEqual(okReceipt.scopes.cleanup,{failed:[],missing:[]});

  // 2. Host crashed (exitCode: 1) -> cancelRequested must stay false -> BLOCKED (never fabricated)
  const crashHooks=demoHooks({},()=>baseRows(),fakeObserver);
  crashHooks.journeyOracle({testCase,turns:[input],attemptId:"crash",
    records:[{questionStartedAtUtc:new Date(100).toISOString(),turnWallClockMs:100,sessionId:"host-session",exitCode:1}]});
  const crashReceipt=await crashHooks.auditLookup({runId:"run",attemptId:"crash"});
  assert.equal(verdict(crashReceipt),"BLOCKED");
  assert.equal(crashReceipt.counters.expectedCancellations,0);

  // 3. Missing host proof -> BLOCKED; server-side inflight > 0 or released === false -> FAIL even without host proof
  const serverOnly=attachCleanupProofs(baseRows(),[]);
  const blockedCheck=audit(serverOnly.with(5,{...serverOnly[5],received:190}));
  assert.equal(verdict(blockedCheck),"BLOCKED");
  const inflightRows=attachCleanupProofs(baseRows().with(3,{...baseRows()[3],serverCleanup:{inflight:1,released:true}}),[]);
  assert.equal(verdict(audit(inflightRows.with(5,{...inflightRows[5],received:190}))),"FAIL");
  const unreleasedRows=attachCleanupProofs(baseRows().with(5,{...baseRows()[5],received:190,serverCleanup:{inflight:0,released:false}}),[]);
  assert.equal(verdict(audit(unreleasedRows)),"FAIL");
});
