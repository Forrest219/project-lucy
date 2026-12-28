import type { FastifyInstance, FastifyRequest } from "fastify";
import { configuredProjectRoot } from "../project-read.js";
import { computePolicyDigest } from "../config-digest.js";
import { normalizeWikiKey } from "../wiki-key.js";
import { findAdminByUid, loadAdminsConfig, withAdminsWrite } from "./admins-store.js";
import { dutyState, effectiveDuty, matchesDuty, type DutyPolicy } from "./duty-policy.js";
import { dutyEndpoints, sameTuple } from "./duty-registry.js";

type RequestDuty = { policy: DutyPolicy; uid: string };
const admitted = new WeakMap<FastifyRequest, RequestDuty | null>();
const projected = new WeakSet<FastifyRequest>();

/** Metrics projection must opt in explicitly. A route that skipped its projection cannot return data. */
export function getRequestDuty(req: FastifyRequest): RequestDuty | null {
  projected.add(req);
  return admitted.get(req) ?? null;
}

const denied = { ok: false, error: { code: "DUTY_NOT_GRANTED", message: "当前职责未覆盖此操作，请联系所有者核对动作、视图和范围" } };
const unavailable = { ok: false, error: { code: "DUTY_UNAVAILABLE", message: "职责策略暂不可用，请联系所有者核实运行状态" } };
function routeKey(req: FastifyRequest) {
  return (req.method === "HEAD" ? "GET" : req.method) + " " + req.routeOptions.url;
}

async function check(req: FastifyRequest): Promise<RequestDuty | null | false> {
  const endpoint = dutyEndpoints.get(routeKey(req));
  // Open mode can precede ktx.yaml, but must still read this instance's policy.
  const projectRoot = req.lucyAdmin?.authMode === "open" ? configuredProjectRoot() : undefined;
  const config = await loadAdminsConfig({ fresh: true, projectRoot });
  const uid = req.lucyAdmin?.session?.uid;
  const account = uid ? findAdminByUid(config, uid) : undefined;
  const verified = !!uid && account?.enabled && req.lucyAdmin?.admin?.account_uid === uid;
  // Even a corrupt duty section must leave the trusted account recovery branch reachable.
  if (endpoint?.scope_kind === "owner" && verified && account?.role === "owner") return null;
  const policy = effectiveDuty(dutyState(config));
  if (policy.mode === "legacy") return null;
  if (!uid || !verified || !endpoint) return false;
  const allowed = { uid, policy };
  const params = req.params as Record<string, string>;
  const match = (scope: { object_key?: string; connection_id?: string }) =>
    matchesDuty(policy.duty_grants, uid, { ...endpoint, ...scope }) ? allowed : false;
  switch (endpoint.scope_kind) {
    case "instance": return match({});
    case "connection": {
      const connection_id = params.conn ?? params.connId ?? params.connectionId;
      return !!connection_id && match({ connection_id });
    }
    case "runtime": {
      const body = req.body as { connectionId?: string; mode?: string; agentId?: string; sourceName?: string };
      if (endpoint.action === "reload" && account?.role !== "owner") return false;
      if (!body?.connectionId || body.agentId || body.sourceName || body.mode && body.mode !== "connection") return false;
      return match({ object_key: "mcp-runtime", connection_id: body.connectionId });
    }
    case "wiki": {
      if (endpoint.route === "/api/wiki") return policy.duty_grants.some(g => g.subject_account_uid === uid
        && g.capabilities.some(c => sameTuple(c, endpoint))) && allowed;
      const key = params.key;
      if (!key || /[%\\]/.test(key) || !key.endsWith(".md") || normalizeWikiKey(key) !== key) return false;
      return match({ object_key: "wiki/" + key });
    }
    case "metric": return allowed; // The handler must check the complete object transition under the domain locks.
    default: return false;
  }
}

function subjectDigest(c: RequestDuty | null) {
  return c ? computePolicyDigest(c.policy.duty_grants.filter(g => g.subject_account_uid === c.uid)) : "";
}

export function registerDutyHooks(app: FastifyInstance) {
  app.addHook("preHandler", async (req, reply) => {
    if (!req.routeOptions.url?.startsWith("/api/") || dutyEndpoints.get(routeKey(req))?.scope_kind === "original") return;
    try {
      const result = await check(req);
      if (result === false) return reply.code(403).send(denied);
      admitted.set(req, result);
    } catch {
      return reply.code(503).send(unavailable);
    }
  });

  app.addHook("onSend", async (req, reply, payload) => {
    if (!admitted.has(req) || reply.statusCode >= 400) return payload;
    const e = dutyEndpoints.get(routeKey(req));
    if (!["GET","HEAD"].includes(req.method) && e?.scope_kind !== "runtime") return payload;
    const prior = admitted.get(req)!;
    const aggregate = e?.route.startsWith("/api/admin/data-modeling/observe/") || e?.scope_kind === "metric" || e?.route === "/api/wiki"
      || e?.route === "/api/admin/mcp-runtime/status" && projected.has(req);
    try {
      const current = await check(req);
      if (current !== false && (!current || !!prior) && (!aggregate || (!prior || projected.has(req)) && subjectDigest(prior) === subjectDigest(current)))
        return payload;
      reply.code(403);
    } catch {
      reply.code(503);
    }
    reply.removeHeader("content-length").removeHeader("content-disposition").removeHeader("content-encoding")
      .type("application/json; charset=utf-8");
    return JSON.stringify(reply.statusCode === 403 ? denied : unavailable);
  });
}

export function visibleWiki<T extends { key: string }, D extends { path: string }>(
  req: FastifyRequest, pages: T[], directories: D[]
) {
  const duty = getRequestDuty(req);
  if (!duty) return { pages, directories };
  const visible = pages.filter(p => matchesDuty(duty.policy.duty_grants, duty.uid,
    { capability_id: "wiki.content", action: "read", view: "document", object_key: "wiki/" + p.key }));
  return { pages: visible, directories: directories.flatMap(d => {
    const count = visible.filter(p => p.key.startsWith(d.path + "/")).length;
    return count ? [{ ...d, documentCount: count, empty: false }] : [];
  }) };
}

/** Serialize the final authority check with the policy write. Content grants never change first readers or ACLs. */
export async function guardedWikiSave<T>(req: FastifyRequest, write: (contentOnly: boolean) => Promise<T>) {
  return withAdminsWrite(async () => {
    const duty = await check(req);
    if (duty === false) throw Object.assign(new Error(denied.error.message), { statusCode: 403, code: denied.error.code });
    return write(!!duty);
  });
}

/** Serialize execution-layer mutation with the last authority read and the duty publication. */
export async function guardedRuntimeAction<T>(req: FastifyRequest, run: () => Promise<T>) {
  if (!admitted.has(req)) return run();
  return withAdminsWrite(async () => {
    const current = await check(req);
    if (current === false || !!current !== !!admitted.get(req))
      throw Object.assign(new Error(denied.error.message), { statusCode:403,code:denied.error.code });
    return run();
  });
}
