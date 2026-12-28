import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as work from "../runtime/mcp-process-work.js";
import { markProcessServing, resetProcessDrainForTests, beginInstanceShutdown, getProcessLifecyclePhase } from "../runtime/process-drain.js";

afterEach(() => { work.resetMcpReloadWorkForTests(); resetProcessDrainForTests(); });

describe("P1-69 reversible reload admission uses actual MCP work", () => {
  it("rejects 100 new RPCs while preserving the one already admitted", async () => {
    markProcessServing();
    const response = new EventEmitter() as ServerResponse;
    const admitted = work.admitMcpProcessWork(response);
    if (!admitted.ok) throw admitted.error;
    let finish!: () => void;
    const handler = new Promise<void>((resolve) => { finish = resolve; });
    const running = admitted.run(async () => handler);
    const lease = work.acquireMcpReloadWindow("reload-1", Date.now() + 1_000);
    expect(work.mcpRpcInFlightCount()).toBe(1);
    for (let n = 0; n < 100; n++) {
      const denied = work.admitMcpProcessWork(new EventEmitter() as ServerResponse);
      expect(denied.ok).toBe(false);
      if (!denied.ok) {
        expect(denied.error.code).toBe("EXECUTION_RUNTIME_RELOADING");
        if ("rejectedAt" in denied.error) {
          expect(denied.error.requestId).toBe("reload-1");
          expect(denied.error.rejectedAt).toBeGreaterThanOrEqual(Date.parse(work.currentMcpReloadWindow()!.acquiredAt));
          expect(denied.error.rejectedAt).toBeLessThanOrEqual(denied.error.deadlineAt!);
        }
      }
    }
    expect(await lease.waitForIdle(10)).toBe(false);
    finish(); response.emit("finish"); await running;
    expect(await lease.waitForIdle(50)).toBe(true);
    lease.release();
    expect(work.currentMcpReloadWindow()).toBeNull();
  });

  it("holds admission until actual upstream close even after client disconnect", async () => {
    markProcessServing();
    const response = new EventEmitter() as ServerResponse;
    const upstream = new EventEmitter() as Parameters<typeof work.trackMcpUpstreamWork>[0];
    const admitted = work.admitMcpProcessWork(response);
    if (!admitted.ok) throw admitted.error;
    const running = admitted.run(async () => { work.trackMcpUpstreamWork(upstream); });
    response.emit("close");
    const lease = work.acquireMcpReloadWindow("reload-close", Date.now() + 1_000);
    expect(await lease.waitForIdle(10)).toBe(false);
    upstream.emit("close"); await running;
    expect(await lease.waitForIdle(50)).toBe(true);
    lease.release();
  });

  it("does not mutate the irreversible TERM phase when releasing a reload lease", async () => {
    markProcessServing();
    const lease = work.acquireMcpReloadWindow("reload-term", Date.now() + 1_000);
    await beginInstanceShutdown({ drainBudgetMs: 1 });
    lease.release();
    expect(getProcessLifecyclePhase()).not.toBe("SERVING");
    expect(() => work.acquireMcpReloadWindow("late-reload", Date.now() + 1_000)).toThrow(/停止|drain/i);
  });
});

describe("REQ-0319 generic reload pre-admission", () => {
  it("holds through a short reload but times out at the 4s default budget", async () => {
    vi.useFakeTimers();
    try {
      markProcessServing();
      const lease = work.acquireMcpReloadWindow("tables", Date.now() + 60_000, true);
      const res = new EventEmitter() as ServerResponse;
      const first = work.waitForTableReload(res);
      await vi.advanceTimersByTimeAsync(3_900);
      expect(res.listenerCount("close")).toBe(1);
      lease.release();
      await first;
      expect(res.listenerCount("close")).toBe(0);
      const slow = work.acquireMcpReloadWindow("tables-slow", Date.now() + 60_000, true);
      const second = work.waitForTableReload(res);
      await vi.advanceTimersByTimeAsync(3_999);
      expect(res.listenerCount("close")).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await second;
      expect(res.listenerCount("close")).toBe(0);
      expect(work.admitMcpProcessWork(res).ok).toBe(false);
      slow.release();
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits without blocking drain, then admits once", async () => {
    markProcessServing();
    const lease = work.acquireMcpReloadWindow("tables", Date.now() + 1000, true);
    const res = new EventEmitter() as ServerResponse;
    const waiting = work.waitForTableReload(res);
    expect(waiting).toBeDefined();
    expect(await lease.waitForIdle(0)).toBe(true);
    expect(work.admitMcpProcessWork(res).ok).toBe(false);
    lease.release();
    await waiting;
    expect(res.listenerCount("close")).toBe(0);
    const admitted = work.admitMcpProcessWork(res);
    if (!admitted.ok) throw admitted.error;
    await admitted.run(async () => { res.emit("finish"); });
    expect(work.mcpRpcInFlightCount()).toBe(0);
  });

  it("waits for ordinary reloads, caps waiting sockets and returns cancelled slots", async () => {
    markProcessServing();
    const res = new EventEmitter() as ServerResponse;
    const ordinary = work.acquireMcpReloadWindow("ordinary", Date.now() + 1000);
    const ordinaryWaiter = work.waitForTableReload(res);
    expect(ordinaryWaiter).toBeDefined();
    ordinary.release();
    await ordinaryWaiter;
    expect(res.listenerCount("close")).toBe(0);
    const lease = work.acquireMcpReloadWindow("tables", Date.now() + 1000, true);
    const first = work.waitForTableReload(res);
    const rest = Array.from({ length: 255 }, () => work.waitForTableReload(new EventEmitter() as ServerResponse));
    expect(work.waitForTableReload(res)).toBeUndefined();
    res.emit("close");
    await first;
    const again = work.waitForTableReload(res);
    expect(again).toBeDefined();
    lease.release();
    await Promise.all([...rest, again]);
  });

  it("does not admit after the deadline or during shutdown", async () => {
    markProcessServing();
    const res = new EventEmitter() as ServerResponse;
    const lease = work.acquireMcpReloadWindow("tables", Date.now() + 30, true);
    await work.waitForTableReload(res);
    expect(work.admitMcpProcessWork(res).ok).toBe(false);
    await beginInstanceShutdown({ drainBudgetMs: 1 });
    lease.release();
    expect(work.admitMcpProcessWork(res).ok).toBe(false);
  });
});
