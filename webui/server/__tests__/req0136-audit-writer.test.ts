import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  rebuildInferredTurns, closeAuditDb, getAuditDatabase, writeLog, saveBudgetState, loadBudgetState, listBudgetScopes,
  type AccessLogEntry, type AccessLogSourceRecord
} from "../proxy/audit.js";
import {
  QuestionBudget, budgetScopeKey, type BudgetPersistence
} from "../proxy/question-experience.js";

import { runWrite, writerStatus } from "../persistence/writer.js";
import { rebuildStep } from "../proxy/audit-rebuild-write.js";
import { openSecurityStore } from "../security/store.js";

const entry: AccessLogEntry = {
  ts: "2026-12-27T02:00:00Z", userId: "operator", tool: "lucy_query",
  outcome: "ok", durationMs: 2, requestId: "request-01", operationId: "op-01"
};
const source: AccessLogSourceRecord = {
  physicalTable: "orders", extractionMethod: "resolved", confidence: "high"
};
let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "audit-0136-"));
  writeFileSync(path.join(root, "ktx.yaml"), "connections: {}\n");
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
});
afterEach(async () => {
  await closeAuditDb();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("REQ-0136 audit writer", () => {
  it("never acknowledges a stream row rolled back with the entire batch", async () => {
    const main = await getAuditDatabase();
    await writeLog(entry);
    main.exec(`CREATE TRIGGER fail_stream BEFORE INSERT ON access_log
      WHEN NEW.operation_id = 'rollback-1' BEGIN SELECT RAISE(ROLLBACK, 'stop'); END`);
    const results = await Promise.allSettled([0, 1, 2].map(i =>
      writeLog({ ...entry, tool: "GET", ingressKind: "stream", operationId: "rollback-" + i })));
    expect(results.map(r => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(main.prepare("SELECT count(*) FROM access_log WHERE operation_id LIKE 'rollback-%'").pluck().get()).toBe(0);
    await expect(writeLog({ ...entry, operationId: "after-rollback" })).resolves.toBeTypeOf("number");
  });

  it("batches stream disconnect logs with per-entry rollback, real IDs and intact sources", async () => {
    const main = await getAuditDatabase();
    await writeLog(entry);
    const before = writerStatus().audit.lastConfirmed;
    const burst = Array.from({ length: 17 }, (_, i) => ({
      ...entry, tool: "GET", ingressKind: "stream", outcome: "error",
      errorDetail: "subscription_closed_before_finish", operationId: "stream-" + i
    }));
    const results = await Promise.allSettled(burst.map((row, i) =>
      runWrite<number>("audit", "audit.log", [row, [source, source], i === 7], { key: row.operationId })));
    expect(results[7]).toMatchObject({ status: "rejected", reason: { code: "audit_tx_abort_failure" } });
    for (const [i, row] of burst.entries()) {
      const stored = main.prepare("SELECT id FROM access_log WHERE operation_id = ?").pluck().get(row.operationId);
      if (i === 7) {
        expect(stored).toBeUndefined();
        continue;
      }
      expect(stored).toBeTypeOf("number");
      expect(results[i]).toEqual({ status: "fulfilled", value: stored });
      expect(main.prepare("SELECT count(*) FROM access_log_sources WHERE access_log_id = ?").pluck().get(stored)).toBe(2);
    }
    expect(writerStatus().audit.lastConfirmed - before).toBe(2);
  });

  it("batches 17 interleaved protocol logs with per-entry rollback, real IDs and intact sources", async () => {
    const main = await getAuditDatabase();
    await writeLog(entry);
    const before = writerStatus().audit.lastConfirmed;
    const combos = [
      { ingressKind: "stream", tool: "GET" },
      { ingressKind: "protocol", tool: "initialize" },
      { ingressKind: "protocol", tool: "DELETE" },
      { ingressKind: "notification", tool: "notifications/initialized" }
    ];
    const burst = Array.from({ length: 17 }, (_, i) => ({
      ...entry, ...combos[i % combos.length], outcome: "error",
      errorDetail: "subscription_closed_before_finish", operationId: "mixed-" + i
    }));
    const results = await Promise.allSettled(burst.map((row, i) =>
      runWrite<number>("audit", "audit.log", [row, [source, source], i === 7], { key: row.operationId })));
    expect(results[7]).toMatchObject({ status: "rejected", reason: { code: "audit_tx_abort_failure" } });
    for (const [i, row] of burst.entries()) {
      const stored = main.prepare("SELECT id FROM access_log WHERE operation_id = ?").pluck().get(row.operationId);
      if (i === 7) {
        expect(stored).toBeUndefined();
        continue;
      }
      expect(stored).toBeTypeOf("number");
      expect(results[i]).toEqual({ status: "fulfilled", value: stored });
      expect(main.prepare("SELECT count(*) FROM access_log_sources WHERE access_log_id = ?").pluck().get(stored)).toBe(2);
    }
    expect(writerStatus().audit.lastConfirmed - before).toBe(2);
  });

  it.each([
    ["protocol", "initialize"],
    ["protocol", "DELETE"],
    ["notification", "notifications/initialized"]
  ] as const)("never acknowledges a %s/%s row rolled back with the entire batch", async (ingressKind, tool) => {
    const main = await getAuditDatabase();
    await writeLog(entry);
    main.exec(`CREATE TRIGGER fail_protocol BEFORE INSERT ON access_log
      WHEN NEW.operation_id = 'protocol-rollback-1' BEGIN SELECT RAISE(ROLLBACK, 'stop'); END`);
    const results = await Promise.allSettled([0, 1, 2].map(i =>
      writeLog({ ...entry, ingressKind, tool, operationId: "protocol-rollback-" + i })));
    expect(results.map(r => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(main.prepare("SELECT count(*) FROM access_log WHERE operation_id LIKE 'protocol-rollback-%'").pluck().get()).toBe(0);
    await expect(writeLog({ ...entry, operationId: "after-protocol-rollback" })).resolves.toBeTypeOf("number");
  });

  it.each([false, true])("releases only the failed start marker after an ordered unchanged read (prior=%s)", async prior => {
    const Database = (await import("better-sqlite3")).default;
    const main = await getAuditDatabase();
    const scope = { userId: prior ? "prior" : "empty", watermark: "3" };
    await loadBudgetState("bootstrap");
    if (prior) await rebuildStep(main.name, { type: "progress", status: "complete", ...scope, watermark: "2" },
      { ...scope, watermark: "2" });
    const start = () => rebuildStep(main.name, { type: "progress", status: "in_progress", ...scope }, scope);
    const other = new Database(main.name);
    other.exec("BEGIN IMMEDIATE");
    try {
      await expect(start()).rejects.toMatchObject({ code: expect.stringMatching(/^writer_timeout$|^SQLITE_BUSY$/) });
      expect(writerStatus().audit.frozenKeys).toBe(0);
      const row = other.prepare("SELECT watermark FROM inferred_rebuild_state WHERE user_id=?").get(scope.userId);
      expect(row).toEqual(prior ? { watermark: "2" } : undefined);
    } finally {
      other.exec("ROLLBACK");
      other.close();
    }
    await start();
    expect(main.prepare("SELECT status, watermark FROM inferred_rebuild_state WHERE user_id=?").get(scope.userId))
      .toEqual({ status: "in_progress", watermark: "3" });
  }, 12000);

  it("refuses missing progress for a later step and changed or wrong-target start proofs", async () => {
    const main = await getAuditDatabase();
    const scope = { userId: "proof", watermark: "3" };
    const proof = (extra: object) => runWrite("audit", "audit.rebuildProof", { dbPath: main.name, ...scope, ...extra });
    await expect(proof({})).rejects.toThrow();
    await expect(proof({ prior: null, dbPath: main.name + ".other" })).rejects.toThrow();
    await rebuildStep(main.name, { type: "progress", ...scope, status: "complete", watermark: "2" },
      { ...scope, watermark: "2" });
    await expect(proof({ prior: null })).rejects.toThrow();
  });

  it("allows timers to release an external write lock during inferred-turn maintenance", async () => {
    const Database = (await import("better-sqlite3")).default;
    const main = await getAuditDatabase();
    await writeLog({ ...entry, ts: new Date().toISOString() });
    const other = new Database(main.name);
    main.pragma("busy_timeout = 600");
    other.exec("BEGIN IMMEDIATE");
    let released = false;
    const timer = setTimeout(() => {
      other.exec("ROLLBACK");
      released = true;
    }, 150);
    try {
      await rebuildInferredTurns(entry.userId);
      expect(released).toBe(true);
      expect(main.prepare("SELECT status FROM inferred_rebuild_state WHERE user_id=?").pluck().get(entry.userId))
        .toBe("complete");
    } finally {
      clearTimeout(timer);
      if (other.inTransaction) other.exec("ROLLBACK");
      other.close();
    }
  });

  it("reads uncertain parent and source sets without replaying absent or conflicting writes", async () => {
    const { runWrite } = await import("../persistence/writer.js");
    const confirm = (item: AccessLogEntry, rows: AccessLogSourceRecord[]) =>
      runWrite("audit", "audit.confirmLog", [item, rows], { key: item.operationId, recovery: true });
    expect(await confirm(entry, [source])).toBe(0);
    const id = await writeLog(entry, [source, source]);
    expect(await confirm(entry, [source, source])).toBe(id);
    await expect(confirm(entry, [source])).rejects.toMatchObject({ code: "audit_source_mismatch" });
    await expect(confirm({ ...entry, tool: "other" }, [source, source])).rejects.toMatchObject({ code: "audit_log_mismatch" });
    const db = await getAuditDatabase();
    expect(db.prepare("SELECT count(*) AS n FROM access_log").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT count(*) AS n FROM access_log_sources").get()).toEqual({ n: 2 });
  });

  it("takes the ledger watermark after obtaining the SQLite writer lock, without blocking timers", async () => {
    const opened = openSecurityStore(root);
    if (!opened.ok) throw new Error(opened.reason);
    const db = await getAuditDatabase();
    try {
      await listBudgetScopes(); // warm up the worker before holding the lock
      db.exec("BEGIN IMMEDIATE");
      const pending = writeLog({ ...entry, ledgerSeq: 999 }, [source]);
      await new Promise(resolve => setTimeout(resolve, 80));
      expect(opened.value.appendEvent({
        eventId: "e1", operationId: "op1", phase: "decision", actor: "fixture", actorType: "admin"
      }).ok).toBe(true);
      db.exec("COMMIT");
      const id = await pending;
      expect(db.prepare("SELECT a.ledger_seq parent, s.ledger_seq child FROM access_log a JOIN access_log_sources s ON s.access_log_id=a.id WHERE a.id=?")
        .get(id)).toEqual({ parent: 1, child: 1 });
    } finally {
      if (db.inTransaction) db.exec("ROLLBACK");
      opened.value.close();
    }
  });
  it("rolls back parent and sources together on a source failure", async () => {
    const db = await getAuditDatabase();
    db.exec("CREATE TRIGGER reject_source BEFORE INSERT ON access_log_sources BEGIN SELECT RAISE(ABORT,'source failed'); END;");
    await expect(writeLog(entry, [source])).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_TRIGGER" });
    expect(db.prepare("SELECT COUNT(*) n FROM access_log").get()).toEqual({ n: 0 });
  });
  it("checks immutable parent and source multiset on replay without appending duplicates", async () => {
    const b = { ...source, physicalTable: "products" };
    const id = await writeLog(entry, [source, b, source]);
    expect(await writeLog(entry, [source, source, b])).toBe(id);
    await expect(writeLog(entry, [source, b])).rejects.toMatchObject({ code: "audit_source_mismatch" });
    await expect(writeLog({ ...entry, outcome: "error" }, [source, source, b])).rejects.toMatchObject({ code: "audit_log_mismatch" });
    const db = await getAuditDatabase();
    expect(db.prepare("SELECT COUNT(*) n FROM access_log_sources").get()).toEqual({ n: 3 });
    db.prepare("DELETE FROM access_log_sources WHERE physical_table = ?").run("products");
    await expect(writeLog(entry, [source, b, source])).rejects.toMatchObject({ code: "audit_source_mismatch" });
  });
  it("batches independent keyed tools/call logs with per-entry rollback and real IDs", async () => {
    const main = await getAuditDatabase();
    await writeLog(entry);
    const before = writerStatus().audit.lastConfirmed;
    const burst = Array.from({ length: 17 }, (_, i) => ({
      ...entry, ingressKind: "tools_call", tool: "lucy_query", operationId: "biz-" + i
    }));
    const results = await Promise.allSettled(burst.map((row, i) =>
      runWrite<number>("audit", "audit.log", [row, [source, source], i === 7], { key: row.operationId })));
    expect(results[7]).toMatchObject({ status: "rejected", reason: { code: "audit_tx_abort_failure" } });
    for (const [i, row] of burst.entries()) {
      const stored = main.prepare("SELECT id FROM access_log WHERE operation_id = ?").pluck().get(row.operationId);
      if (i === 7) {
        expect(stored).toBeUndefined();
        continue;
      }
      expect(stored).toBeTypeOf("number");
      expect(results[i]).toEqual({ status: "fulfilled", value: stored });
    }
    expect(writerStatus().audit.lastConfirmed - before).toBe(2);
  });

  it("keeps same-key tools/call logs FIFO across batches", async () => {
    const first = writeLog({ ...entry, ingressKind: "tools_call", tool: "lucy_query", operationId: "same-biz" });
    const other = writeLog({ ...entry, ingressKind: "tools_call", tool: "lucy_catalog", operationId: "other-biz" });
    const replay = writeLog({ ...entry, ingressKind: "tools_call", tool: "lucy_query", operationId: "same-biz" });
    const ids = await Promise.all([first, other, replay]);
    expect(ids[0]).toBe(ids[2]);
    const db = await getAuditDatabase();
    expect(db.prepare("SELECT count(*) AS n FROM access_log WHERE operation_id IN ('same-biz','other-biz')").get())
      .toEqual({ n: 2 });
  });

  it("recovers a delivered access log after a queued writer timeout without duplicating the row", { timeout: 15_000 }, async () => {
    const Database = (await import("better-sqlite3")).default;
    const main = await getAuditDatabase();
    await writeLog(entry);
    const blocker = new Database(main.name);
    blocker.exec("BEGIN IMMEDIATE");
    const delivered: AccessLogEntry = { ...entry, ingressKind: "tools_call", tool: "lucy_catalog", operationId: "delivered-gap" };
    const pending = writeLog(delivered);
    const queued = writeLog({ ...delivered, operationId: "queued-gap", requestId: "queued-gap" });
    await expect(pending).rejects.toMatchObject({ code: "writer_timeout" });
    await expect(queued).rejects.toMatchObject({ code: "writer_timeout" });
    expect(main.prepare("SELECT id FROM access_log WHERE operation_id = 'queued-gap'").get()).toBeUndefined();
    blocker.exec("ROLLBACK");
    blocker.close();
    const deadline = Date.now() + 3_000;
    let recovered = 0;
    while (Date.now() < deadline) {
      recovered = Number(main.prepare("SELECT count(*) FROM access_log WHERE operation_id IN ('delivered-gap','queued-gap')").pluck().get());
      if (recovered === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(main.prepare("SELECT count(*) FROM access_log WHERE operation_id = 'queued-gap'").pluck().get()).toBe(1);
    expect(main.prepare("SELECT count(*) FROM access_log WHERE operation_id = 'delivered-gap'").pluck().get()).toBe(1);
  });

  it("keeps a legal budget write available while trace purge shares the audit queue", { timeout: 30_000 }, async () => {
    const { purgeTraceEvidence, writeTraceEvent, ensureTraceEvidenceSchema } = await import("../trace/evidence.js");
    const Database = (await import("better-sqlite3")).default;
    const file = path.join(root, "audit.sqlite");
    await writeLog(entry);
    const seed = new Database(file);
    ensureTraceEvidenceSchema(seed);
    const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
    for (let i = 0; i < 2_000; i++) {
      writeTraceEvent(seed, {
        traceId: "purge-budget-" + i,
        spanId: "span-" + i,
        spanType: "mcp_tools_call",
        actorKind: "agent",
        actorId: "a1",
        status: "ok",
        startedAt: old
      });
      seed.prepare("UPDATE trace_events SET created_at = ? WHERE trace_id = ?").run(old, "purge-budget-" + i);
    }
    seed.close();
    const row = { scopeKey: "purge-budget", startedAt: 1, originStartedAt: 1, calls: 1, attempts: 1,
      continuations: 0, currentConcurrency: 0, peakConcurrency: 1, busyMs: 0, round: 0 };
    let purgeDone = false;
    const purge = purgeTraceEvidence(null, { retentionDays: 30, maxRows: 0, chunkSize: 1, maxRowsPerChunk: 1 })
      .finally(() => {
        purgeDone = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const started = Date.now();
    await expect(saveBudgetState("purge-budget", row, "admit-1")).resolves.toMatchObject({ row: { calls: 1 } });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(purgeDone).toBe(false);
    await purge;
  });

  it("rejects a stale budget snapshot rather than overwriting an applied debit", async () => {
    const row = { scopeKey: "s", startedAt: 1, originStartedAt: 1, calls: 1, attempts: 1,
      continuations: 0, currentConcurrency: 0, peakConcurrency: 1, busyMs: 0, round: 0 };
    const first = await saveBudgetState("s", row, "x");
    await saveBudgetState("s", { ...row, calls: 2 }, "y", first.row);
    await expect(saveBudgetState("s", { ...row, calls: 3 }, "z", first.row)).rejects.toMatchObject({ code: "question_budget_stale" });
    expect((await saveBudgetState("s", row, "x", first.row)).row.calls).toBe(2);
  });
});

describe("REQ-0136 budget recovery", () => {
  const adapter: BudgetPersistence = {
    versioned: true, load: loadBudgetState, listScopes: listBudgetScopes, save: saveBudgetState
  };
  const opts = { identityKey: "actor", sessionId: "sess", toolName: "lucy_query" };
  const scopeKey = budgetScopeKey("actor", "sess");

  it.each(["lucy_query", "lucy_read_source"])("does not renew an exhausted persistence wait before %s", async toolName => {
    const budget = new QuestionBudget();
    const load = vi.fn(loadBudgetState);
    const save = vi.fn(saveBudgetState);
    budget.setPersistence({ ...adapter, load, save });
    const decision = await budget.consumePersisted(undefined, 1, undefined, undefined, {
      ...opts, toolName, persistenceWaitMs: 0
    });
    expect(decision).toMatchObject({ action: "stop", reason: "question_budget_unavailable" });
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    const next = await budget.consumePersisted(undefined, 2, undefined, undefined, { ...opts, toolName });
    expect(next.action).toBe("allow");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("passes only the remaining admission wait into load and save", async () => {
    const budget = new QuestionBudget();
    const load = vi.fn(loadBudgetState);
    const save = vi.fn(saveBudgetState);
    budget.setPersistence({ ...adapter, load, save });
    await loadBudgetState("warm");
    const decision = await budget.consumePersisted(undefined, 1, undefined, undefined, {
      ...opts, persistenceWaitMs: 800
    });
    expect(decision.action).toBe("allow");
    expect(load.mock.calls[0][1]).toBeLessThanOrEqual(800);
    expect(save.mock.calls[0][4]).toBeLessThanOrEqual(load.mock.calls[0][1]!);
  });

  it("re-decides on a real CAS conflict and does not overspend the final query", async () => {
    const budget = new QuestionBudget();
    let race = true;
    budget.setPersistence({
      ...adapter,
      async save(...args) {
        if (race) {
          race = false;
          await saveBudgetState(scopeKey, { ...args[1], calls: 60, attempts: 60 }, "competitor");
        }
        return saveBudgetState(...args);
      }
    });
    expect((await budget.consumePersisted(undefined, 1, undefined, undefined, opts)).action).toBe("stop");
    const saved = await loadBudgetState(scopeKey);
    expect(saved?.row.calls).toBe(60);
    expect(saved?.appliedKeys.some(key => key.startsWith("admit:"))).toBe(false);
  });

  it("retries the original settlement after a transient read failure without releasing a different slot", async () => {
    const budget = new QuestionBudget();
    let offline = false;
    budget.setPersistence({
      ...adapter,
      async load(...args) {
        if (offline) throw new Error("offline");
        return loadBudgetState(...args);
      }
    });
    const decision = await budget.consumePersisted(undefined, 1, undefined, undefined, opts);
    if (decision.action !== "allow" || !decision.ticket) throw new Error("missing ticket");
    const ticket = decision.ticket;
    offline = true;
    expect((await budget.settle(ticket, ticket.startMonoMs + 20)).settled).toBe(false);
    offline = false;
    await budget.preload("actor", "sess");
    expect(budget.snapshotScope(scopeKey)).toMatchObject({ busyMs: 20, inflight: 0 });
    expect((await budget.settle(ticket, ticket.startMonoMs + 40)).settled).toBe(true);
    expect((await loadBudgetState(scopeKey))?.row.busyMs).toBe(20);
  });

  it("does not refund an old meta receipt in another generation", async () => {
    const budget = new QuestionBudget();
    budget.setPersistence(adapter);
    const meta = { ...opts, toolName: "lucy_read_source" };
    const first = await budget.consumePersisted(undefined, 1, undefined, undefined, meta);
    if (first.action !== "allow" || !first.metaReceipt) throw new Error("missing meta receipt");
    await budget.beginQuestion({ ...opts, now: 2, turnId: "other" });
    await budget.consumePersisted(undefined, 3, undefined, undefined, meta);
    expect(await budget.refundMetaAdmission(scopeKey, first.metaReceipt)).toEqual({ refunded: false });
    expect((await loadBudgetState(scopeKey))?.row.metaCalls).toBe(1);
  });

  it.each(["lucy_query", "lucy_read_source"])("does not resurrect a timed out %s debit or lose A's active slot", async (toolName) => {
    vi.stubEnv("QUESTION_BUDGET_MAX_INFLIGHT", "2");
    let debits = 0;
    const store: BudgetPersistence = {
      ...adapter,
      async save(...args) {
        const saved = await saveBudgetState(...args);
        if (++debits === 2) {
          await closeAuditDb();
          throw Object.assign(new Error("lost ACK"), { writeUnconfirmed: true });
        }
        return saved;
      }
    };
    const budget = new QuestionBudget();
    budget.setPersistence(store);
    expect((await budget.consumePersisted(undefined, 1, undefined, undefined, opts)).action).toBe("allow");
    const failed = await budget.consumePersisted(undefined, 2, undefined, undefined, { ...opts, toolName });
    expect(failed).toMatchObject({ action: "stop", reason: "question_budget_unavailable" });
    await budget.preload("actor", "sess", 3);
    expect(budget.snapshotScope(scopeKey)).toMatchObject({ calls: 1, inflight: 1, currentConcurrency: 1, metaCalls: 0 });
    await budget.preload("actor", "sess", 4);
    const keys = (await loadBudgetState(scopeKey))!.appliedKeys;
    const refunds = keys.filter(k => k.startsWith("refund"));
    expect(refunds).toHaveLength(1);
    expect(keys).toContain(refunds[0].replace("refund", "admit"));
    expect((await budget.consumePersisted(undefined, 4, undefined, undefined, opts)).action).toBe("allow");
    expect((await budget.consumePersisted(undefined, 5, undefined, undefined, opts)).action).toBe("reject");
  });
});
