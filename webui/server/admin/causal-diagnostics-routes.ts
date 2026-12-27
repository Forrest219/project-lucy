/**
 * REQ-0141 SC-06 / RSR-06 — Admin-only read route for the persistent causal diagnostic ring.
 *
 * Exposes `GET /api/admin/diagnostics/causal` with optional filters (`kind`, `faultDomain`,
 * `operationId`, `requestId`, `reloadId`, `processRunId`, `sinceMs`, `limit`).
 * Non-admin / unauthenticated callers are denied (401/403).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { trustedActorFromRequest, type TrustedActor } from "../security/request-actor.js";
import {
  readCausalDiagnostics,
  type CausalDiagnosticKind,
  type CausalFaultDomain
} from "../runtime/causal-diagnostics.js";

const VALID_KINDS = new Set<CausalDiagnosticKind>([
  "role_save",
  "ktx_reload",
  "watchdog_event",
  "display_degraded",
  "probe_congestion",
  "policy_compile",
  "process_exit",
  "unclean_exit_detected",
  "event_loop_stall",
]);

const VALID_DOMAINS = new Set<CausalFaultDomain>([
  "local_congestion",
  "upstream",
  "display",
  "role_save",
  "watcher",
  "uncertain"
]);

type CausalDiagnosticsQuerystring = {
  kind?: string;
  faultDomain?: string;
  operationId?: string;
  requestId?: string;
  reloadId?: string;
  processRunId?: string;
  sinceMs?: string;
  limit?: string;
};

export function isCausalDiagnosticsAdmin(actor: TrustedActor): boolean {
  return actor.role === "owner" || actor.role === "operator";
}

export function registerCausalDiagnosticsRoutes(app: FastifyInstance): void {
  app.get<{ Querystring: CausalDiagnosticsQuerystring }>(
    "/api/admin/diagnostics/causal",
    async (request: FastifyRequest<{ Querystring: CausalDiagnosticsQuerystring }>, reply: FastifyReply) => {
      let actor: TrustedActor;
      try {
        actor = trustedActorFromRequest(request);
      } catch {
        return reply.status(401).send({
          ok: false,
          error: { code: "AUTH_REQUIRED", message: "需要管理员登录。" }
        });
      }
      if (!isCausalDiagnosticsAdmin(actor)) {
        return reply.status(403).send({
          ok: false,
          error: { code: "FORBIDDEN", message: "仅管理员可读取因果诊断记录。" }
        });
      }

      const q = request.query ?? {};
      const kind = q.kind && VALID_KINDS.has(q.kind as CausalDiagnosticKind)
        ? (q.kind as CausalDiagnosticKind)
        : undefined;
      const faultDomain = q.faultDomain && VALID_DOMAINS.has(q.faultDomain as CausalFaultDomain)
        ? (q.faultDomain as CausalFaultDomain)
        : undefined;
      const sinceMs = q.sinceMs !== undefined && Number.isFinite(Number(q.sinceMs))
        ? Number(q.sinceMs)
        : undefined;
      const limit = q.limit !== undefined && Number.isFinite(Number(q.limit))
        ? Number(q.limit)
        : undefined;

      const data = await readCausalDiagnostics({
        kind,
        faultDomain,
        operationId: q.operationId?.trim() || undefined,
        requestId: q.requestId?.trim() || undefined,
        reloadId: q.reloadId?.trim() || undefined,
        processRunId: q.processRunId?.trim() || undefined,
        sinceMs,
        limit
      });
      return reply.send({ ok: true, data });
    }
  );
}
