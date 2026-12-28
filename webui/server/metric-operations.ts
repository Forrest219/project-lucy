import { access } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { MetricImportProgress, MetricImportResponse } from "../shared/metric-import.js";
import { getRequestDuty } from "./auth/duty-endpoints.js";
import { dutyState, effectiveDuty } from "./auth/duty-policy.js";
import { findAdminByUid, loadAdminsConfig, withAdminsWrite } from "./auth/admins-store.js";
import { computePolicyDigest as digest } from "./config-digest.js";
import { stableWalOperationActorKey, trustedActorFromRequest, auditActorFields } from "./security/request-actor.js";
import { sharedOperations, type OperationStore, type SharedOperation } from "./shared-operations.js";
import {
  authorized, availableActions, checkSources, conflict, denied, invalid, metricCandidate, missing, mutationTargets,
  required, stale, MetricRefusal, type Duty, type ImportInput, type MetricPlan
} from "./metric-candidate.js";
import { applyMetricIntent, metricIntent, reconcileMetricIntent, reconcileMetricIntents, type FaultProbe } from "./metric-intents.js";
import { MetricStoreError, resolveMetricsDir, withMetricDomainLock, withMetricOperationsLock } from "./metric-store.js";
import { clearMetricHealthCache } from "./metric-checks.js";
import { resolveProjectRoot } from "./project.js";

const namespace = "op.metric.maintenance";

