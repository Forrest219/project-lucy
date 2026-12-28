import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { readConnections, resolveProjectRoot } from "../../project.js";
import { requireOwnerForOps, requireWebuiAuthHook } from "../../auth/guard.js";
import { trustedActorFromRequest, auditActorFields } from "../../security/request-actor.js";
import { readAccessYaml, runInAccessPublishWindow, type YamlAccessConfig } from "../../admin/access-config.js";
import { recordConfigChange, updateConfigChangeStatus } from "../../admin/audit.js";
import type { WalRoleRoutePort } from "../../admin/roles.js";
import { computeCandidateDigest as digest } from "../../config-digest.js";
import { ApiSourceError, validateContract, type ApiContract } from "./contract.js";
import { importOperations } from "./import.js";
import { executeApi } from "./executor.js";
import { withKtxYamlWriteLock } from "../../ktx-yaml-write-lock.js";
import { targetDigest, targetScopes, listTargetIds, refreshTargets } from "./targets.js";
import { strictJson } from "./json.js";
import {
  refreshApiSourceAuthority, advanceCommit, apiSourcesEnabled, prepareApiSourceStore, beginCommit, candidate, completeTrial, confirmAudit, deploymentDigest,
  inspectAsset, inspectAssets, pendingAudit, previewAsset, receipt, reconcilePending, resetTrial,
  saveDraft, SourceWriteError, type Asset
} from "./store.js";

const version = z.number().int().positive();
const chooseAction = z.enum(["publish","rollback"]);
const errors = {
  invalid: () => new SourceWriteError("INVALID_REQUEST", 400, "请求不符合 API 数据源声明，请检查输入。"),
  authority: () => new SourceWriteError("AUTHORITY_UNAVAILABLE", 503, "无法核对当前授权，请稍后重试。"),
  changed: () => new SourceWriteError("VERSION_CONFLICT", 409, "声明或凭据已变化，请刷新后重试。")
};
function actor(request: FastifyRequest) {
  const a = trustedActorFromRequest(request);
  return digest([a.actorType, a.accountUid, a.actorId, a.authMode]);
}
function present(a: Asset) {
  return {...a, active: a.active ? {...a.active, scopes: targetScopes(a.active.contract)} : null};
}

async function checkConnection(c: ApiContract) {
  const connections = await readConnections(await resolveProjectRoot());
  if (connections.some(item => item.id.toLowerCase() === c.connection_id.toLowerCase())) {
    throw new SourceWriteError("CONNECTION_CONFLICT", 409, "该连接 ID 已被数据库使用，请更换并重新预览。");
  }
}

async function impact(id: string, wal?: WalRoleRoutePort) {
  let config: YamlAccessConfig;
  if (wal) {
    const read = await wal.readSnapshot();
    if (read.status !== "ok") throw errors.authority();
    config = read.snapshot.config;
  } else {
    config = (await readAccessYaml(await resolveProjectRoot())).config;
  }
  const roles = Object.entries(config.roles ?? {}).filter(([, r]) =>
    r.allow?.api_sources?.some(g => g.asset_id === id)).sort(([a], [b]) => a.localeCompare(b));
  const ids = new Set(roles.map(([roleId]) => roleId));
  const subjects = config.users.filter(u => [u.role, ...(u.roles ?? [])].some(name => name && ids.has(name)))
    .map(u => u.id).sort();
  return { affected_roles: [...ids], affected_subjects: subjects, digest: digest({ roles, subjects }) };
}

async function audit(request: FastifyRequest, operation: string, targetId?: string) {
  const auditId = await recordConfigChange({
    ...auditActorFields(trustedActorFromRequest(request)), source: "webui",
    filePath: ".ktx-ui/api-sources.sqlite", changeType: "admin_api_source_" + operation,
    assetKind: "governance", operation, writeStatus: "pending", targetId
  });
  if (!auditId) throw errors.authority();
  return auditId;
}
async function flushAudit() {
  for (const {id, status} of pendingAudit()) {
    await updateConfigChangeStatus({id, writeStatus: status});
    confirmAudit(id);
  }
}

