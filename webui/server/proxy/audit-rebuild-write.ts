/**
 * P1-47 W1: off-thread inferred-turn write_slice + PASSIVE checkpoint.
 * Keeps better-sqlite3 sync I/O off the Fastify event loop so livez can answer.
 */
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

export function rebuildStep<T = void>(dbPath: string, step: RebuildStep): Promise<T> {
  return runWrite("audit", "audit.rebuild", { dbPath, step });
}

export function runDeleteWindowOffThread(dbPath: string, turnIds: string[]) {
  return rebuildStep<WriteSliceOffThreadResult>(dbPath, { type: "delete_window", turnIds });
}

export function runWriteSliceOffThread(dbPath: string, turns: RebuildTurnWrite[]) {
  return rebuildStep<WriteSliceOffThreadResult>(dbPath, { type: "write_slice", turns });
}

/** Explicit teardown for standalone maintenance and restart fixtures. */
export function closeRebuildWriteWorker() {
  return closeWriter("audit");
}
