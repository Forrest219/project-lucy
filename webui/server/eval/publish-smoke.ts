/**
 * REQ-030-025 D5 / D10 / D12 / D13 / D14 / O3 — post-publish advisory smoke.
 *
 * Contract:
 *   - The server maps the publish impact to real Eval domain ids
 *     (`mapImpactToEvalDomains`); an empty mapping enqueues NOTHING (never
 *     domain "all").
 *   - Only runnable cases (`selectRunnable`: review_status missing or active)
 *     enter smoke. `needs_review` cases are excluded.
 *   - If the runnable set is empty, an audit event
 *     `skipped_empty_active_set` is recorded and no run is created — a 0/0
 *     result is NEVER recorded as PASS.
 *   - Every enqueued run writes `eval_run.trigger = 'publish_smoke'`.
 *   - Smoke is advisory: enqueue failures or FAIL results NEVER roll back a
 *     publish; this helper never throws to the publish caller.
 */

import { randomUUID } from "node:crypto";
import { dailySqlite } from "../runtime/daily-writer.js";
import { getEvalDb } from "./db.js";
import { listCases, type EvalCase } from "./cases.js";
import { mapImpactToEvalDomains, isEvalDomainId, type EvalDomainId } from "./domain-mapping.js";
import { selectRunnable } from "./selection.js";
import { spawnEvalRun } from "./runner.js";
import type { PublishImpactLike } from "./domain-mapping.js";

export const PUBLISH_SMOKE_TRIGGER = "publish_smoke" as const;

export type PublishSmokeEventStatus =
  | "skipped_empty_active_set"
  | "enqueued"
  | "enqueue_failed";

export type PublishSmokeAuditEvent = {
  domain: string;
  trigger: typeof PUBLISH_SMOKE_TRIGGER;
  status: PublishSmokeEventStatus;
  detail?: Record<string, unknown>;
};

export type PublishSmokeEnqueueInput = {
  projectRoot: string;
  domain: EvalDomainId;
  caseIds: string[];
  ktxMcpUrl: string;
  triggerReason?: string;
  triggeredBy: string;
};

export type PublishSmokeEnqueue = (input: PublishSmokeEnqueueInput) => Promise<number>;

export type PublishSmokeResult = {
  domains: EvalDomainId[];
  enqueued: Array<{ domain: EvalDomainId; runId: number; caseIds: string[] }>;
  skipped: Array<{ domain: EvalDomainId; reason: "skipped_empty_active_set"; totalCases: number }>;
  failed: Array<{ domain: EvalDomainId; error: string }>;
};

export type EnqueuePublishSmokeOptions = {
  projectRoot: string;
  impact?: PublishImpactLike | Array<string | Record<string, unknown>> | null;
  domains?: string[];
  ktxMcpUrl?: string;
  triggerReason?: string;
  triggeredBy?: string;
  casesLoader?: (projectRoot: string, domain: string) => Promise<EvalCase[]>;
  enqueue?: PublishSmokeEnqueue;
  recordEvent?: (event: PublishSmokeAuditEvent) => Promise<void> | void;
};

