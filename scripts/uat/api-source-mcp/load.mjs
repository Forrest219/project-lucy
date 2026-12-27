#!/usr/bin/env node
// REQ-0207 SC-09 / SC-15 live Public MCP probes. Independent of the MIP verdict.
// Run only with the isolated lucy0207 project in an exclusive request window.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const clientRoot=resolve(process.env.LUCY_0207_UAT_ROOT || root);
const clientPath=join(clientRoot,"scripts/uat/api-source-mcp/client.mjs");
const {login,grant,publish,provision,admin,qa,call}=await import(pathToFileURL(clientPath));
const phase=process.argv[2] ?? "all";
if (!["all","prepare","limits","deadlines","capacity","mixed","rate","cancel"].includes(phase)) throw new Error("unsupported phase");
const out=join(root,"inbox/uat-api-source-mcp");
mkdirSync(out,{recursive:true,mode:0o700});
const file=join(out,"load-"+phase+"-"+Date.now()+".json");
const report={
  suite:"UAT-SUITE-API-SOURCE-MCP", phase, at:new Date().toISOString(),
  clientHead:execFileSync("git",["-C",clientRoot,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),
  clientDigest:createHash("sha256").update(readFileSync(clientPath)).digest("hex"),
  scriptHead:execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),
  scriptDigest:createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex"),
  candidate:process.env.LUCY_0207_CANDIDATE || "unbound",
  deployment:process.env.LUCY_0207_DEPLOYMENT || "unknown",
  mip:"separate", cases:[]
};
const persist=()=>writeFileSync(file,JSON.stringify(report,null,2)+"\n",{mode:0o600});
const runtime=()=>Math.round(performance.now());
const totalStart=runtime();
const assert=(condition,label)=>{if(!condition)throw new Error("check:"+label);};
const reason=e=> /^(check:[a-z0-9._-]+|(GET|POST|PATCH) \/api\/admin\/[a-z0-9_/-]+ \d+ [a-z0-9_]+|tools\/call (?:http|rpc) -?\d+|fixture control \d+)$/i.test(e?.message) ? e.message : "unclassified";
const daily={source:"daily_net",fields:["day","net_amount"],parameters:{from_date:"2026-12-01",to_date:"2026-12-03"}};
const identity=(n,i)=>"apiload"+n+i;
const request=n=>({...daily,connection_id:"load_"+n});
const items=(text=false)=>({source:"items",connection_id:"capacity",parameters:{},fields:text?["seq","text"]:["seq"]});
const order={source:"order_state",connection_id:"sales_live",parameters:{order_id:"E01"},fields:["status"]};
const control=(settings={})=>qa({reset:true,...settings});

async function observe(alias,args,signal) {
  const begin=runtime();
  try {
    const r=await call(alias,"data_api_run",args,{signal});
    const visible=r?.structuredContent;
    const rows=visible?.rows;
    const code=r?.data?.reason;
    const trace=r?.data?.trace_id ?? r?._meta?.lucy?.traceId;
    const reasonCode=typeof code==="string" && /^[a-z_]{1,50}$/.test(code)?code:null;
    const valid=!!r && !r.isError && Array.isArray(rows) && visible?.answer_verifiability?.schema_version==="api-1"
      && JSON.stringify(visible)===r.content?.[0]?.text
      && JSON.stringify(visible.answer_verifiability)===JSON.stringify(r?._meta?.lucy?.answer_verifiability);
    const exact=valid && (args.source==="items" ? rows.every((v,i)=>v.seq===i+1) :
      args.source==="order_state" ? rows.length===1 && rows[0].status==="已发货" :
      args.source==="paged_net" ? rows.length===3 && rows.map(v=>v.net_amount).join("/")==="100.10/2.05/3.00" :
      rows.length===2 && rows[0].net_amount==="100.10" && rows[1].net_amount==="0.00");
    return {kind:valid ? "success" : r?.isError ? "rejected":"malformed",ms:runtime()-begin,
      alias,trace:typeof trace==="string" && /^[a-z0-9._:-]{8,64}$/i.test(trace) ? trace : null,
      bytes:Buffer.byteLength(JSON.stringify(r)),count:Array.isArray(rows)?rows.length:null,exact,reason:reasonCode,
      noRows:r?.isError===true && !visible && !r?._meta?.lucy?.answer_verifiability &&
        !/(net_amount|order_id|"rows"|"answer_verifiability")/.test(JSON.stringify(r))};
  } catch(err) {
    return {kind:signal?.aborted?"cancelled":"transport_error",ms:runtime()-begin,failure:reason(err)};
  }
}

