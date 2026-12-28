import { createServer, get, type ServerResponse, type IncomingMessage } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import type { ReleaseLedger, ReleaseOperationContext } from "./ledger.js";
import { forwardDurableSubscription, type SubscriptionFailure } from "./sse-subscription.js";

const context: ReleaseOperationContext = {
  operationId: "sse-close", actor: "agent", actorType: "agent", method: "GET"
};
const frame = 'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';

async function exercise(action: (stream: {
  writer: ServerResponse; client: IncomingMessage; revoke(): void;
}) => void) {
  let writer!: ServerResponse;
  let current = true;
  let failure: SubscriptionFailure | undefined;
  const failed = vi.fn(async () => ({ ok: true }));
  const delivered = vi.fn(async () => ({ ok: true }));
  const accept = async () => ({ ok: true });
  const ledger = { admit: accept, prepare: accept, failed, delivered } as unknown as ReleaseLedger;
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
    get(url, source => {
      void forwardDurableSubscription(source, res, {
        ledger, context, isCurrent: () => current,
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
    action({ writer, client, revoke: () => { current = false; } });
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
  it.each([
    ["subscription_client_closed", "cancelled"], ["subscription_upstream_reset", "upstream_failed"],
    ["subscription_timeout", "timeout"], ["subscription_unknown_close", null],
    ["subscription_closed_before_finish", "upstream_failed"], ["subscription_frame_not_released", null]
  ])("classifies %s without changing historical failures", (errorDetail, category) => {
    expect(classifyErrorCategory({ outcome: "error", errorDetail }).category).toBe(category);
  });
});
