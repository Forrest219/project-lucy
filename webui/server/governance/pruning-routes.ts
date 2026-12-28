import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { recordConfigChange, updateConfigChangeStatus } from "../admin/audit.js";
import { loadAdminsConfig } from "../auth/admins-store.js";
import { denied, dispatchPruning, record, safeError } from "./pruning-dispatch.js";
import { GovernanceError } from "./pruning-contract.js";
import { PRUNING_TOOLS, type PruningTool } from "./pruning-tools.js";

type Params = { conn: string; schema: string; table: string };
type Request = FastifyRequest<{ Params: Params }>;

/** A site grant binds a full capability tuple AND its connections to an immutable account. */
export function permitsTableDuty(grants: unknown, uid: string, tool: PruningTool, connection: string): boolean {
  const descriptor = PRUNING_TOOLS.find(entry => entry.name === tool);
  if (!descriptor || !uid || !connection || connection === "*" || !Array.isArray(grants)) return false;
  const capability = descriptor.capability;
  return grants.some(grant => record(grant) &&
    typeof grant.grant_id === "string" && grant.grant_id.trim().length > 0 &&
    grants.filter(other => record(other) && other.grant_id === grant.grant_id).length === 1 &&
    grant.subject_account_uid === uid && (grant.enabled === undefined || grant.enabled === true) &&
    typeof grant.revision === "number" && Number.isSafeInteger(grant.revision) && grant.revision > 0 &&
    record(grant.scope) && Object.keys(grant.scope).every(key => key === "connection_id") &&
    Array.isArray(grant.scope.connection_id) && grant.scope.connection_id.includes(connection) &&
    grant.scope.connection_id.every(id => typeof id === "string" && id.trim() && id === id.trim() && id !== "*") &&
    Array.isArray(grant.capabilities) && grant.capabilities.some(entry => record(entry) &&
      entry.capability_id === "cap." + capability && entry.action === capability.split(".").at(-1) &&
      entry.view === "table"));
}

function toArgs(request: Request, tool: PruningTool) {
  const { conn, schema, table } = request.params;
  const scope = { connectionId: conn, schema, sourceName: table };
  const body = request.body === undefined ? {} : request.body;
  if (!record(body) || Object.keys(body).some(key => Object.hasOwn(scope, key))) {
    throw new GovernanceError(400, "invalid_arguments", "请使用路径中的表标识");
  }
  if (tool !== "gov_field_exposure_set") return { ...body, ...scope };
  const { dryRun, idempotencyKey, ...edit } = body;
  return { dryRun, idempotencyKey, targets: [{ ...edit, ...scope }] };
}

export function registerPruningRoutes(app: FastifyInstance, projectRoot: () => Promise<string>) {
  const handle = (tool: PruningTool) => async (request: Request, reply: FastifyReply) => {
    reply.header("cache-control", "no-store");
    const admin = request.lucyAdmin?.admin;
    const uid = request.lucyAdmin?.session?.uid;
    const actor = admin?.id ?? "anonymous";
    const authorize = async (connections: string[]) => {
      if (!admin?.enabled || !uid || uid !== admin.account_uid || !connections.length) throw denied();
      const config = await loadAdminsConfig({ fresh: true });
      const account = config.admins.find(a => a.enabled && a.account_uid === uid && a.id === actor);
      if (!account || !connections.every(conn =>
        permitsTableDuty(account.preserved?.duty_grants, uid, tool, conn))) throw denied();
    };
    let auditId: number | undefined;
    let completed = false;
    try {
      auditId = await recordConfigChange({
        operation: tool, changeType: tool, actor, actorType: admin ? "ui_admin" : "anonymous",
        assetKind: "governance", source: "webui", targetId: request.params.conn,
        filePath: "governance/table", writeStatus: "pending", requestId: request.id
      });
      if (auditId === undefined) throw new Error("audit unavailable");
      await authorize([request.params.conn]);
      const args = toArgs(request, tool);
      const data = await dispatchPruning({
        actor: "webui:" + uid, projectRoot: await projectRoot(), authorize
      }, tool, args);
      completed = true;
      await updateConfigChangeStatus({ id: auditId, writeStatus: "committed",
        newSummary: { targetCount: 1, dryRun: "dryRun" in args && args.dryRun === true } });
      return reply.send({ ok: true, data });
    } catch (cause) {
      const error = safeError(cause);
      if (auditId !== undefined && !completed) {
        await updateConfigChangeStatus({ id: auditId, writeStatus: "failed", errorReason: error.code })
          .catch(() => undefined); // Leave the durable pending receipt in place on audit failure.
      }
      return reply.status(error.statusCode).send({
        ok: false, error: {
          code: error.code, message: error.message,
          ...(error.conflicts ? { conflicts: error.conflicts, detail: { conflicts: error.conflicts } } : {})
        }
      });
    }
  };
  app.get<{ Params: Params }>("/api/sources/:conn/:schema/:table/field-exposure", handle("gov_field_exposure_get"));
  app.put<{ Params: Params }>("/api/sources/:conn/:schema/:table/field-exposure", handle("gov_field_exposure_set"));
  app.post<{ Params: Params }>("/api/sources/:conn/:schema/:table/preview", handle("gov_table_preview"));
  app.post<{ Params: Params }>("/api/sources/:conn/:schema/:table/profile", handle("gov_table_profile"));
}