type Handler = (req: FastifyRequest, reply: FastifyReply, assetId: string) => Promise<unknown>;
function secured(handler: Handler, discover = false) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control","no-store");
    if (!await requireOwnerForOps(req, reply, "仅所有者可配置 API 数据源")) return;
    if (!apiSourcesEnabled()) {
      if (discover) return {ok: true, data: {enabled:false, assets:[], targets:[]}};
      return reply.code(404).send({ok:false, error:{code:"API_SOURCES_DISABLED",message:"API 数据源未启用。"}});
    }
    try {
      await refreshApiSourceAuthority();
      const data = await handler(req, reply, (req.params as {asset_id:string}).asset_id);
      if (!reply.sent) return {ok:true, data};
    } catch (error) {
      if (reply.sent) return;
      if (error instanceof z.ZodError) error = errors.invalid();
      if (error instanceof SourceWriteError) {
        return reply.code(error.status).send({ok:false,error:{code:error.code,message:error.message}});
      }
      if (error instanceof ApiSourceError) {
        const pointer = error.pointer && /^([/][a-zA-Z0-9_-]{1,64}){1,12}$/.test(error.pointer) ? error.pointer : undefined;
        return reply.code(422).send({ok:false,error:{code:error.reason,
          message:"声明或隔离试查未通过，请检查目标、字段和只读依据。" + (pointer ?? ""),...(pointer ? {detail:{pointer}} : {})}});
      }
      return reply.code(503).send({ok:false,error:{code:"API_SOURCE_UNAVAILABLE",message:"无法确认操作结果，请刷新状态或稍后重试。"}});
    }
  };
}

