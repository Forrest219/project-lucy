/**
 * P1-47 W1: off-thread inferred-turn write_slice + PASSIVE checkpoint.
 * Keeps better-sqlite3 sync I/O off the Fastify event loop so livez can answer.
 */
import { guardRecoveryJob } from "../recovery/guard-job.js";
import { closeWriter, runWrite } from "../persistence/writer.js";

export type RebuildTurnWrite = {
  id: string;
  inquiryNo: number;
  userId: string;
  startedAt: string;
  endedAt: string;
  callCount: number;
  businessCallCount: number;
  toolSummary: string;
  sourceSummary: string;
  questionSummary: string;
  confidence: string;
  evidenceJson: string;
  client: string | null;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
  accessLogIds: number[];
};

export type WriteSliceOffThreadResult = {
  written: number;
  writeMs: number;
  checkpointMs: number;
  busy: number;
  log: number;
  checkpointed: number;
};

export type RebuildStep =
  | { type: "progress"; status: "in_progress" | "complete"; userId: string; watermark: string }
  | { type: "backfill" }
  | { type: "allocate" | "delete_window"; turnIds: string[] }
  | { type: "write_slice"; turns: RebuildTurnWrite[] };

export type RebuildMarker = { status: string; watermark: string | null; updated_at: string } | null;
type Scope = { userId: string; watermark: string };

export async function rebuildStep<T = void>(dbPath: string, step: RebuildStep, scope: Scope): Promise<T> {
  return guardRecoveryJob("audit-rebuild", () => rebuildStepUnfrozen(dbPath, step, scope));
}

async function rebuildStepUnfrozen<T = void>(dbPath: string, step: RebuildStep, scope: Scope): Promise<T> {
  const key = "rebuild:" + scope.userId;
  // The first UPSERT can time out before the marker even exists. Snapshot its
  // preimage under the user lock, on the same ordered connection. A later
  // attempt cannot take a fresh snapshot while this key is fenced.
  const starting = step.type === "progress" && step.status === "in_progress";
  if (step.type === "progress" && (step.userId !== scope.userId || step.watermark !== scope.watermark)) {
    throw new Error("rebuild_scope_mismatch");
  }
  const prior = starting
    ? await runWrite<RebuildMarker>("audit", "audit.rebuildSnapshot", { dbPath, ...scope }, { key })
    : undefined;
  try {
    return await runWrite("audit", "audit.rebuild", { dbPath, step }, { key });
  } catch (error) {
    if ((error as { writeUnconfirmed?: boolean })?.writeUnconfirmed) {
      // The user lock covers the ordered read too. The abandoned pass is
      // never continued. Only a fresh full scan can finish an incomplete pass.
      await runWrite("audit", "audit.rebuildProof", { dbPath, ...scope, prior }, { key, recovery: true });
    }
    throw error;
  }
}

export function runDeleteWindowOffThread(dbPath: string, turnIds: string[], scope: Scope) {
  return rebuildStep<WriteSliceOffThreadResult>(dbPath, { type: "delete_window", turnIds }, scope);
}

export function runWriteSliceOffThread(dbPath: string, turns: RebuildTurnWrite[], scope: Scope) {
  return rebuildStep<WriteSliceOffThreadResult>(dbPath, { type: "write_slice", turns }, scope);
}

/** Explicit teardown for standalone maintenance and restart fixtures. */
export function closeRebuildWriteWorker() {
  return closeWriter("audit");
}
