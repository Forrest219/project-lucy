import { releaseIdleYamlWorker } from "../yaml-parse-async.js";
import {
  MIB, RECONCILIATION_REVALIDATE_BUDGET_MS, tryReserveBackgroundHelper,
  type BackgroundHelperAdmission
} from "./reconciliation-memory-budget.js";

const reserve = (requireKnownLimit: boolean) => tryReserveBackgroundHelper("audit_trace_read", {
  helperBytes: 256 * MIB, requireKnownLimit
});

// No query has been dispatched. On container pressure only, retire unused
// parser memory once and re-sample the complete, unchanged reservation gate.
export async function reserveTraceReader(deadline: number, signal: AbortSignal): Promise<BackgroundHelperAdmission> {
  const first = await reserve(false);
  if (first.ok || first.reason !== "container_gate_exceeded" || signal.aborted) return first;
  const end = Math.min(deadline, performance.now() + RECONCILIATION_REVALIDATE_BUDGET_MS);
  const remaining = end - performance.now();
  if (remaining <= 0) return first;
  let expired = false;
  let cancel!: () => void;
  let timer: NodeJS.Timeout;
  const limit = new Promise<typeof first>(resolve => {
    cancel = () => { expired = true; resolve(first); };
    timer = setTimeout(cancel, remaining);
    signal.addEventListener("abort", cancel, { once: true });
  });
  const stopped = () => expired || signal.aborted || performance.now() >= end;
  const revalidate = async () => {
    if (!await releaseIdleYamlWorker() || stopped()) return first;
    // An unreadable limit here cannot prove that pressure has cleared.
    const next = await reserve(true);
    if (stopped()) {
      if (next.ok) next.release();
      return first;
    }
    return next;
  };
  try {
    const admission = await Promise.race([revalidate(), limit]);
    if (admission.ok) {
      console.info("[audit-trace-admission]", JSON.stringify({
        reason: "admitted_after_idle_parser_exit", previousUsage: first.snapshot?.usage
      }));
    }
    return admission;
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener("abort", cancel);
  }
}
