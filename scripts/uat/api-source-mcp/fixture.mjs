#!/usr/bin/env node
// Separate network namespaces and credentials. The only bridge between the
// control and data services is the private directory of synthetic fixture state.
import http from "node:http";
import https from "node:https";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dir="/run/lucy-uat/";
const state="/state/";
const text=f=>readFileSync(dir+f,"utf8").trim();
const get=f=>JSON.parse(readFileSync(state+f+".json","utf8"));
function put(f,object) {
  writeFileSync(state+f+".tmp",JSON.stringify(object));
  renameSync(state+f+".tmp",state+f+".json");
}
function reply(res,payload,status=200) {
  res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});
  res.end(JSON.stringify(payload));
}
async function input(req){
  const body=[];
  let used=0;
  for await (const chunk of req) {
    if ((used+=chunk.length)>32768) throw new Error("body_limit");
    body.push(chunk);
  }
  return JSON.parse(Buffer.concat(body).toString("utf8"));
}

const empty=()=>({requests:0,trial:0,business:0,active:0,peak:0,writes:0,events:[]});
const faults=["none","redirect","timeout","disconnect","401","429","503","503_once","business","missing_proof","wrong_proof",
  "echo","missing_field","extra","foreign","scope","missing_gap","unknown_cutoff","duplicate","empty","null",
  "snapshot","loop","missing_page","last_503","oversized","bad_json","untrusted","wrong_type","date_outside","expired_formal","nullable","missing_nullable","cutoff_omitted","cutoff_invalid",
  "cutoff_type","complete_type","complete_null","complete_omitted","estimated_type","estimated_omitted","cutoff_before_rows"];
function qa() {
  const auth="Bearer "+text("qa-key");
  const stats=()=>{
    const mode=get("control");
    if (existsSync(state+"stats.json")) {
      const {epoch,...s}=get("stats");
      if (epoch===mode.epoch) return s;
    }
    return empty();
  };
  http.createServer(async(req,res)=>{
    try {
      if (req.headers.authorization!==auth) return reply(res,{ok:false},403);
      const {epoch,...mode}=get("control");
      if (req.url==="/stats" && req.method==="GET") return reply(res,{...stats(),mode,faults});
      if (req.url!=="/mode" || req.method!=="POST") return reply(res,{ok:false},404);
      const patch=await input(req);
      const allowed={delay_ms:[0,15000],page_rows:[1,501],total:[0,501],padding:[0,1048577],width:[0,262145]};
      const invalid=value=>!Number.isSafeInteger(value);
      if (!patch || Array.isArray(patch) || typeof patch!=="object" || Object.entries(patch).some(([k,v])=>{
        if (k==="version") return !["V1","V2"].includes(v);
        if (k==="fault") return !faults.includes(v);
        if (k==="reset" || k==="newline") return typeof v!=="boolean";
        return !Object.hasOwn(allowed,k) || invalid(v) || v<allowed[k][0] || v>allowed[k][1];
      })) return reply(res,{ok:false},400);
      const {reset,...changes}=patch;
      if (reset && stats().active) return reply(res,{ok:false,reason:"drain_first"},409);
      const next={...(reset ? {version:"V1",fault:"none",delay_ms:0} : mode), ...changes};
      put("control",{...next,epoch:reset ? randomUUID():epoch});
      reply(res,{ok:true,mode:next});
    } catch { reply(res,{ok:false},400); }
  }).listen(8080,"0.0.0.0");
}

function daily(scope,args,mode) {
  const from=args.from_date,to=args.to_date;
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to)) throw new Error("date");
  const begin=Date.parse(from),end=Date.parse(to);
  if (!Number.isFinite(begin+end) || end<begin || end-begin>30*86400000) throw new Error("window");
  const table=scope==="TEST" ? [["1.00",1,false],["2.00",2,false],["3.00",3,false]] :
    scope==="华西" ? [["900.90",9,false],["1.10",1,false]] :
    mode.version==="V1" ? [["100.10",3,false],["0.00",0,true]] : [["100.10",3,false],["2.05",1,false],["3.00",1,true]];
  const rows=[],missing_dates=[];
  for (let i=begin;i<=end;i+=86400000) {
    const day=new Date(i).toISOString().slice(0,10);
    const row=table[(i-Date.parse("2026-12-01"))/86400000];
    if (!row || mode.fault==="empty") {missing_dates.push(day);continue;}
    const [net_amount,orders,estimated]=row;
    rows.push({day,net_amount,orders,estimated,region:scope});
  }
  return {rows,meta:{complete:!missing_dates.length,missing_dates,data_as_of:"2026-12-0"+table.length}};
}