export function registerApiSourceRoutes(parent: FastifyInstance, wal?: WalRoleRoutePort) {
  parent.register(async app => {
    // Reject duplicate mode/control keys before Fastify's usual last-write-wins JSON parsing.
    app.removeContentTypeParser("application/json");
    app.addContentTypeParser("application/json", {parseAs:"string"}, (_req, raw, done) => {
      try { done(null, strictJson(String(raw))); }
      catch { done(Object.assign(new Error("invalid_json"), {statusCode:400}), undefined); }
    });

    let running = false;
    async function recover() {
      if (running || !apiSourcesEnabled()) return;
      running = true;
      try {
        await reconcilePending();
        await flushAudit();
      } catch {
        // Durable fences and redacted audit queue survive failed recovery.
      } finally { running = false; }
    }
    if (apiSourcesEnabled()) {
      app.addHook("onReady", async () => { await prepareApiSourceStore(); await recover(); });
      const tick = setInterval(recover, 1_000).unref();
      app.addHook("onClose", async () => clearInterval(tick));
    }

    app.get("/api/admin/api-sources", secured(async () => ({
      enabled:true, assets:inspectAssets().map(present), targets:listTargetIds()
    }), true));
    app.get("/api/admin/api-sources/:asset_id", secured(async (_req,_reply,id) => present(inspectAsset(id))));
    app.post("/api/admin/api-sources/import", { bodyLimit: 6 * 1024 ** 2 + 1024 }, secured(async req => {
      const {raw} = z.strictObject({raw:z.string().max(1024 ** 2)}).parse(req.body);
      return {operations:importOperations(raw)};
    }));

    function draft(edit: boolean) {
      return secured(async (req, _reply, id) => {
        const body = (edit ? z.strictObject({version,contract:z.unknown()}) :
          z.strictObject({contract:z.unknown()})).parse(req.body);
        const declaration = validateContract(body.contract);
        await checkConnection(declaration);
        const auditId = await audit(req, edit ? "edit" : "create", id);
        let item: Asset;
        try {
          item = await withKtxYamlWriteLock(async () => {
            await checkConnection(declaration);
            return saveDraft(declaration, "version" in body ? {asset_id:id,version:body.version as number} : undefined);
          });
        } catch (err) {
          await updateConfigChangeStatus({id:auditId,writeStatus:"failed"});
          throw err;
        }
        await updateConfigChangeStatus({id:auditId,writeStatus:"committed",newSummary:{asset_id:item.asset_id,version:item.version}});
        return present(item);
      });
    }
    app.post("/api/admin/api-sources/drafts", draft(false));
    app.put("/api/admin/api-sources/:asset_id/draft", draft(true));

    app.post("/api/admin/api-sources/:asset_id/validate", secured(async (req, reply, id) => {
      const start = performance.now();
      const args = z.strictObject({version,mode:z.enum(["offline","trial"]), action:chooseAction.default("publish")}).parse(req.body);
      const c = validateContract(candidate(id,args.version,args.action));
      await checkConnection(c);
      if (args.mode === "offline") return {ok:true,elapsed_ms:Math.ceil(performance.now()-start)};
      const who = actor(req);
      const auditId = await audit(req,"trial",id);
      const abort = new AbortController();
      const stop = () => abort.abort();
      reply.raw.once("close",stop);
      try {
        resetTrial(id,args.version);
        const fingerprint = deploymentDigest(c);
        const expectedTargetDigest = targetDigest(c);
        const checkCurrent = () => {
          if (abort.signal.aborted || deploymentDigest(candidate(id,args.version,args.action)) !== fingerprint) throw errors.changed();
        };
        await executeApi(c,{
          subjectId:who, trial:true, scope:"", parameters:{}, fields:[],signal:abort.signal,
          expectedTargetDigest, checkCurrent, beforeSend: checkCurrent
        });
        if (abort.signal.aborted) throw errors.changed();
        await refreshTargets();
        const expires_at = completeTrial(id,args.version,args.action,who,fingerprint);
        await updateConfigChangeStatus({id:auditId,writeStatus:"committed"});
        return {ok:true,expires_at,elapsed_ms:Math.ceil(performance.now()-start)};
      } catch (err) {
        await updateConfigChangeStatus({id:auditId,writeStatus:"failed"});
        throw err;
      } finally { reply.raw.removeListener("close",stop); }
    }));

    app.post("/api/admin/api-sources/:asset_id/preview", secured(async (req,_reply,id) => {
      const args = z.strictObject({version,action:z.enum(["publish","rollback","disable","delete"])}).parse(req.body);
      const c = candidate(id,args.version,args.action);
      if (args.action === "publish" || args.action === "rollback") await checkConnection(c);
      const {digest: input, ...affected} = await impact(id,wal);
      return {...previewAsset(id,args.version,args.action,actor(req),input), ...affected};
    }));

    app.post("/api/admin/api-sources/:asset_id/commit", secured(async (req,reply,id) => {
      const args = z.strictObject({preview_id:z.string().uuid(),idempotency_key:z.string().min(1).max(128)}).parse(req.body);
      const who = actor(req);
      const auditId = await audit(req,"commit",id);
      let accepted = false;
      try {
        const op = beginCommit(id,who,args.preview_id,args.idempotency_key,(await impact(id,wal)).digest,auditId);
        accepted = true;
        const result = await advanceCommit(op.operation_id,who, async apply => {
          const root = await resolveProjectRoot();
          await runInAccessPublishWindow("role_policy_save",root,async () => {
            await requireWebuiAuthHook(req,reply);
            if (reply.sent || !await requireOwnerForOps(req,reply) || actor(req) !== who) throw errors.authority();
            const inputs = await impact(id,wal);
            await refreshTargets();
            apply(inputs.digest);
          });
        });
        if (result.auditId !== auditId) {
          await updateConfigChangeStatus({id:auditId,writeStatus:"committed",newSummary:{replay:true, operation_id:op.operation_id}});
        }
        await flushAudit();
        return result.receipt;
      } catch (err) {
        if (!accepted) await updateConfigChangeStatus({id:auditId,writeStatus:"failed"});
        throw err;
      }
    }));
    app.get("/api/admin/api-sources/operations/:id", secured(async req =>
      receipt((req.params as {id:string}).id,actor(req))));
  });
}
