/*
 * REQ-0207 E7 · C5 · visibly focused Chrome, only the dedicated lucy0207gov fixture.
 * From the UI tree run node inbox/api-source-browser-c5-e7/e7.mjs <original-owner-file>.
 * At PREVIEW_WAIT enter PAUSED after the admin confirms the sender is stopped.
 * At RELOAD_WAIT enter RESUMED after admin confirms the sender is active again.
 * A second run with --reopen checks an existing pending asset without a new publish.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
const {chromium}=createRequire(path.resolve("webui/package.json"))("@playwright/test");
const base="http://127.0.0.1:55237", root="/api/admin/api-sources";
const target="load_2", source="daily_net", display=target+"."+source;
const owner=JSON.parse(readFileSync(process.argv[2],"utf8"));
const reopen=process.argv.includes("--reopen");
const input=createInterface({input:process.stdin,output:process.stdout});
const now=()=>new Date().toISOString(), clock=()=>performance.now();
const elapsed=start=>Math.round(clock()-start);
const fingerprint=s=>createHash("sha256").update(s).digest("hex").slice(0,16);
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),now().replace(/[:.]/g,"-"));
mkdirSync(dir,{recursive:true,mode:0o700});
const report={candidate:"4ae1484091553691f1517444022fc68aa295809b",project:"lucy0207gov",base,reopen,started:now(),status:"NOT RUN",
  chrome:null,steps:[],api:[],replay:[],events:[],faults:[],receipts:[]};
const flush=()=>writeFileSync(path.join(dir,"timings.json"),JSON.stringify(report,null,2)+"\n",{mode:0o600});
function check(ok,code){if(!ok)throw Object.assign(new Error(code),{safeCode:code});}
let stage="launch",assetId,previewId,operationId,initialVersion,initialCommit;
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
    mask:[page.getByText(owner.adminId,{exact:true}),drawer.locator("code")],maskColor:"#dbe4ef"});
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
async function gate(name,signal){
  stage=name;
  report.events.push({name,time:now()});flush();
  const result=await input.question(name+"\n");
  check(result.trim()===signal,"gate-canceled");
  report.events.push({name:signal,time:now()});
}
async function invoke(endpoint,action,method="POST"){
  const [r]=await Promise.all([page.waitForResponse(response=>new URL(response.url()).pathname===endpoint&&response.request().method()===method),action()]);
  const json=await r.json();
  check(r.status()===200&&json.ok,"http-"+r.status());
  const body=method==="POST"?r.request().postDataJSON():null;
  return {result:json.data,body};
}
function receipt(result,phase){
  check(result.operation_id && result.asset_id===assetId && (!operationId || result.operation_id===operationId),"wrong-operation");
  operationId=result.operation_id;
  report.receipts.push({phase,status:result.status,operationFingerprint:fingerprint(operationId),
    ...(result.revision?{revision:result.revision}:{}),...(result.action?{action:result.action}:{}),hasPreview:Boolean(result.preview_id)});
}
async function verifyReceipt(){
  await visible(roleCode);
  check(await roleCode.innerText()===operationId,"displayed-operation-id");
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
  const current=(await replay(root)).assets.filter(x=>x.draft.connection_id===target&&x.draft.source===source);
  check(current.length===1 && !current[0].active && Boolean(current[0].pending_operation_id)===reopen,"expected-exclusive-draft");
  const asset=current[0];
  initialVersion=asset.version;assetId=asset.asset_id;
  const url=root+"/"+assetId;
  await step("01-connection",async()=>{
    await page.goto(base+"/connections",{waitUntil:"domcontentloaded"});
    await visible(button(reopen?"查看进度":"查看操作",row));
    await row.scrollIntoViewIfNeeded();
  },true);
  if(!reopen){
    await step("02-open",async()=>{
      await button("查看操作",row).click();
      await visible(button("隔离试查"));
      check((await drawer.innerText()).includes(display),"wrong-target");
    });
    await step("03-trial",async()=>{
      const {result,body}=await invoke(url+"/validate",()=>button("隔离试查").click());
      check(body.mode==="trial"&&body.action==="publish"&&body.version===initialVersion&&result.expires_at>Date.now(),"trial-proof");
      await visible(button("预览发布影响"));
    });
    await step("04-preview",async()=>{
      const {result,body}=await invoke(url+"/preview",()=>button("预览发布影响").click());
      check(body.action==="publish"&&result.preview_id&&result.affected_roles.length===0&&result.affected_subjects.length===0,"unsafe-impact");
      previewId=result.preview_id;
      await visible(button("确认发布"));
    });
    await gate("PREVIEW_WAIT","PAUSED");
    await step("05-pending",async()=>{
      const {result,body}=await invoke(url+"/commit",()=>button("确认发布").click());
      check(body.preview_id===previewId && body.idempotency_key==="api-source-"+previewId,"wrong-initial-key");
      initialCommit=body;
      receipt(result,"initial-commit");
      check(result.status==="pending"&&!result.revision,"not-protect-pending");
      await visible(drawer.getByText(/运行待确认/));await verifyReceipt();
      check(!await drawer.getByText("前往授权角色",{exact:true}).count(),"early-success");
    });
  } else operationId=asset.pending_operation_id;
  await step("06-reload",async()=>{
    await page.reload({waitUntil:"domcontentloaded"});
    await visible(button("查看进度",row));
    await row.scrollIntoViewIfNeeded();
    check(!await drawer.count(),"not-reloaded");
  },true);
  await step("07-reopen",async()=>{
    await button("查看进度",row).click();
    await visible(button("查询进度"));await verifyReceipt();
    check(!await button("继续原提交").count(),"unexpected-auto-replay");
  });
  const statusUrl=root+"/operations/"+operationId;
  await step("08-read-status",async()=>{
    const {result}=await invoke(statusUrl,()=>button("查询进度").click(),"GET");
    receipt(result,"read-after-refresh");
    check(result.status==="pending" && !result.revision && result.action==="publish"&&result.preview_id&&(!previewId || result.preview_id===previewId),"not-resumable");
    previewId=result.preview_id;
    await visible(button("继续原提交"));await verifyReceipt();
    check((await drawer.innerText()).includes("原变更 · 发布 "+display),"wrong-action-label");
    check(report.api.filter(r=>r.path.endsWith("/commit")).length===(reopen?0:1),"automatic-write");
  });
  await gate("RELOAD_WAIT","RESUMED");
  const uncommitted=await replay(statusUrl);
  receipt(uncommitted,"sender-restored");
  check(uncommitted.status==="pending" && uncommitted.preview_id===previewId && !uncommitted.revision,"auto-promoted");
  await step("09-resume",async()=>{
    const {result,body}=await invoke(url+"/commit",()=>button("继续原提交").click());
    receipt(result,"resume-same-operation");
    check(body.preview_id===previewId && body.idempotency_key==="api-source-"+previewId &&
      (reopen || (body.idempotency_key===initialCommit.idempotency_key && body.preview_id===initialCommit.preview_id)),"lost-key");
    report.sameOriginalPair=!reopen;
    check(result.status==="active" || (result.status==="pending"&&result.revision),"unexpected-resume-state");
    await visible(drawer.getByText(result.status==="active"?/运行已生效，待授权/:/运行待确认/));
    await verifyReceipt();
    report.awaitingActivation=result.status==="pending";
  });
  if(report.awaitingActivation){
    await step("10-activation",async()=>{
      for(let i=0;i<15 && await button("查询进度").isVisible();i++){
        await button("查询进度").click();
        await page.waitForTimeout(300);
      }
      await visible(drawer.getByText(/运行已生效，待授权/));await verifyReceipt();
    });
  }
  check(await drawer.getByText("前往授权角色",{exact:true}).isVisible(),"missing-next-action");
  const final=await replay(statusUrl),live=await replay(url);
  receipt(final,"final-read");
  check(final.status==="active" && final.revision===live.active?.revision && live.version===initialVersion+1 &&
    !live.pending_operation_id && !final.preview_id && live.active.asset_id===assetId,"bad-final-state");
  report.singleRevisionIncrement=true;
  report.commitCount=report.api.filter(r=>r.path.endsWith("/commit")).length;
  check(report.commitCount===(reopen?1:2)&&!report.faults.length,"unexpected-calls");
  report.status="PASS";
} catch(error) {
  report.status="FAIL";
  report.failure={stage,reason:error.safeCode??error.name,line:String(error.stack).match(/e7\.mjs:(\d+):/)?.[1]};
  console.log(report.failure);
  process.exitCode=1;
} finally {
  report.completed=now();flush();
  await browser.close();input.close();
  console.log(report.status,dir);
}
