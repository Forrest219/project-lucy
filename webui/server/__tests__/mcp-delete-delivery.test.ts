import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { ReleaseLedger, ReleaseOperationContext } from "../security/ledger.js";
import { beginGatedResponse } from "../security/response-commit.js";
import { deleteDeliveryError } from "../proxy/delete-delivery.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { beginSessionDelete, beginSessionRequest, ownsUpstreamSession, sessionInFlightCount, setUpstreamSession } from "../proxy/upstream-session.js";
import { appendIngressReceived } from "../proxy/ingress-registry.js";

const context: ReleaseOperationContext = { operationId: "del", actor: "agent", actorType: "agent", method: "DELETE" };

describe("DELETE /mcp durable release", () => {
  it.each(["finish", "during-admit", "before-send", "before-finish", "lost-terminal"])("%s", async mode => {
    const owner = { agentId: "agent", tokenHash: "test" };
    setUpstreamSession(owner, mode);
    const socket = new EventEmitter();
    const close = () => { Object.assign(socket, { destroyed: true }); socket.emit("close"); };
    const res = Object.assign(socket, {
      writeHead: vi.fn(), write: vi.fn(),
      end: () => {
        if (mode !== "before-finish") {
          Object.assign(socket, { writableFinished: true });
          socket.emit("finish");
        }
        close();
      }
    }) as unknown as ServerResponse;
    let commit!: () => void;
    const held = new Promise<void>(resolve => { commit = resolve; });
    const delivered = vi.fn(async () => { await held; return { ok: mode !== "lost-terminal" }; });
    const failed = vi.fn(async () => ({ ok: true }));
    const ledger = {
      admit: async () => { if (mode === "during-admit") close(); return { ok: true }; },
      prepare: async () => { if (mode === "before-send") close(); return { ok: true }; },
      delivered, failed
    } as unknown as ReleaseLedger;
    const onTerminal = vi.fn();
    await beginGatedResponse(res, { context, ledger, onTerminal, isCurrent: () => true });
    if (!res.destroyed) {
      beginSessionDelete(owner, mode);
      res.writeHead(200);
      res.end();
    }
    if (mode === "finish" || mode === "lost-terminal") {
      await vi.waitFor(() => expect(delivered).toHaveBeenCalledOnce());
      expect(onTerminal).not.toHaveBeenCalled();
    }
    commit();
    await vi.waitFor(() => expect(onTerminal).toHaveBeenCalledOnce());
    const reason = onTerminal.mock.calls[0][0];
    if (mode === "finish") expect(reason).toBeUndefined();
    else if (mode === "lost-terminal") expect(reason).toBe("response_terminal_unverified");
    else {
      expect(reason).toBe(mode === "during-admit" ? "client_closed" :
        mode === "before-send" ? "client_closed_before_send" : "client_closed_before_finish");
      expect(failed).toHaveBeenCalledWith(context, reason);
      expect(delivered).not.toHaveBeenCalled();
    }
    expect(deleteDeliveryError(reason, 200, true, 200, !!res.writableFinished)).toBe(reason);
    expect(ownsUpstreamSession(owner, mode)).toBe(mode === "during-admit");
  });

  it("requires complete matching 2xx and never overwrites a terminal failure", () => {
    expect(deleteDeliveryError(undefined, 204, true, 204, true)).toBeUndefined();
    expect(deleteDeliveryError(undefined, 500, true, 500, true)).toBe("upstream_status=500");
    expect(deleteDeliveryError(undefined, 200, false, 200, true)).toBe("delete_delivery_unverified");
    expect(deleteDeliveryError(undefined, 200, true, 503, true)).toBe("delete_delivery_unverified");
    expect(deleteDeliveryError(undefined, 200, true, 200, false)).toBe("delete_delivery_unverified");
    expect(deleteDeliveryError("authorization_revoked", 200, true, 200, true)).toBe("authorization_revoked");
  });

  it("keeps cancellation separate from upstream failures and missing receipts", () => {
    const category = (errorDetail: string, tool = "DELETE") =>
      classifyErrorCategory({ tool, outcome: "error", errorDetail }).category;
    expect(category("client_closed")).toBe("cancelled");
    expect(category("delete_closed_before_dispatch")).toBe("cancelled");
    expect(category("client_closed", "lucy_query")).toBe("upstream_failed");
    expect(category("response_terminal_unverified")).toBeNull();
    expect(category("upstream_status=500")).toBe("upstream_failed");
  });

  it("tracks per-session in-flight RPCs across session delete and persists cleanup receipts", async () => {
    const ownerA = { agentId: "agent-a", tokenHash: "tok-a" };
    const ownerB = { agentId: "agent-b", tokenHash: "tok-b" };
    setUpstreamSession(ownerA, "sess-1");
    setUpstreamSession(ownerB, "sess-1");
    const endA = beginSessionRequest(ownerA, "sess-1");
    expect(sessionInFlightCount(ownerA, "sess-1")).toBe(1);
    expect(sessionInFlightCount(ownerB, "sess-1")).toBe(0);
    // Deleting session ownership must not erase in-flight count until the active RPC settles.
    beginSessionDelete(ownerA, "sess-1");
    expect(sessionInFlightCount(ownerA, "sess-1")).toBe(1);

    const socket = new EventEmitter();
    const res = Object.assign(socket, { writeHead: vi.fn(), write: vi.fn(), end: vi.fn() }) as unknown as ServerResponse;
    const failed = vi.fn(async () => ({ ok: true }));
    const ledger = {
      admit: async () => ({ ok: true }),
      prepare: async () => ({ ok: true }),
      delivered: vi.fn(async () => ({ ok: true })),
      failed
    } as unknown as ReleaseLedger;
    await beginGatedResponse(res, {
      context,
      ledger,
      isCurrent: () => true,
      resolveCleanup: () => ({ sessionInflight: sessionInFlightCount(ownerA, "sess-1"), released: true, sessionDeleted: true })
    });
    Object.assign(socket, { destroyed: true });
    socket.emit("close");
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(failed).toHaveBeenCalledWith(context, "client_closed", {
      sessionInflight: 1,
      released: true,
      sessionDeleted: true
    });
    endA();
    expect(sessionInFlightCount(ownerA, "sess-1")).toBe(0);

    let summary = "";
    const rec = appendIngressReceived({
      operationId: "mcp_1",
      attemptId: "attempt_1",
      endpointId: "mcp-http",
      actor: "agent-a",
      actorType: "agent",
      method: "DELETE",
      sessionId: "sess-1",
      clientTraceId: "obs_trace_123",
      appender: (ev) => { summary = ev.resultSummary; return { ok: true, seq: 1 }; }
    });
    expect(rec.ok).toBe(true);
    expect(JSON.parse(summary).client_trace_id).toBe("obs_trace_123");
  });
});
