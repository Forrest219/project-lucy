import { getAuditDb } from "../admin/audit.js";
import { getSecurityStore } from "../security/instance.js";
import { recoverInterruptedOperations } from "../security/ledger.js";
import { AUDIT_PROJECTOR_NAME, readTargetCursor } from "../security/projector.js";
import { recoverProjectionCursor } from "../security/recovery.js";

/** The process owning the MCP listener closes operations left by its predecessor. */
export async function recoverProxyResponseLedger(): Promise<void> {
  const store = await getSecurityStore();
  if (!store.ok) {
    console.error(`[lucy-audit] ledger recovery skipped: ${store.code}/${store.reason}`);
    return;
  }
  const interrupted = await recoverInterruptedOperations(store.value);
  if (!interrupted.ok) console.error(`[lucy-audit] interrupted-operation recovery failed: ${interrupted.code}`);
  else if (interrupted.value.interrupted.length > 0) {
    console.warn(
      `[lucy-audit] closed ${interrupted.value.interrupted.length} operation(s) as interrupted ` +
      `(${interrupted.value.preparedUnconfirmed.length} had a durable response_prepared)`
    );
  }
}

/** The control process owns the audit display projection and its cursor. */
export async function recoverControlProjectionCursor(): Promise<void> {
  const store = await getSecurityStore();
  if (!store.ok) return;
  try {
    const target = await getAuditDb();
    const cursor = await recoverProjectionCursor(store.value, AUDIT_PROJECTOR_NAME, () => readTargetCursor(target));
    if (!cursor.ok) console.error(`[lucy-audit] projection cursor recovery failed: ${cursor.code}`);
  } catch (error) {
    console.error("[lucy-audit] projection cursor recovery failed", error instanceof Error ? error.message : "unknown");
  }
}
