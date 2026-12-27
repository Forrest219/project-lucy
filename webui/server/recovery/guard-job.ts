import type { RecoveryWriterRole } from "./write-freeze.js";

/**
 * Hold a ticket in the process doing the work, not in a client waiting for
 * the response. An IPC timeout or a cancelled HTTP request is not completion.
 * On normal deployments do not load the coordinator or add a scheduling hop.
 */
export function guardRecoveryJob<T>(
  role: RecoveryWriterRole, job: () => Promise<T>, deferred?: () => T,
  root = process.env.KTX_PROJECT_ROOT
): Promise<T> {
  if (process.env.LUCY_RECOVERY_ONLINE !== "1") return job();
  return (async () => {
    if (!root) throw new Error("recovery_project_root_required");
    const { beginRecoveryWrite } = await import("./write-freeze.js");
    const release = await beginRecoveryWrite(root, role);
    if (!release) {
      if (deferred) return deferred();
      throw new Error("recovery_write_deferred");
    }
    try { return await job(); }
    finally { release(); }
  })();
}