async function waitStats(condition,timeout=3500) {
  const until=runtime()+timeout;
  do {
    const snap=await qa();
    if (condition(snap)) return snap;
    await sleep(15);
  }while(runtime()<until);
  throw new Error("check:fixture_wait_timeout");
}
const drained=()=>waitStats(s=>s.active===0,4000);
function statsForReport(s){
  const {requests,business,trial,peak,active,writes,events}=s;
  const base=events[0]?.received || 0;
  return {requests,business,trial,peak,active,writes,startAt:base || null,events:events.map(e=>({
    start:e.received-base,end:e.ended?e.ended-base:null,status:e.status??null,page:e.page,
    route:e.route,identity:e.identity,
    bytes:e.decompressed??null,matched:e.matched
  }))};
}
async function run(name,fn) {
  const record={name,time:new Date().toISOString(),status:"RUNNING"};
  report.cases.push(record);
  persist();
  try {
    await fn(record);
    record.status="PASS";
  } catch (e) {
    record.status="FAIL";
    record.failure=reason(e);
    process.exitCode=1;
  }
  persist();
  console.log(record.status,name,record.failure??"");
}
const positive=(r,count)=>assert(r.kind==="success" && r.exact && r.count===count,"positive_control");
const rejected=(r,code)=>assert(r.kind==="rejected" && r.noRows && r.reason===code,"safe_rejection");
const wire=(s,count)=>assert(s.requests===count && s.business===count && !s.writes && !s.active && s.events.every(e=>e.matched),"request_accounting");

async function prepare(record) {
  if (phase==="all") await control();
  const names=["items","paged_net","order_state"];
  const grants=[];
  for (const name of names) grants.push(grant(await publish(name)));
  await provision("apilimits",grants);
  await provision("apirateload",[grants[names.indexOf("paged_net")]]);
  record.identities=2;
  for (let n=1;n<=5;n++) {
    const active=await publish("load_"+n);
    for (let i=1;i<=3;i++) {
      await provision(identity(n,i),[grant(active)]);
      record.identities++;
    }
  }
  record.sources=8;
}

async function boundary(name,settings,args,expected,requests,extra) {
  let detail;
  await run(name,async record=>{
    record.settings=settings;
    // Isolate per-query limits from the rate bucket.
    await sleep(1010);
    await control(settings);
    const result=await observe("apilimits",args);
    record.result=result;
    const s=await drained();
    record.upstream=statsForReport(s);
    wire(s,requests);
    if(typeof expected==="number") positive(result,expected);
    else rejected(result,expected);
    extra?.(result,s);
    detail=record;
  });
  return detail;
}

async function limits(){
  const small={total:1,page_rows:1};
  const pages={total:3,page_rows:1};
  await boundary("rows_500",{total:500,page_rows:200},items(),500,3);
  await boundary("rows_501",{total:501,page_rows:200},items(),"incomplete_result",3);
  await boundary("pages_3",pages,items(),3,3);
  await boundary("pages_4",{total:4,page_rows:1},items(),"incomplete_result",3);
  await boundary("cursor_loop",{...pages,fault:"loop"},items(),"incomplete_result",2);
  await boundary("snapshot_changed",{...pages,fault:"snapshot"},items(),"incomplete_result",2);
  await boundary("missing_page",{...pages,fault:"missing_page"},items(),"incomplete_result",1);
  await boundary("late_failure",{total:2,page_rows:1,fault:"last_503"},items(),"source_error",3);
  await boundary("get_503_retries_once",{...pages,fault:"503_once"},items(),3,4,(r,s)=>{
    assert(s.events.map(e=>e.status).join("/")==="503/200/200/200","retry_sequence");
  });
  await boundary("post_no_retry",{fault:"503"},order,"source_error",1);
  await boundary("throttle_no_retry",{...small,fault:"429"},items(),"source_busy",1);
  await boundary("disconnect",{...small,fault:"disconnect"},items(),"source_error",1);
  const calibration=await boundary("calibrate_bytes",{...small,padding:1,width:0},items(true),1,1,(r,s)=>{
    assert(s.events[0].decompressed>1 && r.bytes>1,"byte_metrics");
  });
  if (!calibration) throw new Error("check:missing_calibration");
  const baseInput=calibration.upstream.events[0].bytes-1;
  const baseOutput=calibration.result.bytes;
  for (const over of [0,1]) {
    const bytes=1048576+over;
    await boundary("decoded_"+bytes,{...small,width:0,padding:bytes-baseInput},items(true),
      over?"incomplete_result":1,1,(_,s)=>assert(s.events[0].decompressed===bytes,"decoded_size"));
    const size=262144+over;
    // An ASCII x contributes two bytes across text and structuredContent.
    // A newline contributes five due to the second escaping in the text carrier.
    const newline=!!((size-baseOutput)%2);
    const width=(size-baseOutput-(newline?5:0))/2;
    await boundary("result_"+size,{...small,width,newline},items(true),over?"incomplete_result":1,1,r=>{
      if (!over) assert(r.bytes===size,"wire_result_size");
    });
  }
}

