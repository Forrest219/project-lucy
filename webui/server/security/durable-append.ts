import { runWrite } from "../persistence/writer.js";
import { recordLedgerAppend } from "../proxy/audit-write-health.js";
import type { SecurityEvent, SecurityEventInput, SecurityResult } from "./types.js";

type Outcome = SecurityResult<SecurityEvent>;

async function reconcile(input: SecurityEventInput): Promise<void> {
  // Ordered behind the old command (or its worker exit fence). A lost ACK
  // never makes the original caller eligible to dispatch or release content.
  try {
    const proof = await runWrite<SecurityResult<SecurityEvent | null>>("security", "confirm", input,
      { key: input.eventId, recovery: true });
    if (proof.ok && proof.value) {
      recordLedgerAppend(true);
      return;
    }
  } catch {
    // Remain unconfirmed. No business replay and no second append.
  }
  recordLedgerAppend(false);
  console.error("[lucy-audit] security event unconfirmed", input.phase);
}

export async function appendSecurityEvent(input: SecurityEventInput): Promise<Outcome> {
  try {
    const result = await runWrite<Outcome>("security", "append", input, { key: input.eventId });
    recordLedgerAppend(result.ok);
    return result;
  } catch (error) {
    recordLedgerAppend(false);
    if ((error as { writeUnconfirmed?: boolean })?.writeUnconfirmed) void reconcile(input);
    return {
      ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "security commit unavailable"
    };
  }
}

export async function readLedgerWatermark(): Promise<SecurityResult<number>> {
  try {
    return await runWrite<SecurityResult<number>>("security", "highWatermark", null);
  } catch {
    return { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "ledger watermark unavailable" };
  }
}

export async function readSecuritySqliteStatus(): Promise<SecurityResult<{ journalMode: string | null; synchronous: number | null }>> {
  try {
    return await runWrite("security", "sqliteStatus", null);
  } catch {
    return { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "security sqlite status unavailable" };
  }
}
