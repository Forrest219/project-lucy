import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export async function publish({run,open,api,observed,createAgent,mcp,ask,truth,report,step,get}) {
  const role = "publish_" + run, writer = "publisher_" + run, conn = "sqlite-demo";
  const full = await mcp("full_du"), east = await mcp("east_du");
  await ask(full,truth[0],"before");
  await ask(east,truth[1],"east before");
  step("publication role");
  const editor = await open("/admin/roles/new","授权角色标识");
  await editor.locator("#role-id-input").fill(role);
  await editor.locator("summary").filter({hasText:"配置助手任务"}).click();
  await editor.getByLabel(/发布语义批次.*sqlite-demo/).check();
  await editor.getByRole("button",{name:"清空业务工具"}).click();
  const start = performance.now();
  await editor.getByRole("button",{name:"保存权限配置"}).click();
  const confirm = editor.getByTestId("role-review-confirm");
  await confirm.waitFor();
  await editor.getByText("新增语义发布 · sqlite-demo",{exact:true}).waitFor();
  await observed(editor,"review scope",start);
  const saving = performance.now();
  const [saved] = await Promise.all([editor.waitForResponse(r => r.url().endsWith("/api/admin/roles") &&
    r.request().method()==="POST" && r.request().postDataJSON().dryRun===false),confirm.click()]);
  assert.equal(saved.status(),200,(await saved.json()).error?.code);
  await confirm.waitFor({state:"hidden"});
  await observed(editor,"save publication role",saving);
  report.fixtures.roles.push(role);
  await editor.close();
  step("publisher grant");
  await createAgent(writer,[role]);
  const publisher = await mcp(writer);
  const tool = "gov_semantic_publish", legacy = "lucy_ops_semantic_publish";
  const send = async (name,args) => {
    const result = await publisher.call(name,args);
    assert(!result.isError,result.data?.code ?? result.data?.reason ?? "tool failure");
    return result.data;
  };
  step("stage batch");
  const base = "semantic-assets/", tables = ["orders","people"];
  const {scopeId} = await api(base+"scopes",{refs:tables.map(table=>({connectionId:conn,schema:"main",table}))});
  const {exportId} = await api(base+"export",{scopeId,packageKind:"semantic-maintenance-package/v1"});
  const data = await get("/api/"+base+"exports/"+encodeURIComponent(exportId)+"/download");
  const edited = execFileSync("python3",["-c",`
import zipfile,io,sys
src=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
dst=io.BytesIO()
changed=0
with zipfile.ZipFile(dst,"w",compression=zipfile.ZIP_STORED) as z:
 for entry in src.namelist():
  b=src.read(entry)
  if entry=="overlays/sqlite-demo/orders.yaml":
   assert b"sum(amount)" in b
   b=b.replace(b"sum(amount)",b"sum(amount * 2)")
   changed+=1
  if entry=="overlays/sqlite-demo/people.yaml":
   assert b"count(distinct region)" in b
   b=b.replace(b"count(distinct region)",b"count(distinct region) + 0")
   changed+=1
  z.writestr(entry,b)
assert changed==2
sys.stdout.buffer.write(dst.getvalue())`],{input:data});
  const staged = await api(base+"validate",{packages:[{filename:"maintenance.zip",contentBase64:edited.toString("base64")}]});
  assert.equal(staged.status,"staged");
  const {validationId,planDigest} = staged;
  step("builder handoff");
  const work = await open("/publish/workbench?validationId="+encodeURIComponent(validationId),"交给已授权的助手发布");
  const began = performance.now();
  await work.getByText("交给已授权的助手发布").click();
  const key = await work.getByLabel("批次交接标识").inputValue();
  assert.equal(key,validationId+":"+planDigest);
  assert.equal(await work.getByLabel("完整影响连接").inputValue(),conn);
  await observed(work,"review handoff",began);
  await work.close();
  step("delegate publication");
  const page = await open("/admin/accounts","当前版本");
  const panel = page.getByRole("region",{name:"职责与委托"});
  await panel.getByText("委托助手 · 按任务和范围授权",{exact:true}).click();
  await panel.getByLabel("工作任务").selectOption({label:"受托变更 · 发布语义批次"});
  await panel.getByLabel("批次交接标识").fill(validationId);
  await panel.getByText("请核对批次交接标识和完整连接清单。").waitFor();
  assert(await panel.getByRole("button",{name:"预演委托"}).isDisabled());
  await panel.getByLabel("批次交接标识").fill(key);
  await panel.getByLabel("完整影响连接").fill(conn);
  await panel.getByLabel("受托助手标识").fill(writer);
  await panel.getByLabel("核验受托关系").selectOption("unbound");
  const date = new Date(Date.now()+1800000);
  await panel.getByLabel("有效期至").fill(new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16));
  const decision = page.getByRole("button",{name:"确认提交",exact:true});
  const review = performance.now();
  await panel.getByRole("button",{name:"预演委托"}).click();
  await decision.waitFor();
  assert((await page.getByRole("dialog").innerText()).includes(key));
  await observed(page,"review delegation",review);
  const t = performance.now();
  await decision.click();
  await panel.getByRole("button",{name:"撤销委托"}).waitFor();
  await observed(page,"activate delegation",t);
  await page.close();
  step("MCP preview");
  const request = {validation_id:validationId,targets:tables.map(table=>({connection_id:conn,schema:"main",table}))};
  const preview = await send(tool,{...request,dry_run:true});
  assert.equal(preview.confirm_digest,planDigest);
  assert.equal(preview.plan_id,validationId);
  const commit = {...request,dry_run:false,plan_id:preview.plan_id,confirm_digest:preview.confirm_digest,
    authorization_digest:preview.authorization_digest,idempotency_key:randomUUID()};
  step("MCP commit");
  const accepted = await send(legacy,commit);
  assert.equal(accepted.kind,"pending_activation");
  assert.equal(accepted.ok,null);
  report.checks.push({label:"accepted",release:accepted.release.id,kind:accepted.kind});
  step("same key during activation");
  let replay;
  for(let i=0;i<60;i++) {
    await delay(500);
    const response = await publisher.call(tool,commit);
    const code = response.data?.code ?? response.data?.reason;
    if(response.isError && code === "EXECUTION_RUNTIME_RELOADING") {
      report.checks.push({label:"same-key retry",code});
      continue;
    }
    assert(!response.isError,code);
    replay = response.data;
    assert.equal(replay.release.id,accepted.release.id);
    if(replay.kind !== "pending_activation" && replay.query_ready) break;
  }
  report.checks.push({label:"publication",release:accepted.release.id,accepted:accepted.kind,outcome:replay.kind,
    replayed:replay.replayed,ready:replay.query_ready});
  assert.equal(replay.kind,"succeeded");
  assert(replay.replayed && replay.query_ready);
  step("actual query");
  await ask(full,[6,1200],"after");
  await ask(east,[3,600],"east after");
  step("history");
  const history = await open("/publish/history","发布记录");
  const startFilter = performance.now();
  const filtered=history.waitForResponse(r=>r.url().includes("/semantic-assets/releases?") && r.url().includes("trigger=mcp_publish"));
  await history.getByLabel("触发方式").selectOption("mcp_publish");
  assert.equal((await filtered).status(),200);
  await history.locator("tbody").getByText("助手发布",{exact:true}).first().waitFor();
  await observed(history,"assistant history",startFilter);
  assert((await get("/api/semantic-assets/releases/export.csv?trigger=mcp_publish")).toString().includes("助手发布"));
  await history.close();
  step("owner withdraws publication");
  const back = await open("/admin/accounts","当前版本");
  await back.getByText("委托助手 · 按任务和范围授权",{exact:true}).click();
  const revoke=back.getByRole("button",{name:"撤销委托"});
  const started=performance.now();
  await revoke.click();
  await back.getByRole("button",{name:"确认提交",exact:true}).click();
  await revoke.waitFor({state:"detached"});
  await observed(back,"withdraw",started);
  const refused=await publisher.call(tool,commit);
  assert(refused.isError && !refused.transportError && !refused.data?.release);
  report.checks.push({label:"withdrawn replay",code:refused.data?.code ?? refused.data?.reason});
  await ask(full,[6,1200],"after withdrawal");
}