async function deadlines(){
  const small={total:1,page_rows:1};
  const pages={total:3,page_rows:1};
  await boundary("single_inside_3s",{...small,delay_ms:2800},items(),1,1,r=>assert(r.ms>=2800,"slow_control"));
  // The proxy also performs authorization and records audit outside each
  // attempt. Measure disconnect from the independent HTTPS listener.
  await boundary("single_over_3s",{...small,delay_ms:3100},items(),"source_timeout",1,(r,s)=>{
    const e=s.events[0];
    assert(r.ms>=2850 && e.status==="disconnected" && e.ended-e.received<3100,"attempt_timeout");
  });
  await boundary("cumulative_inside_8s",{...pages,delay_ms:2500},items(),3,3,r=>assert(r.ms>=7500,"cumulative_control"));
  await boundary("cumulative_over_8s",{...pages,delay_ms:2750},items(),"source_timeout",3,(r,s)=>{
    const [first,second,last]=s.events;
    assert(r.ms>=7800 && r.ms<8350 && first.status===200 && second.status===200 &&
      last.status==="disconnected" && last.ended-last.received<2750 && last.ended-first.received<8100,"total_timeout");
  });
  await boundary("recover",{...small},items(),1,1);
}

async function concurrent(name,clients,excess,mixed=false) {
  await run(name,async record=>{
    await sleep(1050);
    await control({delay_ms:2000});
    const interrupt=new AbortController();
    const held=clients.map(([n,i],index)=>observe(identity(n,i),request(n),
      mixed && index===clients.length-1 ? interrupt.signal : undefined));
    try {
      await waitStats(s=>s.active===held.length,1800);
      const start=runtime();
      const [n,i]=excess;
      record.excess=await observe(identity(n,i),request(n));
      if (mixed) {
        record.parallel=await combined();
        record.mixedElapsed=runtime()-start;
        const beforeCancel=await qa();
        assert(beforeCancel.active===held.length,"mixed_overlap");
        const t=runtime();
        interrupt.abort();
        record.cancel=await held.at(-1);
        const released=await waitStats(s=>s.active===held.length-1,1500);
        record.cancelToDrained=runtime()-t;
        assert(record.cancel.kind==="cancelled" &&
          released.events.filter(e=>e.status==="disconnected").length===1,"cancel_while_saturated");
        // Existing requests keep their captured delay. Let only the replacement
        // finish immediately, preserving counts and the current stats epoch.
        await qa({delay_ms:0});
        const [connection,subject]=clients.at(-1);
        record.replacement=await observe(identity(connection,subject),request(connection));
        positive(record.replacement,2);
        const live=await qa();
        record.stillActive=live.active;
        assert(live.active===held.length-1 && live.requests===held.length+1,"recover_while_saturated");
      }
    } finally {
      record.held=await Promise.all(held);
      record.upstream=statsForReport(await drained());
    }
    wire(record.upstream,held.length+(mixed?1:0));
    assert(record.upstream.peak===held.length,"in_flight_peak");
    for (const r of record.held.slice(0,mixed?held.length-1:held.length)) positive(r,2);
    rejected(record.excess,"source_busy");
    const firstWave=record.upstream.events.slice(0,held.length);
    const minEnd=Math.min(...firstWave.filter(e=>e.status===200).map(e=>e.end));
    const maxStart=Math.max(...firstWave.map(e=>e.start));
    assert(record.excess.ms<minEnd-maxStart,"reject_without_queue");
    await control();
    record.after=await observe(identity(excess[0],excess[1]),request(excess[0]));
    positive(record.after,2);
    wire(await drained(),1);
    if (mixed) {
      assert(record.mixedElapsed<minEnd-maxStart,"mixed_overlap");
      for (const result of Object.values(record.parallel)) assert(result.ok,"mixed_control");
    }
  });
}