/** Reconcile only durable, pre-existing stores. Startup must not bootstrap service state for a legacy project. */
export async function recoverMetricOperations(root:string) {
  const dbPath = process.env.LUCY_AUDIT_DB?.trim() || path.join(root,".ktx-ui","audit.sqlite");
  try { await access(dbPath); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  const policy = effectiveDuty(dutyState(await loadAdminsConfig({ projectRoot:root, fresh:true })));
  if (policy.mode !== "enforced") return;
  return withMetricOperationsLock(root, async () => {
    const store = await sharedOperations(root,"system:recovery",namespace);
    const resolved = await reconcileMetricIntents(root,store);
    clearMetricHealthCache();
    return resolved;
  });
}

async function refresh(root:string, uid:string) {
  const config = await loadAdminsConfig({projectRoot:root, fresh:true});
  const account = findAdminByUid(config,uid);
  const policy = effectiveDuty(dutyState(config));
  if (!account?.enabled || policy.mode !== "enforced") denied();
  return { uid, policy, owner:account.role === "owner" };
}
async function permitted(duty:Duty, plan:MetricPlan, verifyGeneration=false) {
  if (!plan.targets.every(id => plan.required_actions.every(a => authorized(duty,a,id)))) return false;
  try { const version = await checkSources(duty,plan.sources); return !verifyGeneration || version === plan.dependencies; } catch { return false; }
}
type RecoveryAction = "complete" | "rollback";
async function handleRecovery(
  root: string, store: OperationStore, op: SharedOperation, actor: ReturnType<typeof trustedActorFromRequest>,
  active: Awaited<ReturnType<typeof refresh>>, action: RecoveryAction | "inspect"
): Promise<Outcome> {
  if (!op.intent || !["claimed","persisted","recovery_required"].includes(op.status)) missing();
  const actorKey = stableWalOperationActorKey(actor);
  const own = op.original_actor_namespace === actorKey;
  const plan = JSON.parse(op.plan) as MetricPlan;
  if (!plan.targets.length || !plan.required_actions.length || plan.required_actions.includes("receipt.read")) missing();
  const domains = new Set(plan.targets.map(id => id.split(".")[0]));
  const groups = JSON.parse(op.intent).groups as {domain:string}[];
  if (!groups.length || groups.some(g => !domains.has(g.domain))) missing();

  async function allowed(current: typeof active): Promise<RecoveryAction[]> {
    // Owner recovery confers no business write authority or access to the original receipt.
    if (current.owner && !own) return ["rollback"];
    if (await permitted(current, plan)) return ["complete","rollback"];
    if (current.owner) return ["rollback"];
    if (own && action !== "inspect") denied();
    missing();
  }
  const actions = await allowed(active);
  if (action !== "inspect" && !actions.includes(action)) missing();
  if (action !== "inspect") await store.beginRecovery(op.operation_id,action,{
    ...auditActorFields(actor),changeType:"metric_recovery",filePath:"metrics",assetKind:"semantic",source:"webui"
  });
  try {
    const verified = await reconcileMetricIntent(root,store,op,{
      action,
      authorize: async () => {
        // Re-resolve the restore epoch and account after waiting for domain locks.
        const bound = await sharedOperations(root,actorKey,namespace);
        const current = await refresh(root,active.uid);
        if (!bound.get(op.operation_id) || current.owner !== active.owner || current.policy.digest !== active.policy.digest
            || digest(await allowed(current)) !== digest(actions)) missing();
      }
    });
    if (!verified) missing();
  } catch (error) {
    await store.failRecovery(op.operation_id);
    throw error;
  }
  if (action !== "inspect") clearMetricHealthCache();
  const result = store.get(op.operation_id)!;
  if (own && action !== "inspect" && actions.includes("complete"))
    return {status:200,data:{receipt:receipt(result)}};
  // Build the handoff response from a strict allowlist. Import rows and the
  // original subject's targets, actions and identity never cross this boundary.
  return {status:200,data:{receipt:{
    operation_id:result.operation_id, status:action === "inspect" ? "recovery_required" : result.status,
    targets:[], required_actions:[], recovery_actions:action === "inspect" ? actions : [],
    next:action === "inspect" ? "请核对操作号和交接记录，再选择获准的恢复方式。"
      : result.status === "completed" ? "已完成变更。" : "已还原变更。"
  }}};
}
function importProgress(op: SharedOperation, plan: MetricPlan): MetricImportProgress | undefined {
  if (!plan.import_rows || op.status === "prepared") return undefined;
  const written = new Set<string>(JSON.parse(op.completed_groups ?? "[]"));
  const failed = new Set<string>();
  const pending = new Set<string>();
  const rows = plan.import_rows.map(({row,id,action}) => {
    const domain = id.split(".")[0];
    let writeStatus: "written" | "not_written" | "pending" | "failed" = "not_written";
    if ((action === "create" || action === "overwrite") && op.status !== "not_applied") {
      if (written.has(domain)) writeStatus = "written";
      else if (op.failed_group === domain) { writeStatus = "failed"; failed.add(domain); }
      else { writeStatus = "pending"; pending.add(domain); }
    }
    return { row,id,domain,action,writeStatus };
  });
  return { rows,written_domains:[...written],failed_domains:[...failed],pending_domains:[...pending] };
}
function receipt(op:SharedOperation) {
  const p = JSON.parse(op.plan) as MetricPlan;
  const progress = importProgress(op,p);
  return {
    operation_id:op.operation_id, status:op.status, targets:p.targets, required_actions:p.required_actions,
    ...(progress && op.status === "recovery_required" ? {partial_io_receipt:progress} : progress ? {import_receipt:progress} : {}),
    next: op.status === "completed" ? "已完成，请刷新指标清单。" : op.status === "not_applied" ? "未生效，请重新预演。"
      : op.status === "prepared" ? "尚未提交，请在预演有效期内确认。" : "请核对回执并由具备完整写权限的人员处理恢复。"
  };
}
function actualImport(op: SharedOperation, report?: MetricImportResponse) {
  const plan = JSON.parse(op.plan) as MetricPlan;
  const progress = importProgress(op,plan);
  if (!progress) return {};
  const results = progress.rows.map((row,i) => ({display_name:"", ...report?.results[i], ...row}));
  return {
    ...report,dryRun:false,results,operation_id:op.operation_id,
    ...(op.status === "recovery_required" ? {partial_io_receipt:progress} : {}),
    rowErrors:report?.rowErrors ?? [],previewToken:"",blocked:false,
    summary:{
      total:results.length,
      created:results.filter(r => r.action === "create" && r.writeStatus === "written").length,
      overwritten:results.filter(r => r.action === "overwrite" && r.writeStatus === "written").length,
      skipped:results.filter(r => r.action === "skip").length,
      protected:results.filter(r => r.action === "protected").length,
      invalid:results.filter(r => r.action === "invalid").length
    }
  };
}
function header(req: FastifyRequest, name:string) {
  const h = req.headers[name];
  if (h !== undefined && (typeof h !== "string" || !h || h.length > 256 || h.includes(","))) invalid();
  return h;
}
function controls(req:FastifyRequest) {
  const canonical = header(req,"x-gateway-operation-id");
  const legacy = header(req,"x-lucy-operation-id");
  if (canonical && legacy && canonical !== legacy) invalid();
  const planId = canonical ?? legacy;
  const confirm = header(req,"x-gateway-confirm-digest");
  const revision = header(req,"if-match");
  const absent = header(req,"if-none-match");
  const key = header(req,"idempotency-key");
  if (!!planId !== !!confirm) required();
  if (revision && (!/^"[0-9a-f]{64}"$/.test(revision) || absent) || absent && absent !== "*") invalid();
  return { planId,confirm,revision,absent,key };
}
type Outcome = { status:number; data:unknown };
async function dispatch(req:FastifyRequest, original?:string, batch?:ImportInput, probe?:FaultProbe):Promise<Outcome> {
  const duty = getRequestDuty(req);
  const actor = trustedActorFromRequest(req);
  if (!duty || duty.uid !== actor.accountUid) denied();
  const root = await resolveProjectRoot();
  const actorKey = stableWalOperationActorKey(actor);
  const query = req.query as Record<string,unknown>;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const reading = ["GET","HEAD"].includes(req.method);
  const recovery = query.recovery;
  if (recovery !== undefined && (
    original || batch || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length || Object.keys(query).some(key => !["operation_id","recovery"].includes(key))
    || (reading ? recovery !== "inspect" : req.method !== "POST" || (recovery !== "complete" && recovery !== "rollback"))
  )) invalid();
  if (!reading && !recovery && !availableActions(duty).some(a => a !== "receipt.read")) denied();
  return withAdminsWrite(() => withMetricOperationsLock(root, async () => {
    const active = await refresh(root,duty.uid);
    if (reading && !recovery && !availableActions(active).length) missing();
    const store = await sharedOperations(root,actorKey,namespace);
    if (reading || recovery) {
      if (typeof query.operation_id !== "string") invalid();
      const op = store.get(query.operation_id);
      if (!op) missing();
      if (recovery === "inspect" || recovery === "complete" || recovery === "rollback")
        return handleRecovery(root,store,op,actor,active,recovery);
      if (op.original_actor_namespace !== actorKey) missing();
      const plan = JSON.parse(op.plan) as MetricPlan;
      if (!plan.targets.length) missing();
      if (original && !plan.targets.includes(original)) missing();
      if (!plan.targets.every(id => authorized(active,"receipt.read",id)) && !await permitted(active,plan)) missing();
      if (op.status === "recovery_required" || op.status === "claimed" || op.status === "persisted") {
        try {
          await reconcileMetricIntents(root,store);
          clearMetricHealthCache();
        } catch {
          return {status:200,data:{receipt:{ ...receipt(op),status:"recovery_required",
            next:"恢复资料无法完整核对。请保留操作号并联系所有者核实隔离文件。" }}};
        }
      }
      return { status:200,data:{receipt:receipt(store.get(op.operation_id)!)} };
    }
    if (query.dryRun !== undefined && query.dryRun !== "true" && query.dryRun !== "false") invalid();
    if (batch && query.dryRun !== undefined && body.dryRun !== undefined && (query.dryRun === "true") !== body.dryRun) invalid();
    const dryRun = batch ? (body.dryRun ?? (query.dryRun !== "false")) === true : query.dryRun === "true";
    const deleting = req.method === "DELETE";
    if (deleting && Object.keys(body).length || typeof body !== "object" || Array.isArray(body)) invalid();
    const fields = controls(req);
    const { planId,confirm,revision,absent,key } = fields;
    if (!dryRun && !key) required();
    const hash = digest({ schema:1,method:req.method,route:req.routeOptions.url,original,body,fields,query });
    const prior = !dryRun && key ? store.lookup(key) : undefined;
    if (prior) {
      if (prior.request_hash !== hash) conflict();
      if (!await permitted(active,JSON.parse(prior.plan))) denied();
      return { status:200,data:{...actualImport(prior),receipt:receipt(prior),replayed:true} };
    }
    if (!await reconcileMetricIntents(root,store))
      throw new MetricRefusal(503,"METRIC_READ_UNSTABLE","存在待恢复的指标操作，请核实回执后重试。");
    const prepared = planId ? store.get(planId) : undefined;
    if (planId && (prepared?.original_actor_namespace !== actorKey || prepared.status !== "prepared"
        || prepared.confirm_digest !== confirm || prepared.expires_at <= Date.now())) stale();
    const targets = mutationTargets(active,original,body,deleting,batch);
    const domains = [...new Set(targets.map(id => id.split(".")[0]))].sort();
    return withMetricDomainLock(domains,async () => {
      const current = await refresh(root,duty.uid);
      if (current.policy.digest !== active.policy.digest) stale();
      const dir = await resolveMetricsDir(root);
      const { plan, images, report } = await metricCandidate({ dir,duty:current,actor:actor.actorId,original,body,deleting,
        domains,targets,batch,committing:!dryRun,maskedRevision:revision });
      if (revision && revision !== plan.base_revision || absent && plan.base_revision) stale();
      const id = planId ?? randomUUID();
      if (dryRun) {
        if (planId) invalid();
        const expiry = Date.now()+300_000;
        const confirm_digest = await store.plan(id,plan,expiry);
        return {status:200,data:{...report,preview:{ operation_id:id,confirm_digest,base_revision:plan.base_revision,
          expires_at:new Date(expiry).toISOString(),required_actions:plan.required_actions,targets,
          diff:{ changed:plan.required_actions },impact:{ high:plan.high_impact, affected_domains:domains } }}};
      }
      if (plan.high_impact && (!prepared || (original ? !revision : !absent))) required();
      if (prepared && digest(JSON.parse(prepared.plan)) !== digest(plan)) stale();
      if (!images.length && report) return {status:200,data:{ ...report,dryRun:false }};
      const finalDuty = await refresh(root,duty.uid);
      if (finalDuty.policy.digest !== current.policy.digest || !await permitted(finalDuty,plan,true)) stale();
      await store.claim(id,key!,hash,metricIntent(id,images),{
        ...auditActorFields(actor),changeType:"metric_maintenance",filePath:"metrics",assetKind:"semantic",source:"webui",
        operation:plan.required_actions.join(","),targetId:id,
        oldSummary:{ revision:plan.base_revision },newSummary:{ actions:plan.required_actions,count:targets.length }
      },prepared ? undefined : plan);
      await applyMetricIntent(root,store,id,images,probe);
      clearMetricHealthCache();
      const result = store.get(id)!;
      const completed = result.status === "completed";
      const imported = actualImport(result,report);
      return { status:completed ? 200 : 202,data:{...imported,receipt:receipt(result)} };
    },{projectRoot:root});
  }));
}

export async function metricOperation(req:FastifyRequest,reply:FastifyReply,original?:string,batch?:ImportInput,probe?:FaultProbe) {
  try {
    const result = await dispatch(req,original,batch,probe);
    return reply.code(result.status).send({ok:true,data:result.data});
  } catch(error) {
    const e = error instanceof MetricRefusal ? error :
      error instanceof MetricStoreError && error.statusCode === 400
        ? new MetricRefusal(400,error.code,"请核对指标定义、状态和绑定字段。")
        : new MetricRefusal(503,"METRIC_WRITE_UNAVAILABLE","指标操作暂不可用。请凭原操作号核实状态，勿重复提交。");
    return reply.code(e.status).send({ok:false,error:{code:e.code,message:e.message,
      ...(e.code === "METRIC_IMPORT_SCOPE_DENIED" ? { detail:{ error_code:e.code, written:0 } } : {}) }});
  }
}
