import type { FastifyInstance } from "fastify";
import { parseCallMonitorRange } from "../../src/lib/callMonitorWindow.js";
import { readCallMonitorSnapshot } from "../proxy/audit.js";
import type { AdmitTicket } from "../runtime/process-drain.js";
import { trustedActorFromRequest } from "../security/request-actor.js";

export function registerCallMonitorRoutes(app: FastifyInstance) {
  app.get<{
    Querystring: { range?: string; hours?: string; slowMs?: string };
  }>("/api/ops/call-monitor", async (request, reply) => {
    const range = parseCallMonitorRange(request.query.range, request.query.hours);
    const slowMs = Math.max(
      parseInt(
        request.query.slowMs ?? String(process.env.LUCY_OBSERVABILITY_SLOW_MS ?? 30_000),
        10
      ) || 30_000,
      1
    );

    const controller = new AbortController();
    const ticket = (request as { lucyDrainTicket?: AdmitTicket }).lucyDrainTicket;
    const close = () => {
      if (reply.raw.writableFinished) return;
      controller.abort();
      // The default hook retires on finish, which a disconnect bypasses.
      void ticket?.retireWhenSettled();
    };
    reply.raw.once("close", close);
    if (reply.raw.destroyed) close();
    const observer = trustedActorFromRequest(request as never);
    const data = await readCallMonitorSnapshot({ range, slowMs, signal: controller.signal, ticket, observer });
    return { ok: true, data };
  });
}
