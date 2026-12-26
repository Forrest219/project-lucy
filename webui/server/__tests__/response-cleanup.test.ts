import { createServer, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  onResponseCleanup,
  responseCloseListenerCount,
  responseFinishListenerCount
} from "../proxy/response-cleanup.js";

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

describe("REQ-0316 G-04 onResponseCleanup", () => {
  it("keeps close and finish listener counts at 1 across many registrations", async () => {
    const warnings: string[] = [];
    const onWarning = (warning: Error) => {
      warnings.push(String(warning));
    };
    process.on("warning", onWarning);

    const pending: ServerResponse[] = [];
    const server = createServer((_req, res) => {
      pending.push(res);
      const closeBefore = responseCloseListenerCount(res);
      const finishBefore = responseFinishListenerCount(res);
      for (let i = 0; i < 12; i += 1) {
        onResponseCleanup(res, () => undefined);
      }
      expect(responseCloseListenerCount(res)).toBe(closeBefore + 1);
      expect(responseFinishListenerCount(res)).toBe(finishBefore + 1);
      res.end("ok");
    });
    const port = await listen(server);
    try {
      await Promise.all(
        Array.from({ length: 100 }, () => fetch(`http://127.0.0.1:${port}/`))
      );
      expect(pending).toHaveLength(100);
      expect(warnings.filter((text) => text.includes("MaxListenersExceededWarning"))).toEqual([]);
    } finally {
      process.off("warning", onWarning);
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("runs each registered callback once on finish", async () => {
    let calls = 0;
    const server = createServer((_req, res) => {
      onResponseCleanup(res, () => {
        calls += 1;
      });
      onResponseCleanup(res, () => {
        calls += 1;
      });
      res.end("ok");
    });
    const port = await listen(server);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      expect(await response.text()).toBe("ok");
      await new Promise((resolve) => setImmediate(resolve));
      expect(calls).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
