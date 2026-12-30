import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as work from "../runtime/mcp-process-work.js";
import { beginInstanceShutdown, markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";

function fakeResponse(): ServerResponse {
  return new EventEmitter() as ServerResponse;
}

afterEach(() => {
  work.resetMcpReloadWorkForTests();
  resetProcessDrainForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("REQ-0319 shared index switch admission", () => {
  it("keeps admission waiters pending through the inner reload window until finish('ready')", async () => {
    markProcessServing();
    const res = fakeResponse();
    const switchLease = work.beginSharedIndexSwitch();
    const pending = work.waitForReloadAdmission(res);
    expect(pending).toBeDefined();

    // Inner window may complete ok; waiters must NOT be released early.
    const innerLease = work.acquireMcpReloadWindow("index-switch-inner", Date.now() + 60_000);
    innerLease.release("ok");

    let settled = false;
    void pending?.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    switchLease.finish("ready");
    expect(await pending).toBe("ready");
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(1);
    expect(res.listenerCount("close")).toBe(0);
  });

  it("wakes admission waiters with reload_failed when the switch fails", async () => {
    markProcessServing();
    const res = fakeResponse();
    const switchLease = work.beginSharedIndexSwitch();
    const pending = work.waitForReloadAdmission(res);
    switchLease.finish("failed");
    expect(await pending).toBe("reload_failed");
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(0);
  });

  it("allows repeated finish but a stale finish must not affect the next switch generation", async () => {
    markProcessServing();
    const res = fakeResponse();
    const firstLease = work.beginSharedIndexSwitch();
    const firstPending = work.waitForReloadAdmission(res);
    firstLease.finish("ready");
    expect(await firstPending).toBe("ready");

    // Repeat finish on the stale lease: must be a no-op.
    firstLease.finish("failed");
    firstLease.finish("ready");

    const nextRes = fakeResponse();
    const secondLease = work.beginSharedIndexSwitch();
    const secondPending = work.waitForReloadAdmission(nextRes);
    firstLease.finish("failed");
    let settled = false;
    void secondPending?.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    secondLease.finish("ready");
    expect(await secondPending).toBe("ready");
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(2);
  });

  it("times out at the independent 40000ms switch budget measured from enqueue", async () => {
    vi.useFakeTimers();
    markProcessServing();
    const switchLease = work.beginSharedIndexSwitch();

    const first = fakeResponse();
    const firstPending = work.waitForReloadAdmission(first);
    expect(firstPending).toBeDefined();

    // Second waiter enqueued 20s later has its own fresh budget.
    await vi.advanceTimersByTimeAsync(20_000);
    const second = fakeResponse();
    const secondPending = work.waitForReloadAdmission(second);

    // First reaches its 40s total at t=40s.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await firstPending).toBe("timeout");
    expect(first.listenerCount("close")).toBe(0);

    // Second is still pending: it started at t=20s, so it times out at t=60s.
    let secondSettled = false;
    void secondPending?.then(() => { secondSettled = true; });
    await vi.advanceTimersByTimeAsync(1);
    expect(secondSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(await secondPending).toBe("timeout");
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(0);
    switchLease.finish("failed");
  });

  it("honours an explicit LUCY_RELOAD_HOLD_TIMEOUT_MS during a switch", async () => {
    vi.useFakeTimers();
    vi.stubEnv("LUCY_RELOAD_HOLD_TIMEOUT_MS", "3000");
    markProcessServing();
    const switchLease = work.beginSharedIndexSwitch();
    const res = fakeResponse();
    const pending = work.waitForReloadAdmission(res);
    await vi.advanceTimersByTimeAsync(2_999);
    let settled = false;
    void pending?.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(await pending).toBe("timeout");
    switchLease.finish("failed");
  });

  it("keeps the plain reload default at 4s while a switch uses the 40s default", async () => {
    vi.useFakeTimers();
    markProcessServing();

    const plain = fakeResponse();
    const plainLease = work.acquireMcpReloadWindow("plain-reload", Date.now() + 60_000);
    const plainPending = work.waitForReloadAdmission(plain);
    await vi.advanceTimersByTimeAsync(3_999);
    let plainSettled = false;
    void plainPending?.then(() => { plainSettled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(plainSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await plainPending).toBe("timeout");
    plainLease.release();

    const switchLease = work.beginSharedIndexSwitch();
    const switched = fakeResponse();
    const switchedPending = work.waitForReloadAdmission(switched);
    await vi.advanceTimersByTimeAsync(4_000);
    let switchedSettled = false;
    void switchedPending?.then(() => { switchedSettled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(switchedSettled).toBe(false);
    switchLease.finish("ready");
    expect(await switchedPending).toBe("ready");
  });

  it("returns reload_failed without occupying a queue slot when the queue is full", async () => {
    vi.useFakeTimers();
    markProcessServing();
    vi.stubEnv("LUCY_RELOAD_HOLD_MAX_QUEUE", "1");
    const switchLease = work.beginSharedIndexSwitch();

    const first = fakeResponse();
    const firstPending = work.waitForReloadAdmission(first);
    expect(firstPending).toBeDefined();

    // Queue is now full: the next admission must fail fast and NOT take a slot.
    const overflow = fakeResponse();
    const overflowPending = work.waitForReloadAdmission(overflow);
    expect(overflowPending).toBeDefined();
    expect(await overflowPending).toBe("reload_failed");

    // The full-queue failure must not count as released work.
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(0);

    // Capacity frees exactly as if the overflow call never queued.
    switchLease.finish("ready");
    expect(await firstPending).toBe("ready");

    const nextLease = work.beginSharedIndexSwitch();
    const next = fakeResponse();
    const nextPending = work.waitForReloadAdmission(next);
    expect(nextPending).toBeDefined();
    nextLease.finish("ready");
    expect(await nextPending).toBe("ready");
  });

  it("cleans up with aborted when the waiting response disconnects", async () => {
    markProcessServing();
    const switchLease = work.beginSharedIndexSwitch();
    const res = fakeResponse();
    const pending = work.waitForReloadAdmission(res);
    expect(res.listenerCount("close")).toBe(1);
    res.emit("close");
    expect(await pending).toBe("aborted");
    expect(res.listenerCount("close")).toBe(0);
    expect(work.getReloadAdmissionTelemetry().bufferedRequestsReleased).toBe(0);
    switchLease.finish("ready");
  });

  it("wakes admission waiters with draining when the process enters DRAINING during a switch", async () => {
    markProcessServing();
    const switchLease = work.beginSharedIndexSwitch();
    const res = fakeResponse();
    const pending = work.waitForReloadAdmission(res);
    void beginInstanceShutdown({ drainBudgetMs: 50 });
    expect(await pending).toBe("draining");
    switchLease.finish("failed");
  });

  it("does not extend a shorter nested reload deadline", async () => {
    vi.useFakeTimers();
    markProcessServing();
    const gate = work.beginSharedIndexSwitch();
    const reload = work.acquireMcpReloadWindow("short-deadline", Date.now() + 500);
    const pending = work.waitForReloadAdmission(fakeResponse());
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toBe("timeout");
    reload.release();
    gate.finish("ready");
  });

  it("fails waiters when nested execution verification fails", async () => {
    markProcessServing();
    const gate = work.beginSharedIndexSwitch();
    const pending = work.waitForReloadAdmission(fakeResponse());
    const reload = work.acquireMcpReloadWindow("failed-activation", Date.now() + 60_000);
    reload.release("failed");
    gate.finish("failed");
    expect(await pending).toBe("reload_failed");
  });

  it("returns undefined when no switch or reload window is active", () => {
    markProcessServing();
    const res = fakeResponse();
    expect(work.waitForReloadAdmission(res)).toBeUndefined();
  });
});

describe("bounded recovery of queued HTTP requests", () => {
  const response = (method = "POST") => Object.assign(fakeResponse(), { req: { method } });

  it("resumes in order, skips disconnected callers and never makes SSE hold a slot", async () => {
    markProcessServing();
    const gate = work.beginSharedIndexSwitch();
    const stream = response("GET");
    const a = response(), b = response(), c = response(), d = response(), e = response();
    const launched: string[] = [];
    const enqueue = (res: ServerResponse, label: string) => work.waitForReloadAdmission(res)?.then(value => {
      if (value === "ready") launched.push(label);
      return value;
    });
    const pending = [enqueue(stream, "sse"), enqueue(a, "a"), enqueue(b, "b"),
      enqueue(c, "c"), enqueue(d, "d")];
    gate.finish("ready");
    await Promise.resolve();
    expect(launched).toEqual(["sse", "a", "b"]);
    const later = enqueue(e, "e");
    c.emit("close");
    a.emit("finish");
    a.emit("close");
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(launched).toEqual(["sse", "a", "b", "d"]);
    b.emit("close");
    await expect(Promise.all([...pending, later])).resolves.toEqual([
      "ready", "ready", "ready", "aborted", "ready", "ready"
    ]);
    d.emit("finish");
    e.emit("finish");
    expect(work.waitForReloadAdmission(response())).toBeUndefined();
  });

  it("does not restart a pending timer when a slot opens or when the switch completes", async () => {
    vi.useFakeTimers();
    vi.stubEnv("LUCY_RELOAD_HOLD_TIMEOUT_MS", "1000");
    markProcessServing();
    const gate = work.beginSharedIndexSwitch();
    const first = response(), second = response();
    const waiting = [first, second, response()].map(res => work.waitForReloadAdmission(res));
    await vi.advanceTimersByTimeAsync(800);
    gate.finish("ready");
    await vi.advanceTimersByTimeAsync(200);
    expect(await Promise.all(waiting)).toEqual(["ready", "ready", "timeout"]);
    first.emit("close");
    second.emit("finish");
  });

  it("never wakes the next waiter into another switch when a prior response finishes", async () => {
    markProcessServing();
    const first = work.beginSharedIndexSwitch();
    const a = response(), b = response();
    const waiting = [a, b, response()].map(res => work.waitForReloadAdmission(res));
    first.finish("ready");
    const second = work.beginSharedIndexSwitch();
    a.emit("close");
    b.emit("close");
    await new Promise<void>(resolve => setImmediate(resolve));
    second.finish("failed");
    expect(await Promise.all(waiting)).toEqual(["ready", "ready", "reload_failed"]);
  });
});

it("keeps existing streams and admission closed during same-boot verification without faking a reload", async () => {
  markProcessServing();
  const notify = vi.fn();
  const res = Object.assign(fakeResponse(), {
    headersSent: true, write: vi.fn((_body: string, done: () => void) => done()), end: vi.fn()
  });
  work.registerReloadSseSubscription(res, notify);
  const deadline = Date.now() + 60_000;
  expect(() => work.acquireIndexReconfirmation("illegal", deadline, 0)).toThrow();
  const gate = work.beginSharedIndexSwitch();
  const pending = work.waitForReloadAdmission(fakeResponse());
  const lease = work.acquireIndexReconfirmation("proof", deadline, 0);
  expect(work.currentMcpReloadGeneration()).toBe(0);
  expect(work.currentMcpReloadWindow()?.requestId).toBe("proof");
  expect(work.notifyReloadSseSubscription(res, { reason: "handshake" })).toBe(false);
  expect(work.mcpReloadAdmissionError()).not.toBeNull();
  expect(() => work.acquireMcpReloadWindow("overlap", deadline)).toThrow();
  expect(notify).not.toHaveBeenCalled();
  expect(res.end).not.toHaveBeenCalled();
  lease.release("ok");
  gate.finish("ready");
  expect(await pending).toBe("ready");
  const real = work.acquireMcpReloadWindow("reload", deadline);
  expect(work.currentMcpReloadGeneration()).toBe(1);
  expect(notify).toHaveBeenCalledTimes(1);
  real.release("ok");
  const next = work.beginSharedIndexSwitch();
  expect(() => work.acquireIndexReconfirmation("stale", deadline, 0)).toThrow();
  next.finish("failed");
});
