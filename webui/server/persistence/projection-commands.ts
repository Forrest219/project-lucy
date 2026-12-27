import { lstat } from "node:fs/promises";
import { closeProjectionSource, fileIdentity, getProjectionSource, readSequence } from "./projection-source.js";
import { closeAuditDb, configureAuditWriter, getAuditDatabase, resolveAuditDbFilePath } from "../proxy/audit.js";
import { setLedgerSeqResolver } from "../proxy/audit-reconcile.js";
import { projectInWorker } from "../security/projector.js";
import {
  purgeTraceEvidence, recordMcpToolsCall, traceTransaction, writeTraceEvent, writeEvidenceEvents,
  type PurgeTraceEvidenceOptions, type RecordMcpToolsCallInput, type TraceBundle
} from "../trace/evidence.js";

let targetIdentity: string | undefined;

export async function execute(kind: string, payload: unknown, root: string, remainingMs: number): Promise<unknown> {
  const started = performance.now();
  const store = await getProjectionSource(root).catch(() => undefined);
  const left = remainingMs - (performance.now() - started);
  if (left <= 0) throw new Error("projection_writer_deadline");
  configureAuditWriter(() => readSequence(root), left);
  setLedgerSeqResolver(async () => readSequence(root));
  const db = await getAuditDatabase();
  const remaining = Math.floor(remainingMs - (performance.now() - started));
  if (remaining <= 0) throw new Error("projection_writer_deadline");
  db.pragma(`busy_timeout = ${remaining}`);
  if (db.name !== resolveAuditDbFilePath(root)) throw new Error("projection_target_path");
  const identity = await fileIdentity(db.name);
  if (targetIdentity && targetIdentity !== identity) throw new Error("projection_target_changed");
  targetIdentity = identity;
  switch (kind) {
    case "projection.status":
    case "projection.slice": {
      if (!store) throw new Error("projection_unverified_source");
      const pair = payload as { source?: string; target?: string };
      if (pair.target !== undefined && (pair.target !== db.name || pair.source !== store.databasePath)) {
        throw new Error("projection_pair_mismatch");
      }
      if ((await lstat(db.name)).dev !== (await lstat(store.databasePath)).dev) throw new Error("projection_different_volume");
      return projectInWorker(store, db, kind === "projection.slice");
    }
    case "trace.mcp":
      return recordMcpToolsCall(db, payload as RecordMcpToolsCallInput);
    case "trace.bundle": {
      const { event, refs } = payload as TraceBundle;
      return traceTransaction(db, () => {
        const traceEventId = event && writeTraceEvent(db, event);
        return writeEvidenceEvents(db, refs.map(ref => ({ ...ref, traceEventId: traceEventId ?? ref.traceEventId })));
      });
    }
    case "trace.gate": {
      const { recordAccessGovernanceGateEvent } = await import("../access-governance-gate.js");
      return traceTransaction(db, () => recordAccessGovernanceGateEvent({
        ...payload as Parameters<typeof recordAccessGovernanceGateEvent>[0], database: db
      }));
    }
    case "trace.purge":
      return purgeTraceEvidence(db, payload as PurgeTraceEvidenceOptions);
    default:
      throw new Error("unknown_projection_command");
  }
}

export async function close(): Promise<void> {
  closeProjectionSource();
  targetIdentity = undefined;
  await closeAuditDb();
}
