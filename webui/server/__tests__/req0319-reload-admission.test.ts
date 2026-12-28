import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as work from "../runtime/mcp-process-work.js";
import { beginInstanceShutdown, markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";

type FakeResponse = ServerResponse & { writes: string[] };

function fakeResponse(): FakeResponse {
  const res = new EventEmitter() as unknown as FakeResponse;
  const mutable = res as unknown as Record<string, unknown>;
  res.writes = [];
  mutable.headersSent = true;
  mutable.writableEnded = false;
  mutable.destroyed = false;
  (res as unknown as { write: (chunk: unknown, callback?: (error?: Error | null) => void) => boolean }).write = (chunk, callback) => {
    res.writes.push(String(chunk));
    callback?.(null);
    return true;
  };
  (res as unknown as { end: () => FakeResponse }).end = () => {
    mutable.writableEnded = true;
    res.emit("finish");
    return res;
  };
  return res;
}

afterEach(() => {
  work.resetMcpReloadWorkForTests();
  resetProcessDrainForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("REQ-0319 reload admission queue and SSE drain", () => {
  it("notifies an established SSE stream before closing it on reload", () => {
    markProcessServing();
    const res = fakeResponse();
    work.registerReloadSseSubscription(res);
    const lease = work.acquireMcpReloadWindow("reload-sse", Date.now() + 2_000);
    const payload = res.writes.join("");
    expect(payload).toContain("event: lucy_runtime_reload");
    const retryMs = Number(payload.match(/retry: (\d+)/)?.[1]);
    expect(retryMs).toBeGreaterThanOrEqual(1_000);
    expect(retryMs).toBeLessThanOrEqual(2_000);
    expect(payload).toContain("EXECUTION_RUNTIME_RELOADING");
    expect(res.writableEnded).toBe(true);
    expect(res.listenerCount("close")).toBe(0);
    lease.release();
  });

  it("counts released waiters and times out at the configured budget", async () => {
    vi.useFakeTimers();
    markProcessServing();
    const released = fakeResponse();
    const lease = work.acquireMcpReloadWindow("reload-release", Date.now() + 60_000);
    const pending = work.waitForReloadAdmission(released);
    expect(pending).toBeDefined();
    lease.release();
    await pending;
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(1);
    expect(released.listenerCount("close")).toBe(0);

    const timedOut = fakeResponse();
    const secondLease = work.acquireMcpReloadWindow("reload-timeout", Date.now() + 60_000);
    const timeoutPromise = work.waitForReloadAdmission(timedOut);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(timedOut.listenerCount("close")).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await timeoutPromise;
    expect(timedOut.listenerCount("close")).toBe(0);
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(1);
    secondLease.release();
  });

  it("records 503 rejection telemetry", () => {
    work.noteReload503Rejection();
    expect(work.getReloadAdmissionTelemetry().rejected503Count).toBe(1);
  });

  it("wakes admission waiters with reload_failed when the reload fails", async () => {
    markProcessServing();
    const res = fakeResponse();
    const lease = work.acquireMcpReloadWindow("reload-failed", Date.now() + 60_000);
    const pending = work.waitForReloadAdmission(res);
    lease.release("failed");
    expect(await pending).toBe("reload_failed");
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(0);
  });

  it("wakes admission waiters with draining when the process enters DRAINING", async () => {
    markProcessServing();
    const res = fakeResponse();
    const lease = work.acquireMcpReloadWindow("reload-draining", Date.now() + 60_000);
    const pending = work.waitForReloadAdmission(res);
    void beginInstanceShutdown({ drainBudgetMs: 50 });
    expect(await pending).toBe("draining");
    lease.release("failed");
  });

  it("re-checks a stream after handshake when reload starts before headers are sent", () => {
    markProcessServing();
    const res = fakeResponse();
    const mutable = res as unknown as { headersSent: boolean };
    mutable.headersSent = false;
    let notified = 0;
    work.registerReloadSseSubscription(res, () => { notified += 1; });
    expect(work.notifyReloadSseSubscription(res, { reason: work.EXECUTION_RUNTIME_RELOADING })).toBe(false);
    expect(res.writes).toHaveLength(0);
    mutable.headersSent = true;
    expect(work.notifyReloadSseSubscription(res, { reason: work.EXECUTION_RUNTIME_RELOADING })).toBe(true);
    expect(res.writes.join("")).toContain("event: lucy_runtime_reload");
    expect(notified).toBe(1);
    expect(res.writableEnded).toBe(true);
  });

  it("flushes a notice queued before headers even after the reload window closed", () => {
    markProcessServing();
    const res = fakeResponse();
    const mutable = res as unknown as { headersSent: boolean };
    mutable.headersSent = false;
    let notified = 0;
    work.registerReloadSseSubscription(res, () => { notified += 1; });
    const lease = work.acquireMcpReloadWindow("reload-pending", Date.now() + 60_000);
    expect(work.notifyReloadSseSubscription(res, { reason: work.EXECUTION_RUNTIME_RELOADING, generation: 7 })).toBe(false);
    lease.release();
    expect(res.writes).toHaveLength(0);
    mutable.headersSent = true;
    expect(work.flushPendingReloadSseNotice(res)).toBe(true);
    expect(res.writes.join("")).toContain("event: lucy_runtime_reload");
    expect(res.writes.join("")).toContain('"generation":7');
    expect(notified).toBe(1);
    expect(res.writableEnded).toBe(true);
    expect(work.flushPendingReloadSseNotice(res)).toBe(false);
  });

  it("writes only one reload notice per stream even if notified twice", () => {
    markProcessServing();
    const res = fakeResponse();
    work.registerReloadSseSubscription(res);
    expect(work.notifyReloadSseSubscription(res, { reason: work.EXECUTION_RUNTIME_RELOADING })).toBe(true);
    expect(work.notifyReloadSseSubscription(res, { reason: work.EXECUTION_RUNTIME_RELOADING })).toBe(false);
    expect(res.writes).toHaveLength(1);
  });
});
