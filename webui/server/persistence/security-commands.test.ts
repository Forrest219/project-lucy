import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSecurityStore, SecurityStore } from "../security/store.js";
import { recoverUnclosedReceivedOperations } from "../proxy/ingress-registry.js";
import type { SecurityEventInput } from "../security/types.js";

function event(operationId: string, phase: SecurityEventInput["phase"] = "received"): SecurityEventInput {
  return { operationId, eventId: operationId + ":" + phase, phase, actor: "test", actorType: "agent" };
}

describe("REQ-0136 security durability", () => {
  let root: string;
  let db: SecurityStore;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "req0136-ledger-"));
    const opened = openSecurityStore(root);
    if (!opened.ok) throw Error(opened.reason);
    db = opened.value;
  });
  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it.each([false, true])("preserves the unavailable code and uncertainty on I/O failure (split=%s)", async split => {
    const { executeBatch, close } = await import("./security-commands.js");
    const failure = { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "test full" } as const;
    const batch = vi.spyOn(SecurityStore.prototype, "appendEventsBatch").mockReturnValueOnce(
      split ? { ok: false, code: "SECURITY_CONFLICT", reason: "duplicate_event", message: "test rollback" } : failure
    );
    const single = vi.spyOn(SecurityStore.prototype, "appendEvent").mockReturnValueOnce(failure);
    try {
      await expect(executeBatch([event("first"), event("next")], root, 2000)).rejects.toMatchObject({
        code: failure.code, writeUnconfirmed: true
      });
      expect(batch).toHaveBeenCalledTimes(1);
      expect(single).toHaveBeenCalledTimes(split ? 1 : 0);
    } finally {
      single.mockRestore();
      batch.mockRestore();
      await close();
    }
  });

  it("drains more than one page even when an admitted record is still pending", async () => {
    const inputs = [event("running"), event("running", "request_admitted")];
    for (let i = 0; i < 501; i++) inputs.push(event("i-" + i));
    expect(db.appendEventsBatch(inputs).ok).toBe(true);
    const scan = await recoverUnclosedReceivedOperations(db);
    if (!scan.ok) throw Error(scan.reason);
    expect(scan.value.closed).toHaveLength(501);
    expect(scan.value.skippedDispatched).toEqual(["running"]);
    expect(await recoverUnclosedReceivedOperations(db)).toMatchObject({ ok: true, value: { closed: [] } });
  });

  it("does not absorb a duplicate recovery id with different immutable fields", async () => {
    expect(db.appendEventsBatch([event("early"), { ...event("other"), eventId: "early:interrupted" }]).ok).toBe(true);
    const scan = await recoverUnclosedReceivedOperations(db);
    expect(scan.ok).toBe(false);
  });

  it("isolates a rolled-back bad row and confirms only an identical immutable event", async () => {
    const { executeBatch, execute, close } = await import("./security-commands.js");
    try {
      const inputs = [event("one"), event("bad"), event("three")];
      expect(db.appendEvent(event("bad")).ok).toBe(true);
      expect(await executeBatch(inputs, root, 2000)).toMatchObject([
        { ok: true, value: { seq: 2 } }, { ok: false, reason: "duplicate_event" }, { ok: true, value: { seq: 3 } }
      ]);
      expect(await execute("confirm", inputs[0], root, 2000)).toMatchObject({ ok: true, value: { seq: 2 } });
      for (const field of ["actor", "operationId", "phase", "resultSummary", "endpointId"]) {
        expect(await execute("confirm", { ...inputs[0], [field]: "other" }, root, 2000)).toMatchObject({ ok: false });
      }
      expect(await execute("confirm", event("no"), root, 2000)).toMatchObject({ ok: true, value: null });
      expect(db.maxEventSeq()).toEqual({ ok: true, value: 3 });
    } finally {
      await close();
    }
  });

  it("keeps the event loop alive while a real worker waits for the writer lock", async () => {
    const { runWrite, closeWriter } = await import("./writer.js");
    const { appendSecurityEvent } = await import("../security/durable-append.js");
    writeFileSync(path.join(root, "ktx.yaml"), "connections: {}");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    try {
      expect(await runWrite("security", "highWatermark", null)).toEqual({ ok: true, value: 0 });
      expect(await runWrite("security", "sqliteStatus", null)).toEqual({
        ok: true, value: { journalMode: "wal", synchronous: 2 }
      });
      db.database.exec("BEGIN IMMEDIATE");
      let timerFired = false;
      const release = setTimeout(() => {
        timerFired = true;
        db.database.exec("ROLLBACK");
      }, 90);
      try {
        const receipt = await appendSecurityEvent(event("blocked"));
        expect(timerFired).toBe(true);
        expect(receipt).toMatchObject({ ok: true, value: { seq: 1 } });
      } finally {
        clearTimeout(release);
        if (db.database.inTransaction) db.database.exec("ROLLBACK");
      }
    } finally {
      await closeWriter("security");
      vi.unstubAllEnvs();
    }
  });

  it("waits for both boot scans and refuses to open on a recovery collision", async () => {
    const { closeWriter } = await import("./writer.js");
    const { recoverProxyResponseLedger } = await import("../runtime/response-ledger-startup.js");
    writeFileSync(path.join(root, "ktx.yaml"), "connections: {}");
    vi.stubEnv("KTX_PROJECT_ROOT", root);
    try {
      const inputs = [event("early"), event("prepared"), event("prepared", "request_admitted"),
        event("prepared", "response_prepared"), event("later", "request_admitted")];
      for (let i = 0; i < 500; i++) inputs.push(event("i-" + i), event("a-" + i, "request_admitted"));
      expect(db.appendEventsBatch(inputs).ok).toBe(true);
      expect(await recoverProxyResponseLedger()).toBe(true);
      expect(await recoverProxyResponseLedger()).toBe(true);
      const rows = db.database.prepare("SELECT verdict FROM security_events WHERE phase = 'interrupted' ORDER BY seq").all();
      expect(rows).toHaveLength(1003);
      expect(rows[0]).toEqual({ verdict: "prepared_unconfirmed" });
      expect(rows[1]).toEqual({ verdict: "before_prepare" });
      expect(rows[502]).toEqual({ verdict: "received_only" });
      expect(db.appendEventsBatch([event("broken"), { ...event("other"), eventId: "broken:interrupted" }]).ok).toBe(true);
      expect(await recoverProxyResponseLedger()).toBe(false);
    } finally {
      await closeWriter("security");
      vi.unstubAllEnvs();
    }
  });

  it("never dispatches a request whose client closed while its admission was pending", async () => {
    const { beginGatedResponse } = await import("../security/response-commit.js");
    const { EventEmitter } = await import("node:events");
    const target = Object.assign(new EventEmitter(), { destroyed: false, end() {}, write() {}, writeHead() {} });
    const failed = vi.fn(async () => ({ ok: true }));
    const admitted = beginGatedResponse(target as unknown as import("node:http").ServerResponse, {
      ledger: { admit: async () => ({ ok: true }), failed } as unknown as import("../security/ledger.js").ReleaseLedger,
      context: { operationId: "closed", method: "GET", actor: "admin", actorType: "user" },
      isCurrent: () => true
    });
    target.destroyed = true;
    expect(await admitted).toBe(false);
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.anything(), "client_closed_before_dispatch");
  });

  it("refuses to release when an INSERT silently stores nothing", async () => {
    const { execute, close } = await import("./security-commands.js");
    expect(db.appendEvent(event("recovery")).ok).toBe(true);
    db.database.exec("CREATE TRIGGER bad_readback BEFORE INSERT ON security_events BEGIN SELECT RAISE(IGNORE); END;");
    try {
      expect((await recoverUnclosedReceivedOperations(db)).ok).toBe(false);
      await expect(execute("append", event("skew"), root, 2000)).rejects.toMatchObject({ code: "SECURITY_STORE_UNAVAILABLE", writeUnconfirmed: true });
      expect(await execute("confirm", event("skew"), root, 2000)).toMatchObject({ ok: true, value: null });
    } finally {
      await close();
    }
  });

  it("checks authorization after the admission ACK and before dispatch", async () => {
    const { beginGatedResponse } = await import("../security/response-commit.js");
    const target = { writeHead: vi.fn(), end: vi.fn() };
    const failed = vi.fn(async () => ({ ok: true }));
    let current = true;
    const pending = beginGatedResponse(target as unknown as import("node:http").ServerResponse, {
      ledger: { admit: async () => ({ ok: true }), failed } as unknown as import("../security/ledger.js").ReleaseLedger,
      context: { operationId: "stale", method: "POST", actor: "admin", actorType: "user" },
      isCurrent: () => current
    });
    current = false;
    expect(await pending).toBe(false);
    expect(target.writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.anything(), "authorization_revoked");
  });
});
