/**
 * REQ-0219 IOR-07 — test-only control surface for ingress reconciliation and
 * metadata-only backfill.
 *
 * Mounted by `index.ts` only when `LUCY_AUDIT_TEST_FAULTS=1`; with the switch off
 * (production default) no route exists. Same admin check as the fault matrix.
 * There is no product scheduler for `runIngressReconcileWindow` yet, so UAT
 * drives one window explicitly:
 *
 *   POST /api/admin/audit/test-faults/reconcile
 *     { windowStartMs?, nowMs?, liveOperationIds? }
 *     Reads the HTTP ingress ledger for the hour containing `windowStartMs`
 *     (default: the hour before `nowMs`), reconciles it against the access-log
 *     and operation projections, persists the summary and returns it.
 *     `nowMs` overrides the settle clock only (default `Date.now()`), so a UAT
 *     run need not wait out the 15-minute grace; the diff itself is real.
 *
 *   POST /api/admin/audit/test-faults/backfill
 *     { operationIds?: string[], windowStartMs? }
 *     Inserts a ledger-known-fields-only access-log row (`reconstructed_from_ledger`,
 *     no direct-write observation) through `insertReconstructedIngressRow`.
 *     With only `windowStartMs`, backfills that window's persisted missing keys.
 */

import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getAuditDb } from "../audit.js";
import {
  INGRESS_RECONCILE_WINDOW_MS,
  INGRESS_RETENTION_MS,
  ingressReconcileWindowStart,
  insertReconstructedIngressRow,
  readIngressLedgerWindow,
  readIngressReconcileWindow,
  runIngressReconcileWindow,
  type IngressReconcileSummary
} from "../../proxy/ingress-reconcile.js";
import { AUDIT_TEST_FAULTS_ENV } from "../../proxy/audit-test-faults.js";
import { getSecurityStore } from "../../security/instance.js";
import { ensureProjectionSchema } from "../../security/projector.js";
import { trustedActorFromRequest } from "../../security/request-actor.js";
import type { SecurityStore } from "../../security/store.js";

export const AUDIT_TEST_RECONCILE_ROUTE = "/api/admin/audit/test-faults/reconcile";
export const AUDIT_TEST_BACKFILL_ROUTE = "/api/admin/audit/test-faults/backfill";

const MAX_BACKFILL_KEYS = 200;

type ReconcileBody = { windowStartMs?: unknown; nowMs?: unknown; liveOperationIds?: unknown };
type BackfillBody = { operationIds?: unknown; windowStartMs?: unknown };

export type TestReconcileOutcome =
  | { ok: true; summary: IngressReconcileSummary; nowMs: number; nowMsOverridden: boolean }
  | { ok: false; code: string; reason: string };

export type TestBackfillItem = { operationId: string; inserted: boolean; reason?: string };

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

