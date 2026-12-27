import { recoverPage } from "./recovery-page.js";
import { createHash } from "node:crypto";
import { recordLedgerAppend } from "../proxy/audit-write-health.js";
import { consumeLedgerAdmitFailure, type AuditTestLedgerScope } from "../proxy/audit-test-faults.js";
import { appendSecurityEvent } from "./durable-append.js";
import type { SecurityStore } from "./store.js";
import type { SecurityEvent, SecurityEventInput, SecurityResult } from "./types.js";

/**
 * T07 / Spec §5.1 — durable response-release ledger.
 *
 * One MCP operation writes, in order, to `security_events` (security.sqlite,
 * WAL + synchronous=FULL):
 *   request_admitted → response_prepared → response_delivered | response_failed
 * `response_prepared` means "recorded and cleared to send"; it never claims the
 * client received anything. A process that dies in between leaves an operation
 * without a terminal event, which `recoverInterruptedOperations` closes as
 * `interrupted` at the next boot — it never invents `response_delivered`.
 *
 * Event payloads carry only method / tool name / status / size / digest. No
 * arguments, filter values, credentials or response content.
 */

export { RESPONSE_TERMINAL_PHASES } from "./recovery-page.js";

export type ReleaseOperationContext = {
  operationId: string;
  actor: string;
  actorType: string;
  /** Socket peer only; forwarded headers never reach the ledger. */
  networkInfo?: string;
  sessionFingerprint?: string;
  policyVersion?: string;
  contextVersion?: string;
  traceId?: string;
  /** JSON-RPC method, or the HTTP verb for non-RPC requests. */
  method: string;
  tool?: string;
};

export type PreparedResponseSummary = {
  status: number;
  bytes: number;
  sha256: string;
};

export type LedgerStoreProvider = () => Promise<SecurityResult<SecurityStore>>;

export function digestBody(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function describe(ctx: ReleaseOperationContext): Record<string, unknown> {
  return { method: ctx.method, ...(ctx.tool ? { tool: ctx.tool } : {}) };
}

export class ReleaseLedger {
  /** Production always uses the worker. An explicit provider is a test seam. */
  constructor(private readonly getStore?: LedgerStoreProvider) {}

  private async append(
    ctx: ReleaseOperationContext,
    phase: SecurityEvent["phase"],
    verdict: string,
    summary: Record<string, unknown>
  ): Promise<SecurityResult<SecurityEvent>> {
    const input: SecurityEventInput = {
      eventId: `${ctx.operationId}:${phase}`,
      operationId: ctx.operationId,
      phase,
      actor: ctx.actor,
      actorType: ctx.actorType,
      networkInfo: ctx.networkInfo,
      sessionFingerprint: ctx.sessionFingerprint,
      traceId: ctx.traceId,
      policyVersion: ctx.policyVersion,
      contextVersion: ctx.contextVersion,
      verdict,
      resultSummary: JSON.stringify(summary)
    };
    if (!this.getStore) return appendSecurityEvent(input);
    const store = await this.getStore();
    const result = store.ok ? store.value.appendEvent(input) : store;
    recordLedgerAppend(result.ok);
    return result;
  }

  /** Must succeed before any upstream work starts. */
  admit(ctx: ReleaseOperationContext, scope: AuditTestLedgerScope = "post"): Promise<SecurityResult<SecurityEvent>> {
    // REQ-0219 Wf — test-only fault point; inert unless the fault switch is on.
    if (consumeLedgerAdmitFailure(scope, ctx.operationId)) {
      return Promise.resolve({
        ok: false,
        code: "SECURITY_STORE_UNAVAILABLE",
        reason: "io_error",
        message: "audit test fault: ledger.admit"
      });
    }
    return this.append(ctx, "request_admitted", "admitted", describe(ctx));
  }

  /** Must succeed before the first byte of content is sent. */
  prepare(ctx: ReleaseOperationContext, response: PreparedResponseSummary): Promise<SecurityResult<SecurityEvent>> {
    return this.append(ctx, "response_prepared", response.status >= 400 ? "error" : "ok", {
      ...describe(ctx),
      status: response.status,
      bytes: response.bytes,
      sha256: response.sha256
    });
  }

  delivered(ctx: ReleaseOperationContext): Promise<SecurityResult<SecurityEvent>> {
    return this.append(ctx, "response_delivered", "delivered", describe(ctx));
  }

  /** `reason` is a fixed token (e.g. `response_too_large`), never free text from a payload. */
  failed(ctx: ReleaseOperationContext, reason: string): Promise<SecurityResult<SecurityEvent>> {
    return this.append(ctx, "response_failed", reason, { ...describe(ctx), reason });
  }
}

export type InterruptedRecoveryReport = {
  /** Operations closed as `interrupted` by this run. */
  interrupted: string[];
  /** Subset whose `response_prepared` was durable: content may or may not have reached the client. */
  preparedUnconfirmed: string[];
};

/**
 * Close operations a previous process left open. Call once at boot, before the
 * proxy listens — a live in-flight operation would otherwise be misclassified.
 * Idempotent: an already-closed operation is skipped.
 */
export async function recoverInterruptedOperations(
  store: SecurityStore
): Promise<SecurityResult<InterruptedRecoveryReport>> {
  const report: InterruptedRecoveryReport = { interrupted: [], preparedUnconfirmed: [] };
  const high = store.maxEventSeq();
  if (!high.ok) return high;
  let after = 0;
  for (;;) {
    const page = recoverPage(store, { phase: "request_admitted", through: high.value, after });
    if (!page.ok) return page;
    report.interrupted.push(...page.value.closed);
    report.preparedUnconfirmed.push(...page.value.prepared);
    if (page.value.done) return { ok: true, value: report };
    after = page.value.next;
  }
}
