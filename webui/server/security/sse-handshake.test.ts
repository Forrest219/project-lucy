import { IncomingMessage, ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import type { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { digestBody, type ReleaseLedger, type ReleaseOperationContext } from "./ledger.js";
import { openDurableSseHandshake } from "./sse-handshake.js";
import type { SecurityEvent, SecurityResult } from "./types.js";

const context: ReleaseOperationContext = {
  operationId: "op-sse-test",
  actor: "alice",
  actorType: "user",
  method: "GET"
};

const okEvent: SecurityResult<SecurityEvent> = { ok: true, value: {} as SecurityEvent };
const storeDown: SecurityResult<SecurityEvent> = {
  ok: false,
  code: "SECURITY_STORE_UNAVAILABLE",
  reason: "io_error",
  message: "stub"
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function fakeResponse() {
  const state = { headersSent: false, writableEnded: false, destroyed: false, statusCode: 200 };
  const sent: string[] = [];
  const res = {
    get headersSent() { return state.headersSent; },
    get statusCode() { return state.statusCode; },
    get writableEnded() { return state.writableEnded; },
    get destroyed() { return state.destroyed; },
    writeHead(status: number) { state.statusCode = status; state.headersSent = true; sent.push(`head:${status}`); return res; },
    write(chunk: unknown) { sent.push(`write:${String(chunk)}`); return true; },
    flushHeaders() { sent.push("flush"); },
    end(chunk?: unknown) { state.writableEnded = true; sent.push(chunk === undefined ? "end" : `end:${String(chunk).length}b`); return res; },
    destroy() { state.destroyed = true; return res; },
    once() { return res; },
    on() { return res; }
  };
  return { res: res as unknown as ServerResponse, sent, state };
}

type LedgerStubs = {
  admit?: () => Promise<SecurityResult<SecurityEvent>>;
  prepare?: () => Promise<SecurityResult<SecurityEvent>>;
};

function stubLedger(stubs: LedgerStubs = {}) {
  const calls: string[] = [];
  const ledger = {
    admit: async () => { calls.push("admit"); return stubs.admit ? stubs.admit() : okEvent; },
    prepare: async () => { calls.push("prepare"); return stubs.prepare ? stubs.prepare() : okEvent; },
    failed: async (_ctx: unknown, reason: string) => { calls.push(`failed:${reason}`); return okEvent; }
  } as unknown as ReleaseLedger;
  return { calls, ledger };
}

describe("T07 openDurableSseHandshake", () => {
  it("flushes 200 SSE headers without end, only after a durable prepare", async () => {
    const { calls, ledger } = stubLedger();
    const { res, sent, state } = fakeResponse();

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => true })).resolves.toBe(true);
    expect(calls).toEqual(["admit", "prepare"]);
    expect(sent).toEqual(["head:200", "flush"]);
    expect(state.writableEnded).toBe(false);
  });

  it("answers 503 without admit when the ledger cannot admit", async () => {
    const { calls, ledger } = stubLedger({ admit: async () => storeDown });
    const { res, sent, state } = fakeResponse();

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => true, requestId: 3 })).resolves.toBe(false);
    expect(calls).toEqual(["admit"]);
    expect(sent[0]).toBe("head:503");
    expect(sent.join("|")).not.toContain("head:200");
    expect(state.writableEnded).toBe(true);
  });

  it("answers 503 and records the terminal failure when prepare is not durable", async () => {
    const { calls, ledger } = stubLedger({ prepare: async () => storeDown });
    const { res, sent } = fakeResponse();

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => true })).resolves.toBe(false);
    expect(calls).toEqual(["admit", "prepare", "failed:audit_prepare_failed"]);
    expect(sent[0]).toBe("head:503");
    expect(sent.join("|")).not.toContain("head:200");
  });

  it("never prepares and never sends 200 when the admission is already stale", async () => {
    const { calls, ledger } = stubLedger();
    const { res, sent } = fakeResponse();

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => false })).resolves.toBe(false);
    expect(calls).toEqual(["admit", "failed:authorization_revoked"]);
    expect(sent).toEqual([]);
  });

  it("discards a prepared handshake revoked across the async boundary", async () => {
    const prepareGate = deferred<SecurityResult<SecurityEvent>>();
    const { calls, ledger } = stubLedger({ prepare: () => prepareGate.promise });
    const { res, sent } = fakeResponse();
    let current = true;

    const done = openDurableSseHandshake(res, { ledger, context, isCurrent: () => current });
    await vi.waitFor(() => expect(calls).toEqual(["admit", "prepare"]));
    current = false;
    prepareGate.resolve(okEvent);

    await expect(done).resolves.toBe(false);
    expect(calls).toEqual(["admit", "prepare", "failed:authorization_revoked_after_prepare"]);
    expect(sent).toEqual([]);
  });

  it("discards a prepared handshake whose downstream closed across the async boundary", async () => {
    const prepareGate = deferred<SecurityResult<SecurityEvent>>();
    const { calls, ledger } = stubLedger({ prepare: () => prepareGate.promise });
    const { res, sent, state } = fakeResponse();

    const done = openDurableSseHandshake(res, { ledger, context, isCurrent: () => true });
    await vi.waitFor(() => expect(calls).toEqual(["admit", "prepare"]));
    state.destroyed = true;
    prepareGate.resolve(okEvent);

    await expect(done).resolves.toBe(false);
    expect(calls).toEqual(["admit", "prepare", "failed:client_closed_before_send"]);
    expect(sent).toEqual([]);
  });

  it("records client_closed and skips prepare when the downstream is already closed", async () => {
    const { calls, ledger } = stubLedger();
    const { res, sent, state } = fakeResponse();
    state.destroyed = true;

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => true })).resolves.toBe(false);
    expect(calls).toEqual(["admit", "failed:client_closed"]);
    expect(sent).toEqual([]);
  });

  it("flushes the fixed SSE headers through real HTTP serialization without ending", async () => {
    const { calls, ledger } = stubLedger();
    let prepared: unknown;
    const original = ledger.prepare.bind(ledger);
    ledger.prepare = (async (ctx: unknown, summary: unknown) => {
      prepared = summary;
      return original(ctx as never, summary as never);
    }) as ReleaseLedger["prepare"];

    // Real ServerResponse over an in-memory socket: what we assert is the
    // actual serialized head, not a stub's record of `writeHead`.
    const socket = new PassThrough();
    const raw: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => raw.push(chunk));
    const req = new IncomingMessage(socket as unknown as Socket);
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;
    req.httpVersion = "1.1";
    req.method = "GET";
    const res = new ServerResponse(req);
    res.assignSocket(socket as unknown as Socket);

    await expect(openDurableSseHandshake(res, { ledger, context, isCurrent: () => true })).resolves.toBe(true);
    const head = Buffer.concat(raw).toString("latin1");
    expect(head.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
    expect(head).toContain("content-type: text/event-stream\r\n");
    expect(head).toContain("cache-control: no-store\r\n");
    expect(res.headersSent).toBe(true);
    expect(res.writableEnded).toBe(false);
    expect(calls).toEqual(["admit", "prepare"]);
    expect(prepared).toEqual({ status: 200, bytes: 0, sha256: digestBody(Buffer.alloc(0)) });
    res.detachSocket(socket as unknown as Socket);
    socket.destroy();
  });
});