/** Reconcile one hourly window; pure orchestration over the store + audit database. */
export async function reconcileWindowForTest(
  database: Database.Database,
  store: SecurityStore,
  input: { windowStartMs?: number; nowMs?: number; liveOperationIds?: ReadonlyArray<string> }
): Promise<TestReconcileOutcome> {
  const nowMs = input.nowMs ?? Date.now();
  const windowStartMs = ingressReconcileWindowStart(input.windowStartMs ?? nowMs - INGRESS_RECONCILE_WINDOW_MS);
  const windowEndMs = windowStartMs + INGRESS_RECONCILE_WINDOW_MS;
  const previous = readIngressReconcileWindow(database, windowStartMs);
  const read = await readIngressLedgerWindow(store, windowStartMs, windowEndMs, { resume: previous?.resume });
  const common = {
    windowStartMs,
    windowEndMs,
    nowMs,
    retentionCutoffMs: nowMs - INGRESS_RETENTION_MS,
    liveOperationIds: new Set(input.liveOperationIds ?? [])
  };
  if (read.ok) {
    const summary = await runIngressReconcileWindow(database, {
      ...common,
      ledgerEntries: read.value.entries,
      windowMaxLedgerSeq: read.value.maxLedgerSeq
    });
    return { ok: true, summary, nowMs, nowMsOverridden: input.nowMs !== undefined };
  }
  if (read.reason === "read_budget_exceeded" && read.resume) {
    const summary = await runIngressReconcileWindow(database, {
      ...common,
      ledgerEntries: [],
      windowMaxLedgerSeq: read.resume.maxLedgerSeq,
      readBudgetExceeded: true,
      resume: read.resume
    });
    return { ok: true, summary, nowMs, nowMsOverridden: input.nowMs !== undefined };
  }
  return { ok: false, code: "LEDGER_READ_FAILED", reason: read.reason };
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Backfill access-log rows from ledger-known fields only. */
export async function backfillOperationsForTest(
  database: Database.Database,
  store: SecurityStore,
  operationIds: ReadonlyArray<string>
): Promise<TestBackfillItem[]> {
  const items: TestBackfillItem[] = [];
  for (const operationId of operationIds.slice(0, MAX_BACKFILL_KEYS)) {
    const events = store.listEventsByOperation(operationId);
    if (!events.ok) {
      items.push({ operationId, inserted: false, reason: `ledger_read_failed:${events.reason}` });
      continue;
    }
    const received = events.value.find((event) => event.phase === "received");
    if (!received) {
      items.push({ operationId, inserted: false, reason: "ledger_received_event_not_found" });
      continue;
    }
    const summary = parseJsonObject(received.resultSummary);
    const inserted = await insertReconstructedIngressRow(database, {
      operationId,
      receivedAt: received.createdAt,
      actor: received.actor,
      endpointId: typeof summary.endpoint_id === "string" ? summary.endpoint_id : received.endpointId ?? undefined,
      attemptId: typeof summary.attempt_id === "string" ? summary.attempt_id : undefined
    });
    items.push(inserted ? { operationId, inserted } : { operationId, inserted, reason: "access_row_already_exists" });
  }
  return items;
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
  try {
    trustedActorFromRequest(request);
    return true;
  } catch {
    reply.code(401);
    return false;
  }
}

/** True only when `LUCY_AUDIT_TEST_FAULTS=1`. */
export function auditTestReconcileRouteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[AUDIT_TEST_FAULTS_ENV] === "1";
}

export function registerAuditTestReconcileRoutes(app: FastifyInstance, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!auditTestReconcileRouteEnabled(env)) return false;

  app.post<{ Body: ReconcileBody }>(AUDIT_TEST_RECONCILE_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    const store = await getSecurityStore();
    if (!store.ok) {
      reply.code(503);
      return { ok: false, error: { code: store.code, reason: store.reason } };
    }
    const body = request.body ?? {};
    const database = await getAuditDb();
    ensureProjectionSchema(database);
    const outcome = await reconcileWindowForTest(database, store.value, {
      windowStartMs: finiteNumber(body.windowStartMs),
      nowMs: finiteNumber(body.nowMs),
      liveOperationIds: stringList(body.liveOperationIds)
    });
    if (!outcome.ok) {
      reply.code(500);
      return { ok: false, error: { code: outcome.code, reason: outcome.reason } };
    }
    return { ok: true, data: { summary: outcome.summary, nowMs: outcome.nowMs, nowMsOverridden: outcome.nowMsOverridden } };
  });

  app.post<{ Body: BackfillBody }>(AUDIT_TEST_BACKFILL_ROUTE, async (request, reply) => {
    if (!requireAdmin(request, reply)) return { ok: false, error: { code: "ADMIN_REQUIRED" } };
    const store = await getSecurityStore();
    if (!store.ok) {
      reply.code(503);
      return { ok: false, error: { code: store.code, reason: store.reason } };
    }
    const database = await getAuditDb();
    const body = request.body ?? {};
    let operationIds = stringList(body.operationIds);
    const windowStartMs = finiteNumber(body.windowStartMs);
    if (!operationIds && windowStartMs !== undefined) {
      operationIds = readIngressReconcileWindow(database, ingressReconcileWindowStart(windowStartMs))?.missingKeys ?? [];
    }
    if (!operationIds) {
      reply.code(400);
      return { ok: false, error: { code: "BACKFILL_TARGET_REQUIRED" } };
    }
    return { ok: true, data: { items: await backfillOperationsForTest(database, store.value, operationIds) } };
  });

  return true;
}
