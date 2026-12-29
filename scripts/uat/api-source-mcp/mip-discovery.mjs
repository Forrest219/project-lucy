// Read-only probe of the actual MIP identity. No additional model calls.
// Run outside the measured window, with the isolated stack still available.
import {randomUUID} from "node:crypto";
import {readFileSync,statSync} from "node:fs";
import {strict as assert} from "node:assert";
import {resolveTokenRef} from "../../e2e/lib/mcp-compatibility-client.mjs";
import {loadQuestionBank} from "../../e2e/run-mcp-inquiry-performance.mjs";
const base="http://127.0.0.1:";
const options={redirect:"error",signal:AbortSignal.timeout(30000)};
const health=(await(await fetch(base+"55217/api/health",options)).json()).data;
if(!health?.gitSha||health.gitSha!==process.env.UAT_EXPECTED_CANDIDATE||!health.ktxRuntime?.ready)
  throw Error("candidate mismatch");
const file=process.env.UAT_COMPAT_TOKEN_FILE;
if(statSync(file).mode&0o077)throw Error("private fixtures required");
const data=JSON.parse(readFileSync(file,"utf8"));
const cases=loadQuestionBank().cases.filter(c=>["QB-FOLLOW-03","QB-JOIN-01"].includes(c.id));
const refs=cases.map(c=>c.identities.find(i=>i.expect.outcome==="allow").tokenRef);
assert(cases.length===2&&new Set(refs).size===1);
const token=resolveTokenRef(refs[0],data.tokens??data).token;
if(!token)throw Error("missing fixture");
let session;
async function rpc(method,params){
  const response=await fetch(base+"57217/mcp",{...options,method:"POST",
    headers:{authorization:"Bearer "+token,accept:"application/json, text/event-stream",
      "content-type":"application/json",...(session?{"mcp-session-id":session}:{})},
    body:JSON.stringify({jsonrpc:"2.0",method,params,...(method.startsWith("notifications/")?{}:{id:randomUUID()})})});
  if(method==="initialize")session=response.headers.get("mcp-session-id");
  const text=await response.text();
  if(!response.ok)throw Error("status "+response.status);
  if(!text)return;
  const line=text.split("\n").filter(l=>l.startsWith("data:")).at(-1);
  const packet=JSON.parse(line?line.slice(5):text);
  if(packet.error)throw Error("RPC error "+packet.error.code);
  return packet.result;
}
const init=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"uat-0207-discovery",version:"1"}});
assert(session);
await rpc("notifications/initialized",{});
const names=(await rpc("tools/list",{})).tools.map(t=>t.name);
const call=(name,args)=>rpc("tools/call",{name,arguments:args});
const connection_id=cases[0].connectionIds[0];
const catalog=await call("data_catalog_list",{connection_id});
const text=JSON.stringify(catalog);
const source=cases[0].sources[0];
let denial;
const schema=await call("data_schema_get",{connection_id,source}).catch(e=>{
  if(!/^(status (403|404)|RPC error -32601)$/.test(e.message))throw e;
  denial=e.message;
  return null;
});
if(schema?.isError){
  const match=JSON.stringify(schema).match(/\b(tool_forbidden|tool_not_found|forbidden|permission_denied|access_denied)\b/);
  denial=match?.[1];
}
const hasSchema=!!schema&&!schema.isError&&JSON.stringify(schema).includes(source);
const registered=names.includes("data_schema_get");
const report={at:new Date().toISOString(),candidate:health.gitSha,questionBankRole:cases[0].identities[0].role,
  registered,hasSchema,denial,query:names.includes("data_query_run"),api:names.includes("data_api_run"),
  catalogOk:!catalog.isError&&text.includes(source),catalogMentionsLegacySchema:text.includes("lucy_read_source"),
  catalogMentionsCanonicalSchema:text.includes("data_schema_get"),
  instructionsMentionSchema:init.instructions?.includes("data_schema_get"),
  hintsDeclaredMeasure:text.includes("total_sales"),hintsJoin:/\bjoins?\b|关联关系/i.test(text),
  hintsManager:text.includes("regional_manager")};
console.log(JSON.stringify(report));
if(!report.catalogOk||!report.query||hasSchema!==registered||(!registered&&!denial))process.exitCode=1;
