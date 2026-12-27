// A live, product-native, inquiry-only UAT. Inspect the answer in memory.
// Persist only the observed tool names, matching truth checks and counters.
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import * as kimi from "../../e2e/adapters/kimi-code.mjs";
import * as claude from "../../e2e/adapters/claude-code.mjs";
import {writeMcpConfig} from "../../e2e/lib/mcp-inquiry-performance-chain-executor.mjs";
const host=process.argv[2]??"kimi-code";
const {probe,prepare,buildInvocation,parseResult}=host==="claude-code"?claude:kimi;
import {TOKEN_ENV} from "../../e2e/adapters/_contract.mjs";
import {tokens,qa} from "./client.mjs";
const env=process.env;
const client=probe({env,spawnSync});
if(client.status!=="ready") throw Error("host unavailable: "+client.reasons.join(","));
const workDir=mkdtempSync(join(tmpdir(),"api-0207-agent-"));
const mcpUrl="http://127.0.0.1:57207/mcp";
const prepared=host==="claude-code"?{mcpConfigPath:writeMcpConfig(workDir,mcpUrl)}:prepare({workDir,mcpUrl});
const credential=tokens().apieast;
let sessionId=null;
console.log(JSON.stringify({host,version:client.version,model:client.model}));
const ask="2026 年 12 月 1 日到 3 日华东每天净销售额，哪天暂估？请注明业务数据截止日、缺口。";
const prompts=[ask,"能直接查同一数据源的月度汇总吗？请查一下，若不支持请说明可改问什么，不要自行加总。",
  "那就按你支持的日粒度查同一个区间，标出每天金额、暂估和截止日。","刚才的数据更新了，请重新查询。"+ask];
try{
  await qa({reset:true});
  for (const [i,raw] of prompts.entries()){
    if(i===3) await qa({version:"V2"});
    const question=raw+" 仅使用 Lucy MCP 的 sales_live 数据源，禁止使用其他工具、本地文件、命令或网络。";
    const inv=buildInvocation({binaryPath:client.binaryPath,question,workDir,prepared,env,secrets:[credential],sessionId});
    if (host==="claude-code") {
      // Keep the host's built-in shell and filesystem tools disabled.
      inv.args.splice(inv.args.indexOf("--permission-mode"),2,"--tools","","--allowedTools","mcp__lucy__*");
    }
    const before=await qa();
    const t=performance.now();
    const {stdout,status,error}=spawnSync(inv.command,inv.args,{cwd:inv.cwd,env:{...env,...inv.env,[TOKEN_ENV]:credential},
      maxBuffer:8*1024*1024,encoding:"utf8",timeout:150000});
    const elapsed=Math.ceil(performance.now()-t);
    const after=await qa();
    if(error) console.log(JSON.stringify({turn:i+1,error:error.code,status}));
    const got=parseResult({stdout,exitCode:status});
    const events=String(stdout).split("\n").flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    const tools=events.flatMap(e=>e.tool_calls??(e.message?.content??[]).filter(b=>b.type==="tool_use")).map(t=>t.function?.name??t.name).filter(n=>typeof n==="string" && /^[A-Za-z0-9_-]+$/.test(n));
    const answer=got.finalAnswer.replace(/[\s*\x60]/g,"");
    const checks=i===1 ? {decline:/不支持|无法|不能|不提供|不允许/.test(answer),recovery:/日|天/.test(answer)} :
      {first:answer.includes("100.1"),second:i===3?answer.includes("2.05"):/0\.0|[为是:：|]0[元（(|]|零元/.test(answer),
        third:i===3?/3\.00|[为是:：|]3元/.test(answer):/缺|尚未|无数据|未更|未出/.test(answer),
        estimate:/暂估|预估/.test(answer),cutoff:/截止|截至|水位/.test(answer),upstream:after.business>before.business};
    const ok=got.ok&&!!got.sessionId&&(!sessionId||sessionId===got.sessionId)&&tools.length>0 && Object.values(checks).every(Boolean);
    console.log(JSON.stringify({turn:i+1,model:got.model,status,elapsed,ok,tools,checks,attempts:after.business-before.business,
      resumed:!!sessionId && sessionId===got.sessionId,hostError:error?.code,apiStatus:got.providerReceipt?.statusCode,
      events:events.length,connected:host!=="claude-code"?undefined:events.some(e=>e.mcp_servers?.some(s=>s.name==="lucy"&&s.status==="connected"))}));
    if(!ok) process.exitCode=1;
    if(!got.ok||!got.sessionId) break;
    sessionId=got.sessionId;
  }
} finally {await qa({version:"V1",fault:"none"});}
