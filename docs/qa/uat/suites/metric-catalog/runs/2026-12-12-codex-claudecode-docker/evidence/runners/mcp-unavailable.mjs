import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractMetric } from '../../scripts/uat/mcp-session-regression.mjs';
const phase=process.argv[2];
if(!['ff0','ff1-missing','ff1-draft-only'].includes(phase))throw new Error('Expected phase ff0, ff1-missing, ff1-draft-only');
const repo=fileURLToPath(new URL('../../',import.meta.url));
const privateDir='/private/tmp/lucy-metric-v042-uat-private';
const token=JSON.parse(await readFile(`${privateDir}/mcp-identities.json`,'utf8')).identities.sales.token;
const cookie=JSON.parse(await readFile(`${privateDir}/cookies.json`,'utf8')).admin;
const report={at:new Date().toISOString(),phase,checks:[],rpc:[],scope:'Public MCP unavailable-state functionality; no lifecycle or directory mutation'};
const check=(id,pass,detail={})=>report.checks.push({id,result:pass?'PASS':'FAIL',...detail});
const env={...process.env,LUCY_CONTENT_ROOT:'/data/lucy/config'};
const compose=['compose','--env-file','/dev/null','-p','lucy-metric-v042-uat','-f','deploy/compose/docker-compose.demo.yml','-f','deploy/compose/docker-compose.metric-catalog-uat.yml'];
const cid=execFileSync('docker',[...compose,'ps','-q','lucy'],{cwd:repo,env,encoding:'utf8'}).trim();
const project=execFileSync('docker',['inspect',cid,'--format','{{ index .Config.Labels "com.docker.compose.project" }}'],{cwd:repo,env,encoding:'utf8'}).trim();
if(project!=='lucy-metric-v042-uat')throw new Error('Refused nonisolated project');
const projectStateCode=`const fs=require('node:fs');const path=require('node:path');const dir=path.join(process.env.LUCY_CONTENT_ROOT,'metrics');console.log(JSON.stringify({flag:process.env.LUCY_METRICS_MCP_ENABLED,contentRoot:process.env.LUCY_CONTENT_ROOT,metricsDirExists:fs.existsSync(dir),metricYamlFiles:fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/\\.ya?ml$/.test(n)).length:0}));`;
report.observed=JSON.parse(execFileSync('docker',[...compose,'exec','-T','lucy','node','-e',projectStateCode],{cwd:repo,env,encoding:'utf8'}));
let session;
const parse=text=>!text.trim()?{}:text.trim().startsWith('event:')?text.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>JSON.parse(l.slice(5))).findLast(r=>r.result||r.error)||{}:JSON.parse(text);
const ok=r=>r.status>=200&&r.status<300&&!r.body.error&&!r.body.result?.isError;
async function rpc(method,params={}){const id=`mcat-${phase}-${report.rpc.length+1}`;const start=performance.now();const res=await fetch('http://127.0.0.1:57846/mcp',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:`Bearer ${token}`,...(session?{'mcp-session-id':session}:{})},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(30_000)});const headerSession=res.headers.get('mcp-session-id');if(headerSession)session=headerSession;const result={status:res.status,ms:Math.round((performance.now()-start)*100)/100,body:parse(await res.text())};report.rpc.push({id,method,params,...result,sessionPresent:Boolean(session)});return result;}
const tool=(name,args)=>rpc('tools/call',{name,arguments:args});
try{
  const metrics=await fetch('http://127.0.0.1:55246/api/metrics',{headers:{cookie},signal:AbortSignal.timeout(20_000)});const metricsJson=await metrics.json();report.metricCounts=metricsJson.data?.counts;
  check('observed-fixture-state',metrics.ok&&(phase==='ff0'?report.observed.flag==='0'&&report.metricCounts?.certified>0:phase==='ff1-missing'?report.observed.flag==='1'&&!report.observed.metricsDirExists&&report.metricCounts?.total===0:report.observed.flag==='1'&&report.observed.metricsDirExists&&report.metricCounts?.total>0&&report.metricCounts?.certified===0),{observed:report.observed,counts:report.metricCounts});
  if(report.checks.some(c=>c.result==='FAIL'))throw new Error('Fixture state differs; do not test wrong branch');
  const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:`mcat-${phase}`,version:'0.42.0'}});check('initialize',ok(init));await rpc('notifications/initialized');
  const listed=await rpc('tools/list');const names=(listed.body.result?.tools??[]).map(t=>t.name).sort();
  const baseline=JSON.parse(await readFile(new URL('./mcp-baseline-evidence.json',import.meta.url),'utf8')).toolLists.sales;
  check('complete-tools-list-preserved',ok(listed)&&JSON.stringify(names)===JSON.stringify(baseline),{names,baseline});
  for(const [name,args] of [['lucy_metric_search',{query:'mcatmcp'}],['lucy_metric_read',{id:'mcatmcp.sales_orders'}]]){const unavailable=await tool(name,args);check(`${name}-unavailable`,!ok(unavailable),{body:unavailable.body});}
  const catalog=await tool('lucy_catalog',{});check('catalog-legal',ok(catalog));
  const source=await tool('lucy_read_source',{connectionId:'demo-mysql',sourceName:'superstore_orders'});check('source-read-legal',ok(source));
  const query=await tool('lucy_query',{connectionId:'demo-mysql',measures:['superstore_orders.order_count','superstore_orders.total_sales'],segments:['superstore_orders.active_rows'],limit:5});const count=Number(extractMetric(query.body,'order_count'));const sales=Number(extractMetric(query.body,'total_sales'));
  check('direct-query-golden',ok(query)&&count===1000&&Math.abs(sales-1459476.0953)<0.01,{count,sales,ms:query.ms});
}catch(error){report.checks.push({id:'runner-exception',result:'BLOCKED',message:error.message});}
report.summary={pass:report.checks.filter(c=>c.result==='PASS').length,fail:report.checks.filter(c=>c.result==='FAIL').length,blocked:report.checks.filter(c=>c.result==='BLOCKED').length};report.verdict=report.summary.fail?'FAIL':report.summary.blocked?'BLOCKED':'PASS';
const json=JSON.stringify(report,null,2).split(token).join('[REDACTED]').split(cookie).join('[REDACTED]');await writeFile(new URL(`./mcp-unavailable-${phase}-evidence.json`,import.meta.url),json);
console.log(JSON.stringify({phase,verdict:report.verdict,summary:report.summary,credentialsPrinted:false}));if(report.verdict!=='PASS')process.exitCode=1;
