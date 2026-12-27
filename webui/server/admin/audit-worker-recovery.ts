import type { Worker } from "node:worker_threads";

/** Only the opt-in online path calls this. An audit DB override is not a
 * project root: use the same instance as the HTTP/proxy recovery barrier. */
export async function admitAuditTask(role: "audit-read" | "audit-index", projectRoot?: string) {
  try {
    const { beginRecoveryWrite } = await import("../recovery/write-freeze.js");
    let root = projectRoot;
    if (!root) {
      const { configuredProjectRoot, resolveProjectRoot } = await import("../project-read.js");
      root = configuredProjectRoot() ?? await resolveProjectRoot();
    }
    const release = await beginRecoveryWrite(root, role);
    if (!release) return null;
    return () => {
      try { release(); }
      catch { console.warn("[audit] recovery ticket retirement failed"); }
    };
  } catch {
    // No admission proof: never dispatch, even if coordination storage failed.
    return null;
  }
}

/** One ticket per posted job, never per idle thread. A reusable worker may
 * retire it on a reply sent after closing its handles. On timeout, abort,
 * crash or shutdown only the exit event proves that work has stopped. */
export function holdAuditTask(worker: Worker, release: () => void) {
  worker.once("exit", release);
  return () => {
    worker.off("exit", release);
    release();
  };
}