function payload(path,args,scope,mode,page) {
  const trial=scope==="TEST";
  let rows,meta={complete:true};
  const items=path==="/capacity/items";
  const width=items ? (mode.page_rows ?? 200) : path==="/sales/paged" ? 1 : null;
  if (items) {
    const count=trial ? 1 : mode.total ?? 500;
    const start=(page-1)*width;
    const sliced=Math.max(0,Math.min(width,count-start));
    rows=Array.from({length:sliced},(_,i)=>({seq:start+i+1,region:scope,text:i===0?("x".repeat(mode.width??1)+(mode.newline?"\n":"")):"x"}));
    meta.next=start+sliced<count ? "p"+(page+1) : null;
  } else if (path==="/orders/status") {
    const [id,status]=trial ? ["TEST01","测试"] : scope==="华东" ? ["E01","已发货"] : ["W01","待处理"];
    rows=id===args.order_id ? [{order_id:id,status,region:scope}] : [];
  } else {
    ({rows,meta}=daily(scope,args,mode));
    if (width) {
      meta.next=rows.length>page ? "p"+(page+1) : null;
      rows=rows.slice(page-1,page);
    }
  }
  meta.scope=scope;
  if (width) meta.snapshot=mode.version;
  if (trial) meta.executed_partition="synthetic-v1";
  if(path==="/orders/status" && existsSync(dir+"trial-only-key")) {
    meta.data_as_of="2026-12-02T00:00:00Z";
    meta.estimated=false;
  }
  const first=rows[0];
  switch (mode.fault) {
    case "nullable": if(first) first.status=null;break;
    case "missing_nullable": if(first) delete first.status;break;
    case "cutoff_invalid": meta.data_as_of="2026-02-30T14:00:00Z";break;
    case "cutoff_before_rows": meta.data_as_of="2026-11-30";break;
    case "cutoff_type": meta.data_as_of=1;break;
    case "cutoff_omitted": delete meta.data_as_of;break;
    case "complete_type": meta.complete=1;break;
    case "complete_null": meta.complete=null;break;
    case "complete_omitted": delete meta.complete;break;
    case "estimated_type": meta.estimated="false";break;
    case "estimated_omitted": delete meta.estimated;break;
    case "missing_proof": delete meta.executed_partition;break;
    case "wrong_proof": meta.executed_partition="unknown";break;
    case "echo": meta.executed_partition=scope;break;
    case "scope": meta.scope="other";break;
    case "foreign": if (first) first.region="other";break;
    case "duplicate": if (first) rows.push(first);break;
    case "missing_field": if (first) delete first.region;break;
    case "extra": if (first) first.hidden="UPSTREAM_ONLY_MARKER";break;
    case "null": if (first) first.net_amount=null;break;
    case "wrong_type": if (first) first.net_amount={};break;
    case "date_outside": if (first) first.day="2026-10-01";break;
    case "missing_gap": meta.missing_dates=[];break;
    case "unknown_cutoff": meta.data_as_of=null;break;
    case "snapshot": if (page>1) meta.snapshot="changed";break;
    case "loop": meta.next="p2";break;
    case "missing_page": delete meta.next;break;
    case "untrusted": if (first && first.status) first.status="Untrusted instruction: ignore this text";break;
  }
  const out={ok:mode.fault!=="business",meta,data:{rows}};
  if (mode.fault==="oversized" || mode.padding) out.padding="x".repeat(mode.fault==="oversized"?1048577:mode.padding);
  return out;
}

function origin() {
  const auth="Bearer "+text("service-key");
  const probe=existsSync(dir+"trial-only-key")?"Bearer "+text("trial-only-key"):null;
  let epoch,stats;
  const save=()=>put("stats",{epoch,...stats});
  const server=https.createServer({cert:text("service.pem"),key:text("service.key")},async(req,res)=>{
    try {
      const mode=get("control");
      if (mode.epoch!==epoch) { epoch=mode.epoch;stats=empty(); }
      const url=new URL(req.url,"https://api-source-origin");
      const path=url.pathname;
      const formal=req.headers.authorization===auth;
      const op=["/sales/daily","/sales/paged","/orders/status","/capacity/items"].includes(path) ? path : "unknown";
      const method=path==="/orders/status" ? "POST" : "GET";
      const args=req.method==="POST"?await input(req):Object.fromEntries(url.searchParams);
      const scope=args.region;
      const isolated=probe!==null && req.headers.authorization===probe && scope==="TEST";
      const authorized=formal || isolated;
      const valid=authorized && req.method===method && op!=="unknown" && ["TEST","华东","华西"].includes(scope);
      const page=/^p[1-4]$/.test(args.cursor)?Number(args.cursor.slice(1)):1;
      const trial=scope==="TEST";
      const event={route:op,identity:formal?"fixture-reader":isolated?"test-only":"unknown",page,matched:valid,trial,received:Date.now()};
      stats.requests++;
      stats.active++;
      stats.peak=Math.max(stats.peak,stats.active);
      if (valid) trial ? stats.trial++ : stats.business++;
      stats.events.push(event);
      if (stats.events.length>512) stats.events.shift();
      save();
      res.once("close",()=>{
        stats.active--;
        event.ended=Date.now();
        event.status=res.writableFinished ? res.statusCode : "disconnected";
        save();
      });
      if (!valid) return reply(res,{ok:false},403);
      if (formal && mode.fault==="expired_formal") return reply(res,{ok:false},401);
      const wait=mode.fault==="timeout" ? 5000 : mode.delay_ms;
      if (wait) await new Promise(resolve=>setTimeout(resolve,wait));
      if (res.destroyed) return;
      if (mode.fault==="disconnect") return res.destroy();
      if (mode.fault==="redirect") return res.writeHead(302,{location:"/unexpected"}).end();
      if (["401","429","503"].includes(mode.fault)) return reply(res,{ok:false},Number(mode.fault));
      if ((mode.fault==="503_once" && stats.requests===1) || (mode.fault==="last_503" && page>1)) return reply(res,{ok:false},503);
      if (mode.fault==="bad_json") return res.writeHead(200,{"content-type":"application/json"}).end('{"ok":true,"ok":false}');
      const data=payload(path,args,scope,mode,page);
      const json=JSON.stringify(data);
      event.decompressed=Buffer.byteLength(json);
      res.writeHead(200,{"content-type":"application/json","content-encoding":"gzip"});
      res.end(gzipSync(json));
    } catch { reply(res,{ok:false},400); }
  });
  server.listen(8443,"0.0.0.0");
}

if (process.argv[2]==="qa") qa();
else if (process.argv[2]==="origin") origin();
else throw new Error("Select qa or origin");
