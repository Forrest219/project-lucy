import {
  MIB, readContainerMemoryLimitBytes, readContainerMemoryUsageBytes, reconciliationReservedBytes
} from "./reconciliation-memory-budget.js";

// Allow the normal 30s dashboard poll to reuse its worker. After that,
// retaining both idle readers must not crowd out the next two 256 MiB jobs.
// This is a reclamation hint only. Every new job still needs its usual gate.
async function underPressure(): Promise<boolean> {
  const limit = await readContainerMemoryLimitBytes();
  if (!limit) return false;
  const usage = await readContainerMemoryUsageBytes(limit);
  return usage !== null && usage + reconciliationReservedBytes() + 512 * MIB > Math.floor(limit * 0.75);
}

export function scheduleIdleReadWorker(
  reclaim: () => void,
  pressure: () => Promise<boolean> = underPressure
): () => void {
  let cancelled = false;
  function release() {
    if (cancelled) return;
    cancel();
    reclaim();
  }
  const expiry = setTimeout(release, 180_000);
  const check = setTimeout(() => {
    void pressure().then(high => { if (high) release(); }, () => { /* keep normal expiry */ });
  }, 35_000);
  function cancel() {
    cancelled = true;
    clearTimeout(expiry);
    clearTimeout(check);
  }
  expiry.unref();
  check.unref();
  return cancel;
}
