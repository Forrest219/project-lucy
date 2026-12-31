import fs from 'node:fs'
import assert from 'node:assert/strict'
import {parseCli,loadQuestionBank,loadScenarioContract,selectScenarios,resolveScenarioPlan,computeFingerprints,fixtureDigestForPlan,executeScenarioGroup} from '../../../scripts/e2e/run-mcp-inquiry-performance.mjs'
import {startSoakSentinel} from '../../../scripts/uat/lib/soak-sentinel-companion.mjs'
process.umask(0o077)
const dir='inbox/di/control/tri2-',root='/private/tmp/di376uat1231/p154/',read=p=>JSON.parse(fs.readFileSync(p))
const data=read(root+'compat.json'),adminId=read(root+'mip-uat-admin.json').adminId
const sc='FOLLOW_REGION_WARM', contract=loadScenarioContract(), questionBank=loadQuestionBank()
const scenario=selectScenarios({contract,trigger:'pr',requested:[sc]}).scenarios.find(s=>s.scenarioId===sc),plan=resolveScenarioPlan({scenario,questionBank})
assert.equal(plan.problems.length,0)
const setup={},sentinels=[],file=dir+'raw.ndjson'
assert(!fs.existsSync(file))
try{
for(const [arm,sha] of Object.entries({a:'4b583cec190f653c38bd54a1a12a192da5b9b790',b:'e02d01441fd220ace899efb4cf7f468dbd675d26',c:'3c036548fc318aead21facb4b20044f569fbd6b3'})){
 const port=39870+2*'abc'.indexOf(arm),baseUrl='http://127.0.0.1:'+port,mcpUrl='http://127.0.0.1:'+(port+1)+'/mcp'
 const health=(await (await fetch(baseUrl+'/api/health')).json()).data
 assert.equal(health.gitSha,sha)
 assert.equal(health.policy.degradedGlobal,false)
 assert(!health.policy.degradedAgents.includes('uat_compat_p154_readonly'))
 const env={...process.env,LUCY_MCP_URL:mcpUrl,LUCY_WEBUI_URL:baseUrl,UAT_MCP_PERF_TOKEN_FILE:root+'perf.json',...(data.tokens??data)}
 const {options}=parseCli(['--trigger','pr','--scenario',sc,'--mcp-url',mcpUrl])
 const digests={...computeFingerprints({contractPath:options.contractPath,questionBankPath:options.questionBankPath,questionBank,deps:{git:()=>({candidateFingerprint:'git:'+sha})}}),fixtureDigest:fixtureDigestForPlan(plan)}
 setup[arm]={plan,sampleCount:1,digests,options,env}
 sentinels.push(startSoakSentinel({baseUrl,mcpUrl,adminId,passwordFile:root+'mip-sentinel-password.txt',intervalMs:5000,outPath:dir+arm+'-sentinel.json',logPath:dir+arm+'-sentinel.jsonl'}))
}
let round=-2
for(const order of ['abc','cba',...Array(10).fill(['abc','bca','cab','cba','acb','bac']).flat()]){
 for(const arm of order){
  const start=Date.now()
  const r=await executeScenarioGroup({...setup[arm],runId:'diag-'+arm+'-'+start})
  assert.equal(r.attempts.length,1)
  const v=r.attempts[0]
  fs.appendFileSync(file,JSON.stringify({arm,round,start,stop:Date.now(),v})+'\n')
 }
 console.log(round++,order)
}
}finally{await Promise.all(sentinels.map(s=>s.stop()))}
