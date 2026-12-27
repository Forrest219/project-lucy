/**
 * Run from wt-0207-ui on an isolated C5 stack with local fixtures.
 * node inbox/api-source-browser-c5/overview.mjs ../wt-0207-dev/inbox/uat-api-source-mcp
 * Never writes grants or tests upstream connections. Only a missing test operator
 * may be created. Credentials are read from the original private directory.
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(path.resolve("webui/package.json"))("@playwright/test");
const base = "http://127.0.0.1:55207";
const role = "/admin/roles/apieast";
const endpoint = "/api" + role;
const fixture = name => JSON.parse(readFileSync(path.join(process.argv[2], name + ".json"), "utf8"));
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(dir, {recursive:true, mode:0o700});
const report = {candidate:"4ae1484091553691f1517444022fc68aa295809b",base,started:new Date().toISOString(),result:"NOT RUN",
  provisionedOperator:false, role:"apieast",checks:[],requests:[],faults:[],blocked:[]};
const flush = () => writeFileSync(path.join(dir,"timings.json"), JSON.stringify(report,null,2)+"\n",{mode:0o600});
function check(condition, code) {if(!condition) throw Object.assign(new Error(code),{safeCode:code});}
const clock=()=>performance.now();
const duration=since=>Math.round(clock()-since);
const forbiddenKeys=/api_sources|apiSources|apiBranches|contract_digest|grant_epoch|parameter_domains|asset_id|daily_net|order_state|sales_live|data_api_run|华东/;
const forbiddenDom=/API 数据源授权|只读操作授权|data_api_run|daily_net|order_state|sales_live|华东|合同摘要|授权代次/;
let ownerFields = [];
let stage="start";
const browser = await chromium.launch({headless:false,channel:"chrome",args:["--window-size=1920,1150"]});
report.chrome = browser.version();
try {
for (const identity of ["owner","operator"]) {
  const owner=identity==="owner";
  const credentials=fixture(identity);
  stage=identity+"-login";
  const context=await browser.newContext({viewport:{width:1920,height:1080},locale:"zh-CN"});
  const page=await context.newPage();
  page.setDefaultTimeout(20000);
  const cdp=await context.newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled",{enabled:false});
  await page.addInitScript(()=>{window.__focusLost=0;window.addEventListener("blur",()=>{window.__focusLost+=1;});});
  const focused=async()=>page.waitForFunction(()=>document.visibilityState==="visible" && document.hasFocus());
  const focus=()=>page.evaluate(()=>({focused:document.hasFocus(),visibility:document.visibilityState,loss:window.__focusLost,
    width:innerWidth,height:innerHeight}));
  const rows=new WeakMap();
  page.on("pageerror",()=>report.faults.push(stage));
  page.on("request",request=>{
    const u=new URL(request.url());
    if(u.origin!==base||!u.pathname.startsWith("/api/")||u.pathname.startsWith("/api/auth/"))return;
    const row={stage,path:u.pathname,method:request.method(),status:null,ms:null};
    report.requests.push(row);
    rows.set(request,row);
  });
  page.on("response",r=>{const row=rows.get(r.request());if(row)row.status=r.status();});
  page.on("requestfinished",request=>{
    const row=rows.get(request);if(!row)return;
    const t=request.timing();
    if (t.responseEnd>=0 && t.requestStart>=0) row.ms=Math.round(t.responseEnd-t.requestStart);
  });
  await page.route("**/*",async route=>{
    const req=route.request();
    const u=new URL(req.url());
    if (u.origin!==base || u.pathname.startsWith("/mcp")
      || (req.method()!=="GET" && req.method()!=="HEAD" && !["/api/auth/login","/api/telemetry/page-view","/api/metrics/page-view","/api/admin/ui-usage/page-view"].includes(u.pathname))) {
      report.blocked.push({stage,local:u.origin===base,path:u.origin===base?u.pathname:null,method:req.method()});
      return route.abort();
    }
    await route.continue();
  });
  await page.goto(base+"/login",{waitUntil:"domcontentloaded"});
  await page.bringToFront();
  await focused();
  await page.locator('input[autocomplete="username"]').fill(credentials.adminId);
  await page.locator("#login-password").fill(credentials.password);
  await page.getByRole("button",{name:"登录",exact:true}).click();
  await page.waitForURL(u=>!u.pathname.startsWith("/login"));
  await page.waitForLoadState("networkidle");
  const who=await (await context.request.get(base+"/api/auth/status")).json();
  check(who.data?.me?.role===identity && who.data.me.id===credentials.adminId,"wrong-identity");
  if(owner){
    const operator=fixture("operator");
    const list=await (await context.request.get(base+"/api/admin/admins")).json();
    check(list.ok && Array.isArray(list.data?.admins),"no-account-list");
    const existing=list.data.admins.find(a=>a.id===operator.adminId);
    if(!existing) {
      const created=await context.request.post(base+"/api/admin/admins",{headers:{Origin:base},data:{
        adminId:operator.adminId, password:operator.password,displayName:"UAT Operator",role:"operator"}});
      check(created.ok() && (await created.json()).ok,"operator-provision-failed");
      report.provisionedOperator=true;
    } else check(existing.role==="operator" && existing.enabled,"wrong-operator");
  }
  function roleCheck(payload) {
    check(payload?.ok===true && payload.data?.id==="apieast" && payload.data?.role?.allow,"wrong-role-read");
    const data=payload.data;
    const allow=data.role.allow;
    const present=Object.hasOwn(allow,"api_sources");
    const grants=allow.api_sources??[];
    check(present===owner,"api-grant-visibility");
    if(owner) {
      check(grants.length>=3 && grants.some(g=>g.mode==="A") && grants.some(g=>g.mode==="B") && grants.every(g=>g.scopes.includes("华东")),"owner-positive");
      ownerFields=[...new Set(grants.flatMap(g=>[g.asset_id,g.contract_digest]))];
    } else {
      const raw=JSON.stringify(payload);
      check(!forbiddenKeys.test(raw) && !ownerFields.some(s=>raw.includes(s)),"role-response-leak");
    }
    check(Array.isArray(allow.tableSelectors)&&allow.tableSelectors.length>0,"missing-database-controls");
    return {status:200,grantKey:present,count:grants.length,dbSelectors:allow.tableSelectors.length};
  }
  for(const tab of ["overview","tools"]){
    stage=identity+"-"+tab;
    await page.bringToFront();
    await focused();
    const before=await focus();
    const roleRead=page.waitForResponse(r=>r.request().method()==="GET" && new URL(r.url()).pathname===endpoint).catch(()=>null);
    const start=clock();
    await page.goto(base+role+"?tab="+tab,{waitUntil:"domcontentloaded"});
    const visible=page.getByTestId("role-tools-field");
    if(tab==="overview") {
      await page.waitForFunction(()=>document.getElementById("role-description-input")?.value==="UAT apieast");
      if(owner)await page.getByText("已配置的 API 数据源授权",{exact:true}).waitFor();
    } else {
      await visible.waitFor();
      await page.waitForFunction(()=>document.body.innerText.includes("允许的 MCP 工具"));
    }
    if(owner) {
      await page.getByText(/sales_live\.daily_net/).first().waitFor();
      await page.getByText(/sales_live\.daily_net/).first().scrollIntoViewIfNeeded();
    }
    const ui_ms=duration(start);
    const r=await roleRead;
    check(r?.status()===200,"detail-read-status");
    const screenRead=roleCheck(await r.json());
    const t=r.request().timing();
    const api_ms=Math.round(t.responseEnd-t.requestStart);
    const after=await focus();
    check(before.focused && after.focused && !after.loss && after.visibility==="visible","foreground-lost");
    const direct=clock();
    const get=await context.request.get(base+endpoint,{headers:{Origin:base}});
    const payload=await get.json();
    const replay_ms=duration(direct);
    check(get.status()===200,"direct-status");
    const directRead=roleCheck(payload);
    check(JSON.stringify(directRead)===JSON.stringify(screenRead),"readback-mismatch");
    await page.waitForLoadState("networkidle",{timeout:15000});
    const body=await page.locator("body").textContent();
    const panel=await page.getByRole("region",{name:"API 数据源授权"}).count();
    check(!body.includes(credentials.password)&& !await page.locator('input[type="password"]').count(),"credential-risk");
    if(owner) check(body.includes("华东") && body.includes("data_api_run") &&
      (tab==="tools" ? panel===1 : body.includes("管理只读操作授权")),"owner-controls");
    else {
      check(!forbiddenDom.test(body) && !panel && !ownerFields.some(s=>body.includes(s)),"grant-ui-leak");
      check(!report.requests.some(x=>x.stage.startsWith("operator") && x.path.includes("api-sources")),"operator-loaded-catalog");
    }
    // Lazy authorization summaries can move the grant cards after first paint.
    // Scroll only after network idle, outside the measured navigation window.
    const anchor=owner?page.getByText(/sales_live\.daily_net/).first()
      :tab==="overview"?page.locator("#role-description-input"):page.getByTestId("role-tools-field");
    await anchor.evaluate((node,owner)=>node.scrollIntoView({block:owner?"start":"end",behavior:"instant"}),owner);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const inViewport=await anchor.evaluate(node=>{
      const box=node.getBoundingClientRect();return box.bottom>0 && box.top<innerHeight;
    });
    check(inViewport,"screenshot-anchor-hidden");
    const final=await focus();
    check(final.focused && !final.loss,"snapshot-focus-lost");
    const screenshot=stage+".png";
    await page.screenshot({path:path.join(dir,screenshot),animations:"disabled",mask:[page.getByText(credentials.adminId,{exact:true})],maskColor:"#e2e8f0"});
    report.checks.push({stage,identity,tab,before,after,final,ui_ms,api_ms,replay_ms,screenRead,directRead,domVisible:owner,
      screenshotAnchorVisible:inViewport,domCheckedAfterNetworkIdle:true,policyWrites:0,screenshot});
    flush();
    console.log(stage,{ui_ms,api_ms,replay_ms,grants:directRead.count});
  }
  await context.close();
}
check(!report.faults.length,"browser-error");
check(!report.blocked.length,"blocked-traffic");
check(!report.requests.some(r=>r.path.startsWith("/api/admin/") && r.path!=="/api/admin/ui-usage/page-view" && r.method!=="GET"),"unexpected-write");
report.result="PASS";
} catch(e) {
  report.result="FAIL";
  report.failure={stage,code:e.safeCode??e.name,line:String(e.stack).match(/overview\.mjs:(\d+):/)?.[1]};
  process.exitCode=1;
  console.log(report.failure);
} finally {
  report.completed=new Date().toISOString();
  await browser.close();
  flush();
  console.log(report.result,dir);
}
