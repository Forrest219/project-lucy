/**
 * REQ-0219 Wf — admin-only control surface for the test fault matrix.
 *
 * Registered by `index.ts` only when `LUCY_AUDIT_TEST_FAULTS=1`; with the switch
 * off (the production default) no route exists at all. `NODE_ENV=test` alone
 * does not mount it — in-process tests use `configureAuditTestFaultsForTests`.
 *
 *   GET    /api/admin/audit/test-faults   remaining counters + injected faults
 *   PUT    /api/admin/audit/test-faults   replace the configuration (JSON body)
 *   DELETE /api/admin/audit/test-faults   clear configuration and event log
 *                                         (`?writeHealth=1` also empties the in-memory 15-minute write-health
 *                                         ring so a run is not judged against earlier injections)
 *
 * Reconcile / backfill controls live in `audit-test-reconcile.ts` (same switch).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  auditTestFaultsEnabled,
  configureAuditTestFaultsForTests,
  normalizeAuditTestFaultConfig,
  readAuditTestFaultState,
  releaseAuditTestStopPoint,
  resetAuditTestFaultsForTests,
  AUDIT_TEST_FAULTS_ENV
} from "../../proxy/audit-test-faults.js";
import { resetAuditRecentFailuresForTests } from "../../proxy/audit-write-health.js";
import { trustedActorFromRequest } from "../../security/request-actor.js";

export const AUDIT_TEST_FAULTS_ROUTE = "/api/admin/audit/test-faults";
export const AUDIT_TEST_FAULTS_RELEASE_ROUTE = "/api/admin/audit/test-faults/release";

function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
  try {
    trustedActorFromRequest(request);
    return true;
  } catch {
    reply.code(401);
    return false;
  }
}

/** True only when `LUCY_AUDIT_TEST_FAULTS=1` (not merely `NODE_ENV=test`). */
export function auditTestFaultRouteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[AUDIT_TEST_FAULTS_ENV] === "1";
}

export function registerAuditTestFaultRoutes(app: FastifyInstance, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!auditTestFaultRouteEnabled(env)) return false;

  app.get(AUDIT_TEST_FAULTS_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    return { ok: true, ...readAuditTestFaultState() };
  });

  app.put(AUDIT_TEST_FAULTS_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    if (!auditTestFaultsEnabled(env) || !configureAuditTestFaultsForTests(normalizeAuditTestFaultConfig(request.body), env)) {
      reply.code(404);
      return { ok: false, error: { code: "TEST_FAULTS_DISABLED" } };
    }
    return { ok: true, ...readAuditTestFaultState() };
  });

  app.delete<{ Querystring: { writeHealth?: string } }>(AUDIT_TEST_FAULTS_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    resetAuditTestFaultsForTests();
    if (request.query?.writeHealth === "1") resetAuditRecentFailuresForTests();
    return { ok: true, ...readAuditTestFaultState() };
  });

  app.post<{ Body: { operationId?: string } }>(AUDIT_TEST_FAULTS_RELEASE_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    const operationId = typeof request.body?.operationId === "string" ? request.body.operationId : undefined;
    return { ok: true, released: releaseAuditTestStopPoint(operationId), ...readAuditTestFaultState() };
  });

  return true;
}
