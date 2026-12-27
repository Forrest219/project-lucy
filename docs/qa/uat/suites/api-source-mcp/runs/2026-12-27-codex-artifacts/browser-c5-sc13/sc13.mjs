/**
 * SC-13 · C5 · dedicated lucy0207gov only, visible Chrome.
 * node inbox/api-source-browser-c5-sc13/sc13.mjs ../wt-0207-admin/inbox/uat-api-source-mcp
 * Requires original fixture identity for apiuifinal. No credentials or raw RPC bodies in output.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import {randomUUID} from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
const {chromium}=createRequire(path.resolve("webui/package.json"))("@playwright/test");
const base="http://127.0.0.1:55237", root="/api/admin/api-sources";
const target="load_4", source="daily_net", display=target+"."+source;
const read=file=>readFileSync(path.join(process.argv[2],file),"utf8").trim();
const owner=JSON.parse(read("owner.json"));
const reopen=process.argv.includes("--resume");

const now=()=>new Date().toISOString(), clock=()=>performance.now();
const elapsed=start=>Math.round(clock()-start);
const fingerprint=s=>createHash("sha256").update(s).digest("hex").slice(0,16);
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),now().replace(/[:.]/g,"-"));
mkdirSync(dir,{recursive:true,mode:0o700});
const report={candidate:"4ae1484091553691f1517444022fc68aa295809b",project:"lucy0207gov",base,reopen,started:now(),status:"NOT RUN",
  chrome:null,steps:[],api:[],replay:[],events:[],faults:[],receipts:[]};
const flush=()=>writeFileSync(path.join(dir,"timings.json"),JSON.stringify(report,null,2)+"\n",{mode:0o600});
function check(ok,code){if(!ok)throw Object.assign(new Error(code),{safeCode:code});}
let stage="launch",assetId,previewId;
const browser=await chromium.launch({headless:false,channel:"chrome",args:["--window-size=1920,1150"]});
report.chrome=browser.version();
const context=await browser.newContext({viewport:{width:1920,height:1080},locale:"zh-CN"});
const page=await context.newPage();
page.setDefaultTimeout(16000);
const cdp=await context.newCDPSession(page);
await cdp.send("Emulation.setFocusEmulationEnabled",{enabled:false});
await page.addInitScript(()=>{window.__focusLost=0;window.addEventListener("blur",()=>{window.__focusLost++;});});
const focus=()=>page.evaluate(()=>({visible:document.visibilityState==="visible",focused:document.hasFocus(),
  losses:window.__focusLost,width:innerWidth,height:innerHeight}));
async function foreground(){
  await page.bringToFront();
  await page.waitForFunction(()=>document.visibilityState==="visible" && document.hasFocus());
  return focus();
}
const panel=page.getByTestId("api-sources-panel"),drawer=page.getByTestId("api-source-drawer");
const row=panel.getByRole("row").filter({has:page.getByText(target,{exact:true})});
const button=(name,inElement=drawer)=>inElement.getByRole("button",{name,exact:true});
const visible=loc=>loc.waitFor({state:"visible"});
const roleCode=drawer.locator("code").first();
const sanitize=u=>u.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/ig,"[id]");
const rows=new WeakMap();
page.on("pageerror",()=>report.faults.push(stage));
page.on("request",req=>{
  const url=new URL(req.url());
  if(url.origin!==base||!url.pathname.startsWith("/api/")||url.pathname.startsWith("/api/auth/"))return;
  const entry={stage,start:now(),path:sanitize(url.pathname),method:req.method(),status:null,ms:null};
  report.api.push(entry);rows.set(req,entry);
});
page.on("response",response=>{const entry=rows.get(response.request());if(entry)entry.status=response.status();});
page.on("requestfinished",req=>{
  const entry=rows.get(req);if(!entry)return;
  const t=req.timing();if(t.responseEnd>=0 && t.requestStart>=0)entry.ms=Math.round(t.responseEnd-t.requestStart);
});
page.on("requestfailed",req=>{const entry=rows.get(req);if(entry)entry.aborted=true;});
async function step(name,work,navigation=false){
  stage=name;
  const before=await foreground(),started=now(),index=report.api.length,since=clock();
  await work();
  const ms=elapsed(since);
  const after=await focus();
  check(before.visible&&before.focused&&after.visible&&after.focused&&after.losses===(navigation?0:before.losses),"not-focused");
  const screenshot=name+".png";
  check(!page.url().includes("/login") && !await page.locator("input[type=password]").count(),"login-page");
  const body=await page.locator("body").innerText();
  check(!body.includes(owner.password) && (!previewId||!body.includes(previewId)),"credential-risk");
  await page.screenshot({path:path.join(dir,screenshot),animations:"disabled",
    mask:[page.getByText(owner.adminId,{exact:true}),drawer.locator("code"),page.getByTestId("access-write-recovery-panel").locator("code"),page.getByText(/合同摘要 ·/),page.locator("pre")],maskColor:"#dbe4ef"});
  report.steps.push({name,started,before,after,ui_ms:ms,screenshot,apiIndexes:report.api.slice(index).map((_,i)=>index+i)});
  flush();console.log(name,ms+"ms");
}
async function replay(url){
  const since=clock(),res=await context.request.get(base+url,{headers:{Origin:base}});
  const payload=await res.json();
  report.replay.push({stage,path:sanitize(url),method:"GET",status:res.status(),ms:elapsed(since)});
  check(res.status()===200&&payload.ok,"readback");
  return payload.data;
}
async function invoke(endpoint,action,method="POST"){
  const [r]=await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname===endpoint&&response.request().method()===method),action()]);
  const json=await r.json();
  check(r.status()===200&&json.ok,"http-"+r.status());
  const body=method!=="GET"?r.request().postDataJSON():null;
  return {result:json.data,body};
}
const load=()=>JSON.parse(read("contracts/load_4.json"));
const label=(name,scope=page)=>scope.getByLabel(name,{exact:true});
async function fillDaily() {
  const c = load();
  await button("按日语义问数", drawer).click();
  for (const [key, value] of Object.entries({
    "连接 ID": c.connection_id, "只读操作": c.source, "固定路径": c.path, "接口版本": c.version,
    "负责人": c.owner, "复核人": c.reviewer, "只读依据": c.read_only_evidence, "测试分区": c.trial.scope,
    "证明期望值": c.trial.proof_value, "合成样本 · from_date": c.trial.parameters.from_date,
    "合成样本 · to_date": c.trial.parameters.to_date,
  })) await label(key, drawer).fill(value);
  await drawer.getByRole("combobox", { name: "批准目标" }).selectOption(c.target_id);
}
try {
  stage="login";
  await page.goto(base+"/login",{waitUntil:"domcontentloaded"});
  await foreground();
  await page.locator('input[autocomplete="username"]').fill(owner.adminId);
  await page.locator("#login-password").fill(owner.password);
  await page.getByRole("button",{name:"登录",exact:true}).click();
  await page.waitForURL(u=>!u.pathname.startsWith("/login"));
  await page.waitForLoadState("networkidle");
  const who=await (await context.request.get(base+"/api/auth/status")).json();
  check(who.data?.me?.role==="owner"&&who.data.me.id===owner.adminId,"wrong-owner");
  const alias="apiuifinal",copyId="apiuicopy";
  const token=JSON.parse(read("tokens.json"))[alias];
  check(token,"no-token");
  const role="/admin/roles/"+alias,roleApi="/api"+role;
  const direct={connection_id:target,source};
  const tool="data_api_run";
  const copyApi=roleApi+"/copy";
  const title=(name,scope=page)=>scope.getByText(name,{exact:true});
  const tid=id=>page.getByTestId(id);
  const review=tid("role-permission-review-drawer");
  const editor=page.getByRole("region",{name:"API 数据源授权"});
  const daily=editor.locator("div").filter({has:title(display)}).filter({has:button("添加固定操作授权",page)}).last();
  const group=daily.getByRole("group",{name:"固定操作授权"});
  const nameInput=page.locator("#role-id-input");
  const reviewConfirm=tid("role-review-confirm");
  let session;
  report.mcp=[];report.identity={synthetic:true,alias};
  async function rpc(method,params){
    const started=clock();
    const headers={"content-type":"application/json",authorization:"Bearer "+token,accept:"application/json, text/event-stream"};
    if(session)headers["mcp-session-id"]=session;
    const res=await fetch("http://127.0.0.1:57237/mcp",{headers,method:"POST",redirect:"error",signal:AbortSignal.timeout(25000),
      body:JSON.stringify({jsonrpc:"2.0",id:method.startsWith("notifications/")?undefined:randomUUID(),method,params})});
    const raw=await res.text();
    const packet=raw.startsWith("event:")||raw.startsWith("data:")?raw.split("\n").filter(x=>x.startsWith("data:")).at(-1)?.slice(5):raw;
    const payload=packet?JSON.parse(packet):{};
    if (method==="initialize") session=res.headers.get("mcp-session-id");
    report.mcp.push({stage,method,tool:params.name,ms:elapsed(started),status:res.status,ok:res.ok&&!payload.error&&!payload.result?.isError});
    check(res.ok&&!payload.error&&session,"rpc-"+method+"-"+res.status);
    return payload.result;
  }
  async function counts(){
    const res=await fetch("http://127.0.0.1:59237/stats",{headers:{connection:"close",authorization:"Bearer "+read("qa-key")},redirect:"error"});
    check(res.ok,"qa-stats");const {trial,business,writes}=await res.json();report.stats ??= []; report.stats.push({stage,trial,business,writes});return {trial,business,writes};
  }
  const before=await counts();
  const tools=async()=>(await rpc("tools/list",{})).tools.map(t=>t.name);
  const call=(name,args)=>rpc("tools/call",{name,arguments:args});
  stage="before";
  const oldRole=await replay(roleApi);
  check(oldRole.id===alias && oldRole.usageCount===1 && oldRole.role.allow.tools?.includes("wiki_search"),"unexpected-role");
  check(oldRole.users.every(u=>(u.id??u.agentId)===alias),"foreign-subject");
  await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"api-source-uat",version:"1"}});
  await rpc("notifications/initialized",{});
  report.initialGrant=Boolean(oldRole.role.allow.api_sources?.length);
  report.initialTool=(await tools()).includes(tool);
  check(report.initialGrant===report.initialTool && (!report.initialGrant||reopen),"unexpected-before");
  const find=async()=>(await replay(root)).assets.find(a=>a.draft.connection_id===target&&a.draft.source===source);
  let asset=await find();
  check(!asset||reopen,"already-present");
  if(!asset || !asset.active){
    await step("01-connection",async()=>{
      await page.goto(base+"/connections",{waitUntil:"domcontentloaded"});
      await visible(panel);await panel.scrollIntoViewIfNeeded();
    },true);
    if(!asset){
      await step("02-new",async()=>{
        await button("新建 API 数据源",panel).click();
        await visible(button("按日语义问数"));
      });
      await fillDaily();
      await step("03-save-draft",async()=>{
        const {result}=await invoke(root+"/drafts",()=>button("保存草稿").click());
        check(!result.active && result.version===1 && result.draft.connection_id===target,"draft-invalid");
        await visible(tid("api-operation-summary"));
      });
      asset=await find();
    }else{
      await button("查看操作",row).click();
      await visible(tid("api-operation-summary"));
    }
    check(!asset.active && !asset.pending_operation_id,"draft-not-exclusive");
    const url=root+"/"+asset.asset_id;
    await step("04-trial",async()=>{
      const {body,result}=await invoke(url+"/validate",()=>button("隔离试查").click());
      check(body.mode==="trial"&&body.action==="publish"&&result.expires_at>Date.now(),"missing-proof");
      await visible(button("预览发布影响"));
    });
    await step("05-preview",async()=>{
      const {result}=await invoke(url+"/preview",()=>button("预览发布影响").click());
      previewId=result.preview_id;
      check(previewId && result.affected_roles.length===0 && result.affected_subjects.length===0,"unsafe-impact");
      await visible(button("确认发布"));
    });
    await step("06-publish",async()=>{
      const {result,body}=await invoke(url+"/commit",()=>button("确认发布").click());
      check(body.preview_id===previewId && result.operation_id,"missing-operation");
      report.receipts.push({stage,status:result.status,operationFingerprint:fingerprint(result.operation_id)});
      await visible(roleCode);
      check(await roleCode.innerText()===result.operation_id,"wrong-receipt");
      for(let i=0;i<10 && await button("查询进度").isVisible();i++){
        await button("查询进度").click();
        if(await button("继续原提交").isVisible()) await button("继续原提交").click();
        await page.waitForTimeout(200);
      }
      await visible(drawer.getByText(/运行已生效，待授权/));
      await visible(title("前往授权角色",drawer));
    });
    asset=await find();
  }
  check(asset?.active && !asset.pending_operation_id,"not-active");
  report.published={revision:asset.active.revision,version:asset.version,fingerprint:fingerprint(asset.asset_id)};
  if(!report.initialGrant){
    stage="published-not-granted";
    check(!(await tools()).includes(tool),"publication-granted");
    const denied=await call(tool,{...direct,parameters:{from_date:"2026-12-01",to_date:"2026-12-02"}});
    check(denied.isError && !denied.structuredContent?.rows,"premature-query");
    const afterPublish=await counts();
    report.deltasBeforeGrant={trial:afterPublish.trial-before.trial,business:afterPublish.business-before.business,writes:afterPublish.writes-before.writes};
    check(report.deltasBeforeGrant.business===0 && report.deltasBeforeGrant.writes===0,"premature-upstream");
    await step("07-empty-grant",async()=>{
      await page.goto(base+role+"?tab=tools",{waitUntil:"domcontentloaded"});
      await visible(daily);await daily.scrollIntoViewIfNeeded();
      check(!await daily.getByRole("checkbox").count(),"inherited");
    },true);
    await button("添加固定操作授权",daily).click();
    await label("华东",group).check();
    for(const name of ["业务日 · day","净销售额 · net_amount"])await label(name,group).check();
    await group.getByRole("spinbutton").fill("3");
    let expected;
    await step("08-grant-preview",async()=>{
      const {body}=await invoke(roleApi,()=>button("保存权限配置",page).click(),"PATCH");
      expected=body.patch.allow.api_sources;
      check(body.dryRun&&expected?.length===1 && expected[0].asset_id===asset.asset_id && expected[0].mode==="A" &&
        expected[0].scopes.join()==="华东" && expected[0].fields.join()==="day,net_amount","grant-payload");
      await visible(review);
      const content=await review.innerText();
      check(content.includes(alias)&&content.includes("华东")&&content.includes(tool),"missing-grant");
      await visible(reviewConfirm);
    });
    await step("09-granted",async()=>{
      const {body,result}=await invoke(roleApi,()=>reviewConfirm.click(),"PATCH");
      check(!body.dryRun && JSON.stringify(body.patch.allow.api_sources)===JSON.stringify(expected),"grant-drift");
      report.receipts.push({stage,status:result.status,ack:result.runtimeAck,operationFingerprint:fingerprint(result.operationId)});
      const saved=tid("api-grant-receipt");
      await visible(saved);
      await saved.getByText(/展示待刷新/).waitFor({state:"hidden"});
      check((await saved.innerText()).includes("华东"),"incorrect-scope");
      await saved.scrollIntoViewIfNeeded();
    });
  }
  const rights=(await replay(roleApi)).role.allow.api_sources;
  check(rights.length===1 && rights[0].asset_id===asset.asset_id && rights[0].contract_digest===asset.active.contract_digest &&
    rights[0].mode==="A" && rights[0].scopes.join()==="华东" && rights[0].fields.join()==="day,net_amount","grant-readback");
  stage="same-agent-session";
  const enabled=await tools();
  check(enabled.includes(tool)&&enabled.includes("data_catalog_list")&&enabled.includes("data_schema_get"),"no-mode-a");
  const catalog=(await call("data_catalog_list",{})).structuredContent;
  check(catalog?.sources?.some(s=>s.connection_id===target&&s.source===source&&s.modes.join()==="A"),"not-listed");
  const schema=(await call("data_schema_get",direct)).structuredContent?.sources[0];
  check(schema?.fields?.map(f=>f.name).sort().join()==="day,net_amount" && schema.scope_options?.length===1,"incorrect-definition");
  const query=await call(tool,{...direct,parameters:{from_date:"2026-12-01",to_date:"2026-12-02"}});
  const data=query.structuredContent,proof=data?.answer_verifiability;
  check(!query.isError && proof?.schema_version==="api-1" && proof.caliber.scope==="华东" && proof.sources[0].revision===asset.active.revision &&
    proof.sources[0].connection_id===target && data.rows.length===2 && data.rows[0].net_amount==="100.10" &&
    data.rows[1].net_amount==="0.00" && data.rows.every(r=>Object.keys(r).sort().join()==="day,net_amount"),"wrong-business-answer");
  report.answer={rowCount:data.rows.length,approvedScopeAndFields:true,knownAnswer:true,schemaVersion:proof.schema_version,
    sourceRevision:proof.sources[0].revision,oneSession:report.mcp.filter(m=>m.method==="initialize").length===1};
  flush();
  const copyPath="/admin/roles/"+copyId;
  await step("10-copy",async()=>{
    await page.goto(base+role+"?mode=copy&tab=overview",{waitUntil:"domcontentloaded"});
    const note=page.getByText(/复制不包含 API 数据源授权/);
    await visible(note);
    await nameInput.fill(copyId);
    await note.scrollIntoViewIfNeeded();
  },true);
  function noApi(body,dryRun){
    check(body.dryRun===dryRun && body.newRoleId===copyId && !Object.hasOwn(body.role.allow,"api_sources") &&
      body.role.allow.tools?.includes("wiki_search"),"copy-rights");
  }
  await step("11-copy-preview",async()=>{
    const {body}=await invoke(copyApi,()=>button("保存权限配置",page).click());
    noApi(body,true);
    await visible(reviewConfirm);
    check(!(await review.innerText()).includes(tool),"copied-in-preview");
  });
  await step("12-copy-committed",async()=>{
    const {result,body}=await invoke(copyApi,()=>reviewConfirm.click());
    noApi(body,false);
    report.receipts.push({stage,status:result.status,ack:result.runtimeAck,operationFingerprint:fingerprint(result.operationId)});
    await page.waitForURL(u=>u.pathname===copyPath);
    await page.waitForFunction(value=>document.getElementById("role-id-input")?.value===value,copyId);
    await nameInput.scrollIntoViewIfNeeded();
  });
  await step("13-copy-reload",async()=>{
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(value=>document.getElementById("role-id-input")?.value===value,copyId);
    await nameInput.scrollIntoViewIfNeeded();
    check(!(await page.locator("body").textContent()).includes("已配置的 API 数据源授权"),"copied-in-overview");
  },true);
  const copy=await replay("/api"+copyPath);
  const original=await replay(roleApi);
  check(copy.id===copyId && !copy.role.allow.api_sources?.length && copy.usageCount===0 &&
    copy.role.allow.tools?.includes("wiki_search") && original.role.allow.api_sources?.length===1,"copy-readback");
  report.copy={previewApiGrants:0,writeApiGrants:0,readApiGrants:0,unbound:true,originalGrants:1,retainedNonApiTool:true};
  const after=await counts();
  report.totals={trial:after.trial-before.trial,business:after.business-before.business,writes:after.writes-before.writes};
  check(report.totals.business===1 && !report.totals.writes,"unexpected-upstream");
  check(!report.faults.length,"page-error");
  report.status="PASS";
} catch(error) {
  report.status="FAIL";
  report.failure={stage,reason:error.safeCode??error.name,line:String(error.stack).match(/sc13\.mjs:(\d+):/)?.[1]};
  console.log(report.failure);
  process.exitCode=1;
} finally {
  report.completed=now();flush();
  await browser.close();
  console.log(report.status,dir);
}
