// Only the isolated SQLite UAT overlay mounts these copies. The production
// image contains no gate, fault switch or test endpoint.
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdirSync,chmodSync,existsSync,unlinkSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {pathToFileURL,fileURLToPath} from "node:url";
import {join} from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const dir=join(root,"inbox/uat-api-source-mcp/checkpoints");
const gates=join(dir,"gates");
const at=name=>join(gates,name);
const target="/app/webui/server/modules/api-sources/";
const hash=text=>createHash("sha256").update(text).digest("hex");
const guard=`
import * as fs from "node:fs";
async function checkpoint(subject:string, name:string) {
  if(subject!=="apifence") return;
  const fs=await import("node:fs/promises");
  const dir="/run/lucy-uat/gates/";
  try { await fs.rename(dir+name,dir+"ready"); }
  catch(e) { if(e.code==="ENOENT") return; throw e; }
  for(let t=Date.now()+6000; Date.now()<t;){
    try { await fs.stat(dir+"ready"); }
    catch(e) { if(e.code==="ENOENT") return; throw e; }
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error("checkpoint timed out");
}
`;
function transform(file,edits) {
  const original=readFileSync(join(root,"webui/server/modules/api-sources",file),"utf8");
  let text=original;
  for (const [marker,after] of edits) {
    if(text.split(marker).length!==2) throw Error("unexpected marker in "+file);
    text=text.replace(marker,marker+"\n      "+after);
  }
  if(file==="mcp.ts")text=text.replace("const frame=JSON.stringify({jsonrpc:", "let frame=JSON.stringify({jsonrpc:");
  text+=guard;
  writeFileSync(join(dir,file),text);
  console.log(JSON.stringify({file,original:hash(original),instrumented:hash(text)}));
}
function generate(){
  mkdirSync(gates,{recursive:true});
  chmodSync(gates,0o777); // Only marker basenames, inside private fixture.
  transform("mcp.ts",[
    ["const audit=journal;",'await checkpoint(identity.userId,"pre");'],
    ["audit.prepared(count);",'await checkpoint(identity.userId,"final");'],
    ["const frame=JSON.stringify({jsonrpc:\"2.0\",id,result});",`if(delivery) {
      const file="/run/lucy-uat/gates/corrupt";
      if(fs.existsSync(file)){
        const carrier=fs.readFileSync(file,"utf8");
        fs.unlinkSync(file);
        const broken=JSON.parse(frame);
        if(carrier==="text") broken.result.content[0].text="{}";
        else if(carrier==="structured") delete broken.result.structuredContent.answer_verifiability;
        else if(carrier==="meta") delete broken.result._meta.lucy.answer_verifiability;
        frame=JSON.stringify(broken);
      }
    }`]
  ]);
  transform("executor.ts",[['if (status!=="page") await sleep(50,undefined,{signal});',
    'if(status==="page") await checkpoint(options.subjectId,"between");']]);
  const volumes=["mcp.ts","executor.ts"].map(file=>join(dir,file)+":"+target+file+":ro");
  volumes.push(gates+":/run/lucy-uat/gates");
  writeFileSync(join(dir,"overlay.yml"),JSON.stringify({services:{lucy:{volumes}}}));
}
export function arm(name,value=""){
  if(!["pre","between","final","corrupt"].includes(name))throw Error("unknown checkpoint");
  if(existsSync(at("ready")))throw Error("checkpoint in use");
  writeFileSync(at(name),value,{flag:"wx",mode:0o644});
  chmodSync(at(name),0o644);
}
export function release(name){
  for(const path of [at(name),at("ready")]) if(existsSync(path))unlinkSync(path);
}
export async function arrived(){
  for(let i=0;i<300;i++) {
    if(existsSync(at("ready")))return true;
    await sleep(10);
  }
  return false;
}
async function corrupt(){
  const {call,qa}=await import("./client.mjs");
  const request=()=>call("apieast","data_api_run",{connection_id:"sales_live",source:"daily_net",
    parameters:{from_date:"2026-12-01",to_date:"2026-12-03"}});
  for(const carrier of ["text","structured","meta"]){
    await qa({reset:true});
    arm("corrupt",carrier);
    try{
      const bad=await request();
      const consumed=!existsSync(at("corrupt"));
      const good=await request();
      const {business,writes}=await qa();
      const ok=consumed&&bad.isError===true&&bad.data?.reason==="source_contract_changed"&&
        !bad.structuredContent&&!/rows|net_amount|100\.10/.test(JSON.stringify(bad))&&
        good.structuredContent?.rows?.length===2&&business===2&&writes===0;
      console.log(JSON.stringify({carrier,ok,consumed,business,writes,reason:bad.data?.reason,restored:good.structuredContent?.rows?.length}));
      if(!ok) process.exitCode=1;
    }finally{release("corrupt")}
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv[2]==="generate")generate();
  else if(process.argv[2]==="corrupt")await corrupt();
  else throw Error("use generate or corrupt");
}
