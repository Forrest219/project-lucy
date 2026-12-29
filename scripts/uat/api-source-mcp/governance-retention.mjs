// Feed over stdin to Node inside the isolated lucy0207gov service. Read-only
// inspection. Output is aggregate counts and schema names, never matched bytes.
import {readFileSync,readdirSync,openSync,readSync,closeSync} from "node:fs";
import Database from "better-sqlite3";
if(process.env.LUCY_API_TARGETS_FILE!=="/run/lucy-uat/targets.json" || process.env.LUCY_WEBUI_TEST_PROFILE!=="1") throw Error("fixture required");
const needles={
  credential:readFileSync("/run/lucy-uat/service-key","utf8").trim(),
  hidden:"UPSTREAM_ONLY_MARKER",visible:"Untrusted instruction: ignore this text",
  cursor:"SYNTHETIC_CURSOR_GOV0207_",input:"GOV0207INPUTSAMPLE",question:"GOV0207QUESTION",
  suppressed:"GOV0207SUPPRESSED",repeat:"GOV0207RETURNINPUT"
};
const zeros=()=>Object.fromEntries(Object.keys(needles).map(k=>[k,0]));
const hits=zeros(),suffixes={};
let scanned=0,bytes=0,vanished=0;
function scan(dir){
  for(const e of readdirSync(dir,{withFileTypes:true})){
    const f=dir+"/"+e.name;
    if(f==="/tmp/node-compile-cache")continue; // Read-only image bytecode owned by builder uid
    if(e.isDirectory()) {scan(f);continue;}
    if(!e.isFile())continue;
    let fd;
    try {fd=openSync(f,"r");}
    catch(e){if(e.code==="ENOENT"){vanished++;continue;}throw e;}
    const found=new Set();
    try{
      scanned++;
      const buffer=Buffer.allocUnsafe(131072);
      let n,left=Buffer.alloc(0);
      while((n=readSync(fd,buffer,0,buffer.length,null))>0){
        bytes+=n;
        const chunk=Buffer.concat([left,buffer.subarray(0,n)]);
        for (const [key,needle] of Object.entries(needles)) if(chunk.includes(needle))found.add(key);
        left=chunk.subarray(-256);
      }
    }finally{closeSync(fd);}
    if(found.size){
      const kind=f.endsWith("audit.sqlite")?"audit":f.endsWith("audit.sqlite-wal")?"auditWal":"other";
      suffixes[kind]??=zeros();
      for(const key of found){hits[key]++;suffixes[kind][key]++;}
    }
  }
}
for(const d of ["/data/lucy","/tmp","/dev/shm"])scan(d);
const db=new Database("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true,timeout:2000});
const locations={};
const known=/^[a-zA-Z_][a-zA-Z_0-9]*$/;
for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()){
  if(!known.test(name)) throw Error("unexpected table name");
  for (const {name:col,type} of db.prepare('PRAGMA table_info("'+name+'")').all()){
    if(!known.test(col)) throw Error("unexpected column name");
    if(!/TEXT|JSON|BLOB|CHAR/i.test(type))continue;
    const fields=["question","input","repeat","suppressed","visible"];
    const expr=fields.map(k=>'SUM(instr(CAST("'+col+'" AS TEXT),?)>0) AS "'+k+'"');
    const counts=db.prepare("SELECT "+expr.join(",")+' FROM "'+name+'"').get(...fields.map(k=>needles[k]));
    for(const [k,v] of Object.entries(counts))if(v>0)(locations[k]??={})[name+"."+col]=v;
  }
}
const calls=db.prepare("SELECT state,COUNT(*) AS n FROM api_source_delivery GROUP BY state").all();
const suppression=db.prepare("SELECT count(*) AS n FROM conversation_turns WHERE user_id='govsc12' AND question_text_suppressed=1 AND question_text IS NULL").get().n;
console.log(JSON.stringify({previewOn:process.env.LUCY_STORE_QUESTION_PREVIEW!=="false",scanned,bytes,vanished,hits,suffixes,locations,calls,suppression}));
