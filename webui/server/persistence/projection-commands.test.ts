import Database from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openSecurityStore, type SecurityStore } from "../security/store.js";
import { AUDIT_PROJECTOR_NAME, type ProjectionReply } from "../security/projector.js";
import { recordMcpToolsCall, purgeTraceEvidence } from "../trace/evidence.js";
import { closeProjectionSource, getProjectionSource } from "./projection-source.js";
import { closeWriter, runWrite } from "./writer.js";

let root: string;
let store: SecurityStore;
let target: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-projection-worker-"));
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  target = path.join(root, ".ktx-ui", "audit.sqlite");
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_AUDIT_DB", target);
  const opened = openSecurityStore(root);
  if (!opened.ok) throw new Error("fixture_unavailable");
  store = opened.value;
});

afterEach(async () => {
  await closeWriter("audit");
  closeProjectionSource();
  store.close();
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true });
});

it("never creates a missing source and reuses only a query-only connection", async () => {
  await expect(getProjectionSource(path.join(root, "absent"))).rejects.toThrow();
  const source = await getProjectionSource(root);
  expect(await getProjectionSource(root)).toBe(source);
  expect(source.database.readonly).toBe(true);
  expect(() => source.database.exec("DELETE FROM projection_cursors")).toThrow();
});

it("requires a proven prefix on reconnect, and the audit thread cannot advance the mirror", async () => {
  const project = () => runWrite<ProjectionReply>("audit", "projection.slice", {});
  for (const id of ["one", "two"]) {
    expect(store.appendEvent({ operationId: id, eventId: id, actor: "test", actorType: "agent", phase: "prepare" }).ok).toBe(true);
  }
  expect(await project()).toMatchObject({ projected: 2, status: { cursor: 2, complete: true } });
  expect(store.getProjectionCursor(AUDIT_PROJECTOR_NAME)).toEqual({ ok: true, value: 0 });
  await closeWriter("audit");
  const db = new Database(target);
  try {
    db.prepare("DELETE FROM security_operation_projection WHERE operation_id = ?").run("one");
  } finally {
    db.close();
  }
  expect(await project()).toMatchObject({ projected: 0, status: { complete: false, reason: "projection_failed" } });
});

it("replays from the proven target when the mirror is ahead, then verifies in pages on reconnect", async () => {
  const project = () => runWrite<ProjectionReply>("audit", "projection.slice", {});
  store.database.transaction(() => {
    for (let n = 0; n < 501; n++) {
      const id = String(n);
      const result = store.appendEvent({ operationId: id, eventId: id, actor: "test", actorType: "agent", phase: "prepare" });
      if (!result.ok) throw new Error("fixture_append_failed");
    }
  })();
  expect(store.advanceProjectionCursor(AUDIT_PROJECTOR_NAME, 501).ok).toBe(true);
  for (const cursor of [120, 240, 360, 480, 501]) {
    expect(await project()).toMatchObject({ status: { cursor, complete: cursor === 501 }, mirror: 501 });
  }
  await closeWriter("audit");
  expect(await project()).toMatchObject({ verifying: true, status: { complete: false } });
  expect(await project()).toMatchObject({ projected: 0, status: { cursor: 501, complete: true } });
  const db = new Database(target);
  try {
    db.prepare("UPDATE security_operation_projection SET actor = ? WHERE operation_id = ?").run("other", "3");
  } finally {
    db.close();
  }
  expect(await project()).toMatchObject({ projected: 0, status: { complete: false, reason: "projection_failed" } });
});

it("returns committed row IDs, then routes protected cleanup through the same writer", async () => {
  const input = {
    traceId: "trace-a", spanId: "span-a", actorId: "agent", toolName: "tool",
    startedAt: "2020-01-01T00:00:00Z", endedAt: "2020-01-01T00:00:01Z", status: "ok" as const,
    policyDecision: { allowed: true, source: "access_policy" as const, toolName: "tool" }
  };
  const { callEventId, policyEventId } = await recordMcpToolsCall(null, input);
  const db = new Database(target, { readonly: true });
  try {
    expect(db.prepare("SELECT id FROM trace_events ORDER BY id").pluck().all()).toEqual([callEventId, policyEventId]);
    expect(db.prepare("SELECT trace_event_id FROM evidence_events").pluck().get()).toEqual(policyEventId);
    const result = await purgeTraceEvidence(null, { maxRows: 0, protectedTraceIds: new Set([input.traceId]) });
    expect(result.deletedTraceEvents).toBe(0);
    expect(db.prepare("SELECT count(*) FROM trace_events").pluck().get()).toBe(2);
  } finally {
    db.close();
  }
});
