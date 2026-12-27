import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
const base="inbox/uat-api-source-mcp",out=process.argv[2];
if(!out)throw Error("evidence directory required");
const text=name=>readFileSync(join(base,name),"utf8").trim();
const guard=["service-key","trial-only-key","qa-key","webui-bootstrap-token"].map(text);
guard.push(...Object.values(JSON.parse(text("tokens.json"))));
for(const file of ["owner.json","gov-owner.json","gov-operator.json"])guard.push(JSON.parse(text(file)).password);
const hash=s=>createHash("sha256").update(s).digest("hex");
const emit=(name,data)=>{
  if(guard.some(secret=>!secret || data.includes(secret)))throw Error("redaction: "+name);
  writeFileSync(join(out,name),data);
  console.log(name,data.trim().split("\n").length,hash(data).slice(0,16));
};
mkdirSync(out,{recursive:true});
const groups={
  ordinary:["ordinary","gov-ordinary","challenge","trial","seeded","initial","matrix","stale","nullable","journey","audit-ordinary"],
  "split-audit":["migrated","before","markers","audit-split","receipt","split-csv","markers-before","intent","prepared","post-crash","after","split-after","after-crashes"],
  "offline-export":["offline","exported","csv","unresolved","exported-scan","resumed"],
  governance:["gov-split","stages","receipt-lost","publish-disable","proof-age"],
  "shutdown":["enabled","legacy-enabled","disabled","blocked","legacy-disabled","reenabled","quarantined","legacy-restored","regranted","released","still-unknown"],
  "revocation":["fences","final-markers","preview-off","restored","suppressed","off-scan","preview-on","repeat","on-scan","final"]
};
for(const [group,names] of Object.entries(groups)){
  const lines=[];
  for(const name of names){
    const raw=readFileSync("observations/"+name+".jsonl","utf8").trim();
    for(const line of raw.split("\n")){
      const obs=JSON.parse(line);
      if(obs.label==="FAILED" || obs.ok===false || obs.verified===false || !Object.keys(obs).length)throw Error("review "+name);
      lines.push(JSON.stringify({run:name,...obs}));
    }
  }
  emit(group+".jsonl",lines.join("\n")+"\n");
}
const exp=readdirSync(base).filter(n=>/^expiry-\d+\.json$/.test(n)).sort();
const scope=JSON.parse(text(exp.at(-1)));
if(scope.cases?.length!==26 || scope.cases.some(q=>q.status!=="PASS"))throw Error("review scope expiry");
for(const row of scope.cases){
  if(row.trace)row.traceDigest=hash(row.trace).slice(0,16);
  delete row.trace;
}
emit("scope-expiry.json",JSON.stringify(scope,null,2)+"\n");
