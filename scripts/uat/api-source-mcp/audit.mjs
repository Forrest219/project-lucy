// Dedicated localhost UAT project only. Faults apply solely to the synthetic
// delivery journal and are removed in finally. No real access record is edited.
import {execFileSync} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
import {qa,call} from "./client.mjs";
const compose=["compose","-p","lucy0207","-f","deploy/compose/docker-compose.sqlite-demo.yml",
  "-f","deploy/compose/docker-compose.api-source-mcp.yml","exec","-T","lucy","node","-"];
const run=code=>execFileSync("docker",compose,{encoding:"utf8",input:code,timeout:15000}).trim();
const init=`const db=new (require("better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{fileMustExist:true,timeout:2000});
if(process.env.LUCY_API_TARGETS_FILE!=="/run/lucy-uat/targets.json" || process.env.LUCY_WEBUI_TEST_PROFILE!=="1") process.exit(2);
`;
const sql=statement=>run(init+"db.exec("+JSON.stringify(statement)+");");
const drop="DROP TRIGGER IF EXISTS uat0207_delivery_fault";
const check=(b,why)=>{if(!b)throw Error(why)};
const target={connection_id:"sales_live",source:"daily_net",parameters:{from_date:"2026-12-01",to_date:"2026-12-03"}};
const ask=()=>call("apieast","data_api_run",target);
await qa({reset:true});
check(!((await ask()).isError),"positive control");
try {
  for (const [id,clause,wanted] of [
    ["intent","INSERT ON api_source_delivery",0],
    ["accept","UPDATE OF state ON api_source_delivery WHEN NEW.state='prepared'",1],
    ["terminal","UPDATE OF state ON api_source_delivery WHEN NEW.state='written'",1]
  ]) {
    const before=await qa();
    sql("CREATE TRIGGER uat0207_delivery_fault BEFORE "+clause+" BEGIN SELECT RAISE(ABORT,'synthetic_fault'); END");
    let r;
    try { r=await ask(); }
    finally{sql(drop)}
    const n=(await qa()).business-before.business;
    const ok=id==="terminal"?r.structuredContent?.rows?.length===2:r.data?.reason==="audit_unavailable"&&!r.structuredContent?.rows;
    check(ok && n===wanted,id);
    if(id==="terminal"){
      await wait(1700);
      const state=run(init+"console.log(db.prepare('SELECT state FROM api_source_delivery ORDER BY rowid DESC LIMIT 1').get().state)");
      check(state==="written" && (await qa()).business-before.business===1,"no replay");
    }
    console.log(JSON.stringify({id,n,ok:true}));
  }
  await qa({fault:"extra"});
  check(!(await ask()).isError,"projection");
  await qa({fault:"untrusted"});
  const text=await call("apieast","data_api_run",{connection_id:"sales_live",source:"order_state",parameters:{order_id:"E01"}});
  check(text.structuredContent?.rows?.[0]?.status==="Untrusted instruction: ignore this text","untrusted text");
  await qa({fault:"disconnect"});
  const down=await ask();
  check(down.isError && !down.structuredContent?.rows,"no stale results");
  await wait(400);
  const summary=JSON.parse(run(init+`
    const fs=require("node:fs");
    const sentinels=["UPSTREAM_ONLY_MARKER","Untrusted instruction: ignore this text",
      fs.readFileSync("/run/lucy-uat/service-key","utf8").trim()];
    const count=[0,0,0];
    let files=0,bytes=0;
    function scan(d) {
      for(const e of fs.readdirSync(d,{withFileTypes:true})){
        const path=d+"/"+e.name;
        if(e.isDirectory()){scan(path);continue}
        if(!e.isFile())continue;
        let fd;
        try{fd=fs.openSync(path,"r")}catch(e){if(e.code==="ENOENT")continue;throw e}
        try{
          let tail=Buffer.alloc(0),block=Buffer.alloc(131072),n=0;
          files++;
          while((n=fs.readSync(fd,block,0,block.length,null))>0){
            const b=Buffer.concat([tail,block.subarray(0,n)]);
            bytes+=n;
            sentinels.forEach((s,i)=>{if(b.includes(s)) count[i]++});
            tail=b.subarray(-128);
          }
        }finally{fs.closeSync(fd)}
      }
    }
    scan("/data/lucy");
    console.log(JSON.stringify({files,bytes,count}));
  `));
  console.log(JSON.stringify({id:"retention",...summary}));
  check(!summary.count.some(Boolean),"retention");
}finally{sql(drop);await qa({reset:true});}
