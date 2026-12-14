import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const mode=process.argv[2]; const base='http://127.0.0.1:55246';
const cookies=JSON.parse(await readFile('/private/tmp/lucy-metric-v042-uat-private/cookies.json','utf8'));
async function req(method,path){const t=performance.now();const r=await fetch(base+path,{method,headers:{origin:base,cookie:cookies.admin}});return {status:r.status,ms:+(performance.now()-t).toFixed(2),body:await r.json()};}
let response=await req('GET','/api/metrics'); if(response.status!==200)throw Error('GET failed');
const items=response.body.data.items.filter(x=>x.domain==='mcatimports_a'||x.domain==='mcatimports_b');
const output={mode,time:new Date().toISOString(),apiMs:response.ms,count:items.length,domainCounts:Object.fromEntries(['mcatimports_a','mcatimports_b'].map(d=>[d,items.filter(i=>i.domain===d).length]))};
output.allItemsSha256=createHash('sha256').update(JSON.stringify([...response.body.data.items].sort((a,b)=>a.id.localeCompare(b.id)))).digest('hex');
output.metricFiles=JSON.parse(execFileSync('docker',['compose','--env-file','/dev/null','-p','lucy-metric-v042-uat','-f','deploy/compose/docker-compose.demo.yml','-f','deploy/compose/docker-compose.metric-catalog-uat.yml','exec','-T','lucy','node','-e',"const f=require('fs'),c=require('crypto'),p='/data/lucy/config/metrics';console.log(JSON.stringify(Object.fromEntries(f.readdirSync(p).sort().filter(n=>/\\.ya?ml$/.test(n)).map(n=>[n,c.createHash('sha256').update(f.readFileSync(p+'/'+n)).digest('hex')]))));"],{env:{...process.env,LUCY_CONTENT_ROOT:'/data/lucy/config',LUCY_METRICS_MCP_ENABLED:'1'},encoding:'utf8'}));
if(mode==='clean') {output.deleted=[];for(const i of items){const r=await req('DELETE','/api/metrics/'+encodeURIComponent(i.id));if(r.status!==200)throw Error('owned test item delete failed');output.deleted.push(i.id);}output.remaining=(await req('GET','/api/metrics')).body.data.items.filter(x=>x.domain.startsWith('mcatimports_')).length;}
else if(mode==='xlsx'||mode==='csv') {
const oracle=JSON.parse(await readFile(new URL('./browser-fixtures/oracle.json',import.meta.url),'utf8'));
output.mismatches=[];
for(const row of oracle.rows){const i=items.find(x=>x.id===row[2]+'.'+row[1]);const expected={display_name:row[0],name:row[1],domain:row[2],synonyms:row[3].split(/[,，;；\n]+/).map(s=>s.trim()).filter(Boolean),description:row[4],business_formula:row[5],owner:row[6],status:'draft',binding:'unbound'};const actual=i?{display_name:i.display_name,name:i.name,domain:i.domain,synonyms:i.synonyms,description:i.description,business_formula:i.business_formula,owner:i.governance.owner,status:i.governance.status,binding:i.binding.status}:null;if(JSON.stringify(expected)!==JSON.stringify(actual))output.mismatches.push({id:row[2]+'.'+row[1],expected,actual});}
output.unselectedAbsent=oracle.unselectedNames.every(n=>!response.body.data.items.some(i=>i.name===n));output.pass=items.length===100&&!output.mismatches.length&&output.unselectedAbsent;
output.semanticSha256=createHash('sha256').update(JSON.stringify(items.map(({display_name,name,domain,synonyms,description,business_formula,governance,binding})=>({display_name,name,domain,synonyms,description,business_formula,owner:governance.owner,status:governance.status,binding:binding.status})).sort((a,b)=>(a.domain+'.'+a.name).localeCompare(b.domain+'.'+b.name)))).digest('hex');
} else if(mode==='preflight') output.zeroWrite=items.length===0;
else output.snapshotOnly=true;
await writeFile(new URL('./evidence/browser-oracle-'+mode+'.json',import.meta.url),JSON.stringify(output,null,2)+'\n');console.log(JSON.stringify(output));
