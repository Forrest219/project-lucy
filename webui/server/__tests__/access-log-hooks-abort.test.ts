import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { configureAccessLogForTests, flushAccessLogForTests } from "../runtime/http-access-log";
import { snapshotInFlightRequests } from "../runtime/in-flight-requests";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "access-log-abort-"));
  configureAccessLogForTests({ ktxUiDir: dir });
});

afterEach(async () => {
  configureAccessLogForTests({ ktxUiDir: null });
  await rm(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("global access-log hooks", () => {
  it("logs a client-aborted request as clientAborted and clears it from the in-flight registry", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    app.get("/api/__test/slow", async () => {
      await sleep(400);
      return { ok: true };
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    try {
      const { port } = app.server.address() as AddressInfo;
      await new Promise<void>((resolve) => {
        const req = httpRequest({ host: "127.0.0.1", port, path: "/api/__test/slow?token=abc", method: "GET" });
        req.on("error", () => resolve());
        req.end();
        setTimeout(() => { req.destroy(); resolve(); }, 80);
      });
      await sleep(150);
      expect(snapshotInFlightRequests().filter((e) => e.route === "/api/__test/slow")).toHaveLength(0);
      await sleep(400);
      await flushAccessLogForTests();
      const lines = (await readFile(path.join(dir, "http-access.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
      const mine = lines.filter((e) => e.route === "/api/__test/slow");
      expect(mine).toHaveLength(1);
      expect(mine[0].clientAborted).toBe(true);
      expect(JSON.stringify(mine[0])).not.toContain("abc");
    } finally {
      await app.close();
    }
  });

  it("logs unmatched routes with a fixed label, never the raw path", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      await app.inject({ method: "GET", url: "/api/__no_such_route/secret-looking-id-123" });
      await flushAccessLogForTests();
      const raw = await readFile(path.join(dir, "http-access.jsonl"), "utf8");
      expect(raw).not.toContain("secret-looking-id-123");
      expect(raw).toContain("<unmatched>");
    } finally {
      await app.close();
    }
  });
});
