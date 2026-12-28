import { randomUUID } from "node:crypto";

const RUNTIME_RUN_ID = `run_${randomUUID()}`;

/** Identifies this process lifetime for restart/orphan reconciliation. */
export function currentRuntimeRunId(): string {
  return RUNTIME_RUN_ID;
}
