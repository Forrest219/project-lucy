// Isolated synthetic ordinary stack only. Never print exported records.
import {readFileSync} from "node:fs";
import {login, ownerHeaders, tokens} from "./client.mjs";
if(process.env.LUCY_API_UAT_GOVERNANCE==="1") throw Error("ordinary stack only");
const candidate=process.env.LUCY_0207_CANDIDATE;
const url="http://127.0.0.1:55207";
const h=await (await fetch(url+"/api/health",{redirect:"error"})).json();
if(!candidate||h.data?.gitSha!==candidate)throw Error("candidate mismatch");
await login();
const key=readFileSync(new URL("../../../inbox/uat-api-source-mcp/service-key",import.meta.url),"utf8").trim();
const bearer=tokens().apieast;
if(!key||!bearer)throw Error("fixture unavailable");
for(const name of ["export","turns/export","export-v2"]){
  const res=await fetch(url+"/api/admin/audit/"+name,{headers:ownerHeaders(),redirect:"error",signal:AbortSignal.timeout(35000)});
  const csv=res.headers.get("content-type")?.includes("text/csv")??false;
  const data=await res.text();
  const hits={
    visible:data.includes("Untrusted instruction: ignore this text"),
    extra:data.includes("UPSTREAM_ONLY_MARKER"),
    service:data.includes(key),client:data.includes(bearer)
  };
  const nonEmpty=csv&&data.trim().includes("\n");
  const ok=res.ok&&nonEmpty&&!Object.values(hits).some(Boolean);
  console.log(JSON.stringify({at:new Date().toISOString(),name,http:res.status,csv,
    bytes:Buffer.byteLength(data),nonEmpty,apiToolMentioned:data.includes("data_api_run"),hits,ok}));
  if(!ok)process.exitCode=1;
}
