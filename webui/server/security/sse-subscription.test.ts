import { createServer, get, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { ReleaseLedger, ReleaseOperationContext } from "./ledger.js";
import { SseSubscriptionFrames } from "./sse-subscription-frames.js";
import { forwardDurableSubscription } from "./sse-subscription.js";

const context: ReleaseOperationContext = {
  operationId: "sse-fixture", actor: "local-agent", actorType: "agent", method: "GET"
};

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return (server.address() as AddressInfo).port;
}

function close(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

describe("authenticated SSE subscription frames", () => {
  it("handles CRLF across chunks, multiline data, comments and BOM without leaking comment contents", () => {
    const parser = new SseSubscriptionFrames(512);
    expect([...parser.read(Buffer.from("\uFEFF: sensitive comment\r"))]).toEqual([]);
    expect([...parser.read(Buffer.from("\n\r"))].map(String)).toEqual([": keep-alive\n\n"]);
    expect([...parser.read(Buffer.from(
      '\n data: ignored\rdata: {"jsonrpc":"2.0",\r\ndata: "method":"notifications/tools/list_changed"}\n\n'
    ))].map(String)).toEqual(['data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n']);
    expect(parser.hasPartialFrame).toBe(false);
  });

  it("bounds retained bytes and refuses uncorrelated business results, malformed UTF-8 and empty batches", () => {
    expect(() => [...new SseSubscriptionFrames(8).read(Buffer.from("data: too big"))]).toThrow("sse_frame_too_large");
    for (const frame of [
      Buffer.from('data: {"jsonrpc":"2.0","id":1,"result":{"rows":[[123]]}}\n\n'),
      Buffer.from("data: []\n\n"),
      Buffer.from([0xc3, 10, 10])
    ]) {
      expect(() => [...new SseSubscriptionFrames(512).read(frame)]).toThrow();
    }
  });

  it("flushes a live HTTP subscription, then holds each frame until its own durable proof", async () => {
    let writer!: ServerResponse;
    const upstream = createServer((_req, res) => {
      writer = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.flushHeaders();
    });
    const port = await listen(upstream);
    let commitFrame!: () => void;
    const prepare = vi.fn(async (release: ReleaseOperationContext) => {
      if (release.operationId !== context.operationId) {
        await new Promise<void>((resolve) => { commitFrame = resolve; });
      }
      return { ok: true };
    });
    const failed = vi.fn(async () => ({ ok: true }));
    const delivered = vi.fn(async () => ({ ok: true }));
    const ledger = { prepare, failed, delivered, admit: vi.fn(async () => ({ ok: true })) } as unknown as ReleaseLedger;
    const proxy = createServer((_req, res) => {
      get({ hostname: "127.0.0.1", port }, (source) => {
        void forwardDurableSubscription(source, res, { ledger, context, isCurrent: () => true });
      });
    });
    const proxyPort = await listen(proxy);
    try {
      const response = await fetch(`http://127.0.0.1:${proxyPort}/stream`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      const reader = response.body!.getReader();
      let bodyRead = false;
      const next = reader.read().then((item) => { bodyRead = true; return item; });
      writer.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n');
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
      expect(prepare.mock.calls[1][0].operationId).toBe("sse-fixture.event.1");
      expect(bodyRead).toBe(false);
      commitFrame();
      expect(Buffer.from((await next).value!).toString()).toBe(
        'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n'
      );
      writer.end();
      expect((await reader.read()).done).toBe(true);
      await vi.waitFor(() => expect(delivered).toHaveBeenCalledTimes(2));
      expect(failed).not.toHaveBeenCalled();
    } finally {
      await close(proxy);
      await close(upstream);
    }
  });

  it("stops before the next frame on a lost delivery ACK and never rewrites the sent frame as failed", async () => {
    const { Readable } = await import("node:stream");
    const { EventEmitter } = await import("node:events");
    const frame = 'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';
    const source = Readable.from([Buffer.from(frame + frame)]);
    const target = Object.assign(new EventEmitter(), {
      writeHead() {}, statusCode: 200, flushHeaders() {},
      write: vi.fn((_bytes: Buffer, done: () => void) => done()),
      destroy: vi.fn()
    });
    const delivered = vi.fn(async () => ({ ok: false }));
    const failed = vi.fn(async () => ({ ok: true }));
    const ledger = {
      prepare: async () => ({ ok: true }), admit: async () => ({ ok: true }), delivered, failed
    } as unknown as ReleaseLedger;
    await forwardDurableSubscription(
      source as unknown as import("node:http").IncomingMessage,
      target as unknown as ServerResponse,
      { ledger, context, isCurrent: () => true }
    );
    expect(target.write).toHaveBeenCalledTimes(1);
    expect(target.destroy).toHaveBeenCalledTimes(1);
    expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ operationId: "sse-fixture.event.1" }));
    expect(failed).toHaveBeenCalledExactlyOnceWith(context, "subscription_closed_before_finish");
  });
});
