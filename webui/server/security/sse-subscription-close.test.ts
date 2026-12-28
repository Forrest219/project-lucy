import { createServer, get, type ServerResponse, type IncomingMessage } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { beginSessionDelete, ownsUpstreamSession, setUpstreamSession, watchSessionDelete } from "../proxy/upstream-session.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import type { ReleaseLedger, ReleaseOperationContext } from "./ledger.js";
import { forwardDurableSubscription, type SubscriptionFailure } from "./sse-subscription.js";

const context: ReleaseOperationContext = {
  operationId: "sse-close", actor: "agent", actorType: "agent", method: "GET"
};
const frame = 'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';

async function exercise(action: (stream: {
  writer: ServerResponse; client: IncomingMessage; revoke(): void;
  begin(): (ok: boolean) => void; reload(): void;
}) => void, onFramePrepare?: () => void) {
  let writer!: ServerResponse;
  const owner = { agentId: "agent", tokenHash: "token" };
  const id = "sse-session";
  setUpstreamSession(owner, id);
  let current = true;
  let reload = false;
  let downstream!: ServerResponse;
  let failure: SubscriptionFailure | undefined;
  const failed = vi.fn(async () => ({ ok: true }));
  const delivered = vi.fn(async () => ({ ok: true }));
  const accept = async () => ({ ok: true });
  const prepare = async (op: ReleaseOperationContext) => {
    if (op.method === "GET/SSE") onFramePrepare?.();
    return { ok: true };
  };
  const ledger = { admit: accept, prepare, failed, delivered } as unknown as ReleaseLedger;
  const upstream = createServer((_req, res) => {
    writer = res;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
  });
  const start = async (server: typeof upstream) => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  };
  const url = await start(upstream);
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const proxy = createServer((_req, res) => {
    downstream = res;
    get(url, source => {
      void forwardDurableSubscription(source, res, {
        ledger, context, isCurrent: () => current && ownsUpstreamSession(owner, id),
        isAuthorized: () => current, isGracefulReload: () => reload,
        watchDelete: listener => watchSessionDelete(owner, id, listener),
        onFailure: reason => { failure = reason; }, onSettled: finish
      });
    });
  });
  try {
    const proxyUrl = await start(proxy);
    const client = await new Promise<IncomingMessage>(resolve => { get(proxyUrl, resolve); });
    let bytes = 0;
    client.on("data", chunk => { bytes += chunk.length; });
    client.on("error", () => {});
    const closed = new Promise<void>(resolve => client.once("close", resolve));
    action({
      writer, client, revoke: () => { current = false; },
      begin: () => beginSessionDelete(owner, id),
      reload: () => { reload = true; downstream.end(); }
    });
    await Promise.all([done, closed]);
    expect(bytes).toBe(0);
    if (failure) {
      expect(failed).toHaveBeenCalledWith(context, failure);
      expect(delivered).not.toHaveBeenCalled();
    } else {
      expect(client.complete).toBe(true);
      expect(delivered).toHaveBeenCalledWith(context);
      expect(failed).not.toHaveBeenCalled();
    }
    return failure;
  } finally {
    for (const server of [proxy, upstream]) {
      server.closeAllConnections();
      server.close();
    }
  }
}

describe("SSE close evidence", () => {
  it("delivers only a complete idle EOF", async () => {
    expect(await exercise(({ writer }) => writer.end())).toBeUndefined();
  });
  it("preserves downstream close as a failed handoff even without DELETE", async () => {
    expect(await exercise(({ client }) => client.destroy())).toBe("subscription_client_closed");
  });
  it("does not confuse upstream reset with downstream cleanup", async () => {
    expect(await exercise(({ writer }) => writer.destroy())).toBe("subscription_upstream_reset");
  });
  it("rejects partial and malformed frames", async () => {
    expect(await exercise(({ writer }) => writer.end("data: x"))).toBe("subscription_partial_frame");
    expect(await exercise(({ writer }) => writer.end("data: []\n\n"))).toBe("subscription_invalid_frame");
  });
  it("never sends after ownership loss", async () => {
    expect(await exercise(({ writer, revoke }) => { revoke(); writer.end(frame); })).toBe("subscription_admission_revoked");
  });
  it("only finishes idle EOF after successful owned DELETE in either order", async () => {
    expect(await exercise(({ writer, begin }) => { begin()(true); writer.end(); })).toBeUndefined();
    expect(await exercise(({ writer, begin }) => {
      const confirm = begin();
      writer.end();
      setTimeout(() => confirm(true), 25);
    })).toBeUndefined();
  });
  it("rejects a failed DELETE even after EOF", async () => {
    expect(await exercise(({ writer, begin }) => {
      const confirm = begin();
      writer.end();
      setTimeout(() => confirm(false), 25);
    })).toBe("subscription_delete_failed");
  });
  it("does not excuse revocation, a late frame, partial EOF or reset with DELETE", async () => {
    expect(await exercise(({ writer, begin, revoke }) => {
      begin()(true); revoke(); writer.end();
    })).toBe("subscription_admission_revoked");
    expect(await exercise(({ writer, begin }) => {
      begin()(true); writer.end(frame);
    })).toBe("subscription_frame_not_released");
    expect(await exercise(({ writer, begin }) => {
      begin()(true); writer.end("data:");
    })).toBe("subscription_partial_frame");
    expect(await exercise(({ writer, begin }) => {
      begin()(true); writer.destroy();
    })).toBe("subscription_upstream_reset");
  });
  it("fails the frame and the stream if DELETE interrupts durable prepare", async () => {
    let interrupt!: () => void;
    expect(await exercise(({ writer, begin }) => {
      interrupt = () => begin()(true);
      writer.write(frame);
    }, () => interrupt())).toBe("subscription_frame_not_released");
  });
  it("bounds DELETE confirmation without changing the production timeout", async () => {
    try {
      expect(await exercise(({ begin }) => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        begin();
        vi.advanceTimersByTime(30_000);
      })).toBe("subscription_timeout");
    } finally {
      vi.useRealTimers();
    }
  });
  it("isolates owner, token, session and re-issued id, and detaches old watchers", () => {
    const owner = { agentId: "a", tokenHash: "b" };
    const listener = vi.fn();
    setUpstreamSession(owner, "one");
    const detach = watchSessionDelete(owner, "one", listener);
    beginSessionDelete({ ...owner, agentId: "c" }, "one")(true);
    beginSessionDelete({ ...owner, tokenHash: "c" }, "one")(true);
    beginSessionDelete(owner, "two")(true);
    expect(ownsUpstreamSession(owner, "one")).toBe(true);
    detach();
    beginSessionDelete(owner, "one")(true);
    expect(ownsUpstreamSession(owner, "one")).toBe(false);
    setUpstreamSession(owner, "one");
    beginSessionDelete(owner, "one")(true);
    expect(listener).not.toHaveBeenCalled();
  });
  it("preserves planned reload after the downstream finish", async () => {
    expect(await exercise(({ reload }) => reload())).toBeUndefined();
  });
  it.each([
    ["subscription_client_closed", "cancelled"], ["subscription_upstream_reset", "upstream_failed"],
    ["subscription_timeout", "timeout"], ["subscription_unknown_close", null],
    ["subscription_closed_before_finish", "upstream_failed"], ["subscription_frame_not_released", null]
  ])("classifies %s without changing historical failures", (errorDetail, category) => {
    expect(classifyErrorCategory({ outcome: "error", errorDetail }).category).toBe(category);
  });
});
