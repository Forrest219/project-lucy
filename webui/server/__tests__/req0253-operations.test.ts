import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { writeFile, readFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { stringify } from "yaml";
import { metricActionNames, metricActionTuple } from "../../shared/metric-actions.js";
import { registerDutyHooks } from "../auth/duty-endpoints.js";
import { sealPolicy } from "../auth/duty-policy.js";
import { registerMetricRoutes } from "../metrics.js";
import { metricOperation } from "../metric-operations.js";
import { lifecycle } from "../metric-candidate.js";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { createAuthFixture, type AuthFixture } from "./webui-auth-fixture.js";
import { loadAdminsConfig } from "../auth/admins-store.js";
import { invalidateContentPathsCache } from "../paths.js";
import { loadMetricCatalog, validateMetricInput, getMetricById, resolveMetricsDir } from "../metric-store.js";
import type { SessionClaims } from "../auth/session.js";
import { legacyMetricCsvRows } from "../metric-import-request.js";
import type { FailurePoint } from "../metric-intents.js";

let fixture:AuthFixture;
let app:FastifyInstance;
const uid = "writer-uid";
const draft = { name:"gmv",domain:"sales",display_name:"GMV",description:"订单总金额",
  governance:{owner:"张敏",status:"draft" as const},binding:{status:"unbound" as const} };
const base = "/api/metrics";
let failure:FailurePoint | undefined;
async function authorize(actions = metricActionNames, generation = 1) {
  const duty_grants = [{grant_id:"g1",revision:1,subject_account_uid:uid,scope:{object_keys:["sales/","finance/","support/"]},
    capabilities:[...actions.map(metricActionTuple), {capability_id:"metric.read",action:"list",view:"dictionary"}]}];
  const { duty_grants: grants, ...duty_policy } = sealPolicy({schema_version:1,mode:"enforced",generation,duty_grants,mcp_delegations:[]});
  await writeFile(fixture.adminsPath,stringify({version:"1",duty_policy,admins:[
    { id:"writer",account_uid:uid,role:"operator",enabled:true,password_hash:"unused",duty_grants:grants }]}));
}
beforeEach(async () => {
  fixture = await createAuthFixture({secret:"env"});
  failure = undefined;
  vi.stubEnv("LUCY_AUDIT_DB",path.join(fixture.root,".ktx-ui/audit.sqlite"));
  vi.stubEnv("LUCY_CONTENT_ROOT",".");
  invalidateContentPathsCache();
  await authorize();
  app = Fastify();
  app.addHook("onRequest",async req => {
    req.lucyAdmin={admin:(await loadAdminsConfig({fresh:true})).admins[0],authMode:"required",stateUnavailable:false,
      session:{uid,jti:"test"} as SessionClaims};
  });
  registerDutyHooks(app);
  app.addHook("preHandler",async (req,reply) => {
    if (failure && req.url === "/api/metrics/import-csv") {
      const body = req.body as {csv:string};
      return metricOperation(req,reply,undefined,{
        rows: legacyMetricCsvRows(body.csv),allowPartial:true,conflictPolicy:"skip",requirePreviewToken:false
      },(point,domain) => {
        if (point === failure && domain === "sales") throw Object.assign(new Error("injected disk failure"),{code:"EIO"});
      });
    }
    if (failure && req.method === "PUT") return metricOperation(req,reply,"sales.gmv",undefined,point=>{
      if (point === failure) throw new Error("injected interrupt");
    });
  });
  registerMetricRoutes(app);
});
afterEach(async () => {
  await app.close();
  resetAuditDbForTests();
  invalidateContentPathsCache();
  vi.unstubAllEnvs();
  await fixture.restore();
});
const request = (method:"GET"|"POST"|"PUT"|"DELETE",suffix:string,payload?:object,headers?:Record<string,string>) =>
  app.inject({method,url:base+suffix,payload,headers});
async function create() {
  const response = await request("POST","",draft,{"idempotency-key":"first"});
  expect(response.statusCode,response.body).toBe(200);
  expect(response.json().data.receipt.status).toBe("completed");
}
async function preview(method:"PUT"|"DELETE",body?:object) {
  const res = await request(method,"/sales.gmv?dryRun=true",body);
  expect(res.statusCode,res.body).toBe(200);
  const p = res.json().data.preview;
  return { "idempotency-key":"change-"+p.operation_id,"if-match":p.base_revision,
    "x-gateway-operation-id":p.operation_id,"x-gateway-confirm-digest":p.confirm_digest };
}
it("binds UID, old and new domains, strong revision and replay before post-delete lookup", async () => {
  expect((await request("POST","",draft)).statusCode).toBe(428);
  await create();
  expect((await request("POST","",draft,{"idempotency-key":"first"})).json().data.replayed).toBe(true);
  expect((await request("POST","",{...draft,name:"different"},{"idempotency-key":"first"})).statusCode).toBe(409);
  expect((await request("PUT","/sales.gmv?dryRun=true",{...draft,domain:"other"})).statusCode).toBe(403);
  expect((await request("DELETE","/sales.gmv",undefined,{"idempotency-key":"delete"})).statusCode).toBe(428);
  const headers = await preview("DELETE");
  const ambiguous = await request("DELETE","/sales.gmv",undefined,{...headers,"x-lucy-operation-id":"conflict"});
  expect(ambiguous.statusCode).toBe(400);
  const committed = await request("DELETE","/sales.gmv",undefined,headers);
  expect(committed.json().data.receipt.status).toBe("completed");
  expect((await request("DELETE","/sales.gmv",undefined,headers)).json().data.replayed).toBe(true);
  const query = "?operation_id="+headers["x-gateway-operation-id"];
  expect((await request("GET","/sales.gmv"+query)).statusCode).toBe(200);
  await authorize(["draft.create"],2);
  expect((await request("GET",query)).statusCode).toBe(404);
  await authorize(["receipt.read"],3);
  expect((await request("GET",query)).json().data.receipt.status).toBe("completed");
  expect((await request("DELETE","/sales.gmv",undefined,headers)).statusCode).toBe(403);
  const db = await getAuditDb();
  expect(db.prepare("SELECT COUNT(*) AS n FROM config_change_log WHERE write_status='committed'").get()).toEqual({n:2});
});
it("blocks stale previews and changed duties without affecting the original draft", async () => {
  await create();
  const body = { ...draft, domain:"finance" };
  const headers = await preview("PUT",body);
  await authorize(["draft.update"],2);
  expect((await request("PUT","/sales.gmv",body,headers)).statusCode).toBe(403);
  await authorize(metricActionNames,3);
  expect((await request("PUT","/sales.gmv",body,headers)).statusCode).toBe(412);
  expect((await loadMetricCatalog(fixture.root)).metrics[0].id).toBe("sales.gmv");
});
it.each(["after_claim","after_first_write","after_generation","after_persisted"] as const)(
  "reconciles interrupted effects at %s without replaying a confirmed group",async point=>{
    await create();
    const body = { ...draft, domain:"finance" };
    const headers = await preview("PUT",body);
    failure = point;
    const result = await request("PUT","/sales.gmv",body,headers);
    expect(result.statusCode,result.body).toBe(202);
    const query = "?operation_id="+headers["x-gateway-operation-id"];
    resetAuditDbForTests();
    if (point === "after_first_write") {
      // A half-moved metric is never visible at the destination before catalog publication.
      expect((await loadMetricCatalog(fixture.root)).metrics.map(m=>m.id)).toEqual(["sales.gmv"]);
      expect(await getMetricById(fixture.root,"finance.gmv")).toBe(null);
      expect((await getMetricById(fixture.root,"sales.gmv"))?.id).toBe("sales.gmv");
      expect((await request("GET",query)).json().data.receipt.status).toBe("recovery_required");
      const resolved = await request("POST",query+"&recovery=complete",{});
      expect(resolved.json().data.receipt.status).toBe("completed");
    }
    const status = (await request("GET",query)).json().data.receipt.status;
    expect(status).toBe(point === "after_claim" ? "not_applied" : "completed");
    const catalog = await loadMetricCatalog(fixture.root);
    expect(catalog.metrics.map(m=>m.id)).toEqual([point === "after_claim" ? "sales.gmv" : "finance.gmv"]);
    expect((await request("PUT","/sales.gmv",body,headers)).json().data.replayed).toBe(true);
  });
it("blocks unauthorized import rows as a batch even when partial import is requested",async () => {
  const csv = "指标名称,英文标识,业务域,口径说明,负责人\nA,gmv,sales,sales amount,Lin\nB,sales,other,other amount,Lin";
  const res = await request("POST","/import-csv",{csv,dryRun:false,allowPartial:true},{"idempotency-key":"import"});
  expect(res.json().error.code).toBe("METRIC_IMPORT_SCOPE_DENIED");
  expect(res.json().error.detail.written).toBe(0);
  const db = await getAuditDb();
  expect(db.prepare("SELECT COUNT(*) AS n FROM shared_operations").get()).toEqual({n:0});
  expect((await loadMetricCatalog(fixture.root)).metrics).toHaveLength(0);
  const body = {csv:csv.split("\n").slice(0,2).join("\n"),dryRun:true};
  const report = await request("POST","/import-csv",body);
  expect(report.statusCode,report.body).toBe(200);
  const saved = await request("POST","/import-csv",{...body,dryRun:false,previewToken:report.json().data.previewToken},{"idempotency-key":"import"});
  expect(saved.statusCode,saved.body).toBe(200);
  expect(saved.json().data.summary.created).toBe(1);
});
it("keeps status changes independent of definition and movement",()=>{
  const d = validateMetricInput(draft);
  const dep = {...d,governance:{ ...d.governance,status:"deprecated" as const }};
  const cert = {...d,governance:{...d.governance,status:"certified" as const}};
  expect(lifecycle(dep,cert)).toEqual(["restore","certify"]);
  expect(lifecycle(cert,{...d,description:"revise"})).toEqual(["certified.update","uncertify"]);
  expect(lifecycle(undefined,cert)).toEqual(["draft.create","certify"]);
  expect(lifecycle(d,d)).toEqual([]);
});
it("serializes real independent processes sharing a metric domain and generation file",async () => {
  const script = `import { withMetricOperationsLock, withMetricDomainLock, bumpMetricCatalogGeneration } from "./server/metric-store.ts";
    import {appendFile} from "node:fs/promises"; const root=process.env.KTX_PROJECT_ROOT;
    await withMetricOperationsLock(root, () => withMetricDomainLock(["finance","sales"], async () => {
      await appendFile(root+"/proof","start "); await new Promise(resolve => setTimeout(resolve,100));
      await bumpMetricCatalogGeneration(root); await appendFile(root+"/proof","end ");
    },{projectRoot:root}));`;
  await Promise.all([1,2].map(()=>promisify(execFile)(process.execPath,["--import","tsx","--input-type=module","-e",script])));
  expect(await readFile(path.join(fixture.root,"proof"),"utf8")).toBe("start end start end ");
  expect(JSON.parse(await readFile(path.join(fixture.root,".ktx-ui/metric-catalog-generation.json"),"utf8")).generation).toBe(2);
},15000);
it("executes only one winner under simultaneous same-key calls and accepts a one-request draft update",async () => {
  const calls = await Promise.all([1,2].map(()=>request("POST","",draft,{"idempotency-key":"same-key"})));
  expect(calls.map(c=>c.statusCode)).toEqual([200,200]);
  expect(new Set(calls.map(c=>c.json().data.receipt.operation_id)).size).toBe(1);
  const body = { ...draft,description:"已调整" };
  const changed = await request("PUT","/sales.gmv",body,{"idempotency-key":"draft-save"});
  expect(changed.statusCode,changed.body).toBe(200);
  expect((await loadMetricCatalog(fixture.root)).metrics[0].description).toBe(body.description);
});
it("requires all capabilities for each lifecycle transition and checks certification preconditions",async () => {
  const certified = { ...draft,governance:{...draft.governance,status:"certified"} };
  await authorize(["draft.create"]);
  expect((await request("POST","?dryRun=true",certified)).statusCode).toBe(403);
  await authorize(metricActionNames,2);
  const res = await request("POST","?dryRun=true",certified);
  expect(res.statusCode,res.body).toBe(200);
  const plan = res.json().data.preview;
  const headers = {"idempotency-key":"cert","x-gateway-operation-id":plan.operation_id,"x-gateway-confirm-digest":plan.confirm_digest};
  expect((await request("POST","",certified,headers)).statusCode).toBe(428);
  expect((await request("POST","",certified,{...headers,"if-none-match":"*"})).statusCode).toBe(200);
  await authorize(["uncertify","draft.update"],3);
  expect((await request("PUT","/sales.gmv?dryRun=true",{...draft,description:"revised"})).statusCode).toBe(403);
  const before = validateMetricInput(draft);
  for (const from of ["draft","certified","deprecated"] as const) {
    const old = { ...before,governance:{...before.governance,status:from} };
    for (const to of ["draft","certified","deprecated"] as const) {
      const action = lifecycle(old,{...old,description:"changed",governance:{...old.governance,status:to}});
      expect(action).toContain(from+".update");
      if (from === to) expect(action).toHaveLength(1);
      else {
        if (from === "deprecated") expect(action).toContain("restore");
        if (to === "certified") expect(action).toContain("certify");
        if (to === "deprecated") expect(action).toContain("deprecate");
        if (from === "certified" && to === "draft") expect(action).toContain("uncertify");
      }
    }
  }
});
it("refuses unauthorized completion after revocation and can restore a verified mixed move",async () => {
  await create();
  const body = {...draft,domain:"finance"};
  const headers = await preview("PUT",body);
  failure = "after_first_write";
  expect((await request("PUT","/sales.gmv",body,headers)).statusCode).toBe(202);
  const query = "?operation_id="+headers["x-gateway-operation-id"];
  await authorize(["receipt.read"],2);
  expect((await request("POST",query+"&recovery=complete",{})).statusCode).toBe(403);
  await authorize(metricActionNames,3);
  expect((await request("POST",query+"&recovery=rollback",{})).json().data.receipt.status).toBe("not_applied");
  expect((await loadMetricCatalog(fixture.root)).metrics.map(m=>m.id)).toEqual(["sales.gmv"]);
});

it.each(["before_domain_write","after_domain_rename"] as const)("reports verified import groups, retains the prior catalog, and skips completed groups on resume (%s)",async point => {
  await create();
  const csv = "指标名称,英文标识,业务域,口径说明,负责人\nA,profit,finance,profit,Lin\nB,amount,sales,total,Lin\nC,issues,support,issues,Lin\nD,gmv,sales,skipped,Lin";
  const body = {csv,dryRun:false,allowPartial:true};
  const headers = {"idempotency-key":"batch"};
  failure = point;
  const res = await request("POST","/import-csv",body,headers);
  expect(res.statusCode,res.body).toBe(202);
  failure = undefined;
  const actual = res.json().data;
  const renamed = point === "after_domain_rename";
  expect(actual.summary.created).toBe(renamed ? 2 : 1);
  expect(actual.partial_io_receipt.written_domains).toEqual(renamed ? ["finance","sales"] : ["finance"]);
  expect(actual.partial_io_receipt.failed_domains).toEqual(renamed ? [] : ["sales"]);
  expect(actual.partial_io_receipt.pending_domains).toEqual(["support"]);
  expect(actual.results.map((r:{writeStatus:string})=>r.writeStatus)).toEqual(["written",renamed ? "written":"failed","pending","not_written"]);
  const query = "?operation_id=" + actual.receipt.operation_id;
  const dir = await resolveMetricsDir(fixture.root);
  const idOfFirst = (await stat(path.join(dir,"finance.yaml"))).ino;
  expect((await loadMetricCatalog(fixture.root)).metrics.map(m=>m.id)).toEqual(["sales.gmv"]);
  resetAuditDbForTests();
  const replay = await request("POST","/import-csv",body,headers);
  expect(replay.json().data.partial_io_receipt).toEqual(actual.partial_io_receipt);
  const previous = await request("GET",query);
  expect(previous.json().data.receipt.partial_io_receipt).toEqual(actual.partial_io_receipt);
  expect(previous.body).not.toContain("display_name");
  expect(previous.body).not.toContain("description");
  const done = await request("POST",query+"&recovery=complete",{});
  expect(done.json().data.receipt.status).toBe("completed");
  expect(done.json().data.receipt.import_receipt.written_domains).toEqual(["finance","sales","support"]);
  expect((await stat(path.join(dir,"finance.yaml"))).ino).toBe(idOfFirst);
  expect((await loadMetricCatalog(fixture.root)).metrics.map(m=>m.id)).toEqual(["finance.profit","sales.amount","sales.gmv","support.issues"]);
  const terminal = (await request("POST","/import-csv",body,headers)).json().data;
  expect(terminal.replayed).toBe(true);
  expect(terminal.summary.created).toBe(3);
  expect(terminal.partial_io_receipt).toBeUndefined();
});
