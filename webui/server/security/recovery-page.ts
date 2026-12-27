import type { SecurityStore } from "./store.js";
import type { SecurityEventInput, SecurityResult } from "./types.js";

export const RESPONSE_TERMINAL_PHASES = ["response_delivered", "response_failed", "interrupted"] as const;

export type RecoveryPage = {
  phase: "request_admitted" | "received";
  after: number;
  through: number;
};

export type RecoveryPageReport = {
  closed: string[];
  skipped: string[];
  prepared: string[];
  next: number;
  done: boolean;
};

/**
 * Boot-time only. Both scans use the same immutable upper bound. Advance by
 * start-event seq, including skipped rows, rather than OFFSET over a shrinking set.
 * Read and close under one writer reservation. Failure to confirm any row poisons
 * this page, and an earlier committed page can safely be scanned again.
 */
export function recoverPage(store: SecurityStore, page: RecoveryPage): SecurityResult<RecoveryPageReport> {
  return store.writeRecoveryPage((append) => {
    const open = store.listUnterminatedOperations(page.phase, RESPONSE_TERMINAL_PHASES, 500, page.after, page.through);
    if (!open.ok) return open;
    const report: RecoveryPageReport = {
      closed: [], skipped: [], prepared: [], next: page.after, done: open.value.length < 500
    };
    for (const item of open.value) {
      report.next = item.seq;
      const trail = store.listEventsByOperation(item.operationId);
      if (!trail.ok) return trail;
      const hasPhase = (phase: SecurityEventInput["phase"]) => trail.value.some(e => e.phase === phase);
      if (RESPONSE_TERMINAL_PHASES.some(hasPhase)) continue;
      if (page.phase === "received" && hasPhase("request_admitted")) {
        report.skipped.push(item.operationId);
        continue;
      }
      const prepared = hasPhase("response_prepared");
      const receipt = page.phase === "received";
      append({
        eventId: item.operationId + ":interrupted",
        operationId: item.operationId,
        phase: "interrupted",
        actor: receipt ? "lucy-recovery" : "recovery",
        actorType: "system",
        verdict: receipt ? "received_only" : prepared ? "prepared_unconfirmed" : "before_prepare",
        resultSummary: JSON.stringify(receipt
          ? { reason: "process_restart", stage: "received_only", prepared: false, ingress_event_id: item.eventId, received_seq: item.seq }
          : { reason: "process_restart", prepared })
      });
      report.closed.push(item.operationId);
      if (prepared) report.prepared.push(item.operationId);
    }
    return { ok: true, value: report };
  });
}
