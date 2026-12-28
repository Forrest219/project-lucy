import test from "node:test";
import assert from "node:assert/strict";
import {loadQuestionBank} from "../../e2e/run-mcp-inquiry-performance.mjs";
import {parseFormalHostEvent} from "../../e2e/run-mcp-inquiry-performance-formal.mjs";
import {classifyProviderErrors} from "../../e2e/lib/mcp-inquiry-performance.mjs";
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
