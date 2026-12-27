import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const dir=new URL('../../../inbox/uat-api-source-mcp/',import.meta.url);
const mode=process.argv[2],candidate=process.argv[3];
if(!/^[a-f0-9]{40}$/.test(candidate)||!["split","ordinary"].includes(mode))throw Error("unsupported");
const files=readdirSync(dir).filter(n=>/^load-[a-z]+-\d+\.json$/.test(n)).map(file=>({file,...JSON.parse(readFileSync(new URL(file,dir)))})).filter(r=>r.deployment===mode && r.candidate===candidate).sort((a,b)=>a.at.localeCompare(b.at));
const probes=[];
for(const r of files){
  for(const c of r.cases){
    const add=(point,p,expected)=>{
      if(p?.trace&&/^trace_[0-9a-f-]{36}$/.test(p.trace))probes.push({file:r.file,arm:c.name,point,trace:p.trace,expected,delivered:p.kind==="success"});
    };
    add("request",c.result,c.upstream?.requests);
    add("excess",c.excess,0);
    for(const p of c.held??[])add("held",p,1);
    for(const p of c.attempts??[])add("burst",p,p.kind==="success"?3:2);
    for(const key of ["after","replacement","recovery","replenished"])add(key,c[key],1);
  }
}
if(!probes.length)throw Error("no completed probes");
const read=`
const Db=require('/app/webui/node_modules/better-sqlite3');
const db=new Db('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true,fileMustExist:true});
const q=db.prepare('SELECT d.state,d.attempts,d.bytes,COUNT(a.attempt) AS recorded,coalesce(sum(a.bytes),0) AS observedBytes FROM api_source_delivery d LEFT JOIN api_source_attempt a ON a.delivery_id=d.id WHERE d.trace_id=? GROUP BY d.id');
const traces=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(traces.map(t=>q.all(t))));
db.close();
`;
const data=JSON.parse(execFileSync("docker",["compose","-p",mode==="split"?"lucy0207gov":"lucy0207","-f","deploy/compose/docker-compose.sqlite-demo.yml","-f","deploy/compose/docker-compose.api-source-mcp.yml","exec","-T","lucy","node","-e",read],{input:JSON.stringify(probes.map(p=>p.trace)),encoding:"utf8"}));
for(let i=0;i<probes.length;i++){
  const p=probes[i],d=data[i][0];
  p.count=data[i].length;
  p.receipt=d;
  p.ok=p.count===1 && d.attempts===p.expected && d.recorded===p.expected && d.bytes===d.observedBytes && d.state===(p.delivered?"written":"failed");
}
const summary={at:new Date().toISOString(),mode,candidate,total:probes.length,passed:probes.filter(p=>p.ok).length,attempts:probes.reduce((n,p)=>n+(p.receipt?.attempts??0),0)};
const file="audit-load-"+mode+"-"+Date.now()+".json";
writeFileSync(new URL(file,dir),JSON.stringify({...summary,probes},null,2)+"\n",{mode:0o600});
console.log(file,summary,probes.filter(p=>!p.ok).map(({arm,point,count,expected,receipt})=>({arm,point,count,expected,receipt})));
if(summary.total!==summary.passed)process.exitCode=1;
