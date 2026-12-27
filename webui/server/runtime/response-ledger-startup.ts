import { runWrite } from "../persistence/writer.js";
import type { RecoveryPage } from "../security/recovery-page.js";
import type { SecurityResult } from "../security/types.js";

type PageResult = { closed: number; prepared: number; skipped: number; next: number; done: boolean };

/** Freeze once before opening business ingress. A worker restart never performs a boot scan. */
export async function recoverProxyResponseLedger(): Promise<boolean> {
  try {
    const high = await runWrite<SecurityResult<number>>("security", "highWatermark", null, { recovery: true });
    if (!high.ok || !Number.isSafeInteger(high.value) || high.value < 0) throw Error();
    for (const phase of ["request_admitted", "received"] as const) {
      let after = 0;
      let closed = 0;
      let prepared = 0;
      for (;;) {
        const page: RecoveryPage = { phase, after, through: high.value };
        const result = await runWrite<SecurityResult<PageResult>>("security", "recover", page, { recovery: true });
        if (!result.ok) throw Error();
        const { value } = result;
        if (value.skipped !== 0 || !Number.isSafeInteger(value.next) || value.next > high.value ||
            value.next < after || (!value.done && value.next === after)) throw Error();
        closed += value.closed;
        prepared += value.prepared;
        if (value.done) break;
        after = value.next;
      }
      if (closed) console.warn("[lucy-audit] interrupted operations", { phase, closed, prepared });
    }
    return true;
  } catch {
    console.error("[lucy-audit] ledger recovery failed, business ingress blocked");
    return false;
  }
}

export async function recoverControlProjectionCursor(): Promise<void> {
  await import("../security/projector.js").then(p => p.recoverControlProjection());
}