async function combined() {
  async function timed(fn) {
    const t=runtime();
    try {
      const ok=await fn();
      return {ms:runtime()-t,ok};
    } catch(e) { return {ms:runtime()-t,ok:false,failure:reason(e)}; }
  }
  const [db,negative,owner]=await Promise.all([
    timed(async()=>{
      const packet=await call("apieast","lucy_query",{connectionId:"api_db",measures:["orders.row_count"]});
      if (!packet || packet.isError) return false;
      const data=packet.structuredContent ?? JSON.parse(packet.content[0].text);
      const rows=data.rows ?? data.data?.rows ?? data.data;
      // The isolated sqlite-demo fixture contains six rows in orders.
      return data.answer_verifiability?.schema_version==="1" && Array.isArray(rows) && rows.length===1 &&
        Object.values(rows[0]).some(v=>v===6 || v==="6");
    }),
    timed(async()=>{
      const denied=await observe("apilimits",request(1));
      return denied.kind==="rejected" && denied.noRows && denied.reason==="source_unavailable";
    }),
    timed(async()=>Array.isArray((await admin("/api/admin/api-sources")).assets))
  ]);
  return {db,negative,owner};
}

async function mixed(){
  await run("mixed_unloaded",async record=>{
    await control();
    record.baseline=await combined();
    for(const result of Object.values(record.baseline)) assert(result.ok,"mixed_unloaded");
    wire(await drained(),0);
  });
  await concurrent("global_8_mixed",[[1,1],[1,2],[2,1],[2,2],[3,1],[3,2],[4,1],[4,2]],[5,1],true);
}

async function cancellation() {
  await run("disconnect_releases_slot",async record=>{
    await sleep(1050);
    await control({delay_ms:2500});
    const controller=new AbortController();
    const pending=observe(identity(2,1),request(2),controller.signal);
    try {
      await waitStats(s=>s.active===1);
      const t=runtime();
      controller.abort();
      record.cancel=await pending;
      record.upstream=statsForReport(await drained());
      record.cancelToDrained=runtime()-t;
    } finally { controller.abort(); await pending; }
    assert(record.cancel.kind==="cancelled","client_cancelled");
    assert(record.upstream.events[0].status==="disconnected" && record.cancelToDrained<2000,"origin_cancelled");
    await control();
    record.recovery=await observe(identity(2,1),request(2));
    positive(record.recovery,2);
    wire(await drained(),1);
  });
}

async function rate(){
  await run("connection_token_bucket",async record=>{
    await sleep(1050);
    await control({version:"V2"});
    const start=runtime();
    // Two concurrent 3-page queries spend six tokens on the same connection.
    // Counting HTTPS dispatches isolates the burst window from MCP admission.
    const query={...daily,connection_id:"sales_live",source:"paged_net"};
    const attempts=await Promise.all(["apilimits","apirateload"].map(alias=>observe(alias,query)));
    record.attempts=attempts;
    record.elapsed=runtime()-start;
    record.upstream=statsForReport(await drained());
    record.burstMs=record.upstream.events.at(-1)?.start;
    assert(record.burstMs<200,"burst_window_not_reached");
    assert(attempts.filter(r=>r.kind==="success" && r.exact).length===1,"one_query_complete");
    assert(attempts.filter(r=>r.reason==="source_busy" && r.noRows).length===1,"burst_sixth_denied");
    wire(record.upstream,5);
    await sleep(220);
    record.replenished=await observe("apilimits",order);
    positive(record.replenished,1);
    wire(await drained(),6);
  });
}

try {
  await login();
  if (["prepare","all"].includes(phase)) {
    await run("provision",prepare);
    assert(!process.exitCode,"provisioning_failed");
  }
  if (["limits","all"].includes(phase)) await limits();
  if (["limits","deadlines","all"].includes(phase)) await deadlines();
  if (["capacity","all"].includes(phase)) {
    await concurrent("subject_1",[[1,1]],[1,1]);
    await concurrent("connection_2",[[1,1],[1,2]],[1,3]);
    await concurrent("global_8",[[1,1],[1,2],[2,1],[2,2],[3,1],[3,2],[4,1],[4,2]],[5,1]);
  }
  if (["mixed","all"].includes(phase)) await mixed();
  if (["rate","all"].includes(phase)) await rate();
  if (["cancel","all"].includes(phase)) await cancellation();
} catch(e) {
  report.blocker=reason(e);
  process.exitCode=1;
} finally {
  try {
    if (phase!=="prepare") {
      await drained();
      await control();
      report.restored=true;
    }
  } catch {report.restored=false;process.exitCode=1;}
  report.elapsedMs=runtime()-totalStart;
  report.ended=new Date().toISOString();
  persist();
  console.log("Probe evidence",file);
}
