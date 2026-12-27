// Piped to the disposable Compose service via stdin. Run the real operation
// with a failing I/O probe in this process only. No public fault switch.
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { loadAdminsConfig } from "./server/auth/admins-store.ts";
import { registerDutyHooks } from "./server/auth/duty-endpoints.ts";
import { registerMetricRoutes } from "./server/metrics.ts";
import { metricOperation } from "./server/metric-operations.ts";
import { legacyMetricCsvRows } from "./server/metric-import-request.ts";
import { resolveMetricsDir } from "./server/metric-store.ts";
import { stat } from "node:fs/promises";
const [mode,run,uid]=process.argv.slice(2);
assert.equal(process.env.KTX_PROJECT_ROOT,"/data/lucy");
assert.match(run,/^dm[a-z0-9]+$/);
const admin=(await loadAdminsConfig({fresh:true})).admins.find(a=>a.account_uid===uid);
assert.equal(admin?.id,"dm_lead");
const dir=await resolveMetricsDir(process.env.KTX_PROJECT_ROOT);
if(mode==="fault"){
 const app=Fastify();
 app.addHook("onRequest",async req=>{req.lucyAdmin={admin,authMode:"required",stateUnavailable:false,session:{uid,jti:"dm-uat"}}});
 registerDutyHooks(app);
 app.addHook("preHandler",async(req,reply)=>metricOperation(req,reply,undefined,{
  rows:legacyMetricCsvRows(req.body.csv),allowPartial:true,conflictPolicy:"skip",requirePreviewToken:false
 },(point,domain)=>{
  if(point==="before_domain_write" && domain==="sales")throw Object.assign(Error("fixture EIO"),{code:"EIO"});
 }));
 registerMetricRoutes(app);
 const csv="指标名称,英文标识,业务域,口径说明,负责人\n成本,"+run+"fio,finance,净额,林\n销售,"+run+"sio,sales,总额,林";
 const r=await app.inject({method:"POST",url:"/api/metrics/import-csv",payload:{csv,dryRun:false,allowPartial:true},headers:{"idempotency-key":randomUUID()}});
 assert.equal(r.statusCode,202,r.json().error?.code);
 const {receipt,partial_io_receipt:partial}=r.json().data;
 assert.deepEqual(partial.written_domains,["finance"]);
 assert.deepEqual(partial.failed_domains,["sales"]);
 console.log("partial="+receipt.operation_id);
 await app.close();
}
console.log("inode="+(await stat(dir+"/finance.yaml")).ino);