export async function recordPublishSmokeEvent(event: PublishSmokeAuditEvent): Promise<void> {
  try {
    const db = await getEvalDb();
    await dailySqlite(db, "eval-smoke-event", () => db.prepare(`
      INSERT INTO eval_publish_smoke_event (id, created_at, domain, trigger, status, detail_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      new Date().toISOString(),
      event.domain,
      event.trigger,
      event.status,
      event.detail ? JSON.stringify(event.detail) : null
    ));
  } catch {
    // Audit persistence must never make a publish fail.
  }
}

export async function listPublishSmokeEvents(domain?: string): Promise<
  Array<{ id: string; created_at: string; domain: string; trigger: string; status: string; detail: unknown }>
> {
  const db = await getEvalDb();
  const rows = domain
    ? db.prepare("SELECT * FROM eval_publish_smoke_event WHERE domain = ? ORDER BY created_at ASC").all(domain)
    : db.prepare("SELECT * FROM eval_publish_smoke_event ORDER BY created_at ASC").all();
  return (rows as Array<{
    id: string;
    created_at: string;
    domain: string;
    trigger: string;
    status: string;
    detail_json: string | null;
  }>).map((row) => ({
    id: row.id,
    created_at: row.created_at,
    domain: row.domain,
    trigger: row.trigger,
    status: row.status,
    detail: row.detail_json ? JSON.parse(row.detail_json) : null
  }));
}

function resolveDomains(options: EnqueuePublishSmokeOptions): EvalDomainId[] {
  if (Array.isArray(options.domains)) {
    // Never accept a raw table name or "all" as a domain.
    const valid = options.domains.filter((domain): domain is EvalDomainId => isEvalDomainId(domain));
    return [...new Set(valid)].sort(
      (a, b) => ["pl", "cash", "asset", "token", "gpu"].indexOf(a) - ["pl", "cash", "asset", "token", "gpu"].indexOf(b)
    );
  }
  return mapImpactToEvalDomains(options.impact ?? null);
}

const defaultEnqueue: PublishSmokeEnqueue = async (input) => {
  return spawnEvalRun(
    input.projectRoot,
    input.domain,
    { mode: "ids", ids: input.caseIds },
    input.ktxMcpUrl,
    input.triggerReason,
    input.triggeredBy,
    { trigger: PUBLISH_SMOKE_TRIGGER }
  );
};

/**
 * Enqueues advisory publish smoke for every mapped domain that has a non-empty
 * runnable case set. Always resolves; never throws.
 */
export async function enqueuePublishSmoke(options: EnqueuePublishSmokeOptions): Promise<PublishSmokeResult> {
  const domains = resolveDomains(options);
  const result: PublishSmokeResult = { domains, enqueued: [], skipped: [], failed: [] };
  if (domains.length === 0) return result;

  const loadCases = options.casesLoader ?? ((root: string, domain: string) => listCases(root, domain));
  const enqueue = options.enqueue ?? defaultEnqueue;
  const record = options.recordEvent ?? recordPublishSmokeEvent;
  const ktxMcpUrl = options.ktxMcpUrl ?? "http://localhost:7878/mcp";
  const triggeredBy = options.triggeredBy ?? "publish_smoke";
  const triggerReason = options.triggerReason ?? "post-publish advisory smoke";

  for (const domain of domains) {
    let cases: EvalCase[] = [];
    let loadError: string | null = null;
    try {
      cases = await loadCases(options.projectRoot, domain);
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      cases = [];
    }
    const runnable = selectRunnable(cases);
    if (runnable.length === 0) {
      await Promise.resolve(record({
        domain,
        trigger: PUBLISH_SMOKE_TRIGGER,
        status: "skipped_empty_active_set",
        detail: {
          totalCases: cases.length,
          ...(loadError ? { loadError } : {})
        }
      })).catch(() => undefined);
      result.skipped.push({ domain, reason: "skipped_empty_active_set", totalCases: cases.length });
      continue;
    }
    const caseIds = runnable.map((item) => item.id);
    try {
      const runId = await enqueue({
        projectRoot: options.projectRoot,
        domain,
        caseIds,
        ktxMcpUrl,
        triggerReason,
        triggeredBy
      });
      await Promise.resolve(record({
        domain,
        trigger: PUBLISH_SMOKE_TRIGGER,
        status: "enqueued",
        detail: { runId, caseCount: caseIds.length, totalCases: cases.length }
      })).catch(() => undefined);
      result.enqueued.push({ domain, runId, caseIds });
    } catch (error) {
      // Advisory by contract: never propagate to the publish caller.
      const message = error instanceof Error ? error.message : String(error);
      await Promise.resolve(record({
        domain,
        trigger: PUBLISH_SMOKE_TRIGGER,
        status: "enqueue_failed",
        detail: { error: message }
      })).catch(() => undefined);
      result.failed.push({ domain, error: message });
    }
  }

  return result;
}
