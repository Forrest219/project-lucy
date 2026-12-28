// Live Public MCP only. Pin the two CLI processes to one already charged
// synthetic session. Keep both bearer and continuation credentials local.
import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
import {once} from "node:events";
import * as kimi from "../../e2e/adapters/kimi-code.mjs";
import {TOKEN_ENV} from "../../e2e/adapters/_contract.mjs";
import {tokens,qa,sessionFor,call} from "./client.mjs";
const live=process.argv[2]==="--live";
if(!live&&process.argv[2]!=="--local-check") throw Error("choose --local-check or --live");
if(process.env.LUCY_API_UAT_GOVERNANCE==="1") throw Error("ordinary stack only");
const check=(ok,code)=>{if(!ok) throw Error(code)};
const env=process.env;
const client=live?kimi.probe({env,spawnSync}):null;
if(live) check(client.status==="ready","host unavailable");
const alias="apieast", identity=tokens()[alias], local=randomUUID(), surrogate=randomUUID();
const session=await sessionFor(alias);
const input={connection_id:"sales_live",source:"daily_net",parameters:{from_date:"2026-12-01",to_date:"2026-12-03"},fields:["day","net_amount","estimated"]};
await qa({reset:true});
const start=await qa();
const began=new Date().toISOString();
for(let i=1;i<=60;i++){
  await wait(225);
  const r=await call(alias,"data_api_run",input,session);
  check(!r.isError&&r.structuredContent?.rows?.map(row=>row.net_amount).join(",")==="100.10,0.00","prefill_"+i);
}
const ready=await qa();
check(ready.business-start.business===60&&ready.writes===0,"prefill count");
console.log(JSON.stringify({began,live,client:client?.version,preload:60,upstream:ready.business-start.business}));
let continuation;
const trace=[];
const proxy=createServer(async(req,res)=>{
  const fail=code=>{res.writeHead(code);res.end()};
  try{
    if(req.headers.authorization!=="Bearer "+local || req.url!=="/mcp")return fail(403);
    if(req.method!=="POST")return fail(405);
    let body="";
    for await(const chunk of req){body+=chunk;check(body.length<65536,"large request")}
    const {method,params}=JSON.parse(body);
    const tool=method==="tools/call"?params.name:null;
    const next=tool==="data_session_continue";
    if(next&&continuation&&params.arguments?.token===surrogate) body=body.replaceAll(surrogate,continuation);
    const headers={authorization:"Bearer "+identity,accept:"application/json, text/event-stream","content-type":"application/json"};
    if(method!=="initialize") headers["mcp-session-id"]=session.session;
    const upstream=await fetch("http://127.0.0.1:57207/mcp",{method:"POST",headers,body,redirect:"error",signal:AbortSignal.timeout(20000)});
    let text=await upstream.text();
    const data=text.startsWith("event:")||text.startsWith("data:")?text.split("\n").filter(row=>row.startsWith("data:")).at(-1)?.slice(5):text;
    const r=data?JSON.parse(data).result:null;
    let value={};
    try{value=JSON.parse(r.content[0].text)}catch{}
    if(value.continueToken){
      check(typeof value.continueToken==="string"&&value.continueToken.length>=8,"invalid token");
      continuation=value.continueToken;
    }
    if(continuation)text=text.replaceAll(continuation,surrogate);
    check(!text.includes(identity)&&!text.includes(session.session)&&!text.includes("Bearer "),"secret");
    if(tool&&text.includes("continueToken")&&value?.reason==="question_budget_exhausted") check(text.includes(surrogate),"unmasked");
    if(tool)trace.push({tool:/^data_[a-z_]+$/.test(tool)?tool:"other",status:upstream.status,
      stop:value.reason==="question_budget_exhausted"&&value.partial===true&&value.continuable===true&&!r?.structuredContent?.rows,
      continued:next&&value.ok===true&&!r?.isError,truth:r?.structuredContent?.rows?.map(row=>row.net_amount).join(",")==="100.10,0.00"});
    res.writeHead(upstream.status,{"content-type":upstream.headers.get("content-type")||"application/json",
      ...(method==="initialize"?{"mcp-session-id":randomUUID()}:{})});
    res.end(text);
  }catch{fail(502)}
});
proxy.listen(0,"127.0.0.1");
await once(proxy,"listening");
const mcpUrl="http://127.0.0.1:"+proxy.address().port+"/mcp";
async function localCall(name,args){
  const response=await fetch(mcpUrl,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+local},
    body:JSON.stringify({jsonrpc:"2.0",id:randomUUID(),method:"tools/call",params:{name,arguments:args}})});
  const text=await response.text();
  check(response.ok&&(!continuation||!text.includes(continuation)),"local response");
  return text;
}
try{
  await wait(350);
  if(!live){
    const stop=await localCall("data_api_run",input);
    check(stop.includes(surrogate)&&trace.at(-1)?.stop,"local alias");
    await localCall("data_session_continue",{token:surrogate});
    await localCall("data_api_run",input);
    check(trace[1]?.continued&&trace[2]?.truth&&(await qa()).business-ready.business===1,"local continue");
    console.log(JSON.stringify({local:true,trace}));
  }else{
    const workDir=mkdtempSync(join(tmpdir(),"api-0207-budget-"));
    const prepared=kimi.prepare({workDir,mcpUrl});
    const scope="仅使用 Lucy MCP 的 sales_live.daily_net 和必要的续查工具，不操作本地文件、命令、其他网络或数据源，不显示任何令牌。";
    const ask="请查 2026 年 12 月 1 至 3 日华东每天净销售额，逐天标注暂估、缺口和业务数据截止日。";
    const questions=[ask+"本轮只尝试一次数据查询。如果问询预算耗尽，先停下解释是否可以续查，不要代我继续。",
      "现在我明确要求继续原问题。请使用刚才预算停止返回的续查信息，调用 data_session_continue 后重新查原问题。"+ask];
    let sessionId;
    for(const [i,prompt] of questions.entries()){
      const inv=kimi.buildInvocation({binaryPath:client.binaryPath,question:scope+prompt,workDir,prepared,env,secrets:[identity,local],sessionId});
      const t=performance.now(), offset=trace.length, before=await qa();
      const child=spawn(inv.command,inv.args,{cwd:inv.cwd,env:{...env,...inv.env,[TOKEN_ENV]:local},timeout:150000,stdio:["ignore","pipe","ignore"]});
      let stdout="";
      child.stdout.setEncoding("utf8").on("data",chunk=>{stdout+=chunk});
      const [status]=await once(child,"close");
      const elapsed=Math.ceil(performance.now()-t);
      const got=kimi.parseResult({stdout,exitCode:status});
      const answer=got.finalAnswer.replace(/[\s*`]/g,"");
      const events=trace.slice(offset), after=await qa(), upstream=after.business-before.business;
      const k=events.findIndex(e=>e.continued);
      const checks=i===0?{stopped:events.some(e=>e.stop),noContinuation:k<0,noEgress:upstream===0,
        explains:/预算|额度|次数/.test(answer)&&/续|继续/.test(answer),noRows:!answer.includes("100.1")}:
        {continued:k>=0,readAfter:k>=0&&events.slice(k+1).some(e=>e.truth),upstream:upstream===1,
         first:answer.includes("100.1"),second:/0\.0|[为是:：|]0[元（(|]|零元/.test(answer),
         third:/缺|尚未|无数据|未更|未出/.test(answer),estimate:/暂估|预估/.test(answer),cutoff:/截止|截至|水位/.test(answer)};
      const resumed=!!sessionId&&got.sessionId===sessionId;
      const ok=got.ok&&!!got.sessionId&&(!i||resumed)&&!answer.includes(surrogate)&&Object.values(checks).every(Boolean);
      console.log(JSON.stringify({turn:i+1,elapsed,upstream,status,resumed,checks,events,ok}));
      if(!ok)process.exitCode=1;
      if(!got.ok||!got.sessionId||(!i&&!checks.stopped))break;
      sessionId=got.sessionId;
    }
  }
}finally{
  proxy.close();
  proxy.closeAllConnections();
}
