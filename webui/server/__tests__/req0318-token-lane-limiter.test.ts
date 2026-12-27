import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  CONCURRENCY_LIMIT_EXCEEDED,
  CONCURRENCY_LIMIT_HTTP_STATUS,
  TokenLaneLimiter,
  buildConcurrencyLimitBody,
  isLaneLimitRejection,
  resolveTokenLaneLimits,
  sendConcurrencyLimitExceeded
} from "../runtime/token-lane-limiter.js";

function fakeResponse() {
  const res = new EventEmitter() as unknown as ServerResponse;
  const mutable = res as unknown as Record<string, unknown>;
  mutable.writableEnded = false;
  mutable.destroyed = false;
  mutable.headersSent = false;
  let status = 0;
  let headers: Record<string, unknown> = {};
  let body = "";
  (res as unknown as { writeHead: (code: number, h: Record<string, unknown>) => void }).writeHead =
    (code, h) => {
      status = code;
      headers = h;
      mutable.headersSent = true;
    };
  (res as unknown as { end: (chunk: string) => void }).end = (chunk) => {
    body += chunk;
    mutable.writableEnded = true;
  };
  return { res, read: () => ({ status, headers, body }) };
}

describe("REQ-0318 TokenLaneLimiter", () => {
  it("resolves defaults with >=70% interactive reserve and <=30% batch cap", () => {
    const limits = resolveTokenLaneLimits();
    expect(limits.perToken).toEqual({ interactive: 8, batch: 2 });
    expect(limits.globalInteractive).toBe(34);
    expect(limits.globalBatch).toBe(14);
    expect(limits.waitMs).toEqual({ interactive: 500, batch: 0 });
    expect(limits.retryAfterMs).toBe(1_000);

    const repaired = resolveTokenLaneLimits({
      globalTotal: 10,
      globalInteractive: 99,
      globalBatch: 99
    });
    expect(repaired.globalInteractive).toBe(7);
    expect(repaired.globalBatch).toBe(3);
  });

  it("enforces per-token interactive limits and makes release idempotent", () => {
    const limiter = new TokenLaneLimiter({ perToken: { interactive: 2 } });
    const leases = [];
    for (let index = 0; index < 2; index += 1) {
      const result = limiter.tryAcquire("token-a", "interactive");
      expect(result.allowed).toBe(true);
      if (result.allowed) leases.push(result.lease);
    }
    const rejected = limiter.tryAcquire("token-a", "interactive");
    expect(isLaneLimitRejection(rejected)).toBe(true);
    if (!rejected.allowed && rejected.reason === "lane_limit") {
      expect(rejected.scope).toBe("token");
      expect(rejected.retryAfterMs).toBe(1_000);
      expect(rejected.retryAfterSeconds).toBe(1);
    }
    expect(limiter.snapshot().interactive).toMatchObject({
      in_flight: 2,
      queued: 0,
      rejected_429_total: 1
    });

    leases[0]!.release();
    leases[0]!.release();
    expect(limiter.snapshot().interactive.in_flight).toBe(1);
    const again = limiter.tryAcquire("token-a", "interactive");
    expect(again.allowed).toBe(true);
  });

  it("keeps interactive and batch lanes separate and refuses batch immediately", async () => {
    const limiter = new TokenLaneLimiter({
      perToken: { interactive: 2, batch: 1 }
    });
    const batch = limiter.tryAcquire("token-a", "batch");
    expect(batch.allowed).toBe(true);
    const second = limiter.tryAcquire("token-a", "batch");
    expect(isLaneLimitRejection(second)).toBe(true);

    const interactive = await limiter.acquire("token-a", "interactive");
    expect(interactive.allowed).toBe(true);
    expect(limiter.snapshot().batch).toMatchObject({ in_flight: 1, rejected_429_total: 1 });
    expect(limiter.snapshot().interactive).toMatchObject({ in_flight: 1, rejected_429_total: 0 });
  });

  it("waits for an interactive slot and records wait_duration_ms", async () => {
    const limiter = new TokenLaneLimiter({ perToken: { interactive: 1 } });
    const first = await limiter.acquire("token-a", "interactive");
    expect(first.allowed).toBe(true);

    const pending = limiter.acquire("token-a", "interactive", { timeoutMs: 400 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(limiter.snapshot().interactive.queued).toBe(1);
    if (first.allowed) first.lease.release();

    const second = await pending;
    expect(second.allowed).toBe(true);
    const snapshot = limiter.snapshot().interactive;
    expect(snapshot.queued).toBe(0);
    expect(snapshot.in_flight).toBe(1);
    expect(snapshot.rejected_429_total).toBe(0);
    expect(snapshot.wait_duration_ms.count).toBe(1);
    expect(snapshot.wait_duration_ms.total).toBeGreaterThanOrEqual(10);
    expect(snapshot.wait_duration_ms.max).toBeGreaterThanOrEqual(10);
    if (second.allowed) second.lease.release();
  });

  it("rejects an interactive waiter after the short wait expires", async () => {
    const limiter = new TokenLaneLimiter({ perToken: { interactive: 1 } });
    const first = await limiter.acquire("token-a", "interactive");
    expect(first.allowed).toBe(true);

    const rejected = await limiter.acquire("token-a", "interactive", { timeoutMs: 25 });
    expect(isLaneLimitRejection(rejected)).toBe(true);
    if (!rejected.allowed && rejected.reason === "lane_limit") {
      expect(rejected.scope).toBe("token");
    }
    const snapshot = limiter.snapshot().interactive;
    expect(snapshot.queued).toBe(0);
    expect(snapshot.rejected_429_total).toBe(1);
    expect(snapshot.wait_duration_ms.count).toBe(1);
    if (first.allowed) first.lease.release();
  });

  it("cancels a waiter via AbortSignal without counting a 429", async () => {
    const limiter = new TokenLaneLimiter({ perToken: { interactive: 1 } });
    const first = await limiter.acquire("token-a", "interactive");
    expect(first.allowed).toBe(true);
    const controller = new AbortController();
    const pending = limiter.acquire("token-a", "interactive", {
      timeoutMs: 500,
      signal: controller.signal
    });
    controller.abort();
    const result = await pending;
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.reason).toBe("cancelled");
    expect(limiter.snapshot().interactive.queued).toBe(0);
    expect(limiter.snapshot().interactive.rejected_429_total).toBe(0);
    if (first.allowed) first.lease.release();
  });

  it("enforces global lane pools across tokens", () => {
    const limiter = new TokenLaneLimiter({
      perToken: { interactive: 100, batch: 100 },
      globalTotal: 10
    });
    const interactiveLeases = [];
    for (let index = 0; index < 7; index += 1) {
      const result = limiter.tryAcquire(`token-${index}`, "interactive");
      expect(result.allowed).toBe(true);
      if (result.allowed) interactiveLeases.push(result.lease);
    }
    const interactiveRejected = limiter.tryAcquire("token-x", "interactive");
    expect(isLaneLimitRejection(interactiveRejected)).toBe(true);
    if (!interactiveRejected.allowed && interactiveRejected.reason === "lane_limit") {
      expect(interactiveRejected.scope).toBe("global");
    }

    for (let index = 0; index < 3; index += 1) {
      const batch = limiter.tryAcquire(`token-${index}`, "batch");
      expect(batch.allowed).toBe(true);
    }
    const batchRejected = limiter.tryAcquire("token-y", "batch");
    expect(isLaneLimitRejection(batchRejected)).toBe(true);
    if (!batchRejected.allowed && batchRejected.reason === "lane_limit") {
      expect(batchRejected.scope).toBe("global");
    }
    for (const lease of interactiveLeases) lease.release();
  });

  it("builds and sends the standard 429 CONCURRENCY_LIMIT_EXCEEDED response", () => {
    const body = buildConcurrencyLimitBody({ lane: "batch", retryAfterMs: 1_000, scope: "token" });
    expect(body).toEqual({
      ok: false,
      error: {
        code: CONCURRENCY_LIMIT_EXCEEDED,
        message: expect.any(String),
        lane: "batch",
        retryable: true,
        retryAfterMs: 1_000,
        scope: "token"
      }
    });

    const fake = fakeResponse();
    const sent = sendConcurrencyLimitExceeded(fake.res, {
      lane: "batch",
      retryAfterMs: 1_000,
      scope: "token"
    });
    expect(sent.sent).toBe(true);
    expect(fake.read().status).toBe(CONCURRENCY_LIMIT_HTTP_STATUS);
    expect(fake.read().headers).toEqual({
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "1"
    });
    const parsed = JSON.parse(fake.read().body);
    expect(parsed).toMatchObject({
      ok: false,
      error: {
        code: CONCURRENCY_LIMIT_EXCEEDED,
        lane: "batch",
        retryable: true,
        retryAfterMs: 1_000
      }
    });

    const closed = fakeResponse();
    (closed.res as unknown as { writableEnded: boolean }).writableEnded = true;
    expect(
      sendConcurrencyLimitExceeded(closed.res, { lane: "batch", retryAfterMs: 1_000 }).sent
    ).toBe(false);
  });
});
